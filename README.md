# agents

[![CI](https://github.com/dudko-dev/agents/actions/workflows/ci.yml/badge.svg)](https://github.com/dudko-dev/agents/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/dudko-dev/agents.svg)](LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg)](https://github.com/dudko-dev/agents/commits/main)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/) · [live demo](https://agent.dudko.dev/demo/) · [Pipeline Studio](https://agent.dudko.dev/studio/)

**Apps:** [web app](https://agent.dudko.dev/app/) · [Flutter app on the web](https://agent.dudko.dev/app-flutter/) · [Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent) · [VS Code extension](https://marketplace.visualstudio.com/items?itemName=dudko-dev.dudko-agent) · [Chrome extension](https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll)

![The same chat on the web (React / the web component) and in Flutter: a plan of two steps, a tool call, an answer with a table](docs/media/web-and-flutter.png)

Monorepo of the `@dudko.dev` agent packages: one planning loop (plan → execute → replan → answer)
as an agent for Node and the same agent running fully in the browser, plus the layers that put its
chat on a page - React, Vue, Angular, Svelte and a web component for any page -, its storage in the
browser, the HTTP + SSE contract of an agent backend and a native audio module for a Node or
Electron host, ports of the core to Dart (with a Flutter chat) and Rust, the apps and the site built
on them, and reference deployments of the Node agent as a swarm.

## Packages (published to npm)

| Path | Package | What it is |
| --- | --- | --- |
| [`packages/agent`](packages/agent) | [`@dudko.dev/agent`](https://www.npmjs.com/package/@dudko.dev/agent)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent.svg)](https://www.npmjs.com/package/@dudko.dev/agent) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent.svg)](https://www.npmjs.com/package/@dudko.dev/agent) | Node / server: the planning loop over stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume, OpenTelemetry, a safe fetch; session memory (`config.memory`), a SQLite store for chats, runs and files (`@dudko.dev/agent/store-sqlite`) and search over files and past chats (`@dudko.dev/agent/search`). [Docs](https://agent.dudko.dev/docs/node/) |
| [`packages/agent-web`](packages/agent-web) | [`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web) | The same loop in the browser: bring-your-own-key cloud models or local WebGPU models, an encrypted key vault, HTTP MCP, WebMCP, a virtual file system. [Docs](https://agent.dudko.dev/docs/browser/) |
| [`packages/agent-web-ui`](packages/agent-web-ui) | [`@dudko.dev/agent-web-ui`](https://www.npmjs.com/package/@dudko.dev/agent-web-ui)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-ui.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-ui) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-ui.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-ui) | The chat with no framework: the state (reducer and controller - also `createRemoteAgentController` for an agent on a server), labels in 33 languages, Markdown as a tree, the sandbox and MCP Apps security cores, the pipeline definition format, the stylesheets. The base of every layer below. [Docs](https://agent.dudko.dev/docs/ui/) |
| [`packages/agent-web-react`](packages/agent-web-react) | [`@dudko.dev/agent-web-react`](https://www.npmjs.com/package/@dudko.dev/agent-web-react)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-react.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-react) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-react.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-react) | React: the `useAgent` hook, a provider and a drop-in chat; `useRemoteAgent` for an agent on a server (the swarm's gateway). [Docs](https://agent.dudko.dev/docs/react/) |
| [`packages/agent-web-element`](packages/agent-web-element) | [`@dudko.dev/agent-web-element`](https://www.npmjs.com/package/@dudko.dev/agent-web-element)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-element.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-element) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-element.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-element) | `<dd-agent-chat>`: the whole chat as one web component in its own Shadow DOM (or the light DOM), for a page on any stack; `backend` points it at an agent on a server, and then nothing of the core is loaded. [Docs](https://agent.dudko.dev/docs/element/) |
| [`packages/agent-web-vue`](packages/agent-web-vue) | [`@dudko.dev/agent-web-vue`](https://www.npmjs.com/package/@dudko.dev/agent-web-vue)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-vue.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-vue) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-vue.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-vue) | Vue 3: the `useAgent()` composable. [Docs](https://agent.dudko.dev/docs/vue/) |
| [`packages/agent-web-angular`](packages/agent-web-angular) | [`@dudko.dev/agent-web-angular`](https://www.npmjs.com/package/@dudko.dev/agent-web-angular)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-angular.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-angular) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-angular.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-angular) | Angular: `injectAgent()`, the chat state as signals. [Docs](https://agent.dudko.dev/docs/angular/) |
| [`packages/agent-web-svelte`](packages/agent-web-svelte) | [`@dudko.dev/agent-web-svelte`](https://www.npmjs.com/package/@dudko.dev/agent-web-svelte)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-svelte.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-svelte) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-svelte.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-svelte) | Svelte 4 and 5: `createAgent()`, the chat state as a store. [Docs](https://agent.dudko.dev/docs/svelte/) |
| [`packages/agent-store-indexeddb`](packages/agent-store-indexeddb) | [`@dudko.dev/agent-store-indexeddb`](https://www.npmjs.com/package/@dudko.dev/agent-store-indexeddb)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-store-indexeddb.svg)](https://www.npmjs.com/package/@dudko.dev/agent-store-indexeddb) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-store-indexeddb.svg)](https://www.npmjs.com/package/@dudko.dev/agent-store-indexeddb) | The storage contract on IndexedDB: chats and messages, runs, files, blobs, settings and the search index in one browser database, one transaction per call; a chat two tabs save is merged. [Docs](https://agent.dudko.dev/docs/store-indexeddb/) |
| [`packages/agent-protocol`](packages/agent-protocol) | [`@dudko.dev/agent-protocol`](https://www.npmjs.com/package/@dudko.dev/agent-protocol)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-protocol.svg)](https://www.npmjs.com/package/@dudko.dev/agent-protocol) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-protocol.svg)](https://www.npmjs.com/package/@dudko.dev/agent-protocol) | The agent backend's HTTP + SSE API, the cores' behaviour and the storage contract as a language-neutral, versioned contract: OpenAPI, event schemas, conformance scenarios and their runners (`npx @dudko.dev/agent-protocol`), traces, fixtures. [Docs](https://agent.dudko.dev/docs/protocol/) |
| [`packages/agent-audio-native`](packages/agent-audio-native) | [`@dudko.dev/agent-audio-native`](https://www.npmjs.com/package/@dudko.dev/agent-audio-native)<br>[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-audio-native.svg)](https://www.npmjs.com/package/@dudko.dev/agent-audio-native) [![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-audio-native.svg)](https://www.npmjs.com/package/@dudko.dev/agent-audio-native) | The microphone, the loudspeaker and echo cancellation between them for a Node or Electron host: a native Node-API addon in Rust, with a binary per system (macOS, Windows, Linux). [Docs](https://agent.dudko.dev/docs/audio-native/) |

Each package keeps its own README, docs, CHANGELOG and version, and is published independently
(npm Trusted Publishing, with provenance; `@dudko.dev/agent-audio-native`, whose binaries are built
per system, by hand).

## Packages for Dart and Flutter (published to pub.dev)

| Path | Package | What it is |
| --- | --- | --- |
| [`packages/agent-dart`](packages/agent-dart) | [`dudko_agent`](https://pub.dev/packages/dudko_agent)<br>[![pub](https://img.shields.io/pub/v/dudko_agent.svg)](https://pub.dev/packages/dudko_agent) | The browser core ported to pure Dart (no Flutter): the same config, events, prompts and decisions; OpenAI-compatible, Anthropic and Gemini over plain HTTP, MCP, pipelines. |
| [`packages/agent-flutter`](packages/agent-flutter) | [`dudko_agent_flutter`](https://pub.dev/packages/dudko_agent_flutter)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_flutter.svg)](https://pub.dev/packages/dudko_agent_flutter) | The chat for Flutter (mobile, desktop, web): an agent on the device or on a server, keys in the platform's secure storage, saved chats, the person's MCP servers with OAuth, the chat's widgets in 33 languages. |
| [`packages/agent-dart-quickjs`](packages/agent-dart-quickjs) | [`dudko_agent_quickjs`](https://pub.dev/packages/dudko_agent_quickjs)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_quickjs.svg)](https://pub.dev/packages/dudko_agent_quickjs) | `run_js` for the Dart core on the VM: QuickJS compiled from source by the build hook, with time, memory and stack limits. |
| [`packages/agent-dart-sqlite`](packages/agent-dart-sqlite) | [`dudko_agent_sqlite`](https://pub.dev/packages/dudko_agent_sqlite)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_sqlite.svg)](https://pub.dev/packages/dudko_agent_sqlite) | SQL tools for the Dart core (`run_sql`, `sql_tables`, `sql_load_file`): a scratch SQLite database per run that the model creates tables in, loads files into and computes with; nothing outside it is touched. SQLite compiled from source. |
| [`packages/agent-flutter-llamadart`](packages/agent-flutter-llamadart) | [`dudko_agent_flutter_llamadart`](https://pub.dev/packages/dudko_agent_flutter_llamadart)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_flutter_llamadart.svg)](https://pub.dev/packages/dudko_agent_flutter_llamadart) | A model on the device (Android, iOS, macOS, Linux, Windows) through llama.cpp (GGUF), with a guarded download. |
| [`packages/agent-flutter-tts`](packages/agent-flutter-tts) | [`dudko_agent_flutter_tts`](https://pub.dev/packages/dudko_agent_flutter_tts)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_flutter_tts.svg)](https://pub.dev/packages/dudko_agent_flutter_tts) | Reading a text aloud with the device's own voices: Android, iOS, macOS and Windows. |
| [`packages/agent-store-dart`](packages/agent-store-dart) | [`dudko_agent_store`](https://pub.dev/packages/dudko_agent_store)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_store.svg)](https://pub.dev/packages/dudko_agent_store) | The storage contract in pure Dart: the ports every backend implements, the merge of a chat two windows save and the one key rule. The two packages below implement it. |
| [`packages/agent-store-sqlite-dart`](packages/agent-store-sqlite-dart) | [`dudko_agent_store_sqlite`](https://pub.dev/packages/dudko_agent_store_sqlite)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_store_sqlite.svg)](https://pub.dev/packages/dudko_agent_store_sqlite) | The agent's storage on a device: chats by message, runs, files, blobs, settings and the search index over one SQLite file (WAL, several processes), on the shared storage contract. |
| [`packages/agent-store-indexeddb-dart`](packages/agent-store-indexeddb-dart) | [`dudko_agent_store_indexeddb`](https://pub.dev/packages/dudko_agent_store_indexeddb)<br>[![pub](https://img.shields.io/pub/v/dudko_agent_store_indexeddb.svg)](https://pub.dev/packages/dudko_agent_store_indexeddb) | The same storage in a browser, for Dart on the web: one IndexedDB transaction per call, several tabs on one database (a chat two tabs save is merged), blobs in parts, change notices between tabs, on the shared storage contract. |

## Crate for Rust (published to crates.io)

| Path | Crate | What it is |
| --- | --- | --- |
| [`packages/agent-rust`](packages/agent-rust) | [`dudko-agent`](https://crates.io/crates/dudko-agent)<br>[![crates.io](https://img.shields.io/crates/v/dudko-agent.svg)](https://crates.io/crates/dudko-agent) [![docs.rs](https://img.shields.io/docsrs/dudko-agent)](https://docs.rs/dudko-agent) | The core ported to Rust (tokio, serde, no `unsafe`): the planning loop, the MCP client with OAuth, pipelines, persistence and resume, and behind cargo features the HTTP + SSE gateway (`gateway`, `gateway-postgres`), `run_js` on QuickJS (`sandbox`) and the storage ports in a SQLite file (`storage-sqlite`) or Postgres (`storage-postgres`). |

The ports keep the same config fields, event names and wire shapes as the TypeScript cores and are
held to them by [`packages/agent-protocol`](packages/agent-protocol)'s conformance scenarios.

## Apps, examples and tooling (private, never published)

| Path | What it is |
| --- | --- |
| [`apps/site`](apps/site) | [agent.dudko.dev](https://agent.dudko.dev): the landing page and the docs, generated from the packages' READMEs and `docs/` and the examples' READMEs, with the support chat on every page. |
| [`apps/app`](apps/app) | [The app](https://agent.dudko.dev/app/): an in-browser AI assistant on these packages - bring your own key, models picked for you, everything on the device. |
| [`apps/demo`](apps/demo) | [The demo](https://agent.dudko.dev/demo/) of the React package. |
| [`apps/chrome`](apps/chrome) | Agent by dudko.dev, the Chrome extension: the in-browser agent in the side panel with your own key, tools for the browser's tabs and windows, and for the pages you allow it on - it reads them (text and elements, pictures, DevTools), acts on them with your consent, works canvas apps (Flutter web) by pictures and real input, and can share what you look at with each message. On the [Chrome Web Store](https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll). |
| [`apps/app-flutter`](apps/app-flutter) | AI Agent by dudko.dev, the Flutter app on `dudko_agent_flutter` for Android, iOS, macOS, Linux, Windows and the web: the app's shell, providers and settings, models on the device, MCP servers, 33 languages. Built for the stores by hand (`flutter-release.yml`); its web build is a page of the site. [On the web](https://agent.dudko.dev/app-flutter/), on [Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent). |
| [`apps/studio`](apps/studio) | [Pipeline Studio](https://agent.dudko.dev/studio/): the front end of the pipelines executor - draw a pipeline, save versions, run it on your executor and watch every node live, retry a failed node, cancel a run. |
| [`apps/worker`](apps/worker) | The Cloudflare Worker of agent.dudko.dev: the public demo MCP server at `/mcp/demo`; every other path is the static site. |
| [`apps/app-sandbox`](apps/app-sandbox) | The Cloudflare Worker that serves the MCP Apps sandbox page on its own host. |
| [`apps/vscode`](apps/vscode) | Agent by dudko.dev for VS Code: the Node agent in the extension host, `<dd-agent-chat>` in a webview, bring your own key - it reads and changes your project with your consent, runs commands and tests, uses your MCP servers. On the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dudko-dev.dudko-agent). |
| [`examples`](examples) | [Deploying the Node agent](https://agent.dudko.dev/docs/deploy/): one process, or a swarm of workers behind one HTTP API on [Temporal + Postgres](examples/swarm), [Cloudflare](examples/swarm-cloudflare), [Google Cloud](examples/swarm-gcp) or [AWS](examples/swarm-aws), sharing [`examples/swarm-shared`](examples/swarm-shared). |
| [`examples/pipelines`](examples/pipelines) | [The pipelines executor](https://agent.dudko.dev/docs/deploy/pipelines/), a Cloudflare Worker (`agent-pipelines`) each person deploys with their own keys: versioned pipeline definitions, runs on a Durable Object per run and a Workflow per attempt with the core's graph engine, live events, retry of a failed node, cancel. |
| [`examples/support-cloudflare`](examples/support-cloudflare) | The support chat of agent.dudko.dev, as a Cloudflare Worker (`agent-support`): the Cloudflare swarm's runtime behind the swarm gateway's visitor auth, an agent that answers only about these libraries, sponsoring the project and contacting its author, with Turnstile, a classifier, exact limits and text only. [Docs](https://agent.dudko.dev/docs/deploy/support/) |
| [`packages/test-servers`](packages/test-servers) | Test servers for the packages' own tests: an enterprise IdP, an MCP authorization server and an MCP server, on loopback. |

## Working in the repo

Needs Node ≥ 22.6 and [pnpm](https://pnpm.io) 10 (`corepack enable`); the Dart, Flutter and Rust
projects need their own toolchains and run through `dart:*`, `flutter:*` and `rust:*` targets
(e.g. `pnpm nx run agent-rust:rust:test`), never through `pnpm check`. Tasks run through
[Nx](https://nx.dev), which orders them by the dependency graph (a package's `dist` is built
before what consumes it) and caches the results.

```bash
pnpm install

pnpm check                 # typecheck, format:check, build and test for everything
pnpm affected              # the same, only for what changed against main
pnpm test:e2e              # the React package's browser tests (Playwright over the built demo)
pnpm nx run app:test:e2e   # the app's browser tests (each package and app has its own test:e2e)

pnpm nx test @dudko.dev/agent-web          # one target of one package
pnpm nx run-many -t build -p demo          # the demo and everything it needs
pnpm --filter demo dev                     # the demo's dev server (build the library first)
pnpm nx build site                         # the whole site: landing page, docs and the demo
pnpm --filter site dev                     # the site's dev server
pnpm --filter @dudko.dev/agent start       # the Node agent's REPL from source
```

Packages depend on each other through `workspace:*`, so a change in the core is tested against
the React package and the demo in the same pull request.

## Releasing

Bump `version` in the `package.json` of the package(s) to publish, in a pull request of its own.
When CI has passed on `main`, the Release workflow publishes every package whose version is not on
npm yet (npm Trusted Publishing, with provenance), tags it `<package-dir>-v<version>` and creates a
GitHub release. The Node agent is published only after a smoke test against a real model. A
package that depends on another workspace package is held until that version is on npm, and until
its source has not changed since its release tag (bump both and the next run publishes the rest).
`@dudko.dev/agent-audio-native` is not one the workflow publishes: its
[MAINTAINERS.md](packages/agent-audio-native/MAINTAINERS.md#publishing) has the steps.
`node .github/scripts/release-plan.mjs --human` shows what the next run would publish.

The Dart packages and the Rust crate are released the same way - bump the version and add a
changelog entry in a pull request of its own:

- **pub.dev**: a merge that changes a package's `pubspec.yaml` lets `tag-pub-release.yml` tag
  `<package>-v<version>`, and `publish-pub.yml` publishes that one package through GitHub OIDC
  (the core first, the packages on it after). See
  [`packages/agent-dart/PUBLISHING.md`](packages/agent-dart/PUBLISHING.md).
- **crates.io**: a merge that changes `packages/agent-rust/Cargo.toml` lets `tag-crate-release.yml`
  tag `dudko-agent-v<version>`, and `publish-crate.yml` publishes it through crates.io's Trusted
  Publishing.
- **Stores**: the Chrome extension (`publish-chrome.yml`), the VS Code extension
  (`publish-vscode.yml`) and the Flutter app's store builds (`flutter-release.yml`) are run by hand
  from `main`.

## History

The first three packages were separate repositories (`dudko-dev/agent`, `dudko-dev/agent-web`,
`dudko-dev/agent-web-react`); their histories were merged in. To follow a file past the move:
`git log --follow -- packages/agent/src/runner.ts`.

## License

MIT © Siarhei Dudko
