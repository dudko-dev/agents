# Changelog

## Unreleased

- Gemini: a thinking level reaches the model. Gemini 3 and later get `thinkingConfig.thinkingLevel`,
  Gemini 2.5 and earlier a `thinkingConfig.thinkingBudget` - the AI SDK's mapping and model table
  (a level a model lacks becomes the nearest lower one it has, else the nearest higher). Before,
  only `'none'` and an explicit budget were sent. `'none'` on a model that cannot stop thinking is
  now its lowest level (or its minimum budget) instead of `thinkingBudget: 0`.
- OpenAI (the provider type `openai`): `reasoning_effort` is the effort the model has, by the AI
  SDK's table (`'max'` is `'xhigh'` at most over Chat Completions; `'none'` is sent where the
  model has it, else its lowest effort). `providerOptions.openai.reasoningEffort` wins;
  `reasoningSummary` no longer goes into a Chat Completions body. Other OpenAI-compatible
  endpoints are sent the level as before.
- New exports: `mapReasoningToProviderEffort`, `mapReasoningToProviderBudget`,
  `googleThinkingModel`, `resolveGoogleThinking`, `openaiReasoningEfforts`,
  `resolveOpenAIReasoningEffort`.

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
