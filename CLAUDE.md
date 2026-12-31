# agents — instructions for Claude

Monorepo (pnpm workspaces + Nx) of ten published npm packages, one private test package, the Dart
packages and the Rust crate, private apps and private examples (with their shared package):

- `packages/agent` — `@dudko.dev/agent`, the Node / server agent. Its `./store-sqlite` entry is
  the storage contract (below) on the built-in `node:sqlite` (Node ≥22.13; the main entry never
  loads it): the SAME database file as `agent-store-sqlite-dart`, so a schema step or a change of
  the blob layout is made in both.
- `packages/agent-web` — `@dudko.dev/agent-web`, the in-browser agent (the core of the next two).
- `packages/agent-web-ui` — `@dudko.dev/agent-web-ui`, the framework-free UI logic of the in-browser
  agent: the event → UI state reducer and its view types, the labels, the pure helpers of the
  composer and the transcript, voice, saved chats, the controller of an agent on a SERVER
  (`createRemoteAgentController`: the swarm's gateway, the same snapshot and methods), the
  security cores of the sandboxed frame and of
  MCP Apps, the MCP Apps sandbox page for a server (`./mcp-app-sandbox`), the pipeline editor's
  logic and the canvas's maths, the pipeline DEFINITION format (`./pipeline-format`: the versioned
  JSON an editor writes and an executor reads - types, a validator that refuses secret values,
  references by name, the JSON Schema, converters to and from the engine's definition; imports
  nothing), the answers' Markdown as a tree (`./markdown`: the parser the React
  package's `./markdown` renderer draws, and the app and the demo use), the chat's labels in 33
  languages (`./locales`, `./locales/<tag>`: the app's translations, a chunk per language), and
  `styles.css` / `pipeline.css`. No React, no UI framework: the
  base for the React package and for other front ends (a web component, Vue / Angular / Svelte).
- `packages/agent-web-angular` — `@dudko.dev/agent-web-angular`, Angular bindings: `injectAgent` -
  the ui package's controller with its snapshot as signals, disposed with the injector; headless,
  plain functions over `@angular/core` (no decorators, no ng-packagr), tested on Angular 20 and the
  newest. `agent-web-ui` a dependency, the core and `@angular/core` peers. Its `./pipeline` entry:
  `injectPipeline`, a pipeline run (the ui package's `createPipelineRunController`) as signals.
- `packages/agent-web-react` — `@dudko.dev/agent-web-react`, React bindings (on `agent-web-ui`); its
  `e2e/` drives the demo.
- `packages/agent-web-element` — `@dudko.dev/agent-web-element`, `<dd-agent-chat>`: the React
  package's chat as a standard web component for a page without React (Vue, Angular, Svelte,
  Solid, Astro, plain HTML). React, react-dom and the React package are bundled inside; the core is
  a peer, `agent-web-ui` a dependency; `backend` points it at an agent on a server (the swarm's
  gateway: no model or key in the page); a browser build (`dist/browser/agent-web-element.js`) for a
  `<script type="module">` with an import map. The chat in an open shadow root by default, the light
  DOM with scoped CSS on request (`light-dom`, `{ shadow: false }`; its `CLAUDE.md` says how); its
  `e2e/` serves test-only plain HTML pages of its own and runs every spec in both. Its `./pipeline`
  entry defines `<dd-pipeline-editor>`: the React package's pipeline editor in a shadow root - with
  its run bar (Run / Stop, Pause / Resume with a note, the status badge) and results when the page
  hands it a run controller (`controller`), a run's state drawn on the cards from `state`, `dd-pipeline-change` / `dd-pipeline-select` events, a browser build of
  its own (`dist/browser/pipeline-editor.js`).
- `packages/agent-web-vue` — `@dudko.dev/agent-web-vue`, Vue 3 bindings: `useAgent` (and
  `provideAgent` / `injectAgent`), headless and thin - `agent-web-ui`'s controller as a
  `shallowRef` and computed refs, created at mount (never on the server), disposed with the scope.
  Its `./pipeline` entry: `usePipeline` (and `providePipeline` / `injectPipeline`), a pipeline run
  as refs. No components (the whole chat for Vue is `<dd-agent-chat>`, the pipeline editor
  `<dd-pipeline-editor>`); `vue` and the core peers,
  `agent-web-ui` a dependency. Its `e2e/` serves a test-only Vue page of its own.
- `packages/agent-web-svelte` — `@dudko.dev/agent-web-svelte`, Svelte bindings (4 and 5): `createAgent`,
  the agent as a Svelte store (`$agent`) with the methods and derived stores - a thin, headless wrap
  of `agent-web-ui`'s controller (no logic of its own, no `.svelte` file, plain ESM). `agent-web-ui`
  a dependency, the core and `svelte` peers; its `e2e/` compiles a Svelte 5 and a Svelte 4
  component at test time. Its `./pipeline` entry: `createPipeline`, a pipeline run as a store.
  The three bindings' pipeline runs are the ui package's `createPipelineRunController` (React's
  `usePipeline` too), driven and shown by `<dd-pipeline-editor>` through its `controller` property
  (the editor's own run bar: no binding page draws run controls of its own).
- `packages/test-servers` — `@dudko.dev/test-servers` (private, never published): the test
  enterprise IdP, MCP authorization server and MCP server the packages' tests run against, as
  functions and as a CLI. TypeScript run directly by Node (type stripping), no build. Loopback
  only. Not in `.github/scripts/release-plan.mjs`'s list, and must stay out of it.
- `packages/agent-protocol` — `@dudko.dev/agent-protocol` (published; in
  `.github/scripts/release-plan.mjs`): the swarm gateway's HTTP + SSE API and the cores' behaviour
  as a language-neutral, versioned contract (protocol `1`) for the Go / Rust / Flutter work -
  `spec/openapi.yaml`, `spec/events.schema.json`, gateway conformance scenarios with a runner for
  ANY gateway, client traces (the web UI's state after each frame), reducer traces (a core's
  Orchestrator events and the web reducer's state after them), core conformance scenarios with
  a runner for any core's harness (harnesses for both cores), and a reference backend
  (swarm-shared's handler on an in-memory platform), and the STORAGE contract (`storage/`: one
  logical data model, the ports' operations, shared scenarios with a runner for any backend, the
  chat-merge rules with fixtures from the web app's own function, search fixtures (words, pieces,
  order of results) from the app's own `apps/app/src/knowledge`, the backup format - one ZIP for
  every app, a reader of the two old formats, export and import over the ports, archives that
  break each guard of the reader - and a reference implementation in memory; stage 0 of the new
  storage layer - no app or core uses it yet). The repository runs its TypeScript directly with
  Node; the published package is built with tsup, with the runners as the `agent-protocol` command,
  and nothing in it names a private package (`tests/packed.test.ts`). A new gateway route, error
  code or event is documented there in the same pull request. Its own `CLAUDE.md` has the rules.
- `packages/agent-dart` — `agent-dart` (the Dart package `dudko_agent`, pure Dart, no Flutter; no
  `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev through `publish-pub.yml`
  only, on a `dudko_agent-v<version>` tag - its `PUBLISHING.md`): the 1:1 port of the browser core `@dudko.dev/agent-web` to Dart - the same config
  fields, event names and shapes, prompts and decisions; providers over plain HTTP
  (OpenAI-compatible, Anthropic, Gemini), its own conformance harness for agent-protocol's core
  scenarios. A change to what the browser core does that the port has is made there too. Its nx
  targets are `dart:*` (never `test` / `format:check`: the machines that run `pnpm check` have no
  Dart); a model on the device is a SEAM there (`OnDeviceRuntime`), never an engine or a native
  dependency; CI runs them in `ci.yml`'s "Dart core" job. Its own `CLAUDE.md` has the rules.
- `packages/agent-rust` — `agent-rust` (the Rust crate `dudko-agent`, the library `dudko_agent`; no
  `package.json`, never on npm, not in `release-plan.mjs`; on crates.io through `publish-crate.yml`
  only, on a `dudko-agent-v<version>` tag - its `CLAUDE.md`, "Release"): the 1:1 port of the core to Rust, made from the Dart port - tokio, serde, no
  `unsafe`; the same config fields (snake_case in Rust, the same names on the wire), event names
  and shapes, prompts (`src/texts.rs` is GENERATED from the Dart port's strings; its `--check` is
  part of `rust:format-check`) and decisions; providers over plain HTTP (OpenAI-compatible,
  Anthropic, Gemini), its own conformance harness for agent-protocol's core scenarios. Stage 1 is
  the core loop, stage 2a the MCP client (`src/mcp/`: both protocol revisions, HTTP+SSE, OAuth,
  enterprise authorization, MCP skills - a security boundary, its guards in the crate's
  `CLAUDE.md`), stage 2b the pipeline engine and the Orchestrator mode, stage 3 MCP elicitation,
  run persistence (snapshots, resume) and `RunControl`, stage 4 the call journal of a resume and
  agent-protocol's HTTP + SSE gateway (the cargo feature `gateway`: turns that park and
  resume, static subagent children on their own streams, an orchestrated turn's graph and its visits as children, the page context, visitor auth, a file store a
  restart goes on from, and - the feature `gateway-postgres` - one Postgres several gateway processes share: a fenced lease per session, a write forwarded to its holder, a dead holder's sessions taken over once its lease runs out, tested against a real Postgres started from the machine's `postgresql`; held to the protocol's gateway scenarios by `rust:server-conformance`), and the cores' `run_js` behind the cargo feature `sandbox` (QuickJS through `rquickjs`, MIT: a fresh runtime on a thread of its own per call, the cores' limits - a security boundary, its guards in the crate's `CLAUDE.md`), the
  pipeline DOCUMENT format (the ui package's `pipeline-format`; its tests ask that TypeScript
  source - run by Node - the same questions, so a change there makes the Rust job red until the
  port follows) and pipelines' human steps (`settings.human`, the pipelines executor's, answered
  through the run's `PipelineControl`). Its README's "Not yet" has the rest. A change
  to what the cores do that the port has is made there too. Its nx targets are `rust:*` (never
  `test` / `format:check`: the machines that run `pnpm check` have no Rust); CI runs them in
  `ci.yml`'s "Rust core" job. Its own `CLAUDE.md` has the rules.
- `packages/agent-flutter` — `agent-flutter` (the Flutter package `dudko_agent_flutter`, on the Dart
  core; no `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev through
  `publish-pub.yml` only, on a `dudko_agent_flutter-v<version>` tag; it asks for the hosted
  `dudko_agent`, and `pubspec_overrides.yaml` - never published - resolves the local copy here): the chat for Flutter (mobile, desktop, web) - one controller for an agent ON THE
  DEVICE (`LocalAgentController`, the Dart core) and one ON A SERVER (`RemoteAgentController`,
  agent-protocol), the same snapshot as the ui package's controllers, folded by a pure Dart port of
  `agentStateReducer` (agent-protocol's client traces replayed frame by frame in its tests; its
  gateway scenarios played through the controller against the reference backend), keys at rest
  (the platform's secure storage; on the web the core's vault design - a non-extractable WebCrypto
  key in IndexedDB) bound to their provider and endpoint, saved chats and the core's memory on the
  device (sembast), the person's MCP servers (`McpServers`: headers and OAuth tokens in the vault
  bound to the server's address, the sign-in through the platform's browser - `flutter_web_auth_2`,
  `web/auth.html` on the web -, a rule per tool, a server's questions as a card), and the chat's
  widgets (`AgentChat` and its parts) with the ui package's labels
  in 33 languages, its tokens and seven presets and its Markdown cases GENERATED from the ui
  package's `dist` by `tool/gen_ui_data.mjs` (its `--check` is a test: a change to the ui package's
  locales, `styles.css` tokens, presets or Markdown parser makes the Flutter job red until the
  files are generated again); the graph sheet's canvas drawn as the web draws it, on the ui
  package's canvas maths (`./canvas`, `graphSheetLayout`) ported to Dart and held to the TypeScript
  by fixtures `tool/gen_canvas_fixtures.mjs` writes (its `--check` a test too). A change to the ui
  package's reducer, remote controller, Markdown parser or canvas maths it ports is made there too. Its nx targets are `flutter:*` (never `test` / `format:check`); CI runs them in `ci.yml`'s
  "Flutter" job. Its own `CLAUDE.md` has the rules.
- `packages/agent-flutter-tts` — `agent-flutter-tts` (the Flutter plugin `dudko_agent_flutter_tts`;
  no `package.json`; published to pub.dev by its own tag, it depends on nothing here): the app's text-to-speech with the
  device's own voices - Android (`TextToSpeech`), iOS and macOS (one Swift package,
  `AVSpeechSynthesizer`), Windows (WinRT). Only what the app uses. Its own `CLAUDE.md` has the
  rules. Every plugin of the app with iOS or macOS code has a `Package.swift`
  (`.github/scripts/swift-packages.mjs`, run by CI's "Flutter" job): a plugin without one is not
  added.
- `packages/agent-flutter-llamadart` — `agent-flutter-llamadart` (the Dart package
  `dudko_agent_flutter_llamadart`, pure Dart on the Dart core; no `package.json`, never on npm, not
  in `release-plan.mjs`; on pub.dev through `publish-pub.yml` only, on a
  `dudko_agent_flutter_llamadart-v<version>` tag, after the core - `agent-dart/PUBLISHING.md`): a model ON the device for
  Android, iOS, macOS, Linux and Windows - an `OnDeviceRuntime` over `llamadart` (llama.cpp, GGUF),
  with a guarded download of a model's address (https only, redirects judged, host allow-list, size
  cap, checksum: a security boundary). Its own package so that neither `agent-dart` nor
  `agent-flutter` ever depends on a native LLM runtime: llamadart's build hook downloads prebuilt
  native libraries at build time. Its nx targets are `dart:*`; ALL its checks, a real model on the
  runner's CPU included, run in `flutter-on-device.yml` (not required), none in `ci.yml`. Its own
  `CLAUDE.md` has the rules.
