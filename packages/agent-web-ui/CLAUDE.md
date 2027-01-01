# @dudko.dev/agent-web-ui — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-ui`. The root `CLAUDE.md` has the
> workspace commands (pnpm + nx) and the rules shared by all packages; this file is about this
> package only.

The framework-free UI logic of **`@dudko.dev/agent-web`**: everything of the chat (and the
pipeline editor) that needs no React - the event → UI state reducer, the view types, the labels,
the pure helpers, voice, saved chats, the security cores of the sandboxed frame and of MCP Apps,
the MCP Apps sandbox page for a server, and the stylesheets. It was moved out of
`@dudko.dev/agent-web-react` so that other front ends can be built on it: a web component
(`<dd-agent-chat>`, `@dudko.dev/agent-web-element`) and thin Vue / Angular / Svelte bindings are
the next consumers. `@dudko.dev/agent-web-react` takes it as a regular `dependency` and re-exports
every name it exported before (its `tests/exports.test.ts` pins the list).

## Principles

- **No framework, no DOM UI.** Nothing here imports React, Vue, Angular, Svelte or any UI library,
  and nothing creates a DOM node to show something. Web APIs are fine (IndexedDB, `MediaRecorder`,
  `speechSynthesis`, `OffscreenCanvas`, `Request` / `Response`). `tests/entries.test.ts` checks
  every built entry and chunk.
- **The core is a peer, never a static import of the chat.** `@dudko.dev/agent-web` (one core per
  page). No other runtime dependency at all, and no model provider, `ai` or `zod` at runtime. Only
  `./pipeline` imports the core statically (`normalizePipeline`); every other entry takes TYPES
  from it, COPIES of its few small values (`src/core-copies.ts` - `REPLAY_NOTE` /
  `isReplayedToolOutput`, `MEDIA_IMAGE_TYPES` / `MEDIA_AUDIO_TYPES`, `isTextMime` - held to the
  core's by `tests/core-copies.test.ts`; `mcpAppPolicyOrigin` for `mcpAppOrigin`), and the rest
  through `loadAgentCore()` (`src/core-later.ts`: a dynamic import, cached; `agentCoreIfLoaded()`
  answers without one) - the controller's `createAgent` / `createRunControl` / `watchSession`, the
  chat history's notices, `followOtherTabs(loadAgentCore, …)`. Why: a bundler that keeps ONE export
  of the core keeps all of its top-level code (the AI SDK, zod: ~1 MB), so a chat on a server
  (`createRemoteAgentController`, the element's `backend`, the site's support chat) carried the
  whole in-browser agent. `tests/entries.test.ts` fails on a static import of the core in any
  entry but `./pipeline`, the element's and the site's tests on it in their builds. Never add a
  value import of the core to a module the chat reaches: copy the value (with its test), or load
  it with `loadAgentCore`.
- **Headless-first.** The reducer (`agentStateReducer`) has no clock, no randomness and no I/O: the
  host passes `at`. A new event field from the core maps to a new `AgentUiState` field + a reducer
  case + a test, here.
- **Strings are data.** Every user-visible string a component shows is in `AgentLabels` /
  `defaultLabels` (or `PipelineLabels`); the state holds no UI text. A new label goes here AND in
  the React package's `docs/chat.md` label reference (its `tests/chat.test.ts` fails otherwise) /
  `docs/pipeline.md`.
- **One copy on a page.** The React package imports this one (`external` in its tsup config) and
  never bundles it - its `tests/entries.test.ts` fails on a copy. Don't re-implement anything of
  this package in a binding.
- **Bindings wrap the controller, never re-implement it.** Building the agent, folding its events,
  run / stop / steer, the consent and question queues, other tabs, usage: all of it is
  `createAgentController` (`./controller`). React's `useAgent` is the controller +
  `useSyncExternalStore`; the web component and the Vue / Angular / Svelte bindings create one,
  subscribe, render its snapshot and call its methods. A change to what the agent does in a view
  is made HERE, with its test in `tests/controller.test.ts` - never in one binding.

## Layout

- Entries (tsup): `src/index.ts` (`.`), `src/mcp-app-entry.ts` (`./mcp-app`),
  `src/mcp-app-sandbox.ts` (`./mcp-app-sandbox`), `src/pipeline.ts` (`./pipeline`),
  `src/canvas/index.ts` (`./canvas`), `src/markdown/index.ts` (`./markdown`),
  `src/controller.ts` (`./controller`), `src/voice-session.ts` (`./voice-session`); `styles.css` and
  `pipeline.css` copied verbatim into `dist`.
  The entries are `export *` of their modules: everything a module exports is public. The chat's
  labels per language: `src/locales/index.ts` (`./locales`) and one entry per language,
  `src/locales/<tag>.ts` (`./locales/<tag>`, `dist/locales/`) - see "The chat in 33 languages".
- `src/controller.ts` — the `./controller` entry: `createAgentController(config, options)` (the
  agent as a store: `getSnapshot` - frozen, the same object until a change, a new one after -,
  `subscribe` - called after a change, never at once -, the methods of `useAgent`, `update(config,
  { options, rebuild })`, `dispose()`), `createInitialAgentSnapshot`, the types
  (`AgentControllerOptions`, `AgentControllerSnapshot`, `AgentControllerActions`, `RunGoalOptions`,
  `ApproveOptions`, `AppToolCall`). Moved out of the React package's `use-agent.ts`, line for line.
  The thinking levels follow a LIVE chat (`setThinkingLevels`, in both controllers; `update`'s
  `options` only when their `thinkingLevels` differ - `sameThinkingLevels`): a host whose model or
  provider changes sets them there, never on a new controller or element (that lost the person's
  draft). A level no longer offered becomes `'auto'`; nothing is sent until the next message.
  Its own entry. It uses the core's `createAgent` / `createRunControl` / `watchSession` only
  through `loadAgentCore` (the build awaits it; `run` needs it loaded - an agent exists; the watch
  of another tab's run starts once it is loaded), so the remote controller in the same entry
  carries nothing of the core (`tests/entries.test.ts`). `dispose` is a guard: the run aborted, every queue
  answered, the build dropped, the watch and the notebook's follower closed, the listeners let go,
  the state frozen - `tests/controller.test.ts` counts channels, timers and listeners (a counted
  `BroadcastChannel`, wrapped timers, a `WeakRef` + `gc`), each with a mutation check. The page's
  "always allow" for MCP Apps' tools (`pageAppToolGrants`) is this module's: one set for every
  controller of the page.
- `src/remote-controller.ts` — in the `./controller` entry: `createRemoteAgentController(options)`,
  the SAME `AgentController` for an agent on a SERVER (the swarm's gateway, `examples/swarm-shared`'s
  HTTP API): messages POSTed (`/sessions`, `/sessions/:id/messages`, each with an id), the turn
  folded from `GET /sessions/:id/events` (SSE through `fetch`: `createSseParser`; reconnect with
  `Last-Event-ID` and a backoff, frames at or before the last cursor skipped), approvals answered
  through `POST /sessions/:id/answers/:requestId`, Stop, a session replayed / forgotten (404, 409
  `session_ended`). While a session is replayed (`restoring`) the VIEW IS HELD: the replay is folded
  into the state, but the snapshot stays the one the restore began with and no listener is called
  until it is in (the stream quiet `REPLAY_QUIET_MS`, at most `REPLAY_MAX_MS`, or `REPLAY_HOLD_MS`
  after its first piece - a turn under way keeps the stream busy; a `run` ends it) - then once,
  the whole conversation (drawn piece by piece it jumped; the restore guard in
  `tests/remote-controller.test.ts`, mutation-checked). The server's agent is the NODE core: its events go through the same reducer
  (`remoteEventOf`: its `error` carries `{ name, message }`), the swarm's `turn.started` /
  `turn.ended` become `run.start` and `final` / `stopped` / `error`, a `tool.approval-resolved`
  with `parked: true` is NOT a refusal (dropped - the card stays; the resumed attempt's second
  `tool.approval-requested` of the same id is dropped by the REDUCER: one card per id), `send`
  STEERS the running turn (`steer: true`; `message.queued` / `message.delivered` matched by
  `messageId` in `remoteEventOf`; `steer_not_allowed` -> sent again without it), the model's
  questions are `pendingQuestions` / `answerQuestion` (`{ output: answer }` to the answers route),
  every answer's `agent-protocol-version` is checked (`remoteProtocolProblem`: another major is
  refused, said, nothing more sent; none = 1), and a later attempt's copy of a
  step / the answer / the plan REPLACES the earlier one (`remoteEventScope`; the turn's actions are
  kept and folded again without it - at-least-once delivery and a resumed park reopen the step).
  What a server agent lacks answers as before an agent exists. The turn shown at the send
  (`submitted`) is taken over by its `run.start` (the reducer keeps its two message ids and their
  place): `turn.started` arrives seconds after the send, and a copy under new ids took the
  person's message out of the transcript and drew it again (the site's support chat) - the guard
  in `tests/remote-controller.test.ts` (every snapshot), `tests/state.test.ts`, the element's
  `e2e/remote-redraw.spec.ts`, the site's support spec and the React package's
  `e2e/restore.spec.ts` record it frame by frame (mutation-checked). Auth is the host's: `headers` (a
  function per request) and / or `credentials`. Tests: `tests/remote-controller.test.ts` against
  `tests/helpers/scripted-gateway.ts` (the gateway's routes, frames and errors as a fetch handler;
  the element's `e2e/remote.spec.ts` serves the same file - keep its exports) - the parked skip,
  the attempt replacement, Last-Event-ID and dispose (no stream, no timer; the body cancelled, not only the fetch aborted - a host fetch may not tie the two) each with a mutation
  check. A change to the gateway's API (swarm-shared) is a change here.
- `src/page-context.ts` — the page context's collectors (`createPageContextCollector`: every
  collector a switch, ALL off; `collect({ ask })` at send - the location only then -, `preview()`
  for the chip, never asking; `trackPageFocus`: the focus and the selection OUTSIDE the chat;
  `isSecretField`: a password / hidden / `cc-*` / `one-time-code` / `*-password` field's value is
  never read; an address without its query; the location rounded, cached, never asked again after
  a refusal; `extra`, `include` / `exclude`, `capPageContext`). Read through an environment it is
  given, so `tests/page-context.test.ts` tests every guard on a fake (each with a mutation check);
  the controllers (`options.pageContext`, `run(goal, { context })`, `send(text, { context })`,
  `previewPageContext`, `pageContextCollector`) send it - the remote one as the message's
  `context`. A security boundary: the browser tests are the React package's and the element's
  `e2e/page-context.spec.ts`.
