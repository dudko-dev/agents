# Pipelines executor

Pipelines drawn in an editor and executed by a server of your own. This example is that server:
an HTTP service - the Worker `agent-pipelines` - that stores **pipeline definitions** with their
versions, **runs** a version on request, shows every run's node states and events **live**,
**retries** the node a run failed at and **cancels** a run. [Pipeline Studio](https://agent.dudko.dev/studio/)
([`apps/studio`](../../apps/studio)) is its front end: the canvas editor, the versions, the runs.
The Studio also works without one, in the browser (its default mode: pipelines and runs on the
device, your own provider key); connect an executor for runs that go on with the tab closed, a
failed node retried where it failed and secrets kept on the server.

It is an **example**, not a package: private in the workspace, never published. Each person who
wants it deploys it to their own Cloudflare account, with their own model key. Nothing here deploys
or logs in to anything.

> **Stage 2.** Runs start by API request (or from the Studio). Secrets are held by the executor
> (its [secrets store](#secrets): Worker secrets, names only through the API) and reach an MCP
> server as a node's headers. Triggers (a schedule, a file, a webhook) and the "human" step come
> later. A run is refused while any reference - a secret included - does not resolve.

## How it works

```
 Studio / curl ──HTTPS + operator token──▶  Worker (the HTTP API, src/api.ts)
                                              │                 │
                                   CatalogDO (one)        RunDO (one per run) ◀──────┐
                                   pipelines, versions,   record, node visits,       │
                                   the run index          events, snapshots, journal │
                                                                │                    │
                                                    RunWorkflow (one per attempt) ───┘
                                                    the core's graph engine = scheduler,
                                                    each node visit a step: the node's agent
```

- **The definition** is the [pipeline definition format](#the-definition-format) - versioned JSON
  that the editor writes and the executor only reads. A save is a new version; a version never
  changes. A run names the version it runs and keeps a copy of its graph.
- **A run** is a Durable Object of its own (`RunDO`): its single writer. It holds the run's record,
  every node visit, the event log the stream serves, and each visit agent's snapshots and **call
  journal**.
- **An attempt** of a run is a Workflow instance (`run-<runId>-<attempt>`). It runs
  `runPipelineGraph` - the core's deterministic graph engine (`@dudko.dev/agent/pipeline-engine`,
  the scheduler the swarm's pipelines use) - and every node visit is a named step that runs the
  node's agent (the Node core, `nodejs_compat`). A wave's visits run side by side; their answers
  reach the engine **in the order the visits started**, so a Workflow replay after an eviction feeds
  the engine the same sequence and nothing is run or written twice.
- **A failed node** fails the run at it. **Retry** starts the next attempt: it runs the engine from
  the top again - it asks for the same visits in the same order - and every visit already done is
  answered from its record (not run again), the failed one **resumes its agent from the call
  journal** (a model call that was made is not made again, a tool call that succeeded is not run
  twice), the rest run.
- **Cancel** stops the running visits (each polls its run) and ends the run `cancelled`.

### Why on the Cloudflare port

The swarm exists on four platforms. This example builds on the Cloudflare one because it is the
simplest to run locally: `wrangler dev` is the whole stack - workerd with Durable Objects and
Workflows, SQLite on disk - with nothing else to install (no Postgres and Temporal, no Java for the
Firestore emulator or DynamoDB Local) and no account. What it reuses:

- `swarm-shared`: the HTTP plumbing (bounded JSON bodies, the constant-time bearer check, CORS for
  exact origins) and the JSON logger;
- `swarm-cloudflare` (its `./worker` entry): the agent's setup from the environment (the same
  `AGENT_*` and `MCP_SERVERS` variables, the providers built in code), a pipeline node's agent
  config (`pipelineNodeConfig`: its instructions under the system prompt, only the tools and MCP
  servers it names), and the log filter that redacts secrets (`safeLogger`);
- the core's public engine (`preparePipeline`, `runPipelineGraph`, `pickPipelineRoute`) and its
  persistence with the call journal - the same pieces the swarm's `PipelineWorkflow` runs on.

A run is not a swarm **session**: a session is a conversation with an agent that decides to call a
pipeline; a run here starts the graph directly, with no session agent in front of it. So the run
has an object and a Workflow of its own, built the way the swarm's are (a single writer per run,
fenced writes, steps named by what they do).

## The definition format

The format lives in
[`@dudko.dev/agent-web-ui/pipeline-format`](../../packages/agent-web-ui/README.md#the-pipeline-definition-format)
(it imports nothing, so the editor in a browser and this Worker share it): the types, the
validator, the JSON Schema and the converters. In short:

```json
{
  "format": "agent-pipeline",
  "schemaVersion": 1,
  "name": "review",
  "title": "Review",
  "entry": "writer",
  "nodes": [
    { "id": "writer", "instructions": "Write a draft.", "tools": ["word_count"] },
    {
      "id": "judge",
      "instructions": "Approve the draft or ask for changes.",
      "routes": [{ "label": "approve" }, { "label": "revise" }],
      "secrets": ["GITHUB_TOKEN"]
    },
    {
      "id": "publish",
      "mcpServers": ["docs"],
      "secrets": ["DOCS_KEY"],
      "settings": { "mcpHeaders": { "docs": { "Authorization": { "$secret": "DOCS_KEY" } } } }
    }
  ],
  "edges": [
    { "id": "e1", "from": "writer", "to": "judge" },
    { "id": "e2", "from": "judge", "to": "publish", "when": { "kind": "route", "label": "approve" } },
    { "id": "e3", "from": "judge", "to": "writer", "when": { "kind": "route", "label": "revise" } }
  ]
}
```

- **Conditions are data**: `always`, `contains`, `matches` (a linear-time regular expression
  subset), `route` (a label the node picked after it answered), `otherwise`.
- **References by name**: tools (a native tool of the executor, or `<server>__<tool>`), MCP servers,
  skills, models, and **secrets** - a node's `secrets`, or `{ "$secret": "NAME" }` in its
  `settings` (the format allows one anywhere there; this executor uses a secret only in
  `settings.mcpHeaders` and refuses a run with one elsewhere - "Secrets" below). Never a value: a string that looks like a key or a token (provider key shapes,
  private keys, JWTs, bearer credentials, `password=...`, long random runs), or any value under a
  key such as `apiKey` / `token` / `password`, is refused with the path where it is - and the
  value is not echoed.
- **How a node's agent runs**: `settings.agent` (`maxOutputTokens`, `maxSteps`, `thinking`,
  `temperature`, `planning`, `synthesize`; set in Studio's inspector) is applied as Pipeline Studio applies it in the page -
  `maxOutputTokens` caps each call of the node's steps and of its answer (0 = no cap; unset:
  16,000 - a node writes a whole file in one tool call - except for a node that thinks, which keeps
  the agent's own rule, since reasoning counts against the cap), `maxSteps` is the agent's
  `maxStepsPerTask` (unset: `AGENT_MAX_STEPS_PER_TASK`), `thinking` its thinking (`off` = none,
  unset = the provider's default; it also applies to the node's route call), `planning` the agent's `planning`
  (`false`: no planner call, one step that is the whole task; unset: the worker's), `synthesize` its `synthesize` (`false`: no synthesizer call, the steps' own
  words are the node's output). `temperature` is
  **not applied** here (the Node agent has no temperature setting; the provider's default is
  used): the Worker's log says so for each visit (not the run's events). The swarm's own pipelines (a session agent calling
  one) do not read `settings.agent`.
- A save is checked three ways: this executor's zod schema (`src/format-zod.ts`, held to the
  format's validator and JSON Schema by `tests/format.test.ts`), the format's validator (references
  between nodes and edges, routes, secret values), and the core's `validatePipeline` (the engine's
  own rules: the `otherwise` rule, a pattern's size, ...). Every problem comes back at once, each
  with a JSON Pointer.

## The HTTP API

Every route takes `Authorization: Bearer <operator token>` (one of `OPERATOR_TOKENS`); a preflight
(`OPTIONS`) carries no data and needs none. Bodies are JSON (at most `MAX_BODY_BYTES`).

| Route | What it does |
| --- | --- |
| `GET /v1/health` | `{ "ok": true }` |
| `GET /v1/schema` | the format as a JSON Schema |
| `GET /v1/capabilities` | what a definition may name here: `tools`, `mcpServers`, `secretsStore: true` and `secrets` (the store's NAMES; never a value) |
| `GET /v1/pipelines` | the pipelines, newest change first |
| `POST /v1/pipelines` | a document; saved as the next version of its `name`. `201 { name, version, warnings }` - `warnings` are the references this executor cannot resolve (a run of it would be refused). `422 invalid_definition` with `issues` |
| `GET /v1/pipelines/:name` | the pipeline and its versions |
| `GET /v1/pipelines/:name/versions/:v` | a version's document (`:v` a number, or `latest`) |
| `POST /v1/pipelines/:name/versions/:v/runs` | `{ "input": "<the request>" }`: start a run. `201 { run }`; `422 unresolved_reference` with `issues`; `503 start_failed` when its Workflow could not be started (the run is then `failed`, never left `queued`) |
| `GET /v1/runs?pipeline=&limit=` | the runs, newest first |
| `GET /v1/runs/:id` | `{ run, visits, lastSeq }`: the record and every node visit |
| `GET /v1/runs/:id/events` | the run's events (Server-Sent Events) |
| `POST /v1/runs/:id/cancel` | `202`; a run that is over: `409` |
| `POST /v1/runs/:id/nodes/:node/retry` | `202`: the next attempt (the run is `queued` until its Workflow loads it). Only a `failed` run, only at the node it failed at; else `409`. `503 start_failed` when the attempt's Workflow could not be started: the run is `failed` at the same node again, to be retried later |

A run's `status`: `queued` (no worker has taken it yet: a cancel ends it at once), `running`,
`cancelling`, `done`, `failed` (with `failedNode`), `cancelled`. The run index of the listings is
best effort (the run's object tells it again on its next change); a run's own record is the truth. A visit's: `running`, `done`, `failed`, `stopped`, `pending` (a retry will run it).

**Events.** Each frame is `id: <seq>`, `event: <type>`, `data: <JSON with seq and at>`. A client
that reconnects with `Last-Event-ID` (or `?after=<seq>`) gets what it missed, then the live stream;
the stream ends when the run is over. The types: `run.created`, `run.started`, the engine's
(`pipeline.started`, `pipeline.node.started` / `.finished` / `.failed` / `.skipped`,
`pipeline.edge`, `pipeline.finished`), every node agent's own events with `nodeId` and `visit`
(the plan, steps, tool calls; streamed deltas are left out - a node's answer arrives whole),
`run.retried`, `run.cancelling`, `run.finished`. A retry does not repeat the engine's events up to
the retried node: the log reads as one run.

```bash
TOKEN=...   # one of OPERATOR_TOKENS
curl -sX POST localhost:8787/v1/pipelines -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d @review.json
curl -sX POST localhost:8787/v1/pipelines/review/versions/latest/runs \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"input":"Write about the release"}'
curl -N localhost:8787/v1/runs/<runId>/events -H "authorization: Bearer $TOKEN"
```

## Run it locally

No account, nothing deployed - `wrangler dev` on `localhost:8787`:

```bash
pnpm install && pnpm nx run-many -t build -p @dudko.dev/agent,@dudko.dev/agent-web-ui,swarm-shared
cd examples/pipelines
cp .dev.vars.example .dev.vars      # set OPERATOR_TOKENS and AGENT_API_KEY; never commit it
npx wrangler dev
```

Then Pipeline Studio: `pnpm nx build @dudko.dev/agent-web-react && pnpm --filter studio dev`
(`localhost:5175/studio/`, which `.dev.vars.example`'s `CORS_ORIGINS` allows), or
`https://agent.dudko.dev/studio/` with `CORS_ORIGINS=https://agent.dudko.dev`.

## Configuration

The agent's variables are the swarm's on Cloudflare - `AGENT_PROVIDER_TYPE` (`openai`,
`anthropic`, `google`, `openai-compatible`), `AGENT_MODEL`, `AGENT_API_KEY`, `AGENT_BASE_URL`,
`MCP_SERVERS` (HTTP only), the `AGENT_*` limits: see
[its configuration](../swarm-cloudflare/README.md#configuration). A node's `model` is a model id
on that provider. This executor's own:

| Variable | Default | What it is |
| --- | --- | --- |
| `OPERATOR_TOKENS` | (required, secret) | Comma-separated tokens, at least 16 characters each, not a placeholder. Every route takes one. |
| `CORS_ORIGINS` | empty | The exact origins a browser may call from (`https://host[:port]`, or `http` on loopback). `*` is refused; a request from another origin answers `403`. |
| `MAX_BODY_BYTES` | `524288` | The largest request body. |
| `NODE_MAX_ATTEMPTS` | `2` | Attempts of one node visit (a step's retries, each resuming its agent from the journal) before the run fails at it. |
| `NODE_TIMEOUT_MS` | `600000` | How long one attempt of a visit may take. |
| `SSE_KEEPALIVE_MS` | `15000` | A comment on an open event stream this often. |
| `MAX_RUNS_LISTED` | `100` | The most runs one listing returns. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |
| `PIPELINE_SECRET_<NAME>` | none | (secret) The [secrets store](#secrets): one Worker secret per name. |
| `PIPELINE_SECRETS_SCOPE` | none | JSON `{ "<NAME>": ["<server>", …] }`: the MCP servers each secret may be sent to. Unset or unreadable: none. |

**Tools.** The native tools a node may name are in `src/tools.ts` (`word_count`, `utc_now` - an
example's); add yours there. MCP tools are `<server>__<tool>` of `MCP_SERVERS`.

## Secrets

The executor's secrets store is its Worker secrets named `PIPELINE_SECRET_<NAME>` (`NAME`: the
format's `[A-Z][A-Z0-9_]{0,63}`), set by the owner:

```sh
npx wrangler secret put PIPELINE_SECRET_DOCS_KEY     # .dev.vars locally
```

and each bound to the MCP servers it may be sent to, in the plain variable
`PIPELINE_SECRETS_SCOPE` (JSON: `{ "DOCS_KEY": ["docs"] }`). A secret the scope does not bind to a
server is never sent to it, whatever a definition says - a definition cannot move a token meant
for one server to another.

No route writes or reads a value: the API (and Studio) see the names only, in
`/v1/capabilities`. A definition references a secret by name - in a node's `secrets` and as
`{ "$secret": "NAME" }` in its settings - and a run is refused (`422 unresolved_reference`) while
a name is not in the store.

Where a secret is used: **an MCP server's request headers, for one node**. A node's
`settings.mcpHeaders` maps a server it mounts to headers whose values are secrets:

```json
{ "id": "publish", "mcpServers": ["docs"], "secrets": ["DOCS_KEY"],
  "settings": { "mcpHeaders": { "docs": { "Authorization": { "$secret": "DOCS_KEY" } } } } }
```

The node's agent connects to `docs` with that header beside the server's own (`MCP_SERVERS`); a
header of the same name - in any case - REPLACES the server's own (two spellings would be sent
joined into one). No other node gets it. Refused at the run's start, by name (`422 unsupported`):
a value that is not `{ "$secret": … }` (a plain header belongs in `MCP_SERVERS`), a server the node
does not mount or the executor does not have, a server that is not `https` (or `http` on this
machine), a secret not listed in the node's `secrets` (what a node may use is listed where a
reviewer sees it), a secret the scope does not bind to that server, a header the transport owns
(`Host`, `Content-*`, `Accept`, `Cookie`, `Mcp-*`, ...), the same header twice, a value that is not
visible ASCII (with spaces and tabs), and a `$secret` anywhere else in a node's settings (this
executor uses secrets as MCP headers only; settings nested too deep to check are refused too). A
secret removed or a scope changed after a run started fails the next visit that needs it, at once (not
retried). A value is in the node's agent config only - built for
each visit, never stored, logged or sent in an event (`src/secrets.ts`, `tests/secrets.test.ts`).
A server given a secret header is not followed when it answers a redirect (the visit's MCP
connection fails instead): the header never reaches the host it points to. What the executor
cannot stop: a server that echoes a request header back (in a tool's result, or
an error body the MCP client quotes) hands it to the node's agent - and so to the run's record.
Bind a secret only to servers you trust with it.

## Security

- **The operator token** guards every route (constant-time comparison over SHA-256 digests; more
  than one for rotation). It is one shared secret: put your own authentication in front before
  giving the executor to several people.
- **CORS** answers exact origins only, never `*`, never with credentials; a request carrying an
  `Origin` that is not listed is refused outright.
- **Definitions never contain secret values** (see the format); a secret's value lives in the
  Worker's secrets and in one node's MCP headers for a visit ([Secrets](#secrets)), never in the
  API, the run's record or an event; **the executor never logs one**:
  no request body is logged, and every log line goes through swarm-cloudflare's `safeLogger`
  (keys, bearer tokens, `key=value` pairs and long random runs redacted, outside text clipped).
- **Fences.** Everything an older attempt sends is refused; a visit's agent writes its snapshots,
  journal and events under the visit's token, so a step the engine retried after a timeout cannot
  write next to its successor.
- A run's id is a UUID made by the executor; no storage is made for an id nobody created.

## Limits

- A node's agent runs inside a Workflow step: one attempt of a visit is bounded by
  `NODE_TIMEOUT_MS` and by the Workers limits of the plan (CPU time, subrequests: see the
  swarm's [long turns](../swarm-cloudflare/README.md#long-turns-the-limits-to-raise)). A long
  graph needs more Workflow steps (about three per visit): raise `limits.steps` in
  `wrangler.jsonc`.
- What workerd does not offer is not here either: stdio MCP servers, `run_js`, worker-thread
  subagents.
- A node that mounts whole MCP servers AND names single tools of other servers is refused at run
  start (the swarm probes for the servers' catalog; this example does not).
- The catalog is one Durable Object: fine for an operator's pipelines, not for a multi-tenant
  product.

## Deploying

The owner's step, by hand, to their own account (nothing in this repository deploys):

```bash
cd examples/pipelines
npx wrangler login
npx wrangler secret put OPERATOR_TOKENS     # openssl rand -hex 24
npx wrangler secret put AGENT_API_KEY
# CORS_ORIGINS: the Studio's origin, e.g. https://agent.dudko.dev - in wrangler.jsonc or the dashboard
npx wrangler deploy
```

`wrangler.jsonc` publishes no `workers.dev` route and no previews: add a route or a Custom Domain
of your own.

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p pipelines   # build = wrangler deploy --dry-run (offline)
pnpm nx run pipelines:test:e2e                                       # wrangler dev, a scripted model
```

- `tests/` (`node --test`, nothing external): the run's object and an attempt over `node:sqlite`
  and a replaying fake `step` (the order of visits, a replay after an eviction, a failure and the
  retry, cancel, the fences), a node visit with the real core on the agent package's scripted
  OpenAI-compatible model (the route call, a retry that resumes from the journal, a cancel), the
  HTTP API (the token on every route, CORS, the three checks of a save, unresolved references,
  runs, events), the zod schema against the format, the configuration.
- `e2e/` (`test:e2e`): the Worker under `wrangler dev` with the scripted model - a wave, a join and
  a route, the event stream, a failed node retried, a cancel. `apps/studio`'s browser tests start
  the same harness.