- `packages/agent-dart-quickjs` — `agent-dart-quickjs` (the Dart package `dudko_agent_quickjs`,
  pure Dart on the Dart core; no `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev
  through `publish-pub.yml` only, on a `dudko_agent_quickjs-v<version>` tag, after the core): the JavaScript engine of the Dart core's `run_js` on the
  VM - QuickJS (quickjs-ng, MIT, vendored as C sources in `third_party/quickjs-ng`, compiled by
  its build hook with `native_toolchain_c`; no prebuilt binary, nothing downloaded) by FFI,
  plugged into `sandboxIsolateWorker` (`quickJsSandboxWorker()`), the browser core's guest ported
  (its bootstrap copied character for character - a test compares it with `agent-web`'s
  `sandbox/engine.ts`). A security boundary: the time, memory and stack limits are the engine's
  own (QuickJS's interrupt handler, a counting allocator), no `std` / `os`, every host function in
  C (native code never calls into Dart, so the isolate can be killed at any moment) - a `guard:`
  test per guard, mutation-checked. Its own package so that `agent-dart` carries no native code.
  Its nx targets are `dart:*`; its checks run in `dart-quickjs.yml` (Linux, not required), none in
  `ci.yml`. Its own `CLAUDE.md` has the rules.
- `packages/agent-dart-sqlite` — `agent-dart-sqlite` (the Dart package `dudko_agent_sqlite`, pure
  Dart on the Dart core; no `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev
  through `publish-pub.yml` only, on a `dudko_agent_sqlite-v<version>` tag, after the core): the app's SQL tools (`run_sql`, `sql_tables`,
  `sql_load_file`, `apps/app/src/tools/sql` ported - descriptions and sentences word for word, a
  test compares them with the app's sources) over a worker seam (`SqlWorkerPort`). On the VM the
  engine is SQLite (the official amalgamation, public domain, vendored UNMODIFIED in
  `third_party/sqlite`, compiled by its build hook with `native_toolchain_c`; no prebuilt binary,
  nothing downloaded) by FFI, one in-memory database per run in an isolate
  (`sqliteIsolateWorker()`); on the web a host gives the app's own SQL Web Worker
  (`@sqlite.org/sqlite-wasm`). A security boundary: the authorizer, the limits and the deadline
  are C (native code never calls into Dart), extensions compiled out - a `guard:` test per guard,
  mutation-checked. Its nx targets are `dart:*`; its checks run in `dart-sqlite.yml` (Linux, not
  required), none in `ci.yml`. Its own `CLAUDE.md` has the rules.
