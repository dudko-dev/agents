# Agent by dudko.dev (Chrome) - for maintainers

The README is the user's manual and is published on the site (https://agent.dudko.dev/docs/chrome/).
This file is for whoever builds, tests or publishes the extension; the site does not publish it
(`apps/site/scripts/sync-docs.mjs` lists the files it does). The rules and the why are in
[CLAUDE.md](CLAUDE.md).

## Build from source and load it unpacked

```bash
pnpm install
pnpm nx build chrome          # → apps/chrome/dist (builds the packages it uses first)
```

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. **Load unpacked** → pick `apps/chrome/dist`.
3. Then as from the store: open the side panel, connect a provider, allow a site (the README's
   "Install it").

After a rebuild, press the reload button on the extension's card in `chrome://extensions`.
This build keeps `page_run_js`; the store's does not (below), so the user's manual does not list
it. Its row, for this build:

| Tool | What it does | Asks first? |
| --- | --- | --- |
| `page_run_js` | runs JavaScript the agent wrote in the page, as the DevTools console does: what it logs (it shows in the page's console too), the value of its last expression or the error it threw (DevTools) | **every time**, the whole code on the card - on an Allow site and in Auto too; refused in Read-only |

## Publishing to the Chrome Web Store

The owner's, by hand: bump `version` in `manifest.json` (a PR of its own), merge, run the
**Package Chrome extension** workflow (`.github/workflows/package-chrome.yml`) from `main`. It
attaches `agent-chrome.zip` (the STORE build of `dist/`, `manifest.json` at its root, no source
maps) to a `chrome-v<version>` GitHub release; upload that zip in the Chrome Web Store developer
dashboard. Locally: `pnpm nx build chrome && pnpm --filter chrome pack:store`.

**The store build has no `page_run_js`.** `pack:store` builds `dist/` again with `--store`
(`src/edition.ts`): the tool, its card and the service worker's operation are not in the package
at all - the store's package runs no code the model wrote, so its "remote code" answer is a plain
No - and `pack:store` refuses to zip a build in which any of it is left
(`scripts/store-check.mjs`). A build you load unpacked (`pnpm nx build chrome`) keeps the tool;
run it again after `pack:store` to get that build back. The store listing's privacy
policy is https://agent.dudko.dev/privacy/ - keep it true to what the extension does.

## How it is built

```
../app/                         the side panel: the app, built into dist/app/ with this host
src/
  app-host/index.ts             the app's host: the tools, the page context, the Browser tab, the bar
  app-host/browser.ts           what the panel knows of the browser (rules, grants, switches, tab)
  app-host/BrowserTab.tsx       Settings → Browser
  app-host/SiteBar.tsx          "Allow on <site>" above the message box
  mic.html / mic.ts / mic.css   the microphone page (a tab: a side panel cannot prompt)
  tools.ts                      the agent's tab / window tools: one message each to the service worker
  page-tools.ts                 the page tools: the target read, the site rule, the card, the call
  site-tools.ts                 sites' own tools (WebMCP): the switch, the card every call, the fence
  webmcp.ts                     WebMCP's caps and the sanitizers of what a page answers
  site-rules.ts                 per-site rules (allow / ask / deny) and the consent decision
  page-context.ts               what is shared with each message (the three switches)
  pictures.ts                   pictures for the model: size, coordinates, zoom
  protocol.ts                   the message shapes, the sender check
  schemas.ts / page-schemas.ts  one strict zod schema per operation
  background.ts / worker.ts     the service worker: the panel's requests → chrome.*
  handlers.ts                   tab / window handlers, over an API object (a fake in tests)
  page-handlers.ts              page handlers: chrome.scripting, captureVisibleTab, chrome.debugger
  page/agent.ts                 the page agent, injected into a tab (snapshot, refs, actions)
  page/dom.ts                   its rules: roles, names, secret fields, canvas pages
  page/context-script.ts        the page-context content script (selection, focus)
  page/webmcp-page.ts           the function run in a page's own world: list / call its WebMCP tools
  guard.ts                      what may never be a target
manifest.json                   copied into dist/
public/icons/                   rendered from the site's mark (pnpm --filter chrome icons)
scripts/build.mjs               esbuild → dist/ (worker, page scripts, mic page) + the app → dist/app/
```

## Tests

```bash
pnpm nx test chrome       # node --test: guard, protocol, handlers on a fake chrome API, tools, site rules, page tools, manifest + dist
pnpm nx test:e2e chrome   # Playwright: the unpacked extension in Chromium
```

The browser test loads `dist/` into a persistent Chromium context (`--load-extension`; Chromium's
new headless mode - the headless shell cannot load extensions), opens
`chrome-extension://<id>/app/index.html` directly at the panel's size (400 x 800), connects Google
with a dummy key through the app's onboarding, and drives the chat against a scripted Gemini (the
app's `e2e/providers.ts`, served by the context's routes): no error and no PWA in the panel,
listing tabs, closing one after the consent card (in Auto too), refusing the extension's own page,
and Settings → Browser (DevTools, sharing, the microphone page). `CHROME_RENDERS=<dir>` writes
the panel's renders.
Every other request is aborted and fails the test - no real model, no real key.

`e2e/site-bar.spec.ts` holds the bar above the message box tidy with a long site name: the name
cut with an ellipsis (the whole name in its tooltip), the words never squeezed into a column beside
the button (a 400 px panel and a 320 px one).

**The screenshots** in the README (`docs/screenshots/`) are `e2e/screenshots.spec.ts`, run by
`node scripts/screenshots.mjs` after `pnpm nx build chrome` (skipped in `test:e2e` unless
`CHROME_SCREENSHOTS=<dir>` is set): the same scripted Gemini and dummy key, a sample shop page
(`e2e/pages/lamp.html`, named `shop.test` by Chromium's host rules), at twice the pixels; the
script puts the page and the panel side by side and quantizes the PNGs (sharp). They are docs:
`pack:store` zips `dist/` only.

`e2e/pages.spec.ts` drives the page tools against local pages (`e2e/pages/`): a form (reading,
typing, picking, clicking - each card; a site set to Allow, Deny, not granted; the password field
asked every time; the page agent's own refusals), a canvas game that counts only trusted clicks and
keys (`page_click_at` at the mapped point, `page_type_text`, `page_press_key`), and a stand-in for
a Flutter web build (a canvas in `<flutter-view>`, its `flt-semantics-placeholder` turning on
`flt-semantics` nodes - the structure Flutter's engine makes; a real Flutter build needs the Flutter
SDK, which the test does not download), plus pictures, the console and the page context. Those tests
load a copy of `dist/` whose manifest asks at install for what the real one asks at run time
(`launchExtension({ granted: true })`): Chrome's permission prompt is browser UI a headless test
cannot press.

`e2e/webmcp.spec.ts` drives sites' own tools against `e2e/pages/webmcp.html` (a stand-in
`navigator.modelContext` with one tool, `add_to_cart`): the list asked on an Ask site and fenced, a
call asked with the site, the tool and the input - Deny adds nothing; on an Allow site still asked,
Allow adds once and the result reaches the model; the switch off - the tools are not offered.
