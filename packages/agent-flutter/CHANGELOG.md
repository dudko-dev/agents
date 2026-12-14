# Changelog

## Unreleased

- Tests: the reducer's and the remote controller's guards that the person's message keeps its id
  and place from the send to the answer (the web UI's remote-flicker fix, already in the reducer).

## 0.1.0

The first release on pub.dev.

- `LocalAgentController` (an agent on the device, the `dudko_agent` core) and
  `RemoteAgentController` (an agent on a server that speaks agent-protocol): the same snapshot and
  methods, folded by a Dart port of `@dudko.dev/agent-web-ui`'s reducer.
- `AgentChat` and its parts: the transcript with Markdown, steps and tool calls, consent and
  question prompts, the composer with attachments and the model picker, the workspace's files,
  the graph of agents, saved chats.
- Keys at rest in the platform's secure storage (a WebCrypto vault on the web); saved chats, memory
  and run checkpoints in a sembast database.
- MCP servers of the person's own (OAuth through the platform's browser), elicitation, MCP Apps.
- Seven presets, light and dark, labels in 33 languages.
- A model on the device (`LocalModelController`, `ModelLoadBar`) and the composer's dictation
  button behind a recognizer you give (the browser's own on the web). No engine, speech plugin or
  permission comes with this package.
