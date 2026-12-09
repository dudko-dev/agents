# dudko_agent (Dart)

A **plan → execute → replan → synthesize** LLM agent in pure Dart - the Dart VM, Flutter on
every platform (mobile, desktop) and Flutter web. It is the port of the browser core
[`@dudko.dev/agent-web`](../agent-web): the same configuration fields, the same event names and
shapes (`toJson()` gives exactly the objects the TypeScript core emits), the same prompts and the
same decisions. Bring your own key: every call goes from the app straight to the provider.

No Flutter dependency: this package is the engine. The Flutter package (secure key storage, a
local database, the chat UI) builds on it.

## Use

```dart
import 'package:dudko_agent/dudko_agent.dart';

final agent = await createAgent(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic', // 'openai' | 'google' | 'openai-compatible' | 'xai' | 'deepseek'
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic', // the key is read from `credentials`, never kept in the config
  ),
  credentials: myCredentialStore, // implements CredentialStore
  tools: {
    'lookup': defineTool(
      description: 'Look up an order by id.',
      readOnly: true,
      inputSchema: const {
        'type': 'object',
        'properties': {'id': {'type': 'string'}},
        'required': ['id'],
      },
      execute: (input, options) async => lookup((input as Map)['id'] as String),
    ),
  },
  toolApproval: ToolApprovalConfig(
    mode: ToolApprovalMode.askWrites,
    onRequest: (req, ctx) async => ToolApprovalDecision(await askThePerson(req)),
  ),
));

final result = await agent.run(
  'Where is order 42?',
  RunOptions(onEvent: (event) => print(event.toJson())),
);
print(result.finalText);
```

`run` streams typed events - `run.start`, `plan.created`, `step.start`, `step.tool-call`,
`step.tool-result`, `replan.decision`, `final.text-delta`, `final`, `usage`, `error`, ... - each a
class of the sealed `AgentEvent` hierarchy, numbered `seq` / `attempt` like the browser core's.

## What is in it

- **Providers over plain HTTP** (`package:http`, Server-Sent Events read by hand): OpenAI-compatible
  Chat Completions (OpenAI, OpenRouter, DeepSeek, xAI, Qwen, Kimi, Ollama, LM Studio, llama.cpp,
  vLLM - any `baseURL`), Anthropic Messages, Google Gemini. Text, streaming, native tool calls,
  structured output (JSON Schema), thinking, retries of 408 / 409 / 429 / 5xx. A provider is one
  class implementing `LanguageModel`; `registerProvider` adds a provider type to the registry.
- **Two tool modes**: native function calling, and the prompted JSON salvage (`parse.dart`) for
  small local models; `selectToolMode` picks per model, `toolMode` forces one.
- **Tools**: `defineTool`, the consent gate (`toolApproval`: `autopilot` / `ask-writes` / `ask-all`
  / `read-only`, rules by name or glob, "always allow", a bounded wait), the tool-call budget
  (`maxToolCalls`), the cap on what the model sees of a result, `ask_user` (`askUser`).
- **The agent**: planner, executor (with `executorTiers` and escalation), replanner, synthesizer;
  `planning: false`, `synthesize: 'auto'`, `replanAfter`; per-call output caps as shares of the
  window, run-level token limits, `chatTimeoutMs` paused while a person is asked, thinking per
  stage, context editing inside a step, history and step-log compaction with the same
  `estimateTokens`; `RunControl` (messages into a running run, `subagents()`, `stopSubagent(id)`);
  a `ContextStore` with `MemoryStore`; `runErrorOf`.
