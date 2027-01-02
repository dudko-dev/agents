# dudko_agent_flutter (Flutter)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/) · [API reference](https://pub.dev/documentation/dudko_agent_flutter/latest/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-flutter)

**Try it:** the Flutter app on the web (agent.dudko.dev/app-flutter/) · [on Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent) - AI Agent by dudko.dev, an app built on this package

![AgentChat on a phone, light and dark: a plan of two steps, a tool call that reads a file, an answer with a table](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-flutter/docs/media/flutter-chat.png)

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

// Saved chats and the agent's memory on the device: the storage ports over one SQLite file. The APP
// chooses the backend (it adds `dudko_agent_store_sqlite` to its own pubspec; this package depends
// on the ports only); the database runs in an isolate of its own.
final storage = await SqliteStorage.open('$supportDir/agent.db');   // path_provider's directory

// An agent on this device...
final local = LocalAgentController(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic',
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic',
  ),
  credentials: keys,
  memory: PortContextStore(storage),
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
| `value` | the snapshot: `messages` (each answer with its `steps`, tool calls, approvals, usage), `steps`, `plan`, `approvals`, `questions`, `queued`, `notes`, `usage` / `totalUsage`, `status`, `isRunning`, `isReady`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `thinking`, `thinkingLevels`, `sessionId`, `restoring`; `json` is the web UI's snapshot object, field for field |
| `run(goal, context:)` | a new turn; resolves with the answer (`ChatRunResult`) or null. `context:` the page context of this message (null: read now from `pageContextOptions`; `{}`: none) |
| `send(text, context:)` | say something while it works (steering) |
| `setPageContextOptions(options)`, `previewPageContext()` | what the person is looking at, sent with each message ([Page context](#page-context)) |
| `stop()` | stop the run |
| `approve(id, remember:)` / `deny(id, reason)` | a tool call waiting for consent |
| `answerQuestion(id, answer)` | `QuestionChoice([labels])`, `QuestionOther(text)`, `QuestionDeclined()` |
| `setApprovalMode(mode)` | `autopilot` / `ask-writes` / `ask-all` / `read-only` (a server decides its own) |
| `setThinking(level)` | the thinking of the NEXT run: one of the snapshot's `thinkingLevels`; `false` for a level not offered (see [Thinking](#thinking)) |
| `setThinkingLevels(levels)` | offer other levels on the live chat (a model changed): no new agent or session |
| `reset()`, `loadChat(id, messages:)`, `sendUndelivered()`, `discardUndelivered()`, `reload()`, `dispose()` | `reset()` clears the view and the agent's memory of the session, not a saved chat: where chats are saved, a new one is `loadChat(newChatId(), messages: const [])` |

`loadChat` and `reset` stop a run under way, and nothing of it reaches the new view (`onEvent` still
hears it). What was said to a run that `loadChat` stopped and it never took is offered in
`undelivered` when its chat is loaded again, until sent or discarded; `reset` drops it with the
conversation.

**`LocalAgentController(config)`** builds the core's agent from an `AgentConfig` and routes its
consent requests and the model's questions into `pendingApprovals` / `pendingQuestions` (unless the
config has its own `onRequest` / `onQuestion`); `update(config)` builds it again. `pageContext:` (a
function, called for each message the person sends - the first of a run and one typed into it) hands
the core what is on the screen (`{'title': ..., 'route': ...}`): the core's page context, cleaned,
capped and framed as data in the run's request, never in the system prompt; a `page.context` event
names the keys it kept. It is added on top of `pageContextOptions:` ([Page context](#page-context)),
which both controllers take.
`onEvent:` hears every raw event of the core; `onRunEvent:` hears the events of each run it starts
together with the run's id and session (`AgentRunInfo`), and `onRunEnd:` says that run is over,
however it ended, before a follow-up of it begins: what a host keeps for one run is kept and
dropped by these.

**`RemoteAgentController(baseUrl:)`** speaks agent-protocol: `POST /sessions`, `/messages` (a
message typed while a turn runs goes INTO it: `steer: true`, or an ordinary message to a gateway
that answers `steer_not_allowed`), `/answers/:id` (an approval `{ approved, reason? }`, a question
`{ output: answer }`), `/stop`, and the SSE stream `GET /sessions/:id/events`, resumed with
`Last-Event-ID` after a drop (frames at or before the last cursor skipped, a later attempt's copy
of a step replacing the earlier one). A session forgotten under a turn (404) ends that turn (stopped,
the error says why), and the words no turn took come back in `undelivered`. A stream refused with
400 / 401 / 403 is said once and not asked for again until the headers are others, a request is
accepted, the session changes, or `reload()`. Each message - the first, a later one, a steer - carries the
person's thinking level as `thinking` (nothing for `'auto'`). Every answer of the gateway names the protocol version
(`agent-protocol-version`); a server of another major version is refused with a clear error and
nothing more is sent to it. `sessionId:` continues a session (its stream is read back, the view
held until it is in: `restoring`); `headers:` adds auth to every request (a function, called each
time); `onSessionId:` tells the host the id to keep. It is the web UI's remote controller, frame
for frame (the client traces).

### Several chats at once

`LocalAgentController(config, backgroundRuns: const BackgroundRuns())` lets a chat go on answering
while another one is shown. It is off by default: then a chat is left once its run is over, or the
run is stopped. One agent serves all the chats; each run keeps its own approval mode (a stricter
one chosen later reaches it too) and the page it was asked about.

- At most `maxRuns` chats answer at once (3), one that waits for the person included, and only one
  of them with a model on the device. `runRefusal()` says why no other can start
  (`TooManyChatsRefusal`, `DeviceBusyRefusal`), or that a message of this chat is still on its
  way (`MessagePendingRefusal`: a follow-up a host's gate holds): `run` then resolves null.
- `value.chats` names the chats that are not shown: `working`, `waiting` (an approval or a question
  waits there), `unseen` (a new answer, until the app is closed) or `failed`.
- `stop()` stops the chat shown, `stopAll()` every chat, `stopHiddenChats()` every chat but the
  one shown, `stopSession(id)` one; `forgetSession(id)` also drops the agent's memory of it.
- `AgentChat` opens any chat in its list, marks the ones above, keeps each chat's draft,
  attachments, place and run time (without a `history` there is no list, and one box keeps its
  text across a new chat) and saves the hidden ones. Leaving a chat stops reading aloud,
  dictation and a recording; the words heard and the recording stay with that chat.
- What the chat shows while several chats answer, each with the web chat's switch (all on by
  default): the marks in the list, and on the list's button while a chat that is not shown waits
  for you (`showChatActivity`); the chat's name over the cards that ask you (`showCardChat`);
  "Stop all" beside Send while more than one chat is answering (`showStopAll`); and, when a limit
  refuses a message, the reason in the composer with a button to each answering chat, the message
  kept in the box (`showRunRefusal`). Before it deletes a chat that is answering it asks - in its
  own dialog, or with your `confirmDeleteAnswering`.
- The chat widget is what saves. A run that ends with no `AgentChat` mounted is kept by the
  controller, in memory only, and saved when one is mounted with a history again.
- From outside the widget (`AgentChatActions`, given to `AgentChat.actions`): `save()` writes
  what is not saved yet, of every chat, before an app quits; `freeze()` stops all writes while a
  host restores or erases the stored chats, and returns what takes that back; `hiddenDrafts`
  says that something typed or attached waits in a chat that is not shown.
- A host's own command that sends a message is `SlashCommand(startsRun: true)`: it is refused
  as a message is, and its text stays in the box.
- A host with a composer or a list of its own has the same parts: `AgentComposer(chat:, drafts:,
  runStartedAt:, lastRunMs:, refusalOf:)` with a `ComposerDrafts`, `ChatHistoryList(marks:)`,
  `MessageList(place:, onPlace:)`, and `followHiddenChats` to save hidden chats.

### Page context

What the person is looking at, read when a message is sent and passed with it - the web UI's page
context (agent-web-ui's `page-context.ts` ported: the same collectors, keys, rules and caps). Both
controllers take `pageContextOptions:` (and `setPageContextOptions` later); the local one hands it
to the core (`RunOptions.context`, `RunControl.send(text, context:)`), the remote one sends it as
the message's `context` (agent-protocol: the gateway keeps only its operator's `contextKeys`).
EVERY collector is OFF by default: with no options, nothing is read and the wire is what it was.

```dart
final c = RemoteAgentController(
  baseUrl: 'https://agent.example',
  pageContextOptions: PageContextOptions(
    collect: const PageContextCollect(path: true, title: true, selection: true),
    // Any platform: the host app's own screen, on top of what is collected.
    extra: () => {'screen': router.current.name, 'orderId': selected?.id},
    exclude: const ['referrer'],
  ),
);
```

| `PageContextCollect` | keys |
| --- | --- |
| `url` | `url`: the address without its query and fragment (they can carry tokens) |
| `path`, `title`, `language`, `referrer` | the page's path, title, `<html lang>`, the referrer (origin and path only) |
| `focus` (+ `focusValues`) | `focus.role`, `focus.label`, `focus.type` of the element focused OUTSIDE the chat; `focus.value` only with `focusValues`, and never for a password, a hidden, a card (`cc-*`), a one-time-code or a `current-` / `new-password` field |
| `selection` (`selectionMaxChars`) | the text selected outside the chat, 500 characters by default |
| `viewport`, `scroll`, `headings` | the window's size, how far down the page is read, the h1-h3 in view |
| `time`, `colorScheme`, `device` | the time zone and local time, dark / light, phone / tablet / desktop |

Where it is read:

- **Flutter web** (`dart:js_interop` / `package:web`, nothing of it in a native build): the page the
  app is in - its own page, or the HOST page when the app is embedded in one with Flutter's element
  embedding (the same document). The focus and the selection are taken outside Flutter's own view
  (`flutter-view` and its parts): the last element focused and the last text selected elsewhere in
  the page.
- **An iframe**: `frame: PageContextFrame(allowedOrigins: ['https://shop.example'])` takes what the
  HOST page around it posts in. The host page posts
  `{type: 'dd-agent:page-context', version: 1, context: {...}}` to the frame with the frame's
  origin as the target (never `'*'`); each message the person sends first posts
  `{type: 'dd-agent:page-context-request', version: 1, id}` to the parent (to each allowed origin,
  never `'*'`) and waits up to `requestTimeout` (300 ms) for an answer carrying that `id`, else
  uses the last one posted. Only a message from the PARENT window and an allowed origin (exact:
  https, or http on a loopback host - `*`, `null` or a path is refused at once) is heard; only a
  flat map of strings, finite numbers, booleans and nulls is kept (at most 128 entries, a string at
  most 4000 characters). A host page that reads its own page with agent-web-ui's
  `createPageContextCollector` posts its `collect()` as it is.
- **Any platform**: `extra:` - a native app's current screen, its route, the selected item. Off the
  web `viewport`, `time`, `colorScheme` and `device` describe the device (Flutter's platform
  dispatcher); the page's switches find nothing there.

The host's entries go on top of the host page's, which go on top of what is collected; then
`include` / `exclude` (exact keys), then the cap (`maxChars`, 2000 characters by default, keys and
values together). What any of it says is UNTRUSTED: the core cleans and caps it again and shows it
to the model fenced as data, never as instructions, never in a system prompt.

In the chat the composer draws a **"Sharing: …" chip** over the box while something would be
shared (the web's `.awr-pagectx`): it opens to exactly the entries, with "Don't share with this
message" - for that message only, the next one shares again. `AgentChat(pageContext:)` gives the
chat its own options over the controller's; `showPageContext: false` hides the chip
(`AgentComposer(pageContext: ComposerPageContext(...), showPageContext:)` for a composer of your
own). Not ported: the location (`geolocation`).

### The chat's language

A chat can speak a language of its own, apart from the app's, with the same names and rules as the
web UI. The snapshot's `chatLanguage` is a BCP-47 tag, or `'app'`.

- `LocalAgentController(config, appLanguage: () => tag)` is the app's interface language. A chat
  that has no language of its own takes it as its first turn begins, and keeps it when the app's
  changes. Without it a chat has a language only once one is set.
- `setChatLanguage(language, sessionId:)` sets one chat's language, from now on (`'app'`: back to
  the app's). The answer being written takes it; what was written keeps its own.
  `getChatLanguage(sessionId:)` reads one chat's, of a run not in view too.
- Each message keeps the language it was produced in (`ChatMessageView.lang`), so it is saved,
  restored and synced with the chat. A message without one is read aloud as the rest of the screen
  is.
- `VoiceChat` and `VoiceTurns` of that chat recognise and speak in it from the next phrase on. A
  live model is connected anew in a quiet moment, and the talk goes on.
- A transport of your own takes it from `langNow:` (asked at each use; null: its `lang`), and
  implements `VoiceLanguageAware` if a connection has to be told of a change.

### Thinking

The reasoning effort a person picks for the NEXT run - the web UI's controllers' `thinking`, the
same names and rules (`lib/src/controller/thinking.dart` ports its `thinking.ts`):

```dart
final chat = RemoteAgentController(
  baseUrl: 'https://agent.example.com',
  thinking: 'auto',                                   // the level the chat starts with
  thinkingLevels: const ['auto', 'off', 'low', 'high'], // the levels offered (default: all seven)
);
chat.setThinking('high');   // true; false - nothing changed - for a level not offered
chat.value.thinking;        // 'high'
chat.value.thinkingLevels;  // ['auto', 'off', 'low', 'high'], in menu order
```

- The choices are `thinkingChoices`: `'auto'`, `'off'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`,
  `'max'`. `'auto'` (the default) sends NOTHING - the agent's own config decides, so a chat that
  never sets a level sends what it sent before. `'off'` is the core's and the protocol's `'none'`
  (explicitly no thinking); the others go out under their own names.
- `LocalAgentController` passes it as the run's `RunOptions.thinking` (the Dart core: it replaces
  the config's top-level `thinking` for that run, a stage's own `stageThinking` entry is kept, the
  run's helpers think the same). `RemoteAgentController` POSTs it as the message's `thinking` on
  `POST /sessions`, `/messages` and a steer. A run already going keeps what it started with.
- `thinkingLevels` are shown in the order of `thinkingChoices` whatever the order given; unknown
  names are dropped (none left = all). A `thinking` that is not offered starts as `'auto'`, or as
  the first level offered when `'auto'` is not among them.
- `setThinkingLevels(levels)` offers other levels on the LIVE chat (the person switched the model
  or the provider): only the snapshot changes - a level no longer offered becomes `'auto'` (or the
  first one), nothing is sent until the next message, and there is no new agent, session or
  stream, so the composer keeps its draft. `LocalAgentController.update(config, options:
  ThinkingOptions(thinking:, thinkingLevels:))` follows a new value of the host's option the same
  way, and only when it differs from the one given before (`sameThinkingLevels`) - so a
  `setThinkingLevels` stays until the host's option changes.
- On Gemini and OpenAI the Dart core sends the level the model has, as the web's AI SDK does: a
  level a model lacks becomes the nearest lower one it has, else the nearest higher (Gemini 3+
  `thinkingLevel`, Gemini 2.5 a `thinkingBudget`; OpenAI's `reasoning_effort`, where `'max'` is
  `'xhigh'` at most over Chat Completions). On Gemini 3, on Kimi K3 and on OpenAI's models that
  cannot stop reasoning, `'off'` is the model's lowest level. DeepSeek and Kimi are asked as their
  own AI SDK packages ask (the Dart core's README, "Where the Dart port differs"). Qwen, the
  Cloudflare gateway and your own server get the level as it is, `'off'` as `'none'`; OpenRouter,
  xAI and the Vercel gateway the level as it is, nothing for `'off'`. Any of those may refuse a
  level it does not know: offer such a model only its own levels. A gateway answers 400
  `invalid_thinking` to anything but `none` … `max` - which this controller never sends:
  `setThinking` takes only the levels offered.
- The pure helpers are exported: `thinkingChoices`, `isThinkingChoice`, `thinkingLevelsOf`,
  `sameThinkingLevels`, `initialThinkingOf`, `thinkingRunLevelOf` (`'auto'` → null, `'off'` →
  `'none'`) and `ThinkingChoiceState` (the web's `createThinkingChoice`: `set`, `offer`,
  `runLevel`).

Where it differs from the web UI: the levels and the methods live in `AgentController` itself, so a
controller of your own (a subclass) has them too - all seven levels unless it passes
`thinkingLevels` to `super`; the web's `update(config, { options })` is `update(config, options:
ThinkingOptions(...))` (the other options of a Dart controller are constructor arguments); and
the client traces are compared without `thinking` / `thinkingLevels`, as agent-protocol records
them (the person's settings, not state folded from the frames) - the snapshot has both.

## Keys at rest

`defaultVault()` - never plain storage:

- **Android, iOS, macOS, Linux, Windows**: the platform's secure storage (`flutter_secure_storage`:
  Keystore-backed, Keychain, libsecret, DPAPI).
  On **macOS** `flutter_secure_storage` keeps its values in the data protection keychain by
  default, which needs the `keychain-access-groups` entitlement and so a provisioning profile (its
  README has the details). An app without one asks for the legacy keychain:
  `defaultVault(macOsDataProtectionKeychain: false)`. The two keychains do not see each other's
  values, so choose once.
- **Web**: the design of `@dudko.dev/agent-web`'s `IndexedDBVault` - an AES-GCM key generated
  **non-extractable** by WebCrypto and kept as a live `CryptoKey` in IndexedDB; each secret
  encrypted under it with a fresh 96-bit IV. An IndexedDB dump yields ciphertext.

`ProviderCredentialStore(vault)` keeps the person's API keys, each **bound to its provider and
its endpoint**: `saveKey(ref:, providerType:, baseURL:, apiKey:)` (https only, or http to this
device - `localhost` / `127.0.0.1`; a native app may pass `plainHttpServers: true` for a key of an
`openai-compatible` server on another computer, which then crosses that network unencrypted), and a key is handed only to a model of that provider type at
that origin - never to another provider, another server, or a stage that does not name it
(`scopedTo(config)`, which `LocalAgentController` applies by itself). `bindings()` lists what is
saved, never a key. It protects keys at rest; code running inside the app can still ask for them:
it is for the person's own key on their own device. A key your app owns belongs on a server.

## The chat's widgets

`AgentChat(controller:)` is the whole chat on any controller, drawn as the web chat draws it (the
React package's `<AgentChat>` with agent-web-ui's `styles.css`): a header (the saved chats'
button, the title, the status, the conversation's tokens, the files' button), the saved chats in a
panel at the start and the files in a panel at the end (beside a wide chat, over a narrow one with
the chat shaded behind), the transcript, what waits for the person (consent cards, the model's
question) and the message box with its toolbar (attach, commands, the run's timer, the agents,
the model and thinking chip, the consent mode, Send / Stop).

```dart
AgentChat(
  controller: local,             // or remote
  title: 'Assistant',
  history: PortChatStore(storage),   // the saved chats in a sidebar (over the chat when narrow)
  preset: 'paper',               // graphite, paper, liquid, frost, terminal, contrast, orchid
  theme: 'auto',                 // or 'light' / 'dark' - over a preset's
  locale: 'de',                  // or labels: AgentLabels.forLocale('de').withOverrides({...})
  onOpenLink: (href) => launch(href),   // only http(s) / mailto ever reach it
)
```

The parts, each usable on its own: `MessageList` (each answer with its own activity: a summary
"2 steps · 3 tool calls", open while it is produced; the plan; the steps with their text and
thoughts; every tool call with its status, a preview of its arguments, ≈tokens and duration, the
whole input and output on demand; the consent decisions and helpers under their step; the answer
as Markdown; tokens by kind and the duration), `StepList` / `ToolCallRow`, `ToolApprovalPrompt`
(Allow once / Always allow / Deny - no "Always allow" for an explicit `ask` rule, for an agent
on a server, or for a [change of the app](#the-agent-sets-up-your-app); a
[site the assistant asks to read](#a-site-the-assistant-asks-to-read) has a card of its own),
`ApprovalModeSwitch` (Auto / Ask / Ask always / Read only), `QuestionPrompt` (one
question at a time, "1 of 2", options as buttons or toggles with Send, "Other…" for the person's
words, Skip, the time left, keys 1-6), `AgentComposer` (Enter sends, Shift+Enter a new line;
while the agent works it steers; Stop; the queue; "Not delivered" with Send now / Discard; the
commands, the model and thinking chips, attachments and the long-text rule - below; the agents
chip - the run's agents at work, a menu of them with Stop for a running one), `SubagentTree` /
`SubagentRow` (the run's subagents and the helpers the model started, nested by who started whom,
each with its status, model, tokens, tool calls and time, its tools, what it is doing - in the
chat's language (`SubagentView.doing`) - or its answer, the model's Markdown as plain words
(`plainText`); `controller.stopSubagent(id)` stops one and the run goes on), `AgentsChip`, `UsageBadge`, `ContextMeter` (the web's: input / output / thinking / cached tokens
with the cache's hit rate, a bar against `showContext`'s budget, the limit that stopped a run, the
last compaction, Compact - `controller.compact()`), `PlanStepsView`, `StatusDot`, `ChatHistoryList`
(a heading and New chat, each chat's title, time - the hour today, else the date - and messages,
the one in view marked and not opened again, delete named by the chat; off while a run goes,
unless [several chats answer at once](#several-chats-at-once);
`chatBuilder`, `formatTime`, `headerEnd`), `ImageViewer` (`showImageViewer`: a picture over the
chat - the workspace's pictures open in it from their chips and previews -, the others of its
answer one button, arrow key or swipe away, "2 of 5", zoom by a pinch, a double tap or Full size
and pan, Download through the platform's save dialog and Share through its share sheet -
`share_plus`; Escape, the close button or the backdrop close it), `AgentMarkdown`.

**The graph of agents** (a run in the Orchestrator mode - `AgentConfig(mode: 'orchestrator')` on
the device, or a server's): the answer's activity says its visits and agents ("5 visits · 3
agents") with a row per visit in the order they ran (its status, route, error), each opening the
graph at that visit; a "Graph of agents · v1" button under the answer and an entry in the agents
chip's menu open it while the run goes or after. `GraphSheet` (over the chat, `showGraphSheet`,
following the run) draws it read-only, as the web's sheet draws it (`GraphCanvas`: one
CustomPainter on the ported canvas maths): the dot grid, the node cards (status icon, the name cut
with an ellipsis, the model line, the visit counter ×N, the ENTRY badge, a reviewer's route ports
approve / revise / any), port circles, the edges routed as the web routes them (forward S curves,
loops back through lanes of their own) with arrowheads along each edge's end tangent, the labels as
pills, the run's tones (fired, live, decided and not fired dashed), a node that never ran marked
"Not run"; laid out in bands as the web lays it out (`graphSheetLayout`), fitted to its box when it
opens - a phone never under a zoom of 0.7: as few bands as keep the cards read in its width, one
under the other, from the entry, the rest a finger's pan away - panned by a drag or the wheel, zoomed by a pinch, ctrl + wheel or + / − / 0, each node a
button (at least 44 px) that opens its visits; the
versions of the graph (the planner's, then each edit - one picked draws it with what changed:
added nodes marked, removed ones as ghosts) and the edits refused or waiting, as a strip of pills
that is there only when there is something to choose (the run's state is in the sheet's head,
whose title names the version when there are several); a summary (nodes,
connections, visits per node, runs, edits used, visits so far, the planner's thought). A node
picked shows its visits (`GraphVisitsPanel`): its task, what each visit was handed (a reviewer's
notes among them), its steps and tool calls, its answer as Markdown, the route and why, tokens and
time, the error in full. `GraphCanvas` and `GraphVisitRows` are usable on their own; the state is
the web UI's `graph` (`pipeline_state.dart` ports its `pipelineStateReducer`). The canvas's maths
are agent-web-ui's `./canvas` (`geometry.dart`: viewports, fitting, hit testing, curves, the router
`routeEdges`) and `graphSheetLayout` / `autoLayout`, ported function for function with the same
names - public, for a canvas of your own.

**Every part can be hidden or replaced**: `showHeader`, `showStatus`, `showTotalUsage`,
`showHistory`, `showChatSearch`, `showFileSearch` (below), `showApprovalMode`, `showApprovals`, `showQuestions`, `showComposer`, `showAgents`, `showMic`
(the composer's dictation button, where there is a recognizer), `showContext`
(a budget: the context meter), `showThinking` (off by default: the composer's thinking chip from
the controller's own level - below), `transcript: TranscriptOptions(showActivity, showToolCalls,
showUsage, showThoughts, showPlan, activityOpen, showGraph)`; and builders that get the default as
`fallback`: `headerBuilder`, `messageBuilder`, `toolCallBuilder`, `approvalBuilder`,
`questionBuilder`, `composerBuilder`, `emptyState`. The header also takes a host's own parts,
as the web's `slots`: `headerStart` (before the title: a brand) and `headerEnd` (after the files
button: a Settings gear), and `headerStyle` (`ChatHeaderStyle`: its margin, padding, decoration,
height and gap - what a web host does with CSS on `.awr-chat__header`, e.g. a service bar's pill).

**The side panels' widths** (beside a wide chat only): a handle on a panel's inner edge drags it
- 200 to 480 px for the saved chats, 240 to 640 px for the files - and the edge is where the pointer
is at every frame; arrow keys step it (Home and End go to the bounds), a double click or tap puts
the default back (`--awr-sidebar-width`, `--awr-files-width`), a screen reader has a slider, right
to left the panels and handles change sides. The chat's column keeps 360 px: the panels give
way first, down to their smallest width, when the window shrinks too (only a window too narrow for
both at their smallest takes them under it, before the column goes under 300 px). The bounds are the
tokens `--awr-sidebar-min-width` / `-max-width`, `--awr-files-min-width` / `-max-width` and
`--awr-chat-min-width`. `resizableHistory: false` / `resizableFiles: false`
take a handle away; a host keeps the choice with `onHistoryWidthChange` / `onFilesWidthChange`
(null: the default again) and gives it back as `historyWidth` / `filesWidth`.

**Motion**: a panel that opens, a width that changes by itself, a folder, a file's preview and a
row that comes or goes move there (the theme's `--awr-motion-duration-base` and
`--awr-motion-ease-out`); nothing jumps, and a second press half-way turns back from where it is. `motion: AgentMotion.auto` (the
default) follows the device's "reduce motion"; `reduced` and `none` move nothing.

**Accessibility**: the controls are the web's sizes - with a mouse 30 px icon buttons and 28 px
chips, on a touch screen (Android, iOS; `coarsePointer:` to say otherwise) 38 px icon buttons and
Send, 34 px chips, and 44 px for a narrow panel's controls and rows and a question's options;
every icon button named (its tooltip), headings, toggles and expanded / collapsed states
announced, the status a live region; text over its surface at 4.5:1 or more. A phone of 320 px wide is the floor: nothing overflows.

**Drawn like the web.** The widgets are drawn to the stylesheet, not with Material's controls: the
web's icons from their SVG path data (`AwrIcon`, `AwrIcons`, the spinner `AwrSpinner`), its buttons
(`ChatButton`, `ChatIconButton`, `ChatLinkButton`), toolbar chips (`ToolbarChip`) and menus
(`ChatMenuAnchor`, `ChatMenuHead`, `ChatMenuItem`: a popover above its chip, as wide as the web's,
closed by a press outside or Escape), cards (`ChatCard`, `ChatPromptCard`), tags (`ChatTag`),
disclosures (`ChatDisclosure`, the web's `<details>`), the panels' heads (`ChatPanelHead`). New
with it: `defaultHistoryOpen` / `defaultFilesOpen`, `coarsePointer`, `stoppableSubagents`; `TranscriptOptions`'
`showTiers` (a step's model tier and its escalations), `showDecisions` (the decision model's
note), `showReplanFailed`, `showSubagents`, `showNotes`; `AgentComposer`'s `approvalMode` /
`onApprovalMode` (the consent mode chip: `showApprovalMode: false` on the chat hides it),
`showTimer` (the run's clock in the toolbar), `toolbarEnd`, `compactWidth`. What is not the same
as the web, and why:

- text is rasterised by Flutter's engine, not the browser's: the same font at the same size and
  line height, the glyphs' edges a shade different; a scrollbar is the platform's;
- the status dot does not pulse while a run goes, and menus, panels and cards appear without the
  web's entrance and exit motion (the side panels, their widths, folders, previews and rows do
  move);
- the context meter's Compact is an icon button named by `cmd.compact` (the web's button is the
  English word, not a label);
- an escalation's reason is shown as the core sends it (`tool-failed`);
- a file's size is `24 B`, not the browser's `24 bytes` (no CLDR unit names on the device); a
  saved chat's date is in the platform's compact format;
- the placeholder of the message box is in the muted colour (a browser draws its own grey);
- under a finger the web's sizes are kept (38 px icon buttons, 34 px chips, a compact chip 28 px
  wide, a line that unfolds as tall as its text): smaller than the 44 / 48 px the platforms
  recommend;
- pasting or dropping a file into the message box is not there (it needs a clipboard / drop
  plugin: no new dependency for it) - attach with the + button;
- a file's preview in the files panel, the model picker (20 models and more), the graph sheet,
  the MCP servers' panel and the picture viewer are dialogs over the chat, with Material's
  scrolling and text fields inside.

### The agent sets up your app

Off unless you turn it on. You declare which settings and actions your app has, the Dart core makes
the tools (`createHostSettings`, [its README](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart#optional-the-agent-sets-up-its-app)),
and the chat asks the person before anything changes:

```dart
import 'package:dudko_agent/host_settings.dart';

final host = createHostSettings(HostSettingsDeclaration(
  settings: [
    HostSetting.choice(
      id: 'appearance',
      label: 'Appearance',               // your words: the card shows them
      choices: () => const [HostChoice('light', 'Light'), HostChoice('dark', 'Dark')],
      read: () => settings.appearance,
      write: (v) => settings.appearance = v,
    ),
  ],
), off: settings.off);

final controller = LocalAgentController(config.copyWith(tools: {...config.tools, ...host.tools}));
AgentChat(controller: controller, hostSettings: host);
```

- **The card** says what is now and what it would be, in your words - never the model's. An action
  shows the full address it would reach, its host set apart and a host in another script written
  as punycode. It is asked every time, whatever the consent mode or an "Always allow" says.
- **The line under the answer** says what changed, with the person's own **Undo** while the setting
  can still go back.
- **The switch.** `HostSettingsCard` is "App settings", built into your app: a switch for the whole
  feature, and each tool "Ask every time" or "Off" - never "Allow". It is not a server: no address,
  nothing to connect or delete. Put it first in the MCP servers' list:

```dart
McpServersPanel(
  servers: mcp,
  builtIn: HostSettingsCard(
    entries: host.entries,
    enabled: settings.assistantMaySetUp,
    onEnabledChange: (v) => setState(() => settings.assistantMaySetUp = v),
    off: settings.off,
    onOffChange: (name, off) => setState(() => settings.setOff(name, off)),
  ),
)
```

- **An action that needs a key** opens your form instead: `McpServersPanel(prefill: (url: url,
  name: name), onPrefillUsed: ...)` opens "Add a server" with the address filled in, scrolls to it
  and focuses the header's value. The person types the key; nothing else is filled in and nothing is
  added until they save.

Leave the tools out of the agent's config while the switch is off, and nothing of the feature is in
any request. The card and the line arrive with the chat's motion and stand still where the system
asks for reduced motion.

### A site the assistant asks to read

With the core's `egress: EgressPolicy(ask: true, ...)`, a `web_fetch` of a host that is not on the
`allow` list is put to the person: a request with `site` (`host`, `url`, from the validated URL).
`ToolApprovalPrompt` draws it as `SiteConsentCard` - "The assistant wants to read a site", the
host, the whole address under it (plain text, never a link; a very long one scrolls in its box) and
**Once** (`approve(id)`: this call), **Always** (`approve(id, remember: true)`: exactly this host
for the agent's life, `onAllowHost` told; never "always allow" for `web_fetch`) and **No**
(`deny(id)`). Nothing on it comes from the call's input. The row in the activity names the host.

Under the buttons it says "Always" adds the site to the list in settings. The library stores
nothing: keep the host in `onAllowHost`, or set `showSiteNote: false` (on `AgentChat` or
`ToolApprovalPrompt`). For an agent on a server there is no "Always": it takes no `remember`.

A change to a site with access set up (the core's `EgressPolicy(siteHeaders:)`, a site with
`write: true`) is drawn as `SiteWriteCard`: what is done, the method, the host, the whole address,
what is sent (JSON laid out, unseen characters written out) and the NAMES of the headers added -
nothing of the model's words - with "Allow once", "Always on `<host>`" (the changes on that host)
and "No". A `DELETE` is drawn as a warning; no "Always" is offered for an agent on a server or
for a call an `ask` rule put.

### The composer

The React composer's behaviour, on agent-web-ui's `composer.ts` ported to Dart
(`lib/src/composer/`) and held to the TypeScript by fixtures (`tool/gen_composer_fixtures.mjs`):

- **Commands.** "/" opens the matching commands (the "/" button all of them), grouped, arrows /
  Tab / Enter / Escape: the built-ins `/compact` (`controller.compact()`: the core summarises the
  conversation now), `/new`, `/stop`, `/autopilot`, `/ask`, `/ask-all`, `/read-only` and `/think`
  (only with a thinking chip: `showThinking`, or your own) - `builtinCommands: false` leaves them out; the agent's skills as
  "/skill-name …" (`skillCommands`); and the host's (`commands: [SlashCommand(...)]`). Where chats
  are saved (`history:`), `/new` is the chat list's "New chat", and named so: a new, empty chat,
  the one left whole in the list with the agent's memory of it; not offered while a run goes, as
  the button (with `backgroundRuns` both stay). Without a history it is `controller.reset()`: the view and the agent's memory of the
  session cleared. A composer of your own gives `agentCommands(..., onNewChat:)` to say what a
  new chat is (`newChatDisabled:` to say when there is none). A command
  with `args: 'required'` (the Flutter app's `/orchestrate`, which runs one message as a graph of agents:
  `LocalAgentController.run(task, mode: 'orchestrator')`) puts "/name " in the box when picked and
  says what to type (`argsHint`) - Enter with nothing after the name keeps the box, never runs it
  empty; `examples` are buttons that put a ready text in the box (editable, not sent).
- **Model and thinking.** `model: ComposerModelChip(label, shortLabel, options, value, onSelect)`:
  a short list is a menu with its sections' headings (`section`); from 20 models on (a gateway
  lists thousands) the chip opens the model picker - a search where separators and case do not
  count (`gpt5` finds GPT-5), the matches marked, grouped by vendor, pinned (`pinned`, `onPin`) and
  recent (`recent`) models first, a lazily built list (the app's picker, its `model-search.ts`
  ported). `showThinking: true` (off by default, like the context meter: it changes what the agent
  is asked) draws the thinking chip from the controller's own state - the level in
  `value.thinking`, the levels offered in `value.thinkingLevels` (Default for `'auto'`, No
  thinking for `'off'`, Low, Medium, High, Extra high, Max), a pick is `setThinking` for the NEXT
  run; no chip with fewer than two levels offered. Its words are the catalogs' `thinking` and
  `thinking.off` / `.none` / `.low` / `.medium` / `.high` / `.xhigh` / `.max`, in all 33 languages
  (`labels.withOverrides` changes any). `thinking: ComposerThinkingChip(value, options,
  onChange)` still draws a chip of your own (Default / No thinking / Low / Medium / High, or your
  levels) and wins over `showThinking`: a host that keeps the level itself keeps doing so.
  `/think <level>` exists only with a chip and sets one of its levels. Where it differs from the
  React composer: the thinking chip is a chip of its own beside the model chip (the web puts the
  levels into the model chip's menu).
- **Attachments.** "+" opens the platform's picker (`file_picker`; `attachmentOptions` - on by
  default, null for off, `pick:` your own). A picture is downscaled on the device to 1568 px /
  1.15 MP (PNG stays PNG, the rest goes as JPEG - WebP as PNG: no WebP encoder on the device; GIF
  and SVG as they are), a text file is inlined into the message, a PDF or another file goes to the
  model as a file part when the model takes it (`controller.capabilities`; a refusal says why) -
  the Dart core's `RunOptions.images` / `files`; `convertFile` turns a file the model cannot read
  into text (`convert: 'always'`: every PDF; its `companions` are written to the workspace with
  the message; `ConvertRefused` says why one could not be read). The web's bounds: 20 MB sent per file, 50 MB / 200 MP for an original the composer
  shrinks or converts (the pixels read from the file's header, nothing decoded), 20 pictures and
  20 MB in one message - what does not fit is said, never dropped in silence. An agent on a server
  takes text only (no "+").
- **Dropped and pasted files.** Files dropped anywhere on the chat (`AgentChat`'s panel; a
  composer of your own takes drops onto itself, or onto the widget whose key is `dropZone`) and
  pasted into the box become attachments through the same checks, bounds and notices as "+";
  "Drop files here to attach them" covers the drop zone while files are dragged over it. Drops:
  macOS, Windows, Linux, the web and Android (`desktop_drop`); a folder is skipped.
  Pastes: Ctrl+V / Cmd+V in the box takes files copied in the file manager (macOS, Windows,
  Linux) and, when the clipboard holds no text, a picture (a screenshot; desktop and an iPad's
  keyboard - `pasteboard`), named `pasted-<date-time>.<ext>`; on the web the page's
  `paste` event carries the files (a screenshot, files copied in the file manager); on Android a
  picture the keyboard inserts (its clipboard, a GIF). Text on the clipboard is pasted as text,
  as ever - also when an app puts a picture of it beside it (a word processor) - and the
  long-text rule applies to it. A file larger than every bound is refused without being read.
  `dropAndPaste: false` (on `AgentChat` and `AgentComposer`) turns both off; neither works
  without the composer's own attachments (`attachmentOptions`) or in a text-only chat.
  `ComposerAttachmentOptions(paste:)` replaces the clipboard's reader (`clipboardComposerFiles`).
  The context menu's Paste pastes text only.
- **The long-text rule.** `longText: ComposerLongText(maxInputChars: 8000)`: one character typed
  into a full box stops there; any longer text that would take it over (a paste, a keyboard's
  chip, a draft) is attached WHOLE as `pasted-<date-time>.txt` - never cut; without attachments it
  is refused in words. The counter shows from 90% of the limit.
- **A send before the agent is ready.** While the agent starts, a send waits ("Sends when the
  assistant is ready", with "Do not send") and goes once it is ready; an agent that could not
  start, or none, refuses it in words and keeps the text.
- **A gate before a send.** `beforeSend: (text) async => ...` is asked before a message from the
  box goes (a host's consent dialog, say): `false` keeps the text and the attachments in the box,
  and nothing is sent or saved.

- **Dictation.** A microphone button (`showMic`, on by default) is drawn WHERE THERE IS A
  RECOGNIZER and nowhere else: on the web the browser's own `SpeechRecognition` (no package:
  `dart:js_interop`), on the other platforms the one the host gives -
  `speech: ComposerSpeechOptions(createRecognizer: ..., lang: 'de-DE')`, a `SpeechRecognizerLike`
  (the Web Speech API's shape: `start` / `stop` / `abort`, `onresult` / `onerror` / `onend`) over
  the platform's speech recognition or a model. **This package depends on no speech plugin and
  asks for no microphone permission**: nothing is built or asked before the person taps the
  button (the Flutter app's `engines/speech_plugin.dart` is a recognizer over `speech_to_text`, with the
  manifest entries it needs). While it listens: the button is Stop with a clock, the words heard
  so far show above the box, and each finished phrase is added to the text - or, over the
  long-text limit, attached whole as a dictation file. Sending stops it; leaving the chat aborts
  it (the microphone is let go). A refusal or a missing microphone is said in the catalog's words
  (`micProblemText`). `SpeechToTextController` is the same logic without the composer
  (`useSpeechToText`).

- **Dictation through a model.** `createRecordingRecognizer(capture: ..., transcribe: ...)` is a
  `SpeechRecognizerLike` that RECORDS and hands the audio to the host's `transcribe` (a provider's
  speech-to-text, an on-device model): tap to start, tap again to stop - "Transcribing…" while the
  model answers, then the words once. The microphone is let go as soon as the recording stops;
  aborting it (leaving the chat) aborts the call too, and nothing is delivered after. A failure
  says the thrown error's message as given: throw it in your words.

- **Voice messages.** `voiceMessage: ComposerVoiceMessageOptions(capture: ...)` (null: none)
  puts a wave button beside "+": a recording bar ("Recording 0:07", Cancel, Done), Send waiting
  while it records, the recording attached as `voice-<date>-<time>.<ext>` within the attachment
  bounds, cut and attached at its longest (`maxMs`, five minutes). Only with attachments, and not
  where [voice turn by turn](#voice-turn-by-turn) has its button there.
  The microphone is a SEAM: `capture` makes an `AudioCaptureLike` (`start` asks the permission,
  `stop` hands back the bytes, `cancel` drops them) - this package links no recording plugin (the Flutter
  app's `engines/recorder.dart` is one over `record`). `startRecording` / `Recording` and
  `AudioRecorderController` (`useAudioRecorder`) are the logic without the composer: nothing is
  asked before `start`, the microphone is let go on stop, cancel, the limit, a failure (also of
  the start) and dispose.

- **Read aloud.** `AgentChat(readAloud: ReadAloudOptions(speak: ...))` puts a Listen button under
  each finished answer (none under a failed one or one under way): Listen, then a spinner while
  the audio is made, Pause / Resume and Stop reading; one answer read at a time; a failure in the
  host's words (a `SpeechFailure`) or the catalog's. The answer is read as words
  (`speakableText`: no Markdown markers, a link's words, a code block said in one sentence) in
  ITS language (`languageOfText`: the letters' script decides, then the device's languages).
  Two speakers, both seams: `createDeviceSpeaker(DeviceSpeechEngine)` - the device's voices, read
  in pieces (`splitForSpeech`), a voice of the text's language (`voiceFor`); on the web
  `browserSpeechEngine()` is the browser's `speechSynthesis` (no package), elsewhere the host's -
  and `createAudioSpeaker(synthesize: ..., player: ...)` - a provider's voice: each piece made by
  the host (`SynthesizeSpeech`, aborted on Stop) while the one before plays through the host's
  `SpeechAudioPlayer`. **No speech or audio plugin here either** (the Flutter app's `lib/engines/`).
  `ReadAloudController` is the same logic without the chat (`useReadAloud`); `ReadAloudControl`
  the buttons alone. A message that keeps the language it was produced in
  (`ChatMessageView.lang`, below) is read in that one.

### Voice session

`package:dudko_agent_flutter/voice_session.dart` is the logic of a hands-free conversation: the
person speaks, the agent answers aloud, the person may speak over it, and it listens again. It is
the web package's [voice session](https://agent.dudko.dev/docs/ui/#voice-session) in Dart: the same
states, events, times and decisions. It draws nothing, and the chat does not use it by itself.

```dart
import 'package:dudko_agent_flutter/voice_session.dart';

late final VoiceSession voice;
voice = VoiceSession(
  transport: GeminiLiveTransport(
    credentials: () async => GeminiLiveCredential.apiKey(await readKey()),
    lang: 'en-US',
    createAudio: MyAudio.new, // your microphone and loudspeaker (below)
    instructions: 'You are a helpful assistant. Be brief.',
    functions: const [
      GeminiLiveFunction(
        name: 'start_task',
        description: 'Start a task in the background. Its result comes later.',
        parameters: {
          'type': 'OBJECT',
          'properties': {
            'title': {'type': 'STRING'},
          },
        },
      ),
    ],
  ),
  onEvent: (event) {
    switch (event) {
      case VoiceUserSaid(:final text):
        addToChat('user', text);
      case VoiceAgentSaid(:final turn):
        addToChat('assistant', turn.spoken);
      case VoiceFunctionCall(:final id):
        unawaited(runTask(event).then((result) => voice.sendFunctionResult(id, result)));
      case VoiceClosing():
        event.say('It has been quiet, so I will stop listening.');
      default:
    }
  },
  // The words so far, of the person and of the agent: for the screen.
  onPartial: (partial) => showLine(partial.id, partial.text, mine: partial.fromUser),
);

// Call it in the tap: the system asks for the microphone.
await voice.start();
```

`VoiceSession` is a `ValueListenable`: draw it with a `ValueListenableBuilder`.

- **It never listens by itself.** Only `start()` opens the microphone, and `value.microphone`
  (`off`, `opening`, `on`) says so at every moment: show an indicator for anything but `off`.
  `stop()` lets go of it at once. Nothing it hears is stored.
- **It closes itself** after three minutes of silence (`silenceTimeoutMs`) and after thirty minutes
  whatever happens (`maxDurationMs`); 0 means never. Silence counts only while nobody speaks, the
  agent neither thinks nor speaks, no approval is asked and nothing works: tell it with
  `setWorking(true)` while a task runs.
- **The microphone and the loudspeaker are yours.** This package links no recording plugin and no
  player. Extend `GeminiLiveAudio`: `open` hands on 16-bit PCM at 16 kHz, with echo cancellation
  (without it the agent hears itself and stops), `play` takes 24 kHz, `playedMs` says how much was
  heard, `silence` stops the sound at once, `close` lets everything go. `decode` is needed only
  with `synthesize`, your own text-to-speech for `say` and for questions.
- **Spoken over, the voice dies away** over `fadeOutMs` (150, `voiceFadeOutMs`; 0 stops at once;
  the chain, Gemini Live and voice turn by turn take it) while the microphone goes on hearing the
  person. It takes a player or an audio output that is also a `FadingSound`: `fadeOut(ms)` turns
  what sounds down and completes when it is silent, and `rampVolume` does that for a player with a
  volume. Without it, and with a device's own voice, the sound stops at once.
- **After an interruption the model knows where the person stopped hearing** and what of the answer
  was not said. It does not say the rest unless asked to; asked to go on, it goes on from there.
- **The first sentence** cannot be spoken over: until the device's echo canceller has learned the
  loudspeaker, the assistant's own words come back through the microphone. For the first
  `openingGuardMs` of sound it makes (2500; both transports take it, 0 turns it off) what the
  microphone hears is taken for silence. `stop()` and a button work at once.
- **When a streamed voice starts** is your player's to do. Start each piece where `VoiceLead` says:
  `startOf(next, now)`, both in seconds of your output's clock, `next` being the end of the last
  piece (0 at the start and after `silence`). It is 0.2 s after a first piece, and up to 0.4 s when
  pieces keep coming too late. Without a lead the first words stutter on a phone's network.
- **Your key.** Everything the microphone hears while the session runs, silence too, goes from the
  device to Google under Google's terms for that key: tell the person. The key is asked for with
  each connection, is not stored, and is in no event or error. Never ship your own key in an app:
  give the person's, or a short-lived token from your server (`GeminiLiveCredential.token`).
- **Approvals by voice.** `requestApproval` asks aloud and completes with a decision; give
  `approvals: VoiceApprovalOptions(read: ...)`, your call to a model that reads the reply. A "yes"
  counts only from an input marked `VoiceSource.owner`, begun after the whole question was said.
  A "yes" said over the question has it asked once more, and the question heard back through the
  microphone is no reply. Silence, an unclear reply and a question not said to its end are a "no". `strict` asks for a
  two-digit code as well, or takes only the button (`answerApproval`). What a spoken approval
  cannot prevent is in
  [the web package's list](https://agent.dudko.dev/docs/ui/#the-gemini-live-transport): a function
  that matters asks for its own approval on every call.

`Endpointer` (when a turn ends), `SentenceSegmenter` (a streamed answer cut into sentences) and
`SpeechQueue` (what is said, in order, and stopped when the person speaks) work on their own too.
For another way to hear and speak, implement `VoiceTransport`.

#### A conversation that drives a chat

`VoiceChat` joins a session to a chat controller. What the person says and what the agent says are
ordinary messages of the chat, as text; no sound is kept. An answer that was spoken over shows what
was said (`ChatMessageView.written` keeps the whole).

```dart
final voice = VoiceChat(
  chat: controller, // a LocalAgentController or a RemoteAgentController
  transport: VoiceChatChain(
    inputs: [VoiceInput(detector: microphone, record: microphone.record)], // yours, see below
    transcribe: (audio, {required lang, required signal}) => mySpeechToText(audio, signal),
    synthesize: (text, {lang, required signal}) => myTextToSpeech(text, signal),
    createPlayer: MyPlayer.new,
  ),
  // or VoiceChatGeminiLive(credentials: ..., lang: 'en-US', createAudio: MyAudio.new)
  // listenFor: VoiceListenFor.everything, // only for the chain with an agent on a server, see below
  approvals: VoiceApprovalOptions(read: createApprovalReader(controller)), // or your own `read`
  // tasks: null, // one run at a time; by default each request is a background task
);

await voice.start(); // in the tap
```

If your controller overrides `run`, do your own asking before the conversation: a `run` that waits
for something first is taken for one that was refused.

It is a `ValueListenable` too: `session` (the session's), `seconds`, `heard`, `saying`, `level` (0
to 1, for a wave), `autopilot`, `approval` (the call, and whether it is `announcing`, `waiting` or
`asking`; `taskId` when a background task asks), `tasks` (the background tasks), `closed` (why it
ended), `overheard` (the last words not taken as said to the assistant, with an `id`),
`assistantName`. Its methods: `start`, `stop`, `interrupt`, `setAutopilot`, `stopTask(id)`,
`sendOverheard(id)`, `setAssistantName`, `dispose`. One conversation at a time: a second one ends the first.

- **It acts when it is spoken to** (`listenFor: VoiceListenFor.addressed`, the default): by
  `assistantName`, directly, or as the talk with it goes on. One person alone at the app needs no
  name. People talking to each other, a TV or text read aloud start nothing, and when it is unclear,
  nothing starts. Such words are not added to the chat or to memory: `overheard` shows the last ones
  until the next words or the end, and `sendOverheard(id)` sends them, for a button the person
  presses. A bare "stop" needs no name, any speech still pauses an announced action, and being spoken
  to approves nothing.
  - Gemini Live: the live model judges, and stays silent.
  - The chain asks the controller (`AgentController.decide`) about each utterance. An agent on the
    device answers with its decision model or a quick model, and what it costs is in the chat's total
    usage. When it says neither yes nor no in 5 s (`voiceAddressedMs`), or fails, the words count as
    said to the assistant if its name is in them, or if the talk with it was within a minute and
    nobody has spoken to somebody else since; other words are overheard. An agent on a server cannot
    be asked: use `VoiceListenFor.everything` with the chain there, or give your controller a `decide`
    of its own.
- **The chain** (speech-to-text, the chat's agent, text-to-speech): an utterance is sent to the
  agent, and the answer is read sentence by sentence as it is written. Speaking over the voice stops
  the voice, never a run. With one run at a time, an utterance during it steers it, and "stop" stops
  it. While its question waits, the words of an option are the answer; a stop phrase that is an
  option ("Cancel") only when the person began to say it after the question was read out.
- **Gemini Live**: the live model only talks; the agent does the work. Its functions start, correct
  and stop tasks (with one run at a time: send the person's own words to the agent, each once, ask
  how the run goes and stop it, only when the person has spoken since; words that are an option of a
  waiting question answer it, as with the chain), switch autopilot off and say that words were not
  for it. What the model answers by itself is added to the chat, and to the
  agent's memory marked as said with no tool.
- **A stop wins at the latest the second time**, with background tasks and without. A stop phrase
  answers a question it is an option of once. Said again as the next words, any stop phrase is an
  option of no question: it stops everything, whatever is asked by then. Other words in between, and
  it can be an answer again.
- **Autopilot on** (the default; show it): a write runs at once, one that cannot be undone too, and
  nothing is read out before it. A change of the app's settings, an app's own call, a server's
  skill, an explicit rule and a read asked about are always a question. So is what a task of another
  chat asks for.
- **`announce: true`** has a write that cannot be undone said aloud first. It runs after
  `announceMs` (four seconds), unless somebody speaks or the connection is made again: then it is a
  question. The workspace's `fs_write` and `fs_delete` count as undoable, or what your `undoable`
  says; the workspace keeps no previous version of a file, so give your own `undoable` to have those
  announced as well.
- **A question is one short sentence**: what is done and the one argument that tells which (a
  recipient, a file, an address), then "details on the screen". `toolTitle: (name) => ...` gives a
  tool's own title to say. The card shows everything: `session.approval.detail`. A "yes" that comes
  too early or too late to be the answer is never passed to the agent: the question is asked once
  more.
- **Autopilot off**: every request is a question: the card, and a spoken yes, whichever answers
  first. Without `approvals.read` only the card allows. A reader that answers
  `VoiceApprovalVerdict.none` - the words were for somebody else, which the model that reads has to
  be told, as `createApprovalReader` does - leaves the question waiting. "Ask me first" or "turn off autopilot"
  switches it off; only `setAutopilot(true)` switches it on.
- **The chat's `approvalMode` is not changed.** An `autopilot` chat asks about its writes in the
  runs started during the conversation (`askAboutWrites`; a run already going keeps its mode);
  `ask-all` and `read-only` ask as ever.
- **With an agent on a server** (`RemoteAgentController`) autopilot is off: the server's policy
  raised the request, so it is a question for a person, and the conversation cannot make the server
  ask about more.
- **It ends** on `stop`, silence, time, a lost microphone, another chat shown or this one cleared.
  A run under way goes on in the chat, and so do tasks.
- **The words** (`words: VoiceChatWords(...)`): what is said and listened for, in English unless you
  give your own. A call that waits for approval is described by `describeVoiceCall` with your
  sentences (`VoiceCallPhrases`), and a tool can have a whole sentence of its own (`tools`).
  `voiceWordsFromCatalog(catalog)` makes all of it from a map of strings, English where a key is
  missing (`englishVoiceCatalog` lists the keys). The web package's catalogs
  (`@dudko.dev/agent-web-ui/locales/voice/<tag>`, 33 languages) have the same keys: this package
  carries only the English one.
- **Accents count** in what is listened for: "annulé" is no "annule". Words written without any are
  also looked for without them. Words that say only yes (`words.allowPhrases`) are never sent to the
  agent while a request waits.

What the chain needs of the host:

- `VoiceInput.detector`, a `VoiceActivityDetector`: it hands on every frame of the microphone,
  speech or not. `EnergyVoiceDetector` makes the frames of 16-bit PCM by loudness against the
  room's own noise. Ask for echo cancellation, or the agent hears itself and stops. One that runs
  behind says so with `lagMs`.
- `VoiceInput.record` starts a recording of the same microphone. It is called often: for every
  utterance and every two seconds of quiet, and two run side by side for a moment.
- `VoiceInput.partials`, if your recognizer gives words while they are spoken: they are shown as
  `heard` and do nothing else; `transcribe` gives the words that count. Where nothing is being
  taken (voice turn by turn's `auto` over a reading) what it begins to make is dropped, also what
  comes of it later.
- `createPlayer`, a `SpeechAudioPlayer` for each sentence. A `PositionedAudioPlayer` also says how
  much was heard, so that an answer spoken over is cut at the right word; a `FadingSound` one
  lets it die away; a `DuckableSound` one can be turned down and a `TimedSound` one says where
  it is (voice turn by turn's `VoiceTurnsBargeIn.auto` needs both). Or `speak`, a voice that plays by itself (`createDeviceSpeaker`).
- `ChainedTransport(stopOn: VoiceStopOn.words)`, for headphones: sound alone stops nothing,
  recognised words do, and `onTranscript` says what sounded `over` them. By default speech of
  `bargeInMs` stops the voice.
- With several inputs (a call) each has its `source`; only `VoiceSource.owner` drives the agent,
  stops it or approves.

`voiceWays(googleKey:, speechToText:, textToSpeech:, pricePerMinute:)` returns the ways that can
work with what a host has: Gemini Live first when there is a Google key, else the chain.

#### Several tasks at once, by voice

With an agent on the device, each request becomes a background task (the core's `createTaskBoard`
and `createTaskDispatcher`), so the person can ask for several things, ask how each is going,
correct one and stop another. The conversation tells by itself of a task that finished, failed, was
stopped on the screen or asks something: once, at the first pause, never over the person or its own
words, several ends in one message. The talking model says it in its own words. A task that ended
without doing all that was asked (only a draft where sending was asked, a question back) is told of
and shown as not done (`unfinished`), and goes on with the person's answer, or when they ask for
it again. Asked again for what a task is doing or left unfinished, the talking model goes on with
that task (`task_steer`) instead of starting a second one from nothing; other work starts as a new
task.

It is on by default. There is one run at a time with `tasks: null`, with a
`RemoteAgentController`, while the agent is not ready when the conversation starts, and with the
chain on a model that runs on the device and no `fast` model.

| `VoiceTasksOptions` | Default | What |
| --- | --- | --- |
| `board` | one of its own | your own board, over this chat's agent |
| `maxConcurrent`, `limits` | 3 (1 on a device's model), none | of its own board; `limits` is the token budget of all its tasks together |
| `runOptions()` | - | run options of every task: `limits`, `onEvent`, ... |
| `onTaskEvent(event, task)`, `onTaskEnd(task)` | - | every event of a task's run, and its end. `task` is a `VoiceTaskRun`: `id`, `sessionId` and `said`, what the person said for this task and nothing else |
| `fast` | the chat's own model | the chain's model that talks and starts tasks: `VoiceTasksModel(model: ..., credentials: ...)` |

`voice.value.tasks` is a list of `VoiceChatTask`: `id`, `title`, `state` (`queued`, `running`,
`waiting-for-approval`, `waiting-for-answer`, `done`, `failed`, `stopped`; `state.wire` is that
name), the times, `waiting`, `approvals` (the chat's own `pendingApprovals`: answer them with
`approve` / `deny`), `progress`, `trouble` and `sessionId`. The list stays after the conversation
ends; show it while there is anything in it. `stopTask(id)` is for a Stop button.

- **Words that were not said to it** start no task and go to none. So do words the model answers
  with nothing: they are `overheard`, and nothing is played. `sendOverheard` gives them to the
  chain's model; with Gemini Live they become a task of their own, or the answer to a question read
  out.
- **"Stop"** (`words.stopPhrases`) stops the one thing that goes at once. Of several the model asks
  or picks which; the second "stop" in a row stops them all.
- **"Never mind"**, "forget it", "leave it" and their like (`words.takeBackPhrases`), said alone,
  take back only what the person asked just before: a request that is not handled yet or was kept,
  and the one task started from it when they spoke before its answer was over. Another task goes on.
  With nothing to take back they are words like any others: the model may take them as a wish to
  stop something. A Gemini Live model always decides that itself. While a task's question waits, the
  words of an option are its answer, "leave it" and "stop" too - a stop phrase once, as above.
- **What a task is asked** are the person's own words: all they said at once is the order. When that
  is several requests, each task also gets a note of which part is its own, and the notes of the
  tasks started with it as "done by others". The model that talks picks the part, but the note holds
  nothing except words the person said: an address, a link, a number or a name that a page wrote
  cannot get in. A model that names none of their words is told once to use them; after that the
  task gets all that no other task has. One part starts one task; nothing new said starts nothing.
  Scripts written without spaces (Chinese, Japanese, Thai) are matched character by character. With
  Gemini Live, where the model judges what is said to it, the order begins at the utterance the
  model quotes, or the one with the assistant's name, else the newest; what was heard before it goes
  along as data. So does the exchange (up to a minute of silence), which may quote a page: a change
  that uses an address, a link or a long number from there that the person did not say is asked
  about, never made or announced by itself. They are compared however they are written (`mailto:`,
  percent-encoded, a link's path, the spaces of a number), but not in base64 and not spelled out
  ("user (at) host"): a guard for what a model copies, not a proof. Dates, times, the workspace's
  file names and what can be undone are not asked for that. The task's title is the model's: for the
  screen, the voice and the list of tasks, never a part of the order.
- **Words that were cut** before they were handled - by a noise, a phrase for the app, more words -
  are taken up as soon as it is quiet, and nothing is started twice. "Stop", "never mind" and
  `interrupt()` take them back.
- **The chain's answer to a request** that only started tasks is the app's own sentence
  (`words.onIt`), with what was asked in the person's words: a model may say "sent" of what has just
  begun. A question the model asks back is said after it. A Gemini Live model speaks for itself.
- **A chain's model that is slow:** after 12 seconds the voice says that it is still thinking
  (`words.stillThinking`), after 40 it gives up and says so (`words.gaveUp`). A request nothing was
  done of is kept for a minute, and tried again when the person next speaks to the assistant.
- **Consent:** every task asks about its writes, as a run of a conversation does, and the rules of
  the autopilot above decide. Requests of several tasks are read out one at a time, each with its
  task's title, and an answer is for that one only. `stop` as the reply stops that task. With
  `announce`, changes that cannot be undone are announced one after another, each with a wait of its
  own; when somebody speaks in one, what the other tasks already wanted to do is asked too. While words of the person
  are still with a model, a change is asked about and not announced: they may forbid it. A looser
  approval mode chosen for the chat does not loosen a task.
- **A task's question** (`ask_user`) is read out, and answered by words said after it, or on the
  screen. A question of an MCP server is answered on the screen only.
- **Stopping** needs words of the person that no task has and no answer has used up, in any wording.
  The words that named what was stopped do not start it again. The same function stops a run the
  person started by typing.
- **Whether it was done** is asked of a model after the run, with the person's words, the calls made
  and the answer; a task that only reads is not asked about.
- **What is told of a task that is over:** the talking model is given its state, what did not work
  and its answer, as data, and says it in a sentence or two. When no model can, the app's own words
  (`words.tasksOver`) are said: they name the state, and leave the answer on the screen.
- **In the chat** the assistant's short reply is shown. The task's whole result is on its card
  (`VoiceChatTask.result`) and in the agent's memory, with a line about what it did: the next run
  knows of it. A result nobody was told of is put into the chat when the conversation ends.
- **When the conversation ends** tasks go on, and a message names them. Nothing is approved without
  the person then: a change waits as the chat's card, also in another chat, and is refused after the
  core's approval timeout. A task whose chat is cleared or deleted is stopped, and nothing of it is
  kept. Disposing the controller stops every task; `voice.dispose()` those of its own board (yours
  goes on, and the next conversation on it takes its tasks over).
- **Consent of the app:** a host that asks before anything is sent (in front of `run`) asks here
  too, by overriding `LocalAgentController.beforeTask()`: tasks do not go through `run`.
- **Tasks share** the workspace's files (the last write wins), the agent's notebook, its MCP
  connections and the provider's rate limits. Each has its own conversation memory. The chat's
  `onEvent` does not hear a task: use `runOptions`.
- **What tasks spend** counts in the `totalUsage` of the chat they are from, also after it was
  left. A budget (`limits`, or your board's) that is used up is asked about on the screen and by
  voice; nothing starts until the person says yes.

#### The screen of a conversation

`package:dudko_agent_flutter/voice_screen.dart` draws a conversation in the chat. Give
`AgentChat` a `VoiceScreenController`: a headphones button stands in the message box in Send's
place while there is nothing to send, "/voice" does the same (also while the agent works), and
while the microphone is not off the header has an indicator with the time. On a wide chat a bar
stands in the message box's place; on a narrow or low one the conversation has a screen of its own, over the
messages. It draws the state you give it and reports taps; it opens no microphone and runs no
agent.

```dart
import 'package:dudko_agent_flutter/voice_screen.dart';

final view = ValueNotifier(const VoiceViewState());

// `voice` is the VoiceChat above. A notifier of your own, so that a failure of
// `start` is shown too.
final tasks = ValueNotifier<List<VoiceChatTask>>(const []);

void show([Object? failure]) {
  final now = voice.value;
  tasks.value = now.tasks;
  final asked = now.approval;
  final error = failure ?? now.closed?.error;
  view.value = VoiceViewState(
    status: now.session.status,
    working: now.session.working,
    microphone: now.session.microphone,
    reconnecting: now.session.reconnecting,
    hearing: now.session.hearing,
    closing: now.session.closing,
    error: error,
    elapsedSeconds: now.seconds,
    heard: now.heard,
    said: now.saying,
    level: now.level,
    autopilot: now.autopilot,
    assistantName: now.assistantName,
    overheard: now.overheard,
    approval: asked == null
        ? null
        : VoiceViewApproval(
            id: asked.id,
            question: 'Allow ${asked.name}?', // your words for this call
            attempt: 0,
            waiting: asked.stage != VoiceChatApprovalStage.announcing,
            detail: now.session.approval?.detail ?? jsonEncode(asked.input),
            task: now.tasks.where((t) => t.id == asked.taskId).firstOrNull?.title,
            auto: asked.stage == VoiceChatApprovalStage.asking
                ? null
                : (line: 'It runs in a moment. Speak to be asked.', stop: 'Stop'),
          ),
  );
}

voice.addListener(show);

final screen = VoiceScreenController(
  state: view,
  options: const VoiceScreenOptions(
    ways: [VoiceScreenWay(id: 'chain', title: 'Speech to text and a voice', price: 'Billed by your provider')],
    limits: VoiceScreenLimits(silenceMinutes: 1, maxMinutes: 30),
    warnAutopilot: true,
  ),
  onStart: (choice) { // inside the tap: open the microphone from here, await nothing before it
    voice.setAutopilot(choice.autopilot);
    voice.start().catchError((Object error) => show(error));
  },
  onEnd: voice.stop,
  onAnswer: (id, decision) => decision == VoiceApprovalDecision.allow
      ? controller.approve(id)
      : controller.deny(id),
  onAutopilotOff: () => voice.setAutopilot(false),
  onSendOverheard: voice.sendOverheard,
  tasks: tasks, // the list of background tasks
  onStopTask: voice.stopTask,
);

AgentChat(controller: controller, voice: screen);
```

Dispose the controller after the chat that shows it. Its options (`VoiceScreenOptions`, set
`screen.options` to change them):

| Option | What it does |
| --- | --- |
| `ways` | The ways to talk, each with a title, its price and a note. One: a card; several: a choice. |
| `way` | The way chosen. Without it the dialog keeps what the person picks; with it, set the new one in `onWayChange`. |
| `limits` | When the conversation ends by itself, said in the dialog. `inSettings`: that the limits are changed in your settings. |
| `warnAutopilot` | Warn that actions run without questions, and offer "Start without autopilot". Asked even with `confirm: false`. |
| `approvalModeName` | The name of the chat's own approval mode in that warning (default "Ask"). |
| `confirm` | `false`: no dialog, the button starts at once (unless there is the warning). |
| `buttonPlace` | `VoiceButtonPlace.send` (default): in the message box. `header`: a button of the header's own - take it when your `composerBuilder` does not draw the box it is given. A chat with `showComposer: false` has it in the header. |
| `needsChat` | Something in the chat waits for the person (a question's form): the chat with the bar is shown in place of the screen. |
| `disabled` | The button cannot be pressed. |

- **`onStart` is called only by the person's tap and inside it**: the button (or "/voice" and its
  Enter) when no dialog is needed, the dialog's Start, Retry after a failure (unless you give `onRetry`). It gets
  a `VoiceStartChoice`: `way`, and `autopilot`, true only from Start under the warning. For a
  button of your own call `screen.open(context)` in its tap.
- **A press meant for Stop or Send never opens the microphone**: a press begun before the button
  took their place, and any within 700 ms of it, starts nothing - the same where it comes back
  after a conversation, under the finger that pressed End -; a key held down is one press.
- **A double tap accepts nothing**: the dialog's buttons that start, a request's Allow, Retry
  and an overheard line's Send take no press for their first 700 ms, each of them appearing under
  a finger that may have meant another (Cancel, Deny, Stop and End work at once). `SettledPress`
  does the same for a question of yours that opens from `onStart`, a consent before the first
  sound for one.
- **The microphone's indicator** is shown whenever `microphone` is not `off`: in the header, and in
  the window's corner while a side panel, a sheet, a dialog or another page covers the chat or your
  `headerBuilder` leaves the header's own out. It is the chat's: when you take the chat out of the
  tree with the microphone open, show one of your own.
- **A request for approval** (`VoiceViewState.approval`) is a card with Allow and Deny. The card with
  the same id is then left out of the chat, so use the id of the chat's request. `allow` comes only
  from a tap on Allow. With `auto` (an action that runs by itself after a wait) there is one button
  that answers `deny`. `task` names the background task that asks.
- **A failure** (`error`, or your own `problem`) is shown with what to do about it, Retry and Close;
  closed, it stays closed until the next start.
- `onMute` adds the microphone's switch: set `muted` in the state and stop listening yourself. Without
  `onAutopilotOff` the header only says that autopilot is on.
- `levels`, a `ValueListenable<double>` from 0 to 1, moves the circle and the wave without a new
  state for each frame; without it they follow `state.level`.
- With `tasks` the background tasks are listed, each with its state, its steps and a Stop
  (`onStopTask`): under the words on the screen, a line that opens them over the bar and the message
  box, a column beside a wide chat. The list stays after the conversation while tasks go on, and can
  be put away once all are over. A request of a task is answered on its row on the screen; one that
  does not fit there, and a task's question, bring the chat into view. A request says which task
  asks. `VoiceTaskList` is the list alone.
- Where both side panels leave a wide chat's column too thin (a tablet), the header's indicator
  (and its button, with `buttonPlace: header`) has a row of its own under it.
- A screen reader is told the state and a request's question, not each word heard or said. With
  `MediaQuery.disableAnimations` nothing moves.
- The words are the labels `voice.*`, in all 33 languages; `ways`, `auto` and a request's `title`,
  `detail` and `say` are yours.

For a screen of your own implement `AgentChatVoice` (in the main library) and give the parts to
draw (`AgentChatVoiceParts`).

#### Voice turn by turn

Hands-free, one turn at a time, in the ordinary chat. The microphone listens; a pause ends the
phrase; after a countdown ("Sending in 2 s", with Cancel, and "Send now" in Send's place) what was
said goes as your text message, marked `byVoice`, so the model is told it is your spoken request
and may be misheard. The agent works as in the chat, with the microphone closed. Its answer is
read aloud by itself (whatever Listen does outside), with the microphone closed, so that a
loudspeaker is not taken for you: the stop button ends the reading and the microphone opens. The
answer's text stays whole, "read up to here" marks where it stopped, and "Finish reading" (or saying
it) reads on from there. Where it stopped goes to the model with your next message. `bargeIn` lets
your voice end a reading (`auto` also over a loudspeaker, where it only stops it, below). An approval is the ordinary card,
which a spoken yes (allow once) or no (decline) also answers; "always allow" takes a press. Tapping the message box pauses the mode until you send or
press Continue. The screen is kept on in a browser that can; elsewhere give `wakeLock:`.

It is apart from the conversation by voice above, each switched on and off by its own button
(headphones and a waveform); while one is on, the other's button is away.

|                     | Conversation (headphones)                                   | Turn by turn (waveform)                                                       |
| ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Where               | its own session and screen, with a model that talks         | the ordinary chat: what you say is a message, the answer is the chat's answer |
| Who speaks          | both at once: it listens while it speaks and while it works | one at a time: the microphone is closed while the agent works and reads       |
| What is sent        | the conversation's turns                                    | the transcript, as your text message marked as said by voice                  |
| Tools and approvals | the conversation's                                          | the chat's own steps, cards and consent                                       |

It is in two parts: the mode (`VoiceTurns` of `voice_session.dart`: microphone, pauses,
transcription, voice) and the controller that draws it (`VoiceTurnsController` of
`voice_screen.dart`).

```dart
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';

final turns = VoiceTurnsController(
  options: VoiceTurnsScreenOptions(
    // Called inside the tap: the microphone is opened from here, await nothing before it.
    create: (choice) => VoiceTurns(
      chat: controller,
      input: VoiceInput(detector: microphone, record: microphone.record), // yours
      transcribe: (audio, {required lang, required signal}) => mySpeechToText(audio, signal),
      synthesize: (text, {lang, required signal}) => myTextToSpeech(text, signal), // or `speak:`
      createPlayer: MyPlayer.new,
      autopilot: choice.autopilot,
      bargeIn: choice.bargeIn,
      send: choice.send,
    ),
    engines: const VoiceTurnsEngines(recognition: 'gpt-transcribe', voice: 'gpt-tts'),
    warnAutopilot: true,
    onSettings: openVoiceSettings,
  ),
);

AgentChat(controller: controller, voiceTurns: turns);
```

With nothing that can hear the person, leave `create` out: the button stays and says what is
missing, with "Set up recognition" (`onSetUp`). A text-only chat, and one of an agent on a server
(which is text only), has no mode. Dispose the controller after the chat that shows it; set
`turns.options` to change its options (`VoiceTurnsScreenOptions`):

| Option                                                               | What it does |
| -------------------------------------------------------------------- | --- |
| `create`                                                             | Makes the mode inside the tap; pass `choice` (`autopilot`, `bargeIn`, `send`) on to `VoiceTurns`. `send` is the message box's own way of sending: attachments, page context, `beforeSend` and refusals apply |
| `bargeIn`                                                            | `VoiceTurnsBargeIn.off` (default), `auto`, `confirmed` or `instant`: what the start dialog says ends a reading, and `choice.bargeIn` |
| `onSetUp`                                                            | With no `create`: the button of the dialog that says what is missing |
| `engines`                                                            | `VoiceTurnsEngines(recognition:, voice:, note:)`: what the start dialog names |
| `onSettings`                                                         | "Change in settings" of the start dialog |
| `limits`, `warnAutopilot`, `approvalModeName`, `confirm`             | As for the conversation's dialog; the dialog comes once per chat |
| `consentKey`                                                         | What the start dialog asks to agree to (say, who gets the sound): the dialog comes again in a chat when it changes |
| `disabled`                                                           | The entry off |
| `showButton`, `showFace`, `showWave`, `showTimer`, `showAutopilot`   | Hide the waveform button, the box as the mode's face, its wave, the header's indicator, its "Autopilot" |
| `showReadMark`, `showFinishReading`, `showPlayingMark`, `showClosed` | Hide "read up to here", "Finish reading", the mark on the answer being read, the line that says why it switched itself off |
| `faceBuilder`                                                        | `(context, snapshot, built) => widget`: your own face over the message box |

`turns.state` is the mode now (a `ValueListenable<VoiceTurnsSnapshot>`), `toggle()` what the
button does (call it in a tap) and `stop()` switches it off, for example when a conversation starts
elsewhere; both give back the words heard and not sent. The words are the labels `turns.*`, in all
33 languages (`AgentChat(labels:)` changes them).

Options of the mode itself (`VoiceTurns`):

| Option | Default | What |
| --- | --- | --- |
| `lang` | the device's | the language spoken |
| `countdownMs` | 2000 | between the end of a phrase and sending it (`cancel`, `sendNow`) |
| `autopilot` | `false` | the calls the agent asks about run without a question while it is on (`autopilotOff`) |
| `approvals` | `VoiceTurnsApprovals.voice` | a spoken yes allows once, a spoken no declines; `card`: a press only |
| `words` | English | `allowPhrases`, `denyPhrases`, `stopPhrases` of the person's language (`voiceWordsFromCatalog`) |
| `bargeInBlocked` | | asked as each reading begins: `true` where nobody can be heard over it here (a phone's loudspeaker): that reading is as with `off`, `bargeInUnavailable` is `speaker`, and the screen says so |
| `bargeIn` | `VoiceTurnsBargeIn.off` | what your voice does to a reading. `off`: nothing, the microphone is closed until it ends or is stopped. `auto` (experimental): your voice stops it - and no more: you say your request once it listens - where it can be told from the reading's own echo, elsewhere as `off` (below). `confirmed`, for headphones: recognised words stop it, sound alone does not, and the words being read are taken for their echo and dropped. `instant`: speech of `bargeInMs` stops it at once |
| `echoGate` | `VoiceTurnsEchoGateOptions()` | `auto`'s thresholds, and `strikes` (2), `duckVolume` (0.25; keep it at 0.5 or lower, or the microphone cannot be seen to follow it), `decodeReference` (`wavSamples`), `onDeviceChange` (in a browser its `devicechange`; elsewhere none) |
| `echoTailMs` | 600 | how long after a reading its tail may still be heard: with `off` the microphone opens after it. Not used by `auto` while it can work |
| `fadeOutMs` | 150 | how long a reading your words end takes to die away; 0 stops at once |
| `silenceTimeoutMs`, `maxDurationMs` | none | switched off after this long with nothing said, or in all |
| `send` | `chat.run` | send the words another way; `false` (also later) when they did not go |
| `wakeLock` | the browser's | keeps the screen on while the mode runs; elsewhere nothing unless given |

The snapshot's `status` is `off`, `opening`, `listening`, `countdown`, `working`, `asking`,
`reading` or `paused` (`pause` and `resume`: the person types). `read(id)` and
`finishReading([id])` read an answer aloud. What a phrase means after or over a reading ("finish
reading", only "stop", a new request) and whether it is a yes or a no are asked of the chat's
decision model (`controller.decide`, a closed question); without one the phrases above decide. A
spoken word never allows "always", a skill, an app or a change of the app. With `bargeIn:
VoiceTurnsBargeIn.confirmed` use headphones: over a loudspeaker the assistant hears itself, and a
recogniser can turn its own voice into words that were never read.

**Stopping a reading by voice over a loudspeaker: `VoiceTurnsBargeIn.auto` (experimental).** On
real devices a voice often does not stop a reading with it: offer it as an experiment, with the stop
button beside it. The microphone's
detector goes on while an answer is read, and what is played is compared with what is heard. An echo
gate (`EchoGate`, no microphone and no clock of its own) follows both in four speech bands. It
answers one question - is a person speaking over the reading - and all the answer can do is stop the
reading. While a reading sounds no recording is made, and after it none before its echo is expected
to be gone. That expectation is what it measures and waits for: an echo later than it allows for
(2.5 s, or a route that changed without a sign) can still be recorded, as the app's own words.

- **Over a reading.** Sound 6 dB above the echo expected, that does not move with it, for 200 ms,
  turns the reading down to `duckVolume`. An echo follows it down; a person does not, and the reading
  stops. A false answer costs a stopped reading - "finish reading" goes on from there - and a request
  to say again what was not said.
- **After a reading**, ended or stopped, the face says "Listening" once it records again
  (`VoiceTurnsSnapshot.settling` until then): after the time the echo may still take, and then at a
  quiet moment. It is never less than `echoTailMs` (600 ms) and what the microphone takes to open:
  `auto` records no sooner than `off` would, and may record later. By the echo it is nothing where
  this reading showed that nothing comes back of what it read since its last pause of 0.7 s or more,
  the delay and a quarter of a second where what it read since that pause showed the delay (an echo
  seen at it), and 2.8 s otherwise: a short reading says nothing, nor does a short stretch after a
  pause, and a delay learned in an earlier reading, or seen before that pause, does not shorten the
  wait. The quiet is the endpointer's `silenceMs` (900 ms), or 2 s (`voiceTurnsAfreshMs`) where your
  voice stopped the reading or something you said was not taken. Any sound like speech before it
  records starts that quiet anew, the echo's own included: over a loudspeaker it records about a
  second after the echo has died away. What is begun before it records is not taken, in whole or in
  part. It says that it did not make that out whenever your voice stopped the reading, and whenever
  it heard a voice that was not the echo (louder than it, or later than the echo can still be
  arriving, by what this reading showed and 2.8 s where it showed nothing): say it again once it
  says "Listening". A sound no louder than the echo that ends within that time cannot be told from
  it, and is dropped without a word. A pause longer than the quiet in the middle of a sentence still
  sends the rest of it by itself. 10 s after the reading (`voiceTurnsSettleMostMs`) a sound with no
  voice in it holds the recording off no longer, and it asks you to say it again only where a voice
  was heard meanwhile. A voice still going on then is not taken: it asks you to say it again and
  records from your next pause, so that a sentence is not sent from its middle; from 20 s after the
  reading a pause of `silenceMs` is enough. While a sound with the tone of a voice goes on without
  such a pause (a television, music), it does not record. A short sound now and then (a knock, a
  ticking clock) does not count as a voice, nor does sound with no tone of one, where the detector
  tells: a whisper in that time is dropped without a word, and one still going on at 10 s can be
  taken from its middle. A "yes" or "no" said to a request for approval before it records is not
  taken either: say it again.
- **Before anything is a voice** the gate has to know either how late the reading comes back (up to
  600 ms) and how loud, or that nothing comes back at all, shown by a microphone that stayed quiet
  while half a second of the reading and the 2.5 s after it went by; digital silence, as a closed
  microphone gives, shows nothing. Until then, about the first three seconds of each reading in
  headphones, your voice does not stop it.
- **A strike** is a reading turned down after which the microphone followed the volume down: it was
  the reading, not a person. Stopping a reading and saying nothing is never one.
  `strikes` (2), forgotten after three readings without one, close the microphone over readings until
  the mode is switched off: the snapshot says `bargeInFallback`, and from then on, the reading going
  on included, it behaves as `off`: the microphone opens `echoTailMs` after a reading, so a
  loudspeaker later than that can be heard at the start of your turn. A short sound of yours that ends
  while the reading is turned down can be taken for one. A stop that something else caused (a noise,
  an echo the gate took for a person) is not counted: where readings stop by themselves, set
  `bargeIn` to `off`.
- **Another way for the sound** (a loudspeaker, headphones or microphone taken into or out of use):
  where `VoiceTurnsEchoGateOptions.onDeviceChange` tells of it, what was learned of the echo is let
  go. By default only a browser tells; give your own where your app learns of route changes.

How long you have to speak over a reading to stop it, measured on made signals: keep talking. It
usually takes 1 to 2 s of continuous speech, 3 s and more where your voice is barely louder than the
loudspeaker, and sometimes it does not stop the reading at all. A single short word may not: over a
loudspeaker, with a voice 10 dB or more above the echo, 0.8 s of speech stopped at most 1 reading in
10 and 1.2 s 3 to 8 in 10; at 6 dB above it, 1.2 s stopped none and 2.5 s 4 in 10. Once stopped, it
records again about two seconds after you fall silent. Where the echo comes back later than about
0.7 s, as over many Bluetooth speakers, your voice does not stop a reading at all: the stop button
does.

What is lost after a reading that ran out: what begins before it records is not taken. In
headphones, after a reading of a few seconds, that is the first 0.6 s (`echoTailMs`) and the time
the microphone takes to open; over a loudspeaker the first 1 to 2 s; after a reading of under three
seconds or so, or where only a short part was read after a pause near its end, the first 1 to 2.8 s.
After your voice stopped one, what begins within 2 s of your last word: wait for "Listening". The
shorter waits rest on what this reading showed: an output moved to a loudspeaker later than
`echoTailMs` in the very last words, with no pause before them, can still have those words recorded,
as with `off`.

`auto` is exactly `off`, and the snapshot says why in `bargeInUnavailable`, where there is nothing
to compare with or nothing to turn down:

- `reference`: the voice is `speak` (the device's own voices play where nothing can be read); the
  samples of a sentence cannot be had (`echoGate.decodeReference`: the default, `wavSamples`, reads
  WAV only, so ask your text-to-speech for WAV or give a decoder of your own); the detector fills no
  `VoiceFrame.bands` (`EnergyVoiceDetector` does; `BandMeter` is for one of your own); or the player
  is not a `TimedSound` (`position`);
- `volume`: the player is not a `DuckableSound` that says `volumeSettable` (a browser on iOS).

A voice much quieter than the echo, or little louder than it, does not stop it: the stop button ends
the reading as ever. Another voice in the room, a television or a loud noise that goes on can stop
it. This has been measured on made signals, not on every device: an echo canceller or an
automatic gain that does not follow the volume could still pass an echo for a voice. A detector that
hands frames on late should say how late (`VoiceFrame.lagMs`).

`VoiceTurnsEchoGateOptions` takes the gate's thresholds (`EchoGateOptions`, the defaults exported
as `echoGate*` constants): `marginDb` (6), `louderBands` (2 of 4), `sustainMs` and `voicedMs` (200,
60), `holdMs` (400), `minDb` and `noiseMarginDb` (-55, 9), `maxLagMs` (600), `longestDelayMs`
(2500), `learnMs` (400).

A `VoiceActivityDetector` that is a `PausableVoiceDetector` lets the device's microphone go while
the agent works and reads, and takes it again to listen; another stays open, what it hears unused.

The face draws three shapes: bars from the microphone's level while it listens, flowing lines while
the answer is read, running dots while the agent works; with reduced motion, a still one. Its
height is the same in every state. Parts for a layout of your own: `VoiceTurnsFace`,
`VoiceTurnsSlot`, `TurnsWave`, `voiceTurnsTitle`. For a drawing of your own implement
`AgentChatTurns` (in the main library).

### Search in the panels

The saved chats' panel has a **Search chats** field and the files' panel a **Search files** one.
They are two separate settings, both on by default, on `AgentChat` and on the panels used on their
own (`ChatHistoryList`, `FilesPanel`, `showFilesPanel`):

```dart
AgentChat(
  controller: controller,
  history: PortChatStore(storage),
  files: vfs,
  showChatSearch: true, // false: no field, no room for it, no keys taken, no chat read
  showFileSearch: false, // the same for the files
);
```

- **Chats**: "In the title · N", then "In messages · N" - the title, a line around the first match
  with what was found marked, the date and the number of matches. A result opens its chat and
  scrolls to the message, which is lit for a moment.
- **Files**: "By name · N" (the name, its folder, download and delete), then "In the text · N" (a
  line around the match). Only text is read (Markdown, text, code, JSON, CSV, HTML, SVG), up to
  1 MiB a file (`fileSearchMaxBytes`); other files and longer ones are found by their name. A press
  on a result opens the file's preview under its row, as in the tree, one at a time. Clearing the
  field gives the tree back with its folders open or closed as they were, at the same place; "Show
  in Files" clears it and goes to the file. A file the agent writes while the results show is
  listed under them all, past a line, and moves none of them.
- Plain substring search, not the agent's semantic one, on the device and nothing sent: any case,
  any accents and full- or half-width form (`ß` is found by `SS`), several words all of which must
  be there. Of a message, what a person sees of it: what they wrote and the answer's text - not the
  model's thoughts, tool calls or their results.
- A search starts 150 ms after the typing pauses, stops the one before, reads one chat or file at a
  time and shows results as they come; "Searching" only past 200 ms. A chat or file that changes or
  goes while results show is followed. Esc clears the field; the arrows and Tab walk the results,
  Enter in the field opens the first; a screen reader is told how many there are.
- Results move rather than jump, as the rest of the chat does (`motion`, the design tokens'
  `--awr-motion-*`): rows that come and go open and close their place and the others move with
  them, and the row under the pointer, the keyboard or an open preview stays where it is. The list
  and the results cross-fade. With `AgentMotion.reduced` or `none`, and where the device asks for
  less motion, nothing travels.
- **A search of your own** (a server's index): `chatSearch: (query) => Stream<ChatSearchResults>`,
  `fileSearch: (query) => Stream<FileSearchResults>` - each event is all that is found so far, the
  last one `done`. The built-in ones are public (`SavedChatSearch` over a `ChatHistory`,
  `WorkspaceFileSearch` over a workspace), as are the matching functions (`foldForSearch`,
  `searchWords`, `findAll`, `snippetOf`). A store that reads a chat without taking it as the one
  being written (`ChatPeek.peek`, as `PortChatStore`) is read that way.

### Files: the workspace

`AgentChat(files: VirtualFileSystem(store: PortVfsStore(storage)))` - the Dart core's workspace (a
port of the browser core's `VirtualFileSystem`, its files in the app's database) - and the agent's
file tools over it (`createFileTools(vfs)`: `fs_list`, `fs_read` with a line range, `fs_write`
with append, `fs_delete`; the reads pass `ask-writes`, a write is asked):

- a **Files** button in the header opens `FilesPanel` as a side panel at the chat's end (300 px
  beside a wide chat, resizable; over a narrow one, with a close button) - every file, grouped by
  its folder in a collapsible tree (a folder's count and total size; files of the root without
  one; `fileTreeOf` is the pure grouping). A row shows the file's name, cut in the middle so the
  extension stays (the whole path in its tooltip and for a screen reader), and opens its preview
  right under it, brought into view; each is downloaded (the platform's save dialog) or deleted.
  Few files (12 or less) start all open, otherwise the folder of the newest one; a file just added
  has its folders opened and is brought into view - unless a preview is open or somebody is at
  the list (the pointer over it, the keyboard in it, scrolled): then what they look at stays where
  it is while rows come above it. "Show in Files" always goes to its file. The head has "+" to add
  files (the platform's picker, under `/attachments/`, never over another file) and "⋯": Download
  all (`agent-files-YYYY-MM-DD.zip`, up to 512 MB) and Delete all files (asks first); under the
  list, a line says the files stay on this device. Only the rows in view are built.
  `showFilesPanel` still opens the same panel as a dialog for a host that wants one;
- what a host changes: `fileFolders: false` (one list of paths), `showFilesMenu: false`,
  `showFilesNote: false`, `allowUpload: false` (on `FilesPanel`), and what is open is kept with
  `onOpenFoldersChange` and given back as `openFolders` (the chat keeps it while it is up);
- under an answer, `FileChips` for the files its run wrote (`file.written`; "no longer in the
  files" once deleted) and `NamedFileChips` for the workspace files its text names - an inline code
  span or a link whose whole content is an absolute path, never one in plain words, a code block or
  a URL, percent-decoded BEFORE the path rules, kept only when the LISTING has it (nothing is read
  to find out), at most 12, the scan linear in the text and capped at 100,000 characters
  (agent-web-ui's `named-files.ts`, ported);
- a workspace link of an answer opens its preview (`onOpenFile`, by default the panel at that file);
- `FilePreview` by kind (`fileKindOf`): a page in the **sandboxed frame**, a picture, Markdown
  formatted or as source, CSV / JSON / code / text as text (cut at 20,000 characters, "Show the
  rest"), anything else "no preview";
- the composer's attachments are written to the workspace before the message goes (all or
  nothing: a write that fails deletes what this message wrote, says so, and the message does not
  go), so the model is told where each file is.

What a host shows of it is its own, as on the web: `showFilesPanel: false` drops the Files button
and panel (a workspace link then opens nothing) while the chips stay - the pictures and files an
answer made still show; `showFileChips: false` drops the chips; `keepAttachments: false` keeps no
attachment - it goes with its message only (the web's `composer.files: undefined`).

**The sandboxed frame** (`SandboxedFrame`, agent-web-ui's `html-preview.ts` ported, string for
string): untrusted HTML gets our Content-Security-Policy as its first element (no network source
at all, no frame, no form, scripts only with `htmlScripts: true`), inside a shell of ours whose own
policy is `frame-src 'none'` (a frame may always navigate itself; only the embedding document stops
it), in a frame sandboxed WITHOUT `allow-same-origin` - no access to the app, its keys or storage.
On the web that is the web chat's own `<iframe srcdoc>`; on Android, iOS and macOS a WebView whose
page holds the shell in a sandboxed frame: the page has no code of its own, its policy is the
frame's word for word (`sandboxedHostPolicy` - a `srcdoc` frame inherits its parent's policy, so
the page's is the most the document can be allowed, and exactly what the web allows it), its
navigation is refused once loaded, and JavaScript is off unless `htmlScripts`. So a page behaves
as on the web: with `htmlScripts: true` its inline scripts and handlers run in the inner frame -
no `allow-same-origin` (no access to the app, its storage or cookies), no network (`fetch`, XHR,
WebSocket, a picture or frame from an address are refused), no top navigation, no popup -, and
without it nothing runs; `data:` / `blob:` pictures, fonts and media load in both. Linux and Windows
have no web view Flutter can embed: there the preview shows the page's source with a button,
"Open <name>", that opens THE SAME device page in a window of its own (`SandboxedWindowSurface`;
`desktop_webview_window` - WebKitGTK 4.1 on Linux, WebView2 on Windows -, the plugin
MCP Apps and the desktop sign-in already use, so nothing new is linked). The window is sent to one
`data:text/html` address that holds the page itself (an opaque origin: nothing on disk, nothing
fetched, no script of ours in it), may go there once and after it load only its own frames
(`about:srcdoc`, `about:blank`) - a reload, a link or a script sending it anywhere is refused -,
has no back / forward / reload buttons, camera and microphone denied, WebView2's data in a folder of
its own (never the MCP Apps' profile), and nothing it says reaches the app: no bridge handler, no
start script, nothing posted to it. It closes with the preview, when the file changes and when
another is opened from the same preview. The plugin has no switch for JavaScript, so the window's
engine keeps it on: the page's scripts run exactly as on the other platforms - with `htmlScripts`
inside the same sandbox and policy, without it stopped by the same layers as on the web (the
sandbox without `allow-scripts` and the policy's `script-src 'none'`). A page whose
address would pass WebView2's limit (`previewWindowMaxUrlChars`, 2,000,000 characters) and a device
without a web view runtime keep the source, said so.

### What a tool made: pictures, audio, transcripts

A picture, a recording or a video a tool made (the core's `media.generated`, e.g.
`generate_image`) is shown under the answer whose run made it, as the React package shows it:
`GeneratedMedia` reads the file from the workspace and draws a picture inline (at most 360 px,
the platform's image codecs; a tap opens `ImageViewer`), with a line under it naming the reference
pictures the model took - or that it takes none (`mediaReferences` / `mediaReferencesUnused`). A
file that is gone, a chat without a workspace or a type that is not drawn inline (SVG, video) is
a `FileChip`; audio is a chip too unless the host hands a player (`AgentChat.audioBuilder`: the
file's bytes and type - this package plays nothing itself). What a recording said (the core's
`media.transcribed`) is `AudioTranscript` above the answer: folded, marked as the file's
(`transcriptOf`, `transcriptNote`), its text plain. A generated file is not named again by the
answer's file chips. `AgentChat.mediaBuilder` gets each item and the default as `fallback` (wrap
or replace it), `TranscriptOptions(showMedia: false)` hides both parts; `MediaView` /
`TranscriptView` (`ChatMessageView.media` / `.transcripts`) are the typed views of the state's
`media` / `transcripts`. The web's `TranscriptBlock` is `AudioTranscript` here: the Dart core
exports a `TranscriptBlock` of its own.

### Labels in 33 languages

Every string comes from `AgentLabels`: agent-web-ui's catalogs (`./locales`), GENERATED into
`lib/src/l10n/catalogs/` by `tool/gen_ui_data.mjs` - the same keys (`status.ready`, `steps`,
`approve`, ...), plural forms by each language's rules (held to the browser's `Intl.PluralRules`
on recorded samples), numbers written as the language writes them. `AgentLabels.forLocale(tag)`
picks the language as agent-web-ui does (`pt-BR`, `sr-Latn-RS` → `sr-Latn`, `no` → `nb`, else
English); `withOverrides({...})` changes any key. No label is English only: the words of the parts
this package draws and the web's labels do not have (the subagent rows, the context meter, the
model picker, the MCP panel, the notebook) are in the same catalogs, in every language.
`flutterOnlyLabels` is empty and deprecated; a key that had the same words as a catalog key
(`appCancel`, `questionOf`, `mcpReadOnly`, ...: `agentLabelAliases`) still reads, and your
override under it still wins.

### The look

`AgentChatTheme` resolves the web chat's `--awr-*` tokens (agent-web-ui's `styles.css` and its
seven presets, GENERATED into `tokens.g.dart`) the way the stylesheet cascades them: the light
defaults, the dark ones, the glass skin's palette and mapping, a preset's tokens, the host's own
(`tokens:`). One difference: a filled surface under text (the person's bubble, a filled button)
is moved just enough to reach 4.5:1 when the tokens fall short (the default dark accent under
white is 4.47:1), and so are a link's words over the panel, a notice and an answer (the default
dark accent as a link is 3.9:1 on a notice).

### Markdown

`AgentMarkdown` draws an answer with agent-web-ui's Markdown parser, ported to Dart (`parse.dart`):
paragraphs, headings, lists (bulleted and numbered items mixed under one item are one list, of the
first one's kind), code blocks, quotes, rules, GFM tables (at most 64 columns), bold / italic /
struck / code, links and bare URLs; an answer still being written is drawn as it will stay
(`markdownSettled`).
The Dart tree equals the TypeScript parser's on a corpus of 110 documents (hostile links, raw HTML,
images, every block). Model output is untrusted: raw HTML is text, a link only for http(s) /
mailto (never decoded), a file only for a workspace path (decoded BEFORE the check), no picture
ever loaded. A port rather than a package: the same tree and the same guards as every other front
end of the chat, nothing to trust beyond it.

## Saved chats

The device's storage is the **storage contract's ports** (`packages/agent-protocol/storage`): one
operation per thing the app keeps - chats and their messages, the agent's session memory, runs,
files, lessons, settings - that every backend answers the same way. This package depends on the
ports only ([`dudko_agent_store`](https://pub.dev/packages/dudko_agent_store), pure Dart) and takes
the `StorageBackend` as an argument: **the app picks the backend and adds it to its own
`pubspec.yaml`**, so an app that wants another one - or none, on the web - carries no SQLite. On a
device the backend is [`dudko_agent_store_sqlite`](https://pub.dev/packages/dudko_agent_store_sqlite):
one SQLite file in WAL mode (two windows of a desktop app share it), the bytes of big files beside
it. `SqliteStorage.open(path)` runs the database in an isolate of its own (a write that waits for
another process never blocks the UI) and is the `StorageBackend` every store below takes:

| Store | What it keeps | The contract's |
| --- | --- | --- |
| `PortChatStore(storage)` | the chats the sidebar lists and reopens (`ChatRecord`: id, title, createdAt, updatedAt, messages, totalUsage, source) | `chats`, `messages` |
| `PortContextStore(storage)` | the core's `ContextStore`: the agent's own transcript per session, so a reopened chat continues | `session` |
| `PortSkillStore(storage)` | the agent's notebook (`LearningConfig.store`) | `lessons` |
| `PortRunStore(storage)` | the core's run checkpoints | `runs` |
| `PortVfsStore(storage)` | the workspace (`VirtualFileSystem(store: ...)`); a file past 64 KiB is a blob | `files`, `blobs` |

`AgentChat(history: ...)` takes a `ChatHistory`: `PortChatStore`, or your own.

**A chat is saved as the contract says** (`messages.saveChat`): the view as it is, and a base - the
`changeSeq` of the chat's header as this app last read or wrote it (the store's own counter, never
a clock) and which messages it knew. The store writes the rows that changed - a message that is new,
edited or gone - and nothing else, so a run that saves after every model call and every message
(it does: see `AgentChat`) costs what changed, not the whole chat again. Saves of a chat run one
after another, each on the base the one before left. When another window of the app saved the chat
since, the stored chat is the truth and this window's own messages go among it, never over it
(`ChatRecord.merged` on the answer says the other window's rows are not in the view yet). The
store keeps the save a merge for as long as the view has not taken those rows - a run saves after
every model call, and a later save never deletes what an earlier one merged - and `AgentChat`
shows the merged chat as soon as no run goes (the run's own view is never replaced mid-run). A
message still streaming when the first merge happened may be stored twice (its half answer and its
whole one): a copy, never a loss. A save with no base - after the app reopened, or a view built
elsewhere - reads the stored chat first and merges, so a chat this window never read is never
replaced. A rename is one write; the next save merges as usual.
A save that fails is reported to `FlutterError`, kept while the chat widget lives and tried
again: once after 5 s, after another save succeeds, and with the chat's next change. A save the
history has not answered after 4 s has failed in the same way, and the chat's next write goes; if
the old one still lands over a newer one, the newer one is saved again. A chat deleted
from the list is not written again by the run it had, nor by a save still on its way. A chat that
could not be saved is listed (also a new one), and opening it shows it as it was left and tries
again. What could not be saved goes with the widget, and stays with the `history` it was for.
A turn followed from another window (`remote`) is never saved from here. A listing
(`ChatHistory.list`, the sidebar) reads headers only - `ChatRecord.loaded` is false, there is no
message count - and `get` reads one chat's messages.

`StorageBackend` is the contract's one seam (`call(operation, arguments)` and `notices`); it is
exported here from `package:dudko_agent_store/ports.dart`, which is pure Dart, so a web build that
only types its stores against it compiles. **Every keyed record goes through one key rule**
(`keyOf`, exported here): a key an older store held (a chat id, a session id, a run id, a lesson, a
file's path) is stored under `legacyId(key)` - control characters and `%` as `%XX` (`/50%.txt` is
`/50%25.txt`) - and read back as the key it was written for, whether or not it looks plain, so one
key is one record whichever host or migration wrote it.

An app adds the backend itself:

```yaml
dependencies:
  dudko_agent_flutter: ^0.10.0
  dudko_agent_store_sqlite: ^0.1.2   # the SQLite backend: Android, iOS, macOS, Linux, Windows
```

and, to build SQLite from source instead of downloading it, says so in ITS OWN `pubspec.yaml`
(`hooks: user_defines: sqlite3:`, see the storage package's README, "The SQLite library"). **Moving
from a version that depended on `sqlite3` through this package:** an app that adds the backend
gets `sqlite3` 3.x, which cannot live next to `sqlite3` 2.x (and so next to `sqlite3_flutter_libs`,
which belongs to that line): drop `sqlite3_flutter_libs` and move any direct `sqlite3` dependency
to `^3.9.3`, or the version solve fails. The web has no SQLite backend here: a web build keeps
the sembast stores below.

### The sembast stores (deprecated)

`openAgentDatabase()` opens one [sembast](https://pub.dev/packages/sembast) database - a file in
the app's support directory, IndexedDB on the web - and `ChatStore`, `SembastContextStore`,
`SembastSkillStore`, `SembastRunStore` and `SembastVfsStore` keep the same things in it. They are
**deprecated** and still work; they are removed, with sembast, three releases after the one that
deprecates them. Data they wrote is not touched when an app moves to the ports (the
move reads it; the old data stays for those three releases).

### Moving what a device has (the migration)

An app that had the sembast stores moves what is in that database to the ports once:

```dart
import 'package:dudko_agent_flutter/migration.dart';

final path = '${supportDir.path}/dudko-agent.db'; // the file `openAgentDatabase(name:)` made
if (!await isMigrationComplete(storage)) {
  if (!File(path).existsSync()) {
    await markMigrationComplete(storage); // a fresh install: nothing to move, one flag to gate on
  } else {
    final old = await openLegacyDatabase(path); // read only
    try {
      final report = await migrateFromSembast(
        legacy: old,
        backend: storage,
        options: MigrationOptions(onProgress: (p) => print('${p.store} ${p.done}/${p.total}')),
      );
      print(report.notes); // what was carried or kept, and why
    } finally {
      await old.close();
    }
  }
}
```

**The rule the app keeps: it never writes the new stores before the migration is complete
(`isMigrationComplete`), and never writes the old sembast database after it.** Until it is complete
the migration may write a row again (a row of the app's own with the id of a record it moves is
replaced by the record), and removes a row only when IT wrote it for a record the old database has
lost since an earlier try - it keeps a snapshot of what it writes. A row it did not
write - the app's, one it does not know - is never removed: it is counted
and told (`StoreReport.rows`, `RowCount.others`, a note), and is no failure. After it is complete
the migration moves nothing again: a change to the old database is told
(`MigrationReport.legacyChanged`, or `migrationStatus(storage, legacyPath: path)`, which opens
nothing when the file is as it was), and never moved over what the new store holds by then.

It is safe to run at every start, and to run twice at once:

- **The old database is only read, and stays for three releases.** `openLegacyDatabase` opens it
  in sembast's `readOnly` mode on a factory of its own (not the instance sembast shares per path
  with the app, which it would otherwise hand the migration - or close under the app): nothing is
  compacted, a write throws, so the file is byte for byte what the old app left - going back to
  the old stores finds all of it. No new file but `<database>.migrate.lock` and
  `<database>.migrate.owner` appears beside it (while the migration runs).
- **It can be cut short anywhere** (the app is killed, the device restarts): the place is saved in
  the new store (`importState`, one entry per old store: `sembast:chats`, ... and
  `sembast:@complete`), and the next call goes on from the last record saved. Every write replaces by
  id, so a record moved twice is the same record. What is saved is what was written: a run that
  goes on has nothing to write again (`StoreReport.rewritten` is 0).
- **A store that is done is not trusted until the whole migration is complete.** Each store's place
  is kept with a fingerprint of the old store (the count of its records and a hash of their
  content); every start looks at every store again, and one that is not what was moved - the old
  database changed in between: an app that ran, a downgrade and an upgrade - is moved again, and the
  rows the migration wrote for records it lost are removed (`StoreReport.removed`) - those, and no
  other row.
- **It is checked.** When a store is moved, each of its records is read back from the new store and
  compared with the old one: the count and a hash of the content (`StoreReport.sourceCount` /
  `targetCount` / `sourceHash` / `targetHash`), and the rows each port lists (a chat per chat, a
  file per file, a setting per setting) are counted apart from that (`StoreReport.rows`: expected,
  found, and the others' - rows the migration did not write, told in a note), so a row that is
  missing shows. One that does not read back as it was is written again (and counted); a store that
  still differs throws `MigrationMismatch` and is not marked done.
- **One at a time**, across processes: two windows of a desktop app that start it together take
  turns (an OS lock on `<database>.migrate.lock`); the second waits, then finds everything done.
  The OS lock belongs to a process, not to an isolate, so isolates of one process take turns by an
  owner file (`<database>.migrate.owner`, created exclusively, kept fresh while the migration
  runs, taken over when a killed owner left it behind: of another process, when its OS lock is free;
  of this one, after a time of no sign of life by the waiter's own clock - an isolate that is only
  stopped, in a debugger, looks the same). Even so, **run the migration from one isolate**; and a
  run that finds, before a store, at a checkpoint or every few rows it removes, that another one
  finished what it is doing stops and writes nothing more.
- **The stores the host named itself**: `MigrationOptions.storeNames` maps a store the migration
  knows (`chats`, `memory`, `skills`, `runs`, `files`, ...) to the name it has in the database, for a
  host that passed a `storeName` to `ChatStore` or the Sembast stores. The first call keeps the
  names in the new store: until the migration is complete another mapping throws an
  `ArgumentError` naming both; once it is complete the names of a call are not looked at (the old
  database is judged by the names it was moved with).
- **A wrong mapping can be undone before it is complete**: `resetMigration(storage)` forgets the
  names, the places and the fingerprints, and removes what the migration wrote - the rows its
  snapshots name (a chat carried as `sembast.my_chats`, say), and no other row, the app's included.
  The next call plans afresh, with the mapping it is given. After the migration is complete it throws
  a `StateError`: what was moved is the new store's by then. It can be cut short and called again.
- **One old database.** The migration moves the database the app had, and keeps its places,
  snapshots and names under one name (`sembast`). More than one old database is not supported: two
  that hold a record of the same id would need a rule for the row, which the ports hold once.
  `importState` is global while the ports and the settings port are per owner: a host must not
  pass different owners to one migration.
- **Ids agree with the live stores**: a key goes through `keyOf`, the one rule of every keyed record
  (see above). A message of an old chat
  with no id (or a repeated or unusable one) gets the id the contract gives it, so a chat moved
  here and one saved by `PortChatStore` are the same to a reader. One difference from the
  reference backup reader: a message made different (`id~2`) keeps its original id in the chat's
  leftover (`@ids`), not as the row's `legacyKey` - a store refuses a `legacyKey` that its id is not
  the encoding of.
- **Nothing is dropped.** Every store of the old database is moved: `chats` (header + one row per
  message), `memory` (sessions, in chunks of at most 1 MiB), `skills` (the notebook), `runs`,
  `files` (a file past 64 KiB as a blob, in parts of 1 MiB), `user_skills`, `memory_facts`,
  `search_vectors`, and the settings port's `model_listings` and `main` (settings, model, consent,
  last backup). What the ports have no place for is **carried** in the settings port's namespace
  `sembast.<store>`, whole (`value:<key>`) or beside its record (`leftover:<key>`: a chat's field the
  ports do not know, a file's `updatedAt`, a field that was `null`) - a store of another name goes
  there entirely. A default filled in for a field a chat lacks (a title, a time) is told in the
  notes. One case stays in sembast with a note instead: search vectors of another embedding model
  than the one the new store already holds (vectors are derived data, made again from the text; they
  go when sembast is removed).
- **Vectors are derived data.** A store of search vectors that is moved again keeps what it moved
  with `vectors.keep`, which drops every vector not listed: one that another writer adds at that very
  instant can go with them, and is made again from its text.
- **A large database is a record at a time.** sembast holds the whole database in memory once it
  is open (the old store's own cost); the move adds one record's copy, a call of at most about
  1.4 MB, the key of each record (and of each row it makes) of the store being moved, and a digest
  per vector.

The move must finish before the app uses the new store for what is being moved: the stores of the
ports replace what a record's id names, so a chat saved by the new store before the move reaches
its chat would be replaced by the old one. (The app's
switch to the ports waits for `isMigrationComplete`: the reference app, `apps/app-flutter`, moves
once at start-up behind an "Updating storage" screen, stays on the old database for a launch where
the move cannot be done, and writes sembast never again once it is complete - see its README,
"Storage".)

#### On the web

The old database is sembast_web's IndexedDB database, and the move is the same one, onto
`dudko_agent_store_indexeddb`'s `IndexedDbStorage` (the app adds that package, as it adds the SQLite
one on a device). `path` is the IndexedDB database's name (`openAgentDatabase(name:)`), and three
things are different:

- **Closing the other windows.** `openLegacyDatabase(name, onBlocked: ...)` is also what detaches the
  tabs of the previous release from the old data, and it can wait for them. sembast_web does not
  close its connection when another tab asks for a newer version of the database, and an old tab
  that stays open goes on writing into it: those writes would be lost after the move. So the open
  asks for IndexedDB version 3 where sembast_web asks for 2 (the stores are the same). The browser
  holds that request until every connection to the database is closed, and tabs of the previous
  release that open meanwhile are queued behind it; once it is through, sembast_web cannot open the
  database at all (`VersionError`: it asks for 2), so nothing of the previous release can write to it
  again. `onBlocked` is called once when it has to wait: tell the person to close the other windows
  of the app. (The whole account is in `src/store/migration/legacy_idb_web.dart`.) A tab reloaded under a
  service worker that still serves the old build is the previous release again, and by the above it
  gets the `VersionError` (it asks for version 2): its error, not a write.
- **The lock is a Web Lock** (`MigrationLock.beside(name)`): one holder across every tab and window of
  the origin, given back by the browser when a tab is closed or crashes. Where there are no Web
  Locks (an insecure page, an old browser) taking it throws an `UnsupportedError`, and the move is not
  made without it. **`startMove(name, onFound:, onBlocked:)` takes the steps in the one safe order:**
  the lock, then the look at whether the old database is there (under the lock: what was seen before
  a wait is not what is there after it), then the open (which may wait for the other windows: only
  the window that holds the lock waits). It returns a `MigrationStart` holding the lock and the
  database (`database` is null where there is none); move under the lock you hold
  (`MigrationOptions(lock: MigrationLock.inIsolate(...))`), and `release()` when done. A launch whose
  move did not finish keeps the start for as long as it runs and calls `openForWriting()` on it. Do
  not open the old database any other way: a look or an open before the lock is a window that bumps
  the version under the one that moves.
- **Read only is enforced at the IndexedDB level.** sembast's `DatabaseMode.readOnly` is not read only
  on the web: it refuses a write after the write reached IndexedDB (the record is kept, the call
  throws), so the connection `openLegacyDatabase` opens refuses every transaction that could write.
  The old database is not changed by the move (its revision and entries are the same after it), and
  it gives way to a delete (another window's
  "Delete everything").

A launch whose move did not finish **runs on the old database** (it is the data until the move is
complete): `openLegacyDatabaseForWriting(name, onBlocked: ...)` opens it at the same version 3, with
sembast's own writable connection (sembast_web's own factory asks for 2 and cannot open it any
more), and the launch holds the move's lock until it ends. `deleteLegacyDatabase(name)` is what
"Delete everything" removes it with: it waits for the connections that are open, and throws a
`TimeoutException` after 10 seconds of being held up by a window that does not close.

`legacyExists(name)` asks whether the old database is there without making it (opening an IndexedDB
database that is not there makes it, and sembast's own check does exactly that). It does not use
`indexedDB.databases()`, which Firefox before 126 (the ESR 115) does not have: it opens the database
and aborts the upgrade that would make it, so the answer is the same on every browser, and "the
browser cannot list databases" is never read as "there is no old database" (a fresh install, marked
complete) or as "nothing to move". **"No" is only said of what holds nothing** (no such database, no
object store in it, or sembast's stores with neither a meta record nor an entry): a look that cannot
be finished (the open is refused, a read fails, the transaction throws or is aborted) and a database
that is there but is not read as sembast's (stores that are not its own, a meta record that does not
say `sembast: <number>`, entries and no meta record) throw a `StateError`. The host shows its
blocking screen for it; "no" is a fresh install, and a database that may hold the person's work must
not be taken for absent.

### A chat in your app's routes

`AgentChat` never changes a route by itself. Your app can bind the open chat to its own routing
(a deep link, a route parameter), opt-in: `chatId` names the saved chat to show, `onChatChange`
tells you which saved chat is shown and why:

```dart
AgentChat(
  controller: controller,
  history: PortChatStore(storage),
  chatId: state.pathParameters['chat'],          // go_router, or your own routing
  onChatChange: (id, cause) {
    final to = id == null ? '/chat' : '/chat/$id';
    // A new entry for the person's own move, the same one for the rest.
    cause == ChatChangeCause.pick || cause == ChatChangeCause.newChat
        ? context.push(to)
        : context.replace(to);
  },
)
```

Only a chat id is taken (`isChatId`: a lower-case UUID, or the `chat-…` of earlier versions);
anything else is ignored, never looked up. Saved chats are on THIS device only: a link opened on
another device or by another person opens nothing - the chat says "This chat is not on this
device" in words (`chatNotHere`, `showChatNotHere`) and starts a new chat; nothing is created or
read from anywhere else. Deep links themselves (an app link, a custom scheme, a web address) are
your app's routing: on the web, a fragment (`#chat=<id>`) is not sent to your server. With an
agent on a server (`RemoteAgentController`) the conversation is the gateway's session, and
isolation is the gateway's auth: behind a gateway without auth a session id is the capability to
read the conversation - never put it in a link then (the Temporal swarm has no owner check; see
agent-protocol's known gaps). `ChatBinding` is the same logic without the widget.

### Resuming a run on the device

`PortRunStore(storage)` keeps the core's run checkpoints in the same database (the contract's
`runs`): pass `runs.persistence` as `AgentConfig.persistence`, list what an app that was killed (or a stop,
or a failure) left unfinished with `runs.interrupted(sessionId: ...)`, and continue one with
`LocalAgentController.resume(runId)` - the plan and the finished steps come from the checkpoint,
only what is left runs. agent-web-ui's controller has no resume (a page's run is not checkpointed
by default); this one is the Flutter package's own.

## MCP servers

`McpServers` is the person's own MCP servers for an agent on the device (the React package's
`useMcpServers`): `add` (a name, an https address - http only on this device's own loopback -,
the protocol `legacy` / `auto` / `modern` - or the deprecated HTTP+SSE transport
(`transport: 'sse'`, the 2025 revisions only) -, and no authorization, a header, or OAuth), `remove`,
`setEnabled`, `reconnect`, `refresh` after a server announced new tools (`changed`), a rule per
tool (`setToolPermission`: always allow, always ask, never - the core's consent rules), and
`applyTo(config)`, which gives an `AgentConfig` the connected servers' tools (`<server>__<tool>`)
and those rules (the host's own rules win). `load()` reads the list saved in the vault and
connects what is on.

- **Secrets in the vault, bound to the address.** A header's value and every OAuth record (the
  client, the tokens, the PKCE verifier, the state) are kept in the `SecretVault` under the
  server's origin, path and query - never in the list of servers. A server whose address changes,
  another server on the same host, or one without headers at the same address is never sent them;
  `remove` deletes them.
- **OAuth** is the Dart core's (PKCE, the client by metadata document or dynamic registration, the
  state and the issuer checked, refresh). Who the app is: `clientMetadataUrl` (its client ID
  metadata document, where it hosts one), else a dynamic registration named `clientName` (default
  `dudko-agent-flutter`; also the `clientInfo.name` the MCP server is told) with `clientMetadata`'s
  extra fields (`client_uri`, `logo_uri`, ...). `signIn(name)` opens the authorization page in the
  platform's browser through `flutter_web_auth_2` (a system sheet on Android / iOS, a popup on the
  web) and reads only an address on the app's own `redirectUrl` (its scheme, host, port and path)
  when it comes back - on a device an https app link of the app's (an Android App Link, an iOS
  Universal Link: `flutterWebAuthBrowserFor` hands `flutter_web_auth_2` its exact host and path,
  `mcpWebAuthOptionsFor`; iOS 17.4 / macOS 14.4 catch an https callback, older systems are refused
  before anything opens - `mcpHttpsCallbackProblem`) or a custom scheme; on the web a page of the
  app's own origin (`web/auth.html`, below) that posts the address back to the app. A custom scheme
  can be claimed by any app (RFC 8252, section 8.6), and an authorization server that takes only
  client ID metadata documents may refuse one: prefer an app link or the loopback.
  `McpServers(loopbackSignIn: true)` on a desktop is RFC 8252's native-app flow: the page opens in
  the SYSTEM browser (`url_launcher`, no web view in the app) and the answer comes back to a
  listener of the app's on `http://127.0.0.1:<a port the system picks>/callback` - bound to
  127.0.0.1 only, taking ONE `GET /callback` whose `state` is the request's own (anything else a
  400, the listener still waiting), closed after that answer or `loopbackTimeout` (5 minutes), and
  answering the browser with a short "you can close this tab" page. The redirect registered (DCR,
  or an app's client document) is `http://127.0.0.1/callback` without a port: the authorization
  server must take any port there (section 7.3). Nothing is opened until the person taps Sign
  in. On a phone whose system sheet cannot come back to an https app link (iOS before 17.4) the
  same listener works inside the app: `McpServers(loopbackSignIn: true, signInSheet: ...)` opens
  the page in the host's `McpSignInSheet` (a sheet inside the app - an `ASWebAuthenticationSession`
  that watches for no callback - instead of the system browser), takes the answer at the listener
  and closes the sheet; the person closing the sheet first ends the sign-in. The sheet is the
  host's (a few lines of Swift: the package ships no native code).