- `src/state.ts` — `agentStateReducer`, `createInitialAgentState`, `AgentAction`, the small
  selectors (`agentStatusOf`, `pendingApprovalsOf`, `subagentTree`, `lessonsOf`, …).
- `src/types.ts` — `AgentUiState` and every view type (`StepView`, `ToolCallView`, `ChatMessage`,
  `ApprovalView`, `ElicitationView`, `QuestionView`, `AppView`, …).
- `src/labels.ts` — `AgentLabels`, `defaultLabels`, `AgentLabelsOverride`, `mergeLabels` (nested
  groups merged key by key). The React provider / `useLabels` are the React package's.
- `src/composer.ts` — the message box's pure helpers: slash commands, attachment kinds / refusals
  / bounds, notices, what a send does before the agent is ready (`notReadyIntent`,
  `notReadyReason`, `waitingSendStep`), the chip menus (`menuSections`, `menuKeyTarget`), the long-text rule
  (`boxLength`, `longTextRoute`, `insertionFits`, `isOneCharacter`, `overflowOf`, `textExcerpt`,
  `excerptNote`, `lineCountOf`, `saveAttachments`, `freeAttachmentPath`, `withAttachments`).
  The rules behind them are in the React package's `CLAUDE.md` ("The message box's limit"): ONE
  character typed into a full box is not inserted, longer text is attached whole, never cut - and
  never a `maxLength`.
- `src/named-files.ts` — the workspace files a finished answer names (`pathsNamedIn`,
  `namedFilesOf`). The scan is LINEAR whatever the model writes (one pass over backtick runs, no
  back-reference regex) and reads at most `NAMED_FILES_TEXT_MAX` characters; only what the
  workspace's listing has, never a read or a fetch. `tests/named-files.test.ts` times it on texts
  built to make a regex crawl.