- `packages/agent-store-sqlite-dart` — `agent-store-sqlite-dart` (the Dart package `dudko_agent_store_sqlite`; no
  `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev through `publish-pub.yml` only, on a
  `dudko_agent_store_sqlite-v<version>` tag - it depends on no other package here, so no core before it): the
  SQLite backend of the storage contract (`packages/agent-protocol/storage`) - the 68 ports over a
  WAL database (busy timeout, `BEGIN IMMEDIATE` for every write, so several processes share a file),
  schema v1 and its migrator (the version in the file header too: a newer store is refused before
  the file is opened, and every write re-checks it under its lock), chats by message
  (`messages.saveChat` merge ported), blobs as files beside the database with `blobs` / `blob_refs`
  rows and the 24 h grace from `lastTouched` (files and their directories flushed before the
  commit - directories through dart:ffi; a blob whose files are gone or cut is `blob_missing`,
  never empty bytes, and a new upload heals it).
  `sqlite3` (the hosted package) is the engine; inside the monorepo its build hook compiles the
  amalgamation `agent-dart-sqlite` vendors (`hooks.user_defines` in the package's own pubspec),
  an app sets its own. The contract's scenarios run against it through a stdio harness
  (`bin/storage_harness.dart`, AOT-built by the test) and the contract's Node runner; the
  arguments of every call are checked against the contract's schema (`lib/src/args_schema.g.dart`
  is GENERATED: `dart run tool/generate_schema.dart`, `--check` in CI). A security boundary of
  sorts (data on disk, another process): a rule has a test and a mutation check - its own
  `CLAUDE.md` lists them. Its nx targets are `dart:*`; its checks run in `ci.yml` (job "Dart SQLite
  store") and, on macOS, Windows, iOS and Android, in `dart-store-platforms.yml` (not required).
- `packages/agent-store-indexeddb-dart` — `agent-store-indexeddb-dart` (the Dart package `dudko_agent_store_indexeddb`; no
  `package.json`, never on npm, not in `release-plan.mjs`; on pub.dev through `publish-pub.yml` only, on a
  `dudko_agent_store_indexeddb-v<version>` tag, after `dudko_agent_store`, which it depends on): the IndexedDB
  backend of the storage contract, for Dart on the web (`package:web` + `dart:js_interop`, dart2js and
  dart2wasm; no `dart:io`) - the 68 ports over one database, ONE IndexedDB transaction per call (two tabs
  saving one chat merge in it, so no run is lost), keys remapped so IndexedDB's UTF-16 order is the
  contract's code-point order, blobs in parts (`complete` set with the catalogue in one transaction;
  an unfinished set is collected), the 24 h grace from `lastTouched`, a newer schema refused
  (`schema_too_new`), notices to other tabs on a BroadcastChannel (kind, operation, key - never a
  value) and `withWebLock` (Web Locks) for what runs in one tab at a time. The contract's scenarios and
  merge cases run against it in Chromium (Playwright) through the contract's Node runner
  (`tool/browser_harness.mjs`), two and three tabs of one browser save one chat at the same time
  (`tool/two_tabs.mjs`: no run lost), and its engine tests run in Chrome as JavaScript and WebAssembly. A rule has
  a test and a mutation check - its own `CLAUDE.md` lists them. Its nx targets are `dart:*` (and
  `dart:test-wasm`); its checks run in `ci.yml` (job "Dart storage on IndexedDB").
- `packages/agent-store-indexeddb` — `@dudko.dev/agent-store-indexeddb` (published; in
  `release-plan.mjs`; one dependency, `idb`, the core an optional peer of `./vfs`; the contract's
  schema is inside its build, `tests/packed.test.ts`): the same IndexedDB backend of the storage contract in TypeScript,
  for the web app and the Chrome extension - the 68 ports over one database with the SAME layout as
  `agent-store-indexeddb-dart` (one schema; the apps keep separate databases and exchange data through the
  backup): ONE transaction per call, a chat two tabs
  save merged in it, keys remapped to the contract's code-point order, blobs in parts judged by their
  manifest, notices to other tabs on a BroadcastChannel, `exists` that says yes, no or unknown, `onBlocked`
  and `onDetached` signals, `withWebLock`. The arguments of every call are checked by an interpreter of
  the contract's schema (generated, `schema:check`; no `ajv`, no `eval`). The contract's scenarios and
  merge cases run against it in Chromium (Playwright) through the contract's Node runner, two and three tabs of
  one browser save one chat at the same time (`e2e/tabs.spec.ts`: no run lost), and its engine
  tests run there too; the pure parts run in Node (`test`). A rule has a test and a mutation check - its
  own `CLAUDE.md` lists them. Its checks run in `ci.yml` (job "Browser (storage on IndexedDB)") and the
  Checks job. Its `./move` subpath is the one-time move of the React app's nine IndexedDB databases and
  `localStorage` keys into the store (the vault in `agent-app` stays and is never read; the previous
  release is shut out by a version bump; roll forward only): nothing calls it until the app switch.
- `apps/app-flutter` — `app-flutter` (the Flutter app "AI Agent by dudko.dev" - short name "AI Agent",
  bundle id / applicationId `dev.dudko.agent` -, the Dart package `dudko_agent_app`, never on pub.dev;
  no `package.json`): the app on `agent-flutter` for Android, iOS, macOS, Linux, Windows and the
  web (CanvasKit / skwasm, `flutter build web --wasm`) - drawn as `apps/app`'s shell
  (`lib/demo_app.dart` + `lib/app/`): its start screen (a card per provider the Dart core has,
  "Your server", "Chat on this device", "A server (agent backend)"), a provider's Connect screen,
  Settings as a screen with pill tabs (Providers, Models, Memory, Skills, MCP servers, App and
  data - no tab for a feature the app lacks), one page per level (Back one level up, Close / Esc
  to the chat, typed text not saved asked about first: `app/unsaved.dart`), its service bar as
  the chat's header, its four looks (`app/look.dart`: Standard, Glass, Paper, High contrast on the
  package's presets) and its palette as host tokens; the controls (`app/controls.dart`, and
  `lib/settings/`: `model_panel.dart` a provider's form - key in the vault, region, address,
  device, server -, `agent_settings_panel.dart` the switches by tab), every setting reaching the
  agent's config (`agent_config.dart`), kept on the device (`demo_settings.dart`: sembast, never a
  key - a guard with a test), the model switched from the chat's chip without a new chat. A switch
  for something the Dart core cannot do is not shown. Its models are the app's: each cloud
  provider's own listing ranked by the app's tables (the Dart core's `data.g.dart`), roles picked
  as the app picks them, the composer's menu the app's quick menu (Auto, Auto across providers, one
  model for everything); the providers' names, lines, key pages and regions are GENERATED from
  `apps/app/src/providers` (`tool/gen_providers.mjs` -> `lib/app/providers.g.dart`: run it after
  a change there; its `--check` is `flutter:gen-check`, run by CI's "Flutter" job). The whole shell in the web
  app's 33 languages (the device's, else `lang` / Settings → App and data; `lib/app/i18n.dart`: `tr`,
  `trn`): the catalogs are GENERATED by `tool/gen_i18n.mjs` from
  `apps/app/src/i18n` (the keys the app uses) and the app's own words in `i18n/<tag>.json` (`fl.*`,
  every key in all 33 - ht, qu and gn not reviewed by a native speaker) - English compiled in
  (`lib/app/i18n/en.g.dart`), every other language an asset (`assets/i18n/<tag>.txt`) read when it
  is picked (`loadAppLanguage`; compiled in, they put `main.dart.wasm` over the site's 8 MiB
  budget); its `--check` is in
  `flutter:gen-check`, and `test/i18n_test.dart` holds keys, placeholders, plurals, 320 px in each
  language and a scan for English literals a person reads. "Search my files and
  chats" (`lib/search/`) keeps its index in the storage (`search_docs` / `search_chunks`) between
  launches; what is deleted or written over leaves it in the same call (`lib/storage/deindexing.dart`
  - a new way of removing a file's or a chat's text goes through it).
  Start-up options (`backend`, `ask`, `preset`,
  `theme`, `lang`) from the web's query string or `--dart-define`; the web build's page context
  (`context`, `contextFrom`: off by default) from `--dart-define` only (`lib/page_context_option.dart`). The ENGINES live here, never in
  the two packages (`lib/engines/`): a model on the device - on the web the browser's built-in one
  (the Prompt API, no package) and WebLLM's catalogue on WebGPU, as the web app offers it
  (`lib/device_chat/`: the app's catalogue GENERATED by `tool/gen_device_chat.mjs`, its `--check`
  in `flutter:gen-check`; the app's own device-chat worker and page code bundled by
  `tool/device_chat_worker.mjs` into git-ignored `web/device-chat/`, loaded only when first used;
  its download policy `web_chat.dart`, a `guard:` test per line in `test/web_chat_test.dart`,
  mutation-checked), on Android / iOS / macOS / Linux / Windows llama.cpp through
  `agent-flutter-llamadart` behind a conditional import (`engines/llama.dart`: nothing of it in the
  web build) with a picker of GGUF models pinned by commit, SHA-256 and size
  (`lib/device_models.dart`: about 4B parameters and up, and only a FAMILY `flutter-on-device.yml`
  has seen call a tool through the agent's loop - its smallest member the runner holds run itself,
  the bigger ones `checkedVia` it; the models that fit the device's memory first, the rest marked
  too big, never hidden - `lib/engines/device_memory.dart` reads the total; the web demo's local list
  in `apps/demo/src/models.ts` starts at 4B for the same reason), a consent before a byte is fetched, the download's progress with
  Stop, Delete, a file of the person's own, the files under the app's support directory, and the
  engine's MIT notices shipped inside the app (never on a screen: see "Licences on screen" below); `lib/engines/llama_runtime.dart` is the DOWNLOAD
  POLICY the app hands the engine package (only an offered model, only after the consent and
  once, only `huggingface.co` / `*.hf.co`, the model's exact size, its SHA-256): a security
  boundary, a `guard:` test per line in `test/llama_runtime_test.dart`, mutation-checked. It
  raises the APP's Apple minimums to iOS 16.4 / macOS 14.0 (never the package's), and
  `hooks.user_defines` in its pubspec narrows llamadart's build hook to llama.cpp + CPU. That hook
  DOWNLOADS native libraries whenever the app is built - and on `flutter test` too (Flutter runs
  the hooks of every package in the graph for the host; no switch on the stable channel), so the
  "Flutter" job caches pub's cache, where the hook keeps its bundle; on a machine that must not
  download native code the app's tests are run in a copy without `llamadart` in the graph (the
  tests import neither `engines/llama.dart` nor `llama_native.dart`: keep it so). Nobody has run
  the app with a model on a real device: its README says what was built and what was run - and
  dictation through the
  platform's speech recognition (`speech_to_text`, BSD-3-Clause; the microphone / speech entries
  in the Android manifest and the Apple plists are its) or a provider's speech-to-text over a
  recording, and Settings → Voice: voice messages (recorded by the composer's wave button)
  through a provider's speech-to-text - recording by `record` (BSD-3-Clause: 16-bit PCM in memory
  as WAV, Linux through `parecord`; nothing beyond those entries), the provider's consent before
  a recording goes - the sound of a voice conversation (`lib/engines/live_audio/`: agent-flutter's `GeminiLiveAudio`
  for every platform, used by a conversation by voice (`lib/voice_chat/`, Settings → Voice →
  Conversation: on by default, its button only where a way can work, the microphone opened by a
  tap only; an agent on the device only, one run at a time - the web app's background
  tasks by voice are not in this app; its own consent for SOUND before the microphone opens,
  apart from the message consent; its settings travel in backups, both ways with the web app; ended when a
  screen covers the chat or a native app is left; what it does with sound is in `/privacy/` - a
  security boundary, a test and a mutation check per guard) -;
  the microphone by `record`, `parecord` on Linux, the page's own on the web (agent-web-ui's
  `gemini-live-audio.ts` ported, its worklet copied character for character); the loudspeaker each
  system's own C API for raw samples by `dart:ffi` - AAudio, Audio Queue Services, `waveOut` -,
  `pacat` on Linux, Web Audio, no plugin added - Android's plays only a FULL buffer, so
  `fed_player.dart` (pure Dart) keeps it small and pads the end with silence -; where nothing cancels the echo - Windows, PipeWire -
  the microphone is silence while the agent sounds; a `guard:` test per guard, mutation-checked:
  `test/live_audio_test.dart`, `test/live_audio_fed_player_test.dart`, `test/live_audio_pulse_test.dart` (a real PulseAudio of its own),
  `test/web/live_audio_web_test.dart` (Chrome through `tool/chrome_sound.sh`, which lets it play),
  `integration_test/live_audio_test.dart` (macOS, Windows, an Android emulator by
  `tool/android_emulator_test.sh`); not tried with a real microphone or on a phone. Open there:
  whether Apple's voice processing, which `record` runs with nothing to play, cancels what an Audio
  Queue plays and how much it turns it down (it is "other audio" to it); a system that refuses to
  cancel does so without a word (a Mac's combined device, an Android phone without the effect);
  headphones connected during a conversation on Android do not get its sound, and A2DP-only ones may
  leave it to the earpiece; closing while Android connects a Bluetooth headset opens the microphone for a moment before it
  closes - `record` does one thing after another, nothing it hears is handed on) - and a Listen button - the device's voices (`packages/agent-flutter-tts`;
  speech-dispatcher's `spd-say` run as a program on Linux) or a provider's voice played by
  `audioplayers` (MIT) - and search by meaning ON THIS DEVICE (`lib/search/device/`):
  multilingual-e5-small (MIT) pinned as the app's entry (revision, sizes, SHA-256), downloaded
  from `huggingface.co` only after its consent (a security boundary: a `guard:` test per line in
  `test/device_embedding_test.dart`, mutation-checked), the XLM-R Unigram tokenizer in Dart held to
  the app's by fixtures (`tool/gen_e5.mjs`, its `--check` in `flutter:gen-check`), run by ONNX
  Runtime (MIT) off the UI isolate - the app's own `dart:ffi` binding over the C API with
  Microsoft's binaries ONLY, pinned by SHA-256 (GitHub releases for Linux / Windows in
  `linux|windows/onnxruntime.cmake`, the Maven AAR for Android, the NuGet package for iOS (a
  static library linked into Runner) and macOS (Apple silicon) through `tool/ort_apple.sh`, a build
  phase of each Runner; its telemetry off - `ORT_DISABLE_TELEMETRY=1` - before the library opens),
  onnxruntime-web's WebAssembly in a worker on the web (`tool/ort_worker.mjs` copies the app's
  pinned copy into git-ignored `web/ort/`, loaded only when the model first runs). On the same runtime and
  the same guarded download (`lib/ondevice/`: the parts runtime, the picker of ONE device model):
  the Decisions role ON THIS DEVICE (`lib/decisions/`: mDeBERTa-v3 XNLI, MIT, the app's `nli.ts`
  and its measured threshold 0.7, the DeBERTa tokenizer held to transformers.js) and pictures ON
  THIS DEVICE (`lib/pictures/`: LCM-Dreamshaper v7, CreativeML OpenRAIL-M - its Attachment A said
  in the consent -, the app's `lcm.ts` ported to Dart), both held to the app by fixtures
  (`tool/gen_device_extras.mjs`, its `--check` in `flutter:gen-check`), their guards in
  `test/device_decision_test.dart` / `test/device_pictures_test.dart`, mutation-checked. Off the
  web every model runs on ONNX Runtime's CPU but LCM's float32 VAE decoder and e5's float16
  weights, opened first on an execution provider the pinned official binaries already carry -
  CoreML (CPU and GPU, never the Neural Engine) on iOS / macOS, XNNPACK on Android (the VAE only),
  never NNAPI - and on the CPU when it does not load, does not take the graph or fails a run
  (`lib/ondevice/accelerator.dart`, automatic, no setting; `test/ort_accelerator_test.dart`
  mutation-checked, `test/ort_accelerator_real_test.dart` on macOS CI's real dylib). e5 is pinned
  twice at one commit (`catalog.dart`: `e5Small` 8-bit, `e5SmallFp16`; `deviceEmbeddingModelFor`
  picks per system - float16 on iOS / macOS only, so nobody downloads the larger file to run it on
  a CPU; its own consent and size, its own vectors' key, its download deletes the 8-bit file it
  `replaces`; held to the app's pipeline on the same weights, `e5_vectors_fp16.json`). The int8
  models (e5's 8-bit weights, mDeBERTa - its 0.7 threshold -, LCM's UNet) stay on the CPU, Linux /
  Windows too (no DirectML: its redistributable's licence is proprietary and has no ORT 1.31
  build). mDeBERTa's float16 weights are NOT offered: measured, they answer as the float32 model,
  not as the app's 8-bit one, and the 0.7 threshold does not hold for them (README). The
  app's other three picture models are listed everywhere with where they run
  (`lib/pictures/picture_catalog.dart`, `pictureFit`; never dropped from the picker): in the WEB
  build Janus-Pro-1B, FLUX.2 klein 4B and SANA-Sprint 0.6B run on the browser's WebGPU by the web
  app's OWN code (`flux.ts`, `sana.ts`, transformers.js) bundled into a picture worker
  (`tool/picture_worker.mjs` -> git-ignored `web/pictures/`, onnxruntime-web's WebGPU WebAssembly
  pinned by SHA-256, each stage in a worker of its own); off the web SANA-Sprint runs on ONNX
  Runtime's CPU on computers only (`lib/pictures/sana.dart`, its Gemma tokenizer in Dart held to
  transformers.js by `tool/gen_pictures.mjs`, its `--check` in `flutter:gen-check`), Janus-Pro and
  FLUX.2 klein on the web build only; guards and the picker in
  `test/device_picture_models_test.dart`. Its nx targets are `flutter:*`;
  CI's "Flutter" job runs its tests (the web engine's in Chrome too) and builds web and Linux; `flutter-platforms.yml` builds
  Android, iOS, macOS and Windows. Its web build is a page of the site, https://agent.dudko.dev/app-flutter/,
  compiled by the SITE's build (`apps/site/scripts/flutter-app.mjs`, below): `web/index.html` is
  that page's head and its words before / without the canvas, `web/flutter_bootstrap.js` starts
  the app with no service worker, `web/auth.html` is the MCP sign-in's redirect page (the one
  redirect of the app's OWN client document, the site's `oauth/app-flutter.json` - client_name "AI
  Agent by dudko.dev"; the native builds' is `oauth/app-flutter-native.json` (`application_type`
  "native") with two redirects and NEVER a custom scheme (any app may claim one, RFC 8252 8.6; an
  authorization server that takes only CIMD, auth.dudko.dev, refuses one): Android / iOS come back
  to the https APP LINK `https://agent.dudko.dev/app-flutter/oauth-native` (`flutter_web_auth_2`
  with its exact `httpsHost` / `httpsPath`; an Android App Link - `CallbackActivity`, autoVerify,
  that one path - and an iOS Universal Link - `ios/Runner/Runner.entitlements`, Associated Domains,
  iOS 17.4+ for the https callback; iOS 16.4-17.3 the LOOPBACK listener in an in-app
  `ASWebAuthenticationSession` that watches for no callback, closed by the app once the listener has
  the answer - `lib/sign_in_sheet.dart` + `McpSignInSheet` in `ios/Runner/AppDelegate.swift`,
  `NSAllowsLocalNetworking` the plist's one ATS exception; `web/oauth-native.html`
  is what a browser without the app shows: no script, noindex, no referrer), Linux / Windows /
  macOS to the package's LOOPBACK listener (`http://127.0.0.1/callback` registered, any port at
  sign-in; macOS's sandbox has `network.server` for it). The site vouches for the app at that path
  with `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`, generated by
  `apps/site/scripts/app-links.mjs` from `apps/app-flutter/app-links.json` (the Apple Team ID, the
  Android signing certificates' SHA-256): a value left empty publishes no file and the build says
  so - never invent one. `flutter-release.yml` refuses an iOS profile without Associated Domains.
  `lib/oauth_client.dart` (`appMcpSignInFor`) picks the redirect per build and names each document for
  the redirects it lists only, and the same name and metadata for a dynamic registration elsewhere
  or with a server without CIMD; the demo's `oauth/client.json` is the demo's and Studio's only). `flutter-sdk.json` there is THE pin of the Flutter SDK (version, the archive's SHA-256).
  The STORE build (`--dart-define=STORE=true`, read only in `lib/distribution.dart`): no agent on a
  server, MCP Apps off by default (Android, iOS, macOS: there to turn on), `run_js` off by default. In
  every build a consent per provider / own server / MCP server before the first message, enforced
  in the send path (`lib/privacy/`: a security boundary, `test/privacy_test.dart`, mutation-checked).
  The platforms' icons are rendered from the site's mark by `tool/gen_icons.mjs` (iOS without
  alpha; `--check`); `test/store_files_test.dart` holds the privacy manifests, the plists, the
  release signing and the icons. `flutter-release.yml` (by hand only) builds the store bundles and
  uploads them only when the owner's signing secrets are set (the README's "Releasing").
