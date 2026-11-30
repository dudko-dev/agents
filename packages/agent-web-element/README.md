# @dudko.dev/agent-web-element

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-web-element.svg)](https://www.npmjs.com/package/@dudko.dev/agent-web-element)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-web-element.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)

**[agent.dudko.dev](https://agent.dudko.dev)** · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-element)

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
the page):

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

Sizes (2026-11-30, element 0.0.1): `dist/browser/agent-web-element.js` is **587 KiB minified,
173 KiB gzip** (React and react-dom are about 67 KiB gzip of it, the chat's stylesheet 17 KiB); one
chunk beside it (4 KiB gzip: what turns a language into labels) loads with it; a language is 5-7
KiB gzip (a variant, `es-419` say, also its base), fetched only when asked for. The npm build (`dist/index.js` and its chunk: React, react-dom and the React package,
not minified - your bundler minifies) is 1.1 MiB, 204 KiB gzip; the core and
`@dudko.dev/agent-web-ui` are imported, not in it. The core's own browser build is 352 KiB gzip.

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

| Property | What it is |
| --- | --- |
| `config` | What `createAgent` of `@dudko.dev/agent-web` takes: `model`, `credentials`, `tools`, `memory`, `toolApproval`, `askUser`, `learning`, … (`BrowserAgentConfig`). Required. A new object = a new agent; the conversation on screen starts over |
| `agentOptions` | `useAgent`'s options: `maxEvents`, `approvals`, `questions`, `watch`, `appToolGrants`. Read when the agent is built |
| `labels` | Any of the chat's words (`AgentLabelsOverride`), over the language's |
| `lang` | The language of the labels (also the attribute): one of 33 (`loadAgentLabels` of `@dudko.dev/agent-web-ui/locales`; the nearest one, English for an unknown tag). Until a language has loaded the element draws nothing, so no English flashes first |
| `theme` | `'auto'` (the device's scheme), `'light'`, `'dark'` |
| `chatTitle` | The title (text) |
| `placeholder` | The message box's placeholder (text) |
| `markdown` | Answers and `.md` files as Markdown - **true by default** (the React package's `markdownContent` / `markdownFileContent`); `false` draws them as plain text |
| `emptyState` | What shows before the first message: text, or a DOM node of yours (the `empty` slot wins) |
| `history` | Saved chats: `true` (default: IndexedDB, the Chats panel), `false`, or a `ChatHistoryStore` (exported here: `new ChatHistoryStore({ dbName })`). Every element on a page with `true` shares one store - give each its own to keep their lists apart |
| `files` | The workspace: the core's `VirtualFileSystem` (the Files panel, file chips, attachments). Give the agent `createFileTools(files)` to work in it |
| `composer` | `false` hides the message box; an object gives its options: `commands`, `model`, `thinking`, `attachments`, `convertFile`, `speech`, `voiceMessage`, `longText`, `steering`, `showTimer`, `showAgents`, `showApprovalMode`, `draft`, `disabled`, `dropZone` (`'self'` / `'window'`), … (`COMPOSER_OPTION_KEYS`) |
| `options` | The other `<AgentChat>` props that are data: `show*` switches, `htmlPreview`, `narrowWidth`, `defaultHistoryOpen`, `defaultFilesOpen`, `readAloud`, `imageViewer`, `classNames`, `className`, `mcpApps`, `appSandbox`, `appFullscreen`, `appDownloads`, `appSampling`, `appsCollapsed`, `appPanel`, `onAppPanel`, `elicitations`, `onElicitationAnswer` (`CHAT_OPTION_KEYS`). Any other key is ignored, with a warning in the console |
| `renderToolCard` | `(call, message) => Node \| string \| null`: a tool call as a card in the answer (a NEW node each call; a string is drawn as text, never as HTML; `null` for the calls you do not draw) |

Read-only: `agent` (the core's `Agent`, once built), `status` (`'idle'` \| `'initializing'` \|
`'ready'` \| `'running'` \| `'error'`). Methods: `run(goal, options?)` (as if the person sent it;
resolves with the core's `RunResult`, or `undefined` when not ready or already running), `stop()`,
`reset()`.

## Attributes

For plain HTML, strings only. A property of the same meaning wins over its attribute.

| Attribute | |
| --- | --- |
| `chat-title` | The title. `title` works too - but it is also the browser's tooltip over the whole element |
| `lang` | The language of the labels |
| `theme` / `data-awr-theme` | `auto` \| `light` \| `dark` (anything else is `auto`) |
| `placeholder` | The message box's placeholder |
| `markdown` | `markdown="off"` (or `false`, `no`, `0`) draws answers as plain text |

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

The element MOVES your nodes into the chat (they are the same objects; your listeners stay) and
back when it is removed. Keep a slot's element itself in place - change what is inside it - since a
framework that removes or replaces the slotted element directly will not find it where it put it.
These are not `<slot>`s of a shadow root: the element has none (below).

**What is customisable:** the words (`labels`, `lang`), the theme and the `--awr-*` tokens (below),
which parts show (`options`' `show*`), the composer's options, the places above, the empty state,
tool cards, Markdown on or off. **What is not:** the React package's render props (`renderMessage`,
`renderContent`, `renderApproval`, …), `components` and `slots` - they take React nodes, which a
page without React cannot give. For a chat drawn your own way, use `@dudko.dev/agent-web-react` (or
build on `@dudko.dev/agent-web-ui`).

## Events

Every event is a `CustomEvent` that bubbles and is `composed` (a listener on the element, on any
ancestor, or across your own shadow roots hears it). Names are also `AGENT_EVENTS`.

| Event | `detail` |
| --- | --- |
| `dd-agent-ready` | `{ agent }` - the agent was built (again after a new `config`) |
| `dd-agent-message` | `{ text, attachments, steering }` - the person sent a message (`attachments`: the files' names; `steering`: said to a run under way) |
| `dd-agent-run-start` | `{ goal, runId? }` |
| `dd-agent-run-end` | `{ result?, stopped, error? }` - `result` is the core's `RunResult` (`result.final` is the answer); a run the chat started itself (its "Send now" of undelivered messages) ends without `result` |
| `dd-agent-error` | `{ error, phase, code? }` - `phase: 'build'` when the agent could not be built from `config` |
| `dd-agent-approval-requested` | `{ id, name, input, readOnly, app?, skill?, subagent? }` - a tool call (or a server's skill, or an app's call) waits for the person's consent. The person answers in the chat; the element has no way to answer for them |
| `dd-agent-event` | `{ event }` - every event of the core, as it comes |

## Styles: light DOM, and why

The chat is drawn in the page's DOM, not in a shadow root. Shadow DOM was tried first and refused,
on these findings (Chromium, the chat of `@dudko.dev/agent-web-react` 0.0.44 mounted in an open
shadow root with its stylesheet adopted there):

- the composer's menus lose the pick: the chat closes a menu on a `mousedown` outside it, and from
  the document a click inside a shadow root comes from the host element - a click on "Ask" in the
  consent menu closed the menu and left "Auto";
- `document.elementFromPoint` over a chat button answers the host element. Every "yes" to an MCP App
  is an armed button that counts a press only once it is uncovered - checked that way - so an app's
  Allow could never be pressed;
- `document.activeElement` is the host element too (seen in the same test). The image viewer's and
  the file dialog's focus traps, the menus' arrow keys and the full-screen gesture check of MCP Apps
  read it (read off their code, not each driven there); the Chats panel's focus return did work.

Each would need a change to the React package's components (and two of them are consent guards).
So the element stays in the light DOM and its CSS is scoped instead:

- every rule of the chat's stylesheet names an `awr-` class, and every rule the element adds starts
  with its tag: nothing styles your page (a test reads every selector, and a browser test compares
  your page's own elements with and without the chat);
- your page's tag rules do not reach in: inside the chat, each element the chat draws is put back
  to the browser's defaults at the weight of two tags (`dd-agent-chat button` beats your `button`,
  never a class) and the chat's own rules apply on top; the inherited text properties are reset on
  its root; the icons' sizes, paint and shapes are said again in CSS (a page's `* { all: revert }`
  removes SVG presentation attributes). The browser test draws the chat on a page with `* { all:
  revert }`, `button { … }`, `svg { … }`, a body font and letter spacing, and compares every
  part's box and look with the same chat on a page with no CSS: equal;
- your nodes in slots and tool cards keep your page's rules;
- a rule of yours with a class or an id in it (`.page button`) is stronger and still reaches in:
  scope page-wide rules to your page's own parts.

The stylesheet goes into the document as an adopted stylesheet (no `<style>` element, so a page
with a strict `style-src` needs no `'unsafe-inline'` for it). `defineAgentChat(tag, { styles:
false })` leaves it to you (load `@dudko.dev/agent-web-ui/styles.css` and size the element).

The element is a block, 560 px tall unless you size it (any rule wins: the default has no weight):

```css
dd-agent-chat { height: 100%; }
dd-agent-chat .awr-chat { --awr-accent: #0a7; --awr-radius: 4px; } /* the theme tokens */
```

## Lifecycle

- Connected: the chat is mounted (a React root of its own). Two elements on a page are two chats,
  each with its own agent, language and events.
- Removed: the chat is unmounted once the current task is over - the run under way stopped
  (`dd-agent-run-end` with `stopped: true` on the element), consent requests settled, listeners
  gone, your slotted nodes back in the element. Put back: mounted again, with a new agent.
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

## Security

The element adds no new way in. Attributes are text (a theme or a language that is not one of the
known shapes is ignored); strings you give (`emptyState`, a tool card) are drawn as text, never as
HTML; React render props are not taken from `options`. Everything else is the React package's
chat, unchanged: untrusted HTML only in its sandboxed frame (`sandbox`, never
`allow-same-origin`), MCP Apps in theirs, consent asked in the chat. The browser tests check the
sandboxed HTML preview when the element draws it. See the React package's
[docs](https://agent.dudko.dev/docs/react/chat/).

## Browser tests

`pnpm nx test:e2e @dudko.dev/agent-web-element` (Playwright, Chromium) runs plain HTML pages served
on loopback by the test itself (`e2e/page-server.ts`: an import map, the element's browser build,
the core's) against a scripted Gemini (the React package's `e2e/gemini.ts`): a run with a Markdown
answer and its events, an error, consent and the sandboxed preview, Russian, attributes, slots,
removal and return, a move, two elements, property changes, another tag name, a hostile page's CSS,
nothing leaking out, no sideways scroll at 390 and 320 px. `ELEMENT_RENDERS=<dir>` writes renders.

## License

MIT
