# @dudko.dev/agent-web-react — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `packages/agent-web-react`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this package only.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site and on npm. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

React bindings for **`@dudko.dev/agent-web`**, the headless in-browser LLM agent.
This package adds a thin, UI layer: one hook (`useAgent`), a context provider,
and a set of optional pre-styled components. It ships **no agent logic of its
own** — the core does planning/tools/providers/vault; this package turns its
`AgentEvent` stream into React state and renders it.

The **Vite demo** lives in `apps/demo` of the monorepo; the browser tests in `e2e/` here run
against its production build.

## Principles

- **The core is the engine; this is the dashboard.** All model/tool/vault logic
  lives in `@dudko.dev/agent-web` (a peer dependency). Never reimplement it here.
- **Headless-first.** The event→UI mapping is a **pure reducer** (`agentStateReducer`, in
  `@dudko.dev/agent-web-ui`'s `src/state.ts`, re-exported here) with no React, clock or randomness
  — so it is unit-testable and lets hosts build a fully custom UI. Components are sugar.
- **React here, the rest in `@dudko.dev/agent-web-ui`.** Everything that does not need React -
  the reducer and its types, the label DATA, the pure helpers, voice, saved chats and their merge,
  the security cores of the sandboxed frame and of MCP Apps, the sandbox page, the pipeline
  reducer / editing / code generator, the canvas's maths, the stylesheets - lives in
  `packages/agent-web-ui` (its own `CLAUDE.md` has the layout and the guards). Paths written
  `agent-web-ui/src/…` below are that package's. This package takes it as a regular `dependency`
  (`workspace:*`), imports it (never bundles it: `external` in `tsup.config.ts`,
  `tests/entries.test.ts`) and re-exports every name it exported before: `tests/exports.test.ts`
  holds each entry to `tests/fixtures/exports.json`, recorded from the package BEFORE the move -
  never regenerate it to make the test pass (a new export may be added to it deliberately; none
  may go). A new pure helper goes into the ui package, with its unit test there; a component, a
  hook or a context stays here. Unit tests of the moved code are in `packages/agent-web-ui/tests/`
  under the same file names (`files.test.ts`, `apps*.test.ts`, `state.test.ts`, `voice.test.ts`,
  …: a `tests/…` named below for a moved file is there); what renders React stays in `tests/`
  here, the browser tests in `e2e/` here. Keep the ui package's peer range on the core the same
  as this package's.
- **The chat imports no value of the core.** `<AgentChat>` and what it renders (and
  `<RemoteAgentProvider>`) reach the core only through the ui package: its copies (`mediaFamilyOf`
  in `Media.tsx` is the ui package's, re-exported) and `loadAgentCore` (`use-chat-history`,
  `use-virtual-files`, `use-credentials` pass it to `followOtherTabs`; `useAgent`'s controller
  imports the core when it builds the agent). A value import of the core in a module the chat
  reaches puts the whole core - the AI SDK, zod - into every remote chat (the element's `backend`,
  the site's support chat); the element's `tests/entries.test.ts` and the site's
  `e2e/support-chat.spec.ts` fail on it. The main entry still RE-EXPORTS core names
  (`createAgent`, …) for hosts: a bundler drops them unless the host uses them.
- **Inside a shadow root, as in the document.** The components never read the DOCUMENT for
  "where is the focus", "what is under this point" or "did this event start inside": inside a
  shadow root (`@dudko.dev/agent-web-element`'s default) each of those answers the HOST. They ask
  the root they live in through `agent-web-ui/src/dom-root.ts` (`rootOf`, `activeElementOf`,
  `deepActiveElement`, `nothingFocused`, `isEventInside`, `eventTargetOf`, `deepElementFromPoint`,
  `composedContains`, `listenScrollAround`, `portalHostOf`), each answering in the light DOM
  exactly what the `document` call did. Never add a `document.activeElement`,
  `document.elementFromPoint`, `document.getElementById`, `event.target`-of-a-document-listener
  test or a window-only `scroll` listener: use those. The places and what each reads:
  `docs/chat.md` "Inside a shadow root". Guards that read them (`ArmedButton`'s cover check, the
  full-screen gesture's focus check, the dialogs' focus traps) are security boundaries: each has
  its light-DOM test and a shadow-root one. Browser tests: the `shadow` Playwright project
  (`playwright.config.ts`, `SHADOW_SPECS`) runs the specs of those parts with the chat in an open
  shadow root - the demo's own build mounted in one by `e2e/shadow.ts`' init script (`#root`
  answered inside a shadow root, the page's stylesheets adopted there with `:root` read as
  `:host`), the fixture pages mounting in one (`e2e/fixtures/mount.ts`). Specs that run in both
  import `test` from `e2e/test.ts`; page-side reads go through `window.e2eDom` (`active`, `at`,
  `all`, `html`, `text`), the light-DOM answer of each being the `document` call it stands for.
  `e2e/shadow-root.spec.ts` checks each project really is what it says. A new spec of a part that
  reads the focus, a point or an event's target joins `SHADOW_SPECS`.
- **`useAgent` is the seam - and it is the controller + React.** Building the agent, streaming
  its events into `AgentUiState`, `run/stop/reset/reload`, consent, questions, other tabs: all of
  it is `@dudko.dev/agent-web-ui/controller`'s `createAgentController` (that package's
  `src/controller.ts`, its tests in `tests/controller.test.ts`). The hook keeps ONLY the React
  wiring: the controller made in a mount effect (never in render: making one builds the agent and
  opens channels) and disposed in its cleanup - StrictMode's second mount gets a new one; the
  first render shows `createInitialAgentSnapshot(config)`; the latest config and options handed
  over after every render (`update(config, { options, rebuild: false })`), a rebuild when `deps`
  change (not for the deps it was made with); `useSyncExternalStore` over `subscribe` /
  `getSnapshot`; methods of a stable identity for the component's life that reach the current
  controller - and the calls that change the view or the agent to come (`loadChat`, `reset`,
  `reload`, `setApprovalMode`, `discardUndelivered`) made before it exists (a child's mount effects
  run before the parent's) are kept and replayed on it in order; `agent` read from the controller
  at render. A change to what the agent does goes into the controller, never here. Everything else
  composes the hook.
- **Optional peers.** `react`, `react-dom`, and `@dudko.dev/agent-web` are peers.
  Model providers / WebLLM are the **core's** optional peers — this package never
  imports them directly.
- **Styling is opt-in.** Components carry `awr-`-prefixed classes and read
  `--awr-*` custom properties; `styles.css` is a separate import. The stylesheets live in
  `@dudko.dev/agent-web-ui` (`agent-web-ui/src/styles.css`, `agent-web-ui/src/pipeline.css` - edit
  them THERE) and the build copies them verbatim from its `dist` into this package's `dist`, so
  `@dudko.dev/agent-web-react/styles.css` / `pipeline.css` are the same files at the same paths.
  No CSS-in-JS runtime, no CSS imported from TS.

## Layout

- `agent-web-ui/src/state.ts` — the pure `agentStateReducer` + `createInitialAgentState`.
- `agent-web-ui/src/types.ts` — `AgentUiState`, `ChatMessage`, `StepView`, `ToolCallView`, …
- `src/hooks/` — `use-agent` (the hook: the ui package's controller + React, see above; `send` /
  `stopSubagent` steer a running agent through the core's `RunControl`), `use-credentials` (vault),
  `use-local-model` (any on-device runtime as an engine) + `use-webllm-model`
  (its WebLLM engine), `use-mcp` (remote MCP + OAuth round-trip; every OAuth provider is built
  by `newMcpOAuthProvider` - it refuses `oauth.registration` `'cimd'` / `'dcr'` on a core that does
  not know the option - and the redirect record goes through `mcpOAuthRecordOf` /
  `mcpOAuthOptionsOfRecord`, so the same client comes back; `oauthRegistration` from
  `mcpOAuthRegistrationOf`),
  `use-remote-agent` (`useRemoteAgent`: the ui package's `createRemoteAgentController` + React -
  an agent on a server; `useControllerStore` in `use-agent.ts` is what both hooks share: the
  controller made in a mount effect, made again when its deps change - for the remote one the base
  URL and a CHANGE of the `sessionId` prop to a session it is NOT already on: the id it started,
  handed back by the host, makes no new controller, and neither does a render with the host's old
  prop before it handed that id back (a re-render on the snapshot: the stale prop - none, after
  New chat - made a controller without a session on a chat opened on a kept one: the empty state,
  then the new session's replay; `tests/remote-agent.test.ts`, the element's
  `e2e/remote-redraw.spec.ts`, the site's `e2e/support-chat.spec.ts`) - read through
  `useSyncExternalStore`, methods of a stable identity;
  `<RemoteAgentProvider>` in `context.tsx`; `tests/remote-agent.test.ts`),
  `use-mcp-servers` (several servers), `use-chat-history`, `use-virtual-files`,
  `use-speech-to-text`, `use-audio-recorder`, `use-read-aloud`, `use-speech-voices` (voice, below).
- Voice — `agent-web-ui/src/voice/record.ts` (no React: `startRecording` over `getUserMedia` + `MediaRecorder`
  - the permission asked only there, EVERY track stopped when a recording ends: stopped,
  cancelled, cut at `maxMs`, failed -; `pickRecordingType` (Opus in WebM, AAC in MP4 for Safari /
  iOS), `audioTypeOf` / `audioExtensionOf`, `micProblemOf` → `MicProblem`), `agent-web-ui/src/voice/recognizer.ts`
  (`createRecordingRecognizer`: a `SpeechRecognizerLike` that records and hands the audio to the
  host's `transcribe`, one final result; `abort` sends nothing), `agent-web-ui/src/voice/speak.ts`
  (`speakableText` - Markdown as words, code blocks never spelled out -, `splitForSpeech`,
  `voiceFor` / `voicesOf`, `createBrowserSpeaker` over `speechSynthesis`, `createAudioSpeaker`
  over a host's `synthesize` played from revoked `blob:` URLs; `SpeechOutputError` = the engine's
  own failure, said with `readAloudFailed`); hooks `use-audio-recorder`, `use-read-aloud` (one
  reading at a time), `use-speech-voices`; `useSpeechToText` takes `createRecognizer` (kept
  stable: a new factory aborts) and reports `finishing` / `errorMessage`. In the components:
  `AgentComposer` `speech.createRecognizer` and `voiceMessage` (the recording strip, Send off
  while recording, the recording added as an attachment without `convertFile` or a refusal),
  `MessageList` / `AgentChat` `readAloud` (the Listen control on finished answers, right under the
  text - before pictures and files; each answer read in ITS language by the script of its letters,
  `languageOfText`, never the UI's alone: an English UI spelled a Russian answer on iOS) and an audio
  attachment played from the workspace (`AttachmentView` with `files`), with the recorder's length
  (`ChatAttachment.durationMs`, `audioDuration`) and `settleAudioDuration` (Chrome's WebM has no
  duration: one seek past the end, back to the start). A message of attachments only has no text:
  the composer sends `label: ''`, `useAgent` shows the turn by its attachments, `MessageList` draws
  no bubble and names the group by `attachmentsText` (`voiceMessage`, else the files' names);
  `chatTitle` / `useChatHistory({ labels })` title such a chat by its recording's transcript, else
  the same words.
  The mic while listening (`.awr-mic.is-on`): a solid `--awr-danger` disc, the stop square in
  `--awr-danger-fg`, a ring pulsing (`::after`, transform / opacity; still with reduced motion),
  the time beside it (`.awr-mic__time`: its own component, mounted only while it listens - nothing
  else renders twice a second - and out of the layout, so the input keeps its width), named
  `micListening`, no `aria-pressed` (its name changes: the APG's button pattern); finishing is
  `.is-busy`, calm. Its
  selectors carry `:hover`: iOS keeps a tapped button hovered and `.awr-iconbtn:hover:not(:disabled)`
  (0,3,0) painted the listening state back to grey - `e2e/voice.spec.ts`'s dictation tests (a
  stubbed `SpeechRecognition`; Chromium has both names) hover it and check the fill. Labels `transcribing`,
  `mic*`, `dictationFailed`, `recordVoiceMessage`, `voiceMessage` (the noun), `recording*`,
  `audioAttachment`, `audioDuration`, `readAloud*`.
  Guards: `tests/voice.test.ts` (tracks stopped on every end, nothing sent on abort, the text
  read, the engines) and `e2e/voice.spec.ts` (the demo: Chromium's fake microphone, a voice
  message transcribed, read aloud with a stubbed `speechSynthesis`, a refused microphone) - each
  with a mutation check. The demo turns on `voiceMessage` and `readAloud` (the device's voices).
- `agent-web-ui/src/approval-queue.ts` — `createApprovalQueue`, the consent queue behind the controller's (`useAgent`'s)
  `approve` / `deny` (the core's `onRequest`): a request whose `signal` aborts (the core's
  `timeoutMs`, a stop) leaves it, so no stale resolver is kept. `tests/approval-queue.test.ts`.
- `agent-web-ui/src/chat-history.ts` — `ChatRecordStore` (the seam `useChatHistory` and `<AgentChat history>`
  take: any store of the host's own, `tests/chat-history-own-store.test.ts`) and `ChatHistoryStore`
  (raw IndexedDB, memory fallback). Its connection is
  closed on `versionchange` and let go on the browser's `close` (listeners, not the `on*`
  properties), like the core's: another tab's deletion or upgrade is never held up, the next use
  opens a new, empty database. `tests/tabs.test.ts` (+ a deletion in a real browser in
  `e2e/tabs.spec.ts`).
- The message box's limit (`AgentComposer` `longText: { maxInputChars, excerptChars?, readTool? }`,
  off by default - a host without it gets the box it had; the app and the demo set 4,000 and
  `excerptChars` 4,000). The rule: ONE character typed into a full box is not inserted; any longer
  text that would take the box over it is never cut - attached whole. NO `maxLength` (it cuts
  silently: an Android keyboard's clipboard chip, phone dictation, an IME commit; Safari counts
  graphemes) - never add it back. Counted in UTF-16 code units, a line break as one (`boxLength`).
  Three layers, by how the text arrives: (1) the `paste` handler; (2) a `beforeinput` listener for
  every insertion it can cancel (`insertText`, `insertFromPaste`, `insertFromDrop`,
  `insertFromYank`, line breaks; not while composing, not `insertReplacementText`) - decided by
  `longTextRoute` (`insertionFits`: the selection it replaces counts; `'stop'` only `fromBox` and
  `isOneCharacter`) before the box holds it; (3) the backstop in `onChange` / `compositionend`
  (`overflowOf`: the inserted part by the common start and end, surrogate-safe) - the box goes back
  to what it was, the part attached (`takenBackRef`: Firefox's `input` after `compositionend` is not
  a second edit). Dictation and `draft` go through `takeLongText` without `at` (never `'stop'`);
  `put` writes `textRef` before `setText` (two finals in one event both land - for every host).
  `addLongText` (`longTextName`, the attachment bounds, refused in words over them) announces in the
  polite region (`pastedAsFile` / `dictatedAsFile`); the region says `inputLimitReached`, or
  `inputLimitFull` with attachments off; `aria-describedby` only while the counter shows. What the
  model gets is `withAttachments`' `excerptChars` (OPT-IN: the note tells the model to read on
  with `readTool`, so the agent needs `createFileTools` over `files`): a text attachment with a
  `path`, not `converted` (a host's `convertFile` text), longer than the bound goes as
  `textExcerpt` + `excerptNote` (lines counted as the core's `fs_read`: `lineCountOf`) with the
  path ONCE in the block's heading (the app's `applyMoves` rewrites each mention it counts).
  Saving (`saveAttachments`, every host with `files`): each attachment a NEW file, named by the
  workspace when it has `saveAttachment` (the host's policy: the app's `forComposer` places it and
  keeps a file of the same bytes once - `created: false`, never deleted on a rollback), else here
  (`freeAttachmentPath`: `-2`, `-3`… against the workspace and the message) - never both, or a file
  is written twice under two names; written BEFORE the
  message goes, all or nothing - a failed write deletes what this send created, sends NOTHING
  (`attachmentSaveFailed`) and keeps the text and the chips (the box is read-only while it writes).
  Labels `pastedText`, `dictatedText`, `inputCount`, `inputLimit`, `inputLimitReached`,
  `inputLimitFull`, `pastedAsFile`, `dictatedAsFile`, `longTextRefused`, `attachmentSaveFailed`.
  Guards: `tests/long-text.test.ts` (the pure parts), `e2e/long-text.spec.ts` - the demo (a real
  Ctrl+V, a `paste` event, `insertText`, a CDP drop, a CDP IME commit, keys at the limit) and a
  test-only page `fixtures/composer-page.ts` (no `longText` at all, attachments off, `maxBytes`,
  a workspace whose writes fail, `convertFile`, `draft`, two finals in one event) - each with a
  mutation check; `apps/app/e2e/long-text.spec.ts`. The demo's "Message limit" setting (on) is
  turned off in `e2e/tabs.spec.ts`'s second tab: the relay's 32,000-character cap is the guard
  there, and only a box without the limit can hold a text over it.
- A send before the agent is ready (`AgentComposer`'s `submit`): while the agent starts
  (`initializing`) Enter / Send is REMEMBERED (one at a time; an info notice whose dismiss cancels
  it; the text and the chips stay, editable) and made by the same path once it is ready - only
  while the chat, the text and the attachments are those of the press (else it is taken back; while
  the chat of the start is read - `chatOpening` - the press is for the chat that comes, unless the
  person moves: `moves`); a
  failed start ends the wait in words (`notSentFailed`); any other
  not-ready state refuses in words. Never a send that does nothing silently. The decision is the
  ui package's `notReadyIntent` / `notReadyReason` / `waitingSendStep`. Guards:
  `agent-web-ui/tests/chat.test.ts` (the tables), `e2e/composer-ready.spec.ts` on a test-only page
  (`fixtures/ready-page.ts`: the real `useAgent`, its start held through `learning.store.list()`),
  `apps/app/e2e/send-before-ready.spec.ts` (the app's build held on the core's `sandbox` chunk,
  and the building of its models held on `crypto.subtle.decrypt`: the app shows that time as
  `initializing` itself, `apps/app/src/agent/starting.ts`) - each with a mutation check.
- `agent-web-ui/src/composer.ts` — the composer's pure helpers (slash commands, attachment
  kinds/refusals, notices, the chip menus' `menuSections` / `menuKeyTarget`: options with a
  `section` under its heading, in the order given; arrows / Home / End in `AgentComposer`'s
  `useMenuKeys` - `e2e/model-menu.spec.ts` on the demo, whose models are sectioned by provider);
  `agent-web-ui/src/image-resize.ts` — `downscaleImage`.
- `src/labels.tsx` — `AgentLabelsProvider` and `useLabels` (the React side); the strings
  themselves (`AgentLabels`, `defaultLabels`, `mergeLabels`) are `agent-web-ui/src/labels.ts`,
  re-exported here. Components take `labels` overrides.
- MCP elicitation (a server asks the USER something during a tool call), in four parts:
  - state: the reducer folds the core's `mcp.elicitation-requested` / `mcp.elicitation-answered`
    into `AgentUiState.elicitations` (`ElicitationView`; optional - absent until a server asks, so
    a state without the feature is what it was; a subagent's question surfaces on the run;
    `stopped` cancels the pending ones). It is deliberately NOT mirrored onto the run's
    `ChatMessage` (a saved conversation must not hold a server's form) and never holds an answer.
  - `agent-web-ui/src/elicitation.ts` - pure, no SDK, no `./mcp`: the queue the hooks hand the core as
    `onElicitation` (`createElicitationQueue`: `request.id → resolver`, each question leaves once -
    answered, `cancel` on `ctx.signal` abort, on a disconnect, on unmount), `elicitationConnectOptions`
    (OFF adds no key at all: no capability, the wire unchanged), and the prompt's pure half (fields →
    controls, the draft, `elicitationFormAnswer` with the core's own rules - `tests/elicitation.test.ts`
    cross-checks it against the core's `validateMcpElicitationContent` - `elicitationLink`, the
    countdown). The queue is exported from `./mcp`, the form helpers from the main entry.
  - hooks (`./mcp` only): `useMcp` / `useMcpServers` take `elicitation: true | settings` and per
    server `protocol: 'legacy' | 'auto' | 'modern'` (passed only when given), and return
    `pendingElicitations`, `answerElicitation`, the negotiated `protocol` / `protocols`
    (`useElicitationQueue` in `use-mcp.ts` is shared by both).
  - `src/components/ElicitationPrompt.tsx` (main entry) beside `ToolApprovalPrompt` in `AgentChat`
    (`elicitations`, `onElicitationAnswer`, `showElicitation`, `renderElicitation`,
    `components.ElicitationPrompt`). A consent boundary: the server's text is plain text in a box
    captioned as the server's, a link is opened only by the click on Open (`window.open(url,
    '_blank', 'noopener,noreferrer')`; no `<a>`, no Open for anything but https / loopback http),
    and typed values live in the form's own state only (`e2e/elicitation.spec.ts` looks for them in
    the DOM, storage, IndexedDB, the console and the model's requests). Labels `elicitation*`.
- The model's questions to the person (the core's `ask_user`, `config.askUser`), in four parts:
  - state: the reducer folds `user.question-asked` / `user.question-answered` into
    `AgentUiState.questions` (`QuestionView`; optional - absent until the first; a helper's
    question, nested in `subagent.event`, surfaces on the run marked with the helper; `remote` for
    another tab's; `stopped` ends the pending ones). Not mirrored onto the run's `ChatMessage`.
  - `agent-web-ui/src/questions.ts` - pure, types-only imports of the core: `createQuestionQueue` (the handler
    `useAgent` hands the core as `askUser.onQuestion`: `request.id → resolver`, each question leaves
    once - answered, declined on `ctx.signal` abort, on `cancel` / `dispose`), `askUserWith` (on
    without a handler gets the hook's; a host's own wins; off adds nothing), `questionTimeoutOf`,
    the card's answers (`questionChoiceOf`, `questionOtherOf`; `tests/questions.test.ts` holds them
    to the core's `checkAskUserAnswer`), and `withoutOwnWords` - the reducer's first step for every
    event: an `ask_user` result that is not one of the known label-only texts (`askUserOutputKept`:
    a choice, a decline, no answer in time, not asked, the cap) loses its `output`, in
    `step.tool-result`, `step.complete` and nested `subagent.event`s, so the person's own words
    are never in the steps, a saved chat or the event log. A guard: each part has a test and a
    mutation check; a new core wording that is label-only must be added there deliberately.
  - hook: `useAgent` supplies `onQuestion` when `config.askUser` is on without one (option
    `questions`, default true) and returns `pendingQuestions` / `answerQuestion`; `stop()` and a
    run's end cancel what is left, unmount disposes. A question never crosses tabs.
  - `src/components/QuestionPrompt.tsx` beside `ToolApprovalPrompt` in `AgentChat`
    (`showQuestions`, `renderQuestion`, `components.QuestionPrompt`): one card at a time, options
    as buttons (toggles + Send with `multiple`), Other… with a field (typed text in the card's
    state only), Skip, keys 1-6, the countdown, the outcomes the agent went on without (not a
    stop), another tab's question without buttons (+ `remoteWaitingConsent` above the composer).
    Model text is text nodes only. Labels `question*`. `e2e/questions.spec.ts`.
- `agent-web-ui/src/mcp-types.ts` — structural types for the core's optional `./mcp` subpath,
  which `use-mcp` loads with a dynamic import (never a static one).
- `src/mcp.ts` — the **`./mcp` entry**: `useMcp`, `useMcpServers` and their helpers
  and types. They are deliberately NOT in `src/index.ts`. A bundler resolves even a
  dynamic `import('@dudko.dev/agent-web/mcp')` at build time, and the core's `mcp.js`
  statically imports the optional `@modelcontextprotocol/client` (the 2.x MCP SDK; it was
  `@modelcontextprotocol/sdk` 1.x up to core 0.0.39) — so any reference from
  the main entry fails webpack/CRA builds of hosts that never use MCP.
  `tests/entries.test.ts` enforces it (and that no entry of THIS package imports the SDK at all);
  don't move MCP back "for convenience". `isUnauthorizedError` recognises the SDK's error by the
  class the core re-exports (a brand on 2.x, so it holds across two copies of the SDK), then by
  `name`, then by `constructor.name` (1.x cores): `tests/mcp.test.ts` loads the real class through
  the core's `./mcp` and a second copy of the SDK. The `@modelcontextprotocol/sdk` 1.x
  devDependency is there for `e2e/servers.ts` only: a real 1.x MCP SERVER over real sockets.
- `src/pipeline.ts` — the **`./pipeline` entry**: the pipeline editor. Like MCP, deliberately NOT in
  `src/index.ts` (a chat host should not carry a canvas and a code generator, nor need a core that
  has `createPipeline`); `tests/entries.test.ts` checks the main entry and every chunk it loads.
  Two layers, kept apart:
  - `src/canvas/` — a GENERIC canvas (`Canvas`, `CanvasPort`). Its maths as pure functions and
    its strings are `@dudko.dev/agent-web-ui/canvas` (`agent-web-ui/src/canvas/`). It knows
    nothing about agents and imports only `react`, `@dudko.dev/agent-web-ui/canvas` and its own
    files (`tests/canvas.test.ts` fails otherwise): it must stay liftable into a package of its
    own. Our own code, no canvas / graph / drag library - and no new dependency in this package
    (its one dependency is `@dudko.dev/agent-web-ui`).
  - `src/pipeline/` — the editor: `PipelineEditor` (+ toolbar, issues, run bar, `PipelineResults`,
    `PipelineCodeDialog`), `PipelineNodeCard`, `PipelineInspector`, `use-pipeline` (the hook: the ui
    package's `createPipelineRunController` + `useSyncExternalStore`, updated in render, disposed
    at unmount, a new one for StrictMode's second mount - no run logic of its own),
    `labels.tsx` (`PipelineLabelsProvider`, `usePipelineLabels`), `icons`. The pure parts are
    `@dudko.dev/agent-web-ui/pipeline` (`agent-web-ui/src/pipeline/`): `state` (the pure
    `pipelineStateReducer`, the pipeline's `agentStateReducer`), `edit` (pure editing helpers:
    they keep edges and the entry consistent and return the same object when nothing changes),
    `codegen` (`pipelineToCode`), `labels` (`PipelineLabels` - its own object, not `AgentLabels`;
    `tests/pipeline.test.ts` here fails when a key is missing from `docs/pipeline.md`).
  - `agent-web-ui/src/pipeline.css` — its stylesheet, separate from `styles.css` and standing on its own (same
    `awr-` prefix, same `--awr-*` tokens with the same light + dark defaults), copied to `dist`.
- `src/markdown.ts` — the **`./markdown` entry**: the answers' Markdown. `src/markdown/Markdown.tsx`
  (moved from the app's `ui/markdown/`): `<Markdown text streaming? className?>` (React elements of
  the ui package's tree - `@dudko.dev/agent-web-ui/markdown`, re-exported by the entry -, never
  HTML; `streaming` through `parseMarkdownStreaming`, finished texts through `parseMarkdownCached`;
  a `<div class="awr-md">`, tables in `.awr-md__table`, long cells `.awr-md__cell--long`; the look is
  the ui package's `:where(.awr-md)` block of `styles.css`), `markdownContent` (`renderContent`: the
  assistant's answers through it, the person's text and an error as text), `markdownFileContent` /
  `isMarkdownPath` (`renderFileContent`: a `.md` / `.markdown` file). NOT in `src/index.ts`:
  `<AgentChat>`'s default stays plain text and the main entry's size as it was
  (`tests/entries.test.ts`: no Markdown code in it or its chunks). Its file links are the MAIN
  entry's `WorkspaceFileLink` and listing context: `Markdown.tsx` imports `../index.js`, and
  `tsup.config.ts`' `markdownImportsMain` plugin makes that the package itself
  (`@dudko.dev/agent-web-react`, external) - bundled, the CJS build (no splitting) would carry a
  second context the transcript never provides; `tests/entries.test.ts` fails on a copy. The app
  and the demo alias `@dudko.dev/agent-web-react/markdown` to `dist/markdown.js` (the demo's
  `tsconfig.json` too). Guards (a test each, with a mutation check): no markup from a string (the
  source and the build scanned), every `<a>` `http(s)` / `mailto` with `target="_blank"
  rel="noreferrer noopener"`, every attribute the renderer's own, no `<img>`, no link or control
  inside a link's words, a file link outside a transcript its words - `tests/markdown.test.ts`; the
  parser's in the ui package's `tests/markdown*.test.ts`; in a browser, the app's
  `e2e/workspace-links.spec.ts` / `e2e/jitter.spec.ts` and this package's `e2e/files.spec.ts` (a
  `.md` file's preview in the demo).
- `src/components/presence.ts` — `usePresence(open, ref, appear)`: a part kept drawn while its
  exit animation runs (`is-closing`, `inert`), removed at once when it has none
  (`exitDurationMs`), and `is-entering` only when opened after the first paint (`AgentChat`'s
  `settled`). Used for the side panels and the shade. A closing panel had the focus: React gives it
  back to the still-attached panel after the commit, so the overlay's cleanup focuses the opener
  again in a microtask (`e2e/overlay.spec.ts` "Esc gives the focus back"). `<AgentChat motion>`
  sets `data-awr-motion` (and `skin`, `data-awr-skin`: the ui package's "Skins"; `e2e/skin.spec.ts`); while saved chats load (`chats.loading`, no messages) the transcript is
  a placeholder (`.awr-messages__restoring`), never the empty state - `e2e/restore.spec.ts`
  records the DOM from the first node (mutation-checked). Menus, dialogs, the app's sheet, cards
  and notices leave through `useExitGhosts` (an inert, aria-hidden copy, `is-leaving`; not for a
  part mounted again in the same batch) - a spec that counts cards excludes `.is-leaving`.
  Sideways-scroll checks take only a positive `scrollWidth - clientWidth`: a desktop keeps a
  scrollbar's room on every service (`scrollbar-gutter`), and with the bars hidden (headless
  Chromium) the root is that much narrower than `clientWidth` - not a sideways scroll. Geometry read in an e2e right after a
  panel opens waits for its entrance (`settled` in `e2e/overlay.spec.ts`).
- `src/context.tsx` — `AgentProvider` + `useAgentContext`.
- `src/components/` — `AgentChat` (panel: history sidebar, transcript,
  composer, files panel; slots / render props / components / theme),
  `AgentComposer`, `MessageList`, `StepList` (+ `ToolCallRow`),
  `ToolApprovalPrompt`, `ElicitationPrompt`, `ApprovalModeSwitch`, `ChatHistoryList`, `FilesPanel`, `LearnedSkills`
  (the agent's notebook: `learned` in the state belongs to the agent, not the conversation),
  `MemoryCard` (a fact the HOST's app remembered / changed / forgot, with Undo - the package keeps no
  memory; drawn through `renderToolCard`, `MessageList`'s tool calls as cards in the answer, outside
  the folded activity: the host returns a node for the calls it wants, `null` for the rest; labels
  `memory*`),
  `SubagentTree` (+ `SubagentRow`: `subagents` in the state is a flat list that IS a tree -
  `parentId` / `depth`, nested by `subagentTree`; nested `subagent.event` envelopes are unwrapped in
  the reducer, and a helper's consent request is lifted from them), `Media` (`GeneratedMedia`: a
  generated file read from the VFS into an object URL, only the core's media types, never SVG;
  `TranscriptBlock`),
  `FileChips` (+ `FileChip`, `SourceView`: the files an answer wrote - `writtenFiles` in the
  state, folded from the core's `file.written` / `file.deleted`; a file's text is always text
  nodes; + `NamedFileChips`: the workspace files a finished answer NAMES - `agent-web-ui/src/named-files.ts`,
  pure: `pathsNamedIn` (whole inline code spans and link / image destinations, never in a fenced
  block, never normalised), `namedFilesOf` (only what the workspace's LISTING has - no read, no
  fetch -, minus the written / made ones while their chips show, at most `NAMED_FILES_MAX` 12); the
  scan is LINEAR whatever the model writes (code spans by one pass over the backtick runs, never a
  back-reference regex; the link text holds no bracket) and reads `NAMED_FILES_TEXT_MAX` (100,000)
  characters - a back-reference regex froze a saved chat for seconds on a 20 KB answer; a picture
  through `ImageViewer` (`FileChips imagesInViewer`, inline while `imageViewer={false}`);
  `showNamedFiles` (default `showFileChips`); ONE listing of the workspace per `MessageList`
  (`WorkspaceListing.tsx`: `WorkspaceListingProvider` / `useWorkspaceListing`, internal - every
  chip group reads it; one used alone lists for itself); `tests/named-files.test.ts` - each guard
  with a mutation check, the scan's time on texts built to make a regex crawl - `e2e/named-files.spec.ts`
  (a test-only page, `fixtures/named-files-page.ts`: `list` counted, the viewer off, the defaults)
  and `apps/app/e2e/named-files.spec.ts`; + `WorkspaceFileLink`: a link in an answer to a workspace
  file, for a host's Markdown - the words as a `<span role="button">` (click, Enter, Space), NEVER a
  `<button>` (one box: a long link jumped to the next line whole, `apps/app/e2e/workspace-links.spec.ts`
  holds its line boxes to the plain words') and never `<a href>`, only for a file of the
  transcript's listing (`useTranscriptWorkspace`, the same provider - no listing of its own; the
  listing's `byPath` map), else the words as text; a picture in the viewer, the rest in
  `FilePreview` (the chips' preview, `closable={false}`) in `.awr-filedialog`; the dialog keeps
  the file it opened (deleted meanwhile: `fileGone` in it; focus back to the words' element,
  which stays; no reopening by itself; a picture read as nothing: the dialog, saying so); the
  transcript's `htmlPreview` / `renderFileContent` are a context of their own
  (`useTranscriptPreview`, read by an open dialog only: a host's new function each render would
  draw every link again - so is `ImageViewerProvider`'s value memoised); keys go to the TOPMOST
  of the package's dialogs (`dialog-layers.ts`, `useDialogLayer(active?)`: the file dialog, the
  viewer, and an MCP App while it is full screen; a Markdown file in the preview links on, and the
  dialog below took Esc and Tab too);
  `tests/named-files.test.ts`, `e2e/named-files.spec.ts` (the page's `links`: one listing, renders
  counted by React's Profiler, a deletion while open, an unreadable picture - each with a mutation
  check)), `SandboxedFrame` (untrusted HTML in host-drawn chrome), `McpAppFrame` / `McpAppLine` /
  `AppRequestPrompt` (MCP Apps, below),
  `ContextMeter`, `Composer` (minimal), `PlanView`, `ModelLoadBar`, `DeviceModels` ("Models on this
  device": the ui package's `deviceModelsView`; `onDownload` ONLY from its consent's confirm,
  `onDelete` only from its question's - a guard the app's and Studio's consent rests on,
  `tests/device-models.test.ts` with a mutation check; no engine imported),
  `UsageBadge`, `ApiKeyForm`, `icons`, `format`. Docs: `docs/chat.md`.
- `apps/demo/src/app-sandbox.ts` (monorepo root) — where the demo's apps run: the production sandbox
  page (`apps/app-sandbox`), or on loopback the same page under the other loopback name (the Vite
  servers' `appSandbox` plugin).
- `apps/demo/src/components/McpPanel.tsx` (monorepo root) — the demo's "bring your own MCP" panel,
  and its "Try the demo server" (adds `${location.origin}/mcp/demo`, protocol `auto`: the site's
  own MCP server, `apps/worker`) and "Try it with its skills" (the same, with `skills: true`).
- `agent-web-ui/src/html-preview.ts` — the sandboxed frame's security core as pure strings: `sandboxTokens`
  (never `allow-same-origin`), `sandboxedCsp` (no network source), `withCspFirst`,
  `buildSandboxedDocument` (the SHELL: the untrusted document is framed by a document of ours
  whose `frame-src 'none'` is the only thing that stops a frame navigating itself), `tokenizeHtml`.
  **Security boundary**: every guard has a `guard …` test in `tests/files.test.ts` AND in
  `e2e/files.spec.ts` (a real browser, hostile pages, a counted endpoint), and a change needs a
  mutation check. Never render a workspace file by `blob:` / `data:` URL or as markup.
  `agent-web-ui/src/file-kinds.ts` — `fileKindOf` (only the core's image types are pictures; SVG is source).
- MCP Apps (the `io.modelcontextprotocol/ui` extension) — `agent-web-ui/src/mcp-app.ts`: the frame's security
  core as pure code (no React, no DOM): `mcpAppCsp` (the app's policy from its resource's declared
  origins ONLY, each re-checked with the core's `mcpAppOrigin`; frames / workers / `<base>` never
  granted; `'wasm-unsafe-eval'` always - WebAssembly compiles, a server cannot declare a keyword -
  and `'unsafe-eval'` never: the test app's `wasm` / `eval` / `new-function` / `string-timer`
  probes in both e2e modes), `buildMcpAppDocument` (the shell: the policy first, one inner `sandbox="allow-scripts"`
  frame with the same policy first in it, and `MCP_APP_RELAY` - by window, never the reserved
  `ui/notifications/sandbox-*`), `appLinkOf`, `appMessageTextOf`, and `McpAppBridge` (the
  extension's JSON-RPC: an allow-list of methods, parameters checked, `MCP_APP_MAX_IN_FLIGHT`,
  nothing but `ping` before `ui/initialize`, the tool's input / result once after `initialized`).
  `src/hooks/use-mcp-app-host.ts` (`useMcpAppHost`: reads an app through the connection, puts each
  tool call through `useAgent().approveAppToolCall` - the core's gate - and holds link / message
  requests until the user answers; a link is opened only in `answer`, on the click, `noopener`),
  `src/components/McpAppFrame.tsx` (chrome outside the frame, folded / inline / panel variants,
  the listener checks `event.source === iframe.contentWindow`), `AppRequestPrompt.tsx`. The state:
  `mcp.app` → `apps` → `message.apps`, the tool call tagged (`ToolCallView.app`, kept through
  `step.complete`); an app's consent request (`ApprovalView.app`) outlives `run.start` and
  `stopped`, and is NEVER mirrored onto a message; `useAgent` keeps its resolvers apart (a run
  ending does not answer them), and keeps an app's "Always allow" for the page's life
  (`appToolGrants`, a module-level set by default, handed to the core's `approveAppToolCall`:
  a rebuilt agent or a remounted chat keeps it; its keys are the core's `appGrantKey` - the
  server's connection (`McpAppTool.serverId`, which `useMcpAppHost` passes), the tool, the app -
  and a `'deny'` rule or Read-only is decided before it - `tests/app-grants.test.ts`). Consent for
  an app's call is the agent's mode as it is: Auto asks nothing (the owner's decision,
  2026-11-30). The request names the frame that asked (`AppToolCall.frame` →
  `ApprovalView.app.frame`): two frames of one app each have their own prompts. `<AgentChat mcpApps appPanel …>`, `<AgentComposer draft>` (an
  accepted app message, never sent). The MCP hooks take `apps: true` and return `apps`
  (`mcpAppsRouter`, `./mcp` entry). **Security boundary**: every guard has a `guard …` test in
  `tests/apps.test.ts` AND in `e2e/apps.spec.ts` (the demo, a real MCP server with the test
  server's hostile "travel" app, counted endpoints for a declared and an undeclared origin), and a
  change needs a mutation check. Never add `allow-same-origin`, an `allow` attribute, or a method
  to the allow-list without its consent and a test.
- MCP Apps, what an app may ask for besides a tool call (each off by default; `<AgentChat
appFullscreen appDownloads appSampling>`, `useMcpAppHost({ downloads, sampling, sample })`,
  `<McpAppFrame allowFullscreen>`): the bridge offers `ui/download-file` / `sampling/createMessage`
  only with a handler (`MCP_APP_OPTIONAL_REQUESTS`; `hostCapabilities` says only what is on, never
  `sampling.tools`), and `ui/request-display-mode` grants `fullscreen` only to an app that declared
  it (`appDisplayModeAllowed`), right after the user acted in its frame (`appGestureOf`: the
  frame's element focused + `navigator.userActivation`); no `pip`. An app's prompts are drawn
  WHERE THE APP IS: inline in the transcript; in the panel / sheet / full screen in that chrome
  (`<McpAppFrame renderPrompts>`: `.awr-frame__prompts`, a flex item above the well - never over
  the frame, never inside it; `host.pendingFor(app)` / `isApprovalOfApp`), left out of the
  transcript by `<AgentChat>` (`awayApps`; `onDisplayChange` tells it of full screen), the focus
  moved to their REGION (never a button, and only from the app or from nowhere - never from the
  message box), the "waiting for you" badge a button to them (or to this app's card, `data-app`).
  Every "yes" to an app is an `ArmedButton` (`src/components/ArmedButton.tsx` over the pure
  `agent-web-ui/src/prompt-arming.ts`: 500 ms shown, uncovered and still before a press counts, disarmed by a
  move, a press from before the arming / a key repeat never counts) - in the transcript and the
  chrome alike; the agent's own cards keep plain buttons. With `renderPrompts` a full-screen
  app stays full screen while it waits; without it (a host's own frame) it goes back inline, as
  before. Guards (box apart, pointer the host's, not twice, stays full screen, the arming, the
  frame match): `tests/apps.test.ts`, `tests/app-prompts.test.ts` and `e2e/apps.spec.ts` /
  `e2e/demo-server-app.spec.ts`; a change to any of them needs a mutation check (each test must
  fail with its guard taken out).
  The inline height (`appHeightCap`, `mcp-app.ts`): the app's whole wish up to three heights of the
  chat body (rounded down to 100 px, at least `APP_MAX_HEIGHT` 800, at most 6000), told as
  `containerDimensions.maxHeight` when it grows - while a frame is shown its cap never shrinks
  (`nextAppHeightCap`: a keyboard or a rotation never gives a drawn app a scroller of its own);
  over it, the app scrolls inside and the chrome
  says so (`appTaller`, Open in panel, Full screen when allowed and declared). The chat's height
  is the smaller of the transcript's box and the window (no ratchet in an unsized chat); size
  reports are applied once per animation frame; an inline app's head is sticky (`overflow: clip`
  on the frame) so the host's label stays in view. The transcript is the one scroller:
  `e2e/apps.spec.ts` ("one scroller on a phone": a touch drag over the frame moves the chat, the
  app's document does not scroll - the test app's Grow / Measure). Headless Chromium is not iOS:
  check scroll chaining over a frame on a real iPhone (WebKit) before relying on it there. Full screen is CSS on the same element (`awr-frame--fullscreen`,
  fixed over `.awr-chat` or the viewport; the iframe is never re-parented - that would reload it),
  a holder keeps its place, focus guards, Esc (only while it is the topmost dialog layer), Exit. Downloads: `appDownloadOf` (one file),
  `appFileNameOf`, `appDownloadRefusal` (programs, scripts, HTML / SVG / XML by name and type),
  `resolveAppDownload` (a link read through `connection.readResource`, its type judged again),
  `saveAppFile` (octet-stream blob, `<a download>` on the click). Sampling: the core's
  `Agent.sampleForApp` through `useAgent().sampleForApp`; the prompt, and "Always for this app"
  (until a reload), are `useMcpAppHost`'s; `appSamplingErrorOf` maps the core's codes; the
  reducer adds a `usage` of phase `'app'` to `totalUsage` only. Per server: `useMcpServers`
  `add({ apps })` (remembered; `servers[i].apps`), and the router refuses a server whose apps are
  off. Tests: `tests/apps-features.test.ts` (every guard) and `e2e/demo-server-app.spec.ts` /
  `e2e/apps.spec.ts`. Labels `appFullscreen*`, `appDownload*`, `appSampling*`.
- MCP Apps on an origin of their own (opt-in: `appSandbox` / `useMcpAppHost({ sandbox })`, the
  specification's sandbox proxy) - three files, two sides:
  - `agent-web-ui/src/mcp-app-policy.ts` - shared, pure, NO imports (a Worker bundles it): `mcpAppPolicy` (the
    app's CSP - `mcpAppCsp` is built on it, so the page's frame and the sandbox page cannot
    differ), the policy as a PATH segment (`mcpAppPolicyToken` / `mcpAppPolicyOfToken`: canonical,
    strict), the sandbox message names, and `mcpAppPolicyOrigin` - a COPY of the core's
    `mcpAppOrigin` (`tests/apps-sandbox.test.ts` holds them to the same lines and answers).
  - `agent-web-ui/src/mcp-app-sandbox.ts` - the **`./mcp-app-sandbox` entry**, for a SERVER (here
    `src/mcp-app-sandbox.ts` re-exports it, name by name, and imports nothing else): the page
    (`mcpAppSandboxPage`, `MCP_APP_SANDBOX_SCRIPT`: binds to the first ancestor on an allowed host
    that sends `sandbox-resource-ready`, once; writes the app into an `allow-scripts
    allow-same-origin` frame; relays to exact origins; ignores `sandbox` / `csp` / `permissions`),
    its headers (the app's policy + `frame-ancestors`), `parseMcpAppSandboxHosts` (exact origins,
    one-label `*` patterns), `mcpAppSandboxResponse` (Request → Response; 400 / 404 / 405 / 503).
    No React, no core, no import but the policy module - `tests/entries.test.ts` checks the entry
    and its chunks. `apps/app-sandbox` deploys it; the demo's Vite servers mount it.
  - `agent-web-ui/src/mcp-app.ts` (page side): `mcpAppSandboxTarget` (the URL: another origin than the page's,
    `https` or loopback `http`, `{server}` only in the host name and only a DNS label),
    `mcpAppSandboxProxyUrl`, `buildMcpAppSandboxShell` (ours, the page's origin, NO script,
    `frame-src` = the proxy's exact URL - the only thing that stops the app, same-origin with its
    proxy, navigating it to an undeclared origin), `McpAppSandboxLink` (source AND origin, posts to
    the sandbox origin only, one handshake; a second = the app reloaded its frame → stopped).
    The frame's colour scheme (`McpAppColorScheme`, `mcpAppColorScheme`: `light` / `dark` only,
    `mcp-app-policy.ts`): the theme the app is told when its frame is drawn, kept for the frame's
    life (a theme change goes as `host-context-changed`, never a new document - that reloads the
    app, and in the sandbox a second handshake stops it). EVERY layer of ours declares it, since a
    browser paints an opaque canvas behind a document whose scheme differs from its frame
    element's (a dark app with a transparent body was drawn on white on iOS): the element
    (`data-color-scheme`; `styles.css`: light on `#fff`, dark on `var(--awr-bg)`), both shells
    (meta, `:root`, their frame), the sandbox page (`?scheme=` on the proxy frame's `src` ONLY -
    `frame-src` stays the path; `mcpAppSandboxResponse` reads it, `mcpAppSandboxPage(hosts,
    scheme)` declares it on the page and its app frame). Never `light dark` + media queries
    inside the frames (WebKit is the browser that matters and is not testable here). Tests:
    `tests/apps.test.ts` / `tests/apps-sandbox.test.ts` (`colour scheme …`, `guard shell scheme`,
    `guard server scheme`), `e2e/apps.spec.ts` (`colour scheme (…)`: the demo, dark),
    `e2e/app-scheme.spec.ts` (both host themes on a test-only page, `fixtures/scheme-page.ts`,
    with the sandbox page served by `page-server.ts`'s `sandbox: true`), `apps/app/e2e/mcp-apps.spec.ts`;
    colours read off screenshots (`e2e/png.ts`), the test server's `appTools.look`.
    `McpAppFrame` falls back to the opaque frame on a refused URL or a silent page (`timeoutMs`;
    1 s after the shell loaded), remembers a silent origin for the page's life, says which mode in
    its badge (`appSandboxed` / `appSandboxedOrigin`, `data-sandbox`). Labels `appSandbox*`.
  - Tests: `tests/apps-sandbox.test.ts` (every guard, the proxy's script under stand-in windows,
    the server) and `e2e/apps-sandbox.spec.ts` (the demo's sandbox page on the other loopback name;
    the hostile app's probes through its sandbox page, navigating and reloading it, forged
    messages, `frame-ancestors`, the fallback). `e2e/apps-shared.ts` is what both app specs share.
    Security boundary: each guard a test and a mutation check.
- `agent-web-ui/src/follow-scroll.ts` + `src/hooks/use-follow-scroll.ts` — the transcript's scroll position
  while an answer arrives (`<AgentChat>`'s body): at the end it stays at the end, set in a layout
  effect and from a ResizeObserver on the body's parts (before paint - an effect after paint
  draws one frame at the old position), never animated; a move up by the person, however small,
  stops it (`followsAfterScroll` / `followsAfterResize`, pure: a move that comes with a change of
  size is the layout's, unless the transcript only grew). A part's own resize (the ResizeObserver,
  no render) is followed only while a run is under way (`live`): with none, a part that grows by
  itself - an app's frame being clicked in, an activity opened - unfolds where it is (followed, it
  moved away from the click: `e2e/apps.spec.ts` / `demo-server-app.spec.ts` missed their clicks).
  The exception is a conversation READ BACK (`opened`: `AgentChat` counts a first message that is
  another one with no run under way - a saved chat, a replayed session; never a new chat's first
  turn): its parts come in after the first drawing with no run (a picture read from the workspace,
  file chips), and are followed until the person touches the transcript (a press, the wheel, a key,
  the focus into it or into a frame - `focusin`, the window's `blur`, a scrolling key on the page) or
  10 s pass - without it the
  chat opened at its end and was left above it (`apps/app/e2e/restore.spec.ts`, pictures made late
  on purpose; mutation-checked). While it settles no move up is taken for the person's - not in
  `followsAfterResize`, not in a scroll event (which puts the view back to the end): a part laid out
  shorter for a moment between two frames (a chip gone, its picture not decoded yet, the layout
  read meanwhile) holds the position to the shorter transcript, and once it grew back that looked
  like a move up - the chat was left above its end for good (the same spec, deterministically).
  What they read is then kept in place
  by an anchor of the hook's own (the browser's scroll anchoring is turned off on the element:
  Safari has none, and one keeper behaves the same everywhere): several marks - the smallest elements
  at the top of the view - and the first still drawn is kept in place
  (one mark only was lost when the end of a run's activity at the top edge folded away, and the
  answer below it jumped). `.awr-chat__header` / `.awr-chat__footer` are `flex: none`: as shrinkable flex items
  they lost height with every line the transcript grew; `.awr-chat__body` is
  `overscroll-behavior: contain` (a fling at its end is not handed to the page). `tests/follow-scroll.test.ts`; the frames
  are pinned by `e2e/scroll.spec.ts` (the demo on a phone screen: every frame at the end, header and
  composer still, a reader left in place, an activity opened at the end unfolding under the click) and `apps/app/e2e/jitter.spec.ts` (a paced stream on phone
  screens).
- `src/components/ImageViewer.tsx` — pictures open IN THE PAGE: `ImageThumb` (a button; every
  picture of `MessageList` / `Media` / `StepList` and the preview of `FilesPanel` - never a link with `target="_blank"`, never
  `window.open`: in an installed PWA that leaves the app, and a `data:` URL as a page is refused
  by some browsers), `ImageViewer` (the modal dialog, portalled into `.awr-chat` / `.awr-theme`
  for the tokens: focus trap and return, Esc / backdrop / close, previous / next over the
  pictures of the same `.awr-msg` - collected from the DOM at the click, no registry -, zoom,
  Download as `<a download>`), `ImageViewerProvider` (`imageViewer={false}` = the old link;
  `renderImageViewer`). A picture is only ever an `<img>`. Labels `image*`.
  `e2e/viewer.spec.ts` (the demo) and `apps/app/e2e/viewer.spec.ts` (under the app's CSP).
- `agent-web-ui/src/util.ts` — tiny shared helpers (`errMessage`).
  Also `followOtherTabs` (coalesced change notices from other tabs). Several tabs: `useAgent`'s
  `send` / `stop` are LOCAL, `sendRemote` / `stopRemote` reach a run in another tab (`remote`,
  `sessionBusy` in the state). A `sendRemote` text waits in `queued` (`sentTo: 'another-tab'`,
  `queuedForOtherTab`; actions `remote-send` / `remote-answer`) for as long as that tab takes to
  answer - the core's `send` has no timeout, because a frozen tab takes the message when it wakes;
  that run's relayed `message.queued` replaces the entry by TEXT (`sentEntryOf`: the oldest waiting,
  or the relay's clipped copy), and `undelivered` / Send now come only from a refusal or that run's
  end - never both owners (`tests/tabs.test.ts`, the frozen tab in `e2e/tabs.spec.ts` through CDP's
  `Page.setWebLifecycleState`). `ChatHistoryStore.putMerged` + `mergeChatRecord` / `saveChat` merge
  two tabs' saves by message identity in one transaction, this tab's new messages placed by when
  their turn began (`ChatMessage.startedAt`, stamped by the reducer from `run.start`'s `at`): a tab
  frozen between the core's `track.end` and its save, saving after the other tab saved the next
  turn, keeps its turn before that one (a stored message without a time is never passed; only
  inserts). A relayed turn is never saved from the following tab and never instantiates an MCP
  app; a turn of the tab's own is saved even when a followed run's end reached it before its save
  (`ownUnsaved`, in `useChatHistory`'s save), and a re-read (another tab's save notice, the stale
  read at a followed run's end) never replaces such a turn: it is saved (merged) first (`reread`).
  The hook's reads and saves go one at a time (`serially`) and look at the view when their turn
  comes; none saves a whole turn while its run goes on - until this window's answer is in
  (`answeredHere`: saved then, not at the run's end, which may be far off behind the memory and a
  compaction) - or while a loaded record has not rendered yet (`loadingRef`: what shows until then
  is what it replaces). `tests/chat-history.test.ts` places
  each window frame by frame - the hook rendered under `tests/helpers/render-hook.ts` (React's own
  `scheduler/unstable_mock` in `require.cache`: `commit()` stops before the effects, `flush()` runs
  them; no DOM, no new dependency - import it FIRST), the other tab's notice on mocked
  `setTimeout`, a store that counts and can hold a read. `tests/tabs.test.ts`, `e2e/tabs.spec.ts`,
  `e2e/session-lock.spec.ts`; the late save of a frozen tab in `apps/app/e2e/tabs.spec.ts` (both
  orders it may wake in: its save first, or what the other tab posted first).
- `agent-web-ui/src/styles.css` — optional theme (light + dark).
- `src/index.ts` — public surface (+ curated re-exports from the core).
- `tests/files.test.ts` — files of a turn: the reducer, the chips, and every guard of the sandboxed
  frame as a string check.
- An MCP server's skill about to enter the agent's context (the core's `tool.approval-requested`
  with `skill`): `ApprovalView.skill` (`SkillConsentView`; its `body` - the server's text - is
  dropped by the reducer once the request is decided or the run stops, so a saved chat never holds
  it), its own card in `ToolApprovalPrompt` (`SkillConsentCard`: lead, description, size, a
  collapsed `<details>` preview in a `<pre>` - text nodes only - Allow once / Always for this
  server / Deny; `showSkillPreview`, also on `<AgentChat>`; a generated skill's one-line notice,
  `skill.dynamic` -> `skillConsentDynamic`, and `skill.noFileListing` ->
  `skillConsentNoFileListing`), labels `skillConsent*`, and the MCP hooks'
  `skills: true | { consent, dynamic }` (`mcpSkillsSettingOf`, `./mcp`: `dynamic` kept only when
  `true`, a non-boolean is off). Tests: `tests/skills.test.ts` (reducer, card markup, the
  setting), `tests/mcp.test.ts` (the setting reaches the core) and the `MCP skills` block of
  `e2e/mcp.spec.ts` (the demo, the test server's skills: nothing reaches the model before Allow,
  nothing after Deny, no sideways scroll at 390; a generated skill - remembered with
  `skills: { dynamic: true }` - shows the notice, the copy's files, and nothing before Allow).
- `tests/state.test.ts`, `tests/chat.test.ts` — `node --test` over the reducer,
  composer helpers, labels and the history store (imports from `dist`). `tests/elicitation.test.ts`:
  the queue, the form helpers against the core's validator, the prompt as markup, and the queue as
  the core's `onElicitation` over real sockets (both revisions; off = no capability).
- `tests/pipeline-state.test.ts` (the pipeline reducer against event sequences recorded from the
  core's own runner with a scripted `runNode`: linear, fan-in, a capped loop, a failed node, an
  abort), `tests/pipeline.test.ts` (editing helpers, the code generator, labels, the components
  rendered to markup), `tests/canvas.test.ts` (the canvas maths and its markup).
- `e2e/` — Playwright over the built demo. `mcp.spec.ts`: MCP (several servers, the OAuth
  redirect round-trip, IndexedDB reuse, CORS — `servers.ts` starts a real MCP server + authorization
  server on loopback). `elicitation.spec.ts`: a server's questions in the demo's chat against
  `@dudko.dev/test-servers` (its `elicit_*` tools, both protocol revisions): accept / decline /
  cancel reach the server, validation blocks Submit, a link opens only on the click, an expired
  question (the page clock) is reported as answered automatically, typed values are nowhere after
  Submit. `demo-server.spec.ts`: "Try the demo server" - the site's own MCP server on the demo's
  origin (`vite preview` mounts the Worker's handler, `apps/demo/vite.config.ts`): it connects on
  2026-07-28, a plain tool's structured result reaches the model, `plan_trip`'s form is filled in
  and the answer is in the retried call and in the server's result, `open_docs`'s link is declined.
  `demo-server-app.spec.ts`: the same server's MCP App (`trip_board`'s board, `apps/worker`) in the
  demo - the model is never offered its two app-only tools, the board renders and grows, its
  read-only app tool runs without a prompt, its `book_trip` waits for consent (Deny sends nothing,
  Allow once sends one call), its link and message prompts, the phone sheet without sideways scroll.
  `demo-server-skills.spec.ts`: the same server's two skills (the MCP Skills extension) - "Try it
  with its skills" adds it with `skills: true`, the planner's catalog names `demo/trip-planning`
  and `demo/dice-games` with their origin, the planner's pick reaches the executor under the
  third-party preamble, `read_skill_file` reads `references/checklist.md` from the server and the
  skill's tool is called (only the picked skill's files are read); "Try the demo server" lists none.
  `agent.spec.ts`, `steering.spec.ts`, `learning.spec.ts`: the agent end to end
  (a run, typing to it while it works, the notebook and the fetched pages) against a scripted Gemini
  endpoint (`gemini.ts`, routed by the stage markers; it can script tool calls and the notebook's
  `save_skill`). `apps.spec.ts`: MCP Apps - the app in the demo's MCP tab, its consent prompts
  (tool call, link, message), the clamped height, the panel / sheet, and what a hostile app tries
  (the page, storage, an undeclared origin, navigation, the top window) against
  `@dudko.dev/test-servers` (`appTools`). `files.spec.ts`: files written in a turn - the chips in the demo, and the sandboxed HTML frame against hostile pages on a test-only page with scripts on (`fixtures/files-page.ts`). `helpers.spec.ts`: helpers the model starts (`spawn_subagent`) - the tree, Stop on a
  slow helper, a helper's consent prompt; a helper's calls are told from the run's by what they
  were given (a helper knows its task, never the user's goal). `defaults.spec.ts`: the demo's
  defaults (every capability on; the ones that need a key say which) and the settings migration
  of a returning visitor. `media.spec.ts` and `decision.spec.ts`: the media tools and the
  decision model, on by default with a Google key - `gemini.ts` also answers the speech / image
  models (a small WAV, a small PNG, a quota refusal, a request that gets no answer), the
  transcription model (`/interactions`) and the Decisions API (`/decisions`; unscripted, it is
  unsure, so the scripted replanner or route decides). A spec that needs a capability OFF
  switches it off in the panel: the demo's defaults are all on. `steps.spec.ts`: a step's row at
  390 / 320 px - its counter ("1/2") one line beside a long description that wraps (`flex: none`,
  `nowrap`; Safari broke it at the slash), and a tool call's row (name, input, cost) wraps its cost
  to the next line instead of taking the transcript sideways (`.awr-tool__row` `flex-wrap`, the input
  `flex: 1 1 0`; it overflowed a 320 px side panel). The pipeline editor's browser tests live with
  its page, Pipeline Studio (`apps/studio/e2e/editor.spec.ts`: mouse, keyboard, a real run against
  a scripted endpoint, a reload, a phone - touch pan and pinch through CDP): a change to the editor
  runs them through `pnpm affected` (`studio` depends on this package).
  `overlay.spec.ts`: a side panel on a phone (chats, files) closes on a tap on the shaded chat beside
  it (`.awr-chat__scrim`), on Esc and on its × (the wide case - no shade, Esc leaves the panels - is
  in `apps/app/e2e/overlay.spec.ts`: the demo's chat column is narrow even on a wide screen); its
  head on a phone (320 / 390): "New chat" and the × 44 px targets nothing covers
  (`elementFromPoint`), the × in the head row and the only one, rows and their × a gap apart, the
  head still while 60 chats scroll and over what a host adds under the list (a block in an
  `.awr-chat__slot` - whose own `.awr-panel__head` is NOT made a header bar), a row the focus moves
  to clear of the head, the 60th opens, the focus into the panel (named) with the chat `inert`
  and back to the opener; Files: 30 files and a long text's preview - half the panel, not as tall
  as its text and not squeezed -, the head still; a wide chat (880 px, the demo's one column) has
  no ×, nor 1280. The narrow panels (`styles.css`, `.awr-chat--narrow > .awr-chat__sidebar` /
  `.awr-chat__files`): `min(88%, 360px)`, a flex column that scrolls by itself
  (`overscroll-behavior: contain`, `scroll-padding-top` for the sticky head); the panel's wrapper
  (`.awr-history` / `.awr-filespanel` anywhere in the aside, never inside `.awr-chat__slot`)
  `display: contents` so its `.awr-panel__head` is `position: sticky` over the WHOLE panel (a
  header bar: 56 px+, on `--awr-bg`, a bottom line, the title at the chat's size, 44 px controls)
  and its items `flex-shrink: 0` (the file preview, a scroller, was squeezed by the rows); rows
  and their × 44 px, 8 px apart. The rules are scoped with `:where(...)` to the panel's own
  wrapper. `slots.sidebar` is drawn inside `.awr-chat__slot` (`display: contents` everywhere: its
  layout as before). The × is `AgentChat`'s `PanelClose`, handed to the panel as `headerEnd`
  (`ChatHistoryList` / `FilesPanel` props); it counts itself while drawn (`onDrawn`), and only a
  host's own `components.HistoryList` / `FilesPanel` that does not draw it gets a corner ×
  (`.awr-chat__closeside--corner`) - no `:has()`. `.awr-chat:not(.awr-chat--narrow)
  .awr-chat__closeside` hides it on a wide chat (`.awr-iconbtn`, later in the sheet, showed it).
  An open overlay (a layout effect): reads the focus, sets `inert` on `.awr-chat__main`, focuses
  the aside (`tabIndex={-1}`, `aria-label` L.history / L.files); on close removes `inert` and
  focuses the OPENER - the header button it was opened with (`openerRef`: Safari does not focus a
  clicked button), else what had the focus only if it is a button - never a text field (iOS would
  raise the keyboard). Not while an MCP App is full screen (`fullApps`, a dialog layer over
  everything, inside `.awr-chat__main` when inline): an overlay under it (a wide chat with a panel
  open turned narrow) takes neither the focus nor `inert` until the app is back -
  `demo-server-app.spec.ts` ("a side panel under a full-screen app").
  `enterprise.spec.ts` is the one spec that does NOT use the demo: enterprise-managed MCP
  authorization (ID-JAG) has no screen there and the hooks take no `authProvider`, so it drives the
  core on a test-only page (`fixtures/enterprise-page.ts`, bundled with esbuild and served on
  loopback by `page-server.ts` while the test runs - never built into the demo or the site) against
  `@dudko.dev/test-servers`. Keep test pages there; do not add hidden routes to the demo.
- `apps/demo/` (monorepo root) — the Vite + React demo (aliases the library to this package's `dist`).
  One page, served at `/demo/`. The pipeline editor's page is Pipeline Studio (`apps/studio`, at
  `/studio/`; the old `/pipeline/` redirects there).

## Commands

```bash
pnpm nx typecheck @dudko.dev/agent-web-react     # tsc --noEmit (nx builds the core first)
pnpm nx format:check @dudko.dev/agent-web-react  # prettier
pnpm nx build @dudko.dev/agent-web-react         # tsup → dist (ESM + CJS + d.ts) + styles.css, pipeline.css from the ui package (nx builds it first)
pnpm nx test @dudko.dev/agent-web-react          # node --test tests/*.test.ts (nx builds first)
pnpm nx test:e2e @dudko.dev/agent-web-react      # playwright over the built demo (browser flows)

# demo
pnpm nx build @dudko.dev/agent-web-react && pnpm --filter demo dev   # local dev
pnpm nx run-many -t typecheck build -p demo
```

CI (the root `.github/workflows/ci.yml`) runs the checks (typecheck → format:check → build →
test) on Node 22 / 24 / 26 and four browser jobs side by side: "Browser (demo)" (this package's
Playwright over the built demo), "Browser (element)" (`<dd-agent-chat>`, which bundles this
package's chat: `packages/agent-web-element`), "Browser (app)" and "Browser (app under the site's
headers)". A change to a component can change the element too - its tests import this package's
`e2e/gemini.ts`, so keep that helper's exports.
Release (`release.yml`) publishes to npm via Trusted Publishing after CI passes on `main`; the
site and the demo are deployed by Cloudflare. Keep all green before pushing.

## Conventions

- Prettier: no semicolons, single quotes, trailing commas, width 100.
- Intra-package imports use `.js` specifiers (tsup/esbuild resolve them to
  `.ts`/`.tsx`), matching the core package.
- The **demo** uses extensionless imports (Vite) and consumes the built
  library from `../dist` via a Vite alias + a tsconfig `paths` mapping — so
  build the library before building the demo.
- Keep the event→UI logic in the reducer, not the components. New event fields
  from the core map to new `AgentUiState` fields + a reducer case + a test.
- Every user-visible string goes through `labels` (add it to `AgentLabels` and
  `defaultLabels`); every new part of a component gets a `show*` prop or a
  render prop / slot — hosts must be able to hide, relabel or replace it.
- The pipeline editor follows the same rules with its own names: strings through `PipelineLabels`
  (`src/pipeline/labels.tsx`), docs in `docs/pipeline.md` (a page of the site: it is in
  `apps/site/scripts/sync-docs.mjs` and the sidebar), event → state logic in `pipelineStateReducer`.
  The core's pipeline API is imported statically from `@dudko.dev/agent-web`, as `use-agent` imports
  `createAgent` - it is in the core's main entry and has no optional peer behind it.
- Docs live next to the code (the README goes to npm; `docs/*.md` are published on the site, not in the npm package): a new prop, hook field, exported type or label goes in the README
  (hook table / components table) and `docs/chat.md`. `tests/chat.test.ts` fails when a label key is not
  listed in `docs/chat.md`'s label reference.
- Don't import model providers, `ai`, or `zod` at runtime here — the core owns
  them. Type-only imports from `@dudko.dev/agent-web` are fine.
