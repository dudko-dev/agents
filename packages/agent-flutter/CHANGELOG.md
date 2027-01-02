# Changelog

## Unreleased

- `VoiceTurns.reviewBargeIn()`: a host whose answer to `bargeInBlocked` changed while a reading goes
  on says so: the reading is closed over from there, and what was heard over it is not taken.
- `VoiceViewState.voiceInterrupts` (`voiceViewStateOf(voiceInterrupts:)`): false where the person's
  voice cannot stop the reading of a conversation; the face says so (`voice.hintSpeakingNoVoice`)
  instead of inviting them to speak.
- `VoiceTurns(bargeInBlocked:)`: the host says where nobody can be heard over a reading; that
  reading is as with `off`, `bargeInUnavailable` is `speaker`, and the face says that a voice cannot
  stop it there (also where `auto` cannot work). `VoiceTurnsBargeIn.auto` is marked experimental.
- The label catalogs carry `voice.duplexBilling`, the web packages' words about Google's duplex way
  (this package offers no duplex way, and shows it nowhere).
- **Voice turn by turn: stop a reading by speaking over it, on a loudspeaker too.** With
  `VoiceTurnsBargeIn.auto` the microphone's detector goes on while an answer is read and an echo
  gate compares what it hears with what is played: a voice over the reading turns it down and, where
  the microphone does not follow it down, stops it - and no more. While a reading sounds no
  recording is made, and after it none before its echo is expected to be gone and the room is quiet,
  and never sooner than with `off`: the request is said once it listens
  (`VoiceTurnsSnapshot.settling` until then). Where your voice stopped the reading, or it heard
  before that a voice that was not the echo, it asks to say it again (so does a "yes" said to a
  request for approval before it listens); 10 s after the reading (`voiceTurnsSettleMostMs`) a sound
  with no voice in it holds the recording off no longer; a voice still going on then is not taken -
  it asks to say it again and records from the next pause. A knock or a ticking clock now and then
  is not taken for a voice. Stopping a reading takes a second or two of continuous speech; a single
  short word may not, and a voice barely louder than the loudspeaker may not at all - the stop
  button does. Where the reading's samples cannot be had (the device's own voices, audio that is not
  WAV without a `decodeReference`), the detector gives no speech bands, the player does not say
  where it is, or its volume cannot be set, it behaves exactly like `off`, which stays the default,
  and `bargeInUnavailable` says why. After your voice stopped a reading, or where something you said
  was not taken, it records again only after 2 s of quiet (`voiceTurnsAfreshMs`). Where the
  microphone `strikes` (2) times follows a turned-down reading - it was the reading itself - the
  mode behaves as `off` until it is switched off (`bargeInFallback`); stopping a reading and saying
  nothing never counts. Where the echo comes back later than about 0.7 s, as over many Bluetooth
  speakers, a voice does not stop a reading: the stop button does.
- New: `VoiceTurns(echoGate:)` (`VoiceTurnsEchoGateOptions`, with `onDeviceChange`: tells it that
  the sound goes another way; by default only a browser does), `EchoGate` and `EchoGateOptions`,
  `BandMeter`, `VoiceFrame.bands` (filled by `EnergyVoiceDetector`), `wavSamples` and
  `EchoReferenceSound`, `DuckableSound` (a player that can be turned down, and says so with
  `volumeSettable`; `rampVolume(to:)`), `TimedSound` (a player that says where it is),
  `ChainedTransport.standBy`.
- Labels: `turns.leadAutoBargeIn`, `turns.hintReadingStop`, `turns.settling`, `turns.hintSettling`
  and `turns.hintReadingFallback` are new.
- **A chat's own language.** `setChatLanguage(language, sessionId:)`, `getChatLanguage`, the
  snapshot's `chatLanguage`, `LocalAgentController(appLanguage:)` and `chatLanguageOf(state)`:
  recognition and the voices of that chat take it from the next phrase on (a live model is connected
  anew in a quiet moment), and each message keeps the one it was produced in
  (`ChatMessageView.lang`), which reading it aloud takes. `langNow:` on the chained and Gemini Live
  transports, `VoiceTurns`, `VoiceChatChain` and `VoiceChatGeminiLive`; `VoiceLanguageAware` and
  `VoiceSession.languageChanged()`.

## 0.10.1

- The card of a voice conversation keeps the line breaks of what a call is given: code and text of
  several lines were shown as one line. What is said aloud is unchanged.

## 0.10.0

- `McpServersPanel(confirmClose:)`: asked before a server is switched off, its skills or apps are
  switched off, or it is signed out, so a host can stop what is answering first.
- **A voice task is gone on with, not started a second time.** Asked again for work that a task
  ended short of, or is still doing, the talking model started a new task from nothing. It is now
  told which tasks are not over with and goes on with one through `task_steer`; other work starts
  as before, and several tasks at once stay.
- **Spoken over, the voice dies away** instead of stopping mid-syllable: `fadeOutMs` (150,
  `voiceFadeOutMs`; 0 stops at once) on `VoiceChatChain`, `VoiceChatGeminiLive`,
  `ChainedTransport`, `GeminiLiveTransport`, `SpeechQueue` and `VoiceTurns`. A player or audio
  output that can turn itself down implements `FadingSound` (`rampVolume` does it with a volume);
  one that does not stops at once, as a device's own voice does.
- **After an interruption the model knows where you stopped hearing and what it had not said**,
  and goes on from there when asked to; nothing unsaid is read aloud by itself.
  `ChatMessageView.unheard`: spoken over before any of it was heard.
- `ChainedTransport(stopOn: VoiceStopOn.words)`: sound alone stops nothing, recognised words do.
  **Breaking for a transport or handlers of your own**: `onTranscript` takes `over`, `onError`
  takes `utterance`.
- **Voice turn by turn**, the ordinary chat by voice, one turn at a time:
  `AgentChat(voiceTurns: VoiceTurnsController(...))` of `voice_screen.dart` over the engine
  `VoiceTurns` of `voice_session.dart`. A waveform button in the message box; the box is the mode's
  face (bars while you speak, a countdown before your words are sent, dots while the agent works,
  lines while the answer is read; its height the same in all of them); the answer is read aloud
  with the microphone closed, its stop button ends the reading, and "read up to here" / "Finish
  reading" are in the transcript. `VoiceTurnsScreenOptions.bargeIn` (`VoiceTurnsBargeIn.off` by
  default): `confirmed` for headphones, where your words stop the reading, `instant`, where speech
  does. `VoiceTurns(echoTailMs:)` (600): how long after a reading its tail may still be heard. A
  spoken yes allows once, and only while one card is open: with several, each waits for its
  buttons. The conversation by voice (headphones) is as before.
