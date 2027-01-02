# @dudko.dev/agent-web-element

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-element.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-element)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-web-element.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-element)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-element.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-web-element)](https://github.com/dudko-dev/agents/commits/main/packages/agent-web-element)
[![release](https://img.shields.io/github/v/release/dudko-dev/agents.svg?filter=agent-web-element-v*&label=release)](https://github.com/dudko-dev/agents/releases)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/element/) · [styling](https://agent.dudko.dev/docs/styling/) · [chat components](https://agent.dudko.dev/docs/react/chat/) · [live demo](https://agent.dudko.dev/demo/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-element)

**Try it:** [the live demo](https://agent.dudko.dev/demo/) (the same chat, with your own key) · [the app](https://agent.dudko.dev/app/) - a whole assistant built on this chat · [Pipeline Studio](https://agent.dudko.dev/studio/) - the pipeline editor

![<dd-agent-chat theme="dark"> after a run: a plan of two steps, a tool call that reads a file of the workspace, an answer with a table](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-element/docs/media/chat-dark.png)

The chat of [`@dudko.dev/agent-web-react`](https://www.npmjs.com/package/@dudko.dev/agent-web-react)
as a standard **web component**. A site on Vue, Angular, Svelte, Solid, Astro or plain HTML gets
the same chat with one tag:

```html
<dd-agent-chat lang="ru" chat-title="Support"></dd-agent-chat>
```

It is not a second chat. The element mounts the React package's `<AgentProvider>` and `<AgentChat>`
inside a custom element: the same transcript, streamed answers in Markdown, tool calls and their
cost, consent prompts, the model's and a server's questions, saved chats, the workspace, MCP Apps,
voice, 33 languages. React is inside the element; your page needs none. The agent itself is
[`@dudko.dev/agent-web`](https://www.npmjs.com/package/@dudko.dev/agent-web), the in-browser LLM
agent: your page picks its version and its model providers.

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| **[`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/)** (this package) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| [`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Install

```bash
npm install @dudko.dev/agent-web-element @dudko.dev/agent-web
# and the model providers you use, e.g.
npm install @ai-sdk/google
```

```ts
import '@dudko.dev/agent-web-element' // defines <dd-agent-chat>
```

That import also puts the chat's stylesheet into the document. Nothing else to load.

### Without a bundler

`dist/browser/agent-web-element.js` is the element for a `<script type="module">` (a CDN or a
download): React, the React package and the UI package are in it; the core is not - map it with an
import map, to the core's own browser build, the same URL your page imports it from (one core on
the page; with `backend` only, the core is never loaded and the map needs no entry for it):

```html
<script type="importmap">
  {
    "imports": {
      "@dudko.dev/agent-web": "https://cdn.jsdelivr.net/npm/@dudko.dev/agent-web/dist/agent-web.js",
      "@ai-sdk/google": "https://cdn.jsdelivr.net/npm/@ai-sdk/google/+esm"
    }
  }
</script>
<script type="module" src="https://cdn.jsdelivr.net/npm/@dudko.dev/agent-web-element/dist/browser/agent-web-element.js"></script>

<dd-agent-chat id="chat" chat-title="Assistant" style="height: 600px"></dd-agent-chat>

<script type="module">
  import { VaultCredentialStore } from '@dudko.dev/agent-web'

  const credentials = new VaultCredentialStore() // keys encrypted at rest, in IndexedDB
  // once, e.g. from a settings form: await credentials.setApiKey('google', key)

  const chat = document.getElementById('chat')
  chat.config = {
    model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
    credentials,
  }
  chat.addEventListener('dd-agent-run-end', (e) => console.log(e.detail.result?.final))
</script>
```

A language's labels (`lang`) are a file beside `agent-web-element.js`, fetched when asked for.

Sizes (gzip at the default level): `dist/browser/agent-web-element.js` is about **667 KiB
minified, 197 KiB gzip** (React and react-dom are about 67 KiB gzip of it, the chat's stylesheet 17 KiB); one chunk
beside it (5 KiB gzip: what turns a language into labels) loads with it; a language is 5-8 KiB gzip
(a variant, `es-419` say, also its base), fetched only when asked for. The npm build
(`dist/index.js` and its chunk: React, react-dom and the React package, not minified - your bundler
minifies) is 1.2 MiB, 226 KiB gzip; `@dudko.dev/agent-web-ui` is imported, not in it. Neither build
imports the core statically: the only import of `@dudko.dev/agent-web` is the ui package's dynamic
one, taken when an agent is built in the page. So a chat with `backend` fetches **nothing of the
core** - these 197 KiB gzip (plus a language, if asked for) are the whole chat, and the import map
needs no entry for the core. The core's own browser build (`dist/agent-web.js`), fetched only for
an agent in the page, is 361 KiB gzip more.

## How a page uses it

### Plain HTML

As above: the tag, then `config` set from a script. **Until `config` is set the element draws
nothing.**

### Vue

Tell Vue the tag is not one of its components, and give objects as properties (`.prop`):

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'dd-agent-chat' } } })
```

```vue
<script setup lang="ts">
import '@dudko.dev/agent-web-element'
import { config } from './agent' // { model, credentials, tools, … }
const onEnd = (e: CustomEvent) => console.log(e.detail.result?.final)
</script>

<template>
  <dd-agent-chat :config.prop="config" lang="de" chat-title="Hilfe" @dd-agent-run-end="onEnd" />
</template>
```

### Angular

```ts
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core'
import '@dudko.dev/agent-web-element'
import { config } from './agent'

@Component({
  selector: 'app-help',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<dd-agent-chat [config]="config" lang="fr" (dd-agent-run-end)="onEnd($event)"></dd-agent-chat>`,
})
export class HelpComponent {
  config = config
  onEnd(e: Event) {
    console.log((e as CustomEvent).detail.result?.final)
  }
}
```

### Svelte

```svelte
<script>
  import '@dudko.dev/agent-web-element'
  import { config } from './agent'
</script>

<dd-agent-chat {config} lang="es" on:dd-agent-run-end={(e) => console.log(e.detail.result?.final)} />
```

(Svelte sets a property when the element has one of that name, as `config` is. Svelte 5:
`ondd-agent-run-end={…}`.)

Solid (`<dd-agent-chat prop:config={config} on:dd-agent-run-end={…} />`) and Astro (the tag in the
markup, `config` set in a `<script>`) work the same way. On a server (SSR) the import defines
nothing; the element comes alive in the browser.

## Properties

Objects and functions are given as **properties**. Setting one re-renders the chat; only a NEW
`config` object builds a new agent (setting the same object again changes nothing).

<!-- chat-configurator: element -->

**Presets.** Seven complete looks - Graphite, Paper, Liquid glass, Frost, Terminal, High contrast,
Orchid - each a theme, a skin and a block of `--awr-*` tokens to copy: see
[Presets](https://agent.dudko.dev/docs/styling/#presets) (and Design → Presets in the configurator).

| Property | What it is |
| --- | --- |
| `config` | What `createAgent` of `@dudko.dev/agent-web` takes: `model`, `credentials`, `tools`, `memory`, `toolApproval`, `askUser`, `learning`, … (`BrowserAgentConfig`). Required - unless `backend` is set (an agent on a server: then not used). A new object = a new agent; the conversation on screen starts over |
| `backend` | An agent on a SERVER instead of one built in the page: the swarm gateway's base URL (`http(s)`, absolute or relative to the page; also the attribute). No `config`, no model, no key in the page - see [An agent on a server](#an-agent-on-a-server-backend) |
| `backendHeaders` | Headers for every request to the gateway: an object, or a function called before each request (`async () => ({ authorization: 'Bearer ' + await visitorToken() })`). A property only - a token never goes in the markup |
| `backendFetch` | The `fetch` the chat reaches the gateway with (default the page's own): a function with `fetch`'s signature that carries each request another way - a VS Code webview's `postMessage` to its extension host (`apps/vscode` in the monorepo does), a worker, a test double. It gets the full URL under `backend` and answers a `Response` (the events as a streamed `text/event-stream` body). A property only |
| `backendCredentials` | `fetch`'s `credentials` for the gateway: `'include'` (a cookie sent cross-site - an anonymous visitor cookie), `'same-origin'` (default), `'omit'` (also the attribute `backend-credentials`) |
| `voice` | Voice in the chat, a property only: `{ turns, conversation }`. `turns` is voice turn by turn - the React package's `useVoiceTurns` options that are data (`engines`, `bargeIn`, `limits`, `onSetUp`, `onSettings`, `show*`, `labels`…) and `create(choice, chat)`, which makes the mode inside the person's tap: `createVoiceTurns({ chat, ...choice, input, transcribe, synthesize })` of `@dudko.dev/agent-web-ui/voice-session`, on your microphone, speech to text and voice. Without `create` the button opens the dialog that says voice is not set up. `conversation` is a conversation by voice - `useVoiceChat`'s `ways`, `limits`, `confirm`, `microphoneHelp`, `buttonPlace`, `disabled` and `create(choice, chat)` returning `createVoiceChat({ chat, transport })`. Both run on the chat's own controller, with `backend` too (a message box that is `textOnly` - the default with `backend` - shows no waveform button: set `textOnly` to `false`). The code is loaded when the property is first set |
| `session` | The gateway session: set it to continue one (its transcript is replayed); read it for the current one (the first message starts a session; `dd-agent-session` tells every change) |
| `chat` | Saved chats (in this browser, without `backend`): set it to open that saved chat - one not saved here is said in words ("This chat is not on this device") and nothing is created; read it for the chat shown (`undefined`: a new chat, not saved yet; `dd-agent-chat-change` tells every change). Only a chat id is taken (a lower-case UUID, or the `chat-…` of earlier versions); anything else is ignored. Also the attribute. See [Link a conversation to your page's address](#link-a-conversation-to-your-pages-address) |
| `sessionPersist` | Where `session-storage` keeps the session's id: `'tab'` (default: `sessionStorage`, each tab its own conversation) or `'browser'` (`localStorage`: every tab of the site on one conversation, followed across tabs without a reload - see [One conversation in every tab](#one-conversation-in-every-tab-session-persistbrowser)). Also the attribute `session-persist` |
| `textOnly` | A text-only chat: no "+", no paste or drop of files and images, no dictation, no voice. Default: `true` with `backend`, else `false` (also the attribute `text-only`) |
| `pageContext` | What the person is looking at, read when a message is sent and passed with it - every collector OFF unless switched on: `{ collect: { path: true, title: true, selection: true, focus: { includeValues: true }, geolocation: { precision: 2 } }, extra: () => ({ … }), include, exclude, maxChars }` (the React package's [docs/chat.md](../agent-web-react/docs/chat.md#page-context-what-the-person-is-looking-at) lists the collectors). The focus and the selection are read OUTSIDE the chat; a password / hidden / card / one-time-code field's value never. With `backend` it goes to the server as the message's `context` (the gateway keeps only its `contextKeys`). Wins over the attribute `page-context`. `options.showPageContext: false` hides the "Sharing: …" chip |
| `thinking` | The thinking level of the NEXT run (also the attribute): `'auto'` (default: nothing sent, the agent's config decides), `'off'` (explicitly no thinking), `'low'`, `'medium'`, `'high'`, `'xhigh'`, `'max'`. Read it for the level now (the person may have changed it in the chip: `dd-agent-thinking-change`); setting it changes it without that event. A level not offered, or unknown, is ignored with a warning. Works with `backend` too (the message's `thinking`) |
| `thinkingLevels` | The levels offered, as an array (also the attribute `thinking-levels`); default all seven. Set it (or the attribute) on a live chat when the model or provider changes: the chip offers the new levels at once - nothing remounted or reconnected, the person's draft and the conversation stay, local and `backend` alike; a level no longer offered becomes `'auto'` (nothing sent until the next message). Offer a model only its own levels: the AI SDK maps one a model lacks to the nearest it has, with a warning, but a model it does not know (an OpenAI-compatible server) gets it as it is and may refuse it. `options.showThinking: true` draws the chip (off by default) |
| `backgroundRuns` | A chat goes on answering after another one is opened: `true`, or `{ maxRuns }` (default 3); off by default, and with `backend`. Also the attribute `background-runs`; the property wins, then the attribute, then `agentOptions`. The list marks each chat, a message over the limit stays in the box with a notice (no `dd-agent-message`), each run's end is told once by `dd-agent-run-end`, "Stop all" stops every chat ([Several chats at once](../agent-web-react/docs/chat.md#several-chats-at-once)). Taken live |
| `agentOptions` | `useAgent`'s options: `maxEvents`, `approvals`, `questions`, `followUp`, `watch`, `appToolGrants`, `backgroundRuns`, and for an agent in the page `onRunEvent(event, run)` / `onRunEnd(run, outcome)` - each event with the run it is of (`runId`, `sessionId`), and that run's end (with `backend` they are not called). Read when the agent is built |
| `labels` | Any of the chat's words (`AgentLabelsOverride`), over the language's |
| `lang` | The language of the labels (also the attribute): one of 33 (`loadAgentLabels` of `@dudko.dev/agent-web-ui/locales`; the nearest one, English for an unknown tag). Until a language has loaded the element draws nothing, so no English flashes first |
| `theme` | `'auto'` (the device's scheme), `'light'`, `'dark'` |
| `motion` | How the chat moves: `'auto'` (default: soft transitions - panels slide, menus and cards ease in, disclosures open by height; a short fade with no movement when the device asks for reduced motion), `'reduced'` (that fade always), `'none'` (nothing moves). The `--awr-motion-*` tokens tune it |
| `skin` | The chat's look as a whole, switched at run time: `'default'` (the look it always had), `'glass'` (liquid glass: translucent, blurred surfaces over a soft backdrop; opaque where the device asks for less transparency or more contrast), or a name of your own - its tokens set on the element, `dd-agent-chat[skin='paper'] { --awr-bg: … }` (the ui package's README, "Skins"). The `--awr-glass-*` tokens tune glass |
| `preset` | A whole look in one word: `'graphite'`, `'paper'`, `'liquid'`, `'frost'`, `'terminal'`, `'contrast'`, `'orchid'` - the preset's `--awr-*` tokens, and its `theme` and `skin` unless those are set. A base to tweak: `theme` / `skin` set win over the preset's, and your own `--awr-*` on the element (`dd-agent-chat { --awr-accent: … }`, or its `style`) win over its tokens. Switched at run time; `undefined` gives the attribute back ([Presets](https://agent.dudko.dev/docs/styling/#presets)) |
| `chatTitle` | The title (text) |
| `placeholder` | The message box's placeholder (text) |
| `markdown` | Answers and `.md` files as Markdown - **true by default** (the React package's `markdownContent` / `markdownFileContent`); `false` draws them as plain text |
| `linkHosts` | The hosts an answer may link to (`['example.com', 'github.com/your-org']`: a host, or a host and a path prefix): any other link is drawn as its words and its address, as text. Unset (default): every safe link is a link. A malformed entry keeps no link at all |
| `emptyState` | What shows before the first message: text, or a DOM node of yours (the `empty` slot wins) |
| `history` | Saved chats: `true` (default: IndexedDB, the Chats panel), `false`, or a `ChatHistoryStore` (exported here: `new ChatHistoryStore({ dbName })`) - or any `ChatRecordStore` of your own (the interface is exported too). Every element on a page with `true` shares one store - give each its own to keep their lists apart |
| `files` | The workspace: the core's `VirtualFileSystem` (the Files panel, file chips, attachments). Give the agent `createFileTools(files)` to work in it |
| `composer` | `false` hides the message box; an object gives its options: `commands`, `builtinCommands`, `onNewChat` and `newChatDisabled` (what `/new` does in a page that keeps chats of its own: with `history` the element's own New chat already), `skillCommands`, `showCommands` (the "/" button; it also goes when there are no commands), `model`, `thinking`, `attachments`, `convertFile`, `speech`, `longText`, `steering`, `showTimer`, `showAgents`, `showApprovalMode`, `draft`, `disabled`, `textOnly`, `dropZone` (`'self'` / `'window'`), … (`COMPOSER_OPTION_KEYS`) |
| `options` | The other `<AgentChat>` props that are data: `show*` switches (`showChatSearch` and `showFileSearch`: the search fields of the chats and Files panels, on by default, each off on its own; `showChatActivity`, `showCardChat`, `showStopAll`, `showRunRefusal` for several chats), `confirmDeleteAnswering`, `chatSearch`, `fileSearch` (a search of your own), `stoppableSubagents`, `activityOpen`, `htmlPreview`, `narrowWidth`, `defaultHistoryOpen`, `defaultFilesOpen`, `showFilesPanel` (the Files panel and its button; off, the answers still read `files` for their pictures and file chips), `showFilesMenu`, `showFilesNote`, `fileFolders`, `openFolders`, `onOpenFoldersChange`, `resizableHistory`, `resizableFiles`, `historyWidth`, `filesWidth`, `onHistoryWidthChange`, `onFilesWidthChange` (keep the widths a person drags the panels to), `readAloud`, `imageViewer`, `classNames`, `className`, `mcpApps`, `appSandbox`, `appFullscreen`, `appDownloads`, `appSampling`, `appsCollapsed`, `appPanel`, `onAppPanel`, `elicitations`, `onElicitationAnswer`, `textOnly`, `allowRemember`, `showChatNotHere` (the words for a `chat` that is not saved here), `hostSettings` with `showHostChanges` ([the assistant changes your app](#the-assistant-changes-your-app)) (`CHAT_OPTION_KEYS`). Any other key is ignored, with a warning in the console |
| `renderToolCard` | `(call, message) => Node \| string \| null`: a tool call as a card in the answer (a NEW node each call; a string is drawn as text, never as HTML; `null` for the calls you do not draw) |

Read-only: `agent` (the core's `Agent`, once built), `status` (`'idle'` \| `'initializing'` \|
`'ready'` \| `'running'` \| `'error'`). Methods: `run(goal, options?)` (as if the person sent it;
resolves with the core's `RunResult`, or `undefined` when not ready or already running), `stop()`
(the chat on screen), `stopAll()` and `stopChat(sessionId)` (every chat / one, shown or not),
`runRefusal(of?)` (why a limit of `backgroundRuns` would refuse a run now; ask before you clear a
box of your own),
`reset()` (clears the view and the agent's memory of the conversation; with saved chats it does not
start a new one - the next message is saved into the chat that was shown. A person starts a new
chat with New chat or `/new`).

With several chats at once, deleting a chat that is being answered asks with `window.confirm`. A
page that runs in a sandboxed `<iframe>` without `allow-modals` gets `false` with nothing shown, so
the delete does nothing there: give your own question as
`el.options = { confirmDeleteAnswering: (chat) => myConfirm(chat.title) }` (a boolean, or a promise
of one).

## Attributes

For plain HTML, strings only. A property of the same meaning wins over its attribute.

| Attribute | |
| --- | --- |
| `chat-title` | The title. `title` works too - but it is also the browser's tooltip over the whole element |
| `lang` | The language of the labels |
| `theme` / `data-awr-theme` | `auto` \| `light` \| `dark` (anything else is `auto`) |
| `motion` / `data-awr-motion` | `auto` \| `reduced` \| `none` (anything else is `auto`) |
| `skin` / `data-awr-skin` | `default` \| `glass` \| a name of your own (letters, digits, dashes; anything else is `default`) |
| `preset` | `graphite` \| `paper` \| `liquid` \| `frost` \| `terminal` \| `contrast` \| `orchid` (any case; anything else is no preset, with a warning): `<dd-agent-chat preset="paper">`. Set, changed or removed at run time; `theme` / `skin` and your own `--awr-*` win over it |
| `placeholder` | The message box's placeholder |
| `markdown` | `markdown="off"` (or `false`, `no`, `0`) draws answers as plain text |
| `link-hosts` | The same list, separated by blanks or commas: `link-hosts="example.com github.com/your-org"` |
| `backend` | The gateway's base URL of an agent on a server (`backend="/agent"`): no `config` needed - see [An agent on a server](#an-agent-on-a-server-backend) |
| `backend-credentials` | `include` \| `same-origin` \| `omit`: `include` sends a cookie with every request to the gateway (an anonymous visitor cookie) |
| `session` | A gateway session to continue (`[A-Za-z0-9_-]{1,64}`) |
| `session-storage` | A key: the session's id is kept under it (in `sessionStorage`, or `localStorage` with `session-persist="browser"`), so a reload continues the conversation (its transcript replayed) |
| `session-persist` | `tab` (default) \| `browser`: where `session-storage` keeps the id - this tab only, or every tab of the site (one conversation, followed across tabs) |
| `chat` | A saved chat to open (a lower-case UUID or `chat-…`; anything else is ignored) - see the property |
| `text-only` | `text-only` (or `on`) / `text-only="off"`: a text-only chat, or not (default: on with `backend`) |
| `page-context` | The collectors to switch on, by name, separated by spaces: `page-context="path title selection"` (`url`, `path`, `title`, `language`, `referrer`, `focus`, `selection`, `geolocation`, `viewport`, `scroll`, `headings`, `time`, `colorScheme`, `device`; an unknown name is left out with a warning). A field's value is never switched on from the markup - that is the property's `focus: { includeValues: true }` |
| `thinking` | `auto` \| `off` \| `low` \| `medium` \| `high` \| `xhigh` \| `max`: the next run's thinking level (anything else is ignored, with a warning) |
| `thinking-levels` | The levels offered, separated by blanks or commas: `thinking-levels="auto off low high"` (unknown names left out; none known = all). Changed on a live chat: offered at once, nothing remounted. The chip itself is `options.showThinking` |
| `light-dom` | Draw this element's chat in the page's DOM instead of a shadow root (read once, when the element is first put on the page) - see "Shadow DOM, or the light DOM" |

## Slots

Put elements of yours in the chat with `slot`:

```html
<dd-agent-chat>
  <div slot="empty"><p>Ask me about your orders.</p></div>
  <button slot="header-end" type="button" onclick="openHelp()">Help</button>
</dd-agent-chat>
```

| Slot | Where |
| --- | --- |
| `empty` | Before the first message |
| `header` | Replaces the whole header |
| `header-start`, `header-end` | In the header, before the title / after the usage |
| `before-messages`, `after-messages` | In the transcript, above / below the messages |
| `footer-start` | Above the message box |
| `sidebar` | Under the chat list in the Chats panel |

In a shadow root (the default) these are real `<slot>`s: your nodes stay children of the element,
where you put them, and the browser shows them in the chat. Your page's CSS styles them (they are
yours), and a framework may add, remove or replace them as it likes.

In the light DOM (`light-dom`) the element MOVES your nodes into the chat (they are the same
objects; your listeners stay) and back when it is removed. Keep a slot's element itself in place
there - change what is inside it - since a framework that removes or replaces the slotted element
directly will not find it where it put it.

**What is customisable:** the words (`labels`, `lang`), the theme and the `--awr-*` tokens (below),
which parts show (`options`' `show*`), the composer's options, the places above, the empty state,
tool cards, Markdown on or off. **What is not:** the React package's render props (`renderMessage`,
`renderContent`, `renderApproval`, …), `components` and `slots` - they take React nodes, which a
page without React cannot give. For a chat drawn your own way, use `@dudko.dev/agent-web-react` (or
build on `@dudko.dev/agent-web-ui`).

## The assistant changes your app

Give the agent the tools of the core's `createHostSettings` and give the chat the same object: each
change the assistant makes is then a line under the answer, with what changed and "Undo". Every
change is asked on a consent card first. What you may declare, and what you must not, is in the
[React package's guide](../agent-web-react/docs/chat.md#the-assistant-changes-your-app-with-consent-every-time).

```js
import { createHostSettings } from '@dudko.dev/agent-web/host-settings'

const appSettings = createHostSettings(declaration)
el.config = { model, tools: { ...appSettings.tools } }
el.options = { hostSettings: appSettings } // showHostChanges: false hides the lines
```

## Events

Every event is a `CustomEvent` that bubbles and is `composed` (a listener on the element, on any
ancestor, or across your own shadow roots hears it). Names are also `AGENT_EVENTS`.

| Event | `detail` |
| --- | --- |
| `dd-agent-ready` | `{ agent }` - the agent was built (again after a new `config`); with `backend` once, `agent` undefined (it is on the server) |
| `dd-agent-message` | `{ text, attachments, steering }` - the person sent a message (`attachments`: the files' names; `steering`: said to a run under way) |
| `dd-agent-run-start` | `{ goal, runId? }` |
| `dd-agent-run-end` | `{ result?, stopped, error? }` - `result` is the core's `RunResult` (`result.final` is the answer); a run the chat started itself (its "Send now" of undelivered messages) ends without `result` |
| `dd-agent-error` | `{ error, phase, code? }` - `phase: 'build'` when the agent could not be built from `config` |
| `dd-agent-approval-requested` | `{ id, name, input, readOnly, app?, skill?, subagent?, site?, siteWrite? }` - a tool call (or a server's skill, an app's call, a site `web_fetch` asks to read: `site: { host, url }`, or a change to a site with access set up: `siteWrite: { method, url, host, body?, contentType?, headers }` with header names only; name these and not `input`) waits for the person's consent. The person answers in the chat; the element has no way to answer for them |
| `dd-agent-event` | `{ event }` - every event of the core, as it comes |
| `dd-agent-tool-result` | `{ tool, callId, ok, output, live }` - a tool call of the agent ended (its name, its result - or the error when `ok` is false). `live`: a call of a run started from THIS element, as it happens; with `backend`, false for the calls of the session's replay (a reload, `session` set) and of a turn another tab or client started - so a page acts on what its visitor's own message caused once, not again on every reload. `callId`: with `backend` the event's cursor on the gateway's stream, else a number the element counts; act on one id once. A helper's calls are not told |
| `dd-agent-session` | `{ sessionId }` - with `backend`: the gateway session changed (started by the first message; `undefined` when the gateway no longer knew it, or after `reset()`; with `session-persist="browser"` also when another tab started or dropped one and this element followed) |
| `dd-agent-thinking-change` | `{ thinking }` - the person picked another thinking level in the chip (or with `/think`): the level the next run asks for. Not told for a level the page set itself (`thinking`) |
| `dd-agent-chat-change` | `{ chatId, cause }` - saved chats (no `backend`): the saved chat shown changed. `cause`: `pick` (a chat picked in the list), `new` (New chat; `chatId` `undefined` - not saved yet), `delete` (the open chat deleted), `saved` (a new chat's first save), `latest` (the latest opened at the start), `not-here` (what is shown instead of a `chat` not saved here), `other`. Not told for what `chat` itself asked |

## Link a conversation to your page's address

The element never changes your page's address. Your page can keep the open chat in it, opt-in:
set `chat` from the address, and write the address on `dd-agent-chat-change`. Use the fragment,
`#chat=<id>` - a fragment is not sent to your server, so it is in no server log and in no
`Referer` sent to other sites. `chatIdOfFragment` reads it (checked: anything that is not a chat id
names nothing) and `chatFragment` writes it:

```html
<dd-agent-chat id="chat"></dd-agent-chat>
<script type="module">
  import { chatIdOfFragment, chatFragment } from '@dudko.dev/agent-web-element'
  const el = document.getElementById('chat')
  el.chat = chatIdOfFragment(location.hash)
  el.addEventListener('dd-agent-chat-change', ({ detail: { chatId, cause } }) => {
    const url = location.pathname + location.search + chatFragment(chatId)
    // A new history entry for the person's own move, the same entry for the rest.
    if (cause === 'pick' || cause === 'new') history.pushState(null, '', url)
    else history.replaceState(null, '', url)
  })
  addEventListener('popstate', () => (el.chat = chatIdOfFragment(location.hash))) // Back / Forward
</script>
```

Set the `chat` PROPERTY from the address (the attribute works for the first value; an attribute
set again to the value it has is no change). A path (`/chat/<id>`) or a query (`?chat=<id>`) work
the same way, but both are sent to your server with every load and land in its logs (a query in
`Referer` too): keep to the fragment unless your routes need the path.

What a link opens: saved chats are kept in THIS browser (IndexedDB) only. Opened in another
browser, on another device or by another person, a link opens nothing - the chat says "This chat
is not on this device" and starts a new chat; nothing is read from anywhere else, and the link gives
nobody access to anything.

With `backend` the conversation is the gateway's session (`session`, `dd-agent-session`), and
isolation is the GATEWAY's: its auth (a visitor token in `backendHeaders`, a cookie with
`backend-credentials="include"`, a bearer, its `admit` hook) decides whose session it is. Behind a
gateway WITHOUT auth the session id IS the capability to read and continue that conversation:
never put it in an address then. The Temporal swarm cannot tie a session to its visitor (it has no
owner check - agent-protocol's
[known gaps](https://github.com/dudko-dev/agents/tree/main/packages/agent-protocol#known-gaps)):
whoever has the id reaches the session, so keep its session ids out of addresses.

## An agent on a server: `backend`

The element can talk to an agent that runs on a SERVER - the swarm's gateway
([`examples/swarm`](https://github.com/dudko-dev/agents/tree/main/examples/swarm): Temporal +
Postgres, Cloudflare, Google Cloud or AWS, one HTTP API) - instead of building one in the page.
Nothing of the agent is in the browser: no model, no key, no tool. A support widget on a public
site:

```html
<dd-agent-chat id="support" chat-title="Support" session-storage="support-chat"></dd-agent-chat>
<script type="module">
  const chat = document.getElementById('support')
  // A signed visitor token from your site, sent with every request (or backend-credentials="include"
  // for a cookie). Set it before `backend`: the first request may go at once.
  chat.backendHeaders = async () => ({ authorization: `Bearer ${await visitorToken()}` })
  chat.backend = 'https://support.example.com/agent'
</script>
```

It is the React package's `useRemoteAgent` (the ui package's `createRemoteAgentController`): the
first message starts a session (`POST /sessions`), the next ones go to it, each turn streams in
from `GET /sessions/:id/events` (SSE; a dropped stream is opened again with `Last-Event-ID` -
nothing missed, nothing twice), Stop is `POST /sessions/:id/stop`. A call the server's policy asks
about shows its consent card; **Allow once** / **Deny** are posted to
`POST /sessions/:id/answers/:requestId`, and so is the answer to a question the model asks (its
card, as in a local chat). A message typed while a turn runs goes INTO that turn (`steer: true`),
as a local chat's does. The element refuses a gateway of another major protocol version
(`agent-protocol-version`), in words. With `session-storage` (or your own `session` and
`dd-agent-session`) a reload continues the conversation: its stream is replayed.

### One conversation in every tab: `session-persist="browser"`

By default `session-storage` keeps the id in `sessionStorage`: each tab has its own conversation.
When the visitor's identity is the same in every tab (a cookie of the gateway's host, a token
of your site), `session-persist="browser"` keeps it in `localStorage` instead, and the element
follows it across tabs: a session another tab starts, or another tab's new chat (`reset()` - the
key removed), switches this element to that session (its transcript replayed) or to none, at
once, without a reload; `dd-agent-session` tells the page each switch, as it tells a change of
its own. Two tabs then show the same conversation, and a message from either goes to it. Storage
that cannot be used (a private window, a sandboxed frame) is skipped: the chat works, nothing is
kept.

```html
<dd-agent-chat backend="https://support.example.com/agent" backend-credentials="include"
  session-storage="support-chat" session-persist="browser"></dd-agent-chat>
```

With `backend` the chat is, unless you say otherwise: **text only** (`text-only="off"` or
`options.textOnly: false` gives the "+" back - but a server agent takes text only), **no saved
chats** (`history`; the conversation is the server's session), **no consent-mode chip** and **no
context meter** (the server's settings), **no "Always allow"** (on a server every call is decided
on its own). `agent` is `undefined`; `run(text)`, `stop()` and `reset()` (a new session with the
next message) work as on a local agent. Nothing of the in-browser agent is loaded either: the element
imports the core only to build an agent in the page (a dynamic import, never taken with `backend`),
so your bundler leaves the core, the AI SDK and zod in a chunk the page never fetches - and without
a bundler, the import map needs no entry for `@dudko.dev/agent-web`. The support chat of
agent.dudko.dev is this: 182 KiB gzip on its first open, React and the chat. The gateway's CORS must allow your page's origin
(`CORS_ORIGINS`). Details: the React package's
[docs/chat.md](https://agent.dudko.dev/docs/react/chat/#an-agent-on-a-server-the-swarms-gateway).

## Shadow DOM, or the light DOM

By default the chat is drawn in an **open shadow root** of the element. Your page's CSS does not
reach into it - tag rules, class and id rules, `!important` alike - and the chat's CSS does not
reach out. The chat's stylesheet is adopted by the shadow root (no `<style>` element, so a page with
a strict `style-src` needs no `'unsafe-inline'` for it). A page with `* { all: revert }`,
`button { … }`, `svg { … }`, a body font and letter spacing, AND rules with classes, ids and
attributes that name the chat's own parts, all `!important`, leaves every part's box and look as
they are on a page with no CSS.

What still crosses, as with any element: inherited properties (the chat's root sets the text ones
it does not set itself, so your `body { letter-spacing: 2px }` stays outside), the `--awr-*` theme
tokens you set ON THE ELEMENT (below), and the element's own box - it is your page's element, so
your rules on it apply. A page-wide `* { all: revert }` matches the element too and makes it inline;
say `dd-agent-chat { display: block }` on such a page.

The element is a block, 560 px tall unless you size it (any rule of yours on the element wins):

```css
dd-agent-chat { height: 100%; }
dd-agent-chat { --awr-accent: #0a7; --awr-radius: 4px; } /* the theme tokens, on the element */
```

`theme` / `data-awr-theme` and the `theme` property pick the scheme; a token you set wins over the
scheme's. Every token, a palette for light and dark, skins and motion:
[Styling the chat](../agent-web-ui/docs/styling.md). Events leave the shadow root (`composed`), and from the page a click in the chat comes
from the element, as with any element that has a shadow root.

The chat of `@dudko.dev/agent-web-react` reads the focus, the element under a point and an event's
target from the root it lives in, so everything works the same inside a shadow root: its menus, the
consent prompts, the armed "Allow" buttons of MCP Apps (they count a press only when nothing covers
them - asked of the whole page, through shadow roots), the full-screen gesture of an app, the image
viewer's and the file dialog's focus traps, the side panels on a phone.

### The light DOM: `light-dom`, or `{ shadow: false }`

```html
<dd-agent-chat light-dom></dd-agent-chat>
```

```ts
import { defineAgentChat } from '@dudko.dev/agent-web-element/element'
defineAgentChat('support-chat', { shadow: false }) // every <support-chat> in the light DOM
```

For a page that must style the chat's parts with its own selectors (`.awr-msg__bubble { … }`), or
a tool that cannot see into shadow roots. The attribute is read once, when the element is first put
on the page (a shadow root cannot be taken off again). There the chat is in your page's DOM and its
CSS is scoped instead:

- every rule of the chat's stylesheet names an `awr-` class, and every rule the element adds starts
  with its tag: nothing styles your page;
- your page's tag rules do not reach in: inside the chat, each element the chat draws is put back
  to the browser's defaults at the weight of two tags (`dd-agent-chat button` beats your `button`,
  never a class) and the chat's own rules apply on top; the inherited text properties are reset on
  its root; the icons' sizes, paint and shapes are said again in CSS (a page's `* { all: revert }`
  removes SVG presentation attributes). Under tag rules the chat looks as on a page with no CSS;
- your nodes in slots and tool cards keep your page's rules;
- a rule of yours with a class or an id in it (`.page button`), or `!important`, is stronger and
  DOES reach in: scope page-wide rules to your page's own parts;
- the theme tokens go on the chat's root: `dd-agent-chat .awr-chat { --awr-accent: #0a7; }`.

The stylesheet goes into the document as an adopted stylesheet, once.

`defineAgentChat(tag, { styles: false })` leaves the styles to you: in a shadow root, adopt a sheet
into `el.shadowRoot` yourself (your page's CSS does not reach in); in the light DOM, load
`@dudko.dev/agent-web-ui/styles.css` and size the element.

## Lifecycle

- Connected: the chat is mounted (a React root of its own). Two elements on a page are two chats,
  each with its own agent, language and events.
- Removed: the chat is unmounted once the current task is over - the run under way stopped
  (`dd-agent-run-end` with `stopped: true` on the element), consent requests settled, listeners
  gone, your slotted nodes back in the element (in a shadow root they never left it). The shadow
  root stays, empty, and is used again when the element is put back. Put back: mounted again, with
  a new agent.
- Moved (removed and put back at once, as a framework reordering a list does): the same chat goes
  on.

## Another tag name

```ts
import { defineAgentChat } from '@dudko.dev/agent-web-element/element' // defines nothing itself
defineAgentChat('support-chat')
```

A tag that is already defined is never redefined (`defineAgentChat` returns the class it has, and
warns when that is not this element). `@dudko.dev/agent-web-element` itself defines
`dd-agent-chat` the same way, so a page that defined it first keeps its own.

## What `./element` exports

`@dudko.dev/agent-web-element/element` defines no tag; besides the class and `defineAgentChat` it
exports the pure parts the element is made of (each also what the attribute of the same name
accepts), for a page or a wrapper that wants the same rules:

| Export | What |
| --- | --- |
| `AgentChatElement`, `defineAgentChat(tag, { shadow? })`, `AGENT_CHAT_TAG`, `SLOT_NAMES`, `OBSERVED_ATTRIBUTES`, `LIGHT_DOM_ATTRIBUTE` | The element, its definition under a name, its tag, slots and attributes |
| `AGENT_EVENTS`, `elementEventsOf`, `AgentElementEventMap` and the details (`ReadyDetail`, `SessionDetail`, `ChatChangeDetail`, `MessageDetail`, `RunStartDetail`, `RunEndDetail`, `ErrorDetail`, `ApprovalRequestedDetail`, `EventDetail`, `ThinkingChangeDetail`) | The [events](#events) |
| `parseTheme`, `parseLang`, `parseSwitch`, `parseText`, `parseCredentials` | An attribute's text to a value (`undefined` for anything not one of the known shapes) |
| `parseBackend(value, base?)` | `backend`: an `http(s)` URL (relative ones against `base`), never one with credentials in it |
| `parseSessionId(value)` | `session`: `[A-Za-z0-9_-]{1,64}` |
| `parseThinking(value)`, `parseThinkingLevels(value)` | `thinking`: one of the seven levels; `thinking-levels`: the known levels named (blanks or commas), `undefined` when none |
| `parseSessionPersist(value)`, `SessionPersist` | `session-persist`: `'tab'` \| `'browser'` |
| `sessionOfStorageChange({ key, newValue }, key)` | With `session-persist="browser"`: what another tab's `storage` event means for the session kept under `key` - `undefined` (another key), or `{ sessionId }` to be on now (`sessionId` `undefined`: none - removed, cleared, or not a session id) |
| `CHAT_OPTION_KEYS`, `COMPOSER_OPTION_KEYS`, `pickOptions`, `chatPropsOf` | Which keys `options` / `composer` take, and the chat's props from the element's inputs (with `backend`: text only, no saved chats, no consent chip, no context meter, no "Always allow" unless turned on) |
| `CHAT_CSS`, `elementCss`, `shadowChatCss`, `shadowCss`, `ICON_SHAPES`, `RESET_TAGS`, `splitSelectors`, `topLevelRules` | The stylesheets of both modes and what they are built from |
| `ChatHistoryStore`, `ChatRecordStore` | The ui package's saved chats (the class, and the interface a store of your own implements) |
| `isChatId`, `chatIdOf`, `chatIdOfFragment`, `chatFragment` | The chat-id rule `chat` takes, and `#chat=<id>` read and written ([above](#link-a-conversation-to-your-pages-address)) |
| Types: `ElementInputs`, `ElementTheme`, `ElementAgentOptions`, `ElementRemote`, `HostContent`, `RenderToolCard`, `DefineAgentChatOptions` | |

## Models on this device: `<dd-device-models>`

The React package's "Models on this device" (`<DeviceModels>`) as an element: the models your page
can run in the browser, each with its size, licence and fit for this device, what is on the device,
and the total - warned past 5 GB. The page runs the downloads (WebLLM, transformers.js - the
element imports neither) and tells the element what is on the device; the element tells the page
what the person chose. A download starts ONLY from the consent's confirm button: Download opens a
consent in the row (the size, where from, the licence, the total with it), and only its confirm
fires `dd-device-download`.

```html
<script type="module">
  import '@dudko.dev/agent-web-element/device-models' // defines <dd-device-models>
  const list = document.querySelector('dd-device-models')
  list.models = [{ id: 'qwen', name: 'Qwen3 1.7B', bytes: 1015021568, licence: { name: 'Apache-2.0', url: 'https://…' } }]
  list.statuses = { qwen: { phase: 'absent' } }
  list.options = { hosts: ['huggingface.co'] }
  list.addEventListener('dd-device-download', (e) => engine.download(e.detail.id)) // after the yes only
</script>
<dd-device-models theme="dark"></dd-device-models>
```

Without a bundler: `dist/browser/device-models.js` (`@dudko.dev/agent-web-element/browser/device-models`,
a build of its own - React inside). Shadow root only.

| Property / attribute | What |
| --- | --- |
| `models` | The catalogue: `[{ id, name, bytes, memoryBytes?, licence?: { name?, url?, linkText?, commercial?: 'no' \| 'limited' }, fit?: 'ok' \| 'heavy' \| 'unknown' \| 'too-big' \| 'unsupported', fitNote?, notes?, more? }]` - an entry without a string `id` and `name` and a size is left out; a licence link only to http(s) |
| `statuses` | What is on the device, by id: `{ phase: 'absent' \| 'partial' \| 'downloading' \| 'stopped' \| 'failed' \| 'ready' \| 'unknown', loaded?, total?, progress?, error?, persistence?: 'kept' \| 'may-evict' }` |
| `selected` | Ids marked as chosen (they count towards the total) |
| `labels` | The words (the React package's `AgentLabelsOverride`: its `deviceModels` group; every language of `@dudko.dev/agent-web-ui/locales` has them) |
| `options` | Data only: `showTitle`, `showTotals`, `showLicence`, `showSize`, `showFit`, `showPersistence`, `showAll`, `hosts`, `extraBytes`, `limitBytes`, `headingLevel`, `statusesRead`, `allowStop`, `allowDelete` (anything else is dropped with a warning) |
| `theme` (attribute) | `light` / `dark`; unset: the device's scheme. The chat's `--awr-*` tokens set on the element win |

| Event | `detail` | When |
| --- | --- | --- |
| `dd-device-download` | `{ id, bytes, totalAfter }` | The consent's confirm: the one moment to start a download |
| `dd-device-stop` | `{ id }` | Stop during a download |
| `dd-device-delete` | `{ id }` | Delete, after the question in the row |
| `dd-device-consent` | `{ id }` | A consent opened (read the room the browser states, say) |

## The pipeline editor: `<dd-pipeline-editor>`

![<dd-pipeline-editor theme="dark">: four agents on a canvas, a node selected in the inspector](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-element/docs/media/pipeline-dark.png)

The React package's pipeline editor (its canvas, inspector and checks - the one
[Pipeline Studio](https://agent.dudko.dev/studio/) is built on) as an element of its own, for a
page that draws, edits and runs pipeline definitions without React. It never makes a run of its
own: the page owns one - a binding's run controller: `usePipeline` in
[Vue](https://agent.dudko.dev/docs/vue/#pipelines-usepipeline), `injectPipeline` in
[Angular](https://agent.dudko.dev/docs/angular/#pipelines-injectpipeline), `createPipeline` in
[Svelte](https://agent.dudko.dev/docs/svelte/#pipelines-createpipeline), the ui package's
`createPipelineRunController` anywhere - and hands it over as `controller`. The editor then has
the React editor's run bar: the request and Run / Stop, Pause / Resume with a note for the steps
that start next ("Message to the run"), the run's status badge (Running, Pausing, Paused before
the held steps, Finished, Failed, Stopped), the live cards and the results - the design system's
styles, light and dark, wrapping on a phone. A run the page follows some other way (an executor's)
is shown on the cards through `state` instead, with no run bar.

```html
<script type="module">
  import '@dudko.dev/agent-web-element/pipeline' // defines <dd-pipeline-editor>
  const editor = document.querySelector('dd-pipeline-editor')
  editor.value = definition // the core's PipelineDefinition (JSON)
  editor.models = [{ id: 'fast', label: 'Fast model' }]
  editor.addEventListener('dd-pipeline-change', (e) => save(e.detail.value))
  // A run, driven from the editor's own run bar (dispose it when the page is done with it):
  // import { createPipelineRunController } from '@dudko.dev/agent-web-ui/pipeline'
  // editor.controller = createPipelineRunController(definition, { base, tools })
</script>
<dd-pipeline-editor theme="dark" style="height: 600px"></dd-pipeline-editor>
```

Without a bundler: `dist/browser/pipeline-editor.js` (`@dudko.dev/agent-web-element/browser/pipeline-editor`,
about 343 KiB, 104 KiB gzipped - React inside, a build of its own beside the chat's), the core
mapped by the same import map: the editor checks a definition with the core's `validatePipeline`,
so - unlike the chat with `backend` - `./pipeline` imports the core statically, the whole of it
(the AI SDK with it) for that check.

| Property / attribute | What |
| --- | --- |
| `value` | The definition shown (none: one empty node; anything without `nodes` and `edges` arrays is refused with a warning). An edit replaces it and fires `dd-pipeline-change`. Set before the tag is defined, it is taken over at the upgrade (so are the others) |
| `controller` | A run to drive and show: the ui package's `PipelineRunController` (`createPipelineRunController`, Angular's `injectPipeline().controller`, Vue's `usePipeline().controller.value`) or a Svelte `createPipeline` store - anything with `subscribe`, `run` and `stop` (`pause` / `resume` for the steering; `getSnapshot` when the listener gets no value), else refused with a warning. Adds the run bar and the results; the element subscribes while it is on the page and never disposes the controller (the page does). `null` takes it away. Wins over `state` |
| `state` | A run to show on the cards: its state as data (the ui package's `PipelineUiState` - a binding's pipeline snapshot, `pipelineStateReducer`'s state, an executor's run folded by it): each node's status, the edges that fired, what its agent is doing. `null` shows none; anything without a `status` string, `nodes` / `edges` objects and `visits` / `lastFired` arrays is refused with a warning. Data only: no run bar (for a run the page drives, use `controller`) |
| `selection` | The node or edge selected (`{ kind: 'node' \| 'edge', id }`, `null`) |
| `models`, `skills`, `tools`, `mcpServers` | What the inspector offers: `[{ id, label?, description? }]` (entries without a string `id` are left out) |
| `labels` | Some or all of the editor's words (the React package's `PipelineLabelsOverride`, [docs](https://agent.dudko.dev/docs/react/pipeline/)) |
| `options` | Data props only: `showRunBar`, `showRunSteering`, `showResults`, `multilineRequest` (with a `controller`), `showToolbar`, `showInspector`, `showIssues`, `showImport`, `showExport`, `showCode`, `showZoom`, `showGrid`, `snap`, `minZoom`, `autoFitMinZoom`, `narrowWidth`, `allowFullscreen`, `fitKey` (anything else is dropped, with one warning) |
| `theme` / `theme="light\|dark"` | The scheme (unset: the device's); `data-awr-theme` is not read here |
| `readOnly` / `read-only` | Shown, not editable |

| Event (`bubbles`, `composed`) | `detail` |
| --- | --- |
| `dd-pipeline-change` | `{ value }`: the definition after an edit (also the element's `value` now) |
| `dd-pipeline-select` | `{ selection }`: a node or edge selected, or `null` - also when a new `value` lacks the one selected (the selection is cleared) |

It is drawn in an open shadow root (no light-DOM mode), 560 px high unless the page says
otherwise; its theme tokens are the host's, so a page's `dd-pipeline-editor { --awr-accent: … }`
wins - the same `--awr-*` tokens as the chat
([Styling the chat](https://agent.dudko.dev/docs/styling/)). `definePipelineEditor(tag)`
defines it under another name (never twice). Exports: `PipelineEditorElement`,
`definePipelineEditor`, `PIPELINE_EDITOR_TAG`, `PIPELINE_OBSERVED_ATTRIBUTES`, `PIPELINE_PROPERTIES`, `isDefinition`, `isPipelineState`, `shownRunOf`, `isPipelineRunSource`, `runControllerOf`, `EVENT_PIPELINE_CHANGE`, `EVENT_PIPELINE_SELECT`,
`PIPELINE_OPTION_KEYS`, `pickPipelineOptions`, `pipelineOptionsOf`, `parsePipelineTheme`,
`PIPELINE_CSS`, `shadowPipelineCss`, `pipelineHostCss` and the types `PipelineChangeDetail`,
`PipelineSelectDetail`, `PipelineEditorOptions`, `PipelineRunSource`.

## Security

The element adds no new way in. Attributes are text (a theme or a language that is not one of the
known shapes is ignored); strings you give (`emptyState`, a tool card) are drawn as text, never as
HTML; React render props are not taken from `options`. Everything else is the React package's
chat, unchanged: untrusted HTML only in its sandboxed frame (`sandbox`, never
`allow-same-origin`), MCP Apps in theirs, consent asked in the chat. See the React package's
[docs](https://agent.dudko.dev/docs/react/chat/).

## License

MIT
