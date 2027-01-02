# Unreleased

### :tada: Enhancements
- `<VoiceScreen>` does not invite the person to speak over a reading where `voiceInterrupts` is false
- `useVoiceTurns({ bargeIn: 'auto' })`: the start dialog and the face say that the person's voice stops a reading and that the request is said after (`turns.leadAutoBargeIn`, `turns.hintReadingStop`), that it is not listening yet just after a reading (`turns.settling`, `turns.hintSettling`), and when the mode gave that up for the session (`turns.hintReadingFallback`)
- The face says when the person's voice cannot stop a reading here (`turns.hintReadingNoVoice`)
- `useAgent().setChatLanguage`; Listen and "Finish reading" speak a message in the language it was written in (`ChatMessage.lang`)
- `<VoiceStartDialog>` says under a way with the id `gemini-duplex` that every connected minute is
  billed, silence too, and that it costs much more than an ordinary live conversation
  (`voice.duplexBilling`), above the host's own note.

# 1.17.0 / 2027-01-01

### :tada: Enhancements
- `useVoiceChat({ microphoneHelp })`, `useVoiceTurns({ microphoneHelp })`, `<VoiceScreen microphoneHelp>`, `<VoiceBar microphoneHelp>` (`VoiceMicrophoneHelp`, `./voice`): the way to the microphone's permission where the page cannot show the prompt (an extension's side panel). Shown only when access was refused: a button on the conversation's failure, and in the line that says why turn by turn stopped

# 1.16.0 / 2027-01-01

### :tada: Enhancements
- `useVoiceTurns({ bargeIn })`: what the person's voice does to a reading, said by the start dialog and handed to `create` as `choice.bargeIn`. `<VoiceStartDialog headphones>`: whether the note about headphones is shown

### :bug: Fixes
- `VoiceStartDialog` takes the focus itself as it opens, so nothing in it is ringed before the person has moved

# 1.15.0 / 2026-12-31

### :tada: Enhancements
- **Voice turn by turn**: `useVoiceTurns` (`./voice`) for `<AgentChat voiceTurns>`. The waveform button, the message box as the mode's face (bars, flowing lines or dots by whose turn it is), "read up to here" and "Finish reading" in the transcript, the header's indicator and the dialogs; each part can be hidden or replaced
- `<VoiceTasks>`: a task that did not do all that was asked has its own icon and state ("not done"), and a task's whole result opens under its row (needs `VoiceChatTask.unfinished` and `result` of the next `@dudko.dev/agent-web-ui`)

### :boom: Changes
- The composer no longer records a voice message: the `voiceMessage` option is gone, and the waveform button switches voice turn by turn on. `useAudioRecorder` and `startRecording` stay

# 1.14.0 / 2026-12-31

