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
| Reducer traces (a core's events folded by the web UI) | [`conformance/reducer-traces/`](conformance/reducer-traces) |
| Core conformance: scenarios + runner + harnesses | [`conformance/core/scenarios/`](conformance/core/scenarios), [`conformance/core-runner.ts`](conformance/core-runner.ts), [`conformance/core/`](conformance/core) |
| The reference backend (Node, in memory) | [`reference/`](reference) |
| Why it is built this way | [`docs/design.md`](docs/design.md) |

Everything describes what the code **is** today (`examples/swarm-shared`'s gateway, the ui
package's remote controller, the two cores). Where they disagree or lean on an undocumented
detail, it is listed under [Known gaps](#known-gaps).

## The API in one page

A **session** is a conversation. A **message** starts a **turn**; messages that arrive while a turn
runs queue behind it and become the next turn together - or, with `"steer": true`, go INTO the
running turn. A turn is one run of the agent. It may **park** on items a person (or an outside
system) answers - a tool call to approve, a question, a tool result from outside - and goes on as
the SAME turn once every item is answered.

| Route | What |
| --- | --- |
| `POST /sessions` `{ message?, id?, context?, thinking? }` | 201 `{ sessionId, messageId? }` - start a session (with its first message) |
| `POST /sessions/{id}/messages` `{ text, id?, steer?, context?, thinking? }` | 202 `{ messageId, steer? }` - queue a message, or steer the running turn; `thinking` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; absent = the agent's config) is the reasoning effort of the turn it starts - the latest of a turn's messages wins, a parked turn keeps it, anything else is 400 `invalid_thinking` |
| `POST /sessions/{id}/answers/{requestId}` | 202 `{ requestId, kind, child?, held? }` - answer a parked item: `{ approved, reason? }` for `approval`, `{ output }` / `{ error }` for `tool` (an `ask_user` question: `{ output: { choice: [label] } }`); answerable the moment its event is on the stream (`held`: taken before the park was recorded) |
| `POST /sessions/{id}/stop` `{ end? }` | 202 `{ stopping: true, ending? }` - stop the turn (and drop the queue); `end` ends the session |
| `GET /sessions/{id}` | the session's state (status, queue, parked items, history, turn records) |
| `GET /sessions/{id}/events` | **the event stream** (SSE) - below |
| `GET /sessions/{id}/subagents`, `/pipelines` and their `/events` | static children of a parked turn, each with its own stream |
| `GET /healthz`, `/readyz` | health (no auth) |

**The version is on the wire**: every answer carries `agent-protocol-version: 1` (exposed to a
listed CORS origin), and `GET /sessions/{id}` says `protocolVersion: "1"`. A client refuses a major
version it does not know, saying so; a server that names none is one from before the header (1).
The runner fails a gateway whose answers do not name it.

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

A second implementation, not on swarm-shared's handler: the Rust port's gateway
(`packages/agent-rust/src/gateway/`, the cargo feature `gateway`; the profile is
`src/bin/gateway.rs`). It passes every scenario too (`pnpm nx run agent-rust:rust:server-conformance`,
run by CI's "Rust core" job). It is in memory, and a waiting turn there is shown as parked while
its run stays alive (its README says what else it is not).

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
| `thinking` | a message's `thinking` reaches the turn's model calls (`reasoning_effort`) |
| `early-answer` | the question answered the moment its event is on the stream (no poll): 202, never a 404; the same turn goes on; the state's `protocolVersion` |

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

What the web client does, and a client of yours should too:

- **reads the version** of every answer (`agent-protocol-version`) and refuses a major it does not
  know, in words; no header = 1;
- **steers**: a message typed while a turn runs is sent with `steer: true` and shown queued; the
  stream's `message.queued` / `message.delivered` name it by `messageId` (their own `id` is the
  run's control's), and it moves into the turn as a note - never a turn of its own (the `steering`
  trace: one note, nothing queued at the end). A turn that ends before it took it, or a gateway
  that refuses steering (`steer_not_allowed`: sent again without `steer`), makes it the next turn;
- **answers questions**: `user.question-asked` is a pending question (`pendingQuestions` in the
  `question` and `early-answer` traces) until `user.question-answered`; the answer is
  `{ output: <answer> }` on the answers route;
- **keeps one card per request id**: a resumed attempt asks the same approval again (the `approval`
  trace's frame `1:2:5`), which is the same card, not a second one;
- **answers at once**: a request is answerable the moment its event is on the stream.

The traces are generated from a real run (`scripts/client-traces.ts`; ids drawn from a counter,
clock fields zeroed, the controller's clock the frame's index) and checked in CI:

```bash
pnpm --filter @dudko.dev/agent-protocol traces          # write them again
pnpm --filter @dudko.dev/agent-protocol traces:check    # fail when they are stale
```

A change to the gateway, the core's events or the ui package's reducer that changes them changes
them in the same pull request.

### The reducer traces: an agent on the device

`conformance/reducer-traces/<scenario>.json` is for a client that runs the agent itself (the
Flutter package's local controller): the events the BROWSER core emitted for a core scenario
(`events`, clock fields 0, ids from a counter) and the state the web UI's `agentStateReducer`
reached after them (`checkpoints[].state` after event `checkpoints[].after`; event `i` folded with
`at` = 1 700 000 000 000 + (i + 1) × 1000) - after every event of the run but its usage and text
deltas, and after a node's steps. Today the Orchestrator mode's scenarios (`orchestrator-review-loop`,
`orchestrator-node-failed`): the graph's versions, its run as the pipeline view folds it (the
nodes, the edges that fired, each visit's steps and tool calls, the run settled at its end), the
transcript. Fold the events into your own state and compare at each checkpoint.

```bash
pnpm --filter @dudko.dev/agent-protocol traces:reducer   # write them again
```

`tests/reducer-traces.test.ts` fails when they are stale.

The Flutter client (`packages/agent-flutter`) replays every trace into its remote controller and
compares the whole state after each frame (`test/traces_test.dart`), and plays every gateway
scenario through that controller against the reference backend (`test/reference_test.dart`).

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
  `AGENT_CONFORMANCE_MODEL`; when the scenario has `mcp.servers`, the runner starts those MCP
  servers (the test MCP server of `packages/test-servers`: tools `echo`, `secret`, `boom`) for the
  run and puts `{ "<name>": { "url", "protocol", "transport"? } }` in
  `AGENT_CONFORMANCE_MCP_SERVERS`: the harness connects them through its core's own MCP client
  (Streamable HTTP, `protocol` 'legacy' or 'modern'; with `transport: 'sse'` the deprecated
  HTTP+SSE transport, `url` being its stream; with `enterprise` - `{ idTokenEndpoint, idp, as }`,
  the client's credentials at the test enterprise IdP and authorization server and where a fresh
  ID token is fetched - through its core's enterprise-managed provider) and adds their tools, named
  `<server>__<tool>`; with `skills: true`, the server also serves skills (2026-07-28) and the
  harness connects with its core's `skills: true`;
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
The Rust port, `packages/agent-rust/src/bin/conformance_harness.rs` (core `rust`;
`pnpm nx run agent-rust:rust:conformance`, run by CI's "Rust core" job), passes every scenario
too: the MCP ones go through its own client and the Orchestrator ones through its own engine. It
behaves as the browser core in the rows below.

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
| `subagent-spawned` | `subagents.dynamic`: the model starts a helper (`spawn_subagent`); its events nested, its tokens charged, its answer the tool's result |
| `subagent-refused` | a `spawn_subagent` call that names a model: refused (a failed call), no helper starts |
| `triage-direct` | `planning: 'auto'`: the Triage question to the language model says one piece of work, so no planner runs |
| `tool-search` | `toolSelectionStrategy: 'search'`: `find_tools`, `tools.discovered`, the found tool offered and called |
| `orchestrator-review-loop` | `mode: 'orchestrator'`: a graph (draft, review, build) the engine runs, each node a helper; the reviewer sends the work back once, the editor keeps the graph, and on its last visit the reviewer's way on is taken - the loop ends in the builder, whose words are the answer |
| `orchestrator-node-failed` | `mode: 'orchestrator'`: a node whose step says [BLOCKER] in one sentence fails its visit; the editor keeps the graph, so it stops there, the next node never runs and the synthesizer says what failed |
| `mcp-tool-call` | `mcp`: two MCP servers the runner starts (`packages/test-servers`), one on the 2025 revisions and one on 2026-07-28; their tools mounted as `<server>__<tool>`, one of each called, the servers' answers the tools' results |
| `mcp-legacy-sse` | `mcp`: one MCP server on the deprecated HTTP+SSE transport (2024-11-05: the stream names where to POST, the answers come back on it); its tool mounted and called |
| `mcp-legacy-sse-drop` | `mcp`: the same transport, its stream cut when the first call arrives (the call taken, never run): the call in flight fails (`ok: false`) and is never sent again; the core opens a new stream by itself - a new session, initialize again - and the next call, under the same mounted name, is answered |
| `mcp-enterprise` | `mcp`: one MCP server (2026-07-28) behind enterprise-managed authorization the runner starts with the test enterprise IdP: the core's enterprise provider gets a token with no human step (ID token -> ID-JAG at the IdP -> access token at the authorization server); its tool mounted and called |
| `mcp-skill-read` | `mcp`: a server that serves skills, connected with `skills: true`: the model loads one (`load_skill`), the core verifies its SKILL.md and asks the person with the skill's own text (`tool.approval-requested` with `skill`), on a yes the text reaches the model under the third-party preamble (`skill.activated` with its `server`), and a file of it is read as text |
| `learned-lesson` | `learning: true`: the model writes a lesson down with `save_skill`; the core keeps it as a skill of its own and says so (`skill.learned`: its normalized name, the description, a source without its query - never the instructions) |
| `bare-blocker` | a step that says the blocker sentinel without its brackets (`BLOCKER: why`, as a small model writes it): the leading bare word counts - the step is blocked, its summary is the reason without the word, the replanner is asked |

The model's JSON replies are SUPERSETS of what both cores take (a plan's step with `id`,
`description`, `expectedOutcome`; a replanner decision with both `mode` and `decision`): see below.
Where the cores legitimately differ, the scenario's `expect.cores.<core>` says how, with a `note` -
checked for that core only.

## Known gaps

Found while writing the contract. Numbers are for reference in issues.

### Gateway and client (the wire)

The numbers stay as they were first written (1-5 and 7 are fixed and gone), so an issue that cites
one still names the same gap.

- **6. `steer` in the 202 is not reliable.** The Temporal backend only signals, so the gateway
  answers `steer: true` even when no turn ran; the Cloudflare backend (and the reference) answer
  what the session decided. The web client does not rely on it: a message it sent waits until the
  stream says where it went (`message.delivered`, or a `turn.started` that takes it).
- **8. `retry.attempt` means two things.** The core's `retry` event has an `attempt` of its own (the
  retry's number) and the run's tag of the same name (the run's attempt); the VS Code gateway had
  to stop using it as the cursor's.
- **9. `error.error` has two shapes.** Stored by a server it is `{ name, message }`; the browser
  core's event has a string. The remote controller converts; the schema allows both.
- **10. Child markers are not shown.** `subagent.*` / `pipeline.call.*` markers and the children's
  own streams are on the wire, but the remote controller folds them as unknown events (nothing
  shown) - and so a child's own question or approval is not offered there either.
- **11. Visitor auth needs owners.** The gateway refuses GatewayAuth `visitor` without
  `ISessionBackend.ownerOf`; the Temporal backend has none (and its `create` ignores `owner`), so
  visitors work on Cloudflare (and the reference), not on the Temporal swarm.
- **12. The VS Code extension's gateway is its own implementation** (`apps/vscode/src/gateway.ts`),
  a subset with differences. It does speak the version (`agent-protocol-version`, `protocolVersion`)
  and steering (`steer: true` into the running turn through the run's control, `messageId` on the
  steering events, `turn.ended.steered`), and the web client's questions and one-card-per-id apply
  to it as they are. It differs in: the answer's 202 is `{ accepted: true }` (not
  `{ requestId, kind }`) and its 409 code `answered` (not `already_answered`); approvals only (the
  runner configures no `ask_user`, so no `tool` item ever parks); no `held` answers (not needed: a
  turn waits for its answer from the gate's first line, before the card is on the stream); the
  state is `{ sessionId, status, turn, protocolVersion }` only; no subagents / pipelines /
  `healthz` / `readyz`; `retry: 1000` (not 2000); no keep-alive; 429 `queue_full` (a code the
  swarm does not have); a malformed message id replaced instead of refused (400 `invalid_id`); the
  cursor's attempt always 1; no CORS (it is reached only over the webview's bridge).
- **13. SSE frames are not OpenAPI.** OpenAPI 3.1 cannot type an event stream's frames: the
  document points at `events.schema.json` through the `x-sse-frame` extension.
- **14. No swarm port asks the person questions.** The wire, the gateway (a question is a `tool`
  item: `{ output: <answer> }`, checked and held like an approval) and the web client
  (`pendingQuestions`, `answerQuestion`) carry `ask_user` end to end - the reference backend and
  the `question` / `early-answer` scenarios and traces show it - but no swarm port (Temporal,
  Cloudflare, Google Cloud, AWS, the support Worker) configures `askUser`, and none is turned on
  here: it needs a setting of its own on each port, and for a website's VISITORS one more thing
  first - `answerKinds` names kinds, and allowing `tool` would let a visitor answer ANY deferred
  tool's item, not only a question; a kind (or a check) for questions alone comes before that.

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
