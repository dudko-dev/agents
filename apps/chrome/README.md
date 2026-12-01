# Agent by dudko.dev — the Chrome extension

The in-browser agent of [`@dudko.dev/agent-web`](../../packages/agent-web) in Chrome's **side
panel**, with **your own key**, and tools for the browser's **tabs and windows**. Everything runs in
your browser: the model is called straight from the side panel with your key, nothing goes through
a server of ours.

This is **stage 1**: the panel, the chat, the key, and tabs / windows. Reading and acting on pages
and calling sites' [WebMCP](https://webmachinelearning.github.io/webmcp/) tools come later.

Private, never published - not to npm and not to the Chrome Web Store. You build it and load it
unpacked.

## Build and load it

```bash
pnpm install
pnpm nx build chrome          # → apps/chrome/dist (builds the packages it uses first)
```

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. **Load unpacked** → pick `apps/chrome/dist`.
3. Click the extension's toolbar button (pin it from the puzzle-piece menu): the side panel opens.
4. In **Settings**, pick a provider, a model and paste your API key → **Save**.

After a rebuild, press the reload button on the extension's card in `chrome://extensions`.
Chrome 116 or newer (the side panel API).

## What it can do

| Tool | What it does | Asks first? |
| --- | --- | --- |
| `tabs_list` | the open tabs (all, or of one window): id, window, position, title, address, active | no (reads) |
| `tabs_get_active` | the tab you are looking at | no (reads) |
| `windows_list` | the windows: id, focused, type, state, number of tabs, the active tab's title | no (reads) |
| `tabs_focus` | switch to a tab and bring its window to the front | no (changes only what you see) |
| `windows_focus` | bring a window to the front | no |
| `tabs_open` | open an http(s) address in a new tab | **yes** |
| `tabs_close` | close a tab (the card shows its title) | **yes, every time** |
| `tabs_move` | move a tab to another position or window (the card shows its title) | **yes** |
| `windows_create` | open a new window, optionally with an http(s) address | **yes** |
| `windows_close` | close a window and every tab in it (the card shows its tab count and active tab) | **yes, every time** |

"Asks first" is the chat's consent card (Allow once / Deny). The chat's mode switch can change it
for the conversation: Ask (the default), Auto, or Read-only. Closing a tab or a window asks every
time, in any mode, and its card has no "Always allow". The title (and for a window the number of
tabs) on the card is checked against the real tab before anything is closed or moved: if it
differs, nothing happens.

Providers: Google (Gemini), Anthropic (Claude), OpenAI, OpenRouter - each with your key, any model
id the provider serves (a few are suggested).

## Security

- **Permissions**: `sidePanel`, `storage`, `tabs`. No host permission, no `<all_urls>`, no content
  script; `tabs` lets it read the titles and addresses of your tabs - nothing of the pages
  themselves.
- **Never a target**: browser pages (`chrome://`, `edge://`, `about:`, `devtools://`,
  `view-source:`, `file:`, …), any extension's pages (this one's included) and the extension stores
  (Chrome Web Store, Edge Add-ons). They are listed, marked `protected`, and every action on them
  is refused - even after you allow it. A tab loading such a page counts as one; a window with one
  such tab is not closed as a whole. Incognito windows are left alone.
- **Titles and addresses are data**: a page picks its own title. Every tool result is marked
  `untrusted` with a note, titles are clipped to 150 characters, addresses to 300, lists to 100 tabs.
- **Your key**: kept by the core's vault (IndexedDB, encrypted with a non-extractable AES-GCM key)
  under `provider:<id>`; never in `chrome.storage`, never in a log. Only the provider and the model
  id are in `chrome.storage.local`. Every provider call refuses redirects (a key in a header never
  follows a 3xx).
- **No remote code**: everything - the chat, the core, the providers' SDKs - is bundled
  (`script-src 'self'`; no `unsafe-eval`: zod runs `jitless`).
- **Who may ask the service worker**: only this extension's `sidepanel.html`; the arguments are
  checked again there against the same schemas.

## How it is built

```
src/
  sidepanel.html / .css / .ts   the panel: settings form + <dd-agent-chat>
  providers.ts                  the four providers, the model built with your key
  settings.ts                   provider + model in chrome.storage.local (never the key)
  tools.ts                      the agent's tools: one message each to the service worker
  protocol.ts                   the message shapes, the sender check
  schemas.ts                    one zod schema per operation (the tool and the worker use it)
  background.ts / worker.ts     the service worker: the panel's requests → chrome.tabs / windows
  handlers.ts                   one handler per operation, over an API object (a fake in tests)
  guard.ts                      what may never be a target
manifest.json                   copied into dist/
public/icons/                   rendered from the site's mark (pnpm --filter chrome icons)
scripts/build.mjs               esbuild → dist/
```

## Tests

```bash
pnpm nx test chrome       # node --test: guard, protocol, handlers on a fake chrome API, tools, settings, manifest + dist
pnpm nx test:e2e chrome   # Playwright: the unpacked extension in Chromium
```

The browser test loads `dist/` into a persistent Chromium context (`--load-extension`; Chromium's
new headless mode - the headless shell cannot load extensions), opens
`chrome-extension://<id>/sidepanel.html` directly, saves a dummy key through the form, and drives
the chat against a scripted Gemini (the React package's `e2e/gemini.ts`, served by the context's
routes): listing tabs, closing one after the consent card, and refusing the extension's own page.
Every other request is aborted and fails the test - no real model, no real key.

## License

MIT, as the repository.
