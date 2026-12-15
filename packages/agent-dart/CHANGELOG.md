# Changelog

## Unreleased

- Anthropic structured output and tool choice as `@ai-sdk/anthropic` sends them
  (`anthropic_structured.dart`): native `output_config.format` where the model and the schema
  take it, the forced `json` tool (`any`, no parallel use) only where they do not, and `auto`
  in place of a forced choice on Opus 5.5, Sonnet 5.5 and Fable 5.1 / 5.2 and under a thinking
  budget - those models answered the planner's and the replanner's calls with a 400.
- Anthropic thinking as `@ai-sdk/anthropic` sends it (`anthropic_thinking.dart`): adaptive
  thinking with `output_config.effort` for a level on Claude 4.6 and later - Claude 5 refused the
  budget it was sent before -, a budget asked for there made adaptive, `'none'` where thinking
  cannot be turned off, a thinking model's own output limit as `max_tokens` when no cap is set, no
  `temperature` to a model that takes none, and the host's `anthropic.effort` in
  `output_config`. `ThinkingModeModel`: the tool loop keeps editing (and drops stale signed
  blocks) when the model thinks adaptively.
- Several instances of one store (the browser core's tabs): `sessionLock` (`wait` / `fail` /
  `off`, `SessionBusyError`), `sessionRelay` (`SessionRelayConfig`), `watchSession`, the storage
  notices (`StorageChange`, `postStorageChange`, `onStorageChange`), the events `session.busy` /
  `session.acquired` and `origin` on `message.queued` / `message.delivered`; the platform as a
  seam (`SyncTab`, `SessionLock`, `SyncChannel`, `SyncScope`, `SharedStore`) with
  `MemorySyncOrigin` and `singleInstanceSyncTab` here.
- The provider types `openrouter`, `qwen` and `kimi` (Qwen's and Kimi's two regions:
  `regionBaseUrl`); an assistant turn's reasoning sent back as `reasoning_content` the way each
  provider's AI SDK package sends it (DeepSeek, Kimi, Qwen, any OpenAI-compatible server), and no
  temperature for Kimi's fixed-sampling models.
- Your own OpenAI-compatible servers, several of them: `ServerSpec` (base URL, key ref, extra
  headers, tool mode, vision, window, image and speech models) with the app's rules for the base
  URL and the headers, and `ServerClient` that sends nothing outside the base.
- Model listings (opt-in per provider: `listModels`, `ListingConfig`): Google, Anthropic, OpenAI,
  OpenRouter, DeepSeek, Qwen, Kimi and your servers, normalised to `ModelInfo`; each response
  checked, capped and never redirected; the key read at each call, in a header only.
- The model choice of the app (`lib/src/models/`): the family tables, fitness, a provider's three
  roles, Auto across providers (opt-in: `ModelChoiceConfig.autoAcross`), the roles with the
  person's choices, the model menu's rows - its dated data generated from the app.

## 0.1.0

The first release on pub.dev.

- The plan → execute → replan → synthesize loop of `@dudko.dev/agent-web`, ported 1:1: the same
  configuration fields, event names and shapes, prompts and decisions.
- Providers with your own key: OpenAI, Anthropic, Google, xAI, DeepSeek and any OpenAI-compatible
  endpoint; any `LanguageModel` you implement.
- Tools with a consent gate, call budgets and output caps; `ask_user`; skills and the agent's
  notebook; subagents; pipelines and the Orchestrator mode; the decision model; run checkpoints
  and resume.
- MCP over Streamable HTTP: OAuth 2.1, enterprise authorization (ID-JAG), elicitation, MCP skills.
- A model on the device: `createOnDeviceModel` over an `OnDeviceRuntime` you implement for your
  engine (no engine or native code in this package); the agent fits itself to its small window.
- Thinking levels (`none` to `max`), for the agent, a stage or one run (`RunOptions.thinking`),
  fitted to the model by the AI SDK's tables: Gemini 3 and later get a `thinkingLevel`, earlier
  Gemini a budget; OpenAI's own models the effort they have (a level a model lacks becomes the
  nearest lower one, else the nearest higher). Over Chat Completions an OpenAI model that refuses
  function tools together with reasoning is sent `reasoning_effort: 'none'` with tools, and one
  that has no `'none'` throws `UnsupportedFunctionalityError`.
