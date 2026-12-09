# @dudko.dev/agent-protocol

The seam between an agent backend and its clients - and between the agent cores themselves - as a
language-neutral, versioned contract. **Protocol version `1`.** Private for now (not published).

It is for people who implement:

- a **backend** (a gateway another app embeds - Go, Rust, anything) that the web UI
  (`<dd-agent-chat backend="...">`, `createRemoteAgentController` of `@dudko.dev/agent-web-ui`)
  and the Flutter UI can talk to;
- a **client** (the Flutter UI, or any other) of any such backend - the Node ones that exist (the
  swarm's gateway on every platform, the VS Code extension's local gateway, the support Worker) and
  the new ones;
- a **core** (a port of the agent itself: planner / executor / replanner / synthesizer, tools,
  approvals, questions, compaction, limits, events) that must behave like the existing two.

| What | Where |
| --- | --- |
| The HTTP + SSE API (OpenAPI 3.1) | [`spec/openapi.yaml`](spec/openapi.yaml) |
| The event stream's payloads (JSON Schema 2020-12) | [`spec/events.schema.json`](spec/events.schema.json) |
| Gateway conformance: scenarios + runner | [`conformance/scenarios/`](conformance/scenarios), [`conformance/server-runner.ts`](conformance/server-runner.ts) |
| Client traces (replay and compare your state) | [`conformance/client-traces/`](conformance/client-traces) |
| Core conformance: scenarios + runner + harnesses | [`conformance/core/scenarios/`](conformance/core/scenarios), [`conformance/core-runner.ts`](conformance/core-runner.ts), [`conformance/core/`](conformance/core) |
| The reference backend (Node, in memory) | [`reference/`](reference) |
| Why it is built this way | [`docs/design.md`](docs/design.md) |

Everything describes what the code **is** today (`examples/swarm-shared`'s gateway, the ui
package's remote controller, the two cores). Where they disagree or lean on an undocumented
detail, it is listed under [Known gaps](#known-gaps), not fixed here.

## The API in one page

A **session** is a conversation. A **message** starts a **turn**; messages that arrive while a turn
runs queue behind it and become the next turn together - or, with `"steer": true`, go INTO the
running turn. A turn is one run of the agent. It may **park** on items a person (or an outside
system) answers - a tool call to approve, a question, a tool result from outside - and goes on as
the SAME turn once every item is answered.

| Route | What |
| --- | --- |
| `POST /sessions` `{ message?, id?, context? }` | 201 `{ sessionId, messageId? }` - start a session (with its first message) |
| `POST /sessions/{id}/messages` `{ text, id?, steer?, context? }` | 202 `{ messageId, steer? }` - queue a message, or steer the running turn |
| `POST /sessions/{id}/answers/{requestId}` | 202 `{ requestId, kind, child? }` - answer a parked item: `{ approved, reason? }` for `approval`, `{ output }` / `{ error }` for `tool` (an `ask_user` question: `{ output: { choice: [label] } }`) |
| `POST /sessions/{id}/stop` `{ end? }` | 202 `{ stopping: true, ending? }` - stop the turn (and drop the queue); `end` ends the session |
| `GET /sessions/{id}` | the session's state (status, queue, parked items, history, turn records) |
| `GET /sessions/{id}/events` | **the event stream** (SSE) - below |
| `GET /sessions/{id}/subagents`, `/pipelines` and their `/events` | static children of a parked turn, each with its own stream |
| `GET /healthz`, `/readyz` | health (no auth) |

Errors are always `{ "error": { "code", "message" } }` (the codes: `ErrorCode` in the OpenAPI
document). Auth is the operator's choice: none, a shared bearer token, or website visitors (a
signed `v1.` token or an anonymous `__Host-` cookie; a visitor sees only its own sessions - anyone
else's answers exactly like a missing one).

### The event stream

```
retry: 2000

id: 1:0:0
data: {"cursor":"1:0:0","turn":1,"event":{"type":"turn.started","turn":1,"messageIds":["m1"],"input":"Say hello."}}

id: 1:1:4
data: {"cursor":"1:1:4","turn":1,"event":{"type":"final","text":"Hello.","runId":"...","seq":4,"attempt":1}}

id: 1:2147483647:0
data: {"cursor":"1:2147483647:0","turn":1,"event":{"type":"turn.ended","turn":1,"status":"completed","text":"Hello."}}

: keep-alive
```

- Every frame's `id:` is its **cursor** `<turn>:<attempt>:<seq>`, ordered by turn, then attempt,
  then seq. Attempt `0` is the turn's `turn.started`, `2147483647` its `turn.ended`; the agent's
  attempts are between (a parked turn that goes on, or a retried one, is a later attempt).
- A client resumes with the last `id:` it saw - `Last-Event-ID` (wins) or `?after=` - and gets
  every frame strictly after it, then live ones. Without a cursor: everything from the start (the
  whole conversation comes back).
- Within a turn, delivery is at-least-once: a later attempt may emit a step or the answer again
  (the same `step.id`); the later copy replaces the earlier one.
- A client ignores an event type it does not know (the stream grows new ones). The known ones are
  in `events.schema.json`: the gateway's markers (`turn.started`, `turn.ended`, the child markers)
  and the agent's events (the core's `AgentEvent` union).

## Implementing a backend: the conformance runner

Serve the API, run your agent with the **conformance profile**, and point the runner at it:

```bash
pnpm install --frozen-lockfile
cd packages/agent-protocol

# your gateway, its agent configured with the model URL below
node --experimental-strip-types conformance/server-runner.ts \
  --gateway http://127.0.0.1:4000 --model http://127.0.0.1:4100/v1 [--token <bearer>]
```

The runner LISTENS at `--model` (a scripted OpenAI-compatible Chat Completions endpoint: no key, no
network) and plays every scenario of `conformance/scenarios/` against `--gateway`: the HTTP
requests in order, the model's replies per scenario, the expected events as matchers. It also
checks every answer against `openapi.yaml`, every frame against `events.schema.json`, and the
stream's cursor rules (nothing twice, a reconnect resumes strictly after its cursor, a replay from
the start is the same stream). It prints pass / fail per scenario and exits 1 on a failure
(`--only a,b`, `--json`, `--timeout <ms>`).