- **A server's questions** (elicitation) wait in a queue (`pendingElicitations`,
  `answerElicitation`) for the card: `AgentChat(mcp: servers, onOpenElicitationLink: ...)` shows
  `ElicitationPrompt` above the message box - the server's words as plain text under a caption
  saying whose they are, a form checked field by field before it is sent (`elicitationFormAnswer`,
  held to the core's own validator), a link shown in full and opened only by the person's tap on
  Open and only when it is https (http on a loopback host) without credentials, what was typed kept
  in the card only, the questions nobody answered said so. The core's guards stand behind it: the
  caps, the time limit, a helper's call never asking, no value in an event.
- **Enterprise sign-in** (ID-JAG): an app that signs its people in with the organization's identity
  provider gives `McpServers(enterpriseProvider: (spec, storage) => McpEnterpriseOAuthProvider(...))`
  - the IdP's settings and its single sign-on (`getIdToken`) are the app's configuration, never
  typed by the person. A server set to `McpAuthKind.enterprise` then connects with no human step
  (the core's provider: the guards of the browser core), the access token in the vault under the
  server's address and deleted with it; a provider made for another address is refused. Without
  `enterpriseProvider` the form does not offer the kind and such a server does not connect.
  The client's signing key (`private_key_jwt`) is never a JWK the app holds: `openMcpEnterpriseKey(keyId:
  'corp')` makes an ES256 key the first time (or imports one, `importJwk:`, the first time only)
  and answers an `McpEnterpriseKey` - an `EnterpriseAssertionSigner` the core's provider takes as
  `privateKey` (`algorithm: 'ES256'`, `keyId: key.keyId`); register `await key.publicJwk()` with
  the IdP / the authorization server. Where the key lives:

  | Platform | The private key |
  | --- | --- |
  | Web | a WebCrypto ECDSA P-256 `CryptoKey`, made or imported NON-EXTRACTABLE, in IndexedDB (`<namespace>-mcp-keys`) - the vault's design: script, this package included, can only sign with it (`crypto.subtle.sign`), never read it |
  | Android, iOS, macOS, Windows, Linux | the private JWK in the app's secure vault (flutter_secure_storage: Keystore-backed encryption, the Keychain, DPAPI, libsecret) under `mcp-enterprise-key:<keyId>`, read for each signature and let go with it - never in a field, sembast, a log or an error |

  The package does no hardware-backed, non-exportable signing (Android Keystore / Secure Enclave):
  on mobile the key is in the vault. An app that has its own keystore passes any
  `EnterpriseAssertionSigner` instead.
- **A server's skills** (`McpServerSpec(skills: true)`, 2026-07-28 only - `protocol` `auto` or
  `modern`; `skillsDynamic` also takes its generated skills): they join the agent's catalog as
  `<server>/<skill>` through `applyTo` (the core's MCP skills: verified, under a third-party
  preamble), and each enters the model's context only after the person saw it -
  `ToolApprovalPrompt` draws such a request as `SkillConsentCard` (the server, the skill, its
  description, size and files, the very text the model would read behind "Show what the
  assistant would read", Allow once / Always for this server / Deny). The servers screen offers
  the switch only where 2026-07-28 may be spoken and counts a server's skills.
- **MCP Apps** (`McpServerSpec(apps: true)`, the add form's "Its apps" where the app passes
  `offerApps`): `AgentChat(mcpApps: McpAppHost(connectionOf: servers.appsOf, approve:
  controller.approveAppToolCall, sampler: controller.sampleForApp, openUrl: ..., saveFile: ...,
  sandboxUrl: 'https://{server}.apps.example/sandbox/v1', pageOrigin: ...))` draws a tool's app in
  its answer (`McpAppFrame`) - ALWAYS on an origin of its own: the sandbox page agent-web-ui ships
  (`./mcp-app-sandbox`, `apps/app-sandbox`) on another origin than the frame's page, through the
  web's shell (no script, `frame-src` pinned to the proxy's exact URL), the handshake held to the
  proxy's window and origin, a second handshake stopping the app. On the web an `<iframe>` in the
  page (`pageOrigin` is the page's own); on Android, iOS and macOS a WebView (`webview_flutter`)
  whose page is given `pageOrigin` - an origin the sandbox page's allowed hosts must list - and
  holds the same `<iframe>` and a relay to Dart. On Linux and Windows (Flutter embeds no web view
  there) each app runs in a WINDOW of its own (`desktop_webview_window` - WebKitGTK
  4.1 on Linux, WebView2 on Windows, the same plugin `flutter_web_auth_2` signs in with): the
  window opens `<pageOrigin>/mcp-app-window` and a script at document start - top frame and that
  exact address only - writes the same page (its policy first, the shell as the `srcdoc` of a
  frame, a relay) before anything of that address runs, so the page is on `pageOrigin` as on a
  phone; the window may go to that address once, and after it load only its own frames (the
  shell's `about:srcdoc` and the sandbox page's exact URL) - nowhere else; Dart hears only the relay's
  channel from `pageOrigin`, and posts to the proxy's exact origin, never `*`; the window has no
  address bar, reload or navigation buttons, the camera and microphone denied (WebView2), its
  data under the app's support directory. The answer's frame says "It runs in a window of its
  own." (no full screen there); closing the window stops the app ("Reload" opens it again), and a
  machine without a web engine (no WebView2 runtime) gets the frame's "cannot be shown here".
  Where `McpAppHost.supported` is false (a host may override it with
  `McpAppHost.supportedOverride`, or `McpServers(appsSupported:)`) the extension is not even
  declared to the server: by the extension's own negotiation the server answers with its text
  results, and its tools for an app alone are not offered (the server's apps are handled as
  declined: no app of it is read, no `mcp.app` event, so no frame or "cannot be shown here"
  plaque is drawn for it).
  The app's JSON-RPC is agent-web-ui's bridge, ported
  (`McpAppBridge`: the allow-list, the checks, three in flight); its tool calls go through the
  agent's consent gate (the card says the app asks; Approve / Always allow are `ArmedButton`s);
  links, messages, files and sampling requests are cards above the message box
  (`AppRequestPrompt`, each "yes" armed only after 500 ms shown, uncovered and still); full screen
  only for an app that declared it, right after a press in its frame. Without a sandbox page that
  can be used, or without a web engine on the machine, the frame says so and the app does not
  run - never in a weaker frame. Where it differs from the web: there is no opaque fallback
  (the web runs an app without a sandbox page in an opaque `srcdoc` frame); "the person just acted
  in the frame" is a press on it within 5 s - a pointer down that Flutter sees (Android, iOS, the
  web's frame taking the focus), or, in the WebView's page, the page's own transient activation
  (`navigator.userActivation.isActive`, which a click in the app's frame gives every ancestor)
  read by its relay as the app's message arrives, beside the message and never from it (Dart reads
  only what that relay sent, not what a frame writes to the WebView's channel itself): on macOS
  the WebView is a native view that gets the mouse, and Flutter sees no press there (a WebKit
  without `navigator.userActivation`, before Safari 16.4 / macOS 13.3, has no full screen on a
  Mac); the side panel (`variant: 'panel'`) is not ported - full screen is; the host context's
  `timeZone` is the platform's name for it, not always an IANA id.
- `McpServersPanel` is the screen: each server's state and protocol, its tools (the server's words
  as text, read-only / may change things, has an interface) with a rule each, Sign in / Sign out,
  Connect again, Remove, and the form that adds one (a header's value straight to the vault). With
  `approvalMode` (the chat's mode), each tool and group also says what happens to a call now:
  runs without asking, asks first or blocked. `builtIn` is drawn
  first, before the person's servers ([the "App settings" card](#the-agent-sets-up-your-app)); no
  server is given the card's name or its tools' names (`isReservedServerName`).

The web build needs `web/auth.html` (the Flutter app has one) and the server's CORS to allow the app's
origin (with `Mcp-Method`, `Mcp-Name` and `MCP-Protocol-Version` for 2026-07-28). A desktop signs
in through `flutter_web_auth_2`'s desktop web view (`desktop_webview_window`) like
every other platform - `libwebkit2gtk-4.1-dev` is needed to build for Linux - unless the app opts
into the loopback flow above.
### MCP: what the web has and where Flutter is

Every MCP feature of the browser core (`@dudko.dev/agent-web/mcp`), the React package
(`useMcp`, `useMcpServers`, `ElicitationPrompt`, the MCP skills consent card, `McpAppFrame`,
`ArmedButton`) and the ui package (`elicitation.ts`, `mcp-app.ts`, `mcp-app-policy.ts`, the
sandbox page), against the Dart core (`dudko_agent`) and this package. "Yes" means the same
behaviour with the same guards; "no" is a gap. The web exposes
no general `resources/*` or `prompts/*` API (only what skills and apps read), so neither has a row.

| Feature (web) | Dart core | Flutter |
| --- | --- | --- |
| **Transports** | | |
| Streamable HTTP, the 2025 revisions (`initialize`, `Mcp-Session-Id`, the GET stream of notices) | yes | yes |
| Streamable HTTP, 2026-07-28 (`server/discover`, `Mcp-Method` / `Mcp-Name`, `subscriptions/listen` reopened with backoff) | yes | yes |
| `protocol: legacy / auto / modern` (decided once; `auto` falls back, `modern` refuses a 2025 server) | yes | yes (the add form) |
| HTTP+SSE, the deprecated 2024-11-05 transport (`transport: 'sse'`, the 2025 revisions only; the endpoint on the stream's own origin); a dropped stream opened again by the core (a new session, the names kept, a call in flight failed and never sent again, `reconnection`'s backoff, then down) | yes | yes (the add form's Transport) |
| Per-server connect deadline, one failing server never holds the others | yes | yes |
| Message size and request deadline bounds (16 MiB, 60 s) | yes (the port's own; the SDK has none) | yes |
| CORS diagnosis (`diagnoseMcpCors`) | n/a off the web | no (the web build reports the browser's failure as is) |
| **Authorization** | | |
| None | yes | yes |
| Static headers / `getHeaders` | yes | yes (a header's value in the vault, bound to the address) |
| OAuth 2.1: discovery, PKCE, state, `iss`, the token bound to its server, https only | yes | yes (`flutter_web_auth_2`, `web/auth.html`) |
| OAuth client by metadata document (CIMD) or dynamic registration (DCR) | yes | yes (`clientMetadataUrl`) |
| Refresh before the connect and on a 401 | yes | yes |
| Enterprise-managed authorization (ID-JAG: the IdP's token exchange, `private_key_jwt` / secret, the JWT bearer grant) | yes (`McpEnterpriseOAuthProvider`) | yes (`McpAuthKind.enterprise` with the app's `enterpriseProvider`; the web's React package has no UI for it - a host passes the core's provider) |
| **Tools** | | |
| `tools/list` paging (100 pages, a repeated cursor ends it) | yes | yes |
| Naming `<server>__<tool>`, sanitized, 64 characters, no two tools one key | yes | yes |
| `readOnlyHint` to the consent gate; `destructive` read for the host | yes | yes (shown on the servers screen) |
| `listed`: every tool, mounted or not, for a host's settings | yes | yes |
| `list_changed` → `onToolsChanged`, `refreshServer` in place, reconnect | yes | yes (`changed`, `refresh`, `reconnect`) |
| A rule per tool (always allow / ask / never), the host's rules win | n/a (the core's rules) | yes |
| Structured results (`structuredContent` once, the `outputSchema` note), `isError`, JSON-RPC errors | yes | yes |
| Server `instructions` under the third-party preamble, capped (`mcpInstructions`) | yes | yes |
| **Elicitation** | | |
| Form mode: the flat form, the answer checked, sent once, only to the server that asked | yes | yes (`ElicitationPrompt`) |
| URL mode (opt-in): https / loopback only, no credentials, opened only on a tap | yes | yes (`elicitation: McpElicitationOptions(url: true)`) |
| Caps (5 per call, 20 per run), the time limit, the step's clock stopped while it waits, helpers refused, names-only events | yes | yes |
| A question nobody answered said; the queue cancelled on a stop and on dispose | n/a | yes |
| **MCP skills** (`io.modelcontextprotocol/skills`) | | |
| `skills: true` per server (2026-07-28 only), `<server>/<skill>` in the catalog, caps (32 / 64, 16 000 / 32 000 characters) | yes | yes (the add form's "Its skills", a server's count) |
| `SKILL.md` and files read on demand, verified (size, SHA-256, frontmatter - the SDK's YAML subset), third-party preamble, code tools always asked while one acts | yes | yes |
| `resources/directory/read` (a skill's directories, drift noted, `onToolsChanged` once) | yes | yes |
| Load by URI (`skills/get`), nested skills | yes | yes |
| Consent: `once-per-skill` / `ask` / `never`, "Always for this server" | yes (`config.mcpSkills`, `McpSkillsOptions(consent)`) | yes |
| The consent card with the skill's text as preview | n/a | yes (`SkillConsentCard` in `ToolApprovalPrompt`, `showSkillPreview`) |
| Generated (`dynamic`) skills: read whole into a snapshot before anyone is asked, the yes bound to its digests | yes (`McpSkillsOptions(dynamic: true)`) | yes ("Also its generated skills") |
| **MCP Apps** (`io.modelcontextprotocol/ui`) | | |
| The extension declared, `_meta.ui` read, `visibility` (an app-only tool not mounted), the `mcp.app` event | yes (`apps` per server / connection) | yes (`McpServerSpec(apps: true)`, the add form's "Its apps" with `offerApps`) |
| `readUiResource` (only a `ui://` its server declares, MIME / size checked, cached), the CSP from declared origins | yes (`ConnectedMcp.apps`) | yes (`McpServers.appsOf`) |
| The sandboxed frame on an origin of its own (the shell, the sandbox page `/sandbox/v1/<policy>`, the handshake, a reload breaks it) | n/a | yes (`McpAppFrame`: a WebView on Android / iOS / macOS, a window of its own on Linux / Windows, an `<iframe>` on the web; the SAME shell and sandbox page) |
| The JSON-RPC bridge and its allow-list (`ui/initialize`, `tools/call`, `ui/open-link`, `ui/message`, size, display mode; at most 3 in flight) | n/a | yes (`McpAppBridge`, a port of `mcp-app.ts`) |
| An app's tool call through the consent gate (`approveAppToolCall`, "always allow" per server identity) | yes (`Agent.approveAppToolCall`, `appGrantKey`) | yes (`McpAppHost`, `LocalAgentController.approveAppToolCall` with the frame) |
| Link and message requests (`AppRequestPrompt`) | n/a | yes (`AppRequestPrompt`; an accepted message is a draft in the box) |
| `ArmedButton`: every "yes" to an app armed only after 500 ms on screen and still | n/a | yes (`ArmedButton` on `PromptArming`, a port of `createPromptArming`; covered = another widget hit first at its middle) |
| Downloads (`ui/download-file`: the server's resource only, size cap, refused types / extensions) | yes (`readResource`) | yes (with the host's `saveFile`) |
| Sampling (`sampling/createMessage` → `sampleForApp`: caps, rate per app, consent) | yes (`Agent.sampleForApp`, `config.appSampling`) | yes (`McpAppHost(sampler: controller.sampleForApp)`, the card with "Always for this app") |
| Fullscreen (`ui/request-display-mode`, only on a gesture), the colour scheme handed to the frame | n/a | yes (only for an app that declared it, within 5 s of a press in its frame; Esc / Exit leaves; the app's prompts drawn in that chrome) |

## A model on the device

`LocalModelController` is the React package's `useLocalModel`: any on-device runtime as an engine,
loaded on request with its progress.

```dart
// The engine of the Dart core's seam (`OnDeviceRuntime`): YOUR runtime - llama.cpp, LiteRT-LM,
// the browser's built-in model. This package brings none.
final local = LocalModelController('qwen3-0.6b', createOnDeviceEngine(myRuntime));

ChatButton(label: 'Download and load', onPressed: local.supported && !local.loading ? local.load : null);
if (local.loading) ModelLoadBar(progress: local.progress, text: local.text);
if (local.error != null) Text(local.error!);
if (local.ready) AgentChat(controller: LocalAgentController(AgentConfig(model: local.model!)));
```

Nothing is downloaded until `load()` (models are large: keep it behind a tap). Everything it
reports - `model`, `ready`, `loading`, `progress`, `text`, `error`, `contextWindow` - is about the
CURRENT `modelId`; loading another id frees the previous model first (one in memory), a load
superseded by another frees what it built, `unload()` and `dispose()` free the memory, a device
the engine cannot run on (`supported`) gets its `unsupportedMessage` and the engine is never
asked. `LocalModelEngine` (`create`, `warmUp`, `unload`, `supported`, `unsupportedMessage`,
`contextWindowOf`) is the web's shape, for an engine that is not an `OnDeviceRuntime`.
`ModelLoadBar` is the progress bar with the runtime's text.

**Which engine.** None is a dependency of this package: a person who installs it for a cloud agent
pulls no native LLM runtime. The Flutter app has both kinds, each behind a conditional import: on the
web the browser's built-in model (Chrome's and Edge's Prompt API,
`apps/app-flutter/lib/engines/prompt_api_web.dart`, no package), and on Android, iOS, macOS,
Linux and Windows llama.cpp through a package of its own,
[`dudko_agent_flutter_llamadart`](../agent-flutter-llamadart): an `OnDeviceRuntime` over
[`llamadart`](https://pub.dev/packages/llamadart) (llama.cpp) - GGUF models from a file
or a guarded https download. The Flutter app's README ("A model on
this device") is the worked example: a picker of pinned models, the consent, the download policy,
what each platform needs. An app that adds it takes on two things: its build hook downloads
prebuilt native libraries at build time, and it raises the app's Apple minimums (iOS 16.4,
macOS 14).

### The list of device models (`DeviceModels`)

The React package's `DeviceModels`, host-driven: the package knows no engine, so the host hands
the rows (`DeviceModelInfo`: id, name, size in bytes, licence, `fit` - ok / heavy / unknown /
too big / unsupported - with its note, notes, warnings) and what it knows of each
(`states: {id: DeviceModelRowState}`: phase - absent, partial, downloading, stopped, failed,
ready -, bytes loaded and total or a fraction with the host's own words, an error in words,
`inUse`), and gets the person's choices back:

```dart
DeviceModels(
  models: [DeviceModelInfo(id: 'phi', name: 'Phi-4 mini', bytes: 2491874272,
      licence: DeviceModelLicence(name: 'MIT', url: licenceUrl))],
  states: {'phi': DeviceModelRowState(phase: DeviceModelRowPhase.partial, loaded: 150000000)},
  hosts: ['huggingface.co'],
  onDownload: (id) => picker.load(id, download: true), // only from the consent's "Download"
  onStop: (id) => picker.stop(),
  onDelete: (id) => picker.delete(id),                 // only after "Delete …?" is confirmed
)
```

Each row: its name, "licence · size", the fit's note (a model too big for the device is marked,
still offered - the person decides; an unsupported one is listed, never offered), what is on the
device (whole, or a part with Continue), Download / Continue - which opens the CONSENT first
(the size, where it comes from, the licence with its link; `onDownload` is called only by its
confirm, never by Cancel or a tap outside) - the progress (`ModelLoadBar`, in bytes) with Stop,
Delete (asked first), the error in words; one download at a time (`busy` disables the rest), and
the total on the device. The dialogs are at most 440 px wide on a wide window
(`dialogMaxWidth`, `deviceModelDialogWidth`). `showTitle`, `showTotals`, `showLicence`,
`showSize`, `showFit` hide parts; `lead`, `notice`, `footer` add some; `rowExtraBuilder` /
`rowActionsBuilder` / `consentExtraBuilder` add the host's lines and buttons (a row `inUse` shows
only the host's: Start, Unload); `consentText` replaces the consent's words (the catalogs' say "in
this browser"), `formatBytes` the sizes. `DeviceModelCard`, `DeviceModelButton`,
`DeviceModelActions`, `showDeviceModelDialog`, `DeviceModelQuestion` and `DeviceModelConsent` are
its parts, for a row of the host's own in the same look (the Flutter app's "a file on this
device"). Where it differs from the web: `DeviceModelRowState` / `DeviceModelRowPhase` are the web's `DeviceModelStatus` /
`DeviceModelPhase` (the Flutter app has types of those names). The Flutter app's picker
(`apps/app-flutter/lib/device_models_panel.dart`) is the worked example.

## Skills and the agent's notebook

The Dart core's skills (`AgentConfig.skills`) and notebook (`learning`) work on the device as they
do in the browser: `PortSkillStore(storage)` keeps the agent's lessons in the app's database (the
contract's `lessons`) - pass it as `LearningConfig(store: ...)`. The local controller's snapshot has the
notebook (`learned`: each lesson's name, when it applies, its revision and sources - never its
instructions), filled from the store when the agent is built and from the run's `skill.learned` /
`skill.forgotten`; `forgetSkill(name)` drops one of the agent's own (never a host's skill),
`reloadLearnedSkills()` reads the store again. `save_skill` is a write: in `ask-writes` the consent
card asks for it.

- `LearnedSkills(lessons: snapshot.learned, onForget: controller.forgetSkill)` - the notebook.
- An answer says what it wrote down (`learned: a, b`, `TranscriptOptions.showLearned`).
- `MemoryCard(kind, text, onUndo, undone, problem)` - one fact the host's app remembered, changed or
  forgot, with Undo (once at a time; "Undone" once the host says so). The package keeps no memory
  of its own: `AgentChat(toolCardBuilder: (context, call, message) => ...)` draws a card for the
  tool calls the host says are memory, above the answer's text (`TranscriptOptions.showToolCards`).

### Several windows or tabs on one store

Two instances of an app on one database - two windows of a desktop app, two tabs of the web page
- never run one conversation at once, and each hears what the other changed (the core's
`sessionLock`, `sessionRelay`, `watchSession` and storage notices; the Dart core's README has the
semantics). `openSyncScope(dbName: 'dudko-agent.db')` gives this platform's `SyncScope`; hand it
to the stores as `sync:` and the memory becomes shared:

```dart
final sync = await openSyncScope();
final memory = PortContextStore(storage, sync: sync);     // runs of one session take turns
final chats = PortChatStore(storage, sync: sync);          // saves / renames / deletes are told
final keys = ProviderCredentialStore(vault, sync: sync);   // "credentials changed", never which
final off = onStorageChange(sync, (c) { if (c.kind == 'chats') reloadList(); });
final watch = watchSession(sync, sessionId: 's1', onEvent: show);   // the other window's run
```

`PortSkillStore`, `PortRunStore` and `PortVfsStore` take `sync:` too (so do the deprecated sembast
stores). A notice names a
kind, an operation, a key and a namespace - never the data, and no key for credentials or OAuth.

What holds the lock, per platform:

- **Web**: Web Locks (`navigator.locks`, the lock's name the browser core's) and `BroadcastChannel`
  - a tab running the browser core on the same origin and database takes turns with this one.
- **Desktop** (Linux, macOS, Windows): an OS file lock (`RandomAccessFile.lock`) on a file per
  session under `<app support>/<dbName>.sync/locks` - the OS frees it when the process dies, a
  crashed window never keeps a conversation. The relay is a mailbox directory beside it
  (`channels/`): a message is a file written and renamed into place, read by the other windows
  every 40 ms in each writer's order, swept after 30 s, 8 MB at most. Chosen over a loopback socket
  because it has the database's own trust boundary (the app's support directory, as a
  `BroadcastChannel` is bounded by its origin): a port on 127.0.0.1 is open to every process and
  user on the machine and would need a secret of its own, and nobody has to be the server.
- **Android / iOS**: one instance of an app runs at a time, so the lock is always given at once
  (`singleInstanceSyncTab`) and there is nobody to tell - the same API.

Limits: on the storage ports two windows read and write one SQLite file, so another window's
writes are there to read at once - the notices say when to; the deprecated sembast stores keep the
database in memory once it is open, so there another window's writes are seen only when the
database is opened again. Isolates in ONE
process are not kept apart (the OS lock belongs to the process, the package's own table to an
isolate): run one process's agents in one isolate.

## Not in this package

The other chat parts of the React package: the page context's location (`geolocation`); the graph sheet's "Open in Studio" / "Download JSON" and the canvas's zoom buttons (the
web sheet has none either: pinch, ctrl + wheel and the keys zoom).
Where the composer's dictation differs from the web's: off the web there is no default recognizer
(a browser has its own), so there the button shows only with a host's `createRecognizer`.
`ModelLoadBar` has no default text (the web's falls back to an English "Loading model…": the
catalogs have no such label).
And in the core: an on-device ENGINE (the seam is there, an engine is the host's).

## License

MIT © Siarhei Dudko. Third-party parts have licences of their own: `desktop_drop`, `pasteboard`
and `desktop_webview_window` are Apache-2.0; `llamadart` and llama.cpp, which an app adds with
`dudko_agent_flutter_llamadart`, are MIT.
