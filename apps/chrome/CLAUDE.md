# chrome — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/chrome`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this project only.

"Agent by dudko.dev", a Manifest V3 Chrome extension: the in-browser agent in the side panel with
the person's own key, and tools for the browser. Never published to npm; not in `.github/scripts/release-plan.mjs`. The Chrome Web Store
upload is the owner's, by hand, with the zip `.github/workflows/package-chrome.yml` attaches to a
`chrome-v<version>` release - nothing here uploads to the store. Its privacy policy is the site's
`/privacy/` (`apps/site/src/pages/privacy.astro`): a change to what is stored, read or sent changes
that page in the same PR.
The README is the manual; this file is the why.

## Principles

- **The panel runs the agent; the service worker runs `chrome.*`.** The side panel builds the
  chat (`<dd-agent-chat>` from `@dudko.dev/agent-web-element`, shadow DOM) and the agent; every
  browser call is ONE message to the service worker (`protocol.ts`), which owns the `chrome.tabs`
  / `chrome.windows` calls (`handlers.ts`) and the page calls (`page-handlers.ts`:
  `chrome.scripting`, `captureVisibleTab`, `chrome.debugger`). This keeps the agent movable to an
  offscreen document later without touching the tools. The worker holds no key and no model; its
  only state is the DevTools sessions it attached (buffers of console / network, an idle detach).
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
- **Minimal permissions.** At install `sidePanel`, `storage`, `tabs`, `scripting`, `activeTab`,
  `debugger` (Chrome cannot ask for it later: in `optional_permissions` it is dropped, and
  `permissions.request` refuses it) - no
  host permission, no `<all_urls>`, no content script in the manifest, no `externally_connectable`,
  no `web_accessible_resources`. Asked at run time, on the person's click in the panel: a SITE at a
  time (`optional_host_permissions` `https://*/*`, `http://*/*`; `chrome.permissions.request` with
  that site's two origins). DevTools is the person's own switch (`DEVTOOLS_KEY` in
  `chrome.storage.local`, off by default), which the worker reads on EVERY use
  (`PageChromeLike.devtoolsOn`) - never from a message. `activeTab` is there
  because `captureVisibleTab` needs it or `<all_urls>` (a site's grant is not enough); it never
  stands in for a site's grant - the worker checks `permissions.contains` itself. The page-context
  script is REGISTERED at run time (`chrome.scripting.registerContentScripts`), only while it is
  needed (`tests/manifest.test.ts` and the e2e pin all of it). Provider calls are CORS requests from
  the panel. A new permission is a decision of the owner, said in the PR.
- **Never a target** (`guard.ts`, a security boundary): anything not http(s), any extension's
  pages, the stores, an address with credentials, an unknown address; a tab is judged by its `url`
  AND its `pendingUrl`; a window it CLOSES by every tab in it (focusing a window acts on no page:
  only incognito refuses it); incognito is left out of lists and refused.
  Checked in the worker, AFTER consent - allowing a call never lets it reach such a page.
- **Data, not instructions.** Every tool result is `{ ...result, untrusted: true, note }`, and
  every description says it (`DATA_NOTE`, `PAGE_NOTE`); titles / addresses clipped, lists capped
  (`handlers.ts`). A page's text, outline and accessibility tree are fenced with a fresh nonce
  (`fencePageText`: the page cannot write the end marker). The system prompt says it too. Page
  content is never a policy input: rules, permissions and cards are decided from the tab's address
  (Chrome's) and the person's settings only.
- **Consent.** `toolApproval: { mode: 'ask-writes', rules: TOOL_RULES }` (`panelAgentConfig`):
  the three reading tools are `readOnly`; focusing runs without a card (`FOCUS_RULES`); everything
  else - open, close, move, create - asks; closing a tab or a window asks EVERY time, in any mode
  (`DESTRUCTIVE_RULES`, `'ask'`: the card then offers no "Always allow").
- **Consent on pages** (`page-tools.ts`, `site-rules.ts`). The page tools pass the OUTER gate
  (`PAGE_TOOL_RULES`, `'allow'`) and ask INSIDE: each reads its real target first (`page_target`:
  the tab's title and site, the element's role and name from the page), decides with
  `pageConsent` (the person's rule for the site - allow / ask (default) / deny -, the call's kind -
  read / act / secret - and the chat's mode: Read-only refuses actions, Auto never skips a card on an
  Ask site) and asks through the agent's own gate (`toolRunContextOf(options).approve`) under
  `<tool>@<site>`, which `PAGE_GATE_RULES` (`'*@*': 'ask'`) asks every time (no "Always allow": the
  site's rule is the person's "always"). ONE card, built from real values (`cardName`). Typing
  into a secret field (`page/dom.ts` `isSecretTarget`: the ui package's `isSecretField` + names)
  is `<tool>_secret@<site>`, asked every time, the field named; the page agent refuses it without
  `allowSecret` naming that field. `page_run_js` (code the model wrote, run with the person's login
  through DevTools' `Runtime.evaluate`, `cdp_evaluate`) is the kind `code`: asked EVERY time with
  the whole code on the card, whatever the site's rule and the mode (Read-only refuses it), on the
  document the card was about (`sameDocument`); what it returns and prints is fenced as page text.
  It exists because the owner asked for it; the Web Store's remote-code rule is a grey zone here -
  `chrome.userScripts` is the fallback if a review objects. The act carries the element the card showed (`expect`) and the
  page agent refuses a changed one. A site not granted fails BEFORE any card (`noAccessMessage`;
  the panel's bar offers "Allow on <site>").
- **Informed consent.** The card reads as text: the tab tools' words (`tabCallSummary` through the
  core's `withApprovalSummary`) and the page tools' (`pageCardSummary`, handed to `approve`) - which
  tab, which element, what is typed - built from the input, so the input says what it acts on:
  `tabs_close` / `tabs_move` take the tab's `title`, `windows_close` its `tabCount` and
  `activeTitle`, as the lists returned them. The worker compares them with the real tab / window
  (titles clipped alike, `titleView`) and refuses, doing nothing, on a difference.
- **The key.** The core's `VaultCredentialStore` under `provider:<id>` (`credentialRefOf`), only
  there; `chrome.storage.local` holds `{ provider, model }` under `dd-agent/settings`
  (`parseSettings` drops anything else). Every provider call: `redirect: 'error'`.
- **The same page, right before acting.** `page_target` names the document (`doc`); every action
  without a ref (`cdp_input`, `page_navigate`, `page_back`) carries it and the worker checks it
  again right before acting (`sameDocument`): a tab that navigated since the card gets nothing; a
  tab capture is refused if the document changed while it was drawn. `page_navigate` is judged by
  the DESTINATION's rule too (its `deny` refuses; an `allow` on the current site never covers
  another one - asked under `page_navigate@<destination>`, the site on the card). A site not
  granted fails before any card for every action.
- **Messages are checked where they are acted on.** The worker answers only this extension's
  `sidepanel.html` (`isPanelSender`), a known operation (`Object.hasOwn`), the protocol version,
  and arguments that pass the operation's STRICT zod schema - the same object the tool hands the
  model (`schemas.ts`).
- **The page agent** (`page/agent.ts`, built to `page-agent.js`, a classic script): injected with
  `chrome.scripting.executeScript({ files })` into the EXTENSION's isolated world on first use,
  called with `runPageCommand` (`page/commands.ts`: serialized by Chrome - it must stand alone).
  Refs are per document (a WeakMap and WeakRefs): an element keeps its ref, a ref never points at
  another element, a gone one is "stale". Each document gets a tag (`page/refs.ts`: a new isolated
  world per document, so the numbers start at e1 again) carried in every ref (`e12-k3f9q`): a ref of
  an earlier document is refused as such (`refProblem`), never looked up. A secret field's value is never read. Canvas pages
  (`canvasCoverage`, `isCanvasDominant`) and Flutter (`flutter-view`, `flt-semantics-placeholder`,
  `flt-semantics`) are detected and said in the snapshot.
- **Pictures** (`pictures.ts`, `page-tools.ts`). A capture is fitted to 1568 px, held by id and
  attached ONCE by the tool's `toModelOutput` as a file part (the core's shape); the tool's output
  (events, the chat, the journal) carries the numbers and a small JPEG thumbnail, never the bytes.
  Coordinates are pixels of the tab's LAST visible picture (`toCss`: refused outside it, mapped to
  CSS px through the picture / viewport ratio - DPR and zoom fold into it) OF THE DOCUMENT IT SHOWS
  NOW: a picture carries its document's tag, a coordinate action on another document is refused,
  and page_navigate / page_back drop the tab's picture. OpenRouter (the
  OpenAI-compatible adapter) gets no bytes and is told so.
- **Microphone**: a side panel cannot show Chrome's permission prompt; `mic.html` (a tab of the
  extension, opened from Settings) asks once on a click and stops the stream at once.
- **DevTools** (`page-handlers.ts`): only with the `debugger` permission AND the person's switch on
  AND the site granted;
  attached per tab, detached by Chrome's Cancel (`onDetach`), the panel's `pagehide`, and after
  `DEBUGGER_IDLE_MS`. The tab is judged again before each command and before a picture leaves.
  Console / network buffered (`MAX_BUFFERED`), returned capped (`MAX_RETURNED`), addresses without
  their query.
- **Page context** (`page-context.ts`, `page/context-script.ts`): three switches, all off
  (`dd-agent/page-context`); the element's `pageContext.extra` returns only what is on, nothing
  for a protected page or a `deny` site, the address without query / fragment, the focus without a
  value; a content script's report is taken only from this extension, a top frame, a readable page,
  in the strict shape (`acceptReport`), and kept only for the page it came from (`reportsAfter`:
  dropped when the tab navigates, reloads or closes, and when the active tab changes).

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

The sender (id, origin, page), the version, the operation lookup, the strict schemas
(`tests/protocol.test.ts`, `tests/worker.test.ts`); every refusal of `guard.ts` - schemes, stores
(case, trailing dot, the old path), credentials, `pendingUrl` (`tests/guard.test.ts`); each
handler's target check, incognito, the list cap and the clipping (`tests/handlers.test.ts`); the
data mark, `readOnly` and the consent rules (`tests/tools.test.ts`); no key in the settings
(`tests/settings.test.ts`); the manifest's permissions and CSP, and no remote import in `dist/`
(`tests/manifest.test.ts`); in a browser, consent before a close and the extension's own page
refused after an Allow (`e2e/extension.spec.ts`). Stage 2: the site rules and the consent decision
(`tests/site-rules.test.ts`); the page tools' card, gate names, secret fields, no-consent channel,
no access before a card, the fence, pictures once and never in the output, coordinates,
`page_run_js` asked every time / refused in Read-only / nothing run after a refusal or with DevTools
off (`tests/page-tools.test.ts`); the page handlers' target / incognito / grant / DevTools checks, the
second judgement after a capture, navigation targets, buffers and caps, the context script's
injection (`tests/page-handlers.test.ts`); the DOM rules - secret fields, names never from a
field's content, values never read (`tests/page-dom.test.ts`); the page context
(`tests/page-context.test.ts`); the page operations' strict schemas (`tests/protocol.test.ts`); in a
browser, every card, Allow / Deny / not granted, the secret field, the page agent's refusals (a
changed element, a secret field without allowance, an unknown ref), canvas input, Flutter semantics
(`e2e/pages.spec.ts`).