**The conformance profile** - what your gateway's agent must have while the runner drives it:

- its model: the OpenAI-compatible base URL `--model`, model id `conformance`, streaming or not;
- a plain tool loop (the Node core: `planning: false`, `synthesize: false`). The model answers
  by the request's shape: a request with `response_format` (JSON mode) gets the scenario's JSON, a
  conversation with N tool results its N-th reply;
- a read-only tool `lookup({ query })` returning `{ "result": "found: <query>" }`, run without
  asking;
- a tool `write_note({ text })` returning `{ "saved": true, "chars": <length> }`, behind an
  approval (`ask`): the turn PARKS on it until the client answers;
- the `ask_user` tool (a question with 2-6 options), PARKING the turn until the client answers;
- auth `none` (or pass `--token`).

`reference/` is that profile on the Node core behind swarm-shared's own handler, in memory
(`reference/serve.ts --model <url> [--port <n>]`); it passes every scenario
(`tests/conformance.test.ts`).

| Scenario | What it pins |
| --- | --- |
| `plain-answer` | a session with its first message; markers around the agent's events; the state after |
| `tool-call` | a read-only tool's call and result on the stream |
| `question` | `ask_user` parks the turn on a `tool` item; the answer (`{ output: { choice } }`) resumes the SAME turn; a bad and a second answer are refused |
| `approval` | `write_note` parks on an `approval` item; approve; refusals for a bad body, an unknown item, a second answer |
| `steering` | `steer: true` while the model call is open: `message.queued` / `message.delivered` name the message, `turn.ended.steered` lists it, no second turn |
| `stop` | stop while the model call is open: `turn.ended` `stopped`, no answer; `end: true` ends the session (409 `session_ended`) |
| `reconnect` | drop mid-turn, resume with `Last-Event-ID`; drop between turns, resume with `?after=` |
| `errors` | health, a session without a message, the listings, and the error answers |

A scenario is JSON (`src/conformance.ts` has its types; `src/matchers.ts` the matchers: subset
objects, `$present`, `$absent`, `$type`, `$oneOf`, `$contains`, `$var`, `$gte`, `$includes`). A port
may read the same files and play them itself.

## Implementing a client: the client traces

`conformance/client-traces/<scenario>.json` is, for each scenario with a stream, what the web UI
does with it: the message it sent (`input`), the state after the send (`initial`), and for every
frame of the stream as the reference backend served it (`steps[].frame`: `id` and `data`) the
state the web UI's remote controller reached (`steps[].state`: `createRemoteAgentController`'s
snapshot - the remote controller folding the stream through `agentStateReducer` - without its raw
event log). Replay the frames into your client's own state and compare what your UI shows: the
status, the transcript (`messages`), the steps and their tool calls, the approvals and questions,
the queue, the answer, the usage.

The traces are generated from a real run (`scripts/client-traces.ts`; ids drawn from a counter,
clock fields zeroed, the controller's clock the frame's index) and checked in CI:

