# Deploying the Node agent

[`@dudko.dev/agent`](../packages/agent/README.md) is a library: one `createAgent`, one `agent.run`
per request. How it is deployed depends on how many processes run it and on where a conversation
lives between two requests. This repository has three answers that exist today: the package inside
one process of your own, and two reference deployments of it as a **swarm** - many workers behind
one HTTP API - on different platforms.

The two swarms are **examples**, not packages: private in the workspace, never published to npm.
Read them, run them, copy what you need.

## Which one

| | One process | [Swarm on Temporal + Postgres](swarm/README.md) | [Swarm on Cloudflare](swarm-cloudflare/README.md) |
| --- | --- | --- | --- |
| What it is | The package in your own Node service or job, or the [`dd-agent` CLI](../packages/agent/README.md#cli) | [`examples/swarm`](swarm): stateless gateways and workers from one container image | [`examples/swarm-cloudflare`](swarm-cloudflare): one Worker |
| What you run | Your process (Node 22.6 or newer) | A Temporal cluster, a Postgres database and the image in its three roles: `gateway`, `worker`, `migrate` | Nothing but the Worker: Durable Objects and Workflows are the platform's |
| A conversation | The `history` you pass to `agent.run`, kept wherever you keep it | A Temporal workflow per session; its state, events and journal in Postgres | A Durable Object per session, with its own SQLite storage |
| A turn | One `agent.run` call | One `agent.run` in a Temporal activity | One `agent.run` in a step of a Workflow instance |
| The HTTP API | Yours to write | [`swarm-shared`](swarm-shared)'s, on `node:http` | The same handler, in the Worker's `fetch` |
| When a process dies mid-run | The run can be [resumed](../packages/agent/README.md#resume-after-crash) from its last snapshot if you gave the agent `persistence` | Temporal retries the turn on another worker, which resumes the run from its last checkpoint and replays the call journal | The Workflow engine runs the step again, which resumes the run the same way |
| More capacity | The [scale-out hooks](../packages/agent/README.md#running-on-many-workers-scale-out-hooks) are there; the broker and the store are yours | More replicas of the gateway and of the worker; no session affinity | The platform's; every write of one session goes through that session's object |
| Shipped as | The npm package | A `Dockerfile`, `compose.yaml`, a Helm chart | `wrangler.jsonc` |
| MCP servers | stdio and HTTP | stdio and HTTP (`MCP_SERVERS`) | HTTP only: workerd starts no processes |

Pick **one process** when a single service is enough and the conversation already lives in your
application: there is nothing to deploy but your own code. The package needs no database and no
broker; `persistence` (and the call journal) is an interface you implement when a run must outlive
its process.

Pick the **swarm on Temporal + Postgres** when you run your own infrastructure (Docker, Kubernetes)
and want workers you can add and remove while conversations go on. It is the fullest of the two:
stdio MCP servers work, and a Helm chart, a container image and a Compose file come with it.

Pick the **swarm on Cloudflare** when you would rather run no servers: one Worker, with no
Temporal and no Postgres. It gives up what workerd does not offer - stdio MCP servers, the `run_js`
sandbox, worker-thread subagents and the `web_fetch` tool - see its
[limits](swarm-cloudflare/README.md#limits-and-what-is-not-supported).

More platforms are being added on the same shared API.

## What the two swarms share

Both run the same code for everything that does not depend on the platform:
[`swarm-shared`](swarm-shared) holds the session's logic, the ids, the answer checks, the event
cursor and the HTTP API itself, as a fetch-style handler (`(request: Request) => Promise<Response>`).
A client written against one swarm talks to the other without a change.

- **Sessions.** A session is one conversation. `POST /sessions` starts one (with an optional first
  message), `POST /sessions/:id/messages` adds a message, `GET /sessions/:id` reads its state,
  `POST /sessions/:id/stop` stops the running turn (and, with `{ "end": true }`, ends the session).
- **Turns.** A turn is one `agent.run` on the messages that arrived. Messages sent while a turn
  runs wait and become the next turn, together. A turn whose worker dies is resumed elsewhere
  from its last checkpoint, under the next attempt.
- **Events over SSE.** `GET /sessions/:id/events` streams every
  [event of the agent](../packages/agent/README.md#streaming-events), in order, with `turn.started`
  and `turn.ended` around each turn. Each frame has a cursor (`<turn>:<attempt>:<seq>`): a client
  that reconnects with `Last-Event-ID` (or `?after=`) gets what it missed, then the live stream.
  Delivery is at-least-once.
- **Parking on a person's answer.** A tool call that asks for approval (`AGENT_TOOL_APPROVAL`,
  `AGENT_TOOL_RULES`), or a tool whose result comes from outside, parks the turn: it holds no
  worker while it waits and goes on, as the same run, when
  `POST /sessions/:id/answers/:requestId` has brought every answer - minutes or days later.
- **Subagents and pipelines.** `SUBAGENTS` and `PIPELINES` name static subagents and graphs of
  agents as tools of the session's agent. A call parks the turn and runs as a child of its own (a
  child workflow on Temporal, a Workflow instance on Cloudflare) with its own event stream; its
  outcome answers the call.
- **Auth.** Every route but `/healthz` and `/readyz` needs `Authorization: Bearer <token>`, one of
  `GATEWAY_TOKENS`. It is one shared secret for the whole API: put your own authentication and
  tenancy in front before serving several users.

The full reference - every route, body and status code, the stream's frames, the answer checks - is
[the HTTP API](swarm/README.md#the-http-api) of the Temporal swarm; the Cloudflare page lists its
[two differences](swarm-cloudflare/README.md#the-http-api).

## Try a swarm

Both need an API key of a provider the example installs (OpenAI, Anthropic, Google, or any
OpenAI-compatible server), and both answer the same requests.

On Temporal + Postgres, with Docker and Compose v2 (the gateway on `localhost:8080`):

```bash
cd examples/swarm
cp .env.example .env          # set GATEWAY_TOKENS and AGENT_API_KEY / AGENT_MODEL; never commit .env
docker compose up --build --scale worker=3
```

`compose.yaml` runs the Temporal dev server, which keeps everything in memory: it is for trying the
swarm out. Production points `TEMPORAL_ADDRESS` at a real Temporal cluster; on Kubernetes there is
[the Helm chart](swarm/README.md#kubernetes-the-helm-chart).

On Cloudflare, locally in `wrangler dev` - no account, nothing deployed (the Worker on
`localhost:8787`):

```bash
pnpm install && pnpm nx run-many -t build -p @dudko.dev/agent,swarm-shared
cd examples/swarm-cloudflare
cp .dev.vars.example .dev.vars      # set GATEWAY_TOKENS and AGENT_API_KEY; never commit it
npx wrangler dev
```

[Deploying](swarm-cloudflare/README.md#deploying) it to your account is a few `wrangler` commands.

Then talk to either (port `8080` or `8787`):

```bash
TOKEN=...   # one of GATEWAY_TOKENS
S=$(curl -s -X POST localhost:8080/sessions -H "authorization: Bearer $TOKEN" \
      -H 'content-type: application/json' -d '{"message":"What is 2+2?"}' | jq -r .sessionId)
curl -N localhost:8080/sessions/$S/events -H "authorization: Bearer $TOKEN"     # the stream
curl -s -X POST localhost:8080/sessions/$S/messages -H "authorization: Bearer $TOKEN" \
      -H 'content-type: application/json' -d '{"text":"And times 3?"}'
```
