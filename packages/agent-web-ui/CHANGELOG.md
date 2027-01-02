# Unreleased

### :tada: Enhancements
- `VoiceTurns.reviewBargeIn()`: a host whose answer to `bargeInBlocked` changed while a reading goes on says so: the reading is closed over from there, and what was heard over it is not taken
- `VoiceViewState.voiceInterrupts` (false: the person's voice cannot stop a reading of the conversation, and the face says so; label `voice.hintSpeakingNoVoice`)
- **Voice turn by turn: stop a reading by speaking over it, on a loudspeaker too.** With `createVoiceTurns({ bargeIn: 'auto' })` the microphone's detector goes on while an answer is read and an echo gate compares what it hears with what is played: a voice over the reading turns it down and, where the microphone does not follow it down, stops it - and no more. While a reading sounds no recording is made, and after it none before its echo is expected to be gone and the room is quiet, and never sooner than with `'off'`: the request is said once it listens (`snapshot.settling` until then). Where your voice stopped the reading, or it heard before that a voice that was not the echo, it asks to say it again (so does a "yes" said to a request for approval before it listens); 10 s after the reading (`VOICE_TURNS_SETTLE_MOST_MS`) a sound with no voice in it holds the recording off no longer; a voice still going on then is not taken - it asks to say it again and records from the next pause. A knock or a ticking clock now and then is not taken for a voice. Stopping a reading takes a second or two of continuous speech; a single short word may not, and a voice barely louder than the loudspeaker may not at all - the stop button does. It needs the reading's samples and a volume it can turn down: with `speak` (a browser's own `speechSynthesis`), with audio that cannot be decoded, with a detector that gives no speech bands, or where the volume cannot be set (a browser on iOS) it behaves exactly like `'off'`, which stays the default, and `snapshot.bargeInUnavailable` says why. After your voice stopped a reading, or where something you said was not taken, it records again only after 2 s of quiet (`VOICE_TURNS_AFRESH_MS`). Where the microphone twice follows a turned-down reading - it was the reading itself - the session behaves as `'off'` from then on (`snapshot.bargeInFallback`); stopping a reading and saying nothing never counts. Where the echo comes back later than about 0.7 s, as over many Bluetooth speakers, a voice does not stop a reading: the stop button does
- `createEchoGate` (the judge of `'auto'`, its thresholds options: `createVoiceTurns({ echoGate })`; `echoGate.onDeviceChange` tells it that the sound goes another way, by default the browser's `devicechange`), `createBandMeter`, `bandFrames`; `VoiceFrame.bands` from the built-in detector; a speech queue can be turned down (`duck`, `duckable`) and says nothing of where it is once its player has stalled
- Labels: `turns.leadAutoBargeIn`, `turns.hintReadingStop`, `turns.settling`, `turns.hintSettling`, `turns.hintReadingFallback` and `turns.hintReadingNoVoice` are new
- `createVoiceTurns({ bargeInBlocked })`: the host says where nobody can be heard over a reading; that reading is as with `'off'`, and `bargeInUnavailable` is `'speaker'`
- `bargeIn: 'auto'` is marked experimental: on real devices a voice often does not stop a reading with it
- **A chat's own language.** `setChatLanguage(language, sessionId?)`, `getChatLanguage(sessionId?)`, the snapshot's `chatLanguage`, the `appLanguage` option of the controller and `chatLanguageOf(state)`: recognition and the voices of that chat take it from the next utterance on, and each message keeps the one it was produced in (`ChatMessage.lang`), which reading it aloud takes. `lang` of the chained, Gemini Live, Gemini duplex and OpenAI Realtime transports may be a function; `VoiceSession.languageChanged()` tells a live model
- Labels: `voice.duplexBilling`, what a screen says where Google's duplex way (`gemini-duplex`) is
  offered: every connected minute is billed, silence too, and it costs much more than the ordinary
  live way. In words, with no amount.

### :boom: Changes
- **`GEMINI_DUPLEX_PRICE` is removed** from `@dudko.dev/agent-web-ui/voice-session`: the library
  compiles in no price, which goes stale unnoticed. A host that imports it drops the import; one that
  shows an amount shows its own (`voiceWays({ pricePerMinute })` stays and passes it through), and
  `onUsage` still says how many seconds of audio a conversation used.
- The built-in detector posts no frame while it is paused (its worklet had posted silence). A page that serves its own copy of the worklet (`workletUrl`) needs the text of the new `VOICE_DETECTOR_WORKLET`

# 1.19.0 / 2027-01-01

### :tada: Enhancements
- `styles.css`: the way to the microphone in a voice conversation's bar (`.awr-voicebar__allow`, `.awr-voicebar.has-help`) and in the line that says why turn by turn stopped (`.awr-turnsclosed.has-help`, `.awr-turnsclosed__help`)
- `createVoiceChat` and `createVoiceTurns` take `needsPress(request)`: such a request is allowed by a press of its card alone - no spoken yes, no autopilot; a spoken no still declines in a conversation. Off by default. `VoiceApprovalRequest.strict` makes one request stricter than its conversation (never looser); `voiceAutopilotStep` takes `needsPress`

### :bug: Fixes
- The card of a voice conversation keeps the line breaks of what a call is given (`describeVoiceCall` with `full`): code and text of several lines, and a tool's own summary, were shown as one line, where a `// comment` seemed to cover the code after it. What is said aloud is unchanged

# 1.18.0 / 2027-01-01

### :tada: Enhancements
- **Spoken over, the voice dies away** instead of stopping mid-syllable: `fadeOutMs` (150, `VOICE_FADE_OUT_MS`; 0 stops at once) on the chained transport, Gemini Live, Gemini duplex, OpenAI Realtime and `createVoiceTurns`. The microphone hears from the first word, and what dies away is kept out of it as the voice is. A browser's own `speechSynthesis` voice has no volume to turn down and stops at once. A custom audio output may have `fadeOut(ms)`
- **After an interruption the model knows where you stopped hearing and what it had not said**, and goes on from there when asked to: the next run of the chat (chained transport, with and without tasks), Gemini Live, OpenAI Realtime, Gemini duplex at its next connection, and the memory of a live conversation. Nothing unsaid is read aloud by itself. `ChatMessage.unheard`: spoken over before any of it was heard
- `createChainedTransport({ stopOn: 'words' })`: sound alone stops nothing, recognised words do; `onTranscript` then says what sounded `over` them

### :boom: Changes
- **Voice turn by turn: the microphone is closed while an answer is read**, so a loudspeaker is no longer taken for the person. The stop button ends the reading. `createVoiceTurns({ bargeIn })`: `'off'` (default), `'confirmed'` for headphones (words stop the reading, its own words are dropped), `'instant'` (speech stops it at once). `echoTailMs` (600): how long after a reading its tail may still be heard
- Labels: `turns.leadBargeIn` and `turns.hintReadingBargeIn` are new; `turns.lead` and `turns.hintReading` now tell of the stop button

### :bug: Fixes
- Voice turn by turn: a spoken yes answers a request for approval only while it is the one card open. With several open, or when another comes while one is asked about, each waits for its buttons: a yes could not say which
- **A voice task is gone on with, not started a second time.** Asked again for work that a task ended short of, or is still doing, the talking model was told to start a new task, and the tasks piled up, each from nothing. It is now told which tasks are not over with, before it calls (the chain) and in the answer to `task_start`, and goes on with one through `task_steer`; other work starts as before. Several tasks at once stay. With a core whose dispatcher has no `openTasks`, only the words of the instructions change
- The dialog a voice mode starts with opens with nothing ringed: the focus is on the dialog, not on the first thing in it that takes a press. "Change in settings" of voice turn by turn is as wide as its words, so its focus ring is theirs, not the row's


# 1.17.0 / 2026-12-31

### :tada: Enhancements
- **Voice turn by turn** (`./voice-session`): `createVoiceTurns`, hands-free and one turn at a time in the ordinary chat. A pause ends the phrase, a countdown, the words go as the person's message, the microphone is closed while the agent works, the answer is read aloud, speaking stops the reading and "finish reading" goes on from where it stopped. With the `turns` group of the labels in all 33 languages, its styles, and `denyPhrases` in the voice words
- `ChatMessage.byVoice` and `heardUpTo`, the controller's `markHeard`, and `byVoice` / `readAloudUpTo` of a run

### :boom: Changes
- The labels of a recorded voice message are gone (`recordVoiceMessage`, `recording`, `recordingDone`, `recordingCancel`, `recordingLimit`)

### :bug: Fixes
- The microphone button in the bar of a voice conversation no longer has the browser's grey square around it
- **A voice task is called done only for what was done.** After a task by voice ends, a model is asked whether the calls it made did all the person asked. When not (a draft where sending was asked, a question back), the task's `state` is `'unfinished'` (a new value of `VoiceChatTask['state']`), it is shown as "not done" (label `voice.taskUnfinished`), is told of as that, and `task_steer` goes on with it: a new task with the old request and the new words. `VoiceChatTask.result` keeps the whole text of what became of a task, for its card
- `VoiceTaskNews.state` also gives `'stopped'` and `'unfinished'`, `taskMessage`'s `state` `'unfinished'`; a host's own words must take them
- The app's own words for an ended task (`tasksOver`, said only when no model can tell it) name the state and no longer read the answer aloud: it is on the screen
- `VoiceTransport.announce(note)` and `note(text)`: a model that talks is handed what the app has to tell as data and says it in its own words. `ChatExchange.unseen`: kept for the agent, not shown
- **A breath no longer stops the assistant** (the chain): `createEnergyVad`'s detector and `VOICE_DETECTOR_WORKLET` say whether a sound has the tone of a voice (`VoiceFrame.voiced`), and `bargeInVoicedMs` (default 100, 0 = off) of it is needed to stop the agent at once. Loud sound without it goes to the recognizer, and stops the agent when words are in it. A page that serves its own copy of the worklet must update it
- The voice assistant's instructions: ask one short question first when something essential is missing; a single short acknowledgement and no hesitation sounds; never say it is checking or sending without a task or a call; take a short "and?" as a question about the task
- **The end of a background task is told at the first pause.** With the realtime voice it could be lost or come late: the app's own sentence was read by a second connection, which plays nothing when what it says is not the text to the letter. The talking model now gets the news itself, so it also knows of it; a result it has already told is not told again. The chain has its model put it into words
- The transcript shows the assistant's short reply, not the raw "Background task ...: finished" record (it is kept in the agent's memory; the whole text is on the task's card)

# 1.16.0 / 2026-12-31

### :tada: Enhancements
- `ApprovalView.beyondGrant`: a request for a tool outside what a schedule's run was allowed (a core that says so) is asked, on a voice conversation's autopilot too, and offers no "Always allow"
- **What a voice conversation says and listens for, in 33 languages** (`./locales/voice`): `loadVoiceWords(tag)`, a file per language (`./locales/voice/<tag>`) and `voiceWordsFromCatalog` for your own. Phrases, and the options of a question, are also heard when they are written without their accents ("zrus to" for "zruš to") and in scripts without spaces. While a question waits, the words of an option answer it, also when the option is called "Cancel" or "Stop" - once: a stop phrase said again right after it stops everything, and so does the second "stop" in a row when several tasks go
- `run`'s `before`: what must be done before the agent is given a message (the chat's history fitted to a smaller window). The message is shown in its chat at once and stays that chat's if another is opened meanwhile; Stop gives it back
- The voice screen keeps all of it in view in a low or small chat (a phone on its side, large text): the circle shrinks, then the hint goes, and a long request scrolls in its card with its buttons in view. The start dialog keeps its buttons in view, its words scrolling over them with a sign that there is more
- `describeVoiceCall(phrases)` (`./voice-session`): what a conversation by voice says of a call, in your language (`words.describe`), with tools you say whole. Aloud it is one short sentence - what is done, by the tool's title (`toolTitle`) or name, and the one argument that tells which - and says when something is left out; the card has all of it
- `VoiceViewApproval.auto` (`./voice-session`): a request that runs by itself after a wait is drawn with your line in place of what to say, and one button that stops it
- **What a conversation by voice is drawn from** (`./voice-session`): `VoiceViewState`, `voiceViewStateOf`, `voicePhaseOf`, `voiceProblemOf` and the texts of each state; the `voice` group of the labels in all 33 languages (`microphone` translated too) and the styles of the voice screen, bar, dialog, header indicator and the message box's button (a cross-fade with Send); the `/voice` command's description is `commandDescriptions.voice`. The assistant's name (`assistantName`, `voiceAssistantName`) and words it heard and did not take as said to it (`overheard`) are part of the state
- `ChatSaver.saveNow` writes what an answer under way has so far (with drafts on), for the chat on screen and the others it saves, without waiting for the draft's time: for a page that is hidden or closed. It also waits for the last write of a chat whose run has just ended
- The controller's `stopChat(sessionId)` stops the run of one chat, shown or not; the snapshot's `backgroundRuns` says whether a chat left goes on answering. The labels of a chat with a new answer, of deleting a chat that is being answered and of "Stop all" (`chatNewAnswer`, `deleteAnsweringChat`, `stopAll`) in all 33 languages
- The controller: `onApprovalModeChosen` (a consent mode the person picked, not the shown chat's mode changing), `runsHeld` (no run starts while it answers `true`), `followRefusals` (a refused `run` nobody asked about, with its words), and the refusal `not-ready` for a run asked while the agent is built again. "Send" of undelivered messages keeps them when no run can start.
- A write the assistant asks to make to a site with access set up (the core's `egress.siteHeaders`): `ApprovalView.siteWrite` from the `tool.approval-requested` event - method, address, host, body and the names of the headers
- For that write's card: its styles and labels in all 33 languages, `readableBody` (a body as it is shown: JSON laid out on lines, unseen characters written out) and `toolInputPreview` (a writing `web_fetch`'s row reads as its method and address)
- A site the assistant asks to read (the core's `egress.ask`): `ApprovalView.site` (`host`, `url`), and the card's styles and labels in all 33 languages
- **A chat goes on answering after another one is opened:** the controller's `backgroundRuns` (`true` or `{ maxRuns }`, off by default). The snapshot's `chats` marks the other chats, `stopAll` stops every one, `runRefusal` and `run`'s `onRefused` say why a run over a limit is refused (3 chats at once, one of them on the device's model), and `followHiddenChats` hands the hidden ones to `ChatSaver` (`RunRefusal`, `ChatActivity`, `HiddenChatFollower`)
- Two options of the controller for what a host keeps per run: `onRunEvent(event, run)` gets every event with `{ runId, sessionId }` of its run, and `onRunEnd(run, outcome)` is called when a run is over, however it ended (`AgentRunInfo`, `AgentRunOutcome`)
- A change of the app the assistant asks for (`createHostSettings` of the core): `ApprovalView.change` from the `tool.approval-requested` event, the types `ApprovalChange`, `HostChangeInfo`, `HostChangeState` and `HostSettingsHandle`, styles for the consent card, the line with "Undo" and the "App settings" card, and their labels in all 33 languages
- **A voice session, `./voice-session`:** the logic of a hands-free conversation, with no UI. `createVoiceSession` (listening, thinking, speaking, background work, a silence and a duration limit, the microphone's state at every moment), `createChainedTransport` (your speech-to-text, answer and text-to-speech), `VoiceTransport` for another one, and the parts: `createEndpointer`, `createSentenceSegmenter`, `createSpeechQueue`. The person can speak over the agent, and the session says which part of the answer was said, and when each utterance began (`at` of its `user` event)
- **A voice conversation that drives a chat** (`createVoiceChat`, `./voice-session`): speech and answers are the chat's messages; a chained, a Gemini Live, an OpenAI Realtime or a Gemini duplex transport; autopilot, on which actions run without a question, also ones that cannot be undone, while what a person has to decide is still asked (`announce: true` says such an action aloud first and waits); it is always off with an agent on a server, whose requests are a person’s. With it: `createBrowserVoiceDetector` (a speech detector with no model), `voiceWays`, partial words (`onPartial`), and in the controller `askAboutWrites`, `record` and `showSpoken` (`ChatMessage.written`, `ApprovalView.mcpSkills`)
- **Several background tasks in a voice conversation**, on by default with an agent in the page: `createVoiceChat` starts, follows, corrects and stops them by voice, says when one is over, and gives the list as `snapshot.tasks` (`VoiceChatTask`), with `stopTask`. A task is asked in the person's own words only. `tasks: false` keeps one run at a time. The controller's `taskHost` (`ChatTaskHost`) is what a host with a task board of its own uses to show its tasks' requests in the chat
- Tasks of a voice conversation on a board of your own (`tasks.board`) outlive it, and the next conversation takes them over with their chat, their requests and what they were asked. `tasks.onTaskEvent` and `onTaskEnd` tell a host of each task's run, with the chat it is from and the person's own words for it (`VoiceTaskRun`). One token budget for all of them (`tasks.limits`): used up, the person is asked aloud and on the screen whether to go on (`words.budgetUsedUp`, `budgetMore`, `budgetEnough`). Their tokens are in the chat's `totalUsage`
- **What a list of those tasks is drawn from** (`./voice-session`): `voiceTasksViewOf` (order and fold), `voiceTaskPhaseOf`, `voiceTaskStateText`, `voiceTaskProgressText`, `voiceTaskTitle`, `voiceTasksSummary`, `voiceTasksNews`, `voiceTaskOfApproval`; `VoiceViewApproval` has `taskId` and `task`. Its labels in all 33 languages and its styles
- **The voice acts only when it is spoken to** (`listenFor`, default `'addressed'`): other talk starts nothing and is not kept; the last of it can be sent with `sendOverheard`. The person can name the assistant (`assistantName`, `cleanAssistantName`). With it, `controller.decide`
- **Approvals by voice** (`requestApproval`, `createVoiceApprovals`): a spoken "yes" counts only when it began after the question ended, came from the owner's microphone, was recorded whole and is in time; `strict` asks for a code or a button too. `createApprovalReader(chat)` reads the replies; words said to somebody else (`none`) are no answer. A "yes" said over the question has it asked once more, the question's own echo is no reply, and a "yes" that answers nothing is never passed to the run
- `ChatSaver`: the one writer of saved chats, for the chat on screen and any other. It keeps a merge base per chat, writes drafts while an answer comes, holds what could not be saved and tries it again, never writes a chat again after `forget`, and writes nothing after `freeze`. `read(view)` says that what a view shows is what the store holds (a chat the host read again is not saved twice over). `saveUnsavedChats`, `forgetUnsavedChats` and `watchUnsavedChats` are exported here now. What is asked of one store is written to it, also when another is used (`use`) before its turn comes. A write a store has not answered after 4 s is said as failed, held, and the chat's next write goes; if the old one lands over a newer one, the newer one is written again. The saver keeps no message of a deleted chat alive. In a store without drafts, a chat left while it is answered is written with its question
- **A realtime voice, `createGeminiLiveTransport`** (`./voice-session`): the voice session over Google's Live API, straight from the page with the person's key or a short-lived token. Speaking over the agent, functions that run while it talks, questions for approval read word for word, and a conversation that goes on over Google's connection limits. `createGeminiLiveAudio` and `GEMINI_LIVE_CAPTURE_WORKLET` are its microphone and loudspeaker
- **OpenAI's realtime voice, `createOpenAIRealtimeTransport`** (`./voice-session`): the same voice session over OpenAI's Realtime API, with the person's key or a short-lived client secret. The model answers only what the session releases to it, forgets a reply for approval, and is told the conversation again after a lost connection or OpenAI's 60 minutes
- **ElevenLabs in the voice session, `createElevenLabsSpeech`** (`./voice-session`): speech to text and text to speech for `createChainedTransport`, with the person's key or single-use tokens of your server. An utterance is recognized while it is spoken; when that fails its whole recording is uploaded. Quiet stays on the device
- **A voice that listens while it speaks, `createGeminiDuplexTransport`** (`./voice-session`): the voice session over Google's `gemini-live-duplex-1`. Never a default: it costs $0.09 for every connected minute (December 2026), silence too, and a question for approval goes through a second paid connection, since this model hears silence while one is open. `GEMINI_DUPLEX_PRICE` and `onUsage` are for showing the cost

### :bug: Fixes
- A chat's header with the button of a voice conversation and a long usage, in a narrow column (a phone on its side with both panels open), no longer pushes its last button out: the token count gives way last
- An agent on a server: a message stopped while its page context was still read was given back and sent all the same
- **One focus ring, not two:** on a page with its own `:focus-visible` rule the search of a side panel and the message box had a second, square ring inside the rounded one
- **A chat binding says a chat is not on this device only when it is not:** a chat asked for and passed over by a newer request was reported as `not-here`. One the store no longer has is said to be not here, also while the list still shows it (`ChatSaver.open`'s `onMissing`; `open` of `createChatBinding` may resolve `'missing'`)
- A chat answered while another is shown is handed to its saver before the host is told that its run ended, so a chat deleted meanwhile in another tab leaves no memory behind
- `CompactionView` carries `fallback: true` of a compaction that could write no summary (the older part was shortened without one)
- The placeholder of the search in the side panels ends with an ellipsis in a narrow panel instead of being cut
- **The chat's header keeps its buttons in a narrow or low window** (a phone on its side, a chat between two panels). A long usage line pushed them out and broke the status into a column of letters. The usage leaves out its last parts whole, then the status its word (the dot stays), then the title is cut
- **A low chat keeps the header and Send on the screen** (a phone on its side, a keyboard up, a small box on a page): attachments, waiting messages, notices and a long draft scroll in the message box, and a consent or question card is capped with its buttons in reach (styles of `awr-chat--short` / `awr-chat--tiny`)
- A file deep in the folders keeps its name readable
- On a phone with a notch the graph window stays inside the safe area
- The model's chip never lies over the chip beside it
- Each message and paragraph reads in its own text's direction (Arabic and Hebrew beside English)
- On a touch screen the icon buttons take 44 px
- A voice conversation: the assistant's first sentence no longer breaks off. Its own sound cannot interrupt it for the first 2.5 s it is heard (`openingGuardMs` of every transport), and a streamed voice starts 0.2 s ahead, up to 0.4 s while the sound keeps running out

# 1.15.1 / 2026-12-29

### :bug: Fixes
- A style for the reason a key form gives (`.awr-keyform__error`)

# 1.15.0 / 2026-12-27

### :tada: Enhancements
- Label `blockedText(summary)`: what a blocked step says of itself, in the host's words (its summary may be the raw error of the model's call). Left out, the summary is shown as it is

# 1.14.0 / 2026-12-25

### :tada: Enhancements
- `McpAppsConnectionLike` may say whether a server is connected (`isConnected`) and when that changes (`subscribe`). Both are optional
- `SlashCommand.accepts`: a command says which text it can take. Text it refuses is not run: the box stays and the notice says what to type
- Labels `tokensIn`, `tokensOut`, `tokensThink`, `tokensCached`: the words of an answer's usage line, in every language of the package

### :bug: Fixes
- **An attached file keeps its name in any script.** Letters other than Latin became `_`, so the model was told `/attachments/_.csv`; a name over 80 characters lost its extension
- `sendUndelivered` gives the promise of the run it starts, so a host can follow it like `run`

# 1.13.0 / 2026-12-25

### :bug: Fixes
- **Markdown: a nested list no longer loses lines.** An item indented less than the first one under the same item was cut past its marker; bulleted and numbered items mixed under one item showed only the first run (they are one list now, of the first one's kind); and a wrapped line under a nested item hid the nested items before it
- **Markdown: parsing time now grows with the length of the text**, on large and unusual answers too, so that one no longer holds up the tab. With it: a table needs a rule row of as many cells as its header (GFM) and has at most 64 columns (a wider one is text); rows far shorter than the header are padded only as far as their text pays for, and the table ends there; emphasis nests at most 32 deep; a very long line in a list item no longer throws `RangeError`; lines holding U+2028 are read as headings, lists and quotes like any other
- **Controller: a run stopped by `loadChat` or `reset` no longer writes into the chat switched to.** Its events and its end stay out of the new view (`onEvent` still hears them), and what its record offered as `undelivered` is kept. Words said to it that it never took are offered when that chat is loaded again, until sent or discarded; `reset` drops them with the conversation, and now stops the run
- **Remote controller: a session the gateway forgot under a turn no longer leaves the chat running for good.** The turn ends stopped, the error says why, the words no turn took come back in `undelivered`, and the next message starts a new session
- Remote controller: a stream refused with 400, 401 or 403 is said once and not asked for again with the same headers (a request that is accepted, another session or `reload()` open it again). A `reset` or `loadChat` made while a session is being started or a message is leaving is no longer overwritten by it, and a request that fails afterwards says nothing in the new chat. `dispose` during a replay leaves no timer. A long turn is folded in time that grows with its events, not their square
- **A merged turn's media and decision calls are in the chat's total.** `mergeChatRecord` added up the token counts only, so `totalUsage` of a chat saved by two windows lacked `mediaCalls`, `imagesGenerated`, `speechCharacters`, `transcriptionSeconds` and `decisionCalls` of the turn merged in
- **Reading aloud: the time to prepare a text grows with its length**, on unusual answers too (many unclosed brackets, long runs of blanks). What is read is the same
- `previewValue` collapses the whitespace of a beginning of a long text only, not of all of it (the same result)

### :tada: Enhancements
- `ChatHistoryStore.count()`: how many chats are saved, none of them read
- `chatTitle` (and so the title a save writes) has no control characters: the escape codes of pasted terminal output or the stray bytes of a PDF's text stayed in a title, where a reader of the record may refuse them

# 1.12.0 / 2026-12-25

### :tada: Enhancements
- `AgentController.forgetSession(sessionId)`: clear the agent's memory of one conversation, open or not - a deleted chat. A run or a compaction of it under way writes the memory as it ends, so it is cleared once more after that, unless `{ stillGone }` (`ForgetSessionOptions`), asked right before, says the chat is back or cannot say. A remote controller resolves and does nothing. New label `chatNotForgotten`, in every language
- `ChatMessage.runId` and `ChatMessage.interrupted`; `asLoaded(message)`; `ChatBase.drafts` (messages saved while their turn was written, put back in place by `mergeChatRecord`). A run is named when it is sent. A `run.start` takes the place of a loaded copy of the same run. New label `answerInterrupted`, in every language
- What a turn was told or asked is kept with it: `ChatMessage.queued` (said to the run and not delivered; `load` offers it as `undelivered`; the `undelivered` action's `settle` drops what was dealt with), and a request for consent still waiting stays in `approvals`. `asLoaded` also settles what can no longer go on: a `calling` tool call gets `ToolCallView.unfinished`, a `pending` request `ApprovalView.unanswered`. New labels `consentUnanswered` and `toolUnfinished`, in every language. `isDraft(view)` and `CHAT_DRAFT_NOTICE` (how a save of a turn still being written is told to other tabs)
- `saveFailureReason(error)` (`'full'`, `'outdated'`, `'other'`) and `chatAsText(messages, speakers)`, for a chat that could not be saved
- Labels for such a chat (`chatUnsaved`, `chatUnsavedElsewhere`, `chatUnsavedOpen`, `chatCopy`, `chatCopied`, `chatCopySpeakers`, `chatSaveRetry`, `chatPageReload`, `chatNotDeleted`, `chatUnsavedMany`, `chatReloadLoses`, `chatStillUnsaved`, `chatSaveReasons`, `chatCopiedFile`, `chatFileName`), in every language
- `ChatRecordStore`: `get` and `save` may answer a `mark` (`ChatMark`) of what the caller now has, which comes back as `ChatBase.mark` with the next save, so that a store can tell its callers' views apart. Optional: a store and a host without it work as before
- `ChatRecordStore`: the interface of where saved chats live (`list`, `get`, `save`, `delete`, and an optional `dbName`). `ChatHistoryStore` (IndexedDB or memory) implements it and stays the default; `saveChat(store, ...)` takes any `ChatRecordStore` and calls its `save`, which is on `ChatHistoryStore` what `saveChat` did (the stored record read and the merged one written in one transaction). `isChatRecordStore(value)`. A host that keeps chats elsewhere passes its own store
- `ChatHistoryStore` gained `save`, the method of that interface: a subclass that has a `save` of its own must rename it
- `ChatHistoryStoreOptions.version`: the schema version of the chat database (default 1, unchanged). A host that moves its chats out of the database sets a higher one, so that a copy of the package that still opens at 1 gets `VersionError`. A version the database is already above fails with `VersionError` too; one that is not a whole number of at least 1 is a `RangeError`. `ChatHistoryStoreOptions.onBlocked` is called when that upgrade is held back by a connection that does not close on `versionchange`; the store goes on waiting
- `draftKey(message)` and `ChatBase.draftKeys`: a message saved while its turn was written is replaced later only while the stored one at its id is still that turn - another window's, or a restored backup's, at the same id is kept

### :bug: Fixes
- **A window's save no longer removes another window's turn when their clocks read the same, or one was set back.** `mergeChatRecord` writes a record over a stored one with a later `updatedAt` than it, and takes any other time than `ChatBase.updatedAt` for a write since (before, only a later one). A store of your own must answer the `updatedAt` it keeps

# 1.11.1 / 2026-12-18

### :memo: Documentation
- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

# 1.11.0 / 2026-12-10

### :tada: Enhancements
- `setThinkingLevels(levels)` on both controllers (and `AgentControllerActions`): a live chat changes the levels it offers without being rebuilt - a level no longer offered becomes `'auto'` (else the first offered), nothing sent until the next message; `sameThinkingLevels`; `update(config, { options })` re-applies levels only when they changed (#437)

# 1.10.0 / 2026-12-10

### :tada: Enhancements
- Thinking levels in the controllers: `thinking` / `thinkingLevels` options, `setThinking(level)` (a level not offered is refused) and `thinking` / `thinkingLevels` in the snapshot, local and remote (a per-message `thinking` to the gateway); default `'auto'` sends nothing; levels auto, off, low, medium, high, xhigh, max - they take effect with `@dudko.dev/agent-web` 1.8.0 (#432)
- Labels `thinking`, `thinkingLevels.xhigh` / `.max` and `/think`'s description in 33 languages (#432)
- Pipeline format: a node's `settings.agent.thinking` takes `xhigh` and `max` (schemaVersion 1, additive); the pipeline labels' `thinkingHint` (#430, #432)

# 1.9.2 / 2026-12-10

### :bug: Fixes
- The person's message is never drawn again when its turn starts: `run.start` takes over the turn shown at the send (the same ids and place) instead of appending a copy - with an agent on a server the message vanished for the seconds until `turn.started` and came back (#422)

# 1.9.1 / 2026-12-09

### :bug: Fixes
- `--awr-muted` is #636a77 in the light theme: muted text reaches 4.5:1 on the light answer bubble (it measured 4.39:1); the default light and dark tokens checked against WCAG AA in a test (#401)

# 1.9.0 / 2026-12-09

### :tada: Enhancements
- A saved chat bound to the host page: `createChatBinding`, `isChatId`, `chatIdOf`, `chatIdOfFragment`, `chatFragment`; label `chatNotHere` in all 33 languages (#398)

### :bug: Fixes
- Saved chats: a new chat's id is a lower-case UUID (`crypto.randomUUID()`, or a v4 UUID from `getRandomValues` outside a secure context) - existing ids are kept as they are; the list is ordered by `updatedAt`, then `createdAt`, then id (`byRecency`), no longer by the time inside an id (#391)

# 1.8.0 / 2026-12-09

### :tada: Enhancements
- Slash commands that need their text: `SlashCommand.args` (`'optional' | 'required'`), `argsHint`, `examples` and the helpers `commandNeedsText`, `commandPickAction`, `commandSubmitIntent`, `commandNeedsTextNotice`, `commandExampleTitle`, `commandWithExample`; labels `commandNeedsText`, `commandUseExample` (#386)
- Studio handoff by id: `newStudioHandoffId`, `writeStudioHandoffById`, `takeStudioHandoffById` (one slot per id, stale slots swept; the old single slot still read) (#387)
- The graph of an orchestrator run: each visit's steps (`PipelineVisitView.steps`), the run settled when it ends (never "running" after), nodes that never ran; new labels for visits, agents and states in all 33 languages, and `subagents` / `agents` / `agentsTitle` translated (#389)

### :bug: Fixes
- A Markdown table keeps a thin scrollbar drawn, so a cut column reads as more to scroll (#389)

# 1.7.1 / 2026-12-09

### :bug: Fixes
- The server client (`createRemoteAgentController`): a message typed while a turn runs goes into that turn (`steer: true`, matched to `message.queued` / `message.delivered` by `messageId`); `ask_user` questions shown (`pendingQuestions`) and answered (`answerQuestion`); one approval card per id when a parked approval resumes; the gateway's protocol version read from `agent-protocol-version`, an unknown major refused with a clear error (#381)

# 1.7.0 / 2026-12-08

### :tada: Enhancements
- A run's decisions on the assistant's turn: `ChatMessage.decisions` (`DecisionView[]`) - what `config.decisionModel` was asked before any step existed (the triage of `planning: 'auto'`); a decision after a step stays on that step. The decision labels in all 33 languages (#365)

# 1.6.0 / 2026-12-08

### :tada: Enhancements
- Presets as a value the chat takes: `ChatPresetId`, `CHAT_PRESET_IDS`, `chatPresetIdOf`, `chatPresetLook` (an explicit theme / skin wins over the preset's), `chatPresetSelector`; each preset's tokens as a rule on `[data-awr-preset='<id>']` in `styles.css`, which the host's own `--awr-*` overrides (#354)

### :bug: Fixes
- The glass skin's dark palette weighs one attribute, like the light one, so a preset or the host's `.awr-chat` rule can set its colours; the default look is unchanged (#354)

# 1.5.0 / 2026-12-08

### :tada: Enhancements
- The chat presets as an export: `CHAT_PRESETS`, `chatPresetOf`, `chatPresetCss` (Graphite, Paper, Liquid glass, Frost, Terminal, High contrast, Orchid - the tokens, skin and theme of each); README "Presets" (#352)

# 1.4.0 / 2026-12-08

### :tada: Enhancements
- New tokens, each defaulting to the current look: `--awr-icon` (icon buttons), `--awr-card-bg` / `--awr-card-border` (the activity card), `--awr-composer-bg`, `--awr-user-bg` / `--awr-user-fg`, `--awr-code-bg`, `--awr-link`, `--awr-focus`, `--awr-radius-card` / `--awr-radius-bubble` / `--awr-radius-control`, `--awr-font-size`, `--awr-shadow`; seven presets in `docs/styling.md` (#349, #350)

### :bug: Fixes
- Glass: buttons, file cards, tool names, chips and question options are translucent (`--awr-subtle`), the activity box is a glass surface, the header's layer follows the chat's inner corner (#349)

# 1.3.0 / 2026-12-07

### :tada: Enhancements
- `--awr-density` (default `1`): one token that scales the chat's paddings and gaps - the header, the transcript, answers, activity, approval and question cards, the footer and the message box - while text and controls keep their size; `0.75` compact, `1.25` roomy. Documented in the README's "Density" and `docs/styling.md` (#347)

# 1.2.0 / 2026-12-06

### :tada: Enhancements
- The Orchestrator mode in the chat's state: the reducer folds `orchestrator.*` and the graph's run into `ChatMessage.graph` / `AgentUiState.graph` (`GraphView`: its versions, the edits that were refused or wait for approval, the run as the pipeline view folds it); the controller's `run(goal, { mode })` (#306)
- `./pipeline`: `graphVersionDiff`, `renderGraphVersionDiff`, `graphVersionCanvas`, `graphEdgeKey`, `graphForStudio`, `graphSheetLayout`; `pipelineStateReducer` folds `pipeline.revised`, a failed visit and a node removed by an edit; `pipeline.css`: the graph sheet (#305, #306)
- `./pipeline-format`: hand a graph's version to Pipeline Studio through one same-origin storage slot - `writeStudioHandoff`, `takeStudioHandoff`, `STUDIO_HANDOFF_KEY` (taken once, at most 10 minutes old) (#306)
- Labels `graphOpen`, `graphVersion`, `graphByPlanner`, `graphByEditor`, `graphTriggers`, `graphEditRefused`, `graphEditPending`, `graphOpenStudio`, `graphDownload`, `graphSummary`, `graphNodes`, `graphConnections`, `graphVisitsPerNode`, `graphTotalRuns`, `graphMaxEdits`, `graphVisitsUsed`, `graphNote` in all 33 locales (#306)
- Models on this device: an `images` group (`DeviceModelGroup`, `DEVICE_MODEL_GROUPS`), between chat and speech to text; label `deviceModels.groupImages` in all 33 locales (#298)
- Peer `@dudko.dev/agent-web` `>=1.2.0` (was `>=1.0.1`): the reducer folds the core's `orchestrator.*` events and the controller passes `mode`

# 1.1.0 / 2026-12-06

### :tada: Enhancements
- `createPipelineRunController` (`./pipeline`): the core's `createPipeline` as a store for any front end - `run`, `stop`, `reset`, `pause`, `resume(note)`, `send`, `update`, `dispose`; `pipelineStateReducer`'s state plus `paused`, `held`, `isRunning`, `validation`, `result` (`createInitialPipelineRunSnapshot`, `PipelineRunSnapshot`); `checkNode` / `checkRetries` passed to the core; `pipeline.finished` folded together with the run's result, so a listener never sees a run that is done without its answer (#282, #277)
- `pipelineRunBarStatus` - the run bar's badge (Running, Pausing, Paused before the held steps, Finished, Failed, Stopped, at a limit) - and its labels `runBar`, `pause`, `resume`, `runNote`, `runNotePlaceholder`, `pausing`, `pausedBefore`; `pipeline.css`: the badge in the results' status tones, the bar wraps in the narrow layout (#282)
- Models on this device: the view model behind the React `<DeviceModels>` and `<dd-device-models>` - `deviceModelsView`, `deviceModelConsent`, `deviceModelFitOf`, `deviceModelsReducer`, `deviceModelCounts`, `deviceModelOffered`, `DEVICE_MODELS_WARN_BYTES` (the total warned past 5 GB), groups by purpose (chat, speech to text, text to speech, embeddings); labels `deviceModels` in all 33 locales; `.awr-dm` styles (#284, #287)
- Peer `@dudko.dev/agent-web` `>=1.0.1` (was `>=0.0.60`): the run controller passes the core's `checkNode`

# 1.0.0 / 2026-12-04

### :tada: Enhancements
- The first stable version: the public API as it was, from here under semantic versioning
- `createRemoteAgentController`: while a session is replayed (`restoring`) the snapshot is held and listeners are told once, with the whole conversation - a long one was drawn piece by piece and jumped (`REPLAY_HOLD_MS`: at most 1.2 s after the first piece when a turn under way keeps the stream busy; a message sent ends the hold)
- A run without a planner (the cores' `planning: false`): the one-step plan is kept in the state, and its note is not shown as the plan's thought
- A direct step's words (a run without a planner) are shown as the answer while they arrive, not in its row (`StepView.asAnswer`); an answer made of a step's own words is not shown twice (the step keeps its row and tool calls, not its text)
- Pipeline format: `planning` and `synthesize` in a node's agent settings (`settings.agent`, booleans: `planning: false` runs the node without a planner, `synthesize: false` without a separate final answer) - the types, the schema, the validator; labels `fieldPlanning`, `planningHint`, `planningOn`, `planningOff`, `fieldSynthesize`, `synthesizeHint`, `synthesizeOn`, `synthesizeOff`

# 0.0.12 / 2026-12-02

### :tada: Enhancements
- Pipeline format: a node's agent settings (`settings.agent`: output per call, rounds per step, thinking, temperature) in the types, the schema and the validator (`./pipeline-format`)
- Pipeline state: what each step did (what it received, its tools, files and output, tokens and time), a run's cap (`onLimit`: continue or stop) and the labels for them
- Pipeline editor's styles: the inspector's agent settings, the run's results, the issues panel kept inside the editor when the toolbar wraps

# 0.0.11 / 2026-12-01

### :tada: Enhancements
- Skins: `skin` (`'default' | 'glass' | <name>`, `data-awr-skin`), switched at run time; the first skin, `glass` (liquid glass), light and dark, opaque where the device asks for less transparency or more contrast; the default look untouched (#247)
- Pipeline canvas: loop-backs and row wraps routed below / above the row, never across cards (#243)
- New chat ids from `crypto.getRandomValues`; Markdown, number fields, pipeline flags and trailing-character trims linear on any text; speech text drops a `<` / `>` left by tag removal (#249)

# 0.0.10 / 2026-12-01

### :tada: Enhancements
- Motion by default: `--awr-motion-*` tokens (durations, curves, distances) and the chat root's `data-awr-motion` (`auto` | `reduced` | `none`); side panels, menus, dialogs, the app sheet, cards and notices ease in and out, a live message rises in, restored history never animates; `prefers-reduced-motion` honoured; `./motion` helpers (`agentMotionOf`, `motionAttribute`, `enteringMessageIds`, `exitDurationMs`) (#237)
- The remote controller's snapshot says `restoring` while a server session replays, so a chat shows a placeholder instead of the empty state (#237)
- Approval card: words never break mid-word at 320 px; a test run's counts on the tool result (#231)
- Pipeline validation: a loop bounded by the limits is a note, not a warning (#238)

# 0.0.9 / 2026-12-01

### :tada: Enhancements
- styles.css: a tool row wraps on a narrow chat (a phone, a 320 px side panel) - the cost goes to the next line, the transcript no longer scrolls sideways (#227)

# 0.0.8 / 2026-12-01

### :tada: Enhancements
- The approval request's `summary` kept on the UI state (#226)
- The activity line and the pipeline node's step position read both cores' `step.start` (1-based with `total`; an older server's 0-based index shown as its position, never "0/undefined"); the pipeline label `activityStepAt` for a step with no total (#228)

# 0.0.7 / 2026-12-01

### :tada: Enhancements
- Page context collectors (all off by default, each a switch): the address (url, path, title, language, referrer), what is in focus (role, accessible name; an editable element's text only with `includeValues`, never for password / hidden / card / one-time-code fields), the selection, geolocation (asked on send only, rounded, never again after a denial), viewport, scroll, headings in view, time zone, colour scheme, device type; `extra()` on top, then the core's caps. The controller's `pageContext` option, `previewPageContext`, `pageContextCollector`, `send(text, { context })`; the composer's "Sharing" labels in every language (#222)
- `./pipeline-format`: the pipeline definition format (documents, `validatePipelineDocument`, conversion to and from the engine's definition), `canonicalPipelineDocument` and `pipelineDocumentsEqual` (two documents equal as pipelines, whatever their key order) (#224)

# 0.0.6 / 2026-12-01

### :tada: Enhancements
- The remote controller's `onEvent(event, { live, id })`: `live` is true only for a turn a message sent through this controller started, as it happens - never for a session's replay (a reload, `loadChat`, a `sessionId` given) nor for a turn another tab or client started - so a host acts on what its own message caused once; `id` is the event's cursor on the stream (#218)

# 0.0.5 / 2026-11-30

### :tada: Enhancements
- A chat on a server loads nothing of the core: the few values the reducer, the file kinds, the media and MCP Apps' origin check took from the core at run time are copies here (`core-copies.ts`, held to the core's by a test), and the rest - `createAgent`, `createRunControl`, `watchSession`, the other-tabs helpers - is a cached dynamic import (`loadAgentCore`, `agentCoreIfLoaded`) taken only when an agent is built in the page. `mediaFamilyOf` moved here from the React package (#214)

# 0.0.4 / 2026-11-30

### :tada: Enhancements
- `./controller`: `createRemoteAgentController` - the chat with an agent on a server (the swarm's gateway): the same snapshot and methods as `createAgentController`, fed by the gateway's event stream (resumed with `Last-Event-ID`; a later attempt's copy of a step replaces the earlier one) and driving its routes (sessions, messages, answers to a parked approval, stop). Auth through headers (a function per request) and/or fetch credentials. Closing it cancels the stream's body too, not only the fetch's signal (#205)
- `./markdown`: an opt-in link allowlist - `linkHostAllowed`, `linkPolicyOf`, `parseLinkHosts`, `markdownContentWith`: a link to a host outside the list is shown as text (#206)

# 0.0.3 / 2026-11-30

### :tada: Enhancements
- No source maps in the package: 7.7 MB -> 3.3 MB unpacked (#199)
- Docs: the README introduces the whole family - a table of the eight packages with their pages on agent.dudko.dev - and its header links this package's docs page (#200). The web component is the React chat with React bundled inside; Vue, Angular and Svelte are thin bindings of `./controller` (the README said all were built on this package)

# 0.0.2 / 2026-11-30

### :tada: Enhancements
- `./controller`: `createAgentController(config, options)` - the whole chat state of the in-browser agent, framework-free (what `@dudko.dev/agent-web-react`'s `useAgent` was, moved line for line): builds the agent, folds its events into a frozen snapshot (`getSnapshot()`: the `AgentUiState`, `status`, `isReady`, `isRunning`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`; the same object until something changes), `subscribe(listener)` (after every change, never at once), the methods `run`, `stop`, `send`, `stopSubagent`, `sendRemote`, `stopRemote`, `sendUndelivered`, `discardUndelivered`, `reset`, `reload`, `loadChat`, `approve`, `deny`, `answerQuestion`, `setApprovalMode`, `approveAppToolCall`, `sampleForApp`, `compact`, `forgetSkill` and the `agent` getter, `update(config, { options, rebuild })` and `dispose()` (the run aborted, consent requests denied, questions declined, the other tabs' channels closed). `createInitialAgentSnapshot(config)` for a first or a server render; types `AgentControllerOptions`, `AgentControllerSnapshot`, `AgentControllerActions`. Its own entry because it imports the core's `createAgent` at run time; the main entry still does not (#191)
- A send before the agent is ready, decided once for every front end: `notReadyIntent`, `notReadyReason`, `waitingSendStep`; six labels (`sendWhenReady`, `sendWhenReadyButton`, `cancelSendWhenReady`, `notSentFailed`, `notSentUnavailable`, `notSentDisabled`) in `defaultLabels` and in all 33 languages of `./locales` (machine-made) (#189)
- Where a component lives, for a chat inside a shadow root (a web component's): `rootOf`, `activeElementOf`, `deepActiveElement`, `nothingFocused`, `composedContains`, `eventTargetOf`, `isEventInside`, `deepElementFromPoint`, `shadowRootsAround`, `listenScrollAround`, `portalHostOf`. In the light DOM each answers exactly what the `document` call it replaces did; in a shadow root they ask that root, where the document's own answer would be the host (#192)

# 0.0.1 / 2026-11-30

### :tada: Enhancements
- First release: the framework-free UI logic of `@dudko.dev/agent-web`, the in-browser agent - what `@dudko.dev/agent-web-react` is built on, and what a web component or Vue / Angular / Svelte bindings build on. No React, no UI framework; the core is a peer (`>=0.0.46`). Entries: `.` (the event → UI state reducer `agentStateReducer` and every view type, the labels `AgentLabels` / `defaultLabels` / `mergeLabels`, the composer's and the transcript's pure helpers, voice, saved chats and the merge of two tabs' saves, the sandboxed frame's security core), `./mcp-app` (MCP Apps, page side: the app's policy, the shell, the bridge, the sandbox link), `./mcp-app-sandbox` (the MCP Apps sandbox page for a server: the page, its headers, a `Request` → `Response` handler; imports nothing), `./pipeline` (the pipeline editor's reducer, editing helpers, code generator and strings), `./canvas` (the canvas's maths and strings), `./styles.css` and `./pipeline.css`. The code and its tests moved from `@dudko.dev/agent-web-react`, which re-exports every name it exported before (#184)
- `./markdown`: a model's Markdown as a small tree any front end draws as elements, never as HTML - `parseMarkdown`, `parseMarkdownStreaming` (an answer still being written: nothing drawn changes kind or gets shorter), `parseMarkdownCached`, `safeHref`, `workspaceLinkPath`, the renderer's helpers and the tree's types (`MarkdownBlock`, `MarkdownInline`, …). Raw HTML is text; a link only to `http(s)` or `mailto`, its obfuscated forms refused; a link to a workspace file only when its decoded destination is a workspace path; no picture loaded from an answer; linear on any text, list nesting bounded at 9 levels (#186)
- `./locales` and `./locales/<tag>`: the chat's labels in 33 languages (`en`, `ru`, `uk`, `be`, `pl`, `cs`, `sk`, `hr`, `sr`, `sr-Latn`, `bg`, `ro`, `hu`, `de`, `fr`, `it`, `es`, `pt`, `nl`, `da`, `sv`, `nb`, `fi`, `el`, `sq`, `ca`, `tr`, `es-419`, `pt-BR`, `fr-CA`, `ht`, `qu`, `gn`), one chunk per language. `loadAgentLabels(tag)` picks the exact tag, then its language and script, then its language, then English; `agentLabelLocaleOf`, `AGENT_LABEL_LOCALES`, `labelsFromCatalog` for your own wording. Plurals with `Intl.PluralRules`, numbers with `Intl.NumberFormat`. `ht`, `qu` and `gn` are machine-made and not yet reviewed by a native speaker (#187)