```bash
pnpm --filter @dudko.dev/agent-protocol traces          # write them again
pnpm --filter @dudko.dev/agent-protocol traces:check    # fail when they are stale
```

A change to the gateway, the core's events or the ui package's reducer that changes them changes
them in the same pull request.

## Core conformance

For a PORT of the agent core. `conformance/core/scenarios/*.json` each give the agent's
configuration (by the names the cores share: `planning`, `synthesize`, `maxIterations`,
`compaction`, `limits`, ...), tools as stubs with fixed results (or errors), the approval mode,
rules and the person's answers, the answer to `ask_user`, the conversation before, the goal, the
model's replies keyed by STAGE (from the system prompt's role: "You are the Planner / Executor /
Replanner / Synthesizer", or a compaction call), and what must happen: the events in order
(matchers), events that must not happen, the result, and the stages the model was asked.

```bash
node --experimental-strip-types conformance/core-runner.ts --harness "<command>" [--only a,b] [--verbose]
```

The runner serves the scripted model, starts the HARNESS command once per scenario and compares.
**The harness contract** (`src/core-scenario.ts`):

- in: the scenario JSON on stdin; the model's base URL in `AGENT_CONFORMANCE_MODEL_URL`, its id in
  `AGENT_CONFORMANCE_MODEL`;
- out, one JSON object per line on stdout: `{"harness": {"core": "<name>", "version": "<x>"}}`
  first, then `{"event": <AgentEvent>}` for every event in order, then
  `{"result": {"text", "steps", "stopped", "usage": {"inputTokens", "outputTokens", "totalTokens"}, "raw"?}}`
  - or `{"error": {"message"}}` when the run throws. An Error inside an event is printed as
  `{"name", "message"}`. Nothing else on stdout; stderr is free; exit 0.

Harnesses exist for both cores: `conformance/core/harness-node.ts` (`@dudko.dev/agent`) and
`conformance/core/harness-web.ts` (`@dudko.dev/agent-web`, run under Node; the conversation goes in
through its own memory). Both pass every scenario (`tests/core-conformance.test.ts`). The Dart
port of the browser core has its own, `packages/agent-dart/bin/conformance_harness.dart` (core
`dart`; `pnpm nx run agent-dart:dart:conformance`, run by CI's "Dart core" job): it passes every
scenario too, and where the cores differ it does what the browser core does (each `expect.cores.dart`
is the `web` entry).

| Scenario | What it pins |
| --- | --- |
| `direct-answer` | planning off, no tool: one step, its reply is the answer |
| `plan-two-steps` | the planner's two steps run in order, the synthesizer answers |
| `tool-call` | a stub tool's call and fixed result |
| `failed-step-replan` | a failing tool (`ok: false`), the replanner asked, it finishes |
| `ask-user-answered` | `ask_user` asked and answered with a choice |
| `approval-denied` | an `ask` rule, the person says no: the tool does not run |
| `compaction-triggered` | a long history in a small window: `context.compacted` (`history`) first |
| `output-cap-hit` | `limits.perCall.executor` cuts the reply (`finish_reason: length`): the run still ends |
| `replanner-unparseable` | the replanner's reply is not its JSON: the run goes on (`continue`) |

The model's JSON replies are SUPERSETS of what both cores take (a plan's step with `id`,
`description`, `expectedOutcome`; a replanner decision with both `mode` and `decision`): see below.
Where the cores legitimately differ, the scenario's `expect.cores.<core>` says how, with a `note` -
checked for that core only.

## Known gaps

Found while writing the contract; none is changed here. Numbers are for reference in issues.

### Gateway and client (the wire)

1. **No version on the wire.** Nothing a server sends names the protocol version (no header, no
   field, no route); `info.version` / `x-protocol-version` exist only in these documents. A client
   cannot tell a newer server from an older one.
2. **The web client never steers.** `createRemoteAgentController`'s `send()` (a message typed while
   a turn runs) POSTs WITHOUT `steer`, so it becomes the next turn; the local controller's `send()`
   steers the running run. The server's steering events name the message as `messageId` (and their
   own `id` is the run's), which the client does not read.
3. **The web client cannot answer questions.** The stream carries `user.question-asked` and the
   reducer shows the question (the `question` trace), but the remote controller answers
   `pendingQuestions: []` and `answerQuestion() === false`. Also: no swarm port configures
   `askUser` at all - only the reference backend has the tool, to cover the `tool`-item route.
4. **A second approval card after a park.** The resumed attempt emits `tool.approval-requested`
   again with the same id; `remoteEventScope` replaces only steps, the answer and the plan, so the
   reducer keeps BOTH approvals (the `approval` trace: two entries from frame `1:2:5` on).
