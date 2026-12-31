# CLAUDE.md

> `packages/agent-flutter` — the Flutter package `dudko_agent_flutter` (on the Dart core
> `dudko_agent`, `packages/agent-dart`). The root `CLAUDE.md` has the workspace rules; this file is
> about this package only. Not an npm package: no `package.json`, nothing in `release-plan.mjs`;
> on pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
> `dudko_agent_flutter-v<version>` tag (`packages/agent-dart/PUBLISHING.md`). `pubspec.yaml` asks for
> the hosted `dudko_agent`; `pubspec_overrides.yaml` (never published) points it at `../agent-dart`
> here. `.pubignore` decides what ships: a new top-level directory is listed there unless users need it.

## The rule

A 1:1 port of `@dudko.dev/agent-web-ui` (the reducer, the controllers, the labels, the presets, the
Markdown tree) and of `@dudko.dev/agent-web-react`'s chat (the widgets): the same names, the same
semantics, the same state. The state is the web UI's `AgentUiState` AS JSON (`lib/src/state/`:
maps and lists, an absent key is not a null one - `json.dart`), so it is comparable with the web
UI's field by field; `types.dart` gives widgets typed views over it. A change to the web UI's
reducer or remote controller that this package has ported is made here too, in the same pull
request - the client traces (`test/traces_test.dart`) fail otherwise. A difference that cannot be
avoided goes in the README.

## Layout

- `lib/src/state/` — `reducer.dart` (`agentStateReducer`, its actions, `subagentTree`, the
  selectors), `json.dart` (the JSON helpers: `undef`, `spread`, `jsStringify`, `jsonDiff`),
  `questions.dart` (`withoutOwnWords`), `types.dart` (typed views), `pipeline_state.dart` (the
  port of the web UI's `pipelineStateReducer` and graph version diff: a graph's run in `graph`).
