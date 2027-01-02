# @dudko.dev/agent-protocol

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-protocol.svg)](https://www.npmjs.com/package/@dudko.dev/agent-protocol)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-protocol.svg)](https://www.npmjs.com/package/@dudko.dev/agent-protocol)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-protocol.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-protocol)](https://github.com/dudko-dev/agents/commits/main/packages/agent-protocol)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-protocol-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/protocol/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol)

The seam between an agent backend, its chat clients and its storage - and between the agent cores
themselves - as a language-neutral, versioned contract, with conformance runners.
**Protocol version `1`.**

It is for people who implement:

- a **backend** (a gateway another app embeds - Go, Rust, anything) that the web UI
  (`<dd-agent-chat backend="...">`, `createRemoteAgentController` of `@dudko.dev/agent-web-ui`)
  and the Flutter UI can talk to;
- a **client** of any such backend;
- a **storage** layer for the agent on some platform;
- a **core** (a port of the agent itself: planner / executor / replanner / synthesizer, tools,
  approvals, questions, compaction, limits, events) that must behave like the existing ones.

| What | Where |
| --- | --- |
| The HTTP + SSE API (OpenAPI 3.1) | [`spec/openapi.yaml`](spec/openapi.yaml) |
| The event stream's payloads (JSON Schema 2020-12) | [`spec/events.schema.json`](spec/events.schema.json) |
| Gateway conformance: scenarios, run by `agent-protocol gateway` | [`conformance/scenarios/`](conformance/scenarios) |
| Client traces (replay and compare your state) | [`conformance/client-traces/`](conformance/client-traces) |
| Reducer traces (a core's events folded by the web UI) | [`conformance/reducer-traces/`](conformance/reducer-traces) |
| Core conformance: scenarios, run by `agent-protocol core` | [`conformance/core/scenarios/`](conformance/core/scenarios) |
| The storage contract: model, ports, scenarios, fixtures, run by `agent-protocol storage` | [`storage/`](storage/README.md) |

Everything describes what the project's own gateways, web UI and cores **do**. Where they disagree
or lean on an undocumented detail, it is listed under [Known gaps](#known-gaps).

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| **[`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/)** (this package) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm install --save-dev @dudko.dev/agent-protocol
```

Or run the command without installing it: `npx @dudko.dev/agent-protocol --help`. Node 18 or
newer.

## A complete example

`check.mjs`: check one frame of an event stream against the schema, and run the storage scenarios
against the reference backend that is in the package.

```js
import { createContract } from '@dudko.dev/agent-protocol'
import {
  createMemoryBackend,
  loadStorageScenarios,
  runStorageScenarios,
} from '@dudko.dev/agent-protocol/storage'

const contract = createContract()
const problems = contract.frame({
  cursor: '1:1:4',
  turn: 1,
  event: { type: 'final', text: 'Hello.', runId: 'r1', seq: 4, attempt: 1 },
})
console.log(problems.length === 0 ? 'the frame conforms' : problems.join('\n'))

const reports = await runStorageScenarios(() => createMemoryBackend(), loadStorageScenarios())
console.log(`${reports.filter((r) => r.ok).length}/${reports.length} storage scenarios passed`)
```

```bash
node check.mjs
```

## The command line

```bash
# a gateway (any language) whose agent uses the conformance profile on the model at --model
npx @dudko.dev/agent-protocol gateway \
  --gateway http://127.0.0.1:4000 --model http://127.0.0.1:4100/v1

# a storage backend behind a stdio harness (without `-- ...`: the reference, in memory)
npx @dudko.dev/agent-protocol storage -- ./my-storage-harness

# an agent core behind a harness
npx @dudko.dev/agent-protocol core --harness "./my-core-harness"
```

| Command | Options |
| --- | --- |
| `gateway` | `--gateway <url>`, `--model <url>` (both required), `--token <bearer>`, `--only a,b`, `--timeout <ms>`, `--json` |
| `storage` | `--scenario <name>` (may be repeated), `--require-all`, `-- <harness command>` |
| `core` | `--harness "<command>"` (required), `--only a,b`, `--timeout <ms>`, `--require-all`, `--verbose`, `--json` |

Each command takes `--help`. The exit code is 0 when everything that ran passed, 1 when a scenario
failed, 2 for a wrong command line. A scenario that cannot run (a storage operation the backend
does not have, a core scenario that needs MCP servers) is reported as skipped; `--require-all`
makes a skip fail.

## The library

| Import | What is in it |
| --- | --- |
| `@dudko.dev/agent-protocol` | `runConformance` (the gateway runner), `runScenario`, `loadScenarios`, `loadSpec` and `createContract` (the validators of answers and frames), `startScriptedModel`, the SSE parser and cursor helpers, the matchers, `PROTOCOL_VERSION` |
| `@dudko.dev/agent-protocol/storage` | the contract's types and constants, `loadStorageScenarios`, `runStorageScenarios`, `createProcessBackend` (a harness over stdio), `createMemoryBackend` (the reference), `loadPorts`, `loadModelSchema`, `createStorageContract` |
| `@dudko.dev/agent-protocol/core` | `runCoreConformance`, `loadCoreScenarios`, the harness contract's types and environment variable names |

The documents, scenarios, fixtures and traces are files of the package, importable by path - for
example `@dudko.dev/agent-protocol/spec/openapi.yaml` or
`@dudko.dev/agent-protocol/conformance/scenarios/question.json` (`require.resolve` gives the file's
location, for a program in another language to read).

## The npm version and the protocol version

The **protocol version** is what is on the wire: every answer carries
`agent-protocol-version: 1`. The **npm version** of this package is its own.

- An addition that an older client can ignore - a new event type, a new optional field, a new
  route, a new scenario - keeps the protocol version `1` and comes in a new release of the package.
- A change that would break an older client or server is a new protocol version.
- While the package is `0.x`, a release may rename or move files and exports. If you read files by
  path, pin the version you read.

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
version it does not know, saying so; a server that names none is taken as version `1`. The runner
fails a gateway whose answers do not name it.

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
- A call that would change the app itself (the agent configuring it, through settings and actions
  the host declares) says so on its `tool.approval-requested` in `change`: what, from which value
  to which, from the host's own data. It is optional, and asked every time.
- `beyondGrant: true` on that event: the tool is outside the list the run may use without the person
  (a run of a schedule has one), so the person must answer it: it has no time limit, and an earlier "always" does not
  answer it.

## Implementing a backend: the gateway scenarios

Serve the API, run your agent with the **conformance profile**, and point the runner at it:

```bash
npx @dudko.dev/agent-protocol gateway \
  --gateway http://127.0.0.1:4000 --model http://127.0.0.1:4100/v1
```

The runner LISTENS at `--model` (a scripted OpenAI-compatible Chat Completions endpoint: no key, no
network) and plays every scenario of `conformance/scenarios/` against `--gateway`: the HTTP
requests in order, the model's replies per scenario, the expected events as matchers. It also
checks every answer against `openapi.yaml`, every frame against `events.schema.json`, and the
stream's cursor rules (nothing twice, a reconnect resumes strictly after its cursor, a replay from
the start is the same stream).

**The conformance profile** - what your gateway's agent must have while the runner drives it:

- its model: the OpenAI-compatible base URL `--model`, model id `conformance`, streaming or not;
- a plain tool loop (no planner, no synthesizer). The model answers by the request's shape: a
  request with `response_format` (JSON mode) gets the scenario's JSON, a conversation with N tool
  results its N-th reply;
- a read-only tool `lookup({ query })` returning `{ "result": "found: <query>" }`, run without
  asking;
- a tool `write_note({ text })` returning `{ "saved": true, "chars": <length> }`, behind an
  approval (`ask`): the turn PARKS on it until the client answers;
- the `ask_user` tool (a question with 2-6 options), PARKING the turn until the client answers;
- auth `none` (or pass `--token`).

Two implementations pass every scenario and can be read: the reference backend, the project's
gateway handler on an in-memory platform with the Node agent
([`reference/`](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/reference)), and the gateway of the Rust crate
([`src/gateway/`](https://github.com/dudko-dev/agents/tree/main/packages/agent-rust/src/gateway)).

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

A scenario is JSON: the steps to take and the expected answers as matchers (subset objects,
`$present`, `$absent`, `$type`, `$oneOf`, `$contains`, `$var`, `$gte`, `$includes`). A port may read
the same files and play them itself.

## Implementing a client: the client traces

`conformance/client-traces/<scenario>.json` is, for each scenario with a stream, what the web UI
does with it: the message it sent (`input`), the state after the send (`initial`), and for every
frame of the stream as the reference backend served it (`steps[].frame`: `id` and `data`) the
state the web UI's remote controller reached (`steps[].state`: `createRemoteAgentController`'s
snapshot - the remote controller folding the stream through `agentStateReducer` - without its raw
event log). Replay the frames into your client's own state and compare what your UI shows: the
status, the transcript (`messages`), the steps and their tool calls, the approvals and questions,
the queue, the answer, the usage. Ids are drawn from a counter, clock fields are 0, and the
controller's clock is the frame's index.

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

The Flutter client ([`agent-flutter`](https://github.com/dudko-dev/agents/tree/main/packages/agent-flutter)) replays every trace
and compares the whole state after each frame.

## Core conformance

For a PORT of the agent core. `conformance/core/scenarios/*.json` each give the agent's
configuration (by the names the cores share: `planning`, `synthesize`, `maxIterations`,
`compaction`, `limits`, ...), tools as stubs with fixed results (or errors), the approval mode,
rules and the person's answers, the answer to `ask_user`, the conversation before, the goal, the
model's replies keyed by STAGE (from the system prompt's role: "You are the Planner / Executor /
Replanner / Synthesizer", or a compaction call), and what must happen: the events in order
(matchers), events that must not happen, the result, and the stages the model was asked.

```bash
npx @dudko.dev/agent-protocol core --harness "<command>" [--only a,b] [--verbose]
```

The runner serves the scripted model, starts the HARNESS command once per scenario and compares.
**The harness contract** (the types are exported by `@dudko.dev/agent-protocol/core`):

- in: the scenario JSON on stdin; the model's base URL in `AGENT_CONFORMANCE_MODEL_URL`, its id in
  `AGENT_CONFORMANCE_MODEL`;
- out, one JSON object per line on stdout: `{"harness": {"core": "<name>", "version": "<x>"}}`
  first, then `{"event": <AgentEvent>}` for every event in order, then
  `{"result": {"text", "steps", "stopped", "usage": {"inputTokens", "outputTokens", "totalTokens"}, "raw"?}}`
  - or `{"error": {"message"}}` when the run throws. An Error inside an event is printed as
  `{"name", "message"}`. Nothing else on stdout; stderr is free; exit 0.

**The scenarios with `mcp`** need MCP servers, which the package does not ship: the command skips
them and says so. A program that has such servers runs them through `runCoreConformance({ harness,
mcp })`: the runner then puts `{ "<name>": { "url", "protocol", "transport"? } }` in
`AGENT_CONFORMANCE_MCP_SERVERS`, and the harness connects them through its core's own MCP client
(Streamable HTTP, `protocol` 'legacy' or 'modern'; with `transport: 'sse'` the deprecated HTTP+SSE
transport, `url` being its stream; with `enterprise` - `{ idTokenEndpoint, idp, as }` - through its
core's enterprise-managed provider) and adds their tools, named `<server>__<tool>`; with
`skills: true` the server also serves skills and the harness connects with its core's
`skills: true`. The servers the scenarios expect are the project's test servers
([`test-servers`](https://github.com/dudko-dev/agents/tree/main/packages/test-servers)).

The project's cores have harnesses to read:
[Node and browser](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol/conformance/core), [Dart](https://github.com/dudko-dev/agents/blob/main/packages/agent-dart/bin/conformance_harness.dart),
[Rust](https://github.com/dudko-dev/agents/blob/main/packages/agent-rust/src/bin/conformance_harness.rs). Each passes every
scenario.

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
| `mcp-tool-call` | `mcp`: two MCP servers the runner starts (test servers), one on the 2025 revisions and one on 2026-07-28; their tools mounted as `<server>__<tool>`, one of each called, the servers' answers the tools' results |
| `mcp-legacy-sse` | `mcp`: one MCP server on the deprecated HTTP+SSE transport (2024-11-05: the stream names where to POST, the answers come back on it); its tool mounted and called |
| `mcp-legacy-sse-drop` | `mcp`: the same transport, its stream cut when the first call arrives (the call taken, never run): the call in flight fails (`ok: false`) and is never sent again; the core opens a new stream by itself - a new session, initialize again - and the next call, under the same mounted name, is answered |
| `mcp-enterprise` | `mcp`: one MCP server (2026-07-28) behind enterprise-managed authorization the runner starts with the test enterprise IdP: the core's enterprise provider gets a token with no human step (ID token -> ID-JAG at the IdP -> access token at the authorization server); its tool mounted and called |
| `mcp-skill-read` | `mcp`: a server that serves skills, connected with `skills: true`: the model loads one (`load_skill`), the core verifies its SKILL.md and asks the person with the skill's own text (`tool.approval-requested` with `skill`), on a yes the text reaches the model under the third-party preamble (`skill.activated` with its `server`), and a file of it is read as text |
| `learned-lesson` | `learning: true`: the model writes a lesson down with `save_skill`; the core keeps it as a skill of its own and says so (`skill.learned`: its normalized name, the description, a source without its query - never the instructions) |

The model's JSON replies are SUPERSETS of what both cores take (a plan's step with `id`,
`description`, `expectedOutcome`; a replanner decision with both `mode` and `decision`): see below.
Where the cores legitimately differ, the scenario's `expect.cores.<core>` says how, with a `note` -
checked for that core only.

## Known gaps

Where the implementations differ from each other or from what a reader would expect.

### Gateway and client (the wire)

- **`steer` in the 202 is not reliable.** The Temporal backend only signals, so the gateway
  answers `steer: true` even when no turn ran; the Cloudflare backend (and the reference) answer
  what the session decided. The web client does not rely on it: a message it sent waits until the
  stream says where it went (`message.delivered`, or a `turn.started` that takes it).
- **`retry.attempt` means two things.** The core's `retry` event has an `attempt` of its own (the
  retry's number) and the run's tag of the same name (the run's attempt), so a gateway cannot take
  the cursor's attempt from a `retry` event.
- **`error.error` has two shapes.** Stored by a server it is `{ name, message }`; the browser
  core's event has a string. The remote controller converts; the schema allows both.
- **Child markers are not shown.** `subagent.*` / `pipeline.call.*` markers and the children's
  own streams are on the wire, but the remote controller folds them as unknown events (nothing
  shown) - and so a child's own question or approval is not offered there either.
- **Visitor auth needs owners.** The gateway refuses GatewayAuth `visitor` without
  `ISessionBackend.ownerOf`; the Temporal backend has none (and its `create` ignores `owner`), so
  visitors work on Cloudflare (and the reference), not on the Temporal swarm.
- **The VS Code extension's gateway is its own implementation**
  ([`gateway.ts`](https://github.com/dudko-dev/agents/blob/main/apps/vscode/src/gateway.ts)),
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
- **SSE frames are not OpenAPI.** OpenAPI 3.1 cannot type an event stream's frames: the
  document points at `events.schema.json` through the `x-sse-frame` extension.
- **No swarm port asks the person questions.** The wire, the gateway (a question is a `tool`
  item: `{ output: <answer> }`, checked and held like an approval) and the web client
  (`pendingQuestions`, `answerQuestion`) carry `ask_user` end to end - the reference backend and
  the `question` / `early-answer` scenarios and traces show it - but the swarm deployments
  (Temporal, Cloudflare, Google Cloud, AWS, the support Worker) do not configure `askUser`. One
  that did would also need a check of its own for a website's visitors: `answerKinds` names kinds,
  and allowing `tool` lets a visitor answer any deferred tool's item, not only a question.

### Core (the cores against the same scenarios)

The run's surface differs - Node `agent.run({ input, history })` resolving
`{ text, iterations, compactedHistory?, ... }`, the browser core `agent.run(goal, opts)` with the
conversation in its memory, resolving `{ final, steps, applied, stopped, goal, skills, ... }` - so
each harness maps it to the contract's result. And the model's structured replies differ: a plan
step is `{ id, description, expectedOutcome, ... }` for Node and `{ description, ... }` for the
browser; a replanner decision is `{ mode, reason, newPlan? }` for Node and
`{ decision, reason, plan? }` for the browser; the system prompts' role words differ in case
("You are the Planner" / "You are the PLANNER") and the compaction prompts differ entirely. Per
scenario (`expect.cores` in the files):

The Dart core (`dart`) and the Rust core (`rust`) behave as the browser core in every row below.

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
`mcp.app`, `mcp.call-waiting` / `mcp.call-resumed`, `model.load`, `session.acquired` /
`session.busy`.

## Limits

- The runners check what the scenarios cover. Passing them is not a proof of the whole documents.
- The gateway runner needs an agent with the conformance profile: it cannot test a gateway whose
  agent has other tools or calls another model.
- `agent-protocol core` skips the five scenarios with `mcp` (see [Core conformance](#core-conformance)).
- The reference gateway and the harnesses of the project's cores are not in the package; they are
  in the [repository](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol).
- The `storage` scenarios' rules are in [`storage/README.md`](storage/README.md); why the contract
  is built the way it is, in [`docs/design.md`](https://github.com/dudko-dev/agents/blob/main/packages/agent-protocol/docs/design.md).

## License

MIT