### :tada: Enhancements
- `<VoiceStartDialog>` puts its words in `.awr-voicedialog__text`, which scrolls over the buttons and says on `.awr-voicedialog__in` (`data-more`) that there is more
- `useAgent` also returns its `agentController`, for what drives the same chat beside the component (`createVoiceChat`); `<AgentChat>` leaves out of the transcript the consent card its `voice` view asks about (`AgentChatVoiceParts.approvalId`), and `<VoiceApproval>` draws an `approval.auto` as a card with one button
- **The screen of a conversation by voice**, `./voice`: `useVoiceChat` for `<AgentChat voice>` (a button in the message box - in Send's place while it is empty; in its toolbar or the header by `buttonPlace` - and the `/voice` command; the header's indicator, the bar in the message box's place, the screen on a narrow or low chat, the start dialog) and its parts, with `renderTasks` for a list of your own (also after the conversation). The assistant is named, and `overheard` words have a "Send" (`onSendOverheard`). Off unless passed, and not in the main entry (needs `./voice-session` of the next `@dudko.dev/agent-web-ui`)
- **The background tasks of a conversation by voice**: `useVoiceChat({ tasks, onStopTask })` shows a list beside the conversation, on its screen and after it (`VoiceTasks`, `./voice`): the state of each in words, the steps, Stop, what waits for the person first. The card of a request names its task. What a row cannot show (a question, a request about a site or a skill, a card with no room) brings the chat into view. A chat deleted in another tab ends its tasks, as a delete here does (`useChatHistory`). `VoiceApproval` takes `spoken={false}` for a request no words answer
- A message box microphone that is put away (dictation, a voice message) stops
- **Several chats answered at once:** `useAgent` takes `backgroundRuns` and gives `chats`, `runRefusal`, `stopChat`, `stopAll` and `followHiddenChats`. `<AgentChat>` keeps the list in use while an answer comes and marks each chat (answering, waiting for you, a new answer, failed), marks the list's button while a chat not shown waits for you, names the chat over its consent and question cards, keeps each chat's unsent message, files, voice recording and place in the transcript, offers "Stop all", and asks before it deletes a chat that is being answered. A run over a limit leaves the message in the box and says why. New props: `showChatActivity`, `renderChatActivity`, `confirmDeleteAnswering`, `showCardChat`, `showStopAll`, `showRunRefusal`, `renderRunRefusal` (on `@dudko.dev/agent-web-ui` with `backgroundRuns`)
- `useChatHistory` saves the chats answered while another is shown and gives `activity`
- `useChatHistory`'s `saveNow` saves the chats answered unseen as they are at that moment, not as they were last told
- `<AgentChat onHiddenDrafts>` (and `<AgentComposer>`) says when a chat that is not shown holds typed text or files, which only the page keeps
- The minimal `<Composer>` keeps the text when `onSubmit` returns `false`
- A run of a command, a suggestion or a button that is refused puts its words into `<AgentComposer>`'s box with the reason; a send made while the agent is built again keeps the message (`RunRefusal` `not-ready`)
- `<AgentComposer chatIds>` lets go of what was typed in a chat that was deleted; `convertFile` is told the chat its file goes into; `useChatHistory`'s `enabled` may be a function, asked at every write; `useAgent` takes `onApprovalModeChosen` and `runsHeld`
- `<DeviceModels>` disables Delete and Download while a deletion the host answered with a promise is under way
- `useAgent` takes `onRunEvent(event, run)` (each event with the run it is of) and `onRunEnd(run, outcome)` (a run is over, however it ended), for what a page keeps per run; the types `AgentRunInfo` and `AgentRunOutcome` are exported (on the next `@dudko.dev/agent-web-ui`)
- **The card for a change to a site with access set up** (the core's `egress.siteHeaders`): what is done in plain words, the host, the whole address, the body and the header names, with "Allow once", "Always on the host" and "No"; a `DELETE` is drawn as a warning, and the call's row reads as its method and address (with the labels and styles of this `@dudko.dev/agent-web-ui`)
- **The card for a site the assistant asks to read** (the core's `egress.ask`): the host and the whole address, with "Once", "Always" (that host) and "No"; `showSiteNote` hides the line saying "Always" adds the site to settings, and the row in the activity names the host
- **The assistant can change the app, with consent every time** (the core's `createHostSettings`): the consent card shows a request's `change` - your name of the setting, "Now" and "Will be", or an action's address with its host marked - with no "Always allow"; `<AgentChat hostSettings>` (and `<HostChangeNote>`) put a line with "Undo" under the answer; `<HostSettingsCard>` is the built-in "App settings" card for a settings page (`showHostChanges`, `allowUndo`)
- `useChatHistory` writes chats through `ChatSaver` of `@dudko.dev/agent-web-ui`. The hook's options and result are the same; these things it does are not: a chat is written as it is left (the screen shows another one; in a store without drafts, one still being answered with its question), turning the history off stops the saves that still wait their turn, whether a run went on in a chat is remembered for each chat, not for the last one only, and a save the store has not answered after 4 s is reported as failed (`onSaveError`) and held, so that the chat's next write goes

### :bug: Fixes
- **A double tap opens no microphone and allows nothing**: the buttons of a conversation by voice that say yes to something that has just appeared - Start, Allow, Retry, an overheard line's Send - take no pointer's press for 0.7 s (`SettledButton`, `./voice`; a keyboard is not kept waiting), and `useVoiceChat` gives the message box no way in while a conversation that failed still shows
- **The chat's header keeps its buttons in a narrow or low window**: `<UsageBadge>` draws each part of its line as an element of its own (`awr-usage__tokens`, `awr-usage__part`), so that a tight header leaves out the last ones whole (with the styles of this `@dudko.dev/agent-web-ui`). Its text and its tooltip are the same
- **A low chat keeps the header and Send on the screen**: `<AgentChat>` takes `awr-chat--short` under 430 px of its own height and `awr-chat--tiny` under 240 px (with the styles of this `@dudko.dev/agent-web-ui`)
- **The model's chip keeps its name** on a narrow bar: the other chips give way first, then the run's clock and the "/" button
- The composer's menus stay inside a notch's safe area
- `dir="auto"` on messages, Markdown answers, waiting messages and the message box

# 1.13.1 / 2026-12-29

### :bug: Fixes
- **`<ApiKeyForm>` says why a key was not saved or removed.** A store that refused left the form as if nothing had been pressed. The reason is now under the field, a key that was not saved stays in it, and one that was not removed is still shown as stored; `onChange` is called only for what happened

# 1.13.0 / 2026-12-27

### :tada: Enhancements
- **A blocked step can be said in your words**: `labels.blockedText(summary)` is drawn in place of the step's summary, which may be the raw error of the model's call (on `@dudko.dev/agent-web-ui` 1.15.0)

# 1.12.0 / 2026-12-25

### :tada: Enhancements
- `usageLine` takes the labels as its third argument

### :bug: Fixes
- **The line under an answer ("in 12k · out 456") is in the language of the labels**, not always in English
- `/think` with a level the model does not have keeps the text and says which levels there are; it emptied the box and did nothing
- Esc closes "Agents of this run" while the focus is on its button
- **An MCP app whose server connects after the chat is drawn is shown by itself.** After a reload of the page the frame read the app before its server was connected, said "The app could not be shown: the server … is not connected" and stayed so until the chat was opened again. `useMcp`, `useMcpServers` and `mcpAppsRouter(connectionOf, subscribe)` (new second argument) now tell the frames when a server connects; a server that drops and comes back leaves a running app alone. A host's own `McpAppHost` may give `isConnected` and `subscribe`

# 1.11.1 / 2026-12-25

### :bug: Fixes
- **A long chat no longer slows the streamed answer down.** `<MessageList>` drew every message again for each piece of the answer, and `<StepList>` serialised the whole input of every earlier tool call twice to show its first 140 characters. A message is now drawn again only when its object, or a prop it can use, is another one. `renderMessage` is still asked for every message and `renderToolCard` for every tool call, at every draw; the other render props count by identity - a new function draws the messages it can draw something in again, so one that closes over changing state is up to date. What one reads from outside React (a mutable object, a ref) without a new identity, and a message object changed in place, are not picked up
- **A saved turn no longer reads every saved chat.** After a save or a delete, and on a notice from another tab, `useChatHistory` reads the one chat concerned and updates its line (with a `ChatHistoryStore` whose `list`, `get` and `save` are its own; any other store is asked for `list()` as before). The whole list is read at mount, after a clear, and when the number of saved chats is not the list's
- `useVirtualFiles().upload` saves a file the browser names no type for (`.py`, `.toml`, `.log`, ...) as text when its name says so, not as base64

# 1.11.0 / 2026-12-25

### :tada: Enhancements
- **The chat is saved while it is answered.** `useChatHistory` saves the message as it is sent, and at once what is sent while the run works and what the run asks; finished steps follow at least 3 s apart (`drafts`: `false`, `true` or `{ intervalMs }`; on for a `ChatHistoryStore`, off for a store of the host's own). After a reload the turn is shown as it was, with "Interrupted before the answer was finished." (`answerInterrupted`); a message that had not reached the model is offered as not delivered, a request reads as not answered, a call with no result as not finished. The run's end, a followed run and a run that waited replace that turn, never add to it. A draft reads no list of chats and does not move `revision`; a chat deleted elsewhere while it is answered stays deleted. `isDraft` and `CHAT_DRAFT_NOTICE` are exported
- **A chat that could not be saved is said.** `useChatHistory` holds it with the store object (`unsaved`, `retrySave`, `onSaveError`), so it is there when the chat screen is opened again and in every view of the store; it tries again on the next change, once by itself after 5 s and when mounted, and a delete wins over it (also one made in another tab). A delete that fails is told too (`notDeleted`, `onDeleteError`). `<AgentChat>` shows a line above the composer with the reason, "Copy chat" and "Try again" or "Reload" (`showUnsaved`, default true). New: `forgetUnsavedChats(store)`, `watchUnsavedChats(store, listener)`
- A save that does not end no longer keeps `select` waiting for good, and a failed save is no longer written into another store when `store` changes before the chat does
- `useChatHistory` keeps the `mark` a store answers with `get` or `save` and gives it back with the next save (`ChatBase.mark`); `ChatMark` is exported
- `useChatHistory({ store })` and `<AgentChat history>` take any `ChatRecordStore` (a store of the host's own), not only a `ChatHistoryStore`; the default is unchanged. `ChatRecordStore` and `isChatRecordStore` are exported from the package. `UseChatHistoryOptions.store` and `AgentChat`'s `history` are typed as the interface (code that reads them back as a `ChatHistoryStore` must check: `instanceof ChatHistoryStore`)
- `<AgentComposer chatOpening>` and `useChatHistory().moves`: for a composer of your own over saved chats, see `docs/chat.md`
- `saveUnsavedChats(store)`: try what could not be saved once more with no chat screen open. `<FilesPanel removeErrorText>`
- `useAgent().forgetSession(sessionId, { stillGone })`: clear the agent's memory of one conversation, open or not
- `useChatHistory().saveNow()`: save what the window shows and holds now, for a host about to load the page again; resolves `false` while an answer is still being written or a chat could not be saved. `revision` changes when the list of chats is read again

### :bug: Fixes
- **Deleting a chat now clears the agent's memory of it.** `useChatHistory().remove` deleted the saved chat only: the conversation stayed in the agent's `memory` (`IndexedDBStore`). It is cleared now, again when a run of it under way here ends (not when the chat was brought back by then), and when a chat deleted in another tab was being answered here. A memory that could not be cleared is said (`notForgotten`, `dismissNotForgotten`, `onDeleteError`; label `chatNotForgotten`)
- `<FilesPanel>` says when a file could not be deleted (before, nothing happened and the error was left uncaught)
- **A save no longer removes another window's turn when their clocks read the same, or one was set back** (`mergeChatRecord` in `agent-web-ui`). A clock set back while an answer is written no longer holds back the save of its steps
- **A send made while the agent was starting no longer goes with something else.** Editing or clearing the text, adding or removing a file, or going to another chat or a new one after the press takes the press back (before, whatever the box held when the agent was ready was sent). A send made while the saved chat is still being read at the start waits for it and goes into it (with a ready agent it began a new chat)
- **`/new` starts a new chat where chats are saved.** With `<AgentChat history>` it is the list's New chat, under that name in the "/" menu, and not offered while a run goes; the chat left stays saved, with the agent's memory of it. Before, it cleared the view and the memory but left the saved chat behind, to come back on a reload or be written over by the next message. A composer of your own passes `onNewChat` (and `newChatDisabled`) to `<AgentComposer>`; `reset()` does what it did

# 1.10.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

# 1.10.0 / 2026-12-10

### :tada: Enhancements
- `useAgent` / `useRemoteAgent` expose `setThinkingLevels`; `useRemoteAgent` follows a changed `thinkingLevels` option on the live controller - the stream, the session and the composer's draft kept (#437)

# 1.9.0 / 2026-12-10

### :tada: Enhancements
- `AgentChat`'s thinking chip from the agent itself: `showThinking` (off by default - optional, like the model chip), `useAgent` / `useRemoteAgent` return `thinking`, `thinkingLevels`, `setThinking`; `composer.thinking` still wins (#432)
- The pipeline inspector's Thinking is the first field of the Agent group, with a hint, and offers Extra high and Max (#430, #432)

# 1.8.3 / 2026-12-10

### :bug: Fixes
- A chat on a server that opened on a kept session no longer empties after New chat and the first message: `useRemoteAgent` makes a new controller only when the `sessionId` prop CHANGES to a session it is not on - a render that repeated the host's old prop (before it handed the new session back) made a controller with no session (the empty state), then another on the new one (the message back seconds later) (#425)

# 1.8.2 / 2026-12-10

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.2: a sent message no longer vanishes and comes back when its turn starts on a server (#422)

# 1.8.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.1: muted text at 4.5:1 contrast in the light theme (#401)

# 1.8.0 / 2026-12-09

### :tada: Enhancements
- `<AgentChat chatId onChatChange showChatNotHere>` and `useChatBinding`: open a saved chat by its id, told every change (a pick, a new chat, a delete); a chat not on this device said in words, nothing created; `useChatHistory().select` answers whether it opened (#398)

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.9.0: a new chat's id is a UUID, existing ids kept; the chats list ordered by its records' times (#391)

# 1.7.0 / 2026-12-09

### :tada: Enhancements
- `AgentComposer`: a command that needs text fills `/name ` when picked, says what to type on an empty Enter (skill commands too), and offers its `examples` as buttons that fill the box (#386)
- The graph sheet / results: a node's visits in full (input, the critic's notes, steps and tool calls, the answer in Markdown, route and why, tokens, time, the error), a version chip that follows the run, "not run" nodes; the agents chip opens a menu of the run's agents with Stop (#389)
- `useMcp({ redirectUrl })` / `useMcpServers({ redirectUrl })`: the OAuth redirect address for a page on a deep path (#387)
- On `@dudko.dev/agent-web-ui` 1.8.0

# 1.6.1 / 2026-12-09

### :bug: Fixes
- On `@dudko.dev/agent-web-ui` 1.7.1: a chat on a server steers the running turn, answers the assistant's questions, shows one card per approval and checks the protocol version (#381)

# 1.6.0 / 2026-12-08

### :tada: Enhancements
- `MessageList` shows a run's decisions on the turn (accepted, or the fallback to the model call) when decisions are shown (#365)
- `<DeviceModels consentFor onConsentCancel>`: a host's picker can open a model's consent without its Download being pressed; its confirm is still the one caller of `onDownload`, Cancel tells the host (#368)
- On `@dudko.dev/agent-web-ui` 1.7.0

# 1.5.0 / 2026-12-08

### :tada: Enhancements
- `<AgentChat preset="paper" />`: one of the seven presets (`graphite`, `paper`, `liquid`, `frost`, `terminal`, `contrast`, `orchid`) as the chat's base look; explicit `theme` / `skin` props and the host's `--awr-*` win over it; on `@dudko.dev/agent-web-ui` 1.6.0 (#354)

# 1.4.0 / 2026-12-08

### :tada: Enhancements
- On `@dudko.dev/agent-web-ui` 1.4.0: new styling tokens (`--awr-icon`, `--awr-card-bg`, `--awr-composer-bg`, `--awr-user-bg`, radii, font size, shadow) and translucent glass parts (#349, #350)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- Depends on `@dudko.dev/agent-web-ui` 1.3.0: the `--awr-density` token (the chat's paddings and gaps, `1` by default) (#347)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- The Orchestrator mode's graph of agents: `<AgentChat renderGraph>` (`GraphSheetRenderProps`) and `showGraph` - a "Graph of agents" button under an answer with a graph and on the composer's agents chip for the run under way; `./pipeline`'s `GraphSheet` draws it read-only - a version timeline with the diff of each edit, a viewer's summary, Open in Studio / Download JSON, full screen on a phone - and `staticPipelineController`; `MessageList`'s `onOpenGraph` / `showGraph` (#306)
- `Canvas`: `autoFitMaxZoom` - the largest zoom the canvas fits to (default 1) (#306)
- `<DeviceModels>`: the Images section (#298)
- On ui 1.2.0; peer `@dudko.dev/agent-web` `>=1.2.0` (was `>=1.0.1`)

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- `<DeviceModels>`: the models a page can run in the browser - size, licence, fit for this device, what is on the device, the total warned past 5 GB, sections by purpose with "Show all" - and a consent before every download (inline or a `<dialog>`; only its confirm calls `onDownload`); labels `deviceModels`, `show*` props and slots (`renderGroupNote`); re-exports the ui package's view model (#284, #287)
- `usePipeline` is the ui package's `createPipelineRunController` and `useSyncExternalStore`, same behaviour; it passes `checkNode` / `checkRetries` (#282, #277)
- `PipelineEditor`: the run bar gets Pause / Resume, a "Message to the run" field and a status badge when the controller can pause (`showRunSteering`, default `true`); a held step's card waits instead of planning; the run bar's buttons are keyed (a Stop that ends the run inside the click no longer starts a new one); the canvas fits again when it is resized (a graph that fits whole at 0.35 or more in the narrow layout), until the person pans or zooms (#282)
- On ui 1.1.0; peer `@dudko.dev/agent-web` `>=1.0.1` (was `>=0.0.60`)

### :bug: Bug Fixes
- A saved chat stays at its end while its pictures load: `useFollowScroll` no longer takes the browser's hold on a shorter transcript for the person scrolling up (#286)
- The composer's Send button shows a spinner only while a send waits for the agent, not while the agent merely starts (#279)

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as it was, from here under semantic versioning
- On ui 1.0.0: a run without a planner (the core's `planning: false`, `@dudko.dev/agent-web` 1.0.0) shows its one step and no plan thought
- A saved chat (or a replayed session) opens at its end and stays there while its pictures and file chips come in after the first drawing - it was left above its end, the last message under the message box (`useFollowScroll`'s `opened`: followed until the person touches the transcript, at most 10 s; a new chat's first turn is not one)
- A direct step's words stream as the answer, not in the step's row (`StepList` skips a step marked `asAnswer`), and an answer made of a step's own words is not shown twice
- `PipelineEditor`: **Planning** (default / Plan first / No plan: one step) and **Final answer** (default / Write it after the steps / None: the steps' own words) in a node's agent settings - the format's `settings.agent.planning` / `.synthesize`

# 0.0.55 / 2026-12-02

### :tada: Enhancements
- `usePipeline`: `pause` / `resume(note)` / `held` / `send` - steering a live run (the core's `beforeNode` and `createPipelineControl`); `resume` outside a run does nothing
- `PipelineEditor`: a node's agent settings in the inspector, the run's results (`PipelineResults`, `renderVisitExtra`, `slots.resultsFinal`, `allowFullscreen`)
- Peer `@dudko.dev/agent-web` `>=0.0.60` (`createPipelineControl`); on ui 0.0.12

# 0.0.54 / 2026-12-01

### :tada: Enhancements
- `<AgentChat skin>` (the ui package's skins, `glass` first) (#247)
- A leaving card's exit copy never carries what the person typed (its fields emptied) (#244)
- On ui 0.0.11

# 0.0.53 / 2026-12-01

### :tada: Enhancements
- `<AgentChat motion>` (`auto` | `reduced` | `none`); panels, menus, dialogs, cards and notices animate in and out (exit ghosts); a saved chat shows a placeholder, then its messages - no empty-state flash (#237)
- `PipelineEditor`'s `multilineRequest` and the `runHint` label: Ctrl/Cmd+Enter runs, Enter is a new line (#238)
- On ui 0.0.10

# 0.0.52 / 2026-12-01

### :tada: Enhancements
- `useChatHistory` keeps a conversation the person already started while the saved list loads (it was cleared, approval card and all), and opens a fresh chat with its own id - never the shared `'default'` session (#227)
- The approval card shows a tool's `summary` as plain text (#226)
- `StepList` and `PipelineNodeCard` never print "0/undefined" or "0/1", reading the ui package's step position (#228)
- The composer holds a send while a picked file is still being read - a picture could be left out of the message (#228)
- Depends on `@dudko.dev/agent-web-ui` 0.0.9

# 0.0.51 / 2026-12-01

### :tada: Enhancements
- Page context: `useAgent` / `AgentChat` take `pageContext` (the ui package's collectors) and the composer shows a "Sharing" chip that opens to exactly what the next message sends, with a per-message "Don't share" (`showPageContext` to hide it) (#222)
- `PipelineEditor`: `autoFitMinZoom` and `minZoom` - a graph fits a phone's canvas when it opens (#224)
- The step row never reads "0/undefined" for a Node agent's steps (0-based, no total) (#221)
- Depends on `@dudko.dev/agent-web-ui` 0.0.7

# 0.0.50 / 2026-12-01

### :tada: Enhancements
- `useRemoteAgent`'s `onEvent` is passed the ui package's `{ live, id }` with each event (#218)
- Depends on `@dudko.dev/agent-web-ui` 0.0.6

# 0.0.49 / 2026-11-30

### :tada: Enhancements
- A remote chat (`useRemoteAgent`) pulls nothing of the core into a page's bundle: the hooks load the core through the ui package's `loadAgentCore` when they need it; `Media` re-exports `mediaFamilyOf` from the ui package (#214)
- Depends on `@dudko.dev/agent-web-ui` 0.0.5

# 0.0.48 / 2026-11-30

### :tada: Enhancements
- `useRemoteAgent` and `<RemoteAgentProvider>`: the chat with an agent on a server (the ui package's `createRemoteAgentController`); `useAgent`'s fields and meanings (#205)
- Text-only mode: `<AgentChat textOnly>` / `<AgentComposer textOnly>` - no attachments, no paste or drop of files, no dictation or voice message; label `placeholderTextOnly`. `<AgentChat allowRemember>` (#205)
- `<Markdown linkAllowed>`: links only to allowed hosts, others as text (#206)
- `<AgentComposer showCommands>` (default true): the "/" commands button can be hidden, and it is left out when there is no command to list (built-in and skill commands off, no custom ones) (#207)
- Depends on `@dudko.dev/agent-web-ui` 0.0.4

# 0.0.47 / 2026-11-30

### :tada: Enhancements
- No source maps in the package: 3.5 MB -> 1.5 MB unpacked (#199). Depends on `@dudko.dev/agent-web-ui` 0.0.3
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200). `useAgent`'s options list `followUp`; `useMcp`'s return lists `oauthRegistration` and `apps`, its options `apps`; `AgentUiState` links to the ui package's types (the old link was a 404); an MCP App's calls ask nothing under Auto with core 0.0.53 or later

# 0.0.46 / 2026-11-30

### :tada: Enhancements
- `useAgent` is `@dudko.dev/agent-web-ui/controller`'s `createAgentController` plus React: the same options, fields and meanings (`UseAgentReturn` now extends the controller's snapshot and action types; `ApproveOptions`, `RunGoalOptions`, `AppToolCall` re-exported from there). The controller is made in a mount effect and disposed in its cleanup; calls that change the view or the next agent made before it exists are kept and replayed in order (#191)
- A send before the agent is ready waits for it instead of doing nothing: while the agent starts, Enter / Send is remembered (one at a time; a notice whose close cancels it; the text and the attachments stay, editable) and made through the same path once it is ready, with what the box holds then; a failed start ends the wait in words; any other not-ready state refuses in words. Labels `sendWhenReady`, `sendWhenReadyButton`, `cancelSendWhenReady`, `notSentFailed`, `notSentUnavailable`, `notSentDisabled` (#189)
- The chat works inside a shadow root (`@dudko.dev/agent-web-element`'s default): the composer's menus, their arrow keys, an MCP App's armed consent buttons and its full-screen gesture, the dialogs' focus traps, the transcript's scroll anchor and the menus' placement ask the root the chat lives in, not the document (which sees only the host there). In the light DOM each answers what it did before, with one deliberate difference: a file pasted into a field inside ANOTHER component's open shadow root on the page is that field's, not the chat's (#192)

### :bug: Bug Fixes
- `useAgent` under StrictMode (a host's dev build): every question the model asked was declined at once after the simulated remount (#191)

# 0.0.45 / 2026-11-30

### :tada: Enhancements
- Built on `@dudko.dev/agent-web-ui`, a new run-time dependency: the package's framework-free half (the reducer, the view types, the labels, the pure helpers, voice, saved chats, the security cores of the sandboxed frame and of MCP Apps, the pipeline's logic, the stylesheets) now lives there, for front ends other than React. Nothing changes for a React host: every name exported before is exported from the same entry (`tests/exports.test.ts` holds each entry to the list taken from 0.0.44), `styles.css` and `pipeline.css` are at the same paths, and `./mcp-app-sandbox` re-exports the ui package's entry. The ui package is imported, never bundled: one copy at run time (#184)
- `./markdown`: `<Markdown text streaming? className?>` - the answers' Markdown drawn as elements (the app's renderer, now shared), and two helpers for `<AgentChat>`: `markdownContent` for `renderContent` (the assistant's answers through Markdown, streamed while written; the person's own text and a run's error as typed) and `markdownFileContent` for `renderFileContent` (a `.md` / `.markdown` preview; `isMarkdownPath`). A link to a workspace file opens it in the page (`WorkspaceFileLink`); raw HTML is text; links only to `http(s)` / `mailto`, opened with `rel="noreferrer noopener"`. `<AgentChat>`'s default stays plain text, and the main entry carries no Markdown code (its size is unchanged). `styles.css` has an `awr-md` block, every rule under `:where()` so a host's own rules win (#186)
- The chat in 33 languages: pass `await loadAgentLabels(tag)` from `@dudko.dev/agent-web-ui/locales` to `<AgentLabelsProvider labels>` or a component's `labels` - one chunk per language; what a language does not cover stays English (#187)

# 0.0.44 / 2026-11-30

### :tada: Enhancements
- A limit on the message box: `longText: { maxInputChars, excerptChars?, readTool? }` on the composer (`<AgentChat composer={{ longText }}>`; off by default - no limit and no counter, as before; the app and the demo set 4,000). One character typed into a full box stops; any longer text that would take the box over it - a paste, a drop, a keyboard's clipboard chip, an IME's commit, a dictation, a `draft` - is never cut and becomes the whole text as a `pasted-<date-time>.txt` (or `dictation-….txt`) attachment; no `maxLength`, which cuts silently. With attachments off it is refused in words. A quiet counter from 90% (`showInputCounter`), and a polite live region when a text became a file. Opt-in `excerptChars` (for an agent with `createFileTools` over the same `files`; `readTool` names its read tool, default `fs_read`): a text attachment longer than it reaches the model as its beginning, a note and its workspace path (`withAttachments(text, files, { excerptChars, readTool })`); without it every text attachment goes whole, as before. Exported: `textExcerpt`, `excerptNote`, `lineCountOf`, `INPUT_COUNTER_FROM`, `inputCounterShown`, `boxLength`, `insertionFits`, `isOneCharacter`, `longTextRoute`, `overflowOf`, `longTextName`, `attachmentFileName`, `freeAttachmentPath`, `saveAttachments`, `dataUrlParts`, types `AttachmentTextOptions`, `TextExcerpt`, `AttachmentFiles`, `SavedAttachments`; labels `pastedText`, `dictatedText`, `inputCount`, `inputLimit`, `inputLimitReached`, `inputLimitFull`, `pastedAsFile`, `dictatedAsFile`, `longTextRefused` (#169)
- A workspace may name the attachments itself: a `files` with `saveAttachment(path, content, { mimeType, encoding })` (`AttachmentFiles`) is asked for `/attachments/<name>` and answers `{ path, created }` - where the file is, never over another (`created: false` for the very same file already there); the composer names that path to the model and writes nothing itself (#169)
- A Markdown link to a workspace file opens that file: `<WorkspaceFileLink path text>{words}</WorkspaceFileLink>`, for a host's Markdown renderer - the link's words, link-styled, as a `<span role="button">` that wraps like the text around it (click, Enter, Space; never an `<a href>`: nothing navigated, opened or fetched). A picture opens in the image viewer, any other kind in the chips' preview (HTML only in the sandboxed frame, SVG as source or as `renderFileContent` draws it) in a dialog over the chat that keeps the file it opened. Only a file of the transcript's one listing (`<MessageList files>`, while `showFileChips` or `showNamedFiles` is on); a path the workspace does not have is the words as plain text. The package's dialogs are layers: one opened from inside another takes the keys until it closes, and Esc closes the top one only. Exported: `WorkspaceFileLink`, type `WorkspaceFileLinkProps`; label `fileLinkOpen` (#171)
- MCP Apps, one scroller: inline, an app's frame takes the app's whole height up to a cap of three heights of the chat (`appHeightCap`: of the smaller of the transcript and the window, at least 800 px, at most 6000; told to the app as `containerDimensions.maxHeight`) that only grows while the frame is shown (`nextAppHeightCap`) - before, 120-800 px. The transcript is the one thing that scrolls (on a phone a finger on the app scrolls the chat); only an app taller than the cap scrolls inside, and its chrome then says so with Open in panel and - where the host allows it and the app declared it - Full screen. While a tall frame scrolls by, its head sticks flush to the transcript's top (the transcript's top padding, now the property `--awr-chat-pad-top`). Size reports are applied once a frame. Exported: `appHeightCap`, `nextAppHeightCap`, `APP_HEIGHT_SCREENS`, `APP_HEIGHT_CEILING`; labels `appTaller`, `appFullscreenEnter` (#179)
- MCP Apps, a prompt where the app is: in the panel, the phone's sheet or full screen, an app's pending requests are drawn in that host-drawn chrome, above the frame and outside its box, and left out of the transcript. A request belongs to the frame that made it (`ApprovalView.app.frame`, from `AppToolCall.frame` - the core's request plus the asking frame's `AppView.id`; `isApprovalOfApp`, `useMcpAppHost`'s `pendingFor(app)`, `<McpAppFrame renderPrompts onDisplayChange onFocusPrompt>`). A full-screen app stays full screen while it waits (before, it went back inline; `<AgentChat>` passes `renderPrompts`), and full screen is one of the package's dialog layers. The focus moves to the prompts' region, never to a button and never from the message box; the "waiting for you" badge is a button that takes the focus to the prompt. Exported: `isApprovalOfApp`, type `AppToolCall`; labels `appWaitingFocus`, `appPromptsLabel` (#179)
- Every "yes" to an MCP App is armed: `<ArmedButton onActivate armMs?>` takes a press only once it has been on screen, uncovered and still for `PROMPT_ARM_MS` (500 ms) - `aria-disabled` until then, disarmed again when it moves; a press that began before the arming, or a key repeat, never counts. An app's Allow once / Always allow and every "yes" of `<AppRequestPrompt>` (Open, Save file, Put in the message box, sampling's Allow); the "no" buttons are plain, and the agent's own consent cards are as before. The pure rules: `createPromptArming`. Exported: `ArmedButton`, `createPromptArming`, `PROMPT_ARM_MS`, types `ArmedButtonProps`, `PromptArming` (#179)
- An MCP App's tool calls follow the agent's mode, as the model's do: under Auto nothing is asked (a per-tool rule still wins), and "Always allow" given to an app is kept per app and per connection of its server for the page's life - `useAgent`'s `appToolGrants` (default: one set for the page; a rebuilt agent or a remounted chat keeps it, a reload forgets it), handed to the core's `approveAppToolCall` with the call's `serverId`. Auto's hint says it covers apps (`modes.autopilot.hint`); `<ApprovalModeSwitch>` takes its titles from the labels' `modes[mode].hint`, or from `hints` (#179; the full fix needs `@dudko.dev/agent-web` 0.0.53)
- Side panels on a phone (a narrow chat): the Chats / Files panel is `min(88%, 360px)` wide with a header bar that stays on top (the title, New chat and the ×, each a 44 px target), 44 px chat rows a gap apart from their ×, and a scroll of its own (`overscroll-behavior: contain`, a focused row kept clear of the header). Opening it moves the focus into it (named "Chats" / "Files") and makes the chat behind the shade `inert`; closing it gives the focus back to the button that opened it - never to a text field, which would raise the iPhone's keyboard. The × reaches the panel as the new `headerEnd` prop of `<ChatHistoryList>` / `<FilesPanel>` (a panel of your own that does not draw it gets it in its corner) and is not shown on a wide chat, where the panels lie beside the transcript. The narrow rules are scoped to the panel's own wrapper, and what `slots.sidebar` holds is drawn in a `display: contents` wrapper they leave alone. An overlay under a full-screen MCP App takes neither the focus nor `inert` (#173)

### :bug: Bug Fixes
- Attachments saved into `files` never replace another file: a second `report.pdf` is `/attachments/report-2.pdf` (`freeAttachmentPath`; two of one name in one message too), and they are written before the message goes, all or nothing (`saveAttachments`): when one write fails, the files already written for it are deleted again, nothing is sent, the composer says so (label `attachmentSaveFailed`) and keeps the text and the chips. Before, a file of the same name was written over, and a failed write was ignored (#169)
- `<ToolApprovalPrompt>` offers no "Always allow" on a request an explicit `'ask'` rule asked (`ApprovalView.rule`, the rule's name or pattern, from the core's `rule`): the core asks such a call every time, and no remembered grant answers it. `allowRemember` may be a function `(approval) => boolean` that decides per request, a rule's request included (#174; the full fix needs `@dudko.dev/agent-web` 0.0.53)

# 0.0.43 / 2026-11-30

### :tada: Enhancements
- The files an answer names are shown as files: a workspace path in an inline code span or a Markdown link of a finished answer becomes a chip under it ("Files in this answer"), only when the workspace listing has it, at most 12 - pictures open in the viewer, other kinds preview as `FileChips` does, Download as before. `MessageList` / `AgentChat` `showNamedFiles` (defaults to `showFileChips`), one workspace listing per `MessageList`. Exported: `NamedFileChips`, `pathsNamedIn`, `namedFilesOf`, `workspacePathOf`, `NAMED_FILES_MAX`, `NAMED_FILES_SCAN_MAX`, `NAMED_FILES_TEXT_MAX`, type `NamedFilesOptions`; label `filesNamed` (#167)
- Dictation says it is listening: a solid `--awr-danger` disc with a stop square, a pulsing ring (still under `prefers-reduced-motion`), the elapsed time over the end of the input (the layout does not move), and a calm finishing state with a spinner. New token `--awr-danger-fg`, label `micListening`; the button's name changes with its state and carries no `aria-pressed` (#167)
- An MCP app's frame follows the colour scheme the app is told: the iframe element, the shell of both modes and the sandbox page (`?scheme=light|dark`, `MCP_APP_SCHEME_PARAM`, `mcpAppColorScheme`, type `McpAppColorScheme`; `mcpAppSandboxPage(hosts, scheme?)`) declare it, so a dark app with a transparent body sits on the host's dark surface instead of white. Fixed when the frame mounts; a later theme change still reaches the app and never reloads it. Serve the new sandbox page for it to take effect in sandbox mode (#166)
- An MCP app may compile WebAssembly: its policy carries `'wasm-unsafe-eval'` (never `'unsafe-eval'` - `eval`, `new Function` and string timers stay refused). A tracer, a codec or a parser built to WebAssembly runs in the app's frame (#165)

### :bug: Bug Fixes
- iOS: the mic hardly changed while listening - a tapped button stays in `:hover`, and the shared hover rule outranked the listening state (#167)

# 0.0.42 / 2026-11-29

### :bug: Bug Fixes
- Several tabs: a re-read of the open chat never replaces this tab's own unsaved turn. `useChatHistory` reads the chat again on another tab's save notice and at the end of a run followed from another tab; when this tab still has messages of its own that no saved record holds, they are saved first (merged by `mergeChatRecord`) and the merged record is shown - before, a tab the browser froze could lose its turn in a window of about one frame. The hook's reads and saves of the open chat go one at a time and look at the view when their turn comes, and none saves while a run goes on or while a loaded chat has not rendered yet (#162)

# 0.0.41 / 2026-11-29

### :tada: Enhancements
- A converter may return pictures with the text: `ConvertedFile.images` (`ConvertedImage { name, blob }`, e.g. the pages of a scanned PDF) are attached as images the composer took itself (downscaled, counted against `maxImages` / `maxTotalBytes`, saved under `/attachments/`), only when the model reads images - otherwise the refusal is said and the text goes alone; `ConvertedFile.note` replaces the attachment's "converted from …" note (#153)

### :bug: Bug Fixes
- Several tabs: a chat's turns stay in order when a tab the browser froze saves its turn late. A turn carries when its run began (`ChatMessage.startedAt`, stamped by the reducer from `run.start`), and `mergeChatRecord` puts this tab's own new messages before a stored turn that began later instead of after everything - it only inserts: nothing is dropped, doubled or moved, and a chat saved before has no times and merges as it did. `useChatHistory` also saves a turn of this tab's own when another tab's run reached it first (before, that turn could be lost from the transcript) (#152)

# 0.0.40 / 2026-11-29

### :tada: Enhancements
- Read aloud in each answer's own language: `languageOfText` / `scriptOfText` / `scriptOfLanguage` (the script of the letters decides, the person's languages pick within it), and Listen right under the answer's text (#141)
- Tool cards: `renderToolCard` shows a tool call as a card in the answer, outside the folded activity; `MemoryCard` for a saved, changed or forgotten fact with Undo - labels `memorySaved`, `memoryUpdated`, `memoryForgotten`, `memoryUndo`, `memoryUndone` (#140)
- A message written while another tab runs the chat waits in the queue as "waiting for the other tab to pick it up" (label `queuedForOtherTab`), and the other run's own entry takes its place - shown once. "Not delivered" / Send now only when that tab refused it (#146; the full fix needs `@dudko.dev/agent-web` 0.0.51)

### :bug: Bug Fixes
- A queued message wraps: at 320 px it was squeezed to one letter (#146)

# 0.0.39 / 2026-11-29

### :tada: Enhancements
- Voice: `startRecording` (the microphone asked for on a tap only; Opus in WebM, AAC in MP4 for Safari / iOS; every track stopped when a recording ends), `createRecordingRecognizer({ transcribe })` for `speech.createRecognizer` (dictation through any speech-to-text model; an abort sends nothing), `speakableText` / `splitForSpeech` / `createBrowserSpeaker` / `createAudioSpeaker` (an answer read aloud: Markdown as words, a code block never spelled out). Hooks `useAudioRecorder`, `useReadAloud`, `useSpeechVoices`; `useSpeechToText` takes `createRecognizer` and reports `finishing` / `errorMessage`. The composer's `voiceMessage` (record and attach), `readAloud` on `AgentChat` / `MessageList` (Listen / Pause / Stop). An attached audio file plays in its message, with the recording's length beside the player (`ChatAttachment.durationMs`, label `audioDuration`); `settleAudioDuration` gives Chrome's WebM recordings their real duration (#135)
- A message of attachments only is shown as its attachments, with no text bubble; where a text is needed, `attachmentsText()` (the `voiceMessage` label for a recording, the file names otherwise). `chatTitle(messages, { voiceMessage })` takes the core's transcript of a recording; `useChatHistory` takes `labels: { voiceMessage }` (#135)
- Reference pictures: the goal names where each saved attachment is ("(also saved as /attachments/me.jpg)"), so the model can pass the person's photo to `generate_image`; `MediaView.references` and a line under a generated picture ("Reference: me.jpg", or that it was not used) - labels `mediaReferences`, `mediaReferencesUnused` (#136)
- `ComposerModelChip.shortLabel`: what the model chip says when its label would be cut - measured, never while the full one fits. On a compact bar the last run's time shows only while a run goes, so the chip keeps its words (#138)
- New labels for voice (`recordVoiceMessage`, `voiceMessage`, `audioDuration`, the read-aloud and recording ones) and `mediaReferences`, `mediaReferencesUnused` - see docs/chat.md

# 0.0.38 / 2026-11-29

### :tada: Enhancements
- Attachments are judged by what is sent: `attachments.maxBytes` holds a picture after it is downscaled (a 13 MB photo goes as a few hundred KB) and a file the host's `convertFile` turns into text by its text. The original of a file the composer transforms has its own bounds, checked before it is read or decoded: `attachments.maxSourceBytes` (default 50 MB, never below `maxBytes`) and, for a picture, `attachments.imageMaxSourcePixels` (default 200 MP, read from the PNG / JPEG / WebP header by the new `imageSizeOf`, nothing decoded) (#133)
- Limits per message: `attachments.maxImages` (default 20) and `attachments.maxTotalBytes` (default 20 MB, a picture as downscaled, a converted file as its text). A file that does not fit is left out and said, the rest kept; a picture past the count is not read (#133)
- The "downscaled from" / "converted from" note is drawn in the chip under the name (`.awr-file__note`), not only as a tooltip. Labels `downscaledFrom`, `convertedFrom` (both were hard-coded English), `tooManyPixels`, `tooManyImages`, `messageTooLarge` (#133)
- Exported: `ATTACHMENT_BOUNDS`, `attachmentTransformOf`, `attachmentOverLimit`, `messageOverLimit`, `imageSizeOf`; types `AttachmentBounds`, `AttachmentTransform`, `AttachmentOverLimit` (#133)

# 0.0.37 / 2026-11-29

### :tada: Enhancements
- `answerStopped` label: a stopped run with no text is marked `ChatMessage.stopped` and shown through the label (it was the hard-coded `'Stopped.'` in the state). A chat saved before keeps its text (#126)
- `queuedForSession(heldBy)` label: a message queued while the run waits for the session (another tab or run holds it) says so, instead of the steering wording; `QueuedMessageView.session` (#126)

### :bug: Fixes
- `ChatHistoryStore` closes its IndexedDB connection on `versionchange` (another tab's deletion or upgrade is no longer blocked) and lets go of one the browser closed; the next use opens it again (#126)

# 0.0.36 / 2026-11-29

### :tada: Enhancements
- The model menu in sections: `ComposerModelOption.section` draws consecutive options with the same section under one heading (a `role="group"` named by it), in the order given - e.g. one section per provider. `menuSections` and `menuKeyTarget` are exported, and `ComposerModelOption` and `MenuSection` as types
- Both chip menus (model and consent) work from the keyboard: the checked row has the focus when the menu opens, ArrowUp / ArrowDown / Home / End move between rows (through the sections and round the ends), Escape closes the menu and gives the focus back to the chip, ArrowDown on the chip opens it. See docs/chat.md, "The model menu: sections and keys"

# 0.0.35 / 2026-11-29

### :tada: Enhancements
- Needs `@dudko.dev/agent-web` 0.0.46 or later (peer `>=0.0.46`)
- The question card for the core's `ask_user`: `useAgent` answers the model's questions itself when the config has `askUser: true` (or an object without `onQuestion`) and returns `pendingQuestions` and `answerQuestion(id, answer)` (a host's `onQuestion` wins; `questions: false` opts out). `<QuestionPrompt>` in `<AgentChat>` beside the consent cards: buttons with their descriptions, several picks with Send, "Other…" with a text field, Skip, keys 1-6, a countdown, a note when the agent went on without an answer; a helper's question is marked, another tab's has no buttons; the model's text is always plain text. `AgentUiState.questions`, `showQuestions`, `renderQuestion`, `components.QuestionPrompt`, labels `question*`
- The person's own words are never kept in the UI state, a saved chat or the event log (the model still gets them)

# 0.0.34 / 2026-11-29

### :tada: Enhancements
- Pictures open in the page: `ImageViewer`, a modal dialog over the chat (focus kept and given back, Esc / backdrop / close, previous / next over the pictures of one message, swipe, zoom, Download), for the pictures of messages, generated media, tool images and the files panel's preview - never a new window (in an installed app that left the app). `imageViewer={false}` keeps the old link, `renderImageViewer` replaces the viewer. Labels `imageOpen`, `imagePrevious`, `imageNext`, `imageZoom`, `imageCount`
- On a narrow chat the chat beside an open side panel (chats, files) is shaded, and a tap on it closes the panel; Esc does too. Token `--awr-scrim`, `classNames.scrim`

### :bug: Fixes
- The transcript no longer jumps while an answer streams: it follows the end before the browser paints (a layout effect and a ResizeObserver; the browser's scroll anchoring is replaced by the chat's own, the same in every browser), a person who moved up to read is left where they are, and a part that grows by itself while nothing runs (an app's frame, an opened activity) unfolds in place. The header and the composer keep their height
- A step's counter ("1/2") never wraps or shrinks, and earlier steps take a new step's total (rows read 1/2, 2/2 - not 1/1, 2/2)

# 0.0.33 / 2026-11-28

### :tada: Enhancements
- `AgentUiState.errorCode`: the core's code for a run error a host may say in its own words (`'no-plan'`, `'no-answer'`; needs `@dudko.dev/agent-web` 0.0.45, absent on an older core)
- The `usageMedia` label is also given what the calls made (`{ imagesGenerated, speechCharacters, transcriptionSeconds }`), so "pictures made" counts pictures, not calls - a failed call made nothing. A host's one-argument override keeps working

### :bug: Fixes
- The executor's `[BLOCKER]` marker no longer shows in a step's text, even when it arrives split across two deltas

# 0.0.32 / 2026-11-28

### :tada: Enhancements
- Needs `@dudko.dev/agent-web` 0.0.44 or later (peer `>=0.0.44`)
- Several tabs: `useAgent` gets `remote` (a run of this conversation followed from another tab), `sessionBusy`, `sendRemote()` / `stopRemote()` (`send()` / `stop()` stay local); the chat shows "running in another tab" and marks a message that came from one. `useCredentials`, `useVirtualFiles`, `useChatHistory` and the notebook follow other tabs' changes; two tabs' saves of one chat are merged (`ChatHistoryStore.putMerged`). Labels `remoteRunning`, `remoteWaitingConsent`, `remoteGone`, `sessionBusy`, `fromAnotherTab`
- A sent message shows at once, before the run has the session (`AgentUiState.submitted`)

# 0.0.31 / 2026-11-27

### :tada: Enhancements
- MCP skills: the MCP hooks take `skills: { dynamic: true }` per server, and the skill card says when a skill comes with no checksums from its server (you approve the copy the agent just read) or when the server cannot list its files. Labels `skillConsentDynamic`, `skillConsentNoFileListing`. Needs `@dudko.dev/agent-web` 0.0.42 for those skills; an older core declines them

# 0.0.30 / 2026-11-27

### :tada: Enhancements
- Needs `@dudko.dev/agent-web` 0.0.41 or later (peer `>=0.0.41`)
- MCP Apps in the chat: `<AgentChat mcpApps appPanel>` draws a tool's app in a sandboxed frame with host chrome (inline, folded, a side panel or a bottom sheet); its tool calls, links and messages wait for the user. Optional: an origin of its own behind a sandbox page you host (`appSandbox`; the server half is the new entry `@dudko.dev/agent-web-react/mcp-app-sandbox`), full screen after a click in the app (`appFullscreen`), file downloads with a prompt (`appDownloads`), the app asking the model (`appSampling`). `useMcpAppHost` for a custom UI; `apps: false` per server in the MCP hooks
- MCP servers' questions: `ElicitationPrompt` in the chat; the MCP hooks take `elicitation` and per server `protocol`
- MCP skills: `skills: true | { consent }` per server in the MCP hooks; a skill card in `ToolApprovalPrompt` shows whose skill it is and the text the model would get (`showSkillPreview`)
- MCP OAuth: `oauth.registration` per server and `oauthRegistration` / `servers[i].oauthRegistration` (CIMD or DCR)
- The files a turn wrote are chips under the answer, with previews and a sandboxed HTML frame (`FileChips`, `SandboxedFrame`)
- Files pasted with Ctrl+V are attached anywhere in the drop zone
- `createApprovalQueue`: the consent queue behind `useAgent`'s `approve` / `deny`; a question the core stops waiting for leaves it

# 0.0.29 / 2026-11-26

### :tada: Enhancements
- The generated-audio player is visible: it measured 0 px wide inside the list of generated files
- `useMcp` / `useMcpServers` recognise the `UnauthorizedError` of the 2.x MCP SDK (core 0.0.40 and later) as well as the 1.x one; a 403 `insufficient_scope` does not flip a server to "needs authorization"
- Install the MCP package your core asks for: `@modelcontextprotocol/client` for `@dudko.dev/agent-web` 0.0.40 and later, `@modelcontextprotocol/sdk` for 0.0.39

# 0.0.28 / 2026-11-26

### :tada: Enhancements
- Model tiers and escalation on a step (tier pill, "Escalated: light -> strong", attempts no longer glued together); `showTiers`
- The subagent tree (`SubagentTree`, `subagentTree()`): static subagents and dynamic helpers in one tree, with status, usage and Stop; a helper's approval request now reaches the prompt and names the helper
- Generated images and audio in the assistant turn, transcripts as a collapsed block (`GeneratedMedia`, `TranscriptBlock`); media and decision calls in the usage sum and `UsageBadge`
- Decision-model notes on a step; a readable `web_search` row; a replanner failure as a warning instead of an error
- `useMcp` / `useMcpServers` expose the server's `instructions`
- Peer `@dudko.dev/agent-web` is now `>=0.0.39`

# 0.0.27 / 2026-11-26

### :tada: Enhancements
- New entry `./pipeline`: a pipeline editor on a canvas of its own (`PipelineEditor`, `usePipeline`), with `pipeline.css`
- `useMcp` / `useMcpServers`: `clientMetadataUrl` (client ID metadata documents), per hook and per server; the `iss` of the authorization response is passed to the core
- `useMcpServers` keeps a server's OAuth details across a reload; `useMcp` reconnects after the redirect with the details the flow started with
- Peer `@dudko.dev/agent-web` is now `>=0.0.38` (pipelines)

# 0.0.25 / 2026-11-21

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web

# 0.0.24 / 2026-11-14

### :tada: Enhancements
- Updated dependencies: @playwright/test, prettier

# 0.0.18 / 2026-11-07

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web, @playwright/test

# 0.0.17 / 2026-10-31

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web

# 0.0.16 / 2026-10-24

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web, @modelcontextprotocol/sdk

# 0.0.15 / 2026-10-17

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web, @playwright/test, prettier, react, react-dom, tsup

# 0.0.14 / 2026-10-10

### :tada: Enhancements
- Updated dependencies: @modelcontextprotocol/sdk, @playwright/test

# 0.0.13 / 2026-10-05

### :tada: Enhancements
- `useLocalModel(id, engine)`: load any on-device runtime (WebLLM, the browser's built-in model, transformers.js, your own) with progress, switching and unloading; `useWebLLMModel` is it with `createWebLLMEngine`
- `useWebLLMModel({ contextWindowTokens })` loads a local model with a larger window than WebLLM's 4096 (a different window is a different load); `contextWindow` reports the loaded window
- Demo — windows: every local model is loaded with its own window and the agent fits its runs into it — no more "Prompt tokens exceed context window size"; the Window setting is "auto" (the model's) by default
- Demo — models: current Gemini (3.8 Flash, 3.5 Flash-Lite, 3.1 Pro), Claude (Haiku 4.5, Sonnet 5.5, Opus 5.5, Fable 5.1) and GPT-6 (Luna, Sol, Astra); new providers Kimi (K2.6, K3), Groq and Cerebras (fast), Mistral, OpenRouter (any model id); local Gemma 3 1B, Llama 3.2 1B, Ministral 3 3B, Phi-4 mini, Phi-3.5 Vision (WebLLM), Gemini Nano (Chrome's built-in model) and SmolVLM / Gemma 4 E2B (transformers.js); Llama 2 13B removed. Every provider and runtime loads on first use.
- Demo — speed: "Fast answers" (no replanner and no synthesizer: 2 model calls per turn)
- Updated dependencies: @dudko.dev/agent-web 0.0.22 (runs fitted to the model's window, local vision models, provider capabilities)

# 0.0.12 / 2026-10-03

### :tada: Enhancements
- `useWebLLMModel` follows the current model id: switching models shows the new one as not loaded (it used to keep reporting the old one as ready); the previous model stays in memory until the next load frees it first; new `unload()` and `loadedModelId`
- `useAgent`: a setting changed mid-run no longer flips the panel out of "running"; the next run uses the new agent
- "No thinking" (`none`) thinking level in the composer chip and labels
- Demo: chess endings decided by the rules (a mating move is never answered by the agent; the result covers the board and closes the chat), a failed agent turn shown with its reason and the board locked until it moves (Retry / Engine move); the model card names the model in GPU memory and can unload it
- Updated dependencies: @dudko.dev/agent-web 0.0.21 (WebLLM thinking switch)

# 0.0.11 / 2026-10-03

### :tada: Enhancements
- Updated dependencies: @modelcontextprotocol/sdk

# 0.0.9 / 2026-09-26

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web, @modelcontextprotocol/sdk, prettier

# 0.0.8 / 2026-09-19

### :tada: Enhancements
- Updated dependencies: @dudko.dev/agent-web, @playwright/test, @types/react, @types/react-dom, prettier, react, react-dom, typescript

# 0.0.7 / 2026-08-29

### :tada: Enhancements
- Updated dependencies: @types/react-dom

# 0.0.6 / 2026-08-21

### :tada: Enhancements
- Updated dependencies: typescript

# 0.0.3 / 2026-08-14

### :tada: Enhancements
- Updated dependencies: @types/react, @types/react-dom, prettier, react, react-dom, typescript