- `lib/src/controller/` — `controller.dart` (`AgentController`, `AgentSnapshot`, answers),
  `remote_controller.dart` (agent-protocol: sessions, messages, answers, stop, SSE with
  `Last-Event-ID`, the restore hold, steering, questions, the protocol version), `sse.dart`,
  `local_controller.dart` (the Dart core; with `backgroundRuns` one lane - view, queues, run -
  per chat that answers, over one agent), `hidden_chats.dart` (`ChatActivity`, and the feed that
  tells the saver about the chats not shown: at once for a turn or a run's end, else at most every
  so often), `queues.dart` (consent + question queues),
  `thinking.dart` (a port of agent-web-ui's `thinking.ts`: the levels a chat offers, `'auto'` =
  nothing sent, `'off'` = `'none'`; `AgentController` keeps the state for both controllers -
  `setThinking`, `setThinkingLevels`, the snapshot's `thinking` / `thinkingLevels`; the local one
  passes it as `RunOptions.thinking`, the remote one as the message's `thinking`. A change to that
  TypeScript file or to the controllers' use of it is made here too: `test/thinking_test.dart`,
  the controllers' tests).
- `lib/src/vault/` — `vault.dart` (`SecretVault`, `ProviderCredentialStore`), `vault_io.dart`
  (flutter_secure_storage), `vault_web.dart` (WebCrypto + IndexedDB), picked by a conditional
  export (`vault_platform.dart`).
- `lib/src/mcp/enterprise_key*.dart` — the ID-JAG client signing key (`openMcpEnterpriseKey`,
  `McpEnterpriseKey`, an `EnterpriseAssertionSigner`): `enterprise_key_web.dart` a non-extractable
  WebCrypto ECDSA P-256 key in IndexedDB, `enterprise_key_io.dart` the private JWK in the vault, read
  per signature and never kept; picked by `enterprise_key_platform.dart`. A security boundary:
  `test/enterprise_key_test.dart`, `test/web/enterprise_key_web_test.dart` (Chrome), each guard
  mutation-checked (extractable, the JWK stored beside the key, kept in memory, `d` in the public
  JWK).
- `lib/src/l10n/` — `labels.dart` (`AgentLabels`, `AgentLabelsScope`, `agentLabelLocaleOf`),
  `plural.dart` (the 33 languages' integer plural rules), `catalogs/*.g.dart` (GENERATED).
- `lib/src/theme/` — `theme.dart` (`AgentChatTheme`: the token cascade, CSS colour / shadow / font
  parsing, `readableFill`), `tokens.g.dart` (GENERATED).
- `lib/src/markdown/parse.dart` — the Markdown parser (a port of agent-web-ui's `./markdown`).
- `lib/src/widgets/` — `icons.dart` (the web's icons), `agent_chat.dart` (`AgentChat`, `ChatHistoryList`), `messages.dart`,
  `steps.dart`, `prompts.dart` (approval, mode switch, question), `composer.dart`, `parts.dart`
  (usage, context meter, plan, status, `ChatCard`, `ChatButton`), `subagents.dart`
  (`SubagentTree`, `SubagentRow`, the composer's `AgentsChip`), `graph.dart` (the graph of agents:
  `GraphSheet` - the web sheet's panel, summary and timeline -, `GraphVisitsPanel`,
  `GraphVisitRows`, `showGraphSheet`), `graph_canvas.dart` (`GraphCanvas`: the web canvas drawn by
  one CustomPainter - grid, cards with the stylesheet's box (`graphCardLayout`), ports, routed edges
  and arrowheads, pills, tones, ghosts - pan / pinch / wheel, fit on open, a Semantics button per
  node; `graphScene` is the editor's `canvasNodes` / `canvasEdges` + the canvas's routing),
  `svg_path.dart` (the web's inline icons drawn from their SVG path data), `markdown_view.dart`,
  `media.dart` (`GeneratedMedia`, `AudioTranscript`: what a tool made, `test/media_test.dart`),
  `device_models.dart` (`DeviceModels` and its parts, host-driven - no engine; its consent and
  delete guards in `test/device_models_test.dart`, mutation-checked), `format.dart`, `follow_scroll.dart` (`FollowScrollController`: the React package's `useFollowScroll`
  and agent-web-ui's `follow-scroll.ts` - the transcript's position corrected during layout, never
  `jumpTo` per piece; a change to either TypeScript file is made here too: `test/follow_scroll_test.dart`,
  frames by `test/follow_scroll_render_test.dart` with `FOLLOW_SCROLL_RENDERS_DIR`).
- `lib/src/canvas/` — `geometry.dart`, `labels.dart`: agent-web-ui's `src/canvas/` ported file for
  file, the same function names; `lib/src/pipeline/` — `edit.dart` (`autoLayout` only),
  `graph_layout.dart` (`graphSheetLayout`). Pure Dart. A change to those TypeScript files is made
  here too: `tool/gen_canvas_fixtures.mjs` writes `test/generated/canvas_cases.json` (each function
  run by the TypeScript on fixed and seeded random inputs) and `graph_owner_run.json` (an
  Orchestrator run folded by the web reducer), and `test/canvas_geometry_test.dart` runs the port on
  the same inputs and runs the generator's `--check` - stale fixtures or a differing answer are red.
  JavaScript's half-up `Math.round`, stable sort and number printing are written out
  (`jsRound`, `jsNumber`). Every condition of the port is mutation-checked against these cases.
- `tool/gen_ui_data.mjs` — writes the GENERATED files from agent-web-ui's `dist` (the catalogs,
  the tokens and presets, the plural samples, the Markdown cases of `tool/markdown_corpus.json`);
  `--check` fails when they are stale (`test/labels_test.dart` runs it). Never edit a `.g.dart`.
- `lib/src/composer/` — `composer_logic.dart` (agent-web-ui's `composer.ts`: commands, Enter while
  the agent works or starts, attachments and their bounds, `withAttachments`, the long-text rule,
  the menus' keys), `model_search.dart` (the app's `models/model-search.ts`: the picker's rows,
  pins, recents), `image_resize.dart` (`image-resize.ts`: `imageSizeOf`, the downscaled size, the
  downscale on `dart:ui` + `package:image`'s JPEG), `pick_files.dart` (the platform's picker),
  `drop_paste.dart` (files dropped - `desktop_drop` - and pasted - `pasteboard` -, read for the
  composer's `addFiles`; `paste_platform.dart`: the page's `paste` event on the web).
  Pure but the last three. `tool/gen_composer_fixtures.mjs` writes `test/generated/composer_cases.json`
  from the TypeScript, `test/composer_logic_test.dart` runs the port on it and the generator's
  `--check`; every condition is mutation-checked against those cases. A change to those
  TypeScript files is made here too. Widgets: `widgets/composer.dart` (`AgentComposer`,
  `agentCommands`, `composerMessage`), `widgets/model_menu.dart` (the model chip / menu / picker,
  the thinking chip; `thinkingChipOf` makes it from the controller for `AgentChat.showThinking` -
  off by default, a host's `thinking` chip wins, `/think` only with a chip); `test/composer_test.dart` (what a person does, 320 / 390 px, the guidelines); `test/drop_paste_test.dart` (drops through `desktop_drop`'s channel, pastes, refusals,
  `dropAndPaste: false`).
- `lib/src/files/` — `html_preview.dart` (agent-web-ui's `html-preview.ts`: the sandboxed frame's
  security core - the policy, the tokens, the policy first, the shell; `buildSandboxedHostPage`, a
  device WebView's page around the same shell, under `sandboxedHostPolicy` = the frame's policy word
  for word: its `srcdoc` frames inherit it, so a stricter one changes what the document may do -
  it once stopped every script `htmlScripts` allowed), `named_files.dart` (`named-files.ts` +
  `file-kinds.ts`), `sandboxed_surface*.dart` (an `<iframe>` on the web, a WebView on Android / iOS /
  macOS, a window of its own on Linux / Windows - `preview_window.dart`, pure Dart over the MCP
  Apps' `McpAppNativeWindow` seam: the device page as one `data:` address, opened on a press, the
  source beside the button; `test/preview_window_test.dart`, a `guard:` test per guard). `tool/gen_files_fixtures.mjs` writes
  `test/generated/files_cases.json`, `test/files_logic_test.dart` runs the port on it, the
  generator's `--check`, and a test for each guard (mutation-checked). Widgets: `widgets/files.dart`
  (`WorkspaceFiles`, `FilesPanel`, `FileChips`, `NamedFileChips`, `FilePreview`, `SourceView`,
  `SandboxedFrame`), `widgets/image_viewer.dart` (`ImageViewer`, `showImageViewer`;
  `test/viewer_test.dart` with the context meter and the saved chats' list);
  `composer/save_attachments.dart`; `PortVfsStore` (and the deprecated `SembastVfsStore`) in `store/`.
  `test/files_test.dart` (the chat with a workspace, a fake surface, 320 / 390 px).
- `lib/src/sync/` — the platforms of the core's session lock, relay and notices: `sync.dart`
  (`openSyncScope`), `sync_platform.dart` (conditional export), `sync_web.dart` (Web Locks +
  `BroadcastChannel`), `sync_io.dart` (Android / iOS: `singleInstanceSyncTab`; desktop:
  `file_sync.dart` - an OS file lock per session with an in-process table, since fcntl locks
  belong to the process, and a mailbox directory as the relay, its reasons in its header). The
  stores and `ProviderCredentialStore` take `sync:` and post notices. Tests:
  `test/file_sync_test.dart` (two real processes through `test/helpers/lock_holder.dart`, a
  SIGKILL), `test/web/sync_web_test.dart` (Chrome).
- `lib/src/store/chat_binding.dart` — `ChatBinding`, `isChatId`, `ChatChangeCause`: a port of
  agent-web-ui's `chat-binding.ts` (`AgentChat`'s `chatId` / `onChatChange`); a change to one is
  made in the other. `test/chat_binding_test.dart`.
- `lib/src/mcp/` — `mcp_servers.dart` (`McpServers`: the person's MCP servers, their secrets in the
  vault bound to the address, the OAuth round trip through `flutter_web_auth_2`, a rule per tool,
  `applyTo`), `elicitation_form.dart` (a port of agent-web-ui's `elicitation.ts`: the queue, the
  form's fields / draft / answer, the link). Widgets: `widgets/mcp.dart` (`ElicitationPrompt`,
  `McpServersPanel`, `McpServerForm`). MCP Apps: `mcp_app.dart` (PURE Dart, a port of
  agent-web-ui's `mcp-app.ts` / `mcp-app-policy.ts` / `prompt-arming.ts`: the policy and its token,
  the sandbox target, the shell, `McpAppSandboxLink`, `McpAppBridge`, links, messages, downloads,
  display modes, `PromptArming`, a WHATWG-href subset that is stricter than a browser, never looser),
  `mcp_app_host.dart` (`McpAppHost`, a port of the React package's `useMcpAppHost`),
  `mcp_app_surface*.dart` (the drawing surface: a WebView page with the shell and a relay on
  Android / iOS / macOS, an `<iframe>` on the web, a window of its own on Linux / Windows -
  `mcp_app_window.dart`, pure Dart over a `McpAppNativeWindow` seam, `desktop_webview_window`
  behind it in `mcp_app_surface_io.dart`; `test/mcp_app_window_test.dart`, its start script and
  relay run in Node); widgets
  `widgets/mcp_app.dart` (`McpAppFrame`, `AppRequestPrompt`, `ArmedButton`). A change to those
  TypeScript files is made here too: `tool/gen_mcp_app_fixtures.mjs` writes
  `test/generated/mcp_app_cases.json` (each function and scripted bridge / link / arming
  conversations run by the TypeScript) and `test/mcp_app_test.dart` runs the port on them and the
  generator's `--check`; `test/mcp_app_frame_test.dart` drives the frame over a fake surface. Tests: `test/mcp_servers_test.dart` (against the real test
  servers, through the Dart core's `test/helpers/mcp_servers.ts`), `test/mcp_widgets_test.dart`.
- `lib/src/store/` — `chat_store.dart` (sembast: `ChatStore`, `SembastContextStore`,
- `lib/src/local_model/local_model.dart` — `LocalModelController` (the React package's
  `useLocalModel`: any on-device runtime as a `LocalModelEngine`, loaded on request, its progress,
  one model in memory) and `createOnDeviceEngine` (the engine of the Dart core's
  `OnDeviceRuntime`); `ModelLoadBar` is in `widgets/parts.dart`. `lib/src/voice/` — dictation:
  `speech_types.dart` (`SpeechRecognizerLike`, the ui package's seam), `recognizer.dart`
  (`SpeechToTextController` = `useSpeechToText`, `micProblemText`), `browser_recognizer*.dart`
  (the Web Speech API on the web by a conditional import, `dart:js_interop` only; null elsewhere),
  `record.dart` (a port of agent-web-ui's `voice/record.ts`: `AudioCaptureLike` - the host's
  microphone, a SEAM -, `startRecording`, `audioTypeOf`, `AudioRecorderController` =
  `useAudioRecorder`) and `createRecordingRecognizer` in `recognizer.dart` (`recognizer.ts`'s);
  the composer's voice-message button and recording bar (`ComposerVoiceMessageOptions`,
  `AgentChat.voiceMessage`); tests `test/record_test.dart`. Read
  aloud: `speak.dart` (a port of agent-web-ui's `voice/speak.ts`: `speakableText`,
  `splitForSpeech`, `languageOfText`, `voiceFor`, `createDeviceSpeaker` over a
  `DeviceSpeechEngine`, `createAudioSpeaker` over a `SynthesizeSpeech` + `SpeechAudioPlayer`; a
  change to that TypeScript file is made here too), `browser_speaker*.dart` (`speechSynthesis` on
  the web by a conditional import; null elsewhere), `read_aloud.dart` (`ReadAloudController` =
  `useReadAloud`); the Listen buttons (`ReadAloudControl`, `AgentChat.readAloud`) in
  `widgets/messages.dart`. Tests: `test/read_aloud_test.dart` (the TS cases, fake engine and player).
  `session/` (an entry of its own, `lib/voice_session.dart`: the chat imports none of it) - the
  hands-free conversation, agent-web-ui's `./voice-session` ported file for file: `session.dart`
  (`VoiceSession`, a `ValueListenable`), `transport.dart` (the seam), `endpointer.dart`,
  `sentences.dart`, `approvals.dart` (which spoken "yes" counts), `gemini_live_transport.dart` with
  `_connection`, `_reader`, `_audio` (the microphone and loudspeaker, a SEAM) and `_socket*`
  (`dart:io` / the page's WebSocket). A change to those TypeScript files is made here too:
  `tool/gen_voice_fixtures.mjs` writes `test/generated/voice_cases.json` (the pure functions) and
  `voice_traces.json` (whole sessions, driven by seeded random steps through the TypeScript and
  its tests' own server, sound and clock), and `test/voice_fixtures_test.dart` runs the port on both
  and the generator's `--check`. After a change of the logic run it with more traces and another
  seed too (edit the numbers, do not commit them). `tests/voice-{session,endpointer,sentences,
  approvals,gemini-live}.test.ts` are ported case by case (`test/voice_*_test.dart`). Different on
  purpose: enums where the web has strings, `wordsOf` writes the Greek final sigma as the other
  one, the Unicode normalization is `unorm_dart`'s. NOT ported: the browser's sound of
  `gemini-live-audio.ts` and the browser's detector of `detector.ts` (its worklet).
  The conversation that drives a chat, ported file for file too: `chat.dart` (`VoiceChat`:
  `createVoiceChat`), `addressed.dart` (was it said to the assistant), `chat_words.dart` (the
  defaults, `describeVoiceCall`), `phrases.dart` (stop, options, yes: which phrase was said),
  `words_catalog.dart` (`locales/voice/build.ts`; of the web's 33 catalogs only `en.ts` is here,
  without the token budget of the tasks, which the port has not), `opening.dart` (the guard of the
  first sound; `VoiceLead` is for the host's player), `autopilot.dart` (`voiceAutopilotStep`),
  `choose.dart`,
  `level.dart`, `detector.dart` (`EnergyVad`; `EnergyVoiceDetector` cuts a host's PCM into frames),
  and its BACKGROUND TASKS: `tasks.dart` (the board, the dispatcher's tools, the news),
  `own_words.dart` (which of the person's words a task gets), `addresses.dart`, `task_talk.dart`,
  `task_words.dart`, `reply_question.dart`, and `ChatTaskHost` (`controller.dart`,
  `local_controller.dart`). The pure parts are held to the TypeScript by
  `tool/gen_voice_task_fixtures.mjs` (`test/voice_task_fixtures_test.dart`; `VOICE_UI_DIR` names
  another agent-web-ui), and the phrases, `describeVoiceCall`, `opening.dart` and the words of
  fourteen real catalogs by `tool/gen_voice_words_fixtures.mjs` (`test/voice_words_fixtures_test.dart`).
  Different on purpose: what is cut in a description has no blank left before the comma; there is no `Intl.Segmenter`, so a script written
  without spaces is taken character by character (a part is matched with a neighbour), and left out
  of the fixtures; the option is `tasks: null`, not `false`; `beforeTask` is a host's consent. Its
  tests are ported case by case: `voice_chat_tasks`, `voice_tasks_words`, `voice_own_words`,
  `voice_addresses`, `controller_tasks` (`test/helpers/voice_tasks.dart`),
  `chained_transport.dart`, `speech_queue.dart` (a new player for each sentence: the app's player
  is gone once stopped), and in the controllers `askAboutWrites`, `record`, `showSpoken`, `decide` (the core's
  `Agent.decide` on the device, null on a server). Their
  TypeScript tests are ported case by case: `voice_speech_queue`, `voice_chained`,
  `voice_autopilot` (with the detector and `voiceWays`), `voice_chat`, `voice_chat_live`, `voice_addressed`,
  `controller_voice`, `controller_voice_lanes` (`test/*_test.dart`; `test/helpers/voice_chat.dart` is a real core with a
  scripted model, `voice_sound.dart` the microphone and loudspeaker). No counterpart here: a run of
  another tab, a core with no mode per run, one token budget for all tasks with its question (the
  Dart core's board cannot begin it anew), the tasks' tokens in the chat's total. A follow-up of a run that asked about its writes asks
  too, shown or not (the web's shown one only while a view still holds the chat). Not tried with a real
  microphone, on a device or against Google's servers.
  The conversation's SCREEN is an entry of its own too (`lib/voice_screen.dart`, `voice/screen/`):
  agent-web-react's `src/voice/*` ported, its container queries read as widths and heights in `em`
  (`emOf`) in `screen.dart` / `bar.dart` / `dialog.dart`. `controller.dart` is `use-voice-chat.tsx`
  (what stands where, the focus, the indicator over what covers the header), `options.dart` the
  public options, `header.dart`, `approval.dart`, `orb.dart` (drawn, no assets) and `parts.dart` the
  pieces. The way in is the composer's (`AgentChatVoiceEntry` in the parts, `composer.dart`): in
  Send's place while the box is empty, and "/voice" (`SlashCommand.opensView`: run inside the
  Enter, also while the agent works). Guards, `test/voice_button_test.dart`: a press begun before
  the button took Stop's or Send's place, or within 700 ms of it (the press's start and its end),
  starts nothing, and so after a conversation; key repeats are swallowed; the composer keeps its
  state (a GlobalKey) where a host's `composerBuilder` moves it; the dialog's buttons that start, the card's
  Allow, Retry and the overheard Send are `SettledPress` (`widgets/settled_press.dart`: no press for
  its first 700 ms; saying no never waits). NOT ported: the web's `'toolbar'` place and the
  narrow-bar squeeze; a focus kept on the button when it turns into Send. The chat knows only the slot, `widgets/voice_slot.dart` (`AgentChatVoice`, its parts, and
  `AgentChatVoiceCover`: a side panel lies over the chat), and gives way with
  `widgets/giving_column.dart`. A change to the web's screen is made here too. Different on
  purpose: in a wide chat whose side panels leave the column thin (less the header's margin: 300 px
  for the button, 500 px and more with the text's size for the indicator) the header's part has a
  row of its own - the web's header squeezes by CSS, this one cannot; a failure in a narrow bar has its buttons under the words; a failure put away stays away
  whatever it says next, until a start; the indicator over a sheet or a page is an entry of the root
  overlay. NOT ported: the list of background tasks. Tests: `test/voice_screen_test.dart` (what a tap
  does, the guards), `test/voice_screen_fit_test.dart` (every state at every size, text at twice the
  size, right to left, 33 languages), over `test/helpers/voice_rig.dart`.
  The composer's microphone button (`showMic`, `ComposerSpeechOptions`) is in
  `widgets/composer.dart`. NO engine is a dependency of this package - no native LLM runtime, no
  speech plugin, no permission: an engine is the host's (the Flutter app's `lib/engines/`). Tests:
  `test/local_model_test.dart`, `test/voice_test.dart` (a scripted engine and recognizer),
  `test/web/browser_recognizer_web_test.dart` (Chrome, a stand-in constructor).
- `lib/src/page_context/` — the page context (agent-web-ui's `page-context.ts` ported: the
  collectors, `isSecretField`, `isEditableElement`, `addressWithoutQuery`, `capPageContext`, the
  same keys): `page_context.dart` (pure: `PageContextOptions`, `PageContextCollector` over a
  `PageContextPlatform`), `frame_context.dart` (pure: the iframe protocol, `FramePageContextReceiver`),
  `page_env*.dart` (conditional export: the page on the web - focus / selection outside Flutter's
  view, the parent window's messages; the device's size / colours / time elsewhere). Both
  controllers hold a collector (`pageContextOptions`); the composer's chip is
  `widgets/page_context_chip.dart`. A change to that TypeScript file is made here too:
  `test/page_context_test.dart` (its cases ported), `test/page_context_widgets_test.dart`,
  `test/web/page_context_web_test.dart` (Chrome).
- `lib/src/widgets/notebook.dart` — `LearnedSkills` (the notebook) and `MemoryCard` (a fact with
  Undo, drawn through `AgentChat.toolCardBuilder`); `lessonsOf` (local controller) is the notebook
  as the state keeps it. Tests: `test/notebook_test.dart` (widgets), `test/notebook_device_test.dart`
  (the store and the controller over the core - no widget binding: it answers HTTP with 400).
- `lib/src/store/` — the device's storage. **On the storage ports** (`package:dudko_agent_store/ports.dart`
  ONLY - pure Dart, so the web build compiles; this package depends on `dudko_agent_store` and NEVER
  on a backend or on `sqlite3` - `dudko_agent_store_sqlite` is a DEV dependency for the tests; the
  APP adds the backend it wants and hands the `StorageBackend` in, and sets
  `hooks: user_defines: sqlite3:` in its own pubspec; `store_boundaries_test.dart` holds it):
  `chat_history.dart` (`ChatRecord`, `chatTitle`, `newChatId`, and `ChatHistory`, the interface
  `AgentChat.history` takes), `chat_saver.dart` (`ChatSaver`, a port of agent-web-ui's `chat-saver.ts`: the ONLY writer of
  chats, `AgentChat` its caller - a change to one is made in the other. One chat's writes go to a
  history one at a time (`_Line`; behind the one under way only the latest waits, and a retry decides
  what to send when its turn comes), and everything held, deleted or under way is kept per history.
  A write is waited for `_wait` (4 s), then told and held and the line goes on; a late landing is
  taken back if its chat was deleted, and followed by the latest again if it is over a newer one.
  What orders the writes of a chat is dropped once nothing of it is under way (`_idle`); the
  messages of a deleted one are held weakly (`Expando`). The merge base per chat is
  the history's own. What failed to save lives as long as the saver, never longer: the app may wipe
  its storage once the chat widget is gone. `drafts` is off in `AgentChat`, which saves after each
  model call and message only; not exported. `test/chat_saver_test.dart`, each guard
  mutation-checked. It also follows the chats that answer while another is shown
  (`HiddenChatFollower`, `AgentController.followHiddenChats`), so it stays their only writer:
  `test/background_runs_test.dart`, `test/chat_lanes_widget_test.dart`,
  `test/composer_drafts_test.dart`), `port_chat_store.dart` (`PortChatStore`: a chat is saved with
  `messages.saveChat` and the base of its last read or save: the header's `changeSeq`, never a
  clock; saves of a chat queue one after another; a listing is headers only (`ChatRecord.loaded`);
  a `merged` answer is what another window saved too), `port_stores.dart` (`PortContextStore` →
  `session`, `PortSkillStore` → `lessons`, `PortRunStore` → `runs`, `PortVfsStore` → `files` +
  `blobs`; a `VfsHeaderStore`: a listing reads no content), `port_util.dart`. Tests: `store_ports_test.dart` and `chat_ports_test.dart`, over the
  REAL SQLite backend (`test/helpers/sqlite_backend.dart`: the sync store behind a
  `StorageBackend`, with a clock the test sets; `flutter test` runs on the library `sqlite3`
  downloads - no `hooks:` here), `store_keys_test.dart` (every store against
  `fixtures/legacy/ids.json`). **Deprecated, removed three releases
  after the one that deprecates them, with sembast:** `chat_store.dart` (`ChatStore`,
  `SembastContextStore`, `SembastSkillStore`, `SembastRunStore`, `SembastVfsStore`; they work as
  they did - `store_test.dart`, `chat_binding_test.dart` - and `openAgentDatabase` stays until
  they go), `database_io.dart` / `database_web.dart`. Their uses in this package, the app and the
  tests that keep them covered carry `ignore_for_file: deprecated_member_use`.
- `lib/migration.dart` + `lib/src/store/migration/` — the one-time move of a device's sembast
  database to the ports (pure Dart: no Flutter, no SQLite; entry `package:dudko_agent_flutter/migration.dart`):
  `engine.dart` (`migrateFromSembast`, `MigrationOptions` incl. `storeNames`, the check, the guard
  that stops a run another one finished), `state.dart` (`isMigrationComplete`,
  `markMigrationComplete`, `migrationStatus`, `resetMigration`; the `@complete` marker with the old database's
  fingerprint and file stat; each store's snapshot and meta in the `kv` namespace
  `sembast~migration`), `fingerprint.dart` (a store's `count:hash` of what the old database holds,
  `storeNames` rules), `targets.dart` (list a port's rows, remove one - only a row the migration wrote),
  `handlers.dart` (one `Handler` per old store: where it goes, what is carried), `item.dart` (`Item`
  = a record's `Part`s: digest / apply / read back / the `Target` row it is; `carryNamespace`
  `sembast.<store>`, hashed over UTF-8), `message_ids.dart` (the contract's message-id rules for an
  old chat), `canonical.dart` (sembast values to plain JSON, SHA-256 sums that do not depend on
  order), `lock.dart` (`MigrationLock`: an in-isolate queue + `lock_io.dart`'s owner file
  `<db>.migrate.owner` for isolates of one process + the OS lock `<db>.migrate.lock` for other
  processes; in a browser `lock_web.dart`, a Web Lock named `dudko-agent:migrate:<name>`, which
  throws `UnsupportedError` without Web Locks - never a move without a lock), `legacy_open.dart`
  (`openLegacyDatabase`, `legacyExists`: sembast `readOnly` on a PRIVATE factory, never sembast's
  shared instance of the path; `openLegacyDatabaseForWriting`, the old database as the data of a
  launch whose move did not finish; `deleteLegacyDatabase`, for "Delete everything"; in a browser
  `legacy_idb_web.dart`, below), `report.dart`.
  **The web's old database** (`legacy_idb_web.dart`, read its header): sembast_web opens at IndexedDB
  version 2 and does not handle `versionchange`, so an old tab never lets go and keeps writing; the
  move opens the database through a factory of its own that asks for version 3, a request the
  browser holds until every old connection is closed and that sembast_web cannot open afterwards
  (`VersionError`) - the barrier that detaches the previous release's tabs. The connection refuses
  every read-write transaction (sembast's `readOnly` mode writes through on the web), closes on
  `versionchange`, and an absent database is never made (sembast's own existence check makes one).
  **`start_move.dart` (`startMove`) is the only way to open the old database for a move, a launch or
  a look** (`migrationStatus` on the web goes through it): the Web Lock, then `legacyExists` under
  it, then the fenced open. Never a look or an open before the lock (another window bumps the version
  under the one that moves), never a look outside it (what was seen before the wait is not what is
  there after). `sembastDatabaseExists` answers "no" only for a database shown to hold nothing and
  throws for anything it cannot read as sembast's: "no" is a fresh install, and a database that may
  hold the person's work must not be taken for absent.
  The writable open (`openFenced(writable: true)`) has the same fence and none of the other two: it
  is the data of its launch, so it neither refuses a write nor gives way to a delete (a delete waits
  for it: `deleteFenced` throws a `TimeoutException` after `blockedFor`, and the request stays in the
  browser's queue).
  `test/web/migration_web_test.dart` (`flutter test --platform chrome`) and
  `tool/web_migration_tabs.mjs` (`flutter:test-tabs`: real tabs through Playwright) hold all of it;
  every guard there has a mutation check. The web has no file to stat: `legacyStat` is null and the
  old database is compared by what it holds.
  **The hard rule (README): the app never writes the new stores before `@complete`, and never writes
  sembast after it.** Until `@complete` the migration removes a row only when IT wrote it (the
  snapshot in `kv` `sembast~migration`, kept for EVERY row the records make, in two slots
  so that a run that dies writing it leaves the last whole one) for a record the old store lost;
  never a row it did not write: the app's, an unknown one - those are told
  (`RowCount.others`, a note), never removed (`migration_rows_test.dart`). **One old database
  only:** everything is kept under one name (`migrationName`, `sembast`) and there is no option to
  pass another - a second would write same-id rows over the first's with no note, and a snapshot
  naming a row never written could remove it later; it would need conflict handling on same-id rows
  (`migration_rows_test.dart` "there is one old database" fails if a `source` comes back).
  `resetMigration` (before `@complete` only, a `StateError` after) forgets the names, places and
  fingerprints and removes what the snapshots name - a wrong `storeNames` undone; it is cut short
  safely (the place is invalidated before the rows go). `importState` is global (not per owner) -
  one migration, one owner. After `@complete` nothing is moved, a changed old file
  is only reported; the store names are pinned with the first call (another mapping before `@complete`
  is an `ArgumentError`; after it the names of a call are not looked at), and the file's size and
  time kept in `@complete` are those taken BEFORE the file was read (`statAtOpen`): a file that
  changed meanwhile, or a database not opened by `openLegacyDatabase`, is compared by content.
  Rules, each with a test that fails without it: the old database is only read (never opened for
  writing, never compacted, never the app's instance; `migration_untouched_test.dart`,
  `migration_open_test.dart`); ids go through `keyOf` (`migration_keys_test.dart`: every key of
  `fixtures/legacy/ids.json` in every keyed store); the place is saved only after what it covers is
  written (`migration_resume_test.dart`: a crash at EVERY backend call, before and after it, ends
  where an undisturbed run does AND with `rewritten == 0` - the repair pass must not hide a resume
  bug); a store is done only when it reads back equal, and its rows are counted apart; a store that
  is done is looked at again until `@complete` (`migration_recheck_test.dart`: lost/gained records
  in a done store, in the store being moved, sessions and runs, vectors; rows nobody wrote kept and
  told; a file changed after it was opened; the removal loop looks every few rows; a run
  another one finished stops; `@complete` then only reports `legacyChanged`; `markMigrationComplete`);
  nothing of the old store is dropped (`migration_stores_test.dart`, incl. `storeNames`); one
  migration at a time: callers of an isolate (a caller that gives up must not let the next in),
  isolates of a process (`Isolate.run`, an isolate killed holding it), processes (real `dart run`
  children, `test/support/migrate_child.dart` / `hold_lock.dart` / `try_lock.dart`, one killed
  holding the lock; `migration_lock_test.dart`, `migration_processes_test.dart`); memory does not
  grow with the number of records (`migration_large_test.dart`: children `make_large.dart` /
  `large_child.dart`, a ~50 MB database against one three times the records). A new old-store field
  or store goes in `handlers.dart` with a test in `migration_stores_test.dart` and a `Target` for
  every row it makes (else a row nothing stands behind is not told); never move a record by anything
  but its handler's `plan` (the check re-plans it). The app's switch to the ports (running the move
  before the app's first use of the new store) is not here.
- `test/` — `traces_test.dart` (agent-protocol's client traces, frame by frame),
  `reducer_traces_test.dart` (its reducer traces: the browser core's Orchestrator events folded
  here, the state compared at every checkpoint), `graph_test.dart` (the graph in the chat at 320 /
  390 px with the guidelines, the sheet, the visits, the agents chip's entry), `reference_test.dart`
  (the gateway scenarios through the remote controller against `reference/serve.ts`, which it
  starts), `local_controller_test.dart` (the Dart core against `helpers/scripted_model.dart`, a port
  of agent-protocol's scripted model), `vault_test.dart`, `web/vault_web_test.dart` (Chrome),
  `store_test.dart`, `reducer_test.dart`, `remote_controller_test.dart`, `labels_test.dart`,
  `theme_test.dart`, `markdown_test.dart` (the corpus against the TypeScript trees),
  `widgets_test.dart` (what a person sees and does; 320 px in every preset and scheme with the
  tap-target, label and contrast guidelines), `golden_test.dart` (Linux only, `goldens/`),
  `graph_golden_test.dart` (the graph sheet at 1280 / 390, light / dark, text in Roboto from the
  pinned SDK's cache - Linux only), `canvas_geometry_test.dart` (above);
  `helpers/matchers.dart` (agent-protocol's matchers), `helpers/fake_controller.dart`.

## Commands

```bash
pnpm nx run-many -t flutter:analyze flutter:format-check -p agent-flutter
pnpm nx run agent-flutter:flutter:test        # builds the reference backend's imports first
pnpm nx run agent-flutter:flutter:test-web    # Chrome (CHROME_EXECUTABLE)
pnpm nx run agent-flutter:flutter:conformance # the traces + the reference scenarios only
```

Without nx, in this folder: `flutter pub get`, `flutter analyze --fatal-infos`,
`dart format --output=none --set-exit-if-changed lib test`, `flutter test` (the reference-backend
test needs Node and the builds `flutter:test` runs first), `flutter test --platform chrome
test/web` (the web vault). Inside the monorepo `pubspec_overrides.yaml` resolves `dudko_agent`
from `../agent-dart`; the published package depends on the one on pub.dev. Releases to pub.dev:
`packages/agent-dart/PUBLISHING.md`. The README is a page of the site (`/docs/flutter/`, generated
by `apps/site/scripts/sync-docs.mjs`): nothing for maintainers in it - no build commands from the
monorepo, no release steps; they belong here. The site's rule for the Flutter APP
(`https://agent.dudko.dev/app-flutter/`): no docs page links it (`apps/site/tests/app-flutter.test.ts`
counts the links), so the README names its web address as text and links Google Play.

The targets are named `flutter:*` ON PURPOSE: the machines that run `pnpm check` have no Flutter.
CI runs them in `ci.yml`'s "Flutter" job (Flutter pinned there, `FLUTTER_VERSION`, from the SDK's
own archive), which also builds the Flutter app for the web and Linux; `flutter-platforms.yml` builds the Flutter
app for Android, iOS, macOS and Windows (a job per platform, the same pin - bump both; not a
required check) when this package, the Dart core or the Flutter app changes: a plugin added or bumped
here is proved to build on every platform there. Dart's formatter, page width 100; `flutter analyze --fatal-infos` clean.

## Conformance

- The traces are the web UI's snapshot after each frame; this controller must reach the same JSON
  (minus the event log, and minus `thinking` / `thinkingLevels`, which agent-protocol's `stateOf`
  leaves out of a trace: the test's `stateOf` drops the same two and checks that the snapshot has
  them). A trace whose scenario's first message carries a `thinking` is replayed with that level
  picked, and the POST is compared. Never edit a trace; when agent-protocol regenerates them (a known gap
  fixed upstream, a reducer change), this port follows main in the same pull request.
- The reference test plays `conformance/scenarios/*.json` through the controller; a step the
  runner does not know fails it - a new scenario step is added to the runner here.
- The reducer traces (`conformance/reducer-traces`) are the same rule for what a client of an
  agent ON THE DEVICE folds: never edit one; agent-protocol regenerates them
  (`traces:reducer`) when the browser core's events or the web reducer change.

## Widgets

- Every user-visible string through `AgentLabels`, a catalog key ALWAYS: a string the catalogs lack
  is added to agent-web-ui's (`more` in its `catalogs/en.ts` when the web does not read it), in
  all the languages, and generated here - never English in Dart (`test/labels_test.dart` fails on
  label text in `labels.dart`; `agentLabelAliases` only renames); every colour, radius and size from
  `AgentChatTheme`. Every part has a `show*` flag or a builder with the default as `fallback`.
- ONE TO ONE with the web chat (the owner's rule): the same layout, sizes, spacing, radii,
  colours, type, icons, chips, menus and states as the React package's components under
  agent-web-ui's `styles.css`. A widget is drawn to the CSS rule it ports (named in a comment:
  `.awr-toolbar__chip`), never with a Material control's defaults: the icons are the web's path
  data (`widgets/icons.dart`: `AwrIcons`, `AwrIcon`, `AwrSpinner`), the controls `parts.dart`'s
  (`ChatPressable`, `ChatButton`, `ChatIconButton`, `ToolbarChip`, `ChatMenuAnchor`, ...). A value
  that is a token comes from `AgentChatTheme`; a number that the stylesheet writes out (a 6 px
  gap, a 22 px badge) is written out here with the rule's name beside it.
- The README's picture (`docs/media/flutter-chat.png`, light and dark side by side, shown from
  raw.githubusercontent.com; `.pubignore` keeps `docs/` out of the archive) is drawn by
  `test/readme_picture_test.dart` (only with `README_PICTURES=<dir>`; Inter and DejaVu Sans Mono,
  the same conversation as the web pictures of `agent-web-element/e2e/readme-pictures.spec.ts`).
- Pictures decide, not opinion - `tool/parity/`: `gen_states.mjs` writes `states.json` (the
  states both sides draw), `web/` is a Vite page of the React chat on those states with
  `shots.mjs` (Playwright: 1280 / 390 / 320, light / dark, a preset; `PARITY_RECTS=<selector>`
  prints the boxes and fonts of the web's elements - measure before guessing),
  `test/parity/render_test.dart` draws the same states (only with `CHAT_PARITY_OUT=<dir>`; Inter
  and DejaVu Sans Mono loaded, as the web page loads them), `pairs.sh <dir>` puts each pair on one
  sheet (red frame the web, blue Flutter). The extra preset is `PARITY_PRESET` (the page) /
  `CHAT_PARITY_PRESET` (the test), `graphite` by default. After a change of the look: render both, read the
  sheets, fix, again. Neither the page nor the renders are part of `flutter:test`.
- The web's sizes for targets, by pointer (`ChatPointerScope`: coarse on Android / iOS,
  `AgentChat.coarsePointer`): icon buttons 30 / 38, chips 28 / 34, Send 32 / 38; 44 px
  (`minTarget`) for a narrow panel's controls and rows and a question's options. A tooltip on every
  icon button, `Semantics` for headings, toggles, expanded states; `widgets_test.dart` runs the
  label and contrast guidelines at 320 px in every preset and scheme and holds the controls to
  those sizes - a new part goes into that test's conversation. The tap-target guideline in the
  tests is `test/helpers/web_targets.dart`'s `webTapTargetGuideline` (the web's smallest control, 28 x 30; a
  line that unfolds and a row cut by its scroller are skipped) - never loosen it to pass a test.
- Material widgets come from `package:material_ui` (Flutter 3.50 deprecates
  `package:flutter/material.dart`).
- Goldens: `flutter test --update-goldens test/golden_test.dart test/graph_golden_test.dart` after a
  deliberate change of the look (Linux, the pinned Flutter).

## Security guards

The credential binding (`ProviderCredentialStore`: provider type, origin, https / loopback, the
unscoped store answering nothing, a ref two providers share, the record's shape), the web vault
(non-extractable key, ciphertext only, a fresh IV), the controller applying `scopedTo`,
`withoutOwnWords`, the remote controller (the protocol version, the cursor skip), and the Markdown
parser (links only http(s) / mailto never decoded, workspace paths decoded before the check, a
link's words hold no link, raw HTML as text), and MCP's (headers and tokens in the vault bound to
the server's address, https only for credentials, an enterprise provider only for its own address
and its token forgotten with the server, only the app's own redirect read back (scheme, host, port
and path; an https app link's exact host and path handed to the system sheet, an https callback
refused below iOS 17.4 / macOS 14.4 - `test/app_link_sign_in_test.dart`; below it a host may sign
in through the loopback listener in its own `McpSignInSheet`, closed after the one answer, a sheet
closed first ending the sign-in - `test/loopback_sign_in_test.dart`), secrets
deleted with the server, the host's rules over the servers'; the question card: the server's text
plain, the form checked before it is sent and sent once, an unsafe link never offered, a new
question from an empty form, the queue cancelled on a stop and on dispose; the skill consent card:
the server's text plain, its preview collapsed, Deny with the skill's reason, "Always for this
server" only where offered; MCP Apps: the policy from declared origins only, the policy token
canonical, the sandbox target on another origin (https, loopback http), the shell pinned to the
proxy's exact URL, the handshake by window AND origin and once, the bridge's allow-list, checks,
cap and order, nothing but `ping` before `ui/initialize`, links / messages / downloads checked,
a linked file read from the app's own server and judged again, full screen only declared and on a
press (a pointer down, or the WebView page's own `navigator.userActivation` sent by its relay
beside an app's message, never from its data), the WebView's channel read only with the relay's key
(`McpAppRelay`: every frame can write to that channel), every "yes" an `ArmedButton` (shown, uncovered and still 500 ms; a held key never counts),
an app's tool call through the agent's gate with its frame, one request per app at a time, no app
without an origin of its own; the desktop window: its address on `pageOrigin` only (https, loopback
http), the start script in the top frame at that exact address only and once per window, the
window's navigation to that address once and after it only the page's frames (`about:srcdoc`,
`about:blank`, the sandbox page's exact URL), the relay heard on its channel from `pageOrigin` only, posts never to `*`, the
page's policy, the window closed with the frame, a closed window stopping the app), the sandboxed frame's (never
`allow-same-origin` or a navigation / popup / form / modal / download token, the policy first and
with no network source, the shell's `frame-src 'none'`, the document escaped into its `srcdoc`, the
device page's own policy (the frame's, exactly; no code of its own), its navigation refused once loaded, JavaScript off without scripts, no
rendering where there is no web engine; its desktop window: the device page exactly, one `data:`
address under the cap, that address once and after it only `about:srcdoc` / `about:blank`, nothing
heard from or posted to the window, no start script, opened only on a press, closed with the frame,
a new page and the surface, one at a time, WebView2's data in a folder of its own), the named files' (only paths the listing has, decoded
before the rules, fences and code spans, the caps, the linear scan), and the notebook's
(never a lesson's instructions in the state, only the agent's own lessons, a stored record that is
not a skill skipped, a bad name never written, Undo once), the page context's (every collector off
and nothing read by default, a secret field's value never, a field never named by its value, an
address without its query, the caps, the focus and selection outside Flutter's view, the iframe's
messages only from the parent window and an exact allowed origin - `*` / `null` / a path refused at
once -, only flat values, requests never to `*`, "Don't share" for that message only -
`test/page_context_test.dart`, `test/page_context_widgets_test.dart`,
`test/web/page_context_web_test.dart`); a model on the device and dictation (nothing created or downloaded before `load()`, an
unsupported device never reaching the engine, a superseded load and `dispose` freeing the model;
no recognizer built and nothing asked before the microphone button is tapped, leaving the chat or
turning the button off aborting the recognizer; a recording's microphone let go on stop, cancel,
the limit, a failed start or stop and dispose, a cancel while the permission is asked keeping
nothing, an aborted dictation delivering nothing - `test/record_test.dart`, `test/local_model_test.dart`,
`test/voice_test.dart`, `test/web/browser_recognizer_web_test.dart`), the voice session (nothing
opened before `start()`, `microphone` true at every moment, no spoken "yes" but the owner's, begun
after the whole question and its echo, whole, in time and the last thing said; a question read
otherwise than written never heard; what the model does of an overheard "yes" refused; the
credential in no event, error or log - the `guard:` tests of `test/voice_approvals_test.dart`,
`test/voice_session_test.dart`, `test/voice_gemini_live_test.dart`,
`test/voice_live_socket_test.dart`), the voice conversation (nothing
held or opened before `start()`; what runs by itself, is announced (off by default) or is asked -
`voiceAutopilotStep`, a server agent's requests always asked, another chat's task too; a yes that is
no answer allowing nothing, never sent to the run, asked again once and never announced then; the
question heard back no reply; an option said with its accents, each of several clear; the first
2.5 s of the assistant's sound not spoken over; a held run asking to its end and in
its follow-up; no announced call after anybody spoke, may have spoken unheard, the card
answered, autopilot went off or the conversation is closing; autopilot switched on by the button
only; only the owner drives, stops or approves; the chain starting nothing without a clear "addressed"
in time, words acting in the order said, a "stop" or the end dropping what is judged, overheard words
sent once and by the person only, the name cleaned; a server's skill on the card only; the live model's
functions carry the person's words, never the model's, and say only what happened; a recording
never read with older sound, a clipped one never a yes; every end releasing the microphone, the
timers and the hold - the `guard:` tests of `test/voice_autopilot_test.dart`,
`test/voice_words_fixtures_test.dart`, `test/controller_voice_lanes_test.dart`,
`test/voice_chat_test.dart`, `test/voice_addressed_test.dart`,
`test/voice_chat_live_test.dart`, `test/voice_chained_test.dart`,
`test/voice_speech_queue_test.dart`, `test/controller_voice_test.dart`), the conversation's screen
(the indicator drawn at every moment the microphone is not off, over a panel, a sheet, a dialog, a
page and a chat out of sight; `onStart` inside a tap and never otherwise; autopilot only from Start
under its warning; `allow` only from Allow, none on an announced action, a tap begun on one request
never answering the next; a failure put away staying away; the state told and never the words; the
focus never into the message box by itself; nothing moving with reduced motion - the `guard:`
groups of `test/voice_screen_test.dart`), background tasks by voice
(an order only of the person's words, one part once; a change with an address they did not say
asked; a host told the person's own words only (`VoiceTaskRun.said`); nothing started by words for somebody else; "never mind" taking back the latest request only;
an option's words before the stop words, but a stop phrase only once: the next one in a row is no
option and stops everything, several tasks too, and without tasks only when it was begun after the
question was read out (`_goesOn`, `_insists`, `_Talk.read` / `began` in `chat.dart`); a turn that only started tasks told
by the app; no change announced while words are with a model; a task's requests answered by nothing but their own answer -
the `guard:` tests of `test/voice_chat_tasks_test.dart`, `test/voice_tasks_words_test.dart`,
`test/voice_own_words_test.dart`, `test/voice_addresses_test.dart`,
`test/controller_tasks_test.dart`) and the session lock's
platforms (two holders never at once - in one process and across processes -, a dead holder's
lock freed, a notice never the data, a window never hearing its own message - `test/file_sync_test.dart`,
`test/web/sync_web_test.dart`): each guard has a test, and a change to one needs a mutation check (break it, see
a test fail).
