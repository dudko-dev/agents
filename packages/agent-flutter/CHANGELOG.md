# Changelog

## Unreleased

- MCP Apps on Linux and Windows: each app in a window of its own (`desktop_webview_window`,
  Apache-2.0, now a direct dependency - WebKitGTK 4.1 / WebView2), its page on `pageOrigin` as on
  a phone, the same shell, sandbox page and bridge (`McpAppWindowSurface`, `mcp_app_window.dart`:
  the window's address once, the relay's channel and origin, never `*`). `McpAppHost.supported`
  is true there now. Two labels: `appWindow`, `appWindowClosed`.
- `McpServers(clientMetadata:)`: more of the app's client metadata for a dynamic registration
  (`client_uri`, `logo_uri`, ...), added to what the Dart core's OAuth provider sends; null
  (default) as before.
- Glass: the history and Files panels blur what is behind them (the web's `backdrop-filter`) -
  over a narrow chat the transcript read through the Files panel. Beside a wide chat both panels
  open together, each with a key of its own (one key for both failed the chat's row).
- `AgentChat.columnMaxWidth`: a readable column on a wide chat (a host's CSS on the web, the
  app's 52rem) - the transcript and the composer keep to it, centred; null (default) as before.
- `AgentChat.convert` / `AgentComposer.convert` (the React composer's `convert`): `'always'`
  sends EVERY PDF through `convertFile`, even to a model that reads PDFs (`'when-needed'`, the
  default, as before). `ConvertedFile.companions`: files written beside the attachment in the
  workspace when the message is sent (the original, a long document's whole text), all or none.
  `convertFile` may throw `ConvertRefused(message)`: the message is said and nothing attached.
  `attachmentFileName`, `attachmentKindOf` and `AttachmentCompanion` are exported.
- `AgentChat`'s header never overflows at a phone's width: where its parts do not fit, the
  conversation's total drops out first, then the title and a host's `headerStart` are cut with an
  ellipsis (the web's `.awr-chat__header`); with room for everything nothing moves.
- `AgentChat.beforeSend`: an async gate asked before a message from the box goes (a consent,
  say); refused, the message and its attachments stay in the box and nothing is sent or saved.
  An empty answer from `AgentComposer.onSend` keeps the box without a notice.
- Several windows or tabs on one store: `openSyncScope` - Web Locks and `BroadcastChannel` on the
  web, an OS file lock and a mailbox directory on a desktop, one instance on Android / iOS - and
  `sync:` on `ChatStore`, `SembastContextStore`, `SembastSkillStore`, `SembastRunStore`,
  `SembastVfsStore` and `ProviderCredentialStore` (notices without the data).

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
- The thinking level on both controllers (`thinking`, `thinkingLevels`, `setThinking`) and an
  opt-in chip in the composer (`showThinking`).