- `apps/demo` — the Vite demo of the React package (private, never published), at `/demo/`. The
  pipeline editor page it had (`/pipeline/`) is Pipeline Studio now; `/pipeline/` redirects there.
- `apps/studio` — `studio` (private, never published): Pipeline Studio at
  https://agent.dudko.dev/studio/ - a Vite + React page on the React package's canvas editor with
  two modes (a switch in the header). IN THIS BROWSER (the default): pipelines, versions and runs
  in IndexedDB (`agent-studio-local`), runs executed in the page by the core's engine through
  `usePipeline` on the person's own provider key (the core's vault) or a model ON the device
  (WebLLM, after a "Download and load"; the CSP's only addition for it is 'wasm-unsafe-eval'),
  node tools (the workspace files on a device VFS), the person's own MCP servers (`useMcpServers`,
  OAuth back to /studio/) and skills, the examples the demo's /pipeline/ page had - nothing sent to
  an executor; eight business-case examples (the flagship: a nine-step website generator with
  generated images, a review loop, tests and a HUMAN deploy step - the core's tool approval, `deploy`
  always asked - where it goes is chosen on its card: this browser, or a commit to the person's own
  GitHub / GitLab repository straight from the page, the token in the vault and sent to the API's
  host only, nothing sent before Approve), a LIVE Preview of a site (its scripts and components run
  in a frame on the sandbox Worker's origin - `apps/app-sandbox`'s static `/site-preview/v1/`, the
  Studio's one `frame-src` - with no connection at all; when that does not answer, a preview that
  runs none of them), and "Download .zip".
  Its `e2e/editor.spec.ts` is the editor's browser test (moved from the React package).
  ON AN EXECUTOR (the front end of `examples/pipelines`): connect (its URL; the operator token in the
  core's vault, database `agent-studio`), pipelines and versions, Save version (the ui package's
  `pipeline-format`), runs started and watched live (the executor's SSE through the ui package's
  `pipelineStateReducer`), retry of a failed node, cancel, a pipeline's triggers (list, add, remove,
  pause) and "Waiting for you" (a run's human steps answered: approve / reject with a note, or a
  short form) - no model runs in the page there. Its CSP is
  `/studio/*` in the site's `_headers` (its preview server sends the same; its e2e fails on a
  violation). Its own `CLAUDE.md` has the rules.
