# dudko_agent_flutter (Flutter)

The chat of the [`dudko_agent`](../agent-dart) LLM agent for Flutter - Android, iOS, macOS, Linux,
Windows and the web. One controller for two sources: an agent **on this device** (the Dart core,
every model call straight from the app to the provider with the person's own key) and an agent
**on a server** (any backend that speaks [agent-protocol](../agent-protocol): the swarm's
gateway on any platform, the reference backend, your own). The same state and the same methods as
the web UI ([`@dudko.dev/agent-web-ui`](../agent-web-ui)'s controllers), folded by a pure Dart port
of its reducer.

## Use

```dart
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

// Keys at rest: the platform's secure storage (the web: a WebCrypto vault in IndexedDB).
final keys = ProviderCredentialStore(defaultVault());
await keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: typedKey);

// Saved chats and the agent's memory on the device.
final db = await openAgentDatabase();

// An agent on this device...
final local = LocalAgentController(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic',
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic',
  ),
  credentials: keys,
  memory: SembastContextStore(db),
  toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
  askUser: true,
));

// ...or an agent on a server.
final remote = RemoteAgentController(baseUrl: 'https://agent.example.com');

// Either is a ValueListenable<AgentSnapshot>.
ValueListenableBuilder<AgentSnapshot>(
  valueListenable: local,
  builder: (context, s, _) => Text(s.messages.lastOrNull?.content ?? ''),
);
await local.run('Plan my week.');
```

## The controller

`AgentController` (a `ChangeNotifier` + `ValueListenable<AgentSnapshot>`):

| | |
| --- | --- |
| `value` | the snapshot: `messages` (each answer with its `steps`, tool calls, approvals, usage), `steps`, `plan`, `approvals`, `questions`, `queued`, `notes`, `usage` / `totalUsage`, `status`, `isRunning`, `isReady`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`, `restoring`; `json` is the web UI's snapshot object, field for field |
| `run(goal)` | a new turn; resolves with the answer (`ChatRunResult`) or null |
| `send(text)` | say something while it works (steering) |
| `stop()` | stop the run |
| `approve(id, remember:)` / `deny(id, reason)` | a tool call waiting for consent |
| `answerQuestion(id, answer)` | `QuestionChoice([labels])`, `QuestionOther(text)`, `QuestionDeclined()` |
| `setApprovalMode(mode)` | `autopilot` / `ask-writes` / `ask-all` / `read-only` (a server decides its own) |
| `reset()`, `loadChat(id, messages:)`, `sendUndelivered()`, `discardUndelivered()`, `reload()`, `dispose()` | |

**`LocalAgentController(config)`** builds the core's agent from an `AgentConfig` and routes its
consent requests and the model's questions into `pendingApprovals` / `pendingQuestions` (unless the
config has its own `onRequest` / `onQuestion`); `update(config)` builds it again.

**`RemoteAgentController(baseUrl:)`** speaks agent-protocol: `POST /sessions`, `/messages` (a
message typed while a turn runs goes INTO it: `steer: true`, or an ordinary message to a gateway
that answers `steer_not_allowed`), `/answers/:id` (an approval `{ approved, reason? }`, a question
`{ output: answer }`), `/stop`, and the SSE stream `GET /sessions/:id/events`, resumed with
`Last-Event-ID` after a drop (frames at or before the last cursor skipped, a later attempt's copy
of a step replacing the earlier one). Every answer of the gateway names the protocol version
(`agent-protocol-version`); a server of another major version is refused with a clear error and
nothing more is sent to it. `sessionId:` continues a session (its stream is read back, the view
held until it is in: `restoring`); `headers:` adds auth to every request (a function, called each
time); `onSessionId:` tells the host the id to keep. It is the web UI's remote controller, frame
for frame (the client traces).

## Keys at rest

`defaultVault()` - never plain storage:

- **Android, iOS, macOS, Linux, Windows**: the platform's secure storage (`flutter_secure_storage`:
  Keystore-backed, Keychain, libsecret, DPAPI).
- **Web**: the design of `@dudko.dev/agent-web`'s `IndexedDBVault` - an AES-GCM key generated
  **non-extractable** by WebCrypto and kept as a live `CryptoKey` in IndexedDB; each secret
  encrypted under it with a fresh 96-bit IV. An IndexedDB dump yields ciphertext.

`ProviderCredentialStore(vault)` keeps the person's API keys, each **bound to its provider and
its endpoint**: `saveKey(ref:, providerType:, baseURL:, apiKey:)` (https only, or http to this
device - `localhost` / `127.0.0.1`), and a key is handed only to a model of that provider type at
that origin - never to another provider, another server, or a stage that does not name it
(`scopedTo(config)`, which `LocalAgentController` applies by itself). `bindings()` lists what is
saved, never a key. It protects keys at rest; code running inside the app can still ask for them:
it is for the person's own key on their own device. A key your app owns belongs on a server.

## Saved chats

`openAgentDatabase()` opens one [sembast](https://pub.dev/packages/sembast) database - a file in
the app's support directory, IndexedDB on the web. `ChatStore` keeps conversations (`ChatRecord`:
id, title, createdAt, updatedAt, messages, totalUsage, source) for the history list;
`SembastContextStore` is the core's `ContextStore` (the agent's own transcript per session, so a
reopened chat continues). Why sembast: pure Dart, the same API and data on every platform
including the web, no native library to ship, BSD-2.

## Not yet

MCP; skills and the agent's lessons; subagents launched by the model (their events are shown when a
server's agent has them); models on the device; voice; attachments to a local agent (the core takes
text); the Orchestrator mode's graph; other tabs / several windows on one conversation.

## Develop

```bash
flutter pub get
flutter analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test
flutter test                              # the reference-backend test needs Node and the builds below
flutter test --platform chrome test/web  # the web vault, in Chrome
# from the repo root:
pnpm nx run agent-flutter:flutter:test    # builds what the reference backend imports first
```
