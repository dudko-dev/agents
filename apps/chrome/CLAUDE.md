# chrome — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/chrome`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this project only.

"Agent by dudko.dev", a Manifest V3 Chrome extension: the in-browser agent in the side panel with
the person's own key, and tools for the browser. Private: never published to npm, never uploaded to
the Chrome Web Store (the owner does that, if ever); not in `.github/scripts/release-plan.mjs`.
The README is the manual; this file is the why.

## Principles

- **The panel runs the agent; the service worker runs `chrome.*`.** The side panel builds the
  chat (`<dd-agent-chat>` from `@dudko.dev/agent-web-element`, shadow DOM) and the agent; every
  browser call is ONE message to the service worker (`protocol.ts`), which owns the `chrome.tabs`
  / `chrome.windows` calls (`handlers.ts`). This keeps the agent movable to an offscreen document
  later (stage 2) without touching the tools. The worker holds no key, no model, no state.
- **The composition is the app's, the work is the libraries'.** Chat, consent, vault, tool loop:
  the element and the core. A change the extension needs in them is made THERE, with its tests and
  docs (a release follows separately) - never a patch or a copy here.
- **No remote code.** Everything is bundled by esbuild (`scripts/build.mjs`): the element, the
  core, the providers' SDKs. The core's registry imports providers by a variable specifier (meant
  for an import map), which an extension page cannot map - so `providers.ts` builds the AI SDK
  model itself with the key read from the vault (as `apps/app` does), and the config gets a model
  object, never a spec. The core's optional peers the extension never configures (WebLLM,
  QuickJS, MCP) are `external`; `tests/manifest.test.ts` lists every bare import left in `dist/`
  and fails on a new one. zod runs `jitless` (`zod-config.ts`, imported first): the CSP refuses
  eval.
- **Minimal permissions.** `sidePanel`, `storage`, `tabs` - no host permission, no
  `<all_urls>`, no content script, no `externally_connectable`, no `web_accessible_resources`
  (`tests/manifest.test.ts` and the e2e pin them). Provider calls are CORS requests from the panel.
  A new permission is a decision of the owner, said in the PR.
- **Never a target** (`guard.ts`, a security boundary): anything not http(s), any extension's
  pages, the stores, an address with credentials, an unknown address; a tab is judged by its `url`
  AND its `pendingUrl`; a window it CLOSES by every tab in it (focusing a window acts on no page:
  only incognito refuses it); incognito is left out of lists and refused.
  Checked in the worker, AFTER consent - allowing a call never lets it reach such a page.
- **Data, not instructions.** Every tool result is `{ ...result, untrusted: true, note }`, and
  every description says it (`DATA_NOTE`); titles / addresses clipped, lists capped (`handlers.ts`).
  The system prompt says it too.
- **Consent.** `toolApproval: { mode: 'ask-writes', rules: TOOL_RULES }` (`panelAgentConfig`):
  the three reading tools are `readOnly`; focusing runs without a card (`FOCUS_RULES`); everything
  else - open, close, move, create - asks; closing a tab or a window asks EVERY time, in any mode
  (`DESTRUCTIVE_RULES`, `'ask'`: the card then offers no "Always allow").
- **Informed consent.** The card shows only the tool's input, so the input says what it acts on:
  `tabs_close` / `tabs_move` take the tab's `title`, `windows_close` its `tabCount` and
  `activeTitle`, as the lists returned them. The worker compares them with the real tab / window
  (titles clipped alike, `titleView`) and refuses, doing nothing, on a difference.
- **The key.** The core's `VaultCredentialStore` under `provider:<id>` (`credentialRefOf`), only
  there; `chrome.storage.local` holds `{ provider, model }` under `dd-agent/settings`
  (`parseSettings` drops anything else). Every provider call: `redirect: 'error'`.
- **Messages are checked where they are acted on.** The worker answers only this extension's
  `sidepanel.html` (`isPanelSender`), a known operation (`Object.hasOwn`), the protocol version,
  and arguments that pass the operation's STRICT zod schema - the same object the tool hands the
  model (`schemas.ts`).

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

The sender (id, origin, page), the version, the operation lookup, the strict schemas
(`tests/protocol.test.ts`, `tests/worker.test.ts`); every refusal of `guard.ts` - schemes, stores
(case, trailing dot, the old path), credentials, `pendingUrl` (`tests/guard.test.ts`); each
handler's target check, incognito, the list cap and the clipping (`tests/handlers.test.ts`); the
data mark, `readOnly` and the consent rules (`tests/tools.test.ts`); no key in the settings
(`tests/settings.test.ts`); the manifest's permissions and CSP, and no remote import in `dist/`
(`tests/manifest.test.ts`); in a browser, consent before a close and the extension's own page
refused after an Allow (`e2e/extension.spec.ts`).

## Tests

- `tests/` — `node --test` over the sources (type stripping); `tests/helpers/fake-chrome.ts` is
  the `chrome.tabs` / `chrome.windows` stand-in. `manifest.test.ts` reads `dist/` (nx builds first).
- `e2e/` — Playwright: `launchPersistentContext` with `--load-extension=dist` in the NEW headless
  mode (the full Chromium; the headless shell cannot load extensions): `/opt/pw-browsers/chromium`
  when it is there, else `channel: 'chromium'` (CI). The panel page is opened as a tab
  (`chrome-extension://<id>/sidepanel.html`); Gemini is scripted by the React package's
  `e2e/gemini.ts` on the CONTEXT's routes; any other request is aborted and fails the test. A dummy
  key only. CI: the "Browser (chrome extension)" job of `ci.yml`.

## Commands

```bash
pnpm nx build chrome        # esbuild → dist/ (load unpacked)
pnpm nx test chrome
pnpm nx test:e2e chrome
pnpm --filter chrome icons  # re-render public/icons from apps/site/public/favicon.svg
```

## Conventions

- Prettier as the root; relative imports name their `.ts` files (Node runs the tests on the
  sources).
- `manifest.json`'s `version` is the extension's own (not npm's); bump it only when the owner
  ships a build.
- Stage plan (owner-approved): 1 - panel, chat, key, tabs / windows (this); next - an offscreen
  document if the agent must outlive the panel, reading and acting on pages (host permissions on
  request), sites' WebMCP tools (`@dudko.dev/agent-web/webmcp`).