- `apps/app` — `app` (private, never published): the everyday agent at https://agent.dudko.dev/app/,
  a Vite + React PWA on the React package and the core. Bring-your-own-key (Google, Anthropic,
  OpenAI, OpenRouter, DeepSeek, Qwen on Alibaba Cloud Model Studio, Kimi
  on Moonshot AI - the last two with a region choice) or the person's own OpenAI-compatible server
  ("Your server (OpenAI-compatible)", one or several: Ollama, LM Studio, llama.cpp, vLLM - loopback http or any https), every call
  straight from the browser - no relay or proxy of any kind; or a chat model ON the device ("Chat
  on this device": WebLLM's catalogue on WebGPU in a worker, downloaded once after a consent -
  `device-chat/`, its licences on `/terms/`); keys in the core's encrypted vault; three model tiers picked from the
  provider's own listing - each role any model of any connected provider, "Auto across providers"
  picking each from all of them, helpers on other providers' models (`ask_model`), every call to
  its own provider with its own key; `run_js` and SQLite in memory (`run_sql`: its own database per task) for computing; a workspace of
  files in the browser (attachments, PDF → Markdown and raster → SVG in Web Workers - a scanned PDF's
  pages as pictures for a model that reads them -, CSV / JSON into SQL), images read by the chat
  model and made by an image model (`generate_image`; the picture made shown to the chat model once -
  the cores' `media.viewGenerated`); web search
  (`web_search`, off until turned on) through a connected provider's own server-side search -
  Google's grounding, Anthropic, OpenAI, OpenRouter, Kimi, Qwen - with its own key; voice
  (Settings → Voice: dictation and voice messages through a connected provider's speech-to-text -
  Google, OpenAI - with its key, a Listen button read by the device's voices or a provider's; the
  browser's own recognition only as an explicit choice; `media-src blob:`); the
  person's own skills (a `.md`, a `.zip` or Anthropic's `.skill`, read by the app's own ZIP reader;
  text only, nothing executed) and MCP servers (Streamable HTTP: no authorization, headers kept in
  the vault, or OAuth; a server's questions as forms in the chat, its skills and its apps each a
  switch of that server, off by default) - for which `/app/*`'s `connect-src` is any https host
  and its `frame-src` the apps' sandbox page only; the assistant's
  own memory (Settings → Memory, on by default): notes it writes itself - about the person and
  their work - in every new chat's instruction as data, lessons in the core's notebook
  (`learning`, read when picked), each with Undo in the chat, and the local index of the files
  and chats (with "Search by meaning", off until turned on: a connected provider's embeddings -
  Google, OpenAI, OpenRouter, Qwen - with its own key, or a model downloaded to the device on
  request - transformers.js in a worker, as for speech to text (Whisper) -, the vectors on the
  device); a model menu in the
  composer (Auto, Auto across providers, or one model of any provider for everything); 33 UI
  languages. A host seam (`src/host/`, the module `#app-host`: the web app's by default) lets
  `apps/chrome` build the same app into its side panel with tools of its own and features off.
  Its own `CLAUDE.md` has the rules (storage namespace, tiers, guards, the host seam).
- `apps/site` — https://agent.dudko.dev: the landing page and the docs (Astro + Starlight), with the
  built demo mounted under `/demo/`, the app under `/app/` and Pipeline Studio under `/studio/`
  (`scripts/assemble.mjs` copies them from `apps/demo/dist`, `apps/app/dist` and
  `apps/studio/dist` and adds `/demo/`, `/app/` and `/studio/` to the sitemap; it refuses a build in
  which one of them is `noindex` or lacks its own canonical), and the FLUTTER app under
  `/app-flutter/`: the site's nx target `flutter-app` (`scripts/flutter-app.mjs`, which `build`
  depends on) runs `flutter build web --wasm --release --base-href /app-flutter/
  --no-web-resources-cdn` into `apps/app-flutter/build/site` with the PINNED Flutter
  (`scripts/flutter-sdk.mjs`: `flutter` on PATH when it is the version of
  `apps/app-flutter/flutter-sdk.json`, else the SDK's own archive downloaded into
  `~/.cache/dudko-agents/flutter-sdk` - or `$FLUTTER_SDK_CACHE` - and checked against the pinned
  SHA-256 before it is unpacked: Cloudflare's build machine has no Flutter), and `assemble.mjs`
  mounts it. The build FAILS when the Flutter app cannot be compiled - never a site without it, never
  built Flutter output in git, never an artefact built elsewhere. Flutter's files have no hash in
  their names: `/app-flutter/*` is revalidated, never `immutable`; no COOP / COEP there
  (`_headers` says why); no service worker; its manifest's scope is `/app-flutter/`; its
  `auth.html` (the MCP sign-in's redirect, served at `/app-flutter/auth` after Cloudflare's 307)
  is the one page besides the 404 that is `noindex` and out of the sitemap; an unknown path under
  it is the site's 404 (no rewrite). It draws its own Flutter header, not the service bar. It is
  a separate app with no cross-links: on the site the home page (in its text) and the site's
  footer link it (the owner's call) - no docs sidebar or docs footer, no header entry; the app and
  the demo do not link it, and it links neither them nor the web demo); `llms.txt` and the sitemap still list it (files for machines). The old
  address `/demo-flutter/` is gone with no redirect: the site's 404. `tests/app-flutter.test.ts` and `e2e/app-flutter.spec.ts` hold all of it. Every public page - the landing page,
  the docs, the app, the demo, the Studio - is indexable, in `sitemap.xml` (robots.txt names it),
  with its own title (≤ 60), description (120-160, unique), canonical, Open Graph with its part's
  card, JSON-LD and one h1 in the HTML; the app, the demo and the Studio carry a static description
  of themselves inside `#root` (React replaces it) for crawlers and link previews. Only the 404 page
  (`src/pages/404.astro`, Starlight's own is off) is `noindex`. `tests/seo.test.ts` checks the
  built site for all of it. The pipeline editor that was at `/pipeline/` (published: the header, the sitemap) is
  the Studio: `public/_redirects` answers `/pipeline/` (and `/pipeline`, `/pipeline/*`) with a 301 to
  `/studio/` (Cloudflare's static assets read it; `e2e/serve.mjs` too; `tests/redirects.test.ts`,
  `e2e/redirects.spec.ts`; `assemble.mjs` refuses a build without the rules or with a page at
  `/pipeline/`). The DEEP LINKS of the app and Studio are 200 REWRITES there, one shape each and
  never a splat (a `:placeholder` is one segment): `/app/chat/:id` → `/app/`, `/studio/pipeline/:id`,
  `/studio/pipeline/:id/v/:version` and `/studio/import/:id` → `/studio/` (Cloudflare's static
  assets apply `_redirects` before any file, so a splat under `/app/` would serve the page for its
  assets too, and every unknown path there would answer 200 instead of the 404); `_headers` sends
  them `X-Robots-Tag: noindex` (the page's canonical stays `/app/` / `/studio/`; the CSP of
  `/app/*` / `/studio/*` applies by path); the pages check the id themselves (`routes.ts` of each)
  and say in words when it names nothing here. `e2e/serve.mjs` and the app's `e2e/serve-site.mjs`
  read the same rules (`:name`, `*`, 200 = rewrite); `tests/redirects.test.ts`,
  `e2e/redirects.spec.ts` and `assemble.mjs` hold them to exactly these. The header and the footer link `/studio/`. The docs pages are **generated** from the packages' READMEs
  and `docs/*.md`, the Deploy section from `examples/README.md` and the swarm examples' READMEs,
  and the Apps section from `apps/app/README.md`, `apps/chrome/README.md`, `apps/vscode/README.md`
  and `apps/studio/README.md`; the Node agent's pages are its README, `docs/capabilities.md` and
  `docs/cli.md`; the Dart and Flutter pages are `packages/agent-dart/README.md` (`/docs/dart/`),
  `packages/agent-flutter/README.md` (`/docs/flutter/`) and the READMEs of the packages around them
  (`agent-store-dart`, `agent-store-sqlite-dart`, `agent-store-indexeddb-dart`, `agent-dart-sqlite`,
  `agent-dart-quickjs` under `/docs/dart/`, `agent-flutter-llamadart` at `/docs/flutter/llamadart/`),
  the Rust page `packages/agent-rust/README.md`
  (`/docs/rust/`) (`scripts/sync-docs.mjs`): edit the source file, never the copy. A page carries no
  licence section (`sync-docs.mjs` drops a "License" / "Licence(s)" one - "Licences on screen"
  below), so name third-party licences there, not in the text around it. The sidebar's
  order: Start here, Apps, Node agent, Browser agent, Dart and Flutter, Rust, React, Any framework,
  Deploy. The four cores' READMEs (`packages/agent`, `agent-web`, `agent-dart`, `agent-rust`) open
  with a diagram, `docs/architecture.png` rendered from `docs/architecture.svg` (each package's
  `CLAUDE.md` says how), and a "A chat UI for it" section: what connects to that core and where -
  keep both true when what a core is or what connects to it changes. A page is for the people who USE what it
  describes: building, testing, publishing, CI, store uploads, version bumps and how the pictures
  are made go in that project's `MAINTAINERS.md` (or `CLAUDE.md`), which the site does not publish
  and neither npm (`files`) nor the `.vsix` (`.vscodeignore`) ships. Nor does a page describe OUR
  instance (our infrastructure hosts, gateway and key aliases, mail addresses, Turnstile key,
  Workers Builds wiring) or carry notes to us (pointers to CLAUDE.md / MAINTAINERS.md, PR numbers
  as narrative, internal decision dates): a recipe uses placeholders (`your-site.example`).
  `sync-docs.mjs` refuses a page
  that carries it (`MAINTAINER_HEADINGS`, `MAINTAINER_TEXT`; monorepo build commands only on the
  Deploy pages, `BUILD_ALLOWED`) and `tests/no-maintainer-docs.test.ts` checks the sources, the
  built HTML and llms*.txt. The pictures they show (a
  relative path, or the repository's own `raw.githubusercontent.com/.../main/` address) are copied
  into `public/docs-media/` (git-ignored) and served from there (`tests/sync-docs.test.ts`).
  A new docs file needs an entry in that script's `PAGES` and in the sidebar (`astro.config.mjs`).
  Dark theme only; colours, type and motion come from `src/styles/tokens.css`. Its service bar
  (`--svc-bar-*`: 12 px from the top, 12 / 20 px from the sides, 62 px, a 24 px mark 16 px in) is
  the header of EVERY service - the site, the docs (Starlight's header restyled in `docs.css`), the
  demo, the app, Studio - and the demo, the app and Studio draw it before their script runs (a
  static shell in `index.html` between `<!-- shell:start -->` / `<!-- shell:end -->`, replaced by
  React); a desktop (fine pointer, hover) keeps a scrollbar's room on every service
  (`scrollbar-gutter: stable`). `e2e/service-bar.spec.ts` holds them equal at 1280 and 390 -
  change the bar everywhere or nowhere. Width tests at phone widths run as phones (touch).
  The link-preview cards (`public/og.png` for the landing page, and `public/og/<part>.png` for
  the docs, the demo, the Flutter app, the app, the Studio, support, the terms and the licence: a card per part)
  are rendered from `scripts/og-card.html` by `pnpm nx build site && pnpm --filter site og-cards`
  (`--only og/app.png,...` for some; Chromium and the Inter font; not part of the Cloudflare
  build) - run it after a visible change to one of those pages and commit the PNGs. A card's words
  sit in the centre 630×630 square (the crop Telegram and WhatsApp show); the script measures them
  and refuses a card whose words leave it (`scripts/og-safe.mjs`, pinned by `tests/seo.test.ts`).
  `/contact/` (`src/pages/contact.astro` + `src/scripts/contact-form.ts`) is the apps' SUPPORT
  page (the stores' "Support URL"; `/support/` is donations): a form posted to the root Worker's
  `/api/contact` (apps/worker), its products / kinds / limits imported from `worker/contact` (one
  list), `?product=<slug>` preselects one, Turnstile loaded by that page only (its site key
  `CONTACT_TURNSTILE_SITE_KEY`; Cloudflare's test key on any host but the site's), the address as
  the fallback without JavaScript; the footers link it (`tests/contact.test.ts`,
  `e2e/contact.spec.ts`).
  `/privacy/` (`src/pages/privacy.astro`, its effective date `PRIVACY_UPDATED`, its contact
  `SUPPORT_EMAIL`) is the privacy policy of the mobile app (AI Agent by dudko.dev, `apps/app-flutter`
  on Android and iOS), the extensions (the stores link it), the web apps and the site: what each
  keeps, reads and sends where - a change to that in `apps/app-flutter`, `packages/agent-flutter`,
  `apps/chrome`, `apps/vscode`, `apps/app` or the support Worker changes the page in the same PR.
  Every page's footer links it (`Base.astro`, and the docs' `DocsFooter.astro`);
  `tests/privacy.test.ts` and `e2e/privacy.spec.ts` hold its key statements and the links.
  `/terms/` (`src/pages/terms.astro`) is the terms of use - a free open-source project (commercial use of the code allowed by MIT), as is,
  no warranty or liability, your keys and providers, the model's output, data on the device, and
  the two converters the app uses (`@dudko.dev/pdf-to-md-core`, `@dudko.dev/vectorize-core`: PolyForm
  Noncommercial 1.0.0 + Free Trial, NOT MIT - parts of the app (and the demo's PDFs) under their
  own terms, used by an exception from their author ONLY at https://agent.dudko.dev/app/ (the
  address, not the project: it does not pass to copies or forks served elsewhere; the demo uses
  pdf-to-md-core under its noncommercial licence, no exception), not resold; the published packages must never depend on them; a new dependency
  under a non-MIT licence goes on that page too);
  `TERMS_UPDATED` in `src/data/site.ts` is its date (change it with the text). `DONATE` there is
  the list of donation links (the same as `.github/FUNDING.yml` and the packages' `funding`), shown
  on `/support/` (`src/pages/support.astro`) and in the terms. `/support/` must never get lost: the
  landing page's band after the final call, the header (wide screens), every page's footer, the
  docs' sidebar (`astro.config.mjs`), the terms and the app (`LegalLinks`) link it - keep each of them.
  The support chat (`src/components/SupportChat.astro`, on every page of `Base.astro` and every docs
  page through `DocsFooter.astro` - not in the app, the demo or the editor): a round button that
  opens `<dd-agent-chat>` against the support Worker (`SUPPORT_BACKEND` in `src/data/site.ts`;
  `examples/support-cloudflare`), text only, Turnstile before a session's first message. The
  element, the core and Turnstile's script load on the FIRST OPEN only (`src/scripts/support-chat.ts`,
  a dynamic import) - never make that import static: every page would carry the chat. The site's
  pages set no Content-Security-Policy (only `/app/*` and `/studio/*` have one); one added later must allow
  `https://challenges.cloudflare.com` (script, frame) and `https://support.agent.dudko.dev`
  (connect) - `e2e/support-chat.spec.ts` checks it. `pnpm nx test:e2e site` (the built site
  under `public/_headers`, `e2e/serve.mjs`; the Worker and Turnstile are routes).
  The bot may OPEN a page of the site (its `open_site_page` tool): the chat navigates this tab
  (`location.assign`) on the element's `dd-agent-tool-result` - only a live result of the
  visitor's own message in this tab, a URL of this origin exactly and a path of
  `data-site-paths` (the site's pages, the docs, `APPS` in `src/data/site.ts`, built into the
  component), once per call - and the panel is open again on the page it opened (sessionStorage).
  The check is `src/scripts/open-page.ts` (a security boundary: `tests/open-page.test.ts`, `test`,
  and the e2e; keep it AND the Worker's own check). A new page of the site, a changed title or
  description, the terms or `APPS` change the support bot's knowledge - generated at build time
  (nx's `support-cloudflare:knowledge`, not committed), nothing to run by hand.
  Files for machines (`llms.txt`, `robots.txt`, the sitemap, the manifest) are never linked from the
  interface - no footer or menu entry: crawlers find them by their well-known paths. Check every
  page at phone width for sideways scroll before pushing.
- `apps/chrome` — `chrome` (private, never published to npm; on the Chrome Web Store
  (https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll)
  only through `publish-chrome.yml`, run by the owner by hand; not in
  `release-plan.mjs`, and must stay out of it): the Manifest V3 extension "Agent by dudko.dev" -
  THE APP (`apps/app`) in Chrome's side panel: `scripts/build.mjs` runs the app's Vite with the
  extension's host (`APP_HOST` → `src/app-host/`, the app's host seam `apps/app/src/host/`) into
  `dist/app/` (`side_panel.default_path` `app/index.html`) - the app's providers, models per role,
  images, web search, voice, memory, skills, MCP servers, chats and files, in the extension's own
  storage (its origin: nothing shared with agent.dudko.dev); without the PWA, "Chat on this
  device" (WebLLM downloads model code) and the two licensed converters (neither in the build at
  all); with the models on this device bundled (onnxruntime's WebAssembly in the package) and the
  MCP sign-in through `chrome.identity.launchWebAuthFlow` (as the site's `oauth/chrome.json` - client_name
  "Agent by dudko.dev", the one redirect `https://<store id>.chromiumapp.org/mcp`, `application_type`
  "web" - named by `src/oauth-client.ts` for that exact address only; any other id registers
  itself). The host adds tools for the browser's tabs
  and windows, each a thin wrapper over `chrome.tabs` / `chrome.windows` in the service worker,
  reached by a message (`src/protocol.ts`; the worker answers `app/index.html` only), with consent
  rules over the app's (closing asks every time); and PAGES: a snapshot with element refs and
  pictures through a page agent injected by `chrome.scripting` into the extension's isolated
  world, actions by ref (click, type, select, scroll, navigate) in any tab, DevTools
  (`chrome.debugger`: console, network, the accessibility tree, full-page pictures, trusted input
  for canvas apps - Flutter web's semantics turned on), and the page context (the active tab,
  selection, focus; three switches, off); Settings → Browser (page access per site, DevTools, the
  microphone - `mic.html`, a side panel cannot prompt -, sharing) and a bar above the composer
  ("Allow on <site>"; while a card waits on an Ask site, "Always allow on <site>"). At install
  `sidePanel`, `storage`, `tabs`, `scripting`, `activeTab`, `debugger` (used only behind the
  person's DevTools switch), `identity` (the MCP sign-in) - no host permission; each SITE is asked at run time on the person's
  click (optional host permissions); per-site rules (allow / ask / deny), a card before every
  action on an Ask site naming the tab and the element, password / card / code fields asked every
  time; page content is untrusted data. `chrome://`, extension pages and the stores are never
  targets (`src/guard.ts`). CSP `script-src 'self' 'wasm-unsafe-eval'` (the app's SQLite and
  QuickJS). esbuild + the app's Vite into `dist/` (load unpacked); `test:e2e` loads it into
  Chromium and drives the app in the panel page against local pages (a form, a canvas game, a
  Flutter stand-in). Stage 3: sites' own WebMCP tools (`site_tools_list` / `site_tool_call`,
  behind a switch that is off, every call asked, run in the page's own world top frame only, what
  the page answers sanitized and fenced). Its Chrome Web Store zip (`pack:store`) is a build
  WITHOUT `page_run_js` (`src/edition.ts`). Its own `CLAUDE.md` has the rules.
- `apps/worker` — the Cloudflare Worker of the site, for `/mcp/*` and `/api/contact` only: the
  public demo MCP server at `/mcp/demo` (the demo's "Try the demo server"), stateless, both
  protocol revisions, abuse limits in code; and the contact form's endpoint (`POST /api/contact`,
  the site's `/contact/`: same origin, bounded, Turnstile, a rate limit, one e-mail through Email
  Routing tagged with the product - a security boundary, its guards in its `CLAUDE.md`, each
  tested and mutation-checked). Bundled to `apps/worker/dist/index.js`. The demo's `vite dev` / `vite preview` serve the
  same handler on Node (`apps/worker/src/node.ts`), which is what the browser tests talk to.
- `apps/app-sandbox` — a SECOND Cloudflare Worker, NOT the site's: https://agent-demo-apps.dudko.workers.dev,
  the MCP Apps sandbox page (`/sandbox/v1/<policy>`, 404 elsewhere) the demo AND the app (`/app/`,
  a server whose apps the person turned on) frame so that an app runs on an origin of its own -
  the one source of `/app/*`'s `frame-src`; its allowed hosts already include
  `https://agent.dudko.dev`. A thin deployment of `@dudko.dev/agent-web-ui`'s
  `./mcp-app-sandbox` entry, which the React package re-exports (the page, its headers and guards live and are tested there); its own `wrangler.jsonc`
  (workers.dev only - never a host under dudko.dev, where an app could set cookies for all of
  dudko.dev; the allowed hosts in `vars`), its own Workers Builds project.
  `pnpm nx build site` never builds it (`site` / `demo` do not depend on it; its test pins that).
  Locally the demo's `vite dev` / `vite preview` serve the same page under the other loopback name.
  It also serves Pipeline Studio's live site preview (`/site-preview/v1/`) as STATIC ASSETS
  (`public/`, its `_headers`): Cloudflare answers them without invoking the script - no
  `run_worker_first`, no binding (`tests/site-preview.test.ts` pins it); Studio's `vite dev` /
  `vite preview` serve the same files under the other loopback name.
- `apps/vscode` — `vscode` (the package `dudko-agent`, publisher `dudko-dev`: the VS Code
  extension "Agent by dudko.dev", id `dudko-dev.dudko-agent` - the Marketplace wants a name no
  other extension has, and `agent` is taken; on the Visual Studio Marketplace through
  `publish-vscode.yml` only - never npm, not yet Open VSX; not in `release-plan.mjs`, and must
  stay out of it). STAGE 5: the Node
  agent (`@dudko.dev/agent`) in the extension host with four read-only workspace tools
  (`read_file`, `list_files`, `search_text` - VS Code's own ripgrep -, `open_file`) and, ONLY in a
  trusted workspace (Workspace Trust; Restricted Mode = the core's `read-only` mode, nothing
  mounted that writes), write tools (`create_file`, `edit_file`, `rename_file`, `delete_file` -
  each previewed in VS Code's diff view for that call, the proposal editable, written byte for byte
  as approved) and
  git through the built-in git extension (status / diff / log / blame free; stage / commit / branch
  / stash asked; push asked AND confirmed in a modal, every time) - every change asked in the chat
  (the core's `ask-writes`, answered through the local gateway's `answers` route); commands
  (`run_command`, `run_tests`: trusted + `ask-writes` only, EVERY call asked on a card with the exact
  line, folder, shell and timeout - no "always allow", only the person's own exact list in a user
  setting skips it; the `Bash(…)` deny rules read widely, no `git push`; a terminal the person sees,
  the process its own group - Stop / timeout end the tree; the output capped, as data); the
  Problems panel and the code's symbols / outline / references / definitions / implementations /
  call hierarchy (read-only, through the reading guard); the code index (`search_code_semantic`:
  OFF by default, trusted only, asked once per embeddings model - the source files chunked by symbol
  and embedded by OpenAI / Google / an OpenAI-compatible server with the person's key, or ON THIS
  DEVICE (`provider: device`: multilingual-e5-small, its pinned files downloaded once from Hugging
  Face after a consent naming the size, checked by size and hash, run on onnxruntime-web's
  WebAssembly in a worker - the code never leaves the computer), the vectors in
  the extension's global storage, kept up to date by a file watcher; the deny list, ignored,
  dependency, generated, binary and large files never sent; every hit guarded again); no modes - `/review` (one turn, read-only
  whatever the approval mode: findings as VS Code comments, nothing that writes or runs); the project's
  conventions (CLAUDE.md / AGENTS.md / Copilot / Cursor / GEMINI.md instructions as quoted data
  under a preamble, `.claude/skills` / `.agents/skills` / `~/.claude/skills`, `.claude/settings*.json`
  permissions mapped onto approval rules that only NARROW - deny / ask, never an allow -, hooks never run, `.vscode/settings.json`
  facts); the editor's context (the core's page context: active file, selection, cursor,
  diagnostics, open editors, workspace name - each a switch, off by default; the chat's "Sharing"
  chip); the person's MCP servers and the PROJECT's (`.mcp.json`, `.vscode/mcp.json`: stdio,
  Streamable HTTP or HTTP+SSE, OAuth with CIMD (`oauth/vscode.json`, its one redirect the port-less loopback `http://127.0.0.1/callback`: an RFC 8252 one-answer listener in the extension host, the system browser; the URI handler + DCR only in VS Code in a browser) or a header token, `${env:}` / `${input:}`) - a
  project's are only READ as config, listed off, and started only after the person switches each
  on in a trusted workspace (a modal showing what it runs and sends); a status bar entry and a
  walkthrough (`onStartupFinished`); three stages' models from the settings (`dudkoAgent.*`), the
  keys in SecretStorage; the chat is `<dd-agent-chat>` in a webview in its `backend` mode, every request
  carried by the element's `backendFetch` over `postMessage` to a local gateway IN the extension
  host (the swarm gateway's HTTP API as a fetch handler; no port, `connect-src 'none'`). Path
  containment, symlinks, the deny list, the write guard, the approval gate, the conventions'
  narrowing and the context switches are a security boundary (its `MAINTAINERS.md`, "Guards").
  esbuild bundles it (`dist/extension.cjs`, `dist/webview/`); `pnpm --filter dudko-agent package` makes
  a local `.vsix`. `test` (Node), `test:e2e` (the webview page in Chromium), `test:integration`
  (a real VS Code via `@vscode/test-electron`, needs a display: `xvfb-run -a`) - CI runs the last
  two in `ci.yml`'s "VS Code extension" job. Its own `CLAUDE.md` has the rules.
- `examples/swarm` — `swarm` (private, NEVER published; not in `release-plan.mjs`, and must stay
  out of it): a reference deployment of the Node agent as a horizontally scaled swarm on
  self-hosted Temporal + Postgres - a session workflow per conversation, one `agent.run` per turn as
  an activity, the agent's scale-out hooks (`persistence` with the call journal, `runLease`,
  `sharedLimits`, events) on Temporal and Postgres, turns that park on a person's answer, static
  subagents and pipelines (the core's graph engine in a workflow) as child workflows, a stateless
  gateway with SSE (`swarm-shared`'s fetch handler on `node:http`), one image (`Dockerfile`,
  distroless, roles `gateway` | `worker` | `migrate`), `compose.yaml` and a Helm chart
  (`deploy/helm/agent-swarm`). TypeScript run directly by Node; `build`
  only bundles the workflow code. `test` needs nothing external; `test:integration` needs a Postgres
  (`DATABASE_URL`) and starts a Temporal dev server (`@temporalio/testing`, downloaded) - CI runs it
  in `swarm.yml`, not in `ci.yml`. It uses only the agent's public API: a change it would need in
  the core is a change to `packages/agent`, made there. Its own `CLAUDE.md` has the rules.
- `examples/swarm-cloudflare` — `swarm-cloudflare` (private, NEVER published; not in
  `release-plan.mjs`, and must stay out of it): the same swarm - `swarm-shared`'s HTTP API and
  session semantics - on Cloudflare: a Durable Object per session (the reducer's single writer: its
  state, event log, runs, call journal, lease, parked items, children and an outbox of effects), a
  Workflow instance per turn, per static subagent call, per pipeline call and per node visit, the
  Node core in workerd (`nodejs_compat`). `build` is `wrangler deploy --dry-run` (offline);
  `test` runs in Node (the objects' logic over `node:sqlite`); `test:e2e` runs `wrangler dev` - CI
  runs it in `swarm-cloudflare.yml`. Nothing here deploys or logs in to Cloudflare; the owner does
  (its README's "Deploying"). Its own `CLAUDE.md` has the rules.
- `examples/swarm-gcp` — `swarm-gcp` (private, NEVER published; not in `release-plan.mjs`, and
  must stay out of it): the same swarm - `swarm-shared`'s HTTP API and session semantics - on
  Google Cloud: Firestore (Native) for everything of a session, a Firestore transaction on the
  session's document as its single writer (with an outbox of effects), Cloud Tasks to drive the
  work (a task per turn attempt, child attempt, pipeline replay and timer) against a worker that
  takes only Cloud Tasks' OIDC-signed requests, the gateway's event streams from Firestore
  listeners; one image for two Cloud Run services, the same handlers as Firebase Functions,
  Terraform under `deploy/`. `build` bundles the functions (offline); `test` and `test:e2e` start
  the Firestore emulator themselves (a pinned jar, `pnpm --filter swarm-gcp emulator:install`,
  Java 21) - without it the unit tests that need Firestore skip, saying so; CI runs them all in
  `swarm-gcp.yml`. Nothing here deploys or authenticates to Google Cloud; the owner does (its
  README's "Deploying"). Its own `CLAUDE.md` has the rules.
- `examples/swarm-aws` — `swarm-aws` (private, NEVER published; not in `release-plan.mjs`, and
  must stay out of it): the same swarm - `swarm-shared`'s HTTP API and session semantics - on AWS:
  one DynamoDB table for everything of a session, an optimistic transaction locked on the
  session's item as its single writer (with an outbox of effects), two SQS standard queues to
  drive the work (a message per turn attempt, child attempt, pipeline replay and near timer; a
  sweep every minute for far deadlines and lost effects) into a worker that has no HTTP surface at
  all, the gateway's event streams by polling the table; the same handlers as Lambda functions
  (the default) or as one image on ECS Fargate, Terraform under `deploy/`. `build` bundles the
  functions (offline); `test` and `test:e2e` start DynamoDB Local themselves (a pinned archive,
  `pnpm --filter swarm-aws dynamodb:install`, Java 21) - without it the unit tests that need
  DynamoDB skip, saying so; CI runs them all in `swarm-aws.yml`. Nothing here deploys or
  authenticates to AWS; the owner does (its README's "Deploying"). Its own `CLAUDE.md` has the
  rules.
- `examples/swarm-shared` — `swarm-shared` (private, NEVER published; not in `release-plan.mjs`,
  and must stay out of it): the platform-independent part of the swarm, shared by its ports to
  other platforms (the same HTTP API, the same session semantics) - the session's logic, ids and
  types, the answer checks, the cursor (`./workflow`: what a workflow sandbox may import), and the
  HTTP API as a fetch-style handler over Web APIs (`(request: Request) => Promise<Response>`, no
  `node:*`). Unlike `test-servers` it ships built JS (`build`: tsc -> `dist`, which `exports`
  names): the swarm's image copies it into `node_modules`, where Node strips no types. Its own
  `CLAUDE.md` has the rules.
- `examples/pipelines` — `pipelines` (private, NEVER published; not in `release-plan.mjs`, and must
  stay out of it): the pipelines executor, the Worker `agent-pipelines` - versioned pipeline
  definitions (the ui package's `pipeline-format`, checked by its zod schema, the format's
  validator and the core's engine check; a secret VALUE refused), runs started by API (operator
  token on every route, CORS for exact origins), a Durable Object per run (the single writer: its
  record, node visits, events, the agents' snapshots and call journal) and one for the catalog, a
  Workflow instance per run attempt with the core's graph engine as the scheduler, live events
  (SSE), retry of the node a run failed at (done visits answered from their records, the failed one
  resumed from its journal), cancel; triggers (one `TriggersDO`: cron schedules fired by its alarm,
  overlap skipped; webhooks and file uploads with their own Worker-secret tokens, bodies bounded and
  fenced as data, rate-limited) and the human step (`settings.human`: the run parks until a person
  answers from Studio, or times out to the step's outcome); a run refused while a referenced name does not resolve; a
  secrets store (`PIPELINE_SECRET_<NAME>` Worker secrets, names only through the API, each bound
  to its MCP servers) whose values go only into a node's MCP headers (`settings.mcpHeaders`). Built
  on swarm-cloudflare's `./worker` (the agent setup, a node's config, the log filter) and
  swarm-shared's HTTP plumbing. `build` is `wrangler deploy --dry-run` (offline); `test:e2e` runs
  `wrangler dev` with a scripted model - CI runs it in `pipelines.yml`. Nothing here deploys; the
  owner does (its README's "Deploying"). Its own `CLAUDE.md` has the rules.
- `examples/support-cloudflare` — `support-cloudflare` (private, NEVER published; not in
  `release-plan.mjs`, and must stay out of it): the public support chat of agent.dudko.dev, the
  Worker `agent-support` - `swarm-cloudflare`'s runtime re-exported as it is (its `./worker`
  entry: `useAgentSetup`, `createSwarmFetch`, the gateway's `admit` hook), an agent of its own
  (four skills, two tools: `contact_author` and `open_site_page`), and the guards of a public endpoint (text only,
  Turnstile, a classifier, exact limits, links only to the project's, generic errors, a screened
  and capped e-mail). Its knowledge is GENERATED from the packages' READMEs and docs, the
  examples' READMEs and the site's own pages (`apps/site`'s pages, docs, `APPS`, terms - also
  the only paths `open_site_page` opens) (`src/knowledge.generated.json`, `scripts/knowledge.mjs`):
  NOT committed - the nx target `knowledge` writes it before its typecheck, build, test and
  test:e2e (and the site's test:e2e, which holds the site's page list to it). `test:e2e` is Playwright
  against `wrangler dev` (local only); CI runs it in `support-cloudflare.yml`. Nothing here deploys
  or logs in to Cloudflare; the owner does (its `MAINTAINERS.md`: our instance's addresses, aliases
  and runbook). Its README is a generic recipe for anyone's site, with placeholder addresses. Its own `CLAUDE.md` has the
  rules.

**Each package has its own `CLAUDE.md`. Read it before changing that package** — layout, conventions
and the reasons behind them live there. This file holds only what is shared.

## Commands

Run from the repo root. Nx orders tasks by the dependency graph and caches them.

```bash
pnpm install                 # after any dependency change; commit pnpm-lock.yaml
pnpm check                   # typecheck + format:check + build + test, every project
pnpm affected                # the same for what changed against main
pnpm test:e2e                # Playwright over the built demo
pnpm nx test:e2e app         # Playwright over the built app
pnpm nx test:e2e @dudko.dev/agent-web-element   # Playwright, the element on plain HTML pages
pnpm nx test:e2e @dudko.dev/agent-web-angular   # Playwright, injectAgent in a JIT Angular page
pnpm nx test:e2e site        # Playwright, the site's support chat over the built site
pnpm nx test:e2e chrome      # Playwright, the unpacked extension in Chromium (the app in the panel, tabs, pages, canvas)
pnpm nx test:e2e vscode      # Playwright, the VS Code extension's webview page
pnpm nx test:e2e studio      # Playwright, Pipeline Studio against a local executor (wrangler dev)
pnpm nx <target> <project>   # e.g. pnpm nx test @dudko.dev/agent-web
```

Projects: `@dudko.dev/agent`, `@dudko.dev/agent-web`, `@dudko.dev/agent-web-ui`, `@dudko.dev/agent-web-react`,
`@dudko.dev/agent-web-element`, `@dudko.dev/agent-web-vue`, `@dudko.dev/agent-web-angular`, `@dudko.dev/agent-web-svelte`,
`@dudko.dev/test-servers`, `@dudko.dev/agent-protocol`, `agent-dart`, `agent-dart-quickjs`, `agent-dart-sqlite`, `agent-store-sqlite-dart`, `agent-store-indexeddb-dart`, `@dudko.dev/agent-store-indexeddb`, `agent-rust`, `agent-flutter`, `agent-flutter-llamadart`, `agent-flutter-tts`, `app-flutter`, `demo`, `app`, `chrome`, `studio`, `site`, `worker`, `app-sandbox`, `vscode`, `swarm`,
`swarm-shared`, `swarm-cloudflare`, `swarm-gcp`, `swarm-aws`, `support-cloudflare`, `pipelines`.
Targets come from each package's `scripts`: `typecheck`, `format:check`, `format`, `build`, `test`
(and `test:e2e` in the React package, the element, the Angular package, the Svelte package, `app`, `chrome`, `studio`, `site` and `vscode`, `test:integration` in `vscode`, `test:integration` in `swarm`, `test:e2e` in `swarm-cloudflare`, `swarm-gcp`, `swarm-aws`, `support-cloudflare` and `pipelines` - not part of `pnpm check`;
`@dudko.dev/test-servers` has no `build`).

After **any** change to `.ts` / `.tsx`, run the four checks for the packages you touched **and
everything that depends on them** (`pnpm affected`, or `pnpm check` when in doubt) with the Bash
tool. Do not infer success from "the change looks right".

## The loop: push, let the PR's CI test, fix at once

The pull request's CI is the test bench; the cost to avoid is a slow loop around it (push, red,
nobody looks for an hour, hand-off, push again).

- Before a push run only the fast checks of what changed (typecheck, format, the unit tests of the
  touched package) and the one or two specs you edited. Push, open the PR, let CI run the rest.
  No full local browser runs: they take this small machine an hour and CI does them in parallel.
- Watch the PR's checks. The moment one is red: read the failing job's log, run that one spec
  locally, push the fix - minutes, not hours. A red check is never left waiting, and a small fix is
  made by whoever drives the branch, never handed off and waited for.
- A job that died before any test ran (install, checkout, runner) is re-run, not debugged.
- Browser tests run STILL: every Playwright project's `e2e/test.ts` extends `@playwright/test`
  with `motionFixtures` (`packages/agent-web-react/e2e/still.ts`), an init script that makes every
  animation and transition take no time, in the document and in every shadow root. A spec imports
  `test` / `expect` from its `./test.ts`, never `test` from `@playwright/test`. Only a spec that
  tests the motion itself says `test.use({ motion: true })` (the demo's `motion.spec.ts`). So no
  test reads a page half-way through a fade, a slide or a scale.
- A test asserts what a person can see or do, not sub-pixel geometry: compare sizes and positions
  with a tolerance (`toBeCloseTo`, or a margin of a pixel), never as exact floats.
- Playwright retries once on CI (`retries` in every config): a test that passes the second time is
  reported as flaky - fix it later, it does not hold up the work; one that fails twice is a
  failure. Something that does not affect what the product does or looks like never blocks a merge.
- **How a change gets to `main`** is the skill `.claude/skills/ship-changes`: one task goes in by its
  own pull request with the label `full-ci`; several reviewed at about the same time go in together
  through a `batch/<name>` branch with one full run. An ordinary pull request gets the light run
  only, which is not enough to merge code on. Watch every run with its `scripts/watch-ci.mjs`: it
  ends at the first real failure. Resolve a conflict with `main` as soon as it appears.
- The machine is small: one heavy job at a time (`flock` on a shared lock file around builds,
  Playwright and VS Code integration runs; nx `--parallel=1`).

## How the packages fit

- `agent-web-react` and `demo` depend on `agent-web` through `workspace:*`: they always build and
  test against the core in this tree. `agent-web` stays a **peer** dependency of the React package
  for users (one core instance per app) — keep the peer range honest when the React package starts
  needing a newer core API.
- `agent-web-ui` is the React package's framework-free half: the React package takes it as a
  regular `dependency` (`workspace:*`, so hosts get it with the React package), imports it and never
  bundles it (one copy on a page), and re-exports every name it exported before
  (`packages/agent-web-react/tests/exports.test.ts` pins the list recorded before the split). Both
  peer on `agent-web`, each with the lowest core its own code needs (the React package's never below
  the ui package's: it uses the ui package). Code that needs no React goes into `agent-web-ui`, with
  its unit tests; components, hooks and contexts stay in the React package. `apps/app-sandbox`
  imports `agent-web-ui` directly; the app and the demo keep importing the React package - the
  app takes only the chat's labels from `@dudko.dev/agent-web-ui/locales` (a dev dependency of its
  own, the same `workspace:*` copy).
- `agent-web-element` builds on the React package's `dist` (a dev dependency, bundled in) and takes
  `agent-web-ui` as a regular `dependency` (`workspace:*`, imported, never bundled in its npm
  build) and the core as a peer with the React package's range (it bundles that package). It adds
  no chat of its own: a change to what the chat does is made in the React package or the ui
  package, and the element's tests run on it
  (`pnpm affected`).
- Tests of the browser packages import from `dist`, the typecheck of the React package reads
  the core's and the ui package's `dist` types, and the demo aliases the React package's `dist`. That is why `build`
  comes first in `nx.json` (`dependsOn`). Do not add `pretest` / `prebuild` scripts that rebuild —
  two builds of the same `dist` in parallel race.
- `agent` and `agent-web` take `test-servers` as a `workspace:*` **dev** dependency and import its
  TypeScript source directly (`exports` points at `src/index.ts`): there is nothing to build, and
  Node strips the types because pnpm's link resolves to the real path outside `node_modules`.
  It never becomes a runtime dependency of a published package.
- `agent` and `agent-web` are siblings, not dependants: public API, config fields, event names and
  semantics are shared **by convention**. A change to one usually needs the same change in the
  other, in the same pull request. Some code is a deliberate copy (the egress policy core, learning
  guards, the token estimate) — change both, with tests.
- pnpm does not hoist: a package may import only what its own `package.json` declares. A new import
  in a test or an e2e file needs a `devDependencies` entry in that package.
- Dependency install scripts are off except for the ones listed in `pnpm-workspace.yaml`
  (`onlyBuiltDependencies`).
- `pnpm-workspace.yaml` keeps `@types/json-schema` out of the hidden hoist (`hoistPattern`): the
  swarm's Temporal worker brings it (through webpack), and hoisted it would give the AI SDK's own
  `.d.ts` a real `JSONSchema7` and change what the cores typecheck against. Drop the exclusion once
  the cores' JSON schemas typecheck against it.

## Licences on screen

The owner's rule for every app, extension and page: a licence or a "built with" line is shown
for two reasons only - (a) our OWN libraries advertised on the site (the demo's "Built with
@dudko.dev/agent-web" stays), and (b) a model's licence in the consent before it is downloaded.
Nothing else: no "Open-source licences" page or link, no third-party notices or dependency lists
in any UI, no "built with" line in an app. The notices a licence (MIT, Apache-2.0, ...) asks to
ship stay INSIDE the build (Flutter's `NOTICES`, `LicenseRegistry`, files in the bundle) - just
never on a screen. `/terms/` is a legal text and names what it must.

## Conventions

- Prettier (root `.prettierrc.json`): no semicolons, single quotes, trailing commas, width 100.
  It checks `.ts` / `.tsx` / `.css` only — do not run it on `.md`.
- Docs live next to the code (the README goes to npm; `docs/*.md` are published on the site, not in the npm package): a new config field, event, export, env var or label is
  documented in the same pull request (each package's `CLAUDE.md` says where).
- Security boundaries (safe fetch / egress, learning guards, consent, OAuth) need a test for every
  guard and a mutation check.
- Never commit secrets, API keys or customer data, in tests or fixtures either.

## Boundaries

- Do not push to `main` directly; work on a branch and open a pull request.
- Versions are per package (`packages/*/package.json`). Do not bump them as part of a feature
  change — a release is its own pull request that bumps the version of the package(s) to publish.
- Workflows: `ci.yml` (two levels, light and full, and a gate before everything else: CONTRIBUTING.md, "CI"; checks, the Dart core (`packages/agent-dart`: analyze, format, tests, agent-protocol's core scenarios), the Rust core (`packages/agent-rust`: clippy, rustfmt, the dependencies' licences, tests, the core scenarios it has ported, the gateway scenarios against its gateway), the Flutter package (`packages/agent-flutter`: analyze, format, unit + widget tests with the client traces and the reference backend, the web vault in Chrome) and its app (`apps/app-flutter`: tests, `flutter build web --wasm`, `flutter build linux`) + browser tests: the demo, the element, the Angular and Svelte bindings, the app, the app
  under the site's headers, the site's support chat, the Chrome extension, the VS Code extension (its webview page and a real VS Code under xvfb), Pipeline Studio against a local executor; the demo and both app suites run in Playwright shards); `codeql.yml` (CodeQL's advanced setup: JavaScript/TypeScript, Actions, Rust, C/C++ and Python, all `build-mode: none` - CodeQL has no Dart, and Swift / Kotlin need a full build; on a pull request only the languages whose files it changes, all of them on `main`, weekly and when the analysis itself changes (`.github/scripts/codeql.mjs`, tested); what it scans is `.github/codeql/codeql-config.yml` - the shipped sources and `.github/scripts`, not tests, e2e, build scripts, fixtures or `third_party` (C results from an `#include`d vendored file are filtered out of the SARIF before upload); where input enters the Rust crate is told to CodeQL by the model pack in `.github/codeql/extensions/`, each line proven with a planted flaw - a new way input comes in needs a line there; GitHub's default setup must stay off for it); `release.yml` (after CI passes on `main`, or by hand on a commit that is on `main` - any other is refused -, publishes
  every package whose version is not on npm yet — `.github/scripts/release-plan.mjs` decides — via
  npm Trusted Publishing, tags `<dir>-v<version>` and creates a GitHub release; a package whose
NAME npm does not have yet is held back with a warning - its first version is published by the
owner by hand, and its Trusted Publisher set -; a package whose
  run-time `workspace:` dependency is not on npm at the version its tarball will pin is held back
  with a warning until that dependency is - `release-deps.mjs`, tested in `ci.yml`: the React
  package and the element wait for `agent-web-ui` -, and so is one whose dependency IS on npm at
  that version but whose source (`src`, `tsup.config.ts`) changed since that version's release tag
  (`release-source.mjs`: the dependant would pin a version without the code it was built against;
  element 0.0.1 did). So a package that others depend on gets its version bumped whenever its
  source changes, in the release that publishes its dependants); `flutter-on-device.yml` (`packages/agent-flutter-llamadart`: analyze, format, unit tests and a real GGUF model through llama.cpp on a Linux runner's CPU, and a second job in which a bigger model - Phi-4-mini-instruct, MIT, 2.49 GB, cached on `main` only - drives a real tool call through the core's prompted mode, asserted as mechanics, on changes to it or to `packages/agent-dart`; by hand with `tool_model_url` / `tool_model_sha256` (and `temperature`) only that job, on a candidate for the app's list, the default unchanged; not required - its build downloads a third party's native libraries); `dart-quickjs.yml` (`packages/agent-dart-quickjs`: analyze, format and its tests - the build hook compiles QuickJS from the vendored C sources on a Linux runner - on changes to it, to `packages/agent-dart` or to `agent-web`'s `sandbox/engine.ts`; not required); `dart-store-platforms.yml` (`packages/agent-store-sqlite-dart` on the platforms the "Dart SQLite store" job in `ci.yml` does not cover: a Flutter app made at CI time (`tool/native_check`) depends on the package AND on `dudko_agent_sqlite` and is built with `package:sqlite3` compiled from the repository's amalgamation - macOS, Windows and Linux (`flutter test` on the runner), iOS (`integration_test` on a simulator; both frameworks inspected), Android (the apk built and inspected) - and, on macOS and Windows, the package's own tests (the contract's scenarios, three processes on one database); not required); `dart-sqlite.yml` (`packages/agent-dart-sqlite`: analyze, format and its tests - the build hook compiles SQLite from the vendored amalgamation on a Linux runner - on changes to it, to `packages/agent-dart` or to the app's `src/tools/sql`; not required); `live-model.yml`
  (the Node agent against a real local model: gates its publish, and runs on PRs that touch its
  dependencies); `swarm.yml` (the swarm example's integration tests against a Postgres service
  and a Temporal dev server, its Docker image built without a push, and its Helm chart's lint /
  template / kubeconform, on changes to `examples/swarm`, `examples/swarm-shared` or
  `packages/agent`); `swarm-cloudflare.yml` (the Cloudflare port's end-to-end tests against
  `wrangler dev`, local only - it never deploys); `swarm-gcp.yml` (the Google Cloud port's unit and
  end-to-end tests against the Firestore emulator, its image built without a push, Terraform's
  `fmt` / `validate` - local only, no Google credentials, it never deploys); `swarm-aws.yml` (the AWS
  port's unit and end-to-end tests against DynamoDB Local, its image built without a push,
  Terraform's `fmt` / `validate` - local only, no AWS credentials, it never deploys);
  `flutter-platforms.yml` (the Flutter app built for Android - a debug apk -, iOS - no codesign -,
  macOS and Windows, a job per platform on its own runner, on changes to `packages/agent-dart`,
  `packages/agent-flutter`, `packages/agent-flutter-llamadart`, `packages/agent-flutter-tts` or
  `apps/app-flutter`; it also runs the app's integration tests (macOS, Windows) and the plugin's
  Android unit tests; Flutter from
  the SDK's own archive with its own
  `FLUTTER_VERSION`, as `publish-pub.yml` has: the pin is `apps/app-flutter/flutter-sdk.json`
  (`ci.yml`'s Linux jobs install it through `.github/actions/flutter-sdk`, the site's build
  reads it) - bump the file (version, archive path, SHA-256 and size from the SDK's
  `releases_linux.json`) and those two together, `apps/site/tests/app-flutter.test.ts` fails
  while they differ; no secrets, no signing, nothing uploaded; not a required check);
  `pipelines.yml` (the pipelines executor's end-to-end tests against `wrangler dev` with a scripted
  model, on changes to it, the ui package's format, swarm-cloudflare, swarm-shared or
  `packages/agent` - local only, no Cloudflare secret, it never deploys);
  `support-cloudflare.yml` (the support chat's Playwright tests against `wrangler dev`, with a
  scripted model - local only, no Cloudflare secret, it never deploys; a pull request of `.md`
  files only skips them); `swarm-image.yml`
  (publishes the swarm image for linux/amd64 + arm64 to `ghcr.io/dudko-dev/agent-swarm`, and to
  `docker.io/sergdudko/agent-swarm` when the `DOCKER_USER` / `DOCKER_PAT` secrets are set: on an
  `agent-v*` tag - after a Release run, since release.yml's tag push starts no workflow - and by
  hand; never on PRs); `publish-vscode.yml` (by hand, from `main`: the VS Code extension to the
  Visual Studio Marketplace through its Trusted Publishing - the publisher's policy names that
  file and the `release` environment - and the `.vsix` on a `vscode-v<version>` release);
  `publish-chrome.yml` (by hand, from `main`: the Chrome extension to the Chrome Web Store
  through its API v2 - keyless, GitHub OIDC → Google Workload Identity Federation → the service
  account the store account trusts; the provider's condition names that file, `main` and the
  `release` environment; a version already published, in review or staged is skipped,
  `.github/scripts/chrome-store.mjs` decides - and the zip on a `chrome-v<version>` release);
  `package-chrome.yml` (by hand, from `main`: the same zip on that release, no store submission;
  both build it with `.github/actions/chrome-store-zip`); `tag-pub-release.yml` (a push to `main` that changes a Dart package's `pubspec.yaml`: tags a
  version that has a changelog entry and no tag yet, of a package pub.dev already has, and starts `publish-pub.yml` on the tag - the
  core first, the four packages on it after it, the storage package by itself; it publishes nothing itself); `publish-pub.yml` (ONLY on a
  `dudko_agent-v<version>`, `dudko_agent_flutter-v<version>`, `dudko_agent_quickjs-v<version>`, `dudko_agent_sqlite-v<version>`, `dudko_agent_flutter_llamadart-v<version>`, `dudko_agent_flutter_tts-v<version>`, `dudko_agent_store_sqlite-v<version>` or `dudko_agent_store_indexeddb-v<version>` tag, pushed or dispatched on: the one Dart package the tag
  names to pub.dev through GitHub OIDC, no stored token - the tag's version must be the pubspec's,
  on `main`, with a changelog entry; the package's analyze and tests, every package on the core also
  against the Dart core on pub.dev; pub.dev's Admin tab of each package names this repository, the
  tag pattern and the `pub.dev` environment; a package's first version is published by the owner by
  hand - `packages/agent-dart/PUBLISHING.md`); `tag-crate-release.yml` (a push to `main` that
  changes `packages/agent-rust/Cargo.toml`: tags `dudko-agent-v<version>` when the version has a
  changelog entry and no tag yet, and starts `publish-crate.yml` on the tag unless crates.io has
  the version already; it publishes nothing itself); `publish-crate.yml` (ONLY on a
  `dudko-agent-v<version>` tag, pushed or dispatched on: the Rust crate to crates.io through its
  Trusted Publishing - GitHub OIDC, `rust-lang/crates-io-auth-action`, no stored token - in the
  `release` environment; the tag's version must be `Cargo.toml`'s, on `main`, with a changelog
  entry; a version already on crates.io is skipped; the crate's `rust:*` targets, both
  conformance targets, the docs and `cargo publish --dry-run` first; the crate's Trusted
  Publishing names this repository, that file and `release`; its first version is published by
  the owner by hand). Do not edit
  `release.yml` unless asked: npm's Trusted Publisher setting names that file and the `release`
  environment; the same goes for `publish-vscode.yml`'s and `publish-chrome.yml`'s names and environment, and for `publish-pub.yml`'s tag patterns and its `pub.dev` environment, and `publish-crate.yml`'s name and its `release` environment.
- The site and the demo are built and deployed by Cloudflare (Workers Builds: `pnpm nx build site`,
  then `wrangler.jsonc` publishes `apps/site/dist`), not by a workflow here. That build compiles
  the Flutter app too, on a machine with no Flutter: it downloads the pinned SDK (1.5 GB, from
  storage.googleapis.com; `curl`, `tar` with xz or `python3`) and the Flutter app's packages (pub.dev)
  on every build - nothing of it is in Workers Builds' cache - which adds minutes to a build
  whose limit is 20. The build watch paths of the Workers Builds projects `agents` (the site) and
  `agent-support` must cover `packages/*`, `apps/*`, `examples/*` and `pnpm-lock.yaml`: both are
  made from all of them (the home page shows the packages' versions, the docs come from their
  READMEs). Every job here that builds the site (`Checks`, `Browser (site)`, `Browser
  (app under the site's headers)`) installs the same SDK first (`.github/actions/flutter-sdk`,
  cached). The site is static
  assets, served without a script; there IS a Worker script (`main`: `apps/worker/dist/index.js`,
  built by `pnpm nx build site` through `site`'s dev dependency on `worker`), and
  `assets.run_worker_first: ["/mcp/*", "/api/contact"]` runs it for those paths ONLY - every other path, the 404
  page included, is answered by the assets exactly as before. Keep it that way: a path added to
  `run_worker_first` is a path the static site no longer answers first
  (`apps/worker/tests/worker.test.ts` pins the config). Keep `"previews": {}`.
- The apps' sandbox page is a second Workers Builds project (`agent-demo-apps`, set up by the
  owner - `apps/app-sandbox/README.md`): build `pnpm nx build app-sandbox`, deploy
  `npx wrangler deploy --config apps/app-sandbox/wrangler.jsonc`, served at
  `agent-demo-apps.dudko.workers.dev` (no Custom Domain: see above). Never fold it into the site's Worker or `run_worker_first`: every
  site request would go through a script, and the page must be on ANOTHER origin than the site.
  The same goes for its own static assets (Studio's site preview): keep them out of any
  `run_worker_first`, so they stay free and never reach the script.
- `autoupdate.yml` (weekly): `.github/scripts/autoupdate.mjs` runs `pnpm update -r --latest`
  (except `typescript` and `@types/node`), patch-bumps and changelogs the published packages whose
  own `dependencies` changed, opens a PR, merges it when CI is green and dispatches the release.
  When the checks are red it dispatches `claude.yml`, which fixes the branch (up to 3 attempts).
  Events made with `GITHUB_TOKEN` start no workflows, which is why these two dispatch `ci.yml`,
  `live-model.yml` and `release.yml` explicitly — do not replace the dispatches with comment
  mentions or rely on `pull_request` / `push` triggers there. The same goes for the swarm image:
  a Release run autoupdate dispatched fires no `workflow_run`, so autoupdate waits for the agent's
  release tag at the merge commit and dispatches `swarm-image.yml` with it.
- On an autoupdate branch (`chore/autoupdate-<run_id>`): make the checks green with compatibility
  fixes only, never change product behaviour or versions; if that is impossible, say so in a PR
  comment instead of guessing.