- `src/motion.ts` — motion's pure half (`AgentMotion`, `agentMotionOf`, `motionAttribute`,
  `enteringMessageIds` - only messages of a turn just begun rise in, never the first drawing or a
  saved chat -, `exitDurationMs`); the look is `styles.css`'s `--awr-motion-*` tokens and its
  "Motion" section (`data-awr-motion="reduced" | "none"`, `prefers-reduced-motion`). Only
  `transform` / `opacity` move (and `::details-content`'s height), entering animations fill
  `backwards` only (a held transform would contain the fixed menus), and nothing on the screen at
  the first paint animates. Guards: `tests/motion.test.ts` (each with a mutation check), the React
  package's `e2e/motion.spec.ts` / `e2e/restore.spec.ts`.
- `src/skin.ts` — skins' pure half (`AgentSkin`, `AGENT_SKINS`, `agentSkinOf` - a custom name
  passes through, lower-cased, letters / digits / dashes only -, `skinAttribute`; the contrast
  maths: `parseCssColor`, `compositeOver`, `contrastRatio`, `worstCaseContrast`); the look is
  `styles.css`'s "Skins" section, at the END of the sheet: the token rules of a skin between the
  `awr-skin-tokens:start` / `:end` markers (token rules only, on
  `:where(.awr-chat, .awr-theme)[data-awr-skin='<name>']` [+ dark] - the element moves exactly those
  onto its host), then its surface rules under `[data-awr-skin=…]` (weightless prefixes). The
  default look must not change: nothing before the section names a skin. `glass`: a palette per
  scheme (`--awr-glass-*` only), one mapping rule (the chat's tokens from the palette) and the
  fallbacks (`@supports`, `prefers-reduced-transparency`, `prefers-contrast: more`,
  `forced-colors`), which change only the mapping's tokens - a dark palette
  must never declare one. Guards: `tests/skin.test.ts` (contrast of every text over every fill
  over every part of the skin's own backdrop, the main surface's maximum opacity, the fallbacks, one layer of blur, never a
  `backdrop-filter` on the header / message box themselves - they hold fixed menus) each with a
  mutation check; the React package's `e2e/skin.spec.ts`, the element's `e2e/skin.spec.ts`.
- `src/presets.ts` — the chat's presets (`CHAT_PRESETS`, `chatPresetOf`, `chatPresetCss`): pure
  data, the ONE copy - the docs' configurator (`apps/site/src/scripts/configurator/presets.ts`
  re-exports them; its `tests/configurator-presets.test.ts` computes every contrast and holds
  `docs/styling.md`'s "Presets" equal) and the app's Settings → Appearance (Paper, High contrast)
  read them. `tests/presets.test.ts`. The components take one by its id (`<AgentChat preset>`,
  `<dd-agent-chat preset>`): `ChatPresetId` / `CHAT_PRESET_IDS`, `chatPresetIdOf`, and
  `chatPresetLook` - THE precedence rule (an explicit theme / skin over the preset's, then the
  defaults; a guard, mutation-checked). The tokens are `styles.css`' "Presets" section, LAST in the
  sheet between `awr-preset-tokens:start` / `:end`, one rule per preset on
  `:where(.awr-chat, .awr-theme)[data-awr-preset='<id>']` (ONE attribute's weight: over every
  token rule before it - which is why the glass dark palette's scheme part is `:where()` - and under
  a host's `.awr-chat` rule after the sheet); `tests/presets.test.ts` holds the section equal to
  `CHAT_PRESETS` and checks the weights. The element moves the block onto its host.
- `src/device-models.ts` — "Models on this device"'s pure half: `deviceModelsView` (rows, what each
  offers - one download at a time, nothing offered for `too-big` / `unsupported`, an unread device
  `unknown` -, the totals, the 5 GB warning `DEVICE_MODELS_WARN_BYTES` = 5 GiB), `deviceModelConsent`
  (the size and the total with it), `deviceModelFitOf`, `deviceModelsReducer`. Labels: the
  `deviceModels` group (`dm.*` in the catalogs, most the app's own `device.*` / `od.*` words).
  `tests/device-models.test.ts`.
- `src/follow-scroll.ts` — `followsAfterScroll` / `followsAfterResize`: when the transcript keeps
  following an answer (a move up by the person, however small, stops it).
- `src/dom-root.ts` — where a component lives: its shadow root or its document (`rootOf`,
  `activeElementOf`, `deepActiveElement`, `nothingFocused`, `composedContains`, `eventTargetOf`,
  `isEventInside`, `deepElementFromPoint`, `shadowRootsAround`, `listenScrollAround`,
  `portalHostOf`). Reads the DOM, makes nothing; structural (`nodeType`, `host`), tested on a fake
  DOM (`tests/dom-root.test.ts`). Each answers in the light DOM EXACTLY what the `document` call
  it replaces did (`isEventInside`: `node.contains(target)` unless the target was retargeted) - the
  React package's full browser suite holds that. The cover check of `ArmedButton` and the
  full-screen gesture read through them: a change here is a change to those guards - mutation
  checks in both modes (the React package's `CLAUDE.md`, "Inside a shadow root").
- `src/prompt-arming.ts` — `createPromptArming`: a "yes" to an MCP App counts only after 500 ms
  shown, uncovered and still, and from a press that began after that.
- `src/approval-queue.ts`, `src/questions.ts`, `src/elicitation.ts` — the consent queue, the
  model's questions (`createQuestionQueue`, `askUserWith`, `withoutOwnWords` - the reducer's
  first step: a person's own words never stay in the steps, a saved chat or the event log; a new
  core wording that is label-only is added to `askUserOutputKept` deliberately) and a server's
  questions (`createElicitationQueue`, `elicitationConnectOptions` - OFF adds no key at all -, the
  form's pure half held to the core's own validator). No SDK, no core `./mcp`.
- `src/mcp-types.ts` — structural types of the core's OPTIONAL `./mcp` subpath (types only:
  `ConnectedMcp`, `McpHttpServerConfig`, `McpAppsConnectionLike`, …). Never a value import of it.
- `src/chat-history.ts` — `ChatRecordStore` (the interface a store of chats implements: the hook and the
  chat take it, `isChatRecordStore` tells one from a hook's result; `tests/chat-history-seam.test.ts`)
  and `ChatHistoryStore` (raw IndexedDB, memory fallback; `version` is an option, default 1 - never
  raise the default for a host's sake; the connection
  closed on `versionchange`, let go on `close`: another tab's deletion or upgrade is never held
  up), `chatTitle`, and the merge of two tabs' saves (`mergeChatRecord`, `saveChat` - one
  readwrite transaction, `putMerged` -, `unchangedSince`, `ownUnsaved`): this tab's new messages by
  identity, each placed by when its turn began (`ChatMessage.startedAt`), only inserts. A draft of
  an earlier save is replaced only while the stored message at its id is still that draft
  (`draftKey`: ids count up in every window, and a restored backup puts other turns at them).
- `src/chat-saver.ts` — `ChatSaver`, the ONLY writer of saved chats: the chat on screen and any
  other (`update(view)` for one not shown, until `release`). A view hands it what it shows
  (`ChatSaverHost`); React's `useChatHistory` is its caller - never a second writer beside it. A
  merge base per chat (`mergeChatRecord`: the one merge); a chat whose state is let go keeps its base
  weakly, so it is not added twice when handed over again. It writes when a chat is left, drafts
  while a run goes, once the answer is in and when the run is over. The chats left are let go of when
  the screen is given another one (`letGo`, on `show` / `showHeld` / `update`: a host's `screen()`
  may follow `load` later). What is not written while frozen is kept as it then was (`missed`, shown
  by `open` meanwhile) and written at the thaw; with the history off nothing of a chat left is kept.
  `read(view)`: what a view shows is what is stored. After `stop` no timer is made. The hook's own
  methods are `@internal`, as are `UnsavedChats`, `unsavedChatsOf` and `within`: `index.ts` names
  what it exports from these two files. Its reads and writes go one at a
  time (`serially`) and look at the view when their turn comes; no whole turn is saved while its run
  goes on until this window's answer is in (`answeredHere`), and a turn of this tab's own is saved
  even when a followed run's end reached it first (`ownUnsaved`); a re-read never replaces such a
  turn (`reread`: merged first). A save is for the store it was ASKED of (`Ask.into`: never read
  `this.current` / `this.kept` at a turn). A write is waited for `WAIT_MS` (4 s), then told and held
  and the chat's turn goes on; `Writing.newer` is how a late one learns that it was overtaken
  (skipped before it is made, followed by the newer one - `writeAgain` - once it has landed). What
  is kept of a deleted chat holds its messages weakly. Nothing asked of a store or of the host's list
  inside a turn is awaited without that limit (`answerWithin`, `within`): one answer that never comes
  would leave every later message unsaved. A chat left while it is answered has no later save, so a
  draft of it that fails is told and held like any write. Each store used keeps its own bases. Guards against losing or bringing back chats -
  `forget`, `freeze`, the retries -: `tests/chat-saver.test.ts`, each mutation-checked, and the React package's
  `tests/chat-history*.test.ts`. A change to what it does is made in the Flutter port
  (`lib/src/store/chat_saver.dart`) too.
- `src/unsaved-chats.ts` — `UnsavedChats`: per store, the saves that failed, a chat's writes one at
  a time, and the deletes under way. It outlives the view that made it.
- `src/chat-binding.ts` — `createChatBinding` (the saved chat shown bound to a host: `request` /
  `update` / `intend` / `onChange`, `notHere` and `opening` as a snapshot), `isChatId` (the chat-id
  rule: a lower-case UUID or `chat-<time>-<random>`, `MAX_CHAT_ID`), `chatIdOf`,
  `chatIdOfFragment` / `chatFragment` (`#chat=<id>`). The React package's `useChatBinding`
  (`<AgentChat chatId onChatChange>`), the element's `chat` / `dd-agent-chat-change` and Flutter's
  `ChatBinding` (a port) wire it. A guard: an id is read from a store only after `isChatId`;
  `tests/chat-binding.test.ts` (hostile ids, an absent id, the causes, stale reads) with a mutation
  check each.
- `src/util.ts` — `errMessage`, `followOtherTabs` / `listenToOtherTabs` (coalesced change notices
  from other tabs; the core's module or a LOADER of it - called only for a database to follow, the
  follow starts once it resolves, a stop before that starts none: `tests/tabs.test.ts`),
  `remoteAnswerOf`.
- `src/core-copies.ts` — the copies above (internal, no imports); `src/core-later.ts` —
  `loadAgentCore`, `agentCoreIfLoaded`, `AgentCoreModule` (public).
- `src/file-kinds.ts` (`fileKindOf`, `mediaFamilyOf` - moved from the React package's `Media.tsx`,
  which re-exports it), `src/image-resize.ts` (`downscaleImage`), `src/format.ts` (tokens,
  durations, `webSearchOf`, `imagesInOutput`).
- `src/voice/` — `record.ts` (`startRecording`: the permission asked only there, EVERY track
  stopped when a recording ends - stopped, cancelled, cut at `maxMs`, failed; `pickRecordingType`,
  `micProblemOf`), `recognizer.ts` (`SpeechRecognizerLike`, `createRecordingRecognizer`: one final
  result, `abort` sends nothing), `speak.ts` (`speakableText` - code never spelled out -,
  `splitForSpeech`, `languageOfText`, `createBrowserSpeaker`, `createAudioSpeaker` over revoked
  `blob:` URLs). `tests/voice.test.ts`.
- `src/voice/` again, the `./voice-session` entry (imports nothing; the main entry carries none of
  it): `endpointer.ts` (frames → utterances, a start dated BACK to its first frame, over the frame's `lagMs` too), `sentences.ts`
  (a streamed answer in sentences: the pieces joined are the text; linear, timed on hostile texts),
  `speech-queue.ts` (barge-in; `heard` never more than was said), `approvals.ts` (a security
  boundary, below), `transport.ts` (`VoiceTransport`: the interface, and what a realtime one needs),
  `chained-transport.ts`, `session.ts` (`createVoiceSession`: a new `Run` per `start`, a late event
  of an old one changes nothing; a host's callback that throws never leaves the microphone open).
  The Gemini Live transport, a raw WebSocket and Web Audio: `gemini-live-connection.ts` (one
  socket; the credential, below), `gemini-live-audio.ts` (`createGeminiLiveAudio`: the microphone
  through a worklet at 16 kHz, the voice at 24 kHz; a seam), `gemini-live-reader.ts` (a text read
  on a connection of its own, its transcript held to the text), `gemini-live-transport.ts` (what is
  PLAYED, turns kept until `respond`, resumption). The OpenAI Realtime transport:
  `openai-realtime-connection.ts` (one socket; the credential, below; `credential.ts` checks its
  shape), `openai-realtime-audio.ts` (24 kHz both ways) over `realtime-audio.ts` (the microphone,
  the worklet, the loudspeaker), `clip-player.ts` (one clip at a time, how much of it was HEARD),
  `host-speech.ts` (`say` / `ask`), `read-aloud.ts` (a reading held to its text) - these four know
  nothing of OpenAI and are written so that the Gemini transport, which has the same logic inside
  its own files, can move onto them - and `openai-realtime-transport.ts` (utterances by OpenAI's
  item, one response at a time and only when asked, truncation at what was heard, a new session told
  the history). `tests/voice-openai-realtime.test.ts` runs it against
  `tests/helpers/openai-realtime.ts`, a server that keeps the conversation and refuses what OpenAI
  refuses, written from the docs: NOBODY HAS RUN IT WITH OPENAI YET.
  The Gemini duplex transport (`gemini-live-duplex-1`, the Live Interactions API: paid by the
  connected minute, never a default, never called by a test): `gemini-duplex-connection.ts` (makes
  or joins an interaction, one socket; the credential, below), `gemini-duplex-transport.ts` (this
  API has no turns and marks no speech: utterances by `createEnergyVad` + `createEndpointer` with
  the transcripts' words, closed also in noise that never stops; an answer open for `turnEndMs`;
  "mm-hm" is no turn; questions and `say` through the Live API). `tests/voice-gemini-duplex.test.ts`
  runs it against `tests/helpers/gemini-duplex.ts`, written from the docs: NOBODY HAS RUN IT WITH
  GOOGLE.
  `createVoiceChat` over the two: `tests/voice-chat-openai.test.ts`, `voice-chat-duplex.test.ts`. Its
  `instructions` are a getter, read at every connection: never spread the object that has it.
  `tests/voice-gemini-live.test.ts` plays Google's messages in the order the API was seen to send
  them (`tests/helpers/gemini-live.ts`); no test needs a key. Of the browser's audio only the
  worklet and a suspended context are tested, on stand-ins: try it in Chromium after a change
  (`--use-fake-device-for-media-stream`).
  ElevenLabs for the chain: `elevenlabs-connection.ts` (every call; the credential, below) and
  `elevenlabs-speech.ts` (`createElevenLabsSpeech`: `input` wraps the host's detector and cuts
  recordings out of ONE open microphone - Gemini's, 16 kHz -, a recording is sent from 200 ms of
  speech on, once it is the only one; the words are taken only when as many segments came back as
  were ended, so segments are ended before ElevenLabs does it at 36 s, and anything else uploads
  the whole recording). `tests/voice-elevenlabs.test.ts` on a server that recognizes the very
  samples it got (`tests/helpers/elevenlabs.ts`), and the React package's
  `e2e/voice-elevenlabs.spec.ts`. Never tried with the service itself.
  No words of its own: what is said is the host's. `tests/voice-*.test.ts`, on a clock moved by
  hand (`tests/helpers/voice.ts`).
- `src/voice/tasks-view.ts` — the task list's logic for a screen (order, fold, words, news); pure.
  A host's board outlives its conversations: what is known of its tasks (`Order`: the chat, the
  person's words, the request it waits with) is per board (`known`), one conversation at a time.
  `VoiceTaskRun.said` is a security boundary: a task's own part and corrections only, never its
  goal. `taskHost.keep` holds a chat left while its task goes, so its saver writes what is recorded.
- `src/voice/tasks.ts` (`createVoiceTasks`) — the background tasks of `createVoiceChat` over the core's
  board and dispatcher; `task-talk.ts` the chain's small agent that calls them; `own-words.ts` whose
  words a task gets; `task-words.ts` what is said. The core is reached only through
  `controller.taskHost` (this entry imports nothing; the remote controller has no `taskHost`, so it
  has one run). `taskHost.hold` puts a task's request beside the chat's: no end, Stop or switch of
  the chat's run answers it. A security boundary: a task's order is the person's words; the model's
  text only picks which part is that task's, held synchronously (`take`) so one part never goes to
  two, and the note is made of the person's words (`claim`), never of the model's; the exchange may
  quote a page, so a change with an address from it is asked (`fromOthers`;
  `addresses.ts` compares them however written, base64 and spelled-out ones not); "never mind"
  (`takeBackPhrases`) stops only the task just started from the words before it (`begun`), an
  option's own words are matched before it and "stop", but a stop phrase only once (`goesOn`,
  `insists`: the next one in a row is no option of any question and stops everything, several tasks
  too; other words clear it), and without tasks only when the speech began after the question was
  read out (`read`, `began`); what the app says by itself opens no talk (`talkedAt`); `interrupt()` takes a request back; `task_stop` needs words of theirs, and what it stopped is not started from them; words
  while a question waits are judged like any other; a request cut before it was handled is taken up
  again (`carried`), never doubled; a change is asked about, not announced, while words are with a
  model (`handling`); every task runs with `ask-writes` or the chat's
  stricter mode, and a looser one chosen for the chat never reaches it; words that were not said
  to the agent (`not_for_me`) are dropped, their turn silenced; speech in one announcement turns
  every waiting change into a question; a question is answered only by words said after it was read. `guard:` tests in
  `tests/voice-own-words.test.ts`, `tests/voice-chat-tasks.test.ts`,
  `tests/voice-tasks-words.test.ts`, `tests/controller-tasks.test.ts`,
  a mutation check each.
- `src/html-preview.ts` — the sandboxed frame's security core (below), and the frame's height
  bounds (`clampFrameHeight`).
- `src/mcp-app.ts`, `src/mcp-app-policy.ts`, `src/mcp-app-sandbox.ts` — MCP Apps (below).
- `src/pipeline/controller.ts` — in the `./pipeline` entry: `createPipelineRunController(definition,
  options)`, a pipeline RUN as a store (the core's `createPipeline` built at the first run and again
  when the definition or what it is built from is a new object; `run` / `stop` / `reset` / `pause`
  / `resume(note)` / `send` - the core's `beforeNode` and `createPipelineControl` -, events folded by
  `pipelineStateReducer`; `getSnapshot` frozen, `subscribe`, `update(definition, options?)` - a new
  definition checked at once, its listeners told a MICROTASK later, so React's render may call it -,
  `dispose`: quiet first, then the run aborted and the agents closed). Moved out of the React
  package's `usePipeline`, line for line; React's hook, Vue's `usePipeline`, Angular's
  `injectPipeline` and Svelte's `createPipeline` wrap it - a change to what a run does is made
  here, with its test in `tests/pipeline-controller.test.ts` (dispose's quiet and the microtask
  notice each with a mutation check). It imports the core statically (as `./pipeline` does), so
  `./pipeline` needs a core with `createPipelineControl` and `checkNode` (1.0.1; the peer floor is
  1.2.0, for the reducer's `orchestrator.*` events and the controller's `mode`).
- `src/pipeline/` — `state.ts` (`pipelineStateReducer`, `pipelineNodeView`), `edit.ts` (pure
  editing helpers: edges and the entry kept consistent, the same object back when nothing
  changes), `codegen.ts` (`pipelineToCode`), `labels.ts` (`PipelineLabels`, its own object, not
  `AgentLabels`).
- `src/canvas/` — the generic canvas's maths (`geometry.ts`) and strings (`labels.ts`). It knows
  nothing about agents and imports NOTHING (`tests/canvas.test.ts`): liftable as it is. Ported to
  Dart in `packages/agent-flutter` (`lib/src/canvas/`, with `graphSheetLayout` / `autoLayout`): a
  change here is made there too - its `tool/gen_canvas_fixtures.mjs --check` (a Flutter test)
  fails until the fixtures are generated again and the port gives the same answers.
- `src/markdown/` — the answers' Markdown as a tree (`./markdown`; imports nothing but
  `workspacePathOf` from `named-files.ts`): `parse.ts` (`parseMarkdown`, `parseMarkdownInline`,
  `safeHref`, `workspaceLinkPath`, the `Markdown*` node types), `stream.ts` (a text still being
  written: `markdownSettled`, `parseMarkdownStreaming`, `emptyMarkdownStream` - nothing drawn
  changes its kind or gets shorter; a new construct in `parse.ts` needs its rule here), `render.ts`
  (what every renderer needs: `parseMarkdownCached`, `markdownPlainText`, `markdownCellIsLong`).
  Moved from the app (`apps/app/src/ui/markdown/`), its tests with it (`tests/markdown.test.ts`,
  `tests/markdown-stream.test.ts`; `tests/helpers/long-answer.ts` is a copy of the app's, whose
  `e2e/jitter.spec.ts` streams it - keep the two the same). The React renderer is the React
  package's `src/markdown/Markdown.tsx` (`@dudko.dev/agent-web-react/markdown`); its look is the
  `awr-md` block of `styles.css`, every rule under `:where()` (no weight: a host's own rules win).
- `src/styles.css` / `src/pipeline.css` — `awr-` classes, `--awr-*` custom properties, light +
  dark defaults, `[data-awr-theme]`. `pipeline.css` stands on its own (no `@import`; the React
  package's `tests/entries.test.ts` checks its names). The React package copies both from this
  package's `dist` at build time (`dist/styles.css`, `dist/pipeline.css` there) - edit them HERE.
- `tests/` — `node --test` over `dist` (the build runs first). The React-rendered parts of the same
  features stay in the React package's tests and e2e.

## The chat in 33 languages (`src/locales/`)

The chat's labels translated - the app's translations (`apps/app`), moved here so that every front
end speaks the person's language out of the box. The app takes its chat labels from here; its own
catalogs hold no `awr.*` key any more (its `tests/i18n.test.ts` fails on one).

- `catalogs/<tag>.ts` — the DATA: one catalog per language, the keys of `catalogs/en.ts` exactly
  (`AgentLabelKey`), strings with `{placeholders}` and plural entries (`{ one, few, many, other }`:
  the categories of `Intl.PluralRules(tag)`). `en` is the source - the app's English wording, which
  the translations were made from (not `defaultLabels`: that stays the package's own English).
  `es-419` = `es` + its differences, `fr-CA` = `fr` + `tight` (no space before ; ? !), `sr-Latn` =
  `sr` transliterated (`translit.ts`) - never copies, so they cannot drift.
  `en.ts` is two objects: the keys `build.ts` reads, and `more` - the words of parts another front
  end draws from the catalogs (the Flutter package's sub-agent rows, context meter, model picker,
  graph, MCP panel, MCP Apps cards, notebook; `AgentLabelMoreKey`). Every catalog here has them all
  (the test checks it), a host's own catalog may leave them out (`AgentLabelCatalog`), and they
  change nothing on the web until `build.ts` reads one - then move its key out of `more`. A label
  the Flutter package needs and the web has no word for goes there, in all the languages, never
  into Dart.
- `build.ts` — `labelsFromCatalog(tag, catalog)`: the catalog → an `AgentLabelsOverride` (the
  strings, the counted / filled-in phrases as functions over `Intl.PluralRules` /
  `Intl.NumberFormat` of `tag`; `formatTokens`, `formatBytes`). A number format is made at the call,
  never cached at import (the golden test replaces `Intl.NumberFormat`). A key the catalog lacks
  throws, naming it. `emptyState` is not here: the host's own words.
- `<tag>.ts` — the entries: `catalog` and `labels`. `index.ts` — `AGENT_LABEL_LOCALES` (`tags.ts`),
  `agentLabelLocaleOf` (exact tag, language-script, language, English; `no` → `nb`),
  `loadAgentLabels` (one LITERAL `import('./<tag>.js')` each, so a bundler splits them; the tsup
  plugin `localeFiles` keeps them imports of the language's own file, `./<tag>.cjs` in CommonJS -
  never the 33 catalogs inlined into the loader), `labelsFromCatalog`, the types.
- Machine-made, not reviewed by a native speaker: `ht`, `qu`, `gn` (as the app's `LOCALE_META`) -
  said in their files and in the README; keep it so until one is reviewed.

- `voice.ts`, `voice/<tag>.ts`, `voice/build.ts` — the words of a voice conversation
  (`VoiceChatWords`), moved here from the app: separate files, so the labels stay as they are for a
  page that never talks and for the Flutter generator. One flat catalog per language (English's
  keys, `{placeholders}`, lists with commas), the variants made from their base as the labels are.
  The FIRST take-back phrase is the one `gaveUp` quotes, the first stop phrase the one the app
  shows. A stop or take-back phrase must be a command when it is said ALONE: `voice-words.test.ts`
  holds the lists apart and against each language's everyday words (`COMMON`: "yes", "it doesn't
  matter", the words left out on purpose), and every stop phrase the app had (recorded in
  `tests/helpers/app-stop-phrases.ts`) stays a stop phrase. How phrases and options are matched is
  `src/voice/phrases.ts`: accents first, without them only for words written without any.
  `tags.ts` is the list of languages both loaders share.

Tests (`tests/locales.test.ts`): every language against the GOLDEN record
(`tests/golden/<tag>.json`: what the app's `agentLabelsOf` gave on main at 616d64c, before the
move - every string, and every function called with the samples of
`tests/helpers/label-samples.ts`: counts 0, 1, 2, 3, 5, 11, 21, 101, 1234, 1234567 and each value
of its other parameters; numbers recorded as markers of their `Intl.NumberFormat` call, since CI's
Node 22 / 24 / 26 carry different CLDR data, plural forms by the real `Intl.PluralRules`); the
catalog rules (English's keys, its placeholders, the language's plural categories, `{count}` in
every form but `one`, not English in disguise); the shape (only `AgentLabels` keys, functions where
it has them, no more parameters than it declares); the files (the loader carries no catalog; a
language's chunk carries that language, a variant also its base); and mutation checks that run the
checks on a broken catalog (a plural form, a category, a key, a placeholder). The app's
`tests/i18n.test.ts` holds what the app's chat gets to the same record. NEVER re-record the
golden files to make a test pass: a deliberate change of wording changes the record in the same
pull request, said in it.

To add a language: `catalogs/<tag>.ts` (every key of `en`, the language's plural categories), the
entry `<tag>.ts` (copy one), the tag in `tags.ts` (`AGENT_LABEL_LOCALES`) and in the `LOADERS` of `index.ts` and `voice.ts`, `voice/<tag>.ts` and its `COMMON` words in `tests/voice-words.test.ts`, the
README's list; a golden file for it is the reviewed output (`withNumberMarkers(() =>
flattenLabels(labels))`), committed with the language. A new LABEL key: into `catalogs/en.ts` and
every catalog, its use in `build.ts`, its samples in `label-samples.ts` if it is a function, and
its entries in every golden file (the reviewed output), in the same pull request.

## Security boundaries

Each guard below has a `guard …` test here AND a browser test in the React package's `e2e/`
(hostile pages, a hostile MCP App, counted endpoints), and a change needs a mutation check: the
test must fail with its guard taken out. Never weaken one to make a test pass.

- **The sandboxed frame** (`html-preview.ts`): `sandboxTokens` (empty or `allow-scripts`, never
  `allow-same-origin`, never a navigation, popup, form, modal or download token), `sandboxedCsp`
  (no network source, `frame-src 'none'`), `withCspFirst`, `buildSandboxedDocument` (the SHELL: the
  untrusted document is framed by a document of ours whose `frame-src 'none'` is the only thing that
  stops a frame navigating itself), `tokenizeHtml`. Tests: `tests/files.test.ts`; the frame element
  itself in the React package's `tests/files.test.ts` and `e2e/files.spec.ts`. Never render a
  workspace file by `blob:` / `data:` URL or as markup. `fileKindOf`: only the core's image types
  are pictures; SVG is source.
- **The MCP Apps frame** (`mcp-app.ts`, page side): `mcpAppCsp` (the app's policy from its
  resource's declared origins ONLY, each re-checked with `mcpAppPolicyOrigin` - the copy of the
  core's `mcpAppOrigin`; frames /
  workers / `<base>` never granted; `'wasm-unsafe-eval'` always and `'unsafe-eval'` never),
  `buildMcpAppDocument` (the policy first, one inner `sandbox="allow-scripts"` frame with the same
  policy first in it, `MCP_APP_RELAY` by window, never the reserved `ui/notifications/sandbox-*`),
  `McpAppBridge` (an allow-list of methods, parameters checked, `MCP_APP_MAX_IN_FLIGHT`, nothing
  but `ping` before `ui/initialize`, the tool's input / result once after `initialized`;
  `ui/download-file` / `sampling/createMessage` only with a handler), the link and message
  checks, `appDisplayModeAllowed` / `appGestureOf` (full screen only for an app that declared it,
  right after the person acted in its frame), downloads (`appDownloadRefusal`: programs,
  scripts, HTML / SVG / XML), `appHeightCap` / `nextAppHeightCap`, `isApprovalOfApp` (a request
  is its frame's), and the link to a sandbox page (`mcpAppSandboxTarget` - another origin,
  `https` or loopback `http`, `{server}` only as a DNS label -, `buildMcpAppSandboxShell` - no
  script, `frame-src` = the proxy's exact URL -, `McpAppSandboxLink` - source AND origin, one
  handshake). Never add `allow-same-origin`, an `allow` attribute, or a method to the allow-list
  without its consent and a test. Tests: `tests/apps.test.ts`, `tests/apps-features.test.ts`,
  `tests/app-prompts.test.ts`, `tests/apps-sandbox.test.ts`.
- **`mcp-app-policy.ts`** — shared by the page and the sandbox page, pure, NO imports (a Worker
  bundles it): `mcpAppPolicy` (`mcpAppCsp` is built on it: the two cannot differ), the policy as
  a PATH segment (`mcpAppPolicyToken` / `mcpAppPolicyOfToken`, canonical, strict), the sandbox
  message names, the colour scheme, and `mcpAppPolicyOrigin` - a COPY of the core's
  `mcpAppOrigin`: `tests/apps-sandbox.test.ts` holds them to the same lines and answers. Change
  both.
- **The sandbox page** (`mcp-app-sandbox.ts`, the `./mcp-app-sandbox` entry, for a SERVER): the
  page and `MCP_APP_SANDBOX_SCRIPT` (binds to the first ancestor on an allowed host that sends
  `sandbox-resource-ready`, once; writes the app into an `allow-scripts allow-same-origin` frame;
  relays to exact origins; ignores `sandbox` / `csp` / `permissions`), its headers (the app's
  policy + `frame-ancestors`), `parseMcpAppSandboxHosts` (exact origins, one-label `*`
  patterns), `mcpAppSandboxResponse` (Request → Response; 400 / 404 / 405 / 503; `?scheme=`).
  No core, no import but the policy module: `tests/entries.test.ts` checks the entry and its
  chunks. `apps/app-sandbox` deploys it; the demo's Vite servers mount it (through the React
  package's re-export).
- **The Markdown parser** (`src/markdown/`, `./markdown`): model output is untrusted. Raw HTML is
  text (no node is markup or carries an attribute); a link only through `safeHref` (`http(s)://`
  or `mailto:` then no blank, never decoded - every other scheme, relative and protocol-relative
  addresses and their obfuscated forms are text); a file link only to a workspace path,
  percent-decoded BEFORE `workspacePathOf`; a link's words hold no link (`words`); no picture
  (`![a](…)` is `!` and a link - what the app did); LINEAR on any text (code spans in one pass,
  brackets and destinations from lookups, a destination read once for all the `[` before it,
  `DEST_MAX` / `TITLE_MAX`, list nesting at most `LIST_NESTING_MAX` levels - deeper items are items
  of the last level, never dropped). Tests: `tests/markdown.test.ts` (`guard: …` and the "time"
  blocks - growth, never absolute milliseconds, except a bound of seconds), with a mutation check
  each; what the React renderer puts on the page: the React package's `tests/markdown.test.ts`.
- **Approvals by voice** (`src/voice/approvals.ts`): a model reads what a reply means, the CODE
  decides whether it counts. An allow only from an owner's utterance that BEGAN after the question
  (and any later sound of the agent) ended plus `echoGuardMs`, still pending and in time after the
  reader answered, with no other utterance of the owner under way or ended since, and `strict` met;
  a deny of the owner always; `none` (said to somebody else) goes on waiting to the same deadline;
  anything else is unclear or a deny. The transport's half: an utterance
  that begins after the echo window (`forget`, the session's `echoGuardMs`) or after a discarded
  noise gets a recording ASKED FOR after it, or none (`clean`, `takeFor`), so a reply is never
  transcribed together with older sound; quiet before an utterance is bounded (`RENEW_MS`); a
  transcript that may lack words (`incomplete`: the recording began less than `ONSET_MS` before the
  words, or after them; the recognition failed) can only refuse, and voids a "yes" before it; with
  several inputs each must name its `source`; and a question is said as given, not through
  `speakableText`. Never let `respond`, a function call or another participant approve. A transport
  never lets the model act - answer or call a function - on words not released with `respond`.
  Tests: `tests/voice-approvals.test.ts`, `voice-chained.test.ts`, `voice-session.test.ts` (`guard:
  ...`, with recorders that start slowly too), a mutation check each. The browser's own microphone
  and recorder: the React package's `e2e/voice-session.spec.ts` (Chromium, a fake device).
  The Gemini Live transport's half (`voice-gemini-live.test.ts`): the model hears the reply too.
  What it says and CALLS is dropped (the call answered at once with an error, `SILENT`) until a
  `respond` or a function's result, by the UTTERANCE (`answers`), never by a clock; after a result
  it may speak, not call. Google promises no order between transcripts and the rest: more words are
  waited for after an utterance's end, words of no known utterance are as old as the last one's
  START (`datedAt`), and a doubtful one heard since the question began is dated to that, so it
  never reaches `respond` either; outside an approval late words are the REST of the last utterance
  (`isRest`: an event of their own, the answer untouched), an answer older than its words is
  `parked` for them, and a noise takes no call from the model unless it `overheard` a reply; an
  utterance whose words may be missing is `incomplete`. Speech
  is dated back by 300 ms at least. A question is said only while its transcript is the text's,
  one with a number not before all of it is.
  The OpenAI Realtime transport's half (`voice-openai-realtime.test.ts`): `create_response` is off,
  a session that says otherwise is not used, and an answer nobody asked for is cancelled. Words the
  session did not take with `respond` inside `onTranscript` are deleted from the conversation;
  nothing is asked while an utterance is open or unsettled (`goOn`), and an answer that began with
  such words (`committed` before `response.created`) is thrown away and asked for again. A call
  made while the person speaks waits for their words. Speech is dated back by 300 ms, by the piece
  of sound it is in and the fastest delivery since (`heardAt`: a busy page), an unannounced one to
  the end of the last. After a reconnection it is dated as it was said, and is `incomplete` when
  its beginning was not kept, or when it is in sound that is sent again from a cut (a connection
  that hangs tells of no speech, and 10 s are kept: what was said before them is lost, so none of
  it is a yes). A call that waited for words waits for them there too.
  The Gemini duplex transport's half (`voice-gemini-duplex.test.ts`) - the ONE exception to "a
  transport never lets the model act on words not released": this model cannot be held back, so it
  is not given the words. From `ask` / `hold(true)` until the question is over it is sent ZEROS
  (`apart`), a question and its reply go through an inner `createGeminiLiveTransport` without
  functions, whose rules above hold, and `refusedSince` refuses every call - those waiting, those
  made meanwhile, and late ones, at once, even while new words are being said - until `respond` for
  an utterance that BEGAN after the question was over (the rest of a reply, and late words of
  before, are dated to before it; words that may be of before are `doubtful`). `interrupt`
  does the same, and mutes it. A call made while the person speaks waits for their words.
- **The credential of the Gemini duplex transport** (`src/voice/gemini-duplex-connection.ts`): the
  key only in a header to Google's one origin, no redirect followed, no cookies (the inner Gemini
  Live connections for questions and `say` have it in their address, as below); the token in this
  socket's address, so the socket and every constructor's or `fetch`'s error stay in that file, and
  Google's texts go through `scrub`, with every secret of the conversation (`secrets`: a resumed
  connection knows them too, and the part of a token Google calls it by). Nothing more is asked with
  the key after `close`.
- **The credential of the OpenAI Realtime transport** (`src/voice/openai-realtime-connection.ts`):
  a subprotocol, so the constructor's error and the socket never leave that file, and every text of
  OpenAI's goes through `scrub` (from its first 8 characters on, and anything like `sk-` / `ek_`).
- **The credential of the Gemini Live transport** (`src/voice/gemini-live-connection.ts`): it is in
  the socket's address, so the socket, its events and the constructor's error never leave that
  file, and a close reason goes through `scrub` (whole, encoded, cut short, `key=` / `token=`).
  Asked for at each connection, never kept, no connection after `close`. One guard test over every
  event, error, snapshot and console line, a mutation check per rule.
- **The credential for ElevenLabs** (`src/voice/elevenlabs-connection.ts`): only to the hosts of
  `HOSTS` (`region` is a key of it, checked at run time), `redirect: 'error'` (a header of our own
  would follow one), a key never in an address (a socket gets a single-use token, the voice's the
  key in its first message). An error carries the service's CODE when it looks like one, never its
  text, an address or a failed `fetch`'s message. Tests: `guard: the key goes to ElevenLabs only`,
  `guard: the credential is in no event...`, a mutation check per rule.
- **The model's questions and a server's questions** are consent boundaries too:
  `withoutOwnWords` and the elicitation queue each have tests and a mutation check
  (`tests/questions.test.ts`, `tests/elicitation.test.ts`).

## The Flutter port

`packages/agent-flutter` (Dart) ports this package's reducer, remote controller and Markdown
parser, and GENERATES its labels, tokens, presets and Markdown test cases from this package's
`dist` (`node packages/agent-flutter/tool/gen_ui_data.mjs`; its `--check` runs in the Flutter job).
A change to a catalog, `styles.css`' tokens, `presets.ts` or the parser: run the generator and
commit its output in the same pull request; a change to the reducer, the remote controller or the
parser: the same change in the Dart port (its client-trace and Markdown tests fail otherwise).

## Commands

```bash
pnpm nx typecheck @dudko.dev/agent-web-ui     # tsc --noEmit (nx builds the core first)
pnpm nx format:check @dudko.dev/agent-web-ui  # prettier
pnpm nx build @dudko.dev/agent-web-ui         # tsup → dist (ESM + CJS + d.ts) + styles.css, pipeline.css
pnpm nx test @dudko.dev/agent-web-ui          # node --test tests/*.test.ts (nx builds first)
```

A change here is a change to the React package too: run its checks and its browser tests
(`pnpm affected`, or `pnpm check`), since its components draw this package's state.

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- Intra-package imports use `.js` specifiers.
- Docs: the README (entries, what each part is for). The fields of the state, the labels and the
  security boundaries are documented for hosts in the React package's `docs/chat.md` and
  `docs/pipeline.md` - a new state field, label or guard goes there too, in the same pull request.
  How the chat is STYLED - tokens, palettes, type, skins, motion, parts, words - for every front end
  (React, `<dd-agent-chat>`, your own) is this package's `docs/styling.md` (the site's
  `/docs/styling/`, not in the npm package): a new token, skin or class a host may style goes there.
- Published by `release.yml` like the others (`.github/scripts/release-plan.mjs`, before the React
  package, which depends on it at run time and is held back until this version is on npm). Do not
  bump its version in a feature change: a release is its own pull request.