- `ChatMessageView.byVoice` and `heardUpTo`, `AgentController.run(byVoice:)` and `markHeard`: what
  was said by voice and how far an answer was heard go to the model.
  **Breaking for a controller of your own** (a subclass of `AgentController`): `run` takes
  `byVoice`.
- `ChainedTransport.mute`, and `PausableVoiceDetector`: a detector that lets the device's
  microphone go while the agent works.
- `AgentChatTheme.turn` and `turnAnswer` (`--awr-turn`, `--awr-turn-answer`).

## 0.9.0

_2026-12-31_

- The generated catalogs and theme tokens carry the words and colours of voice turn by turn of the
  web chat.
- `VoiceChatWords.denyPhrases` (`denyPhrases` of a voice catalog): what says no and nothing else.
- **The end of a background task by voice is told at the first pause.** With the realtime voice it
  could be lost or come late: the app's own sentence was read by a second connection, which plays nothing
  when what it says is not the text to the letter. The talking model now gets the news as data
  (`VoiceAnnouncer`), says it in its own words and knows of it; a result it has already told is not
  told again. The chain has its model put it into words.
- The transcript shows the assistant's short reply, not the raw "Background task ...: finished"
  record (`recordUnseen`: kept in the agent's memory only). The whole text is on the task's card.
- **A voice task is called done only for what was done:** a model is asked whether its calls did
  all the person asked; when not, the task is `unfinished` ("not done",
  `VoiceTaskPhase.unfinished`), is told of as that, and `task_steer` goes on with it (a new task
  with the old request and the new words).
- The app's own words for an ended task (`tasksOver`, said only when no model can tell it) name
  the state and no longer read the answer aloud: it is on the screen.
- **Breaking for a host's own task words:** `VoiceTaskNews` takes `state` (`VoiceTaskEnd`) where
  it took `failed`; `VoiceTaskEnd` has `unfinished`.
- **A breath no longer stops the assistant** (the chain): `EnergyVoiceDetector` says whether a
  sound has the tone of a voice (`VoiceFrame.voiced`), and `bargeInVoicedMs` (default 100, 0 = off)
  of it is needed to stop the assistant at once. Loud sound without it goes to the recognizer, and
  stops the assistant when words are in it.
- The voice assistant's instructions: ask one short question first when something essential is
  missing; one short acknowledgement and no hesitation sounds; never say it is checking or sending
  without a task or a call; take a short "and?" as a question about the task.

## 0.8.0

_2026-12-31_

- **Background tasks by voice**: what a task spends counts in its chat's total; a chat left is
  kept until its task has put what became of it there; a token budget of the tasks
  (`VoiceTasksOptions.limits`, or a host's board) that is used up is asked about, and nothing
  starts until the person says yes.
- **The list of background tasks**: `VoiceScreenController(tasks:, onStopTask:)` lists them on the
  screen of a conversation, over the bar and the message box and beside a wide chat, also after the
  conversation (`VoiceTaskList`); a request says which task asks.
  `AgentChatVoiceParts.side` is a column beside a wide chat.
- `McpServersPanel(approvalMode:)`: each tool and group says what happens to a call now under the
  chat's mode and the person's permission. A tool with an interface is marked, and its row says
  when apps are off for the server.
- `McpServers.add` and `load` take a permission filed under a tool's own name (`docs__read.all`)
  as the one for the key the tool is mounted by (`docs__read_all`).
- `McpServers`: a tool a server no longer lists loses its "Always allow"; "Ask" and "Never" are
  kept, shown in `McpServersPanel` and can be forgotten (`unlistedChoices`, `forgetUnlisted`).
- `McpServersPanel`: the tools are grouped (for the app only, changes or deletes data,
  interactive, read-only), with a permission for each group and for all of them, and a filter by
  name for a long list. `McpServers.setToolPermissions` sets several at once.
- `McpServersPanel`: a tool only the server's app may call is marked "for the app only", and has
  its permission too.
- `thinkingChoiceLabel(l, id, fellBack:)`: a kept level the run's models do not offer reads as
  "Default (High not available for these models)".
- `McpServersPanel` asks before a server is removed, with its headers and sign-in;
  `confirmRemove` asks in the host's own way instead.
- `McpServersPanel`: "Always allow" on a tool that may delete or change data is warned first and
  kept only on the second press.
- **The button into a conversation stands in the message box**, in Send's place while there is
  nothing to send, and "/voice" starts the same. A press begun before the button took Stop's or
  Send's place, and any within 700 ms of it, opens no microphone; a key held down is one press. The
  same after a conversation, under the finger that pressed End. The start dialog's buttons that
  start, a request's Allow, Retry and an overheard line's Send take no press for their first 700 ms,
  so a double tap accepts nothing (`SettledPress`, exported for a host's own question).
  `VoiceScreenOptions.buttonPlace` (`VoiceButtonPlace.send` / `header`).
- Deleting the chat on screen opens the new one before the agent's memory of the old one is
  cleared, so what is written as it is left (a conversation by voice had not kept it yet) goes too.
- `pickerRows`, `PickerModel`, `togglePin`, `withRecent`, `pinnedMax` and `recentMax` are exported:
  a host's own model picker lists models as the chat's does, the pinned and recent ones on top.
- `AgentChat.showFilesPanel` and `showElicitation`: the web's names for the Files panel and for an
  MCP server's questions. `showFiles` and `showElicitations` still work and are deprecated.
- **The card for a change to a site with access set up** (the core's `egress.siteHeaders`):
  `ToolApprovalPrompt` draws `SiteWriteCard` (`ApprovalView.siteWrite`) - what is done in plain
  words and the method, the host, the whole address, the body (`readableBody`) and the headers'
  names, with "Allow once", "Always on the host" (that host's changes) and "No"; a `DELETE` is
  drawn as a warning, an agent on a server offers no "Always", the activity row names the host and
  the method, and a writing `web_fetch` is previewed by its method and address
  (`toolInputPreview`).
- `describeVoiceCall(VoiceCallPhrases(...))` says a call that waits for approval in the person's
  language: the sentences of a setting, a skill, a tool, and a tool's own where the host has one.
  It is what `VoiceChatWords(describe:)` takes; without it the call is said in English. Said aloud
  it is short - what is done and the one argument that tells which, by the tool's `title` -, and
  with `full: true` it is all of it, for a card (`VoiceApprovalRequest.detail`).
- **The words of a voice conversation from a catalog**: `voiceWordsFromCatalog(map)` makes
  `VoiceChatWords` from strings with the keys of the web package's 33 catalogs
  (`@dudko.dev/agent-web-ui/locales/voice/<tag>`). `englishVoiceCatalog` is the English one, the
  only one in this package.
- **The assistant's first sentence is said to its end**: for its first 2.5 s of sound the
  microphone is taken for silent (`openingGuardMs` of both transports and of `VoiceChatChain` /
  `VoiceChatGeminiLive`; 0 turns it off). `VoiceLead` says when a host's player starts each piece of
  a streamed voice.
- **Voice session** (`package:dudko_agent_flutter/voice_session.dart`): the logic of a hands-free
  conversation, as in the web package. `VoiceSession` (a `ValueListenable`) listens only from
  `start()` to its end, closes itself after a silence and at its longest, and asks for approvals by
  voice; `GeminiLiveTransport` holds the conversation with Google's Live API. The microphone and the
  loudspeaker are the host's (`GeminiLiveAudio`). `Endpointer` and `SentenceSegmenter` work on
  their own. New dependency: `unorm_dart` (MIT).
- **A voice conversation that drives a chat** (`VoiceChat`, same entry): what is said runs the
  chat's agent, its answer is read aloud, both are messages of the chat. By Google's Live API or by
  a chain of speech-to-text, the agent and text-to-speech (`ChainedTransport`, `SpeechQueue`), with
  the host's microphone and player. It acts only when it is spoken to (`listenFor`,
  `assistantName`, `sendOverheard`). On autopilot a write runs at once, also one that cannot be undone;
  `announce: true` has that one said aloud first and asked about when somebody speaks. Off, every
  request is asked. A yes said too early or too late has the question asked once more and never
  reaches the agent. With it `EnergyVoiceDetector`,
  `voiceWays`, and on the controllers `askAboutWrites`, `record`, `showSpoken` and `decide`
  (`ChatMessageView.written`), `ApprovalView.mcpSkills`. Needs the core release that has
  `RunOptions.toolApprovalMode` and `agent.decide`.
- **Several tasks at once, by voice** (`VoiceChat`, on by default; `tasks: null` for one run at a
  time): each request becomes a background task, with its status asked and told by voice, `tasks`
  in the snapshot and `stopTask`. New: `createApprovalReader` and the reply verdict `none` (words
  for somebody else leave the question waiting), `LocalAgentController.beforeTask` (a host's consent
  for tasks) and `taskHost`. The chain now waits 5 s to learn whether words were for the assistant,
  and then goes by its name and the talk. What a task of another chat asks for is always a
  question; `VoiceTasksOptions.onTaskEvent` / `onTaskEnd` tell a host of each task's run and what the
  person said for it (`VoiceTaskRun`); the next conversation on a host's board takes its tasks over.
  Needs the core release that has the task dispatcher.
- **The screen of a voice conversation** (`package:dudko_agent_flutter/voice_screen.dart`,
  `AgentChat(voice: VoiceScreenController(...))`, off unless given): a button into it, the
  dialog before a start with its price, limits and the autopilot warning, the microphone's
  indicator with the time wherever you are in the chat, a bar in the message box's place and, on a
  narrow or low chat, a screen of its own; approvals on a card, a failure with Retry. Where both
  side panels leave a wide chat's column too thin for them (a tablet), the header's button and
  indicator have a row of their own under it. It draws a
  `VoiceViewState` and opens no microphone. `AgentChatVoice` is the slot for a screen of your own.
- **A stop wins at the latest the second time** (`VoiceChat`). While a question waits, the words of
  an option answer it, also when the option is called "Stop" or "Cancel" - once: a stop phrase said
  again right after it stops everything, and so does the second "stop" in a row when several tasks
  go. With one run at a time such an option counts only when the person began to say it after the
  question was read out. `VoiceUserSaid.at` says when an utterance began. Accents count: "annulé" is
  no "annule", and of two options an accent apart the one that was said is taken.
- `LocalAgentController.run` shows the run as under way at once, also while the page context is
  still being read for it: `stop` works meanwhile. `RemoteAgentController.run` too; there `stop`
  works once the server has given the chat a session.
- **The card for a site the assistant asks to read** (the core's `EgressPolicy(ask: true)`):
  `ToolApprovalPrompt` draws `SiteConsentCard` - the host and the whole address, with Once, Always
  (that host) and No; `showSiteNote` (on `AgentChat` and `ToolApprovalPrompt`) hides the line
  saying "Always" adds the site to settings, and the row in the activity names the host.
- `CompactionView.fallback`: the compaction could write no summary, and the older part was
  shortened without one.
- **A chat goes on answering while you read another**
  (`LocalAgentController(backgroundRuns: const BackgroundRuns())`, off by default; needs the core
  release that has it). The chat list opens any chat and marks the ones answering, waiting for
  you, with a new answer or failed; drafts, attachments, the place in the transcript and the run
  time are kept per chat (without a `history`, one box keeps its text); at most 3 answer at once,
  one of them with a model on the device.
  `AgentChat` saves the chats that are not shown, those that ended while it was not mounted too.
- While several chats answer, `AgentChat` has what the web chat has: "Stop all"
  (`showStopAll`), the chat's name over the cards that ask you (`showCardChat`), the reason a
  message cannot go with a button to each answering chat (`showRunRefusal`), a sign on the chat
  list's button that another chat waits for you (`showChatActivity`, which also turns the list's
  marks off) and your own question before a chat that is answering is deleted
  (`confirmDeleteAnswering`).
- `AgentChatActions.save()`, `freeze()` and `hiddenDrafts`: a host saves every chat before it
  quits, stops the writes while it restores or erases them, and knows of unsent words in a chat
  that is not shown. `SlashCommand(startsRun: true)` is refused where a message is, its words kept.
  `stopHiddenChats()` stops every chat but the one shown.
- Opening the chat that is on screen, before its last save is over, no longer loads the older copy
  over the answer; a chat left with a save under way opens as it was left.
- `AgentComposerState.hasDraft` is true while the composer is taking dictation, as it is while
  it records.
- `LocalAgentController(onRunEvent:, onRunEnd:)`, as the web controller has them: each event of a
  run it starts with that run's id and session (`AgentRunInfo`), after `onEvent`; and the run's
  end, however it ended, before a follow-up begins.
- **Turning and resizing keep what is there.** Across the narrow width the chat stays one tree: the
  draft, the attachments, the place in the transcript, the panels' search, open folders and file
  preview stay. The graph's sheet follows the chat's box.
- **Low and narrow chats.** In a low chat (about 420 px or less, as a phone on its side with the
  keyboard up) the header is slimmer and the composer's toolbar joins the input's row where it
  fits. Messages waiting scroll in the room left, so the field and Send or Stop stay. The thinking
  level gives way before the model's name. Dialogs, deep folders and menus beside a notch fit.
  On touch, the approval buttons and the composer's chips are 44 px. A `composerBuilder` that
  stacks more around the composer gives it the room left (`Flexible`).
  `McpServersPanel(scrolls: false)` sits in a host's own scroll view.
- **Right-to-left messages.** Each message is laid out in the direction of its own first letter;
  code reads left to right.
- **The agent sets up its own app** (`createHostSettings` of the Dart core,
  `package:dudko_agent/host_settings.dart`; needs the core release that has it). A call that would
  change the app is asked on a card of its own (`ChangeConsentCard`: the host's words, what it is
  and what it would be, an action's address in full, no "Always allow"). `AgentChat(hostSettings:)`
  draws each change under its answer with "Undo" (`HostChangeNote`; `showHostChanges: false` hides
  them). `HostSettingsCard` is the built-in "App settings" card - a switch, and each tool "Ask
  every time" or "Off" - and `McpServersPanel(builtIn:)` draws it first, before the person's
  servers. `McpServersPanel(prefill:, onPrefillUsed:)` / `McpServerForm(initial:)` open the form
  with an address an action offered, ready for the person's key (`McpPrefill`).
- `McpServers` keeps the names `app_settings`, `get_app_settings`, `set_app_setting` and
  `run_app_action` for the app (`isReservedServerName`, whatever the case or the separators): a new
  server is not given one; a saved one keeps the name it has.
- A skin changed under an open chat (the host's `skin` or `theme`, to or from `glass`) keeps what
  is in it: the typed words, the transcript's place and what is open. The chat was built anew
  before.
- The chat's header fits every width: the usage line shows its parts in full and leaves out the last
  ones whole (it was cut at a fixed width), then the status its word, then the title is shortened.
  Pictures made and decision calls are part of the line, as in the web. In a low window (a phone on
  its side, large text) the words of an empty files panel scroll instead of running over its edge,
  and a side panel's title gives way to its buttons.
- **Search in the saved chats and in the files.** A field at the top of each panel: chats by title,
  then by what their messages say (a result opens the chat at the message); files by name, then by
  the text in them (a result opens the file's preview under its row). Plain substring search on the
  device, in any case, accents and width. Two settings, both on by default: `showChatSearch` and
  `showFileSearch` (on `AgentChat`, `ChatHistoryList`, `FilesPanel`, `showFilesPanel`);
  `chatSearch` / `fileSearch` take a search of your own. `ChatPeek` for a history that reads a chat
  without taking it as the one being written. `MessageList.reveal` (`MessageReveal`) brings a
  message into view and lights it.
- With iOS's Reduce Motion on, nothing in the chat travels, as with Android's animations off.
- The files panel: several files written before a frame is drawn no longer move the row that is
  held in place.
- **One writer for saved chats**, for the chat on screen and any other. In `AgentChat`: a save
  that failed is kept while the chat widget lives and tried again - once after 5 s, after another
  save succeeds and with the chat's next change; a chat deleted from the list is not written again
  by the run it had, nor by a save still on its way. The saves of one chat go one after another.
  A save the history has not answered after 4 s is reported as failed, kept and tried again, and
  the chat's next write goes; if the old one still lands over a newer one, the newer one is saved
  again. A chat whose first save failed is listed too, and
  opening a chat that could not be saved tries again. What could not be saved stays with the history
  it was for: after `history` changes it is never written into the other one, and is tried again if
  the first one comes back.

## 0.7.6

_2026-12-29_

- **`McpServers`: a change the vault refused is not half done.** A server that could not be removed
  was gone from the screen and back at the next start. Now it stays in the list with the reason as
  its error, and `remove`, `add` or `setEnabled` can be called again; the headers of a server that
  was not saved are not kept.

## 0.7.5

_2026-12-28_

- **macOS, `defaultVault(macOsDataProtectionKeychain: false)`: saved keys are found again.** The
  legacy keychain refuses the query the vault listed its entries with, so a key was saved and then
  counted as absent. The vault now keeps the list of its ids there itself. A key saved before this
  has to be typed once more.
- **`AgentChatActions`** (`AgentChat(actions: ...)`): "New chat" from outside the chat, as from an
  app's menu bar.
- **`AgentComposerState.hasDraft`**: whether something is typed, attached or being recorded and
  not sent, for a host that asks before it closes the app.
- `ChatHeaderStyle.buttonRadius` and `ChatIconButton.radius`: round buttons in a header drawn as a
  pill.

## 0.7.4

_2026-12-28_

- **A screen reader reaches the "/" command list**: it was in no node the reader walks, so a
  command could be neither heard nor pressed.

## 0.7.3

_2026-12-27_

- **A blocked step can be said in the host's words**: `AgentChat(blockedText: ...)` (and
  `MessageList`, `StepList`) takes the step's summary, which may be the raw error of the model's
  call, and returns what is drawn.
- **A key for a server on another computer over plain http, where the host turns it on**:
  `ProviderCredentialStore(plainHttpServers: true)` (`openai-compatible` only, bound to its
  origin; the key then crosses that network unencrypted). Off by default.

## 0.7.2

_2026-12-25_

- **An MCP server that could not be reached can be tried again by itself**: give `McpServers` the
  new `retryAfter` (`mcpRetryAfter`: after 5 s, 15 s, 1 min, then every 5 min). `retryFailed()`
  tries at once, for example when the app comes back to the front.
- A server's card has switches for its skills and its apps (`McpServers.setSkills`, `setApps`), and
  the "Add a server" form closes once the server is added.
- **A server added without authorization that asks for one has a Sign in button** on its card
  (`McpServers.canSignIn`); before, only Remove helped. The sign-in is kept once it worked.
- The model chip's menu is as tall as on the web, so the models are in sight under the thinking
  levels.
- Esc closes the files over a narrow chat opened by their button.
- **An attached file keeps its name in any script.** Letters other than Latin became `_`; a name
  over 80 characters lost its extension.
- `/think` with a level the model does not have keeps the text and says which levels there are.
  `SlashCommand.accepts` does the same for a host's own command.

## 0.7.1

_2026-12-25_

- **An MCP app drawn before its server was connected is shown once it connects.** It said "not
  connected" until Reload, for example after a restart of the host app. Give `McpAppHost` the new
  `connections`: a `Listenable` that notifies when a server connects or disconnects.

## 0.7.0

_2026-12-25_

- **Needs `dudko_agent` 0.3.0**, whose `McpTransportAuth.unauthorized` takes `refused:` (only a host
  with its own implementation of that interface has to change anything).
- **Hostile text no longer freezes the chat.** The Markdown parser is linear: a long run of blanks
  or marks in a heading, a list, a quote or a bare address, and a very wide table, could stop the
  app for seconds or far longer. A table's rule line now needs as many cells as its header (GFM); a
  table has at most 64 columns, its short rows are padded only as far as the text pays for, and
  emphasis nests at most 32 deep - past each, the marks are text. A nested list line shorter than
  the first one's indent no longer throws, and a rule line still being written is not drawn as
  text.
- **A nested list no longer loses lines.** An item indented less than the first one under the same
  item was cut past its marker; bulleted and numbered items mixed under one item showed only the
  first run (they are one list now, of the first one's kind); and a wrapped line under a nested item
  hid the nested items before it.
- **Reading an answer aloud** (`speakableText`, `splitForSpeech`) is linear on any text as well.
- **A workspace listing reads no file's content** (`PortVfsStore` is a `VfsHeaderStore`), and
  `WorkspaceFiles` lists once at a time, once more for what changed meanwhile.
- **A session the server no longer knows ends the run** (`RemoteAgentController`): the status is
  ready again with an error, waiting messages are offered as not delivered, and the next message
  starts a new session. New chat while a message is on its way no longer takes up its session, and
  New chat made right after a message sends nothing.
- **A refused stream is not asked for again and again** (`RemoteAgentController`, 400 / 401 / 403):
  the error is said once, and the stream is opened again when the headers are others, a request is
  accepted, the session changes, or at `reload()`. A long turn is folded in time that grows with its
  events, not their square.
- **A run left behind changes nothing in the chat shown after it**
  (`LocalAgentController.loadChat` and `reset`; `reset` now stops a run under way). What it was
  told and never took is offered when its own chat is shown again, as in the web UI, and
  `sendUndelivered` keeps the words while a run is still winding down. `AgentChat` does not open a
  saved chat whose read ends after a message was sent.
- **A tool call's row reads only as much of a value as it shows**, and an open row writes its
  details once, not on every rebuild.
- **An MCP App's WebView (Android, iOS, macOS) is heard only through its page's own relay.**
- **Two connects of one MCP server at once keep one connection**, and changing a tool's permission
  keeps the server's skill count.
- **No control character in a chat's title** (`chatTitle`): escape and other control characters of
  pasted terminal or PDF text are dropped from the first message before it becomes the title.
- **A large file that two windows write at once is stored** (`putBlob`): when another writer of the
  same bytes completes it meanwhile, the refused part no longer fails the write.
- **A long server name that is numbered never holds `__`** (`mcpServerNameOf`), which parts a
  server's name from its tool's.

## 0.6.1

_2026-12-24_

- **A turn carries its run's id and can be shown as interrupted** (`ChatMessage.runId`, `interrupted`, the label `answerInterrupted`), as in the web UI: a saved turn that was never finished shows without a spinner, and a `run.start` takes the place of the loaded copy of the same run.
- **What a saved turn was told or asked is read and shown** (`ChatMessage.queued`,
  `ToolCallView.unfinished`, `ApprovalView.unanswered`), as in the web UI: a message that had not
  reached the model is offered as not delivered, a request that was waiting reads as not answered and
  a call with no result as not finished. New labels `consentUnanswered` and `toolUnfinished`.

- **A run is resumable by one rule everywhere** (`runCanResume`, `lib/src/store/run_resume.dart`):
  the one the core applies when a resume starts (`resolveResume`): not complete, with steps left -
  or an Orchestrator run, whose graph carries on with none left - and an attempt that is a whole
  number from 1 (or none yet). The port-backed run store (`PortRunStore`), the move of the old
  database and the sembast store the app used before (`SembastRunStore.interrupted`) all use it, so
  that a run offered to resume is never one that is refused when it is resumed.
- **A workspace file whose base64 has no padding is kept.** The move of the old database reads a
  file as the core does (`VirtualFile.bytes`), so one it used to set aside as "the content is not
  base64" (no `=` at its end, or line breaks in it) is moved and listed; what really is not base64
  is still set aside. It takes `dudko_agent` 0.2.4, with which `PortVfsStore` stores
  such a file too. A file that a move has already set aside stays in the settings store
  (`sembast.files`).

## 0.6.0

_2026-12-21_

- **The move of the old database works on the web**: `migrateFromSembast` moves sembast_web's
  IndexedDB database onto `dudko_agent_store_indexeddb`'s `IndexedDbStorage`, with the same engine,
  fingerprints, snapshots and resume as on a device. `openLegacyDatabase(name, onBlocked: ...)` also
  detaches the tabs of the previous release: sembast_web does not close its connection when another
  tab asks for a newer version, so the open asks for version 3 (the stores are the same) and waits for
  them to close; afterwards sembast_web cannot open the database (`VersionError`), so nothing of the
  previous release writes to it again. The connection is read only for real (sembast's own read-only
  mode writes through on the web). `MigrationLock.beside(name)` is a Web Lock there (it throws
  `UnsupportedError` where there are none: no move without a lock). New: `legacyExists(path)`, which
  asks whether the old database is there without making it, by opening it (not by
  `indexedDB.databases()`, which Firefox before 126 does not have). Adds `idb_shim` and `path` as direct
  dependencies (both already in the resolution through sembast_web).
- **`startMove(path, ...)`: the first steps of a move, in the only safe order** - the move's lock,
  then the look at whether the old database is there (under the lock: another window may have
  deleted, moved or made it while this one waited), then the open (the fenced one, read only or
  writable). Returns a `MigrationStart` that holds the lock and the database (`database` is null
  where there is none: nothing to move, the lock still held), reopens the database for writing under
  the same lock (`openForWriting`: a launch that runs on the old data because the move did not
  finish) and lets go of both (`release`). A failure after the lock was taken lets go of it first.
  `migrationStatus` in a browser is `startMove` too (`lockTimeout` says how long it waits for the
  lock). Nothing else is to open the old database for a move or a launch.
- **`legacyExists` says "not there" only of a database that holds nothing.** In a browser a look that
  cannot be finished - the open is refused, a read fails, the transaction throws or is aborted - and
  a database that is there but not read as sembast's (object stores that are not its own, a meta
  record that does not say `sembast: <number>`, entries and no meta record) is a `StateError`, never
  "no": "no" is a fresh install (marked complete, the old data never moved). No object store at all,
  or sembast's stores with neither a meta record nor an entry, is "no".
- **A launch that runs on the old database, and "Delete everything", on the web**:
  `openLegacyDatabaseForWriting(name, onBlocked: ...)` opens the old database for a launch whose move
  did not finish (the old database is the data until it does): the same fence as
  `openLegacyDatabase` - version 3, the previous release shut out - with sembast's own, writable
  connection, where `databaseFactoryWeb` could not open it any more (it asks for 2). On a device it
  is sembast's own factory in `existing` mode. `deleteLegacyDatabase(path)` removes the old database
  (its file, or the IndexedDB database); in a browser it waits for the connections that are open to
  close and throws a `TimeoutException` after 10 seconds of being held up by a window that does not.

## 0.5.0

_2026-12-21_

- The device's storage is the storage contract's ports (`packages/agent-protocol/storage`):
  `PortChatStore`, `PortContextStore`, `PortSkillStore`, `PortRunStore` and `PortVfsStore` take a
  `StorageBackend` and do what the sembast stores did. **The package depends on the ports only**
  (`dudko_agent_store`, pure Dart), not on a backend: the app chooses one and adds it to its own
  `pubspec.yaml` (`dudko_agent_store_sqlite` on a device: `SqliteStorage.open(path)` is the
  `StorageBackend`), and sets `hooks: user_defines: sqlite3:` there if it builds SQLite from
  source. Nothing here pulls `sqlite3` or a native library into an app that does not use it, and
  the web build is unchanged (`dudko_agent_store` imports no `dart:io` / `dart:ffi`).
- **Migration**: an app that adds `dudko_agent_store_sqlite` gets `sqlite3` 3.x, which cannot be
  resolved next to `sqlite3` 2.x or `sqlite3_flutter_libs` (that package belongs to the 2.x line):
  drop `sqlite3_flutter_libs`, and move a direct `sqlite3` dependency to `^3.9.3`. Move the
  `hooks:` block that builds SQLite from source (if you had one) into the app's pubspec: only the
  ROOT package's `hooks` are read.
- A chat is saved with `messages.saveChat` and the base of its last read or save (the header's
  `changeSeq`): only the messages that changed are written, saves of a chat run one after another,
  and what another window of the app saved since is kept, not overwritten. Fixed on the way: a
  merge that happened while a run goes was undone by the run's next save, and the other window's
  turns were deleted - a save stays a merge until the view has taken what the merge brought
  (`ChatRecord.merged` now means "the other window's rows are not in the view yet"; a message that
  was still streaming when the merge happened may be stored twice, a copy and never a loss), and
  `AgentChat` shows the merged chat when the run ends. A save with no base (after the app reopened,
  or a view built elsewhere) used to replace the stored chat: it now reads it and merges. A turn
  followed from another window is never saved from here. A rename is one write (no read of the
  chat after it); the next save merges as usual.
- One key rule for every keyed record (chat ids, session ids, runs and their session, lessons,
  files): the id is `legacyId(key)` (`%` and control characters as `%XX`; `/50%.txt` is
  `/50%25.txt`), the key itself is kept as `legacyKey`, a read answers it. `keyOf` and `keyBack`
  are exported. A listing of files by prefix uses `legacyPrefix`.
- Files are read in ranges of 1 MiB (`blobs.get` with `offset` / `length`), not as one answer; an
  upload that was cut resumes from the parts the store holds; `PortVfsStore.all` and
  `PortRunStore.interrupted` read up to 8 records at a time. `clear()` is documented as not atomic
  (it deletes one chat at a time).
- `AgentChat.history` takes a `ChatHistory` (a new interface; `ChatStore` and `PortChatStore`
  implement it): source compatible for a host that passes a `ChatStore`. `ChatRecord` gains
  `loaded` and `merged`, and `ChatRecord.header` (a listing's record: no messages read, no count in
  the sidebar). `AgentChat` reports a failed save to `FlutterError.reportError` instead of throwing
  it into the zone.
- **The move from sembast** (`package:dudko_agent_flutter/migration.dart`, pure Dart: no Flutter,
  no SQLite): `migrateFromSembast(legacy: await openLegacyDatabase(path), backend: storage)` moves
  every store of the app's old database to the ports, and `isMigrationComplete(storage)` answers
  from one read of the new store (the old file is not opened) whether a start needs it.
  `markMigrationComplete(storage)` says there is nothing to move (a fresh install), so that the host
  has one flag to gate on, and `migrationStatus(storage, legacyPath: path)` also says whether the
  old file is the one that was moved. The old database is opened read-only (sembast's `readOnly`
  mode on a factory of its own, so the app's instance of the same file is neither shared nor closed:
  nothing compacted, every write refused) and is **never changed - it stays for three releases**.
  **The app never writes the new stores before the migration is complete, and never writes the old
  database after it**: until it is complete the migration may write a row again, and removes a row
  only when it wrote it itself for a record the old database lost since (a snapshot it keeps); a
  row it did not write is told, never removed. The move is
  resumable (the place is saved in `importState`, as `sembast:<store>` with the last key and `done`,
  after every 25 records or 8 MiB), idempotent (every write replaces by id), and checked again until
  it is complete: each store's place is kept with a fingerprint of the old store (a count and a hash
  of its records), and a store that is done but is not what was moved (the app ran between two
  starts, a downgrade and an upgrade) is moved again, the rows it wrote for records it lost removed.
  The migration moves ONE old database (the app has one); more would need a rule for rows of the
  same id. `resetMigration(storage)` starts it over before it is complete (a `StateError` after):
  it forgets the store names, the places and the fingerprints and removes what the migration wrote -
  the rows its snapshots name, no other - for a host that began with a wrong
  `MigrationOptions.storeNames`. Once complete, nothing is moved again: an old file that changed since (or appeared after
  `markMigrationComplete`) is told, `MigrationReport.legacyChanged`, never moved over the new store;
  the file's size and time kept for it are those of the file as `openLegacyDatabase` read it, and
  the store names are the ones the migration began with (another mapping before it is complete
  throws `ArgumentError`).
  One at a time across processes (`<database>.migrate.lock`, an OS lock: a second window waits, then
  finds it done; a process that dies gives it up by dying) and across isolates of one process (an
  owner file `<database>.migrate.owner`, which the OS lock cannot do; run the migration from one
  isolate all the same: a run that sees another finish what it is doing stops). A caller that gives
  up waiting no longer lets the one behind it in while the lock is held. Each store is checked
  before it is called done: the records are planned again, read back from the new store and compared
  - the count and a hash of the content (the sums of SHA-256 digests, so the order does not matter)
  - and the rows each port lists are counted apart (`StoreReport.rows`), so a missing row shows and rows of others are told; a
    record that reads back wrong is written once more and counted (`StoreReport.rewritten`: 0 for a
    run that was only cut short), and if it still does not, `MigrationMismatch`.
    `MigrationOptions.storeNames` names the stores a host called differently. Ids are the live stores'
    own `keyOf` rule (tested against `fixtures/legacy/ids.json`), and a message of an old chat gets
    the id the contract's rules give it (no id: `legacy-` + base32 of the SHA-256 of the chat's `id`
    field (else its key), `\n`, index; a repeated id: `~k`, the original kept in the chat's leftover:
    a store refuses a `legacyKey` on a row whose id is not its encoding). **Nothing the old database
    held is dropped**: chats, memory (sessions), the notebook, runs, files (a large one as a blob),
    user skills, facts and the vectors go to their ports; `model_listings` and the main store
    (settings, model, consent, last backup) go to the settings port, namespaces `model_listings` and
    `main`; what the ports have no place for - a chat's unknown field or a field that was `null`, a
    file's `updatedAt`, a record that is none of its store's kind, a store of another name, a key that
    is not text - is carried whole in the settings port's namespace `sembast.<store>` (`value:<key>`
    for a record, `leftover:<key>` for fields beside a moved record), with a note in the report; a
    default filled in for a field a chat lacks is a note too. Search vectors of another model than the
    new store's stay in the old database, with a note: they are derived data, made again from the
    text, and go when sembast is removed. A large database is moved a record at a time: the memory the
    move adds does not grow with the number of records (the old store holds the whole database in
    memory once it is open - that is sembast, not the move), and no call is bigger than a 1 MiB part
    of a file. The app does not use the new store for what is being moved until
    `isMigrationComplete` (the switch of the app is a later change).
- Deprecated, and removed three releases after the one that deprecates them (with the `sembast`
  and `sembast_web` dependencies): `ChatStore`, `SembastContextStore`, `SembastSkillStore`,
  `SembastRunStore`, `SembastVfsStore`. They work as they did.

## 0.4.3

_2026-12-19_

- `AgentChat` with `history` opens the latest saved chat at mount (unless `chatId` names one), and a conversation that has not begun gets a chat id of its own: never the agent's default session, which an earlier chat may hold.
- A running chat is saved as it goes: after every model call that finishes, every message added, every step that ends, and when the app leaves the screen or the chat closes - an app killed mid-run reopens with its progress. Streamed words alone write nothing.
- `ChatStore` compares by value (same database, store and sync scope): a host that builds a new one each frame no longer makes the chat re-read its list and bind its chat again.

## 0.4.2

_2026-12-18_

- The graph sheet takes the chat's own box (`showGraphSheet(within:)`, passed by `AgentChat`), not the whole screen: an app that frames the chat keeps its bars. It stays clear of the status bar, the notch and the home indicator, so on an iPhone its close button is no longer under the status bar.

## 0.4.1

_2026-12-18_

- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

## 0.4.0

_2026-12-17_

- Page context, as the web has it: what the person is looking at, read when a message is sent and
  passed with it. `PageContextOptions` (`PageContextCollect`: `url`, `path`, `title`, `language`,
  `referrer`, `focus` + `focusValues`, `selection`, `viewport`, `scroll`, `headings`, `time`,
  `colorScheme`, `device` - every one OFF by default; `extra`, `include`, `exclude`, `maxChars`),
  a port of agent-web-ui's collectors with the same keys, rules and caps (a secret field's value
  never, an address without its query). On Flutter web it reads the page the app is in - its own,
  or the host page of an element embedding, the focus and the selection outside Flutter's view -;
  in an iframe `frame: PageContextFrame(allowedOrigins:)` takes what the host page posts in
  (`dd-agent:page-context` messages from the parent window and an exact origin only; a request
  per message, never to `'*'`); anywhere `extra` gives the host app's own screen. Both controllers
  take `pageContextOptions:` (`setPageContextOptions`, `previewPageContext`); the remote one sends
  it as the message's `context`. `run` and `send` take `context:` (`{}`: none for that message).
  The composer's "Sharing: …" chip (`AgentChat.pageContext`, `showPageContext`,
  `AgentComposer.pageContext`) opens to exactly what goes, with "Don't share with this message".
  `LocalAgentController(pageContext:)` still works: its entries go on top of the options.
- A page previewed with `htmlScripts: true` runs its scripts on Android, iOS and macOS, as on the
  web: the WebView's own page (`buildSandboxedHostPage`) had a policy of its own,
  `script-src 'none'` and `img-src 'none'`, and a `srcdoc` frame inherits its parent's policy, so
  the document's scripts were refused even when allowed - and a `data:` picture was refused in
  every preview. The page's policy is now the frame's, word for word (`sandboxedHostPolicy(scripts)`,
  a function now, was a constant): `script-src 'unsafe-inline'` with scripts and `'none'` without,
  no network source, `frame-src 'none'`; the page still has no code of its own, the frames keep
  their sandbox (`allow-scripts` only with scripts, never `allow-same-origin`, no top navigation,
  no popup). Checked in WebKitGTK 2.52: with scripts the document's scripts and handlers run and a
  `data:` picture loads, while `fetch`, XHR, WebSocket, pictures and frames from an address, its
  own navigation away, the top page's navigation, a popup, the parent document and storage are all
  refused; without scripts nothing runs.
- The composer's menus are popovers, as on the web (`.awr-menu`): on a wide window the model,
  thinking and consent menus spanned the whole window. A left-aligned menu is now as wide as its
  rows (at least 220 px), at the chip's left edge, moved in to keep 248 px of room
  (`max(8, min(chip.left, width - 248))`); a right-aligned one ends at the chip's right edge; both
  are limited to the room on their side within the 8 px gutters. A row's group note or description
  wraps to a line of its own at the end when it does not fit beside the words (the web's
  `flex-wrap`), so nothing overflows at 320 px. The model picker is the app's `.dialog.picker`
  (`min(720, width - 24)` x `min(760, height - 24)`, full screen at 600 px and below; was
  560 x 640), the files dialog `.awr-filedialog__panel` (760; was 720).
- Files dropped onto the chat and pasted into the composer become attachments, as the React
  composer's do: through the same checks, bounds and notices as "+", with the drop hint
  ("Drop files here to attach them", `.awr-dropnote`) over the drop zone - `AgentChat`'s whole
  panel, a lone `AgentComposer` itself or its `dropZone`. Drops on macOS, Windows, Linux, the web
  and Android (`desktop_drop`); Ctrl+V / Cmd+V of files copied in the file manager and of a
  picture when the clipboard holds no text (`pasteboard`; `clipboardComposerFiles`,
  `ComposerAttachmentOptions.paste`), the page's `paste` event on the web, a picture Android's
  keyboard inserts. Text pasted stays text. `dropAndPaste: false` turns it off.
  `PickedFile.unread` / `PickedFile.size`: a file over every bound is refused without being read.
  `ChatDashedBorder` takes a `width`.
- A page's preview renders on Linux and Windows: the preview there shows its source with a button,
  "Open <name>", that opens the same device page the WebView gets on Android / iOS / macOS
  (`buildSandboxedHostPage`: the policy first, no network, the shell and the document in sandboxed
  frames) in a window of its own - `desktop_webview_window`, the plugin MCP Apps already use there
  (`SandboxedWindowSurface`, `preview_window.dart`). The window is sent to one `data:text/html`
  address holding the page, goes there once and after it loads only its own frames, hears nothing
  and is sent nothing, keeps WebView2's data in a folder of its own, and closes with the preview,
  when the file changes and when another is opened. A page too large for a window's address
  (`previewWindowMaxUrlChars`) and a device without a web view runtime keep the source, said so.
  `SandboxedFrame` takes a `title` (the file's name); `openPluginWindow` a `dataFolder`.
- What a tool made is shown in the transcript, as the React package shows it: `GeneratedMedia`
  (a picture inline from the workspace, opened in the viewer, with the reference pictures named
  under it; audio through the host's `AgentChat.audioBuilder`, else a file chip) and
  `AudioTranscript` (what a recording said, folded). `AgentChat.mediaBuilder`,
  `TranscriptOptions.showMedia`, `MessageList.mediaBuilder`; `ChatMessageView.media` /
  `.transcripts` (`MediaView`, `TranscriptView`).
- `DeviceModels`: the list of models on the device, host-driven (no engine here) - each with its
  licence, size and fit, a consent before a byte is fetched (`onDownload` only from its confirm),
  the progress with Stop, Delete asked first, the total; dialogs at most 440 px wide; `show*`
  flags and builders for the host's lines, buttons and consent words. Its parts
  (`DeviceModelCard`, `DeviceModelButton`, `DeviceModelConsent`, ...) are exported. Moved from the
  Flutter app, which now uses it.

## 0.3.1

_2026-12-17_

- An MCP App's own "Full screen" button works on macOS: the WebView there is a native view that
  gets the mouse itself, so the `Listener` around it never heard a press and every
  `ui/request-display-mode` was refused. The WebView page's relay now sends, beside each message,
  whether OUR page had the person's transient activation as it arrived
  (`navigator.userActivation.isActive`: a click in the app's cross-origin frame activates every
  ancestor document), and an app message that carries it counts as a press in the frame
  (`McpAppSurfaceMessage.activated`). Only the boolean is read, only from the relay's own field
  beside the data: a field of the same name in the app's message is its data and ignored. Without
  `navigator.userActivation` (WebKit before Safari 16.4) the press is the pointer down, as before.
- A slow drag or a gentle fling up from the end of the transcript moves it with the keyboard
  open: the keyboard's inset changes the viewport by a fraction of a pixel from frame to frame,
  and each change pulled the view back to the end. A change of the viewport alone (nothing
  arriving) now keeps the view's distance from the end, and a move up that leaves the view more
  than 2 px above the end is the person's, however small each step of it was.

## 0.3.0

_2026-12-17_

- A loopback MCP sign-in can open its page in a sheet INSIDE the app: `McpServers(signInSheet:)`
  takes an `McpSignInSheet` (`open` / `close`) used instead of `systemBrowser`; the sheet is
  closed once the loopback listener has its one answer (or the sign-in fails or times out), and
  a sheet the person closed first ends the sign-in. It is how a host signs in on iOS before 17.4,
  whose system sheet cannot come back to an https app link (an `ASWebAuthenticationSession` that
  watches for no callback). `mcpOperatingSystemVersion` is exported.
- The transcript no longer jumps while an answer streams: `MessageList` scrolls through
  `FollowScrollController` (exported; a port of the React package's `useFollowScroll` and
  agent-web-ui's `followsAfterScroll` / `endGap`, with `followRejoinPx`, `followLeavePx`,
  `followOpenedSettle`). At the end the position is corrected DURING LAYOUT, so every piece is
  drawn at the end in its own frame - before, each piece was drawn one frame below the end and
  then jumped there (`jumpTo` after the frame, up to three times, which also ended a drag). A
  person who moved up more than 2 px stays where they read, also when the activity above grows or
  folds (what is at the top of the view is kept in place); back within 80 px of the end it follows
  again; their own message takes the view to the end; a chat opened is shown at its end and its
  late parts are followed until it is touched (10 s at most); the keyboard keeps the last line
  above the composer. Never animated.
- macOS: the WebView of an MCP App and of the sandboxed preview no longer sets a background
  colour there. webview_flutter does not implement it on macOS and threw, so the frame never
  loaded; the view keeps WebKit's own background on a Mac.
- MCP sign-in through an https app link: `McpServers`' default browser is now
  `flutterWebAuthBrowserFor(redirectUrl)`, which hands `flutter_web_auth_2` an https redirect's
  exact host and path (`mcpWebAuthOptionsFor`) and refuses an https callback where the system
  cannot catch one - iOS below 17.4, macOS below 14.4 (`mcpHttpsCallbackProblem`). A custom
  scheme works as before. `mcpLoopbackRedirectUrl` and `mcpLoopbackCallbackPath` are exported.

## 0.2.0

_2026-12-16_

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
- The chat drawn one to one with the web chat (the React package's `<AgentChat>` with
  agent-web-ui's `styles.css`) instead of Material controls: the web's icons, buttons, chips,
  menus, cards and side panels, the saved chats and the files as side panels (a sheet over a narrow
  chat), the consent mode and the model / thinking level as chips in the composer's toolbar, the
  web's control sizes by pointer (`coarsePointer`). New: `defaultHistoryOpen` /
  `defaultFilesOpen`, `stoppableSubagents`; `TranscriptOptions`' `showTiers`, `showDecisions`,
  `showReplanFailed`, `showSubagents`, `showNotes`; `AgentComposer`'s `approvalMode` /
  `onApprovalMode`, `showTimer`, `toolbarEnd`, `compactWidth`; the parts as public widgets
  (`AwrIcon`, `ChatButton`, `ChatIconButton`, `ToolbarChip`, `ChatMenuAnchor`, `ChatCard`, ...).
- `AgentChat`'s header takes a host's own parts: `headerStart` (before the title), `headerEnd`
  (after the files button) and `headerStyle` (`ChatHeaderStyle`); on a glass preset a host's
  header part is a pane of its own.
- `AgentChat.contentBuilder`: an answer's text drawn the host's way (the React package's
  `renderContent`), the bubble kept.
- Read aloud (`AgentChat.readAloud`, `ReadAloudControl`, `ReadAloudController`): a Listen button
  under each finished answer, the answer read as words in its own language - through the device's
  voices (`createDeviceSpeaker`; the browser's `speechSynthesis` on the web) or a provider's voice
  (`createAudioSpeaker`). No speech or audio plugin comes with this package.
- Voice messages (`AgentChat.voiceMessage`, `ComposerVoiceMessageOptions`): a wave button records
  a message and attaches it; dictation through a provider's speech-to-text
  (`createRecordingRecognizer`). The microphone is a seam you supply (`AudioCaptureLike`);
  `AudioRecorderController` is the logic without the composer.
- `AgentChat.showFiles: false` drops the Files panel and its button while the file chips stay;
  `showFileChips` and `keepAttachments` added.
- `LocalAgentController(pageContext:)`: what is on the screen, handed to the core's page context
  with each message the person sends.
- The MCP servers screen drawn as the app draws it (cards, a switch per server, the tools behind a
  disclosure, Add a server as a form); `mcpServerNameOf` names a server from what was typed or
  its host.
- The model chip shows a short label when the full one would be cut on a narrow toolbar.
- Needs `dudko_agent` 0.2.0.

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