- **Subagents**: `createSubagentTool` (a subagent the host defines: `{ task }` and optional named
  `profiles`, its host tools behind the PARENT's consent gate, `maxConcurrent`, `timeoutMs` that
  does not count a person's wait, `outputMaxChars`) and `subagents: SubagentsConfig(dynamic: ...)`
  - the model starts helpers itself with `spawn_subagent` (a task, an optional role, a subset of
  its own tools by name; nothing it writes can name a model, a limit or an approval mode - any
  other key is refused), each helper on the caller's models and the SAME consent state, a share
  of what is left of the caller's budgets, its calls counted on every run above it, `maxDepth`,
  `maxChildren`, `maxConcurrent`, `timeoutMs`. Events: `subagent.start` (with `parentId`, `depth`,
  `dynamic`, `role`, `tools`), `subagent.event` (the child's events nested, at any depth),
  `subagent.complete`, `subagent.error` (`stopped` when the host stopped it); the child's tokens
  charged to the parent (`usage`, phase `subagent`).
- **The decision model** (`decisionModel`, `decision`): a [DecisionModel] of yours, or a
  `DecisionModelSpec` the agent resolves - Google's, OpenAI's and OpenRouter's Decisions APIs, or an
  OpenAI-compatible server of yours that returns token logprobs (the question as a lettered
  multiple choice cut to one token). Asked for the replanner's continue / finish and the triage;
  below `confidenceThreshold` (0.8), on an error, a timeout or an answer that is not an option, the
  ordinary model call runs. Its request goes through a guarded post: the API's origin only, POST,
  no redirect, the answer bounded in bytes and time, no private address unless
  `allowPrivateNetwork`. Events `decision`, `usage` (phase `decision`, `decisionCalls`).
- **Triage** (`planning: 'auto'`): one short question first - one piece of work (a direct step, no
  planner) or a plan - to the decision model, else the light tier or the planner's model; whatever
  fails, it plans. Event `triage.decided`.
- **Tool search** (`toolSelectionStrategy: 'search'`, or `'auto'` above `toolSearchThreshold` (40)
  tools or a quarter of the window): the executor starts with `find_tools` (keyword search over the
  catalogue), the tools it finds are offered from the next round on (`tools.discovered`); the
  planner sees the catalogue grouped and shortened.
- **Persistence and resume** (`persistence: RunPersistence(...)`, `RunOptions(resumeFromRunId:)`,
  `RunOptions(runId:)`): a `RunSnapshot` when the plan is in hand (`onRunStart`), after every step
  (`onStepComplete`) and when the run resolves (`onRunComplete`: `complete`, `failed`,
  `cancelled`); a resume continues from the last boundary - the planner does not run again, a
  finished step is not repeated, a step that was in flight runs again from its start - with its
  goal, session, counters and the user's messages from the checkpoint, its events numbered with
  the next `attempt`, which goes on record before it emits anything (`onRunResume`; a store that
  cannot record it refuses the resume). Snapshots are JSON both ways (`toJson` /
  `RunSnapshot.fromJson`); what a store returns is checked (the id, the status, steps left, the
  attempt).
- **Pipelines** (`createPipeline`, `runPipelineGraph`, `preparePipeline`, `validatePipeline`): a
  graph of agents with conditions and loops in the browser core's plain JSON definition (nodes
  with roles, routes and `join`, edges with `always` / `contains` / `matches` / `route` /
  `otherwise`, `limits` with `onLimit`) - validated as untrusted input (a `matches` pattern runs
  on a non-backtracking matcher, never `RegExp`), scheduled in waves (joins wait for what can
  still reach them, a loop's next pass is told apart from this one), every node an agent of its
  own (`resolveNode`, `nodeResolver`'s registries) with the route call after it (the node's
  decision model, then its planner model), the host's check after a node answered
  (`checkNode`), a pause before every visit with a note (`beforeNode`), messages to the agents
  at work (`createPipelineControl`), a run started at a node (`start`), and the reviser at every
  wave's boundary (`revise`). Events are the `pipeline.*` objects and the node agents' own, with
  `nodeId` and `visit`.
- **The Orchestrator mode** (`mode: 'orchestrator'`, `RunOptions(mode:)`; `'auto'`: the triage's
  third answer, a graph of agents): the planner ("You are the Orchestrator") lays the work out as
  a GRAPH over the agent's own resources - nodes with a role, instructions, a worker (an executor
  tier, or a subagent tool of `createSubagentTool` and its profiles), tools; review nodes with
  `approve` / `revise`; edges with routes - normalized (unknown names dropped, ids made slugs, the
  caps of `orchestrator`) and checked (reachable, a last node, every loop with a way out and a
  condition, no secret in it; one repair call, else the plan mode, `orchestrator.fallback`). The
  pipeline engine runs it: every node a helper of the run (its tools a subset of the run's, a share
  of what is left of the budgets, the run's consent gate; `subagent.*` events with `nodeId` /
  `visit`), the route call after a node with routes (the decision model, then the planner's model),
  a reviewer's LAST pass held to its way on (`lastPassRoute`: a review loop ends in the work it
  guards), a node that could not do its job failed - one that wrote something of substance handed
  on with a note (`judgeNodeVisit`). At the pause between waves the graph editor ("You are the
  Graph Editor", `orchestrator.reviseOn`: a failure, a review sent back, a message, every wave) may
  keep, edit or finish the rest of the graph: nodes that ran are frozen, an edit is checked like a
  planned graph, one that widens what the run does (a tool that writes or reads the open web, a
  subagent worker, more visits) or follows untrusted input passes the consent gate as
  `orchestrator.edit` (`orchestrator.edit` events: applied / refused / pending-approval). One
  terminal visit with `synthesize: 'auto'` is the answer; a graph that failed is told to the
  synthesizer plainly (which node, why, what never ran). A checkpoint keeps the graph, the visits
  and the applied edits (`RunSnapshot.orchestrator`): a resume answers the finished visits from it
  and replays the edits at their waves. Events `orchestrator.graph` (before `plan.created`, the
  nodes as its steps), `orchestrator.fallback`, `orchestrator.edit`, the engine's `pipeline.*`.

## Not yet (later stages)

MCP (a graph's `mcpServers`); skills and the agent's own lessons (learning; a graph's `skills`, a
node of kind `human` - the Orchestrator mode names none of them yet); `chooseMode` (the triage
alone, for a host that runs the stages itself); media tools (images, speech, transcription) and attachments
(the providers already send pictures); web fetch / web search; the sandbox (`run_js`); page
context; the action record; on-device models (the WebLLM equivalents); the vault - keys go
through a `CredentialStore` the host gives, and the Flutter package will add one on the platform's
secure storage; the client of the swarm gateway (HTTP + SSE).

## Where the Dart port differs

- **No AI SDK in Dart**: the tool loop runs the rounds itself (the AI SDK's `streamText` with
  `stopWhen: stepCountIs(n)`), and an invalid tool input or an unknown tool is a failed call the
  model is shown - as the SDK does.
- **OpenAI** is spoken over Chat Completions (the AI SDK's OpenAI provider defaults to the
  Responses API).
- **Anthropic structured output** is a forced `json` tool. A thinking **level** without a budget
  is sent as a budget of the port's own table (`anthropicLevelBudgets`).
- **Errors in events** are their messages (the TypeScript core's errors serialise the same way).
- **Subagents run in this isolate**: the browser core can also run a subagent in a Web Worker
  (`worker`, `workerConfig`); here every child is in-process. A profile is a function over the
  base config (`SubagentProfile.apply`) rather than a partial config object. The subagent tools'
  input reaches them unchecked (`AgentTool.rawInput`, as the AI SDK's `jsonSchema()` without a
  validator), so `spawn_subagent` REFUSES an unknown key instead of the schema check dropping it.
- **The Decisions APIs** are spoken over plain HTTP (the browser core goes through the AI SDK's
  providers): the same requests and answers. A key-holding gateway is sent no key at all (the
  SDKs send a placeholder). The private-address guard reads the host's literal (`localhost`,
  private and loopback IPv4 / IPv6 ranges); it does not resolve a name - the browser core's
  guarded fetch cannot either.
- **No call journal** (`persistence.journal`, parking, `deferResult`): like the browser core, the
  port has run snapshots only - the journal is the Node core's, for a run another worker resumes.
- **Cancellation** is the package's own `AbortController` / `AbortSignal` (Dart has none).
- **A graph is JSON**: the Orchestrator's graph, its edits and the snapshot's `orchestrator` part are
  maps (the TypeScript objects, keys in the same order), compared and printed as `JSON.stringify`
  does. The engine's own events reach `onEvent` as `JsonAgentEvent` (their `toJson()` is the
  object), a node's helper events as `JsonAgentEvent`s carrying `nodeId` / `visit`.
- `RunResult.final` is `finalText` (`final` is a reserved word); `toJson()` writes `final`.

## Develop

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib bin test
dart test
# the agent-protocol core scenarios through the harness (bin/conformance_harness.dart):
pnpm nx run agent-dart:dart:conformance
```
