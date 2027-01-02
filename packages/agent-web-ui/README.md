# @dudko.dev/agent-web-ui

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-ui.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-ui)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-ui.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-ui)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-ui.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-web-ui)](https://github.com/dudko-dev/agents/commits/main/packages/agent-web-ui)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-web-ui-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/ui/) · [styling the chat](https://agent.dudko.dev/docs/styling/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui)

**Try it:** [the live demo](https://agent.dudko.dev/demo/) (`<AgentChat>` with your own key) · [the app](https://agent.dudko.dev/app/) - a whole assistant built on this chat · [Pipeline Studio](https://agent.dudko.dev/studio/) - the pipeline editor

![The seven presets of styles.css on one conversation: graphite, paper, liquid, frost, terminal, contrast, orchid](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-ui/docs/media/presets.png)

The chat above in its seven [presets](https://agent.dudko.dev/docs/styling/#presets) - the look of this package's
`styles.css`, drawn by the React chat and `<dd-agent-chat>`; a front end of your own takes the same
tokens.

The UI logic of [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web), the
in-browser LLM agent, **with no framework**. It is the part of
[`@dudko.dev/agent-web-react`](https://www.npmjs.com/package/@dudko.dev/agent-web-react) that never
needed React: what the chat shows, worked out as plain functions and data. Build a front end for
any framework on it - a web component, Vue, Angular, Svelte, plain DOM - or use it on a server.

- **The headless reducer** - `agentStateReducer` folds the core's `AgentEvent`s into an
  `AgentUiState`: the plan, the steps and their tool calls, the streamed answer, the transcript,
  usage, consent requests, a server's questions, the model's questions, subagents, files written,
  MCP Apps. Pure: no clock, no randomness, no DOM.
- **Every UI string** - `AgentLabels` / `defaultLabels` / `mergeLabels` (and the pipeline editor's
  `PipelineLabels`): one object to translate or reword.
- **The pure helpers** behind the chat: the message box (slash commands, attachments and their
  refusals, the long-text rule), the files an answer names, the scroll that follows an answer, the
  consent queue, the question queues, image downscaling, file kinds, formatting.
- **Voice** - recording over `getUserMedia` + `MediaRecorder` (every track stopped when it ends),
  a recording as a speech recognizer, reading aloud with the device's voices or a provider's; and a
  hands-free conversation as a store (`./voice-session`, see [Voice session](#voice-session)),
  also [over a chat](#a-conversation-that-drives-a-chat).
- **Saved chats** - `ChatHistoryStore` (IndexedDB, memory fallback; any `ChatRecordStore` of your own takes its place) and the merge of two tabs'
  saves of one chat. `ChatSaver` is the one writer of chats, for the chat on screen and any other:
  a draft while an answer comes, the save once it is in and when the chat is left, a failed save kept
  and tried again, `forget` for a delete (no late write brings the chat back) and `freeze` before a
  restore or a wipe (nothing is written after it). `read(view)` says that what a view shows is what
  the store holds, for a host that reads a chat again and hands over new message objects. A new chat's id (`newChatId()`) is a UUID in lower case; ids of the form
  `chat-<time>-<random>` are valid too. The list is ordered by each record's own times
  (`byRecency`: updated, then created), never by its id. `createChatBinding` binds the chat shown
  to a HOST (its state, its address - opt-in; the chat never changes an address itself): `request`
  the chat the host names (opened when saved here, `notHere` said in words when not - nothing
  created; anything that is not a chat id ignored), `update` with every state of the history,
  `onChange(chatId, { cause })` when the saved chat shown changes (`pick` / `new` / `delete` - the
  person's moves, told before with `intend` - `saved`, `latest`, `not-here`, `other`). `isChatId`
  is the id rule (a lower-case UUID, or `chat-…`); `chatIdOfFragment` / `chatFragment` read and
  write `#chat=<id>`. The React package's `<AgentChat chatId onChatChange>` and the element's
  `chat` / `dd-agent-chat-change` are this.
- **The security cores**, as strings and plain objects: the sandboxed frame for untrusted HTML,
  the MCP Apps frame (its policy, its shell, the extension's JSON-RPC bridge) and the MCP Apps
  sandbox page a server serves on an origin of its own.
- **A pipeline run as a store** - `createPipelineRunController(definition, options)`
  (`./pipeline`): the core's `createPipeline` built from a definition, run, paused, resumed with a
  note, steered, its events folded by `pipelineStateReducer` into one snapshot (`getSnapshot`,
  `subscribe`, `update`, `dispose`). React's `usePipeline` and the Vue / Angular / Svelte bindings'
  pipeline runs are this controller; `<dd-pipeline-editor>` takes it as `controller` and drives it
  from its run bar (`pipelineRunBarStatus` is that bar's status badge, framework-free).
- **The stylesheets** - `styles.css` (the chat) and `pipeline.css` (the pipeline editor): plain
  CSS, `awr-` classes and `--awr-*` custom properties, light and dark, with soft motion built in
  (see [Motion](#motion)) and skins switched at run time (see [Skins](#skins)).

It ships no agent logic (the core does that) and draws nothing: a front end draws, this package
says what to draw. `@dudko.dev/agent-web-react` is built on it and re-exports what it shares, so a
React app imports from the React package.

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, and the storage and server
contract behind them. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| **[`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/)** (this package) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
<!-- /family -->

## Install

```bash
npm i @dudko.dev/agent-web-ui @dudko.dev/agent-web
```

`@dudko.dev/agent-web` is a peer dependency (one core per page; the type imports come from it, and
the core itself is imported only when something needs it - see [The core, loaded when needed](#the-core-loaded-when-needed)).
There is no other dependency. A React app does
not install this package itself: `@dudko.dev/agent-web-react` depends on it.

## Entries

| Import | What | Imports |
| --- | --- | --- |
| `@dudko.dev/agent-web-ui` | the reducer and its types, the labels, the pure helpers, voice, saved chats, the sandboxed frame, the view model of "Models on this device" (`deviceModelsView`, `deviceModelConsent`, `deviceModelFitOf`, `deviceModelsReducer`, `DEVICE_MODELS_WARN_BYTES`) | the core, dynamically (saved chats, other tabs) |
| `@dudko.dev/agent-web-ui/mcp-app` | MCP Apps on the page's side: the frame's policy and shell, the bridge, the link to a sandbox page, an app's requests | nothing |
| `@dudko.dev/agent-web-ui/mcp-app-sandbox` | the MCP Apps sandbox page for a SERVER (a Worker, Node, Deno, Bun): the page, its headers, a `Request` → `Response` handler | nothing |
| `@dudko.dev/agent-web-ui/pipeline` | the pipeline editor's logic: the reducer of a pipeline run, the run controller (`createPipelineRunController`, `createInitialPipelineRunSnapshot`, `PipelineRunSnapshot`, … - [the docs](https://agent.dudko.dev/docs/react/pipeline/#vue-angular-svelte-the-run-controller)), the editing helpers, the code generator, the editor's strings | the core (1.0.1 or later for the run controller: `createPipelineControl`, `checkNode`) |
| `@dudko.dev/agent-web-ui/pipeline-format` | the pipeline DEFINITION format an editor writes and an executor reads: its types, the validator (refuses secret values), references by name, the JSON Schema, the converters to and from the engine's definition (see [The pipeline definition format](#the-pipeline-definition-format)) | nothing |
| `@dudko.dev/agent-web-ui/canvas` | the generic canvas's maths (viewport, curves, edge routing, hit tests, layout order) and its strings | nothing |
| `@dudko.dev/agent-web-ui/controller` | the agent as a store any front end wraps: `createAgentController`, and `createRemoteAgentController` for an agent on a server (see [Controller](#controller)) | the core, dynamically, when an agent is built in the page |
| `@dudko.dev/agent-web-ui/markdown` | the answers' Markdown as a tree any front end draws: the parser, the parser of an answer still being written, `safeHref`, the link allowlist, the renderer's helpers (see [Markdown](#markdown)) | nothing |
| `@dudko.dev/agent-web-ui/locales` | the chat's labels in your language, loaded on demand: `loadAgentLabels(tag)`, the list of tags, `labelsFromCatalog` | nothing |
| `@dudko.dev/agent-web-ui/locales/<tag>` | one language's labels (`labels`) and its catalog (`catalog`) | nothing |
| `@dudko.dev/agent-web-ui/locales/voice` | what a voice conversation says and listens for in your language, loaded on demand: `loadVoiceWords(tag)`, `voiceWordsFromCatalog` | nothing |
| `@dudko.dev/agent-web-ui/locales/voice/<tag>` | one language's words (`words`) and their catalog (`catalog`) | nothing |
| `@dudko.dev/agent-web-ui/voice-session` | a hands-free conversation as a store: `createVoiceChat` (over a chat), `createVoiceSession`, `createChainedTransport`, `createElevenLabsSpeech`, `createGeminiLiveTransport`, `createOpenAIRealtimeTransport`, `createGeminiDuplexTransport`, `createBrowserVoiceDetector`, and their parts - the end of a turn, sentences of a streamed answer, the speech queue, approvals by voice (see [Voice session](#voice-session)) | nothing |
| `@dudko.dev/agent-web-ui/zip` | a workspace as one ZIP (`zipFiles`, `archiveName`, `ZIP_LIMITS`, `ZipError`), with no dependency: what the Files panel's "Download all" saves | nothing |
| `@dudko.dev/agent-web-ui/styles.css` | the chat's stylesheet | - |
| `@dudko.dev/agent-web-ui/pipeline.css` | the pipeline editor's stylesheet (stands on its own) | - |

The main entry also carries the DOM-root helpers a front end needs when its chat may live in a
shadow root (a web component): `rootOf`, `activeElementOf`, `deepActiveElement`, `nothingFocused`,
`isEventInside`, `eventTargetOf`, `deepElementFromPoint`, `composedContains`, `shadowRootsAround`,
`listenScrollAround`, `portalHostOf`. From the document, everything inside a shadow root is its
host (the focus, a click's target, the element under a point); these ask the component's own root,
and in the light DOM answer exactly what the `document` call does.

Every entry is ESM and CommonJS with types. The main entry never mentions the core's
`./mcp` subpath, the MCP SDK, the pipeline code, the Markdown parser, the controller (the core's
`createAgent`) or the MCP Apps frame - not in itself and not in a
chunk it loads - so a host that uses none of them carries none of them.

### The core, loaded when needed

No entry but `./pipeline` imports the core statically. A bundler that keeps one export of the core
keeps all of its top-level code - the AI SDK, zod, the providers -, so the few values the chat
needs of it (which media types are pictures, which text, the mark of a replayed write, the check of
an MCP App's origins; `fileKindOf` and `mediaFamilyOf` answer with them) are copies here. The rest goes through
`loadAgentCore()` - a dynamic `import('@dudko.dev/agent-web')`, the same module every time: the
controller when it builds an agent (`createAgent`, the run's control, another tab's run), the
chat history when it announces a write, `followOtherTabs` / `listenToOtherTabs` when there is a
database to follow (pass `loadAgentCore` instead of the core's module: the follow starts once it
resolves). `agentCoreIfLoaded()` answers without importing; `AgentCoreModule` is the module's type.

So a chat whose agent is on a server (`createRemoteAgentController`, the element's `backend`)
never loads the core: the support chat of agent.dudko.dev is 0.62 MB (182 KB gzip) on its first
open - React and the chat - where the same chat with the core is 1.35 MB (399 KB gzip). A page that builds an agent imports
the core itself anyway (its model, its stores); your bundler puts the core in a chunk of its own.

## The reducer is the seam

Everything a chat shows is a function of the events the agent emitted. Keep a state, fold every
event into it, draw the state:

```ts
import { createAgent } from '@dudko.dev/agent-web'
import { agentStateReducer, createInitialAgentState, defaultLabels } from '@dudko.dev/agent-web-ui'

let state = createInitialAgentState()
const render = () => {
  // your framework here: state.status, state.steps, state.messages, state.approvals, …
  document.querySelector('#status')!.textContent = defaultLabels.status[state.status]
}

const agent = await createAgent(config)
await agent.run(goal, {
  onEvent: (event) => {
    state = agentStateReducer(state, { type: 'event', event, at: Date.now() })
    render()
  },
})
```

The reducer never mutates the state it is given: each action gives a new state object, which
suits any framework's change detection. The actions besides
`event` are what the host did (`AgentAction`): a status, a reset, a saved chat loaded, the
notebook, messages that never reached the model, a text sent to a run in another tab. The run's
own start, steps and end are events (`run.start`, …). `at` is the only clock: the reducer reads
none of its own. The state is made of plain, exported view types (`StepView`,
`ToolCallView`, `ApprovalView`, `ElicitationView`, `QuestionView`, `SubagentView`, `ChatMessage`,
`AppView`, …): see the React package's [docs/chat.md](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-react/docs/chat.md) for what each
field means - the React components draw exactly these.

What the reducer guarantees, for a UI of your own too: a person's own words given to the model's
`ask_user` never stay in the steps or a saved chat (`withoutOwnWords`), a server's form and an MCP
skill's text are never mirrored onto a saved message, and a consent request of an MCP App outlives
the run that showed it.

## Controller

`@dudko.dev/agent-web-ui/controller` is everything `useAgent` of the React package does that is not
React, as a store: it builds the agent, folds its events into the state above, runs, stops and
steers it, keeps the consent and question queues, follows a run of the conversation in another
tab, and keeps the usage. React's `useAgent` is this controller and `useSyncExternalStore`; a web
component, Vue, Angular or Svelte wraps the same controller and re-implements none of it.

The contract:

- `createAgentController(config, options?)` builds the agent at once (unless `autoStart: false`, or
  the config has no `model` yet) and starts following other tabs. Make one when the view appears.
- `getSnapshot()` is everything the view draws: the `AgentUiState`, `status`, `isReady`,
  `isRunning`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`, `thinking`,
  `thinkingLevels`, `chats`, `backgroundRuns`. It is frozen,
  the same object while nothing changes and a new one after every change.
- `subscribe(listener)` calls `listener` after every change - never at once - and returns the
  unsubscribe (React's `useSyncExternalStore` contract).
- The methods: `run`, `stop`, `stopAll`, `stopChat`, `runRefusal`, `followHiddenChats`, `send`,
  `stopSubagent`, `sendRemote`, `stopRemote`,
  `sendUndelivered`, `discardUndelivered`, `reset`, `reload`, `loadChat`, `setChatLanguage`, `approve`, `deny`,
  `answerQuestion`, `setApprovalMode`, `setThinking`, `setThinkingLevels`, `approveAppToolCall`, `sampleForApp`, `compact`,
  `forgetSkill`, `forgetSession` (clear the memory of one conversation - a deleted chat; once more
  after a run of it under way, unless `{ stillGone }`, asked right before that, says the chat is
  back or cannot say), and the `agent` getter (the built agent, once ready). Those `useAgent`
  returns too mean the same there: see the React package's README.
- `loadChat` (without `backgroundRuns`, below) and `reset` stop a run under way, and nothing of it
  reaches the new view (the
  `onEvent` option still hears it). What was said to a run that `loadChat` stopped and it never
  took is offered in `undelivered` when its chat is loaded again, until sent or discarded; `reset`
  drops it with the conversation.
- `update(config, { options?, rebuild? })` takes a new config: by default it builds a new agent
  (a `deps` change of `useAgent`), the transcript kept; `rebuild: false` only takes the latest
  config and options and applies what is live (a new `toolApproval.mode`, another store to follow
  other tabs through).
- `dispose()` tears it all down: the run aborted, its consent requests denied and its questions
  declined ("the view was closed"), an MCP App's waiting request denied, a build in progress
  dropped, the other-tab channels closed, pending timers cleared, every listener let go. The
  snapshot stays as it was and every method is then a no-op. Call it when the view goes away.

Options (`AgentControllerOptions`): `onEvent`, `onRunEvent`, `onRunEnd`, `autoStart`,
`maxEvents`, `appToolGrants`, `approvals`, `questions`, `followUp`, `watch`, `thinking`,
`thinkingLevels`, `backgroundRuns`, `appLanguage` (see [a chat's language](#a-chats-language)). `onRunEvent(event, run)` is `onEvent`
with the run the event is of (`AgentRunInfo`: `runId`, and the `sessionId` the run writes, shown or
not); `onRunEnd(run, outcome)` is called once a run this controller started is over, however it
ended (`outcome`: `stopped`, and `error` when it failed), before a follow-up of it begins: keep
what belongs to one run by `runId` and drop it there.
`createInitialAgentSnapshot(config, options?)` is the snapshot before any controller exists (a
first render that must not make one, a server render).

### A chat's language

A chat can speak a language of its own, apart from the app's. The snapshot's `chatLanguage` is it
(BCP-47), or `'app'` while it has none, and `chatLanguageOf(state)` reads it from a folded state.

- `appLanguage: () => locale` (a controller option) is the app's interface language. A chat that
  has no language of its own takes it as its first turn begins, and keeps it when the app's
  changes. Without the option a chat has a language only once one is set.
- `setChatLanguage(language, sessionId?)` sets one chat's language, from now on (`'app'`: back to
  the app's). The answer being written takes it; what was written keeps its own.
  `getChatLanguage(sessionId?)` reads one chat's, of a run not in view too.
- Each message keeps the language it was produced in (`ChatMessage.lang`), so it is saved, restored
  and synced with the chat. A message without one is read aloud as the rest of the screen is.
- The voice modes of that chat - `createVoiceChat`, `createVoiceTurns` - recognise and speak in it,
  over their transport's `lang`, from the next utterance on: the chained transport asks at each use,
  a Gemini Live conversation is resumed on a new connection in a quiet moment, OpenAI Realtime is
  told by `session.update`. A `lang` given as a function is the host's own rule and is asked as it
  is: `() => string | undefined`. Reading a message again takes that message's language, as far as
  its letters allow (a Cyrillic text is not given to an English voice).

### Several chats at once

With `backgroundRuns: true` (or `{ maxRuns }`; off by default) a chat goes on answering after the
person opens another one.

- `loadChat` of another chat stops nothing. `loadChat` of a chat that is being answered shows it as
  it is now; the messages given are not loaded over it.
- The snapshot is the chat shown. `chats` names the others: `'working'`, `'waiting'` (for a consent
  or an answer of the person's), `'unseen'` or `'failed'` (over, not looked at since). Listeners
  hear nothing else of a hidden chat.
- `stop` and `send` act on the shown chat, and `setThinking` on what is sent next;
  `stopChat(id)` stops one chat, shown or not, and `stopAll()` every one. `reset` clears the shown chat and stops its run; the
  other chats go on.
- At most `maxRuns` chats are answered at once (default 3, one that waits for the person counts),
  and only one of them by a model on this device. A run over a limit is refused, not queued:
  `run`'s `onRefused` says why, and `runRefusal()` says it before the text is taken from the person.
- Work a message must wait for (fitting the history to a smaller window) goes in `run`'s `before`,
  not before the call: the message is in its chat at once and cannot reach a chat opened meanwhile.
  A compaction and an app's sampling on the device are refused meanwhile (`runRefusal('compact')`,
  `runRefusal('sampling')`).
- A stricter `setApprovalMode` holds for every chat at once; a looser one for the shown chat and
  new runs.
- Hidden chats are saved by the same `ChatSaver` as the shown one:
  `chat.followHiddenChats(saver)`, the saver's `screen()` returning `chat.getSnapshot()`.
- Deleting a chat: `saver.forget(id)`, then `chat.forgetSession(id)`, which stops its run.
- An agent on a server has no hidden chats: leaving one closes its stream, and the server goes on.

### Thinking

A person may pick how hard the model thinks, per run. Both controllers (this one and the remote
one below) take it the same way:

- `thinking` (option): the level the first run uses - `'auto'` (the default: nothing is sent,
  the agent's own config decides - a host that does nothing changes no request), `'off'` (the
  core's `'none'`: explicitly no thinking), `'low'`, `'medium'`, `'high'`, `'xhigh'`, `'max'`.
- `thinkingLevels` (option): the levels offered (default all seven, `THINKING_CHOICES`), shown in
  that order whatever the order given; unknown names are dropped (none left = all). A `thinking`
  not offered starts as `'auto'` when that is offered, else as the first level offered.
- `setThinking(level)` sets the level of the NEXT run (a run under way keeps its own) and answers
  `true`; a level not offered is refused (`false`, nothing changed). The snapshot says
  `thinking` and `thinkingLevels`.
- `setThinkingLevels(levels)` offers other levels on a LIVE chat - the person switched the model
  or the provider: the snapshot's `thinkingLevels` become these (the option's rule: menu order,
  unknown names dropped, none = all) and, when the current level is no longer among them, it
  becomes `'auto'` (or the first level offered, without `'auto'`). Only the snapshot changes:
  nothing is sent until the next message, no agent is rebuilt, no session is opened again - a view
  built on it keeps the person's unsent draft. A new `thinkingLevels` in `update`'s `options` does
  the same (only when the levels differ from the options' before, so a `setThinkingLevels` stays
  until the host's option changes).
- A local controller passes it as `agent.run(goal, { thinking })` (the core's per-run thinking:
  a stage with its own `stageThinking` entry keeps it, helpers inherit it); the remote one sends
  it as the message's `thinking` (`POST /sessions`, `/messages`, a steer), which the gateway
  validates and passes to the server's `agent.run`.

**Offer a model only its own levels.** A level the model does not have is not an error in the AI
SDK: it maps it to the nearest level the model supports and warns (`compatibility`), or sends
nothing when none fits. That map is the SDK's knowledge of the model: a model it does not know (a
new id, an OpenAI-compatible server) gets the level as it is, and the server may refuse it with an
error. When the host knows the model, pass its levels as `thinkingLevels`.

The pure helpers, for a front end of its own: `THINKING_CHOICES`, `isThinkingChoice(v)`,
`thinkingLevelsOf(levels?)` (the offered list, cleaned), `sameThinkingLevels(a, b)` (two lists
that offer the same levels), `initialThinkingOf(thinking, levels)`,
`thinkingRunLevelOf(choice)` (`'auto'` → `undefined`, `'off'` → `'none'`, the rest as they are)
and `createThinkingChoice({ thinking, thinkingLevels })` (`set`, `offer`, `runLevel`); types
`ThinkingChoice`, `ThinkingRunLevel`. The chat's labels: `thinking` (the chip's name without a
model chip) and `thinkingLevels` (`off` - shown for `'auto'` -, `none` - shown for `'off'` -,
`low`, `medium`, `high`, `xhigh`, `max`), in all 33 languages.

A custom UI in plain JS:

```js
import { createAgentController } from '@dudko.dev/agent-web-ui/controller'

const chat = createAgentController({ model, credentials, toolApproval: { mode: 'ask-writes' } })
const render = () => {
  const s = chat.getSnapshot()
  status.textContent = s.status
  log.textContent = s.messages.map((m) => `${m.role}: ${m.content}`).join('\n')
  allow.hidden = s.pendingApprovals.length === 0
}
const off = chat.subscribe(render)
render()
send.onclick = () => (chat.getSnapshot().isRunning ? chat.send(input.value) : chat.run(input.value))
stop.onclick = () => chat.stop()
allow.onclick = () => chat.approve(chat.getSnapshot().pendingApprovals[0].id)
// when the view goes away: off(); chat.dispose()
```

### An agent on a server

`createRemoteAgentController(options)` is the same store for an agent that runs on a SERVER - the
swarm's gateway (`examples/swarm*` in the repository: Temporal + Postgres, Cloudflare, Google
Cloud, AWS - one HTTP API). The same snapshot and the same methods, so any view of the controller
draws it unchanged; nothing of the agent is in the page (no model, no key, no tool). While a
session given (`sessionId`, `loadChat`) is replayed from its stream, the snapshot says
`restoring: true` (until the stream has been quiet `REPLAY_QUIET_MS`, 150 ms, at most
`REPLAY_MAX_MS`, 5 s; with a turn under way that keeps the stream busy, `REPLAY_HOLD_MS`, 1.2 s
after its first piece): draw a placeholder then, not the empty state. The snapshot is HELD for that
time - no message of the replay is in it and no listener is called until it is in, then once, with
the whole conversation: a long one is never drawn piece by piece. A message sent meanwhile ends
the hold.

```js
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'

const chat = createRemoteAgentController({
  baseUrl: 'https://support.example.com/agent',
  headers: async () => ({ authorization: `Bearer ${await visitorToken()}` }), // or credentials: 'include'
  sessionId: sessionStorage.getItem('chat') ?? undefined,
  onSessionId: (id) => (id ? sessionStorage.setItem('chat', id) : sessionStorage.removeItem('chat')),
})
```

The options (`RemoteAgentOptions`):

| Option | What |
| --- | --- |
| `baseUrl` | The gateway's base URL (required) |
| `sessionId` | A session to continue (below) |
| `headers` | Headers for every request: an object, or a function called before each one, async allowed (`RemoteAgentHeaders`) - a visitor token, a captcha token while there is no session yet |
| `credentials` | `fetch`'s `credentials` (default `'same-origin'`; `'include'` sends a cookie cross-site - the gateway's anonymous visitor cookie) |
| `fetch` | The `fetch` to use (default the global one) |
| `onSessionId` | Told every change of the session (started, forgotten, `reset()`) |
| `onEvent` | Every event folded, the swarm's `turn.started` / `turn.ended` markers as they came (a `tool.approval-resolved` that only says the turn parked is not told) |
| `maxEvents` | The raw event log kept in the snapshot (default 200; 0 = unbounded) |
| `reconnect` | `{ minMs, maxMs }`: the stream's reconnect backoff (default 1 s, doubled up to 30 s) |
| `thinking` / `thinkingLevels` | The thinking level of the next turn and the levels offered (see [Thinking](#thinking)); `'auto'` sends nothing |

- `run(text)` - the first message `POST /sessions`, the next ones `POST /sessions/:id/messages`
  (each with an id: a retried POST is harmless); shown at once, its turn takes its place. Resolves
  with the turn's result, `undefined` when it failed (the error said, the words back in
  `undelivered`). Text only: images or files are refused in words.
- The turn streams in from `GET /sessions/:id/events` (SSE read through `fetch`, so `headers` can
  carry a token), folded by the same reducer - the server's agent emits the core's events, the
  swarm's `turn.started` / `turn.ended` frame each turn. A dropped stream is opened again with
  `Last-Event-ID` after `reconnect.minMs` (default 1 s, or the gateway's `retry:`), doubled up to
  `reconnect.maxMs` (30 s); a frame resets it. A later attempt's copy of a step, the answer or the
  plan replaces the earlier one (`remoteEventScope`): delivery is at-least-once.
- `sessionId` - a session to continue: its stream is replayed, the transcript comes back. 404:
  forgotten; 409 `session_ended`: the next message starts a new one. `onSessionId` is told every
  change. A session forgotten under a turn ends that turn (stopped, the error says why), and the
  words no turn took come back in `undelivered`. A stream refused with 400 / 401 / 403 is said
  once and not asked for again until the headers are others, a request is accepted, the session
  changes, or `reload()`.
- `pendingApprovals` - a call the server's policy asks about parks the turn; `approve(id)` /
  `deny(id, reason)` post `{ approved }` to `POST /sessions/:id/answers/:requestId` (no
  `remember`: every call is decided on its own on a server). `stop()` is
  `POST /sessions/:id/stop`. A request asked again after the turn resumes (the same id) is one
  card, not two.
- `send(text)` while a turn runs STEERS it, as the local controller's does: the message is posted
  with `steer: true` and shows in `queued`; the gateway gives it to the running turn at its next
  boundary and the stream's `message.queued` / `message.delivered` name it (`messageId`) - it moves
  into the turn as a note, never a turn of its own. A turn that ends before it took it, or a
  gateway that only queues, makes it the next turn; a gateway that refuses steering
  (`steer_not_allowed`) gets it again as an ordinary message.
- `pendingQuestions` - the model's questions (`ask_user`): the turn parks on each; `answerQuestion(id,
  answer)` posts `{ output: answer }` (`{ choice: [label] }`, `{ other }`, `{ declined: true }`) to
  `POST /sessions/:id/answers/:requestId` and answers `true` (`false` for a question that is not
  waiting); the card goes at once, the resumed turn says how it was answered.
- The protocol's version: every answer of the gateway names it (`agent-protocol-version`); a major
  version other than `REMOTE_PROTOCOL_VERSION` (`'1'`) is refused - said as an error
  (`remoteProtocolProblem`), nothing more sent, the stream not opened again. A gateway that names
  none is taken as version 1.
- Not available, answered as before an agent exists: `agent` (`undefined`),
  `stopSubagent`, `sendRemote`, `forgetSkill` (`false`), `compact` (`undefined`),
  `approveAppToolCall` / `sampleForApp` (throw), `setApprovalMode`, `stopRemote`, `update` (do
  nothing), `forgetSession` (resolves: the gateway holds the memory). `reset()` forgets the session; `loadChat({ sessionId })` opens another; `reload()` opens
  the stream again now. `dispose()` closes the stream and clears the reconnect timer.
- `onEvent(event, { live, id })` - every event as the reducer took it. `live` is true only for a
  turn that a message sent through THIS controller started, as it happens: never for the replay of
  a session's log (a reload, `loadChat`, a `sessionId` given) nor for a turn another tab or client
  started on the same session - so a host can act on what its own message caused (open a page the
  agent named, say) without acting again on every reload. `id` is the event's cursor on the
  stream (`<turn>:<attempt>:<seq>`); the controller's own events (a request that failed) are live,
  without an id.
- `createInitialRemoteSnapshot({ sessionId })` is its snapshot before one exists. `createSseParser`
  (SSE text, fed chunk by chunk, to `RemoteFrame`s - `id`, `data` - and `retry:`), `parseRemoteCursor`
  (`<turn>:<attempt>:<seq>`), `remoteEventScope` and `remoteEventOf` (a Node core event to the
  shape the reducer folds) are its pure parts.
- **Nothing of the core is loaded** for it: the `./controller` entry takes the core only through
  `loadAgentCore()`, which this controller never calls - see
  [The core, loaded when needed](#the-core-loaded-when-needed).

The React package's `useRemoteAgent` / `<RemoteAgentProvider>` and the element's `backend`
attribute are this controller.

## Conversation or turn by turn

There are two ways to talk to an agent. A person switches each on by its own button.

| | Conversation | Turn by turn |
| --- | --- | --- |
| Who speaks | both: the person may speak while the agent speaks or works | one at a time: the microphone is closed while the agent works and while its answer is read ([`bargeIn`](#voice-turn-by-turn) opens it over a reading) |
| What it does | acts on what is said to the assistant; other talk is no message | sends every phrase as the person's message in the chat |
| Long work | runs in the background, and its end is told | the person waits, then hears the answer |
| Needs | a chat model, and a realtime model or speech to text with a voice | a chat model, speech to text and a voice that reads |

**A conversation** is for talking something through, for having several things done while the talk
goes on, and for busy hands. **Turn by turn** is for writing messages by voice in the chat you have,
with its steps and cards on the screen, and for hearing long answers.

Neither one keeps sound: the chat holds what was said as text.

**What is sent where.** The host chooses who hears and who speaks, so sound and text go there.

- A conversation on the chain: the recording of each utterance to `transcribe`, the words to the
  chat's decision model (were they said to the assistant?) and to the chat's model, each sentence of
  the answer to `synthesize` (or a browser voice, `speak`).
- A conversation with a realtime model: the microphone's sound streams to that model's provider
  while the conversation is on, and it answers with sound. The work it asks for runs on the chat's
  model.
- Turn by turn: the recording of each phrase to `transcribe`, the words to the chat's model as a
  message marked as said by voice, the answer to `synthesize` or `speak`. What is said over or
  after a reading, and a reply to a request for approval, is put to the chat's decision model when
  it has one, as text.

**Approvals.**

| | Conversation (`createVoiceChat`) | Turn by turn (`createVoiceTurns`) |
| --- | --- | --- |
| `autopilot` | on by default | off by default |
| With autopilot on | actions run without a question, also ones that cannot be undone | the same |
| With autopilot off | each request is asked aloud; `approvals.read` lets a spoken reply answer | a spoken yes allows once, a spoken no declines |
| A press only | `approvals.strict: 'button-only'`, or no `approvals.read`; always for a skill | `approvals: 'card'`; always for a skill, an app or a change of the app |

One option of both lets a host narrow this; it widens nothing, and by default it is off.
`needsPress(request)`: `true` and only a press of the request's card allows it, with autopilot on
or off. A conversation still asks it aloud, says that it is answered on the screen and takes a
spoken no; turn by turn leaves it to its card. A function that throws keeps the press. Use it
where a sound that is not the person's - a page, a video - must never answer.

A card shows every argument of a call with its line breaks kept; aloud it is said in one line.

With autopilot on some things are still asked: a change of the app's settings, an app's own call, a
server's skill, an explicit rule and a read the chat asks about. A chat set stricter than asking
about writes (`approvalMode`) keeps asking. A conversation with `announce: true` says an action
that cannot be undone first, and runs it after a short wait unless somebody speaks.

**Library.** `@dudko.dev/agent-web-ui/voice-session` has both:
[`createVoiceChat`](#a-conversation-that-drives-a-chat) (over
[`createVoiceSession`](#voice-session), which also serves a conversation that is not a chat) and
[`createVoiceTurns`](#voice-turn-by-turn). `@dudko.dev/agent-web-react/voice` draws them in React:
`useVoiceChat` and `useVoiceTurns`.

## Voice session

Two ways to talk, apart from each other, each switched on and off by the person: a
**conversation** (this section: both may speak at once, the model is a partner in a talk) and
[voice turn by turn](#voice-turn-by-turn) (the ordinary chat by voice, one turn at a time);
[which one to use](#conversation-or-turn-by-turn).

`@dudko.dev/agent-web-ui/voice-session` is the logic of a hands-free conversation: the person
speaks, the agent answers aloud, the person may speak over it (except over
[its first sentence](#the-first-sentence)), and it listens again. It draws nothing and imports
nothing. How it hears and speaks is a transport: `createChainedTransport`, with
your own speech-to-text, answer, text-to-speech and voice activity detector,
[`createGeminiLiveTransport`](#the-gemini-live-transport), with a realtime model of Google's, or
[`createOpenAIRealtimeTransport`](#the-openai-realtime-transport), with one of OpenAI's.
[`createGeminiDuplexTransport`](#the-gemini-duplex-transport) is for a model of Google's that listens
while it speaks; it is paid for by the minute, silence too.

```ts
import {
  createChainedTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const voice = createVoiceSession({
  transport: createChainedTransport({
    inputs: { detector }, // your VoiceActivityDetector
    transcribe: async (audio, { lang, signal }) => myStt(audio.blob, lang, signal),
    respond: (text, { signal }) => myAnswer(text, signal), // AsyncIterable<string>
    synthesize: async (text, { signal }) => myTts(text, signal), // a Blob of audio
    lang: 'en',
  }),
  onEvent: (event) => {
    if (event.type === 'user') addToChat('user', event.text)
    if (event.type === 'agent') addToChat('assistant', event.spoken)
    if (event.type === 'closing') event.say('It has been quiet, so I will stop listening.')
  },
})

button.onclick = () => voice.start() // from the tap: the browser asks for the microphone
const off = voice.subscribe(() => render(voice.getSnapshot()))
```

**It never listens by itself.** Only `start()` opens the microphone, and the snapshot's
`microphone` (`off`, `opening`, `on`) says so at every moment: show an indicator for anything but
`off`. `stop()` lets go of every recording at once, also of one that is still opening or whose words
are being recognized, and calls your detector's `stop`, where your own stream must end.

The snapshot: `status` (`idle`, `listening`, `thinking`, `speaking`), `working` (tasks run in the
background while the conversation goes on), `microphone`, `reconnecting` (the transport connects
again: nothing is heard, and no silence counts), `hearing` (somebody is speaking now),
`approval` (the request being asked), `closing` (why it is about to close), `error` (why the last
session failed). The methods: `start`, `stop`, `interrupt` (stop the answer, go on listening),
`say(text)` (your own words, in the next pause), `setWorking(on)`, `requestApproval`,
`answerApproval`, `cancelApproval`, `sendFunctionResult`, `dispose`.

| `createVoiceSession` option | Default | What |
| --- | --- | --- |
| `transport` | - | how it hears and speaks (below) |
| `silenceTimeoutMs` | 180000 | close after this much silence; 0 or `Infinity`: never. Silence counts only while nobody speaks, the agent neither thinks nor speaks, no approval is asked and nothing works (`setWorking(true)`), and from zero after each of these |
| `maxDurationMs` | 1800000 | close after this much time, whatever happens; 0 or `Infinity`: never |
| `goodbyeMs` | 10000 | the longest goodbye |
| `approvals` | - | approvals by voice (below) |
| `onEvent` | - | `started`, `user`, `agent`, `barge-in`, `approval`, `function-call`, `function-call-cancelled`, `closing`, `ended`, `error` |
| `now`, `setTimer` | `performance.now`, `setTimeout` | the clock, for tests |

Before the session closes by itself it sends `closing` with the reason (`silence`,
`max-duration`). Call the event's `say` inside the handler to have the reason said first. `ended`
comes last and once, with its reason (`stopped` and `error` too).

**An answer that was cut.** An `agent` event has `text` (what was written), `spoken` (what was said
of it) and `interrupted`. Show `spoken`: the person did not hear the rest. The sentence that was cut
is given up to the word its audio had reached, estimated from the player's position; a browser voice
(`speak`) does not tell its position, so there the cut sentence is left out. Code blocks are not
read aloud, and count once the voice has passed them.

### The first sentence

One cannot talk over the very first sentence of a conversation. The browser's echo canceller needs
a moment to learn the loudspeaker, so the assistant's own words come back through the microphone and
would stop it. For the first `openingGuardMs` of sound it makes (2500; every transport takes it, 0
turns it off) the chained transport takes what the person's own microphone hears for silence, and the
others send silence to their provider. Stopping by a button works at once, and what is said as soon
as the sound is over is heard.

A streamed voice starts 0.2 s after its first piece comes, and up to 0.4 s later while the pieces
keep coming too late for the sound to go on.

### Spoken over

When the person speaks over the assistant, its voice dies away over `fadeOutMs` (150,
`VOICE_FADE_OUT_MS`; 0: cut at once) instead of stopping mid-syllable; every transport takes it.
The microphone hears the person from their first word meanwhile, and the sound dying away still
counts as the assistant's own. A browser's own voice (`speechSynthesis`) and an `<audio>` element
whose volume cannot be set (iOS) stop at once. A stop of yours (`interrupt`, `stop`) is a cut.

What was not heard is not lost, and not said by itself: the chat shows what was said, and the model
is told how far the person heard and that the rest was not said, so that "go on" goes on from
there.

- The chain: the chat's next run is told where the person stopped hearing; with background tasks
  the model that talks is told too, with the rest.
- Gemini Live: the model gets a note in the conversation with what was heard and what was not.
- OpenAI Realtime: the answer on the server is cut to what was heard (`conversation.item.truncate`),
  and the model gets the rest as a note.
- Gemini duplex: a running interaction cannot be told; one begun anew gets the note with the
  history.

### What a screen draws

`VoiceViewState` is the session's snapshot and what its host knows besides (the elapsed seconds,
the words heard and said, the level, autopilot, `assistantName`, `overheard`);
`voiceViewStateOf(snapshot, host)` puts them together. `voicePhaseOf`, `voiceStatusText`,
`voiceHintText`, `voiceCaption`, `voiceAssistantName`, `voiceProblemOf` and `formatVoiceClock` say
what follows from it. The components are
`@dudko.dev/agent-web-react/voice`; their words are the `voice` group of `AgentLabels`.
With the Gemini duplex transport an answer stays open for `turnEndMs` after it was heard, and the
screen says "Thinking" for that while.

For the list of background tasks: `voiceTasksViewOf(tasks)` puts them in order and folds the ended
ones (`{ shown, folded }`; one that failed is never folded), `voiceTaskPhaseOf(task, stopping?)` and
`voiceTaskStateText(phase, labels)` say the state (a finished task with `trouble` is not "Done"),
`voiceTaskProgressText`, `voiceTaskTitle` (plain text on one line), `voiceTasksSummary(tasks, labels)`
("2 working, 1 needs you"), `voiceTasksNews` (what to tell a screen reader), and
`voiceTaskOfApproval(tasks, approval)` finds the task a request is of.

### The chained transport

`createChainedTransport` makes a conversation of separate calls: the recording of an utterance,
`transcribe`, `respond`, and `synthesize` for each sentence. The first sentence is said while the
rest is still being written.

| Option | Default | What |
| --- | --- | --- |
| `inputs` | - | one `{ detector, record?, source?, partials? }` or several. `source` is `'owner'` or `'other'`: another participant of a call. Only an `'owner'` input stops the agent or approves. With several inputs each must have one (it throws otherwise); a single one is `'owner'` |
| `transcribe` | - | the same function `createRecordingRecognizer` takes |
| `respond(text, { source, signal })` | - | the answer, as an `AsyncIterable<string>` of Markdown. Yield nothing to stay silent. `signal` is aborted when the answer is stopped |
| `synthesize` or `speak` | - | text-to-speech (the function `createAudioSpeaker` takes), or a voice that plays by itself: `createBrowserSpeaker()` |
| `lang` | - | a hint for recognition, and the voice's language for text in its script; a function is asked at each use ([a chat's language](#a-chats-language)) |
| `bargeInMs` | 300 | speech this long over the agent stops it. Shorter speech over it ("uh-huh") is ignored, also across the end of a sentence |
| `bargeInVoicedMs` | 100 | of that, this much must have the tone of a voice (`VoiceFrame.voiced`, from the built-in detector), so that a breath does not stop it; loud sound without it stops the agent only when the recognizer finds words in it. 0, or a detector that does not tell: loudness alone |
| `fadeOutMs` | 150 | a sentence spoken over [dies away](#spoken-over) over this long |
| `stopOn` | `'sound'` | `'words'`: sound alone stops nothing; every utterance over the agent is written down, and you call `interrupt({ fade: true })` when its words say so. For texts read with `say` |
| `endpointer` | below | when an utterance ends |
| `createAudio`, `objectUrl`, `now` | the page's | the audio element and the clock, for tests |

`record` starts a recording (default: the device's microphone, one stream for the session). It is
called often - a new recording for every utterance, and every two seconds of quiet, whose audio is
thrown away; two run side by side for a moment - so give it clones of one stream: `record: () => startRecording({ getUserMedia: async () => stream.clone() })`, and stop
the stream itself in your detector's `stop`. A detector that opens a stream of its own beside the
default `record` means two `getUserMedia` calls; with one shared stream there is one. Ask for `echoCancellation` on it: without that the
agent hears itself and stops.

`partials(onWords)` is for a recognizer of yours that gives words while they are spoken. It is
called once as the session starts; what you pass to `onWords` while somebody speaks reaches
`onPartial` (the voice chat's `heard`) and nothing else - `transcribe` gives the words that count.
Where nothing is being taken (`bargeIn: 'auto'` over a reading) what it begins to make is dropped,
also what comes of it later. End the recognizer in the detector's `stop`.

What to know about it:

- it is about 900 clones and `MediaRecorder` starts per input in a session of 30 minutes;
- a recording cannot be cut by time, so the one for what follows the agent's voice starts only when
  its echo has passed (`echoGuardMs`). Somebody who answers 250-400 ms after the agent can lose the
  beginning, as much as the recorder needs to start;
- it needs a browser that allows two captures of one microphone and two recorders side by side.

The detector hands over every frame (`{ speech, ms }`) as soon as it is judged. One that works in
batches or runs behind adds `lagMs`, how long ago the frame ended: without it a "yes" said over a
question for approval looks as if it was said after it. Approvals by voice allow for a detector that
notices speech up to 300 ms after it began; a later one must say so with `lagMs`.

The end of an utterance (`endpointer`) is a pause, shorter the longer the person has been talking:

| Option | Default | What |
| --- | --- | --- |
| `minSpeechMs` | 150 | less speech than this is a noise |
| `silenceMs` | 700 | the pause that ends a short utterance |
| `minSilenceMs` | 350 | the pause that ends a long one |
| `shortenOverMs` | 5000 | the length at which the pause is down to `minSilenceMs` |
| `maxUtteranceMs` | 60000 | an utterance is cut here |

The parts work on their own too: `createEndpointer`, `createSentenceSegmenter`,
`createSpeechQueue`. For another way to hear and speak (another realtime model) implement
`VoiceTransport`; its comment in the types says what that takes.

### ElevenLabs in the chained transport

`createElevenLabsSpeech` gives the chained transport ElevenLabs' speech to text and text to speech.
The answer stays yours: any model, any agent.

```ts
import {
  createBrowserVoiceDetector,
  createChainedTransport,
  createElevenLabsSpeech,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const speech = createElevenLabsSpeech({
  credentials: async (use) => ({ token: await myServer.elevenLabsToken(use) }), // or { apiKey }
  voiceId: 'your-voice-id', // from the account's list of voices
  lang: 'en',
})

const voice = createVoiceSession({
  transport: createChainedTransport({
    inputs: speech.input(createBrowserVoiceDetector()), // or your own detector
    transcribe: speech.transcribe,
    synthesize: speech.synthesize,
    respond: (text, { signal }) => myAnswer(text, signal),
    lang: 'en',
  }),
})
```

`speech.input(detector)` sends an utterance to ElevenLabs while the person speaks, so its words are
there soon after its end, and the session's `onPartial` gets them as they come. Each part works
without the others: with `inputs: { detector }` the recordings are uploaded when they are finished,
and `transcribe` and `synthesize` also do for `createRecordingRecognizer` and `createAudioSpeaker`.

| `createElevenLabsSpeech` option | Default | What |
| --- | --- | --- |
| `credentials(use)` | - | gives `{ apiKey }`, or `{ token }` of the type `use` (below). Called for every connection and request |
| `voiceId` | - | the voice that reads |
| `speechModel` | `eleven_flash_v2_5` | a model of ElevenLabs' text-to-speech WebSocket. It has no `eleven_v3` or `eleven_v4` |
| `voiceSettings` | the voice's | `stability`, `similarityBoost`, `style`, `speakerBoost`, `speed` |
| `realtimeModel` | `scribe_v3_live` | what recognizes while the person speaks |
| `recordingModel` | `scribe_v3` | what recognizes a finished recording |
| `lang` | - | a hint for recognition. Give the transport the same |
| `region` | the global address | `us`, `eu`, `in` or `sg`: where the account's data lives |
| `logging` | on | `false` asks ElevenLabs to keep nothing (enterprise accounts only) |
| `onFallback(error)` | - | an utterance could not be recognized while it was spoken, and its recording was uploaded instead |
| `fetch`, `WebSocket`, `now`, `setTimer` | the page's | for tests |

`speech.input(detector, options)` takes `source`, as every input, and `getStream` and `workletUrl`,
as the [Gemini Live transport](#the-gemini-live-transport). It opens a microphone of its own for the
session. To have one permission question for it and your detector, give both clones of one stream,
and stop that stream in your detector's `stop`.

**What is sent.** An utterance, with up to three seconds of the quiet before it. Other quiet and
clicks stay on the device. A connection lasts for one utterance. If it fails, or is slow, the whole
recording is uploaded, never a part of the words taken: that utterance is then paid for twice. Tell
the person that their voice and the answers go to ElevenLabs, under its terms for your account; by
default ElevenLabs keeps them in the account's history.

**Your key.** A key in a page can be read by anybody who opens its developer tools: give the
person's own, never yours. To pay for your visitors, make a
[single-use token](https://elevenlabs.io/docs/api-reference/tokens/create) on your server for each
call of `credentials`. `use` is its type: `realtime_scribe`, `batch_scribe` or `tts_websocket`. With
a key the page makes the tokens for live recognition itself. The credential goes to ElevenLabs'
addresses only, and is in no event or error: an `ElevenLabsError` has a `code`
(`quota_exceeded`, an HTTP status, a WebSocket close code), never the service's own text.

**A Content-Security-Policy** needs `connect-src https://api.elevenlabs.io wss://api.elevenlabs.io`
(or the region's host), `media-src blob:`, and `script-src blob:` or `workletUrl`. The browser's
detector has a worklet and a `workletUrl` of its own (see [The speech detector](#the-speech-detector)).

**The voice.** The audio of a sentence arrives in pieces, but is played when all of it is there: the
chain plays whole files, and can then say how much of a sentence was heard. The next sentence is made
while one plays.

### The Gemini Live transport

`createGeminiLiveTransport` holds the conversation with one of Google's Live models, which hears,
thinks and speaks itself. The page connects straight to Google over a WebSocket.

```ts
import {
  createGeminiLiveTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const voice = createVoiceSession({
  transport: createGeminiLiveTransport({
    credentials: async () => ({ apiKey: await readKey() }), // or { token }
    lang: 'en-US',
    instructions: 'You are a helpful assistant. Be brief.',
    functions: [
      {
        name: 'start_task',
        description: 'Start a task in the background. Its result comes later.',
        parameters: { type: 'OBJECT', properties: { title: { type: 'STRING' } } },
      },
    ],
  }),
  onEvent: (event) => {
    if (event.type === 'function-call')
      void runTask(event).then((result) => voice.sendFunctionResult(event.id, result))
  },
})
```

| Option | Default | What |
| --- | --- | --- |
| `credentials` | - | gives `{ apiKey }` or `{ token }`. Called for every connection: the first, each reconnection and each text that Gemini reads out |
| `lang` | - | the language of the conversation, with a region (`ru-RU`) |
| `model` | `gemini-live-1` | the Live model |
| `voice` | the model's | one of Google's prebuilt voices (`Kore`) |
| `instructions` | - | the system instruction |
| `functions` | none | what the model may ask you to run (below) |
| `thinkingLevel` | `minimal` | `low`, `medium`, `high`. Above `minimal` functions never block and `scheduling` has no effect |
| `turnDetection` | the model's | Google decides when a turn begins and ends: `startSensitivity`, `endSensitivity`, `silenceMs`, `prefixMs` (300: how much sound from before the speech was noticed belongs to it) |
| `source` | `'owner'` | whose voice the microphone carries. `'other'` when several people speak in it: then nothing spoken approves |
| `synthesize` | - | your text-to-speech for `say` and for the questions of approvals; without it Gemini reads them |
| `getStream` | the device's microphone | the microphone. Its tracks are stopped at the end, so give a clone of a stream you keep; ask for `echoCancellation` |
| `fadeOutMs` | 150 | the answer spoken over [dies away](#spoken-over) over this long |
| `workletUrl` | a `blob:` URL | where your page serves `GEMINI_LIVE_CAPTURE_WORKLET` (below) |
| `createAudio`, `WebSocket`, `now`, `setTimer` | the page's | the sound, the socket and the clock, for tests |

**Your key.** Everything the microphone hears while the session runs, silence too, goes from the
page to Google, with the key you give and under Google's terms for that key: tell the person. The
transport asks for the key when it connects, does not store it, and keeps it out of every event and
error. A browser can only put it in the connection's address, though, so anybody who can open the
developer tools of the page can read it. Give the person's own key, never yours. To pay for your
visitors, make a short-lived [token](https://aistudio.google.com/docs/live-api/ephemeral-tokens) on your
server for each call of `credentials` and return `{ token }`.

**A Content-Security-Policy** needs `connect-src wss://generativelanguage.googleapis.com` and
`script-src blob:` for the audio worklet. Without `blob:`, serve the text of
`GEMINI_LIVE_CAPTURE_WORKLET` as a script of your own and give its address in `workletUrl`.

**Functions.** The model goes on talking while a function runs, unless its `behavior` is
`BLOCKING`. `scheduling` says what the model does with the result: `WHEN_IDLE` (the default) tells
it after what it is saying, `INTERRUPT` tells it at once, `SILENT` keeps it for later. It may be a
function of the result. When the model takes a call back the session sends
`function-call-cancelled`, and a result that comes later is not sent. The model decides to call a
function by itself: ask for approval in your code before anything that matters.

**Approvals.** Only `requestApproval` decides, but the model hears the "yes" as well. What it says
in answer to such a reply is thrown away and what it calls is refused (the model is told `Not
run`), until the person's next request. The result of a function sent in between is still told
aloud, and calls are refused then too: a chain of functions stops there until the person speaks
again. Gemini reads the question on a connection of its own,
and what it said is compared with your text. While nothing of a question has been heard a
wrong reading is tried again, three times in all; after that it is a "no" (`not-spoken`). Numbers are
the usual reason: the transcript may have "twelve" for "12". For questions with numbers give
`synthesize`.

Google does not promise in which order a transcript and the rest arrive. So a spoken "yes" is taken
0.8 s after the end of the speech, in case more words come, and one that follows other speech or a
noise too closely has the question asked again. The same happens when the connection was lost
during the reply.

What this cannot prevent:

- words of a reply that arrive later than that ("yes" ... "no, don't") come after the approval;
- a "yes" said earlier, about something else, may arrive so late that it lands in a later reply and
  counts as one. It takes a transcript that comes in pieces, the last of them more than 5 s after
  the end of the speech - more than 1.5 s when that was before the question;
- the model remembers the "yes". In its answer to the person's NEXT request it may call the function
  on its strength. A function that matters must ask for its own approval on every call;
- a model that does not report when speech begins cannot take a spoken approval: use the button.
  `gemini-live-1` reports it.

**Late words.** Words that arrive when the model has already begun to answer do not cut the answer.
They come as a `user` event of their own: join it to the one before in your transcript.

**Long conversations.** Google ends a connection from time to time. The transport connects again,
in a pause when it can, and the conversation goes on where it was; `reconnecting` is `true`
meanwhile, and what the person says then is sent afterwards. A question the connection was lost in is
answered too, but Google may send no transcript of it: then there is no `user` event, and the `text`
of the answer may be empty. The oldest part of a long conversation
is dropped from the model's memory. When the conversation cannot be continued the session ends with
`error`. So it does when the browser or the system stops the sound for more than 5 seconds, by a
phone call for example: the microphone is never shown as open while nothing is heard.

### The OpenAI Realtime transport

`createOpenAIRealtimeTransport` holds the conversation with one of OpenAI's Realtime models, which
hears, thinks and speaks itself. The page connects straight to OpenAI over a WebSocket.

```ts
import {
  createOpenAIRealtimeTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const voice = createVoiceSession({
  transport: createOpenAIRealtimeTransport({
    credentials: async () => ({ apiKey: await readKey() }), // or { token }
    lang: 'en-US',
    instructions: 'You are a helpful assistant. Be brief.',
    functions: [
      {
        name: 'start_task',
        description: 'Start a task in the background. Its result comes later.',
        parameters: { type: 'object', properties: { title: { type: 'string' } } },
      },
    ],
  }),
  onEvent: (event) => {
    if (event.type === 'function-call')
      void runTask(event).then((result) => voice.sendFunctionResult(event.id, result))
  },
})
```

| Option | Default | What |
| --- | --- | --- |
| `credentials` | - | gives `{ apiKey }` or `{ token }`. Called for every connection: the first and each reconnection |
| `lang` | - | the language of the conversation (`ru-RU`): what the transcription listens for |
| `model` | built in | the Realtime model, `gpt-realtime-2.1` when you name none |
| `voice` | `marin` | one of OpenAI's voices |
| `instructions` | - | the system instruction. Name the language the model should speak |
| `functions` | none | what the model may ask you to run (below). `parameters` is a JSON Schema |
| `reasoningEffort` | `low` | `minimal`, `low`, `medium`, `high`, `xhigh`. More of it makes the person wait longer |
| `turnDetection` | by silence | when a turn begins and ends: `{ threshold, silenceMs, prefixMs }`, or `{ type: 'semantic_vad', eagerness }` to judge by what was said |
| `transcriptionModel` | `gpt-transcribe` | what writes down the person's words. `gpt-live-transcribe` and `gpt-realtime-whisper` are refused: they work without turn detection |
| `noiseReduction` | none | `near_field` for a headset, `far_field` for a laptop's microphone |
| `source` | `'owner'` | whose voice the microphone carries. `'other'` when several people speak in it: then nothing spoken approves |
| `synthesize` | - | your text-to-speech for `say` and for the questions of approvals; without it the model reads them |
| `getStream` | the device's microphone | the microphone. Its tracks are stopped at the end, so give a clone of a stream you keep; ask for `echoCancellation` |
| `fadeOutMs` | 150 | the answer spoken over [dies away](#spoken-over) over this long |
| `workletUrl` | a `blob:` URL | where your page serves `OPENAI_REALTIME_CAPTURE_WORKLET` (below) |
| `createAudio`, `WebSocket`, `now`, `setTimer` | the page's | the sound, the socket and the clock, for tests |

**Your key.** Everything the microphone hears while the session runs, silence too, goes from the
page to OpenAI, with the key you give and under OpenAI's terms for that key: tell the person. The
transport asks for the key when it connects, does not store it, and keeps it out of every event and
error. A browser can only send it as a subprotocol of the socket, though, so anybody who can open
the developer tools of the page can read it. Give the person's own key, never yours. To pay for
your visitors, make a short-lived client secret on your server for each call of `credentials`
(`POST https://api.openai.com/v1/realtime/client_secrets`) and return `{ token }`.

**A Content-Security-Policy** needs `connect-src wss://api.openai.com` and `script-src blob:` for
the audio worklet. Without `blob:`, serve the text of `OPENAI_REALTIME_CAPTURE_WORKLET` as a script
of your own and give its address in `workletUrl`.

**Functions.** The conversation goes on while a function runs. `scheduling` says what happens with
the result: `WHEN_IDLE` (the default) has the model tell it in the next pause, `INTERRUPT` at once,
`SILENT` keeps it for the next question. It may be a function of the result. With the `behavior`
`BLOCKING` the answer waits for the result; when the person goes on without it, the session sends
`function-call-cancelled` and a result that comes later is not sent. What the model calls while the
person is speaking waits for their words: they may take the request back. The model decides to call
a function by itself: ask for approval in your code before anything that matters.

**Approvals.** Only `requestApproval` decides. OpenAI's automatic answers are off: the model is
asked to answer only words the session released to it. The reply to a question for approval is not
released. It is deleted from the model's memory, and the model is asked nothing until it is. The
model reads the question outside the conversation, and nothing of it is heard before the whole
transcript is the same as your text; a wrong reading is tried again, three times in all, and after
that it is a "no" (`not-spoken`). For questions with numbers give `synthesize`: the transcript may
have "twelve" for "12".

**Long conversations.** OpenAI ends a session after 60 minutes, and a session cannot be continued
on another connection. The transport makes a new one, in a pause when it can, and also when the
connection is lost, and tells the model the conversation so far as text: about the last 60,000
characters of it. What the person was saying at that moment is sent again, up to a minute of it, and
a function called while they spoke waits until it was heard. `reconnecting` is `true` meanwhile.
After several failed attempts the session ends with `error`. So it does when the browser or the
system stops the sound for more than 5 seconds.

### The OpenAI Realtime transport

`createOpenAIRealtimeTransport` holds the conversation with one of OpenAI's Realtime models, which
hears, thinks and speaks itself. The page connects straight to OpenAI over a WebSocket.

```ts
import {
  createOpenAIRealtimeTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const voice = createVoiceSession({
  transport: createOpenAIRealtimeTransport({
    credentials: async () => ({ apiKey: await readKey() }), // or { token }
    lang: 'en-US',
    instructions: 'You are a helpful assistant. Be brief.',
    functions: [
      {
        name: 'start_task',
        description: 'Start a task in the background. Its result comes later.',
        parameters: { type: 'object', properties: { title: { type: 'string' } } },
      },
    ],
  }),
  onEvent: (event) => {
    if (event.type === 'function-call')
      void runTask(event).then((result) => voice.sendFunctionResult(event.id, result))
  },
})
```

| Option | Default | What |
| --- | --- | --- |
| `credentials` | - | gives `{ apiKey }` or `{ token }`. Called for every connection: the first and each reconnection |
| `lang` | - | the language of the conversation (`ru-RU`): what the transcription listens for |
| `model` | built in | the Realtime model, `gpt-realtime-2.1` when you name none |
| `voice` | `marin` | one of OpenAI's voices |
| `instructions` | - | the system instruction. Name the language the model should speak |
| `functions` | none | what the model may ask you to run (below). `parameters` is a JSON Schema |
| `reasoningEffort` | `low` | `minimal`, `low`, `medium`, `high`, `xhigh`. More of it makes the person wait longer |
| `turnDetection` | by silence | when a turn begins and ends: `{ threshold, silenceMs, prefixMs }`, or `{ type: 'semantic_vad', eagerness }` to judge by what was said |
| `transcriptionModel` | `gpt-transcribe` | what writes down the person's words. `gpt-live-transcribe` and `gpt-realtime-whisper` are refused: they work without turn detection |
| `noiseReduction` | none | `near_field` for a headset, `far_field` for a laptop's microphone |
| `source` | `'owner'` | whose voice the microphone carries. `'other'` when several people speak in it: then nothing spoken approves |
| `synthesize` | - | your text-to-speech for `say` and for the questions of approvals; without it the model reads them |
| `getStream` | the device's microphone | the microphone. Its tracks are stopped at the end, so give a clone of a stream you keep; ask for `echoCancellation` |
| `fadeOutMs` | 150 | the answer spoken over [dies away](#spoken-over) over this long |
| `workletUrl` | a `blob:` URL | where your page serves `OPENAI_REALTIME_CAPTURE_WORKLET` (below) |
| `createAudio`, `WebSocket`, `now`, `setTimer` | the page's | the sound, the socket and the clock, for tests |

**Your key.** Everything the microphone hears while the session runs, silence too, goes from the
page to OpenAI, with the key you give and under OpenAI's terms for that key: tell the person. The
transport asks for the key when it connects, does not store it, and keeps it out of every event and
error. A browser can only send it as a subprotocol of the socket, though, so anybody who can open
the developer tools of the page can read it. Give the person's own key, never yours. To pay for
your visitors, make a short-lived client secret on your server for each call of `credentials`
(`POST https://api.openai.com/v1/realtime/client_secrets`) and return `{ token }`.

**A Content-Security-Policy** needs `connect-src wss://api.openai.com` and `script-src blob:` for
the audio worklet. Without `blob:`, serve the text of `OPENAI_REALTIME_CAPTURE_WORKLET` as a script
of your own and give its address in `workletUrl`.

**Functions.** The conversation goes on while a function runs. `scheduling` says what happens with
the result: `WHEN_IDLE` (the default) has the model tell it in the next pause, `INTERRUPT` at once,
`SILENT` keeps it for the next question. It may be a function of the result. With the `behavior`
`BLOCKING` the answer waits for the result; when the person goes on without it, the session sends
`function-call-cancelled` and a result that comes later is not sent. What the model calls while the
person is speaking waits for their words: they may take the request back. The model decides to call
a function by itself: ask for approval in your code before anything that matters.

**Approvals.** Only `requestApproval` decides. OpenAI's automatic answers are off: the model is
asked to answer only words the session released to it. The reply to a question for approval is not
released. It is deleted from the model's memory, and the model is asked nothing until it is. The
model reads the question outside the conversation, and nothing of it is heard before the whole
transcript is the same as your text; a wrong reading is tried again, three times in all, and after
that it is a "no" (`not-spoken`). For questions with numbers give `synthesize`: the transcript may
have "twelve" for "12".

**Long conversations.** OpenAI ends a session after 60 minutes, and a session cannot be continued
on another connection. The transport makes a new one, in a pause when it can, and also when the
connection is lost, and tells the model the conversation so far as text: about the last 60,000
characters of it. What the person was saying at that moment is sent again, up to a minute of it, and
a function called while they spoke waits until it was heard. `reconnecting` is `true` meanwhile.
After several failed attempts the session ends with `error`. So it does when the browser or the
system stops the sound for more than 5 seconds.

### The Gemini duplex transport

`createGeminiDuplexTransport` holds the conversation with `gemini-live-duplex-1`, a model that
listens while it speaks: it says "mm-hm" while the person talks, answers without waiting for a
silence, and goes on through a cough. It is reached through Google's Live Interactions API, not
the Live API of the transport above.

> **Every connected minute is billed, silence too**: the price is of the time, not of the words, and
> it is much higher than that of the ordinary live way. The model's thinking is paid for by the
> token besides. While a question for approval is open, and while the app reads a text out with
> `say`, a second connection, to `gemini-live-1`, is open and paid for as well. Google advises
> against it for a microphone that is always on. It is never a default: offer it to people who
> choose it, tell them so (`labels.voice.duplexBilling`, which the React start dialog shows for the
> way `gemini-duplex`), show them what was used (`onUsage`), and set `silenceTimeoutMs` and
> `maxDurationMs` of the session. The library has no amount of its own: Google's pricing page has
> the current one.

```ts
import {
  createGeminiDuplexTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

const voice = createVoiceSession({
  transport: createGeminiDuplexTransport({
    credentials: async () => ({ apiKey }),
    lang: 'en-US',
    instructions: 'You are a helpful assistant. Be brief.',
    onUsage: ({ audioSeconds }) => showMinutesUsed(audioSeconds / 60),
  }),
  silenceTimeoutMs: 60_000,
  maxDurationMs: 15 * 60_000,
})
```

| Option | Default | What |
| --- | --- | --- |
| `credentials` | - | gives `{ apiKey }`, or `{ interactionId, token }` made by your server. Called when the conversation begins and when it has to be begun anew; with a key, also for each connection of a question or of `say`, unless `questions.credentials` is given |
| `lang` | - | the language of the conversation, with a region. The model is made for English |
| `model` | `gemini-live-duplex-1` | the duplex model |
| `voice` | `Fola` | one of Google's prebuilt voices |
| `instructions` | - | the system instruction |
| `functions` | none | what the model may ask you to run: `name`, `description`, `parameters` (a JSON Schema), and `scheduling: 'SILENT'` for one that only judges the words before it (below) |
| `thinkingLevel` | `medium` | `low`, `medium`, `high` |
| `turnEndMs` | 8000 | how long an answer stays open once the model has fallen silent (below) |
| `endpointing` | the endpointer's | when the person has finished, by the level of the microphone |
| `questions` | - | the connections for approvals and `say`: `credentials` (a [token](https://aistudio.google.com/docs/live-api/ephemeral-tokens) of the Live API), `model`, `voice`. With an `apiKey` they use that key |
| `source` | `'owner'` | whose voice the microphone carries. `'other'` when several people speak in it: then nothing spoken approves |
| `synthesize` | - | your text-to-speech for `say` and for the questions of approvals |
| `onUsage` | - | `{ audioSeconds }`, what Google has counted so far, about every 15 seconds |
| `getStream`, `workletUrl` | the device's microphone, a `blob:` URL | as in the Gemini Live transport |
| `fadeOutMs` | 150 | the answer spoken over [dies away](#spoken-over) over this long |
| `createAudio`, `WebSocket`, `fetch`, `now`, `setTimer` | the page's | for tests |

**Your key** goes to Google only, and is in no event and no error. The conversation itself is opened
with a token of its own, which two requests get with the key in a header. The short connections for
questions and `say` use the Gemini Live API, where a browser can only put the key in the
connection's address, so anybody who can open the developer tools of the page can read it: give
`questions.credentials` a token to avoid that. Give the person's own key, never yours. To pay for your visitors, have your server make the interaction:
`credentials` is called with the body of `POST /v1beta/interactions`; post exactly that with your
key, ask `POST /v1beta/interactions/{id}/auth_tokens` for a token, and return
`{ interactionId, token }`. Check who asks: each one is a conversation you pay for. The page's
Content-Security-Policy needs `connect-src https://generativelanguage.googleapis.com
wss://generativelanguage.googleapis.com` and `script-src blob:` for the audio worklet.

**Turns.** This model has none, so the transport finds them. An answer is over when the model has
said nothing for `turnEndMs`, or when the person says something new. Until then a function it calls
belongs to the words it answers. A call that comes later than that is given to the host all the
same; a host that acts only on words not answered yet should refuse it. A shorter time writes
answers down sooner, and leaves more calls too late. A call that comes after the person has said
something else looks like a call for those newer words. "Mm-hm", of the model or of the person over
the model, is heard and is no turn; nor does a bare "yes", "okay" or "right" over the model stop it.
The person's other words stop an answer; a sound without words does not. The session's status is
`thinking` until the answer is over: `turnEndMs` longer than the voice sounds. The transport plays
what comes in a queue and cuts it itself at those words; Google advises a short queue and leaving
the pause to the model, which would play on over the person for longer.

**Functions.** The conversation goes on while a function runs, and the model tells the result when
it comes. Google says that the model may fill the time or make a result up when a function takes
longer than 15 to 20 seconds: for long work return at once ("started") and tell the result with
`say`. The model does not learn what `say` has said. A call waits until the person has finished
speaking. One marked `scheduling: 'SILENT'` ("that was not for me") does nothing, so it is told as
soon as the words before it are, though the person has gone on.

**Approvals.** This model hears everything all the time and cannot be told to leave a reply alone.
So while a question is open it is sent silence, and the question and its reply go through another
connection, to `gemini-live-1`, which has no functions. What the duplex model calls in that time is
refused. So is every call after it until the person has said something that began after the question
was over, and has finished saying it: a late call may come from words of before. A call the model
makes while they speak, or in the first second or so after their last word, is refused too: they may
have to say the first request after a question again. For 5 seconds after speech that a question
interrupted, new words may be taken for that speech and unlock nothing. A second sentence said right
after the reply has to be said again as well: only the other connection heard it, and the session
reports an answer with an error. Nothing the duplex model says, writes down or calls can answer the
question. With neither an `apiKey` nor `questions.credentials` a question cannot be asked aloud, and
the answer is "no" (`not-spoken`): show your card.

**Long conversations.** Google asks the page to connect again after up to an hour, and the
transport does it in a pause, to the same conversation. When the conversation is gone (after a
minute without a connection, or 24 hours), a new one begins with the last 20,000 characters of the
old one as text. Functions still running then get `function-call-cancelled`.

### Approvals by voice

```ts
const voice = createVoiceSession({
  transport,
  approvals: {
    // Your call to a model: what does the reply mean? Answer 'allow', 'deny', 'unclear', or 'none'
    // for words said to somebody else. Over a chat controller: read: createApprovalReader(chat).
    read: async ({ question, reply }, { signal }) => classify(question, reply, signal),
  },
})

const { decision, reason } = await voice.requestApproval({
  id: 'send-1',
  question: 'Send the report to Ivan by e-mail?', // short: what, and to whom
  detail: 'To ivan@example.com, attachment report.pdf', // all of it, for a screen
})
```

A "yes" said before the question has been said to its end allows nothing, and the question is
asked once more. The question heard again through the microphone is no reply, not even a "no".

A "yes" begun too soon after the question is asked again: sooner than about 0.6 s with the chained
transport (`echoGuardMs`, 350 ms for a late detector, and what the recorder needs to start), because
its first word may be missing. Somebody who always answers that fast is refused after `maxAsks`
questions; the button still works. A "no" counts at any time.

The model says what a reply means; the library decides whether it counts. A spoken "yes" is
accepted only when all of this holds:

- it began after the agent had finished the question, and at least `echoGuardMs` after the agent
  last made a sound, so neither an echo nor something said earlier can approve;
- it came from an input with `source: 'owner'`, never from `'other'`;
- all of it was recorded: when the recorder began after the person did, or the recognition of a
  later utterance failed, a "no" still refuses and a "yes" has the question asked again ("don't send
  it" without its first word is "send it");
- the request is still pending and in time when `read` answers, and the owner is not saying
  something else and has not since ("yes... no, wait");
- `strict` is satisfied.

A "no" of the owner is accepted at any time, over the question too. Silence is a "no". An unclear
reply has the question asked again, up to `maxAsks` times, and then it is a "no". So is a question
that could not be said to its end, and the end of the session. If `read` throws or answers anything
but these words, the reply is unclear. After `none` the question goes on waiting, to its
`timeoutMs`: the microphone hears everybody near it, and the model that reads has to be told so
(`createApprovalReader` does, with the question of `approvalReplyQuestion`).

`requestApproval` always resolves, with `decision` (`allow`, `deny`), `reason` (`spoken`, `button`,
`timeout`, `unclear`, `not-spoken`, `cancelled`, `closed`) and the `reply`. While a request is asked
the answer under way waits, and what the owner says goes to `read`, not to `respond`. Requests are asked
one at a time. `answerApproval(id, 'allow' | 'deny')` is for a button on your screen; it counts at
any time while the request is pending.

| `approvals` option | Default | What |
| --- | --- | --- |
| `read` | - | reads a reply. Without it nothing spoken is an answer: only the button |
| `strict` | `'off'` | `'off'`: a clear yes is enough. `'code'`: the reply must also hold the two-digit code the question said, in digits ("yes, 47") - give `question` as a function, `({ code }) => ...`. `'button-only'`: voice can refuse, only the button allows |
| `timeoutMs` | 30000 | how long the answer is waited for |
| `maxAsks` | 3 | how often it is asked in all |
| `echoGuardMs` | 250 | the quiet needed between the agent's voice and a reply |
| `createCode` | random | the code, for tests |

What this cannot do: tell who is speaking into the microphone of an `'owner'` input. A person in the same room,
or a recording, can say "yes". Where that matters use `'code'` or `'button-only'`. The reply is
whatever a microphone heard: give it to your model as data, with no tools.

### A conversation that drives a chat

`createVoiceChat` joins a session to a chat controller. What the person says and what the agent
says are ordinary messages of the chat, as text; no sound is kept. An answer that was spoken over
shows what was said (`ChatMessage.written` keeps the whole).

```ts
import { createBrowserVoiceDetector, createVoiceChat } from '@dudko.dev/agent-web-ui/voice-session'

const detector = createBrowserVoiceDetector()
const voice = createVoiceChat({
  chat, // createAgentController(...)
  transport: {
    kind: 'chain',
    inputs: { detector, record: detector.record },
    transcribe: (audio, options) => myStt(audio.blob, options),
    synthesize: (text, options) => myTts(text, options),
  },
  // or { kind: 'gemini-live', credentials: async () => ({ apiKey }), lang: 'en-US' },
  // and the same with 'openai-realtime' or 'gemini-duplex'
  approvals: { read: classify },
})

button.onclick = () => voice.start() // from the tap
```

The snapshot: `session` (the session's), `seconds`, `heard`, `saying`, `level` (0 to 1, for a
wave), `autopilot`, `approval` (`id`, `name`, `input`, `stage`: `announcing`, `waiting` with
`waitMs`, or `asking`; `taskId` when a background task asks), `tasks` (the background tasks),
`closed` (why: a session's reason, `left` or `replaced`), `overheard` (`id`, `text`: the last words
not taken as said to the assistant) and `assistantName`. The methods: `start`, `stop`, `interrupt`,
`setAutopilot`, `stopTask(id)`, `sendOverheard(id)`, `setAssistantName`, `dispose`.

| Option | Default | What |
| --- | --- | --- |
| `chat`, `transport` | - | the controller, and `chain`, `gemini-live`, `openai-realtime` or `gemini-duplex` with the transport's options |
| `autopilot` | `true` | see below |
| `listenFor` | `'addressed'` | `'everything'`: whatever is heard is for the assistant |
| `assistantName` | - | the name the person gave the assistant; letters, digits, spaces, `-` and `'`, 40 at most (`cleanAssistantName`). Show it: people have to know it. A rare, clear one is recognized best |
| `announce` | `false` | on autopilot, say what cannot be undone before it runs |
| `announceMs` | 4000 | with `announce`: the wait after an announcement |
| `undoable(call)` | `fs_write`, `fs_delete` | whether a write can be undone |
| `approvals` | - | [approvals by voice](#approvals-by-voice); without `read` only the card allows |
| `toolTitle(name)` | - | a tool's title, said in place of its name (an MCP tool's `title`) |
| `tasks` | on | [background tasks](#several-tasks-at-once-by-voice); `false` for one run at a time |
| `words` | English | what is said and listened for (`DEFAULT_VOICE_CHAT_WORDS`; [33 languages](#the-words-of-a-voice-conversation)) |
| `liveInstructions` | built in | the live model's system instruction; `transport.instructions` is added to it |
| `silenceTimeoutMs`, `maxDurationMs`, `goodbyeMs`, `onEvent` | the session's | |

- **It acts when it is spoken to:** by name, directly, or as the talk with it goes on. One person
  alone at the app needs no name. People talking to each other, a TV, a recording or text read
  aloud start nothing, and when it is unclear, nothing starts. Such words are not added to the chat
  or to memory: `overheard` shows the last one until the next words or the end, and
  `sendOverheard(id)` sends it, for a button the person presses. A bare "stop" needs no name, and
  being spoken to approves nothing.
  - Chain: before each utterance one short question goes to a small model (`controller.decide`,
    counted in the chat's usage), with the last lines not said to the assistant beside it. When it
    says neither yes nor no in 5 s (`VOICE_ADDRESSED_MS`), or fails, the words count as said to the
    assistant if its name is in them, or if the talk with it was within a minute and nobody has
    spoken to somebody else since; other words are overheard. With background tasks a question
    that was read out does not change that: only an option's own words answer it unasked, words
    judged as its answer reach the question alone, and without a judgement only the name counts.
    With one run at a time whatever is said to a question is its answer. An agent on a server, or a core without `agent.decide`, gives no answer: use
    `listenFor: 'everything'` there.
  - A live model judges itself and calls `not_for_me`, answered silently. With Gemini Live and a
    `thinkingLevel` above `minimal`, and with the duplex model, the call gets no answer, as Google
    takes no silent one then. A `not_for_me` that comes after the person's next words have been
    written down is taken for those too: they are shown as overheard, to be sent by the button.
    Words the model did nothing with are not kept.

Without background tasks (`tasks: false`, or an agent on a server):

- **Chain:** an utterance is sent to the agent; the answer is read as it is written, not its
  steps. While a run goes on, an utterance steers it, and "stop" stops it. While its question
  waits, the words of an option are the answer. A stop phrase that is an option ("Cancel") is the
  answer only when the person began to say it after the question was read out. Speaking over the
  voice stops the voice, never the run.
- **A live model** (Gemini Live, OpenAI Realtime, Gemini duplex) only talks; the agent does the
  work. Its functions:
  `request` (sends the person's own words, each once), `status`, `stop` (only when the
  person has spoken since; words that are an option of a waiting question answer it, as with the
  chain), `autopilot_off` and `not_for_me`. A result says what was done or that it still runs, and
  the model is told to add nothing. What the model answers by itself is added to the chat, and to
  memory marked as said with no tool.

With them and without:

- **A stop wins at the latest the second time.** A stop phrase answers a question it is an option
  of once. Said again as the next words, any stop phrase is an option of no question: it stops
  everything, whatever is asked by then. Other words in between, and it can be an answer again.
- **Autopilot on:** actions run without questions, also ones that cannot be undone, and the model
  is told not to ask for a confirmation of its own and to say afterwards, in a sentence, what was
  done. A change of the app's settings, an app's own call, a server's skill, an explicit rule and a
  read asked about are always a question; so is a write of a background task that uses an address,
  a link or a long number from the talk around the order that the person did not say.
  - With `announce: true`, a write that cannot be undone is said aloud first and runs after
    `announceMs`, unless somebody speaks or the connection is made again: then it is a question.
    The workspace keeps no previous version of a file, so a host that wants its writes announced
    gives its own `undoable`.
- **What a question says** is one short sentence: what is done (the tool's title, else its name in
  words, and the server) and the one argument that tells which - a recipient, a file, an address or
  a title. "Details on the screen" is added when something is left out, and the card holds every
  argument (`words.describe(call, { full: true })`). A change of a setting is said with what it was
  and what it becomes.
- **A "yes" that is no answer** - said before the question, or after it was left to the card - is
  never passed to the run (`words.allowPhrases`): the question is asked once more, and the card
  waits.
- **Autopilot off:** every request is a question: the card, and a spoken yes, whichever answers
  first. "Ask me first" or "turn off autopilot" switches it off; only `setAutopilot(true)` switches
  it on.
- **The chat's `approvalMode` is not changed.** An `autopilot` chat asks about its writes in the
  runs started during the conversation (a run already going keeps its mode); `ask-all` and
  `read-only` ask as ever. It needs a core newer than 1.12.0: an older one starts no run on an
  `autopilot` chat.
- **With an agent on a server** (`createRemoteAgentController`) autopilot is off: the server's
  policy raised the request, so it is a question for a person, and the conversation cannot make
  the server ask about more.
- **It ends** on `stop`, silence, time, a lost microphone, another chat shown or this one cleared,
  or another conversation of the page. A run under way goes on in the chat.
- **With `backgroundRuns`** ([several chats at once](#several-chats-at-once)) opening another chat
  ends the conversation too; its run goes on in its own chat, still asking about its writes, and
  what the conversation has yet to record lands there. No other chat's run is touched, and none
  asks the conversation anything or changes its mode.

### Several tasks at once, by voice

With an agent in the page, each request becomes a background task (the core's `createTaskBoard` and
`createTaskDispatcher`), so the person can ask for several things, ask how each is going, correct
one and stop another. The conversation tells by itself of a task that finished, failed, was
stopped on the screen or asks something: once, at the first pause, never over the person or its own
words, several ends in one message. The talking model says it in its own words. A task that ended
without doing all that was asked (only a draft where sending was asked, a question back) is told of
and shown as not done (`unfinished`), and goes on with the person's answer, or when they ask for
it again. Asked again for what a task is doing or left unfinished, the talking model goes on with
that task (`task_steer`) instead of starting a second one from nothing; other work starts as a new
task.

It is on by default. There is one run at a time with `tasks: false`, with
`createRemoteAgentController`, with a core that has no board, while the agent is not ready when the
conversation starts, and with the chain on a model that runs on the device and no `tasks.fast`.

| `tasks` | Default | What |
| --- | --- | --- |
| `board` | one of its own | your own board, over this chat's agent |
| `maxConcurrent`, `limits` | 3 (1 on a device's model), none | of its own board |
| `runOptions()` | - | run options of every task: `limits`, `onEvent`, ... |
| `onTaskEvent(event, task)` | - | every event of a task's run, as the controller's `onRunEvent` for a run |
| `onTaskEnd(task)` | - | a task's run is over, however it ended |
| `fast` | the chat's own model | the chain's model that talks and starts tasks: `{ model, credentials? }` |

```ts
voice.getSnapshot().tasks
// [{ id, title, state, createdAt, startedAt?, finishedAt?, waiting, approvals, progress, trouble, sessionId? }]
```

`state` is `queued`, `running`, `waiting-for-approval`, `waiting-for-answer`, `done`, `unfinished`
(it ended without doing all that was asked), `failed` or `stopped`. `approvals` are the chat's own `pendingApprovals`: answer them with `chat.approve(id)` /
`chat.deny(id)`. The list stays after the conversation ends; show it while there is anything in it
(`<VoiceTasks>` of `@dudko.dev/agent-web-react/voice`, or [its logic](#what-a-screen-draws)).

- **Words that were not said to it** (`listenFor`, above) start no task and go to none. So do
  words the model answers with nothing: they are `overheard`, and nothing is played.
  `sendOverheard` gives them to the chain's model; with Gemini Live they become a task of their
  own, or the answer to a question read out.
- **"Stop"** (`words.stopPhrases`) stops the one thing that goes at once. Of several the model asks
  or picks which; the second "stop" in a row stops them all.
- **"Never mind"**, "forget it", "leave it" and their like (`words.takeBackPhrases`), said alone,
  take back only what the person asked just before: a request that is not handled yet or was kept,
  and the one task started from it when they spoke before its answer was over. Another task goes
  on. With nothing to take back they are words like any others: the model may take them as a wish
  to stop something. A Gemini Live model always decides that itself. While a task's question waits,
  the words of an option are its answer, "leave it" and "stop" too.
- **What a task is asked** are the person's own words: all they said at once is the order. When
  that is several requests, each task also gets a note of which part is its own, and the notes of
  the tasks started with it as "done by others". The model that talks picks the part, but the note
  holds nothing except words the person said: an address, a link, a number or a name that a page
  wrote cannot get in. A model that names none of their words is told once to use them; after that
  the task gets all that no other task has. One part starts one task; nothing new said starts
  nothing. With Gemini Live, where the model judges what is said to it,
  the order begins at the utterance the model quotes, or the one with the assistant's name, else
  the newest; what was heard before it goes along as data. So does the exchange (up to a minute of
  silence), which may quote a page: a change that uses an address, a link or a long number from
  there that the person did not say is asked about, also on autopilot. They are compared however
  they are written (`mailto:`, percent-encoded, a link's path, the spaces of a number), but not in
  base64 and not spelled out ("user (at) host"): a guard for what a model copies, not a proof.
  Dates, times, the workspace's file names and what can be undone are not asked for that. The
  task's title is the model's: for the screen, the voice and the list of tasks, never a part of the
  order.
- **Words that were cut** before they were handled - by a noise, a phrase for the app, more words -
  are taken up as soon as it is quiet, and nothing is started twice. "Stop", "never mind"
  and `interrupt()` take them back.
- **The chain's answer to a request** that only started tasks is the app's own sentence
  (`words.onIt`), with what was asked in the person's words: a model may say "sent" of what has
  just begun. A question the model asks back is said after it. A Gemini Live model speaks for
  itself.
- **A chain's model that is slow:** after 12 seconds the voice says that it is still thinking
  (`words.stillThinking`), after 40 it gives up and says so (`words.gaveUp`). A request nothing was
  done of is kept for a minute, and tried again when the person next speaks to the assistant.
- **Consent:** every task asks about its writes, as a run of a conversation does, and the rules of
  the autopilot above decide. Requests of several tasks are read out one at a time, each with its
  task's title, and an answer is for that one only. `stop` as the reply stops that task. With
  `announce`, changes that cannot be undone are announced one after another, each with a wait of
  its own; when somebody speaks in one, what the other tasks already wanted to do is asked too,
  and while words of the person are still with a model, a change is asked about and not announced:
  they may forbid it. A looser `approvalMode` chosen for the chat does not loosen a task.
- **A task's question** (`ask_user`) is read out, and answered by words said after it, or on the
  screen. A question of an MCP server is answered on the screen only.
- **A task of another chat**, taken over by a conversation, asks about its calls on autopilot too:
  a conversation's autopilot is for the chat it began in.
- **Stopping** needs words of the person that no task has and no answer has used up, in any
  wording. The words that named what was stopped do not start it again. The same function stops a
  run the person started by typing.
- **Whether it was done** is asked of a model after the run, with the person's words, the calls made
  and the answer; a task that only reads is not asked about.
- **What is told of a task that is over:** the talking model is given its state, what did not work
  and its answer, as data, and says it in a sentence or two. When no model can, the app's own words
  (`words.tasksOver`) are said: they name the state, and leave the answer on the screen.
- **In the chat** the assistant's short reply is shown. The task's whole result is on its card
  (`VoiceChatTask.result`) and in the agent's memory, with a line about what it did: the next run
  knows of it. A result nobody was told of is put into the chat when the conversation ends.
- **When the conversation ends** tasks go on, and a message names them. Nothing is approved
  without the person then: a change waits as the chat's card, also in another chat, and is refused
  after the core's approval timeout. A task whose chat is cleared or deleted is stopped, and
  nothing of it is kept. `chat.dispose()` stops every task; `voice.dispose()` those of its own
  board (yours goes on).
- **With a board of yours** the tasks belong to their chat and not to the conversation: they go on
  after `voice.dispose()`, and the next conversation given the same board takes them over, with
  what each was asked, its chat and the question it waits with. Give a board to one conversation at
  a time.
- **`task` of the two hooks** is `{ id, sessionId, said }`: `sessionId` is the chat it was started
  from (its run has a session of its own), and `said()` what the person said for THIS task: its own
  part of the order and their corrections of it. Never the goal, which quotes the other tasks'
  parts and the exchange. A tool that checks the person's words checks these.
- **One budget for all** is the board's `limits` (`{ maxTotalTokens: 1_000_000 }`). When it is used
  up the tasks that go end early, and the person is asked once, aloud and as a card
  (`words.budgetUsedUp`, `budgetMore`, `budgetEnough`), whether to go on: a yes gives the same
  budget again, and until then `task_start` is refused. What was cut short is not started again by
  itself. A new conversation, or a retry after an error, begins with a new budget too - but not
  while a task from before goes (it goes on counting in the one it began with), and not when that
  question was left unanswered: then it is asked again at the next order. `board.setLimits()`
  changes the budget of the tasks that go. A limit in `runOptions` is for one task, and asks
  nothing.
- **Tasks share** the workspace's files (the last write wins), the agent's notebook, its MCP
  connections and the provider's rate limits. Each has its own conversation memory. The tokens of
  a task and of the `fast` model are added to `totalUsage` of the chat the task is from, not to a
  run's `usage`. The chat's `onEvent` and `onRunEvent` do not hear a task: use `onTaskEvent`.

### Voice turn by turn

`createVoiceTurns` is the ordinary chat, hands-free. The microphone listens; a pause ends the
phrase; after a countdown the words go as the person's text message (`byVoice`: the agent is told
they were spoken and may be misheard). While the agent works the microphone is closed. Its answer
is read aloud, by default with the microphone closed too: `stopReading` (a button) ends the
reading, and the microphone opens `echoTailMs` after the sound, so that it does not hear its tail.
The answer's text stays whole, `ChatMessage.heardUpTo` says where the reading stopped, "finish
reading" goes on from there, and the next run is told how far the person heard.

`bargeIn` lets the person's voice stop a reading:

- `'auto'` (experimental), for a loudspeaker or headphones: where the person's voice can be told
  from the reading's own echo, speaking over a reading stops it, and no more - nothing said over it
  is written down or sent; the request is said once it listens. Elsewhere it behaves as `'off'`
  ([below](#telling-the-person-from-the-reading)). On real devices a voice often does not stop a
  reading with it: offer it as an experiment, with the stop button beside it.
- `'confirmed'`, for headphones: the microphone stays open, sound alone stops nothing, recognized
  words stop the reading, and words of the sentences being read are taken for its echo and dropped
  (at least half of them found there, in any form; "stop" only where that word is being read). An
  echo that the recognizer turns into other words cannot be told from the person's.
- `'instant'`, for headphones: the voice stops as soon as the person speaks for `bargeInMs`.

Where the microphone hears the loudspeaker with nothing to take it out, as on a phone without
headphones, a host says so with `bargeInBlocked`: the next reading is as with `'off'`, the snapshot
has `bargeInUnavailable: 'speaker'`, and the screen says that a voice cannot stop it here.

```ts
import { createBrowserVoiceDetector, createVoiceTurns } from '@dudko.dev/agent-web-ui/voice-session'

const detector = createBrowserVoiceDetector()
const turns = createVoiceTurns({
  chat, // createAgentController(...)
  input: { detector, record: detector.record },
  transcribe: (audio, options) => myStt(audio.blob, options),
  synthesize: (text, options) => myTts(text, options), // or `speak`, a browser voice
})

button.onclick = () => turns.start() // from the tap
```

| Option | Default | What |
| --- | --- | --- |
| `countdownMs` | 2000 | between the end of a phrase and sending it (`cancel`, `sendNow`) |
| `bargeIn` | `'off'` | what the person's voice does to a reading: nothing, `'auto'` (experimental), `'confirmed'`, `'instant'` |
| `bargeInBlocked` | | asked as each reading begins: `true` where nobody can be heard over it here |
| `echoGate` | | with `'auto'`: `strikes` (2), `duckVolume` (0.25; keep it at 0.5 or lower, or the microphone cannot be seen to follow it), `decodeReference` (Web Audio), `onDeviceChange` (the browser's `devicechange`) and the gate's thresholds (below) |
| `echoTailMs` | 600 | how long a reading's tail may be heard after it (`VOICE_TURNS_ECHO_TAIL_MS`); not used by `'auto'` while it can work |
| `fadeOutMs` | 150 | a reading stopped by the person's voice [dies away](#spoken-over) over this long |
| `autopilot` | `false` | the calls the agent asks about run without a question while it is on (`autopilotOff`) |
| `approvals` | `'voice'` | a spoken yes allows once, a spoken no declines; `'card'`: a press only |
| `words` | English | `allowPhrases`, `denyPhrases`, `stopPhrases` of the person's language (`loadVoiceWords`) |
| `silenceTimeoutMs`, `maxDurationMs` | none | switched off after this long with nothing said, or in all |
| `send` | `chat.run` | send the words another way; `false` (also later) when they did not go |

The snapshot's `status` is `off`, `opening`, `listening`, `countdown`, `working`, `asking`,
`reading` or `paused` (`pause` and `resume`: the person types). `read(id)` and
`finishReading(id?)` read an answer aloud. What a phrase means after or over a reading ("finish
reading", only "stop", a new request) and whether it is a yes or a no are asked of the chat's
decision model (`chat.decide`, a closed question); without one the phrases above decide. A spoken
word never allows "always", a skill, an app or a change of the app. The screen is kept on while it
runs where the browser can. `@dudko.dev/agent-web-react` draws it (`useVoiceTurns`).

#### Telling the person from the reading

With `bargeIn: 'auto'` an echo gate compares what the microphone hears with the audio being played,
in four speech bands (300 Hz to 3.4 kHz). It answers one question - is a person speaking over the
reading - and all the answer can do is stop the reading. While a reading sounds no recording is made,
and after it none before its echo is expected to be gone. That expectation is what it measures and
waits for: an echo later than it allows for (2.5 s, or a route that changed without a sign) can still
be recorded, as the app's own words.

- **Over a reading.** Sound well above the echo expected (or heard in the reading's own pauses) that
  lasts and has the tone of a voice turns the reading down to `duckVolume`. An echo follows it down;
  a person does not, and the reading stops. A false answer costs a stopped reading - "finish reading"
  goes on from there - and a request to say again what was not said.
- **After a reading**, ended or stopped, the turn says "Listening" once it records again
  (`snapshot.settling` until then): after the time the echo may still take, and then at a quiet
  moment. It is never less than `echoTailMs` (600 ms) and what the microphone takes to open: `auto`
  records no sooner than `'off'` would, and may record later. By the echo it is nothing where this
  reading showed that nothing comes back of what it read since its last pause of 0.7 s or more, the
  delay and a quarter of a second where what it read since that pause showed the delay (an echo seen
  at it), and 2.8 s otherwise: a short reading says nothing, nor does a short stretch after a pause,
  and a delay learned in an earlier reading, or seen before that pause, does not shorten the wait.
  The quiet is the endpointer's `silenceMs` (900 ms), or 2 s (`VOICE_TURNS_AFRESH_MS`) where your
  voice stopped the reading or something you said was not taken. Any sound like speech before it
  records starts that quiet anew, the echo's own included: over a loudspeaker it records about a
  second after the echo has died away. What is begun before it records is not taken, in whole or in
  part. It says that it did not make that out whenever your voice stopped the reading, and whenever
  it heard a voice that was not the echo (louder than it, or later than the echo can still be
  arriving, by what this reading showed and 2.8 s where it showed nothing): say it again once it
  says "Listening". A sound no louder than the echo that ends within that time cannot be told from
  it, and is dropped without a word. A pause longer than the quiet in the middle of a sentence still
  sends the rest of it by itself. 10 s after the reading (`VOICE_TURNS_SETTLE_MOST_MS`) a sound with
  no voice in it holds the recording off no longer, and it asks you to say it again only where a
  voice was heard meanwhile. A voice still going on then is not taken: it asks you to say it again
  and records from your next pause, so that a sentence is not sent from its middle; from 20 s after
  the reading a pause of `silenceMs` is enough. While a sound with the tone of a voice goes on
  without such a pause (a television, music), it does not record. A short sound now and then (a
  knock, a ticking clock) does not count as a voice, nor does sound with no tone of one, where the
  detector tells: a whisper in that time is dropped without a word, and one still going on at 10 s
  can be taken from its middle. A "yes" or "no" said to a request for approval before it records is
  not taken either: say it again.
- **Before anything is a voice** the gate has to know either how late the reading comes back (up to
  600 ms) and how loud, or that nothing comes back at all, shown by a microphone that stayed quiet
  while half a second of the reading and the 2.5 s after it (the latest a loudspeaker is taken to be)
  went by; digital silence, as a closed microphone gives, shows nothing. Until then, about the first
  three seconds of each reading in headphones, your voice does not stop it.
- **A strike** is a reading turned down after which the microphone followed the volume down: it was
  the reading, not a person. `strikes` (2), forgotten after three readings without one, close the
  microphone over readings for the rest of the session: the snapshot says `bargeInFallback`, and from
  then on, the reading going on included, it behaves as `'off'`: the microphone opens
  `echoTailMs` after a reading, so a loudspeaker later than that can be heard at the start of your
  turn. Stopping a reading and saying nothing is never a strike. A short sound of yours that ends while the
  reading is turned down can be taken for one. A stop that something else caused (a noise, an echo
  the gate took for a person) is not counted: where readings stop by themselves, set `bargeIn` to
  `'off'`.
- **Another way for the sound** (a loudspeaker, headphones or microphone taken into or out of use):
  where `echoGate.onDeviceChange` tells of it, in a browser by itself, what was learned of the echo
  is let go.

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
as with `'off'`.

`'auto'` is exactly `'off'`, and the snapshot says why in `bargeInUnavailable`, where there is
nothing to compare with or nothing to turn down:

- `'reference'`: the reading has no samples (`speak`, a browser or system voice; audio that cannot
  be decoded), or the detector tells no speech bands (`VoiceFrame.bands`, as the built-in one does);
- `'volume'`: the volume of what is played cannot be set (a browser on iOS).

A voice much quieter than the echo, or little louder than it, does not stop it: the stop button
does. Another voice in the room, a television or a loud knock that goes on can stop it. This has
been measured on made signals, not on every device: an echo canceller or an automatic gain that
does not follow the volume could still pass an echo for a voice.

`createEchoGate(options)` is the judge: no DOM and no clock, fed one frame at a time with the
microphone's and the reference's mean square in `ECHO_GATE_BANDS_HZ` (`createBandMeter`,
`bandFrames`), it answers `'echo'`, `'silence'` or `'voice'`. Its thresholds are exported constants (`ECHO_GATE_*`), most of them also options of `echoGate` with
that default; the ones worth changing:

| Option | Default | What |
| --- | --- | --- |
| `marginDb` | 6 | a voice is this far above the echo expected |
| `louderBands` | 2 | in this many of the four bands at least |
| `sustainMs`, `voicedMs` | 200, 60 | for this long, of which this much has the tone of a voice |
| `holdMs` | 400 | once a voice, it stays one over pauses this long |
| `minDb`, `noiseMarginDb` | -55, 9 | and never quieter than this, nor than this far above the room's noise |
| `maxLagMs` | 600 | the latest echo it accounts for |
| `longestDelayMs` | 2500 | the latest echo there can be: how long a quiet microphone is needed to say there is none |
| `learnMs` | 400 | how much of the echo must be heard before anything louder may be a voice |

### The speech detector

`createBrowserVoiceDetector()` is a `VoiceActivityDetector` with no model and no dependency: the
loudness of the microphone against the room's own noise, measured in an AudioWorklet, with echo
cancellation on. It hears speech, not who speaks; where that is not enough give your own detector
(Silero, say). `record` records the same microphone, so there is one `getUserMedia`.

| Option | Default | What |
| --- | --- | --- |
| `thresholdDb` | 10 | speech is this much louder than the noise |
| `minDb` | -55 | below this nothing is speech (dBFS) |
| `getStream` | the device's microphone | its tracks are stopped at the end |
| `workletUrl` | a `blob:` URL | where your page serves `VOICE_DETECTOR_WORKLET` |

A Content-Security-Policy with no `blob:` in `script-src` refuses the worklet (`worker-src` does
not cover worklets): serve the text of `VOICE_DETECTOR_WORKLET` as a script of your own and give
`workletUrl`. While the detector is paused the worklet posts nothing; where you serve a copy, take
the text of this version.

### Which way to talk

`voiceWays({ googleKey, openaiKey, speechToText, textToSpeech, duplex, pricePerMinute })` returns
the ways that can work with what a host has, and the `default`: Gemini Live with a Google key, else
OpenAI Realtime with an OpenAI key, else the chain. `duplex: true` adds the Gemini duplex model as
the last way; it is never the default. `pricePerMinute` is your own number, if you show one: it is
passed through for your screen, and the library has none of its own.

## The pipeline definition format

`@dudko.dev/agent-web-ui/pipeline-format` is the JSON a pipeline is STORED and SHARED as: what an
editor saves and an executor (a server that runs pipelines, such as
[`examples/pipelines`](https://github.com/dudko-dev/agents/tree/main/examples/pipelines)) reads. It
wraps the engine's definition - the `PipelineDefinition` of both cores, which stays the source of
truth for execution, and what the React package's `PipelineEditor` edits - with what a stored
document needs: a format and a schema version, a stable `name`, required edge ids, and the names of
the secrets a node may use. It imports nothing, so the same module runs in a page, a Worker and
Node.

```ts
import {
  validatePipelineDocument,
  documentToDefinition,
  definitionToDocument,
  unresolvedReferences,
  pipelineDocumentJsonSchema,
} from '@dudko.dev/agent-web-ui/pipeline-format'

const v = validatePipelineDocument(json) // every issue at once: { path: '/nodes/0/id', code, message }
if (v.ok) {
  const definition = documentToDefinition(v.document) // what the engine runs / the editor edits
  const missing = unresolvedReferences(v.document, { tools: ['word_count'], models: () => true })
}
const doc = definitionToDocument(editedDefinition, { base: loadedDocument }) // an editor's save
```

- `format: "agent-pipeline"`, `schemaVersion: 1` - a newer version is refused, never guessed at.
- **Conditions are data** (`always`, `contains`, `matches`, `route`, `otherwise`), as the engine's.
- **References by name only**: `model`, `tools`, `mcpServers`, `skills`, `secrets` per node, and
  `{ "$secret": "NAME" }` anywhere in a node's `settings`. `pipelineReferences` lists them with
  their paths; `unresolvedReferences(doc, resolvers)` says which an executor cannot resolve (a
  kind the resolvers do not mention resolves nothing).
- **No secret values**: a string that looks like a key or a token (`secretKindOf`: provider key
  shapes, private keys, JWTs, bearer and basic credentials, `password=...`, long random runs) and
  any value under a secret-sounding settings key (`apiKey`, `token`, `password`, ...) is an issue
  (`secret_value`) - which names the kind, never the value. The scan is linear and bounded.
- `pipelineDocumentJsonSchema` (draft 2020-12, `$id` `urn:dudko-dev:agent-pipeline:1`) describes
  the shape for other tools; the validator is the full check. The engine's own rules (the
  `otherwise` rule, a pattern's size, ...) are the core's `validatePipeline`, run on
  `documentToDefinition(doc)`.
- `definitionToDocument(def, { base })` keeps from the loaded document what the engine has no field
  for (the name, the description, each node's secrets); `documentToDefinition` copies only what the
  engine reads. A document round-trips through both unchanged.
- **A node's agent settings** are `settings.agent` - how that node's agent runs, for whoever builds
  it (Pipeline Studio applies them in the page): `maxOutputTokens` (the output cap of one model
  call of its steps and its answer - a file it writes goes into one call, so this bounds the largest
  file it writes at once; `0` = no cap), `maxSteps` (model rounds within one step of its plan),
  `thinking` (`off` | `low` | `medium` | `high` | `xhigh` | `max`; `xhigh` and `max` came later
  within schema version 1, so an older executor refuses them), `temperature` (0-2), `planning` (`false` = the node's agent runs
  without a planner - the cores' `planning: false`: one step that is the whole task; `true` = a
  plan first), `synthesize` (`false` = no separate final answer - the cores' `synthesize: false`:
  what the node's steps said is its output). Absent = the runner's
  defaults; a value of the wrong kind or out of range is an issue (`range`, `enum`, `type`,
  `unknown_property` at `/nodes/<i>/settings/agent/...`). `nodeAgentSettingsOf(settings)` reads the
  valid fields, `withNodeAgentSettings(settings, agent)` writes them back (the other keys kept),
  `NODE_AGENT_SETTINGS_LIMITS` holds the bounds.
- `pipelineDocumentsEqual(a, b)` is an editor's "unsaved changes" check: the same pipeline whatever
  the order of keys, a `title` equal to the `name` or an edge's default id
  (`canonicalPipelineDocument(doc)` is the document as an editor would save it back). Compare with
  it, not with `JSON.stringify` - a version stored by hand or by another tool would always look
  changed.
- **Handing a document to another page of the same origin** (an app's "Open in Studio"):
  `newStudioHandoffId()` (a UUID), `writeStudioHandoffById(storage, id, document, now)` - one slot
  per handoff in the storage you pass (`localStorage`), validated (a secret value refused), at most
  `STUDIO_HANDOFF_MAX_CHARS`, stale slots of earlier handoffs cleared - and, on the page that
  opens (with the id in its address), `takeStudioHandoffById(storage, id, now)`: that slot only,
  read and removed, `undefined` when it is empty, older than `STUDIO_HANDOFF_MAX_AGE_MS` (10
  minutes), not JSON or not valid. Only a lower-case UUID names a slot (`isStudioHandoffId`,
  `studioHandoffKey`). The first version's single slot (`writeStudioHandoff` /
  `takeStudioHandoff`, `STUDIO_HANDOFF_KEY`) is still read.

## Motion

Soft motion is built into `styles.css` and on by default - the side panels slide in and out, menus,
dialogs, consent and question cards and notices ease in, a message of a turn just begun rises in,
the steps of the answer being written settle in, disclosures unfold by height (and close at once), and a saved
chat being read shows a placeholder (never the empty state) and fades in. Only `transform` and
`opacity` move (and a disclosure's height, by the browser: nothing is measured by script), and
nothing that is on the screen at the first paint animates.

| `data-awr-motion` on the chat's root | |
| --- | --- |
| absent / `auto` (default) | Soft motion; a short fade with no movement when the device asks for reduced motion (`prefers-reduced-motion: reduce`) |
| `reduced` | That fade, always: nothing travels |
| `none` | Nothing moves: every duration 0 |

A binding sets it from its option (`<AgentChat motion>`, `<dd-agent-chat motion>`); a front end of
your own puts it on its `.awr-chat` / `.awr-theme` element. The pure half is exported:
`AgentMotion`, `AGENT_MOTIONS`, `agentMotionOf` (an attribute's text, any case), `motionAttribute`
(the attribute for a motion - none for `auto`), `enteringMessageIds` (which messages arrive live
and may rise in: never the first drawing, a saved chat opened or a transcript replaced) and
`exitDurationMs` (how long a closing element's animation runs, from its computed style - 0 means
remove it now).

| Token | Default | |
| --- | --- | --- |
| `--awr-motion-duration-fast` / `-base` / `-slow` | 150 / 220 / 320 ms | Small parts (menus, rows), cards and panels, sheets |
| `--awr-motion-duration-exit` | 160 ms | What leaves goes faster than it came |
| `--awr-motion-ease-out` / `-ease-in-out` / `-ease-in` | `cubic-bezier(…)` | Entering, opening / closing, leaving |
| `--awr-motion-rise` / `-shift` / `-sheet` | 6px / 16px / 100% | How far a card rises, a wide side panel shifts, a narrow one slides |
| `--awr-motion-scale` | 0.97 | A menu or a dialog grows from |

Durations of 0 turn motion off the same way `none` does; distances of 0 make it `reduced`.

## Density

| Token | Default | |
| --- | --- | --- |
| `--awr-density` | `1` | Multiplies the chat's spacing: the paddings and gaps of its header, transcript, answers, activity, consent and question cards, footer and message box. `0.75` is compact, `1.25` roomy; text, icons and controls keep their size |

Set it like any token (`.awr-chat { --awr-density: 0.75; }`, `dd-agent-chat { --awr-density: 0.75; }`).
A part drawn outside `.awr-chat` / `.awr-theme` spaces itself as at `1`.

## Skins

How to style the chat as a whole - the tokens, a palette per scheme, type, motion, parts:
[Styling the chat](docs/styling.md) (the same for
every front end).

A skin is the chat's look as a whole, switched at run time: `data-awr-skin` on the chat's root.

| `data-awr-skin` on the chat's root | |
| --- | --- |
| absent / `default` | The look above |
| `glass` | Liquid glass: translucent surfaces that blur what is behind them, over a soft backdrop |
| any other name | Yours: your CSS brings its rules (below) |

A binding sets it from its option (`<AgentChat skin>`, `<dd-agent-chat skin>`), and changing it
re-styles the chat in place - nothing is rebuilt or reloaded. A front end of your own puts it on
its `.awr-chat` / `.awr-theme` element. The pure half is exported: `AgentSkin`, `AGENT_SKINS`,
`agentSkinOf` (an attribute's text as a skin: trimmed, lower-cased, letters, digits and dashes;
anything else is no skin), `skinAttribute` (the attribute for a skin - none for `default`), and the
contrast maths a translucent skin is held to: `parseCssColor`, `compositeOver`,
`relativeLuminance`, `contrastRatio`, `worstCaseContrast` (text over a stack of fills, composited
over a stack of fills), `WCAG_AA_TEXT`.

**Glass.** The header, the message box, the side panels, menus, dialogs and the consent /
question cards turn translucent (`backdrop-filter: blur() saturate()`), with a specular edge (an
inset highlight) and a soft shadow, over a soft backdrop behind the chat; light and dark, by the
theme. It is held to:

- **Clear and readable.** The main surface lets half of the backdrop through (60% opacity or
  less), and every text colour of the skin over every fill of the skin, composited
  over every part of the skin's own backdrop (its canvas and tints), is WCAG AA (4.5:1). A host that puts its own
  picture behind the chat (`--awr-glass-backdrop`) checks the contrast over that picture itself, or
  raises the fills.
- **One layer of blur.** A glass surface inside another one is not blurred (it gets a stronger
  fill instead): phones pay for every blurred layer. The header and the message box carry their
  glass on a `::before` - a `backdrop-filter` on them would become the containing block of the
  fixed menus inside. Their menus lie over the transcript, so they are solid.
- **Opaque where it should be.** Without `backdrop-filter` (`@supports`) the surfaces are solid;
  with `prefers-reduced-transparency: reduce` everything is opaque and the backdrop a plain colour;
  with `prefers-contrast: more` the same, every surface's edge drawn; with forced colours, the
  system's colours and no blur.

| Token | Default | |
| --- | --- | --- |
| `--awr-glass-backdrop` | two soft radial tints over `--awr-glass-canvas` | What is behind the chat - your page's picture, or `transparent` to show the page |
| `--awr-glass-blur` / `--awr-glass-saturate` | 22px / 180% | The blur of what is behind a surface |
| `--awr-glass-fill` / `--awr-glass-fill-strong` | white 50% / 70% (dark: 45% / 68%) | A surface; one inside another |
| `--awr-glass-solid` | an opaque tint | A surface where glass is off |
| `--awr-glass-highlight` / `--awr-glass-edge` | | The specular top edge, the 1px rim |
| `--awr-glass-depth` | a soft shadow | Under a lifted surface |
| `--awr-glass-fg`, `-muted`, `-accent`, `-danger`, `-warn`, `-ok`, … | | The text colours, chosen for the contrast above |

Set them on `.awr-chat` like any token (on `<dd-agent-chat>` itself in a shadow root). A theme of
your own that sets the chat's tokens (`--awr-bg`, `--awr-fg`, …) on `.awr-chat` at a class's
weight is later than the skin and wins over it - scope it to the default look so a skin brings its
own palette: `:where(.awr-chat):where(:not([data-awr-skin])) { --awr-bg: … }` (what the demo does). Keep a
translucent fill at least as opaque as the default, or check your colours with
`worstCaseContrast`.

**A skin of your own** is a block of `--awr-*` token overrides - and, if you want, a few rules for
its surfaces - under `[data-awr-skin='<name>']`, light and dark:

```css
/* Tokens: on the chat's root, a class's weight - after the theme's, so they win. */
.awr-chat[data-awr-skin='paper'] {
  --awr-bg: #fbf7ef;
  --awr-subtle: #f3ecdf;
  --awr-assistant-bg: #f3ecdf;
  --awr-border: #e4d9c5;
  --awr-accent: #8a4b16;
  --awr-radius: 4px;
  --awr-font: Georgia, serif;
}
@media (prefers-color-scheme: dark) {
  .awr-chat[data-awr-skin='paper']:not([data-awr-theme='light']) {
    --awr-bg: #1f1b16;
    --awr-subtle: #2a241d;
    --awr-assistant-bg: #2a241d;
    --awr-border: #3b3328;
    --awr-accent: #e0a96d;
  }
}
.awr-chat[data-awr-skin='paper'][data-awr-theme='dark'] {
  /* the same dark values */
}
/* A surface rule: under the skin's attribute, so the default look is untouched. */
.awr-chat[data-awr-skin='paper'] .awr-composer2 {
  box-shadow: 0 1px 0 var(--awr-border);
}
```

```tsx
<AgentChat skin="paper" />
```

`<dd-agent-chat skin="paper">` draws the chat in a shadow root, where the page's rules reach only
the element: set the tokens on it - `dd-agent-chat[skin='paper'] { --awr-bg: #fbf7ef; … }` (or
`dd-agent-chat:state(skin-paper)`, the state it carries) - and they reach every part of the chat.

## Presets

A whole look in one value: `CHAT_PRESETS` - seven presets (`graphite`, `paper`, `liquid`, `frost`,
`terminal`, `contrast`, `orchid`), each `{ id, name, mood, skin, theme, tokens }`: the scheme and
skin to set on the chat and the `--awr-*` tokens that differ from the defaults, every text colour
at WCAG AA over every surface it sits on. `chatPresetOf(id)` finds one; `chatPresetCss(preset,
selector?)` writes it as one CSS rule (on `dd-agent-chat` by default; `.awr-chat[data-awr-theme]`
for `<AgentChat>` or a front end of your own, after the chat's sheet). They are what the docs'
configurator and the "Presets" of [Styling the chat](docs/styling.md) show.

The components take one by its id: `<AgentChat preset="paper" />`, `<dd-agent-chat preset="paper">`.
`styles.css` carries every preset's tokens (its "Presets" section, last in the sheet), drawn by
`data-awr-preset` on the chat's root - on a front end of your own set it there beside the preset's
`data-awr-theme` / `data-awr-skin`. A preset is a base: a host's own rule on `.awr-chat` after the
sheet, or its inline style, wins over its tokens. `ChatPresetId` / `CHAT_PRESET_IDS` are the ids,
`chatPresetIdOf(value)` reads one from a prop or an attribute (any other value: `undefined`), and
`chatPresetLook(preset, { theme, skin })` is the theme and skin the chat draws - what the host set
explicitly, else the preset's, else the defaults.

```ts
import { chatPresetIdOf, chatPresetLook, chatPresetOf } from '@dudko.dev/agent-web-ui'

const id = chatPresetIdOf('paper') // 'paper'
const { theme, skin } = chatPresetLook(chatPresetOf(id!), {}) // 'light', 'default'
root.dataset.awrPreset = id
```

Without the attribute, `chatPresetCss` writes a preset as a rule of your own:

```ts
import { chatPresetCss, chatPresetOf } from '@dudko.dev/agent-web-ui'

const paper = chatPresetOf('paper')!
const style = document.createElement('style')
style.textContent = chatPresetCss(paper, '.awr-chat[data-awr-theme]')
document.head.append(style)
// <AgentChat theme={paper.theme} skin={paper.skin} />
```

## Labels

`defaultLabels` is every string the chat shows; counted phrases are functions so that languages
with several plural forms can say them. `mergeLabels(defaultLabels, overrides)` merges the nested
groups key by key. The React package's `<AgentLabelsProvider>` / `useLabels` are this object in a
React context; a web component or a Vue plugin can do the same with its own mechanism.

## Markdown

`./markdown` turns a model's Markdown into a small tree - blocks (`p`, `h`, `code`, `quote`, `hr`,
`list`, `table`) of inline runs (`text`, `br`, `code`, `strong`, `em`, `del`, `link`, `file`) - that
a renderer of any front end draws as elements, never as HTML. The React package's `<Markdown>`
(`@dudko.dev/agent-web-react/markdown`) is one; a web component or a Vue / Svelte component draws
the same tree the same way.

```ts
import {
  parseMarkdownCached, // a finished text (cached by its text)
  parseMarkdownStreaming, // a text still being written, given the parse of what it was before
  emptyMarkdownStream,
  markdownCellIsLong,
  type MarkdownBlock,
} from '@dudko.dev/agent-web-ui/markdown'

let stream = emptyMarkdownStream()
const blocksOf = (text: string, pending: boolean): MarkdownBlock[] =>
  pending ? (stream = parseMarkdownStreaming(stream, text)).blocks : parseMarkdownCached(text)
```

What it reads: paragraphs with their line breaks, headings, lists (nested, at most 9 levels;
bulleted and numbered items mixed under one item are one list, of the first one's kind),
fenced code (at any indentation), quotes, rules, GFM tables (at most 64 columns),
`**bold**`, `*italic*`, `~~struck~~`, `` `code` ``, links and bare `http(s)` URLs. While an answer
is written (`parseMarkdownStreaming`) nothing already drawn changes its kind or gets shorter: the last line
waits while it is only markers, emphasis open at the end is drawn closed, a link is its words
until its address is whole, and the finished blocks are kept as the same objects.

It is a security boundary for a host - the text is the model's:

- **Raw HTML is text**: `<script>`, `<img onerror>`, entities - the characters as written. There is
  no node that is markup or carries an attribute.
- **A link only to `http(s)` or `mailto`** (`safeHref`): anything else - `javascript:`, `data:`,
  `vbscript:`, `file:`, `//host`, a relative address, and their obfuscated forms (entities, which
  are never decoded, percent-encoding, blanks inside, case) - stays text.
- **A link to a workspace file** is `{ t: 'file', path }` only when its destination,
  percent-decoded first, is a workspace path by `workspacePathOf` (absolute, no `..` / `.` /
  empty segment, no `//host`, no backslash or control character) - `%2e%2e`, `%2F%2Fhost`, `%5C`
  are refused; a whole code span that is one carries `path`. A renderer draws it as a control that
  opens the file in the page, never as `<a href>`. A link's words hold no link of their own.
- **No picture** is loaded from an answer: `![a](…)` is its `!` and a link (or a file link).
- **A link allowlist**, for a chat that should link only to its own sites (opt-in, a renderer's
  `linkAllowed`): `linkHostAllowed(href, hosts)` / `linkPolicyOf(hosts)` - each entry `host` or
  `host/path`; `http(s)` only, the host exactly (no subdomain, no look-alike), no user, password or
  port, a path entry a prefix by whole segments after the URL parser's normalisation.
  `parseLinkHosts(attribute)` reads a list separated by blanks or commas; a malformed entry empties
  it (no link kept - never every link).
- **Linear on any text**: one pass for code spans, lookups for brackets and destinations, one
  opener stack per kind of emphasis, list nesting bounded - long runs of `*`, `_`, `[`, backticks,
  `>`, `|` or ever-deeper lists cost what plain text does.

## In your language

The chat's labels come translated into 33 languages - the same 33 as the app at
https://agent.dudko.dev/app/, whose translations they are:

`en`, `ru`, `uk`, `be`, `pl`, `cs`, `sk`, `hr`, `sr`, `sr-Latn`, `bg`, `ro`, `hu`, `de`, `fr`, `it`,
`es`, `pt`, `nl`, `da`, `sv`, `nb`, `fi`, `el`, `sq`, `ca`, `tr`, `es-419`, `pt-BR`, `fr-CA`, `ht`,
`qu`, `gn`.

```ts
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'
import { defaultLabels, mergeLabels } from '@dudko.dev/agent-web-ui'

const labels = mergeLabels(defaultLabels, await loadAgentLabels(navigator.language))
```

- **One language, one file.** Each language is an entry of its own
  (`@dudko.dev/agent-web-ui/locales/<tag>`), and `loadAgentLabels` loads it with a literal
  `import()`, so a bundler makes a chunk of each: a page in Russian downloads Russian only (about
  27 KB, 7 KB gzipped), plus the builder every language shares (5 KB gzipped). The variants carry their
  base too: `es-419` is Spanish with the words of the Americas, `fr-CA` French with Québec's
  punctuation, `sr-Latn` the Cyrillic catalog transliterated letter for letter. To have one
  language in your main bundle instead, import it: `import { labels } from
  '@dudko.dev/agent-web-ui/locales/de'`.
- **Which language.** `loadAgentLabels(tag)` takes any BCP 47 tag: the exact tag (`pt-BR`), then its
  language and script (`sr-Latn-RS` → `sr-Latn`), then its language (`de-AT` → `de`, `es-MX` →
  `es`, `no` → `nb`), then English - also for a tag that is not one. `agentLabelLocaleOf(tag)`
  tells which it picks; `AGENT_LABEL_LOCALES` is the list. Choosing `es-419` for `es-MX` is the
  host's call: pass the tag you mean.
- **What is not translated stays English.** The labels are an `AgentLabelsOverride`: the chat's
  strings the app shows. What they do not cover (a few parts of `AgentLabels` the app does
  not mount, and `emptyState`, which is the host's own words) falls back to `defaultLabels` once
  merged.
- **Plurals and numbers** are the language's own: a counted phrase picks its form with
  `Intl.PluralRules(tag)` (Russian: 1 шаг, 2 шага, 5 шагов, 21 шаг) and writes its number with
  `Intl.NumberFormat(tag)` (1 234 in Russian, 1.234 in German); sizes and token counts are
  `Intl.NumberFormat`'s units and compact form. No library.
- **Your own wording or language.** `labelsFromCatalog(tag, catalog)` builds the labels from a
  catalog of the same keys (`AgentLabelCatalog`; plural entries as `{ one, few, many, other }` -
  the categories of the language - with `{count}`): take a language's `catalog`, change what you
  like, or translate English's. The keys it does not read (`AgentLabelMoreKey`: words of parts
  the Flutter package draws from the same catalogs) are optional in your catalog.
- **Machine translations:** `ht` (Kreyòl ayisyen), `qu` (Runa Simi) and `gn` (Avañe'ẽ) - the app
  marks them so. Corrections are welcome. The other 30 are reviewed.

### The words of a voice conversation

What a conversation by voice says aloud and listens for (`words` of `createVoiceChat`) is translated
too, in files apart from the labels: a page that never talks downloads none of them.

```ts
import { loadVoiceWords } from '@dudko.dev/agent-web-ui/locales/voice'

const voice = createVoiceChat({ ...options, words: await loadVoiceWords(navigator.language) })
```

- **The commands** are lists of what a person says to stop (`stopPhrases`), to take a request back
  (`takeBackPhrases`) and to switch autopilot off (`autopilotOffPhrases`), each also with the
  language's "please" before or after it. "Stop" in English is heard in every language. No phrase
  is in both of the first two lists, and what answers a question ("yes", "it doesn't matter",
  "that's enough") is in none.
- **Case and punctuation do not matter.** Accents count, since they tell words apart ("annule" is a
  command, "annulé" is not), but words written without any are also found without them: "zrus to" is
  "Zruš to!", and "ё" is "е". The options of a question are matched in the same way. A phrase of your own in a
  script without spaces (Japanese, Chinese, Thai) is found with or without them.
- **Your own wording.** Change the words you like, `{ ...words, stopPhrases: [...] }`, or build all
  of them from a catalog: `voiceWordsFromCatalog({ ...catalog, onIt: '...' })`, where `catalog` is
  that of `@dudko.dev/agent-web-ui/locales/voice/<tag>`.
- **Not reviewed by native speakers yet:** the sentences about background tasks and the lists of
  commands, in every language but English. `ht`, `qu` and `gn` are machine-made as a whole.

## Security boundaries

Seven parts of this package are security boundaries.

- **The sandboxed frame** (`buildSandboxedDocument`, `sandboxedCsp`, `sandboxTokens`): untrusted
  HTML goes into `<iframe sandbox>` WITHOUT `allow-same-origin`, under a policy with no network
  source, framed by a document of ours whose `frame-src 'none'` is what stops it navigating itself.
  Never render a workspace file by `blob:` / `data:` URL or as markup.
- **The MCP Apps frame** (`./mcp-app`): the app's policy from its resource's declared origins ONLY
  (frames, workers and `<base>` never granted; `'wasm-unsafe-eval'` always, `'unsafe-eval'` never),
  one inner `sandbox="allow-scripts"` frame, and `McpAppBridge` - an allow-list of methods, their
  parameters checked, nothing but `ping` before `ui/initialize`.
- **The sandbox page** (`./mcp-app-sandbox`, for a server): an app on an origin of its own. It
  binds to the first ancestor on an allowed host that sends `sandbox-resource-ready`, once, relays
  to exact origins only, and ignores a `sandbox`, `csp` or `permissions` the host sends: the
  header is the policy, and `frame-ancestors` names the hosts.
- **The Markdown parser** (`./markdown`): raw HTML is text, links only to `http(s)` / `mailto`, a
  file link only to a workspace path (decoded first), no picture, linear on any text - see
  [Markdown](#markdown).
- **Approvals by voice** (`./voice-session`): which spoken "yes" is accepted - see
  [Approvals by voice](#approvals-by-voice).
- **The key of a realtime transport** (`./voice-session`): in no event, error or log line - see
  [The Gemini Live transport](#the-gemini-live-transport),
  [The OpenAI Realtime transport](#the-openai-realtime-transport) and
  [The Gemini duplex transport](#the-gemini-duplex-transport).
- **The key for ElevenLabs** (`./voice-session`): sent to ElevenLabs' own hosts only, along no
  redirect, and in no event or error - see
  [ElevenLabs in the chained transport](#elevenlabs-in-the-chained-transport).

```ts
// A Cloudflare Worker serving the sandbox page
import { mcpAppSandboxResponse } from '@dudko.dev/agent-web-ui/mcp-app-sandbox'

export default {
  fetch: (request: Request, env: { HOSTS?: string }) =>
    mcpAppSandboxResponse(request, { path: '/sandbox/v1', hosts: env.HOSTS }),
}
```

How an app runs and what the two modes trade: the React package's
[docs/chat.md](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-react/docs/chat.md#an-app-on-an-origin-of-its-own).

## Who uses it

- [`@dudko.dev/agent-web-react`](https://github.com/dudko-dev/agents/blob/main/packages/agent-web-react/README.md) - the hook, the context and the components; it
  imports this package (one copy on a page) and re-exports its names, and ships its stylesheets at
  `@dudko.dev/agent-web-react/styles.css` and `/pipeline.css`, copied from here.
- [`apps/app`](https://github.com/dudko-dev/agents/tree/main/apps/app) and
  [`apps/demo`](https://github.com/dudko-dev/agents/tree/main/apps/demo) draw their answers'
  Markdown with `./markdown`, through the React package's `<Markdown>`.
- [`apps/app-sandbox`](https://github.com/dudko-dev/agents/tree/main/apps/app-sandbox) - the demo's
  and the app's MCP Apps sandbox page on Cloudflare, `./mcp-app-sandbox` and nothing else.
- [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/): the React chat as a web
  component, with React bundled inside, for a page that has none.
- [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/),
  [`-angular`](https://agent.dudko.dev/docs/angular/) and
  [`-svelte`](https://agent.dudko.dev/docs/svelte/): thin bindings of `./controller`, no React.

## License

MIT © Siarhei Dudko
