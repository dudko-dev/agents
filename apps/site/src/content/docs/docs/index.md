---
title: Overview
description: What the dudko.dev agent packages are, how they relate and which one to start with - the Node, browser, Dart or Rust agent, or the chat for your stack.
editUrl: https://github.com/dudko-dev/agents/edit/main/apps/site/src/content/docs/docs/index.md
---

One planning loop, **plan → execute → replan → answer**, in agents for Node, the browser, Dart and
Rust, and the packages that put its chat on a page or in a Flutter app. The planner turns a request into ordered steps, the executor runs each step by
calling tools, the replanner decides after a step whether to continue, revise the plan or stop,
and the synthesizer writes the answer.

## Which package

| You are building | Start with | It gives you |
| --- | --- | --- |
| A server, a job or a CLI in Node | [`@dudko.dev/agent`](/docs/node/) | stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume, OpenTelemetry, a safe fetch, [session memory](/docs/node/capabilities/#session-memory), a [SQLite store](/docs/node/capabilities/#storing-chats-and-files-the-sqlite-store), [chat and file search](/docs/node/capabilities/#searching-files-and-past-chats) |
| Sound in a Node or Electron program that has no audio API of its own | [`@dudko.dev/agent-audio-native`](/docs/audio-native/) | the microphone as 16 kHz mono frames, PCM playback, echo cancellation and noise suppression, as a native module |
| An agent inside a web page, with no backend | [`@dudko.dev/agent-web`](/docs/browser/) | bring-your-own-key cloud models or local WebGPU models, an encrypted key vault, HTTP MCP, a virtual file system |
| A React app | [`@dudko.dev/agent-web-react`](/docs/react/) | the `useAgent` hook, a provider and a drop-in chat over the browser agent |
| A Vue 3 app | [`@dudko.dev/agent-web-vue`](/docs/vue/) | the `useAgent()` composable: the chat as Vue state, tied to your component |
| An Angular app | [`@dudko.dev/agent-web-angular`](/docs/angular/) | `injectAgent()`: the chat state as signals, plus its methods |
| A Svelte 4 or 5 app | [`@dudko.dev/agent-web-svelte`](/docs/svelte/) | `createAgent()`: the chat as a Svelte store, SSR-safe |
| A page on any stack, or none | [`@dudko.dev/agent-web-element`](/docs/element/) | `<dd-agent-chat>`: the whole chat as one web component, in its own Shadow DOM |
| A chat for another framework | [`@dudko.dev/agent-web-ui`](/docs/ui/) | the chat's logic with no framework: the state, a controller, labels in 33 languages, Markdown |
| Saved chats and files in a browser app | [`@dudko.dev/agent-store-indexeddb`](/docs/store-indexeddb/) | chats, runs, files, settings and the search index in one IndexedDB database, shared by several tabs |
| A server the chat UIs can talk to, in any language | [`@dudko.dev/agent-protocol`](/docs/protocol/) | the HTTP + SSE API and the storage contract, with conformance runners for yours |
| A Flutter app: Android, iOS, desktop or the web | [`dudko_agent_flutter`](/docs/flutter/) | the chat as Flutter widgets, over an agent on the device ([`dudko_agent`](/docs/dart/), the Dart port) or on a server |
| A Dart program, or an agent in your own Flutter UI | [`dudko_agent`](/docs/dart/) | the planning loop in pure Dart: your own key over HTTP, MCP over HTTP, files, consent, persistence, [storage](/docs/dart/store/) on [SQLite](/docs/dart/store-sqlite/) or [IndexedDB](/docs/dart/store-indexeddb/), [SQL tools](/docs/dart/sqlite/), a [JS sandbox](/docs/dart/quickjs/), [on-device models](/docs/flutter/llamadart/) |
| A service in Rust | [`dudko-agent`](/docs/rust/) | the planning loop on tokio, MCP, persistence and the call journal, an HTTP + SSE gateway the chat UIs connect to, [storage in SQLite](/docs/rust/#in-a-sqlite-file) or [Postgres](/docs/rust/#in-postgres), [search](/docs/rust/#search) |
| A pipeline editor on any page | [`<dd-pipeline-editor>`](/docs/element/#the-pipeline-editor-dd-pipeline-editor) | the canvas editor for graphs of agents as one web component; in React, [`PipelineEditor`](/docs/react/pipeline/) |

Not a library, but the same agent where you work:

| You want | Use | It gives you |
| --- | --- | --- |
| An agent in your editor | [VS Code extension](/docs/vscode/) ([Marketplace](https://marketplace.visualstudio.com/items?itemName=dudko-dev.dudko-agent)) | your own key, your project read, searched and changed with you - every change asked first |
| An agent in your browser | [Chrome extension](/docs/chrome/) ([Chrome Web Store](https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll)) | the app in Chrome's side panel, with tools for tabs and the pages you allow |
| An agent in a tab, nothing to install | [Agent App](/docs/app/) ([open it](/app/)) | your own keys, files, memory, MCP servers - all in the browser |
| An app on your computer or phone | [Desktop and Android app](/docs/desktop-and-mobile/) ([macOS, Windows, Linux](/download/), [Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent)) | the same assistant in a window of its own, your keys in the system's protected storage, models that run on the device |
| Pipelines of agents, drawn | [Pipeline Studio](/docs/studio/) ([open it](/studio/)) | a canvas of agents run in your browser or on [your own executor](/docs/deploy/pipelines/) |

The Node and the browser agent are siblings, not layers: neither depends on the other. They keep
the same config field names, event names and semantics, so what you learn in one applies to the
other. The chat packages are layers over the browser agent and have no agent logic of their own:
`agent-web-ui` holds what the chat shows, worked out with no framework, and the React, Vue,
Angular and Svelte packages and the web component are built on it.

The Dart and Rust agents are ports of the same loop: the same configuration names, events and
prompts. An agent on a server - the Node agent behind a gateway, or the Rust crate's own - speaks
one HTTP + SSE protocol, so the web chat (`<dd-agent-chat backend>`, React's `useRemoteAgent`) and
the Flutter chat (`RemoteAgentController`) connect to any of them.

## Install

```bash
npm install @dudko.dev/agent                                      # Node
npm install @dudko.dev/agent-web                                  # browser
npm install @dudko.dev/agent-web-react @dudko.dev/agent-web       # React
npm install @dudko.dev/agent-web-vue @dudko.dev/agent-web vue     # Vue
npm install @dudko.dev/agent-web-angular @dudko.dev/agent-web     # Angular
npm install @dudko.dev/agent-web-svelte @dudko.dev/agent-web      # Svelte
npm install @dudko.dev/agent-web-element @dudko.dev/agent-web     # a web component
npm install @dudko.dev/agent-store-indexeddb                      # storage in the browser
npm install @dudko.dev/agent-audio-native                         # microphone and speaker in Node
```

```bash
flutter pub add dudko_agent dudko_agent_flutter                    # Flutter
dart pub add dudko_agent                                           # Dart
cargo add dudko-agent --features gateway                           # Rust, with the gateway
```

Model providers are optional peer dependencies: install only the ones you use, for example
`@ai-sdk/openai` or `@ai-sdk/anthropic`.

## Where to read next

- **[Capabilities](/docs/browser/capabilities/)** — thinking, token limits, compaction, skills, tool
  consent, large MCP catalogues, subagents, steering a run, learning, web access, and the full
  event reference. Written for the browser agent; the Node agent's page covers the same ground
  for the server.
- **[Providers](/docs/browser/providers/)** — every model provider, and which ones a browser may
  call directly.
- **[Security](/docs/browser/security/)** — what the key vault, the web fetch tool and the learning
  notebook protect, and what they do not.
- **[Deploy](/docs/deploy/)** — running the Node agent for many conversations: one process, or a
  swarm of workers behind one HTTP API on Temporal and Postgres, on Cloudflare, on Google Cloud or
  on AWS - and [a public chat for your own site](/docs/deploy/support/) built on the Cloudflare one.
- **[Chat components](/docs/react/chat/)** — the drop-in chat and every part of it. The web
  component is the same chat for a page without React.
- **[Configure the chat](/docs/element/#chat-configurator)** — switch its parts, its look and the
  agent's features on a live chat (a scripted run, no key) and copy the code for React, plain HTML,
  Vue, Angular or Svelte. Each of those pages has it, with its own code first.
- **[Styling the chat](/docs/styling/)** — make the chat look like your product: tokens,
  light and dark palettes, type, skins, motion, parts and words - in React, the web component or
  your own UI.
- **[Live demo](/demo/)** — the React package running in your browser, with your own key or a
  local model.

## Status

The agent and chat packages on npm are at 1.x and follow semantic versioning: a breaking change to
a public API comes with a new major version. `@dudko.dev/agent-store-indexeddb`,
`@dudko.dev/agent-protocol`, `@dudko.dev/agent-audio-native`, the Dart packages and the Rust crate
are at 0.x: their public API may still change. All of them are MIT licensed and developed in one
repository, [`dudko-dev/agents`](https://github.com/dudko-dev/agents).
