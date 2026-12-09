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
  `estimateTokens`; `RunControl` (messages into a running run); a `ContextStore` with
  `MemoryStore`; `runErrorOf`.

## Not yet (later stages)

MCP; skills and the agent's own lessons (learning); subagents (`spawn_subagent`, host subagents);
the decision model; the pipelines engine and the Orchestrator mode; persistence and resume
(`persistence`, `resumeFromRunId`); media tools (images, speech, transcription) and attachments
(the providers already send pictures); web fetch / web search; the sandbox (`run_js`); tool search
(`find_tools` - `toolSelectionStrategy: 'auto'` is `'all'` here); `planning: 'auto'` (triage);
page context; the action record; on-device models (the WebLLM equivalents); the vault - keys go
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
- **Cancellation** is the package's own `AbortController` / `AbortSignal` (Dart has none).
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
