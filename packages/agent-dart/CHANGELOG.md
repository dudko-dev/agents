# Changelog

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