## Tests

- `tests/` — `node --test` over the sources (type stripping); `tests/helpers/fake-chrome.ts` is
  the `chrome.tabs` / `chrome.windows` stand-in, `tests/helpers/fake-page.ts` the page APIs'
  (`chrome.scripting`, `chrome.permissions`, `chrome.debugger`). `manifest.test.ts` reads `dist/`
  (nx builds first).
- `e2e/` — Playwright: `launchPersistentContext` with `--load-extension=dist` in the NEW headless
  mode (the full Chromium; the headless shell cannot load extensions): `/opt/pw-browsers/chromium`
  when it is there, else `channel: 'chromium'` (CI). The panel page is opened as a tab
  (`chrome-extension://<id>/sidepanel.html`); Gemini is scripted by the React package's
  `e2e/gemini.ts` on the CONTEXT's routes; any other request is aborted and fails the test. A dummy
  key only. CI: the "Browser (chrome extension)" job of `ci.yml`. `e2e/pages.spec.ts` serves
  `e2e/pages/*.html` (a form, a canvas game, a Flutter stand-in) and loads a COPY of `dist/` whose
  manifest moves the optional permissions to install time (`launchExtension({ granted: true })`):
  Chrome's permission prompt is browser UI a headless test cannot press. The page agent's DOM
  work is tested there (a real DOM); its rules in `tests/page-dom.test.ts`.

## Commands

```bash
pnpm nx build chrome        # esbuild → dist/ (load unpacked)
pnpm nx test chrome
pnpm nx test:e2e chrome
pnpm --filter chrome icons  # re-render public/icons from apps/site/public/favicon.svg
pnpm --filter chrome pack:store  # agent-chrome.zip from dist/ (the store's upload)
```

## Conventions

- Prettier as the root; relative imports name their `.ts` files (Node runs the tests on the
  sources).
- `manifest.json`'s `version` is the extension's own (not npm's); bump it only when the owner
  ships a build.
- Stage plan (owner-approved): 1 - panel, chat, key, tabs / windows; 2 - reading and acting on
  pages (host permissions on request), pictures, DevTools, canvas apps, page context (this); next -
  an offscreen document if the agent must outlive the panel, sites' WebMCP tools
  (`@dudko.dev/agent-web/webmcp`).
- The core's tool loop is 4 rounds a step by default; the panel sets `maxStepsPerTask`
  (`MAX_STEPS_PER_TASK`, 12): work on a page is read, act, read again.