5. **The event comes before the item.** `tool.approval-requested` / `user.question-asked` reach the
   stream before the platform records the parked item (recorded when the run returns parked); an
   answer posted at once gets 404 `not_found`. A client has to wait for the state's `parked` (the
   scenarios poll it) or retry; nothing on the wire says when the item is answerable.
6. **`steer` in the 202 is not reliable.** The Temporal backend only signals, so the gateway answers
   `steer: true` even when no turn ran; the Cloudflare backend (and the reference) answer what the
   session decided.
7. **`turn.started.resumed` is never seen.** The swarm writes `resumed` (the answered item ids)
   into a resumed turn's `turn.started` body, but the marker is written once - with the first
   attempt's body - so the field never reaches a client.
8. **`retry.attempt` means two things.** The core's `retry` event has an `attempt` of its own (the
   retry's number) and the run's tag of the same name (the run's attempt); the VS Code gateway had
   to stop using it as the cursor's.
9. **`error.error` has two shapes.** Stored by a server it is `{ name, message }`; the browser
   core's event has a string. The remote controller converts; the schema allows both.
10. **Child markers are not shown.** `subagent.*` / `pipeline.call.*` markers and the children's own
    streams are on the wire, but the remote controller folds them as unknown events (nothing shown).
11. **Visitor auth needs owners.** The gateway refuses GatewayAuth `visitor` without
    `ISessionBackend.ownerOf`; the Temporal backend has none (and its `create` ignores `owner`), so
    visitors work on Cloudflare (and the reference), not on the Temporal swarm.
12. **The VS Code extension's gateway is its own implementation** (`apps/vscode/src/gateway.ts`), a
    subset with differences: the answer's 202 is `{ accepted: true }` (not `{ requestId, kind }`),
    the state is `{ sessionId, status, turn }` only, no `steer`, no subagents / pipelines /
    `healthz` / `readyz`, `retry: 1000` (not 2000), no keep-alive, 429 `queue_full` (a code the swarm
    does not have), a malformed message id replaced instead of refused (400 `invalid_id`), the
    cursor's attempt always 1.
13. **SSE frames are not OpenAPI.** OpenAPI 3.1 cannot type an event stream's frames: the document
    points at `events.schema.json` through the `x-sse-frame` extension.

### Core (the two cores against the same scenarios)

The run's surface differs - Node `agent.run({ input, history })` resolving
`{ text, iterations, compactedHistory?, ... }`, the browser core `agent.run(goal, opts)` with the
conversation in its memory, resolving `{ final, steps, applied, stopped, goal, skills, ... }` - so
each harness maps it to the contract's result. And the model's structured replies differ: a plan
step is `{ id, description, expectedOutcome, ... }` for Node and `{ description, ... }` for the
browser; a replanner decision is `{ mode, reason, newPlan? }` for Node and
`{ decision, reason, plan? }` for the browser; the system prompts' role words differ in case
("You are the Planner" / "You are the PLANNER") and the compaction prompts differ entirely. Per
scenario (`expect.cores` in the files):

The Dart core (`dart`) behaves as the browser core in every row below.

| Scenario | Node core | Browser core |
| --- | --- | --- |
| every run | no `run.start` | starts with `run.start` |
| `direct-answer` | `replan.decision` (cause `last-step`) for the replanner it did not ask | no `replan.decision`; `plan.step-added` after `plan.created` |
| `plan-two-steps` | `plan.step-added` BEFORE `plan.created`; `replan.decision` for skipped replanners (`clean-step`, `last-step`) | `plan.step-added` AFTER `plan.created`; none |
| `approval-denied` | approval id a UUID | approval id `approval-<time>-<n>` |
| `compaction-triggered` | the compacted history on the result (`compactedHistory`) | kept in its memory, not on the result |
| `output-cap-hit` | a `log` event (warn) names the cut | no event (its logger only) |
| `replanner-unparseable` | one call; `error` (phase `replan`), a warn `log`, `replan.decision` with `failed: true` | the call retried once (`retry`), then `continue` with an empty reason, no `failed`, no `error` |

Events only one core has: Node `log`, `run.parked`, `journal.diverged`, `lease.lost`,
`revisions.exceeded`; the browser `run.start`, `stopped`, `file.written` / `file.deleted`,
`mcp.app`, `model.load`, `session.acquired` / `session.busy`.

## This package

TypeScript run by Node's type stripping (Node ≥ 22.6), no build. `pnpm nx typecheck`,
`format:check` and `test` (`tests/`: the documents against the gateway's code, real traffic
against the documents with two mutation checks, the runner against the reference over a socket,
the client traces up to date, both cores against the core scenarios).
