# chrome — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/chrome`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this project only.

> **Maintainers' material is not in the README.** The README is the user's manual, published on the
> site. Building, testing, publishing, CI, version bumps and how the pictures are made go in
> [MAINTAINERS.md](MAINTAINERS.md) (or here), which the site does not publish; the site's
> `tests/no-maintainer-docs.test.ts` and `scripts/sync-docs.mjs` refuse that material on a page.

"Agent by dudko.dev", a Manifest V3 Chrome extension: THE APP (`apps/app`) in the side panel - its
providers with the person's own keys, models per role, images, web search, voice, memory, skills,
MCP servers, chats and files -, and tools for the browser. Never published to npm; not in `.github/scripts/release-plan.mjs`. The Chrome Web Store
submission is `.github/workflows/publish-chrome.yml`, run by the owner by hand from `main` after a
version bump (the store API v2, keyless: GitHub OIDC → Workload Identity Federation → a service
account the store account trusts; `MAINTAINERS.md` has the setup) - it attaches the zip to a
`chrome-v<version>` release; `package-chrome.yml` builds the same zip without submitting it. Its privacy policy is the site's
`/privacy/` (`apps/site/src/pages/privacy.astro`): a change to what is stored, read or sent changes
that page in the same PR.
The README is the manual; this file is the why.

## Principles

- **The side panel is a build of the app, with a host; nothing of the app is copied.** The owner's
  decision (2026-12-01), after the hand-made panel (`sidepanel.html` + `<dd-agent-chat>` + a
  settings form of its own) fell short: settings pushed the chat down, two "Agent" headers, one
  provider and model, none of the app's settings, no MCP or skills. `scripts/build.mjs` runs the
  app's own Vite in `apps/app` with `APP_HOST=<abs path of src/app-host/index.ts>` and
  `APP_BASE=./` into `dist/app/`; the manifest's `side_panel.default_path` is `app/index.html`.
  The app imports its host through one module id (`#app-host`, `apps/app/src/host/types.ts` -
  its rules are in `apps/app/CLAUDE.md`, "The host seam"). The host (`src/app-host/`) ADDS: the
  tab / window / page tools with their rules (put OVER the app's - `withHostRules`), a paragraph
  of the instruction, `maxStepsPerTask` 12, the page context, Settings → Browser
  (`BrowserTab.tsx`: page access per site, DevTools, sites' own tools (WebMCP), the microphone,
  the three page-context switches), the bar above the composer (`SiteBar.tsx`: "Allow on <site>", the site's rule, and
  while a card waits on an Ask site "Always allow on <site>"), and the chat's `micDenied` label
  (no address bar in a side panel: it points to Settings → Browser → Microphone), the models on
  this device (the app's worker named by the host: transformers.js + onnxruntime-web's WebAssembly
  bundled, ~3.7 MB of the zip - the owner's decision 2026-12-01; only the weights are downloaded,
  data; the app's build for a host cuts transformers.js' jsDelivr default out) and the MCP sign-in
  through `chrome.identity.launchWebAuthFlow` (`AppHost.oauth`: the redirect URI
  `chrome.identity.getRedirectURL('mcp')` = `https://<id>.chromiumapp.org/mcp`; what comes back
  is taken only from that address and with the request's `state` - the app's `hostedOAuthReturn`,
  tested with mutation checks - before the core checks the state again and exchanges the code;
  the `identity` permission, owner-approved 2026-12-01). The client: `src/oauth-client.ts` -
  for the published id's address EXACTLY (`STORE_EXTENSION_ID`, the store item
  `publish-chrome.yml` uploads to) the client ID metadata document
  `https://agent.dudko.dev/oauth/chrome.json` (the site's `public/oauth/chrome.json`, checked by
  its `assemble.mjs`; client_name the manifest's name, that one redirect, `application_type`
  "web"); any other id (an unpacked build) sends no document and registers itself (DCR), as does
  every build with a server without CIMD (`AppHost.oauth.clientMetadataUrl`; the app never sends
  its own document with a host's redirect). A new id means a new redirect in that document first. It turns OFF: the PWA, "Chat on this
  device" (WebLLM downloads model libraries - code; none of its modules, nor its catalogue of the
  libraries' addresses, is in the build: `AppHost.deviceChat` is the web host's only) and the
  document converters (licensed to agent.dudko.dev/app/ only). The host
  never duplicates an app setting: a change the extension needs in the app is made in the app
  (or its seam), with the app's tests. The extension's storage is its own origin: nothing is
  shared with agent.dudko.dev, and that is expected. pnpm strictness: the host imports only what
  `package.json` declares (`react`, `@types/react` at the app's versions; `app` as a dev
  dependency so nx builds what the app needs first) - one React in the build (the app's
  `resolve.dedupe`). MCP Apps do not run here (their sandbox page answers the site's address).
- **The storage switch is on, and stays on** (`scripts/storage-switch.mjs`; `MAINTAINERS.md`,
  "The storage switch"): once a version with it is published, none without it may be, the store's
  "Rollback" included (1.5.0 shows moved data as a first run). The app's own
  switch and move (`apps/app`, `src/switch/`) do all the work: the panel adds only its own words
  where the app says "tab" (`app-host/switch-texts.ts`, every language of the app). `build.mjs`
  always tells the app's Vite `on` or `off` (a variable of the web app's never reaches the panel),
  the store's build takes the committed line only, and `tests/manifest.test.ts` reads `dist/` for
  the switch's marks. What differs from the web page: no
  service worker of the app (the extension's answers none of the switch's messages, and
  `update()` on it never settles - `apps/app`'s `pwa/reload.ts` asks none where the host has no
  PWA), no paths (one address, `app/index.html`), and an update that closes every page.
- **The panel runs the agent; the service worker runs `chrome.*`.** The side panel (the app)
  builds the agent; every
  browser call is ONE message to the service worker (`protocol.ts`), which owns the `chrome.tabs`
  / `chrome.windows` calls (`handlers.ts`) and the page calls (`page-handlers.ts`:
  `chrome.scripting`, `captureVisibleTab`, `chrome.debugger`). This keeps the agent movable to an
  offscreen document later without touching the tools. The worker holds no key and no model; its
  only state is the DevTools sessions it attached (buffers of console / network, the panels that
  use each, an idle detach).
- **The composition is the app's, the work is the libraries'.** Screens, settings, chat, consent, vault, tool loop:
  the app, the React package and the core. A change the extension needs in them is made THERE, with its tests and
  docs (a release follows separately) - never a patch or a copy here.
- **No remote code.** Everything is in the package: the app (Vite) with the core, the providers'
  SDKs, SQLite, QuickJS and onnxruntime-web (WebAssembly from the package's own files: the CSP is
  `script-src 'self' 'wasm-unsafe-eval'`, owner-approved), the worker and the page scripts
  (esbuild). The app
  builds its models itself (never the core's registry, which imports providers by a variable
  specifier). `tests/manifest.test.ts` lists every bare import left in `dist/` (only the core's
  unused optional peers) and fails on a new one, on any import from the network, on any address
  of a script / module / WebAssembly file or of a code CDN (mutation: transformers.js' jsDelivr
  default left in fails it), and on any file or code of the features left out (`pdf_to_md`,
  `vectorize_core`, WebLLM's `MLCEngine` and its libraries' addresses; the only WebAssembly is
  SQLite's, QuickJS's and onnxruntime's - mutation: the web app's `dist` fails it). zod runs `jitless` (the app's `zod-config.ts`): the CSP
  refuses eval.
- **Minimal permissions.** At install `sidePanel`, `storage`, `tabs`, `scripting`, `activeTab`,
  `debugger` (Chrome cannot ask for it later: in `optional_permissions` it is dropped, and
  `permissions.request` refuses it), `identity` (the MCP sign-in only; no Google account is read),
  `unlimitedStorage` (no warning of its own; Chrome does not evict the data, and
  `navigator.storage.estimate` answers the real free space, which the move's check of room needs -
  without it Chrome answers 10 GiB however full the disk is) - no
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
  (`fencePageText`: the page cannot write the end marker); so are a snapshot's `title` and `url`
  (clipped like the tab lists') and DevTools' console messages and requests (one block each, a line
  a row). The system prompt says it too. Page
  content is never a policy input: rules, permissions and cards are decided from the tab's address
  (Chrome's) and the person's settings only.
- **Consent.** `TOOL_RULES` (`panelRunTools`), which the app puts over its own rules, in the
  app's mode (`ask-writes` by default; the composer's switch):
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
  site's rule is the person's "always"). Auto never skips a card on an Ask site - kept, the
  owner's rule; so while such a card waits the panel says why and offers the site's rule right
  there ("Always allow on <site>", `PageToolDeps.onAsk` → `SiteBar.tsx`: the person's own click
  sets the rule to Allow, the card still waits for its answer). ONE card, built from real values (`cardName`). Typing
  into a secret field (`page/dom.ts` `isSecretTarget`: the ui package's `isSecretField` + names)
  is `<tool>_secret@<site>`, asked every time, the field named; the page agent refuses it without
  `allowSecret` naming that field. `page_run_js` (code the model wrote, run with the person's login
  through DevTools' `Runtime.evaluate`, `cdp_evaluate`) is the kind `code`: asked EVERY time with
  the whole code on the card, whatever the site's rule and the mode (Read-only refuses it), on the
  document the card was about (`sameDocument`); what it returns and prints is fenced as page text.
  It exists because the owner asked for it, and it is NOT in the Chrome Web Store's build (the
  owner's decision, 2026-12-02: the store's remote-code rule): `src/edition.ts`'s
  `STORE_EDITION` (`__HOST_EDITION__`, esbuild's `define` and the app's Vite through
  `APP_HOST_EDITION`, `build.mjs --store`) drops the tool, its card line, `cdp_evaluate`'s schema
  and handler from the bundle, and `pack:store` refuses a zip that still names any of them
  (`scripts/store-check.mjs`, `tests/store.test.ts`). Keep every piece of that tool inside a
  `STORE_EDITION ? {} : {...}` branch. `chrome.userScripts` is the way to bring it to the store. The act carries the element the card showed (`expect`) and the
  page agent refuses a changed one. What the extension cannot see into - the focus in a frame or in
  a CLOSED shadow root (`page/agent.ts` `unseen`: `chrome.dom.openOrClosedShadowRoot`, only on
  elements a page can attach one to - a field's own inner parts are not one), an element by ref that
  is one - is `secret`: asked every time, the card says the field cannot be seen (`unseenField`).
  `page_press_key`'s card names what has the focus. Enter after typing (`submit`) is the page's
  first: a form is sent only when no handler cancelled keydown / keypress, never from a textarea.
  A site not granted fails BEFORE any card (`noAccessMessage`;
  the panel's bar offers "Allow on <site>").
- **The card shows all it asks about** (`assertShowable`): a card whose text is over the core's
  `APPROVAL_SUMMARY_CHARS` (the chat cuts there) is refused before it is shown, and so is a value
  the model wrote (`code`, `text`, `input`) with a character the card drops (`HIDDEN_CHARS`:
  control, zero-width, direction marks); a site tool's input has those written as `\u` escapes
  (`escapeHidden`) - the same JSON shown and sent.
- **Informed consent.** The card reads as text: the tab tools' words (`tabCallSummary` through the
  core's `withApprovalSummary`) and the page tools' (`pageCardSummary`, handed to `approve`) - which
  tab, which element, what is typed - built from the input, so the input says what it acts on:
  `tabs_close` / `tabs_move` take the tab's `title`, `windows_close` its `tabCount` and
  `activeTitle`, as the lists returned them. The worker compares them with the real tab / window
  (titles clipped alike, `titleView`) and refuses, doing nothing, on a difference.
- **The keys** are the app's (its vault, its `providerFetch`: `redirect: 'error'`); none in
  `chrome.storage`, which holds the site rules, the page-context switches, the DevTools switch and
  the WebMCP switch only. A key of the hand-made panel (the core's default vault, `provider:<id>`) is not
  read: the person connects the provider again.
- **The same page, right before acting AND reading.** `page_target` names the document (`doc`);
  every action without a ref (`cdp_input`, `page_navigate`, `page_back`) and EVERY read
  (`page_focused`, `page_snapshot`, `page_scroll`, `page_wait`, `page_semantics`, `page_capture`,
  `cdp_console`, `cdp_network`, `cdp_accessibility`, `webmcp_list`; a schema without `doc` fails
  `tests/protocol.test.ts`) carries it: a tab that navigated since the card gets nothing. A page
  agent command carries it as `on` and is refused by any other document's agent (no navigation fits
  in between); DevTools reads check it before and after; a tab capture is refused if the document
  changed while it was drawn. Keys and text (`cdp_input`) also name what had the focus (ref and
  whether secret), checked again before they are sent; an input that took the tab to another site
  brings back no picture (`movedTo`). `page_navigate` is judged by
  the DESTINATION's rule too (its `deny` refuses; an `allow` on the current site never covers
  another one - asked under `page_navigate@<destination>`, the site on the card). A site not
  granted fails before any card for every action.
- **Messages are checked where they are acted on.** The worker answers only this extension's
  side panel page, `app/index.html` (`PANEL_PATH`, `isPanelSender` - not its workers, not
  `mic.html`), a known operation (`Object.hasOwn`), the protocol version,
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
  and page_navigate / page_back drop the tab's picture. The bitmaps of `MAX_KEPT_PICTURES` tabs are
  kept, a closed tab's is dropped. OpenRouter (the
  OpenAI-compatible adapter) gets no bytes and is told so.
- **Microphone**: a side panel cannot show Chrome's permission prompt; `mic.html` (a tab of the
  extension, opened from Settings → Browser) asks once on a click and stops the stream at once;
  the chat's `micDenied` says so (`CHAT_LABELS`, the host's `chatLabels`).
- **DevTools** (`page-handlers.ts`): only with the `debugger` permission AND the person's switch on
  AND the site granted;
  attached once per tab (calls at once share the attach), detached by Chrome's Cancel (`onDetach`),
  the `pagehide` of the last panel that used it (`debugger_detach` `own`, by the sender's
  `documentId` - each window has its own panel; the switch turned off detaches all), and after
  `DEBUGGER_IDLE_MS`. The tab is judged again before each command and before a picture leaves.
  Console / network buffered (`MAX_BUFFERED`), returned capped (`MAX_RETURNED`), addresses without
  their query; the buffers are of ONE site (`forget`: CDP's `Page.frameNavigated` of the main
  frame - `Page.enable` right after the attach - and, as a backstop, the tab's address at each use),
  emptied when the tab moves to another but for that load's own requests (`loaderId`).
- **Sites' own tools (WebMCP)** (`site-tools.ts`, `webmcp.ts`, `page/webmcp-page.ts`; stage 3).
  OFF by default: the person's switch (`WEBMCP_KEY`, `dd-agent/webmcp`, Settings → Browser), read
  THREE times - the host mounts `site_tools_list` / `site_tool_call` only while it is on
  (`withSiteTools`: off = the part unchanged, no tool, no rule, no word of the instruction; on, a
  change rebuilds the agent), each tool reads it at its call (`SiteToolDeps.enabled`), and the
  worker reads storage on every use (`PageChromeLike.webmcpOn`; absent = off) BEFORE it reads the
  tab. Then the page tools' checks: `target` / `granted` (guard.ts, incognito, the site's grant).
  WebMCP lives in the page's OWN world, so the worker runs `runWebMcpCommand` there
  (`executeScript({ world: 'MAIN', func })`, top frame only; it must stand alone - serialized).
  The page can redefine anything that function touches, so it only gathers strings cut to a
  size and DECIDES nothing; everything it returns passes `sanitizeToolList` / `sanitizeCallReply`
  in the worker (a name of `SITE_TOOL_NAME` - the specification's charset, ≤ 128 -, the first of a
  name, ≤ `MAX_SITE_TOOLS`, descriptions one line ≤ 1000, schemas JSON objects ≤ 6000 else an
  empty object schema, a list ≤ `MAX_SITE_LIST_CHARS` as a whole - schemas dropped first -, results
  ≤ 12 000, errors ≤ 200, a finite `more`, a timeout). A site's error is returned as data (`failed`,
  fenced), never as the error's own words; a call that timed out is said to have possibly run; a document
  that changed during the call is reported (`pageChanged`); every outcome but a result or the
  site's error once the call started - no answer (a tool that navigated), an injection that failed
  - says it MAY HAVE RUN. The call is injected with Chrome's `documentIds` of the document just
  checked (`docWithId`: the tag and the id from one answer), so it runs in that document or not
  at all. The core's
  `@dudko.dev/agent-web/webmcp` is mirrored, not imported (it cannot run in a page's world from
  here): the same two consumer shapes - `getTools` / `executeTool` on `document.modelContext` or
  `navigator.modelContext`, and Chrome's preview `navigator.modelContextTesting` - and the same
  MCP-text unwrapping of a result (`readSiteResult`). Consent (`siteToolConsent`): listing is
  reading (`pageConsent`'s `read`); a CALL acts as the person with their login on that site - asked
  EVERY time (`site_tool_call@<site>`, `PAGE_GATE_RULES`, no "Always allow"), whatever the site's
  rule and the mode (Auto too), refused on a Deny site and in Read-only (a site's `readOnlyHint` is
  its claim: shown as such, never trusted), the card naming the site, the tab, the tool and the
  whole input; no `onAsk` offer for a call (the rule would not skip it). The call carries the card's
  `site` and `doc`; the worker refuses another site or document (`sameDocument`) before the page.
  Input is JSON text ≤ `MAX_SITE_INPUT_CHARS`, checked in the panel before anything and in the
  strict schema. Names, descriptions, schemas, results and errors go to the model fenced
  (`fencePageText`) with `SITE_TOOLS_NOTE`.
- **Page context** (`page-context.ts`, `page/context-script.ts`): three switches, all off
  (`dd-agent/page-context`); the chat's `pageContext.extra` (the host's `usePageContext`) returns only what is on, nothing
  for a protected page or a `deny` site, the address without query / fragment, the focus without a
  value; a content script's report is taken only from this extension, a top frame, a readable page,
  in the strict shape (`acceptReport`), and kept only for the page it came from (`reportsAfter`:
  dropped when the tab navigates, reloads or closes, and when the active tab changes). An update
  of the extension drops the registered script: the panel puts it back at its start
  (`app-host/browser.ts` `start`, `e2e/update.spec.ts`).

## Guards (each with a test and a mutation check - list them in the PR when you touch one)

The storage switch on by default, its override, the store's build refusing another value
(`tests/storage-switch.test.ts`) and `dist/` holding the switch only when asked
(`tests/manifest.test.ts`); the panel's words on the move's screens (`tests/switch-texts.test.ts`);
in a browser, the move (`e2e/move.spec.ts`).

The sender (id, origin, page), the version, the operation lookup, the strict schemas
(`tests/protocol.test.ts`, `tests/worker.test.ts`); every refusal of `guard.ts` - schemes, stores
(case, trailing dot, the old path), credentials, `pendingUrl` (`tests/guard.test.ts`); each
handler's target check, incognito, the list cap and the clipping (`tests/handlers.test.ts`); the
data mark, `readOnly` and the consent rules (`tests/tools.test.ts`); the manifest's permissions
and CSP, no remote import in `dist/`, the panel is the app, and nothing of the features left out
in `dist/` (`tests/manifest.test.ts`); the host's rules over the app's (`apps/app/tests/host.test.ts`); in a browser, consent before a close and the extension's own page
refused after an Allow (`e2e/extension.spec.ts`). Stage 2: the site rules and the consent decision
(`tests/site-rules.test.ts`); the page tools' card, gate names, secret fields, no-consent channel,
no access before a card, the fence, pictures once and never in the output, coordinates,
`page_run_js` asked every time / refused in Read-only / nothing run after a refusal or with DevTools
off, the Ask-site offer (`onAsk`: only for the site's rule, answered or refused)
(`tests/page-tools.test.ts`); the page handlers' target / incognito / grant / DevTools checks, the
second judgement after a capture, navigation targets, buffers and caps, the context script's
injection (`tests/page-handlers.test.ts`); the DOM rules - secret fields, names never from a
field's content, values never read (`tests/page-dom.test.ts`); the page context
(`tests/page-context.test.ts`); the page operations' strict schemas (`tests/protocol.test.ts`);
every read's document, the focus checked again, one-site buffers, one attach, the panels' shares and
no picture of another site (`tests/page-handlers.test.ts`), the unseen focus asked every time, the
fences and the pictures' cap (`tests/page-tools.test.ts`), the script registered again and a
panel's own detach (`tests/app-host.test.ts`); Enter sent once, frames and closed roots, the
console of one site and the update in a browser (`e2e/pages.spec.ts`, `e2e/update.spec.ts`); in a
browser, every card, Allow / Deny / not granted, the secret field, the page agent's refusals (a
changed element, a secret field without allowance, an unknown ref), canvas input, Flutter semantics
(`e2e/pages.spec.ts`). Stage 3 (`tests/webmcp.test.ts`): the name charset / length / duplicates,
the caps (tools, description, schema, result, input), the page function's shapes, the switch -
not mounted, refused in the tool, refused in the worker before any tab read -, refused targets
(protected, incognito, leaving, not granted) with no script run, the MAIN world and top frame, the
call's site and document checked again, the strict `webmcp_call` schema, a call asked every time
(Allow site, Auto), Deny at the card sends nothing, Deny site / Read-only / not granted refused
with no card, the fence and the mark; in a browser (`e2e/webmcp.spec.ts`), the list's card, a
call's card, Deny adds nothing, Allow adds once and the result reaches the model, and the switch
off offers no site tool.

## Tests

- `tests/` — `node --test` over the sources (type stripping); `tests/helpers/fake-chrome.ts` is
  the `chrome.tabs` / `chrome.windows` stand-in, `tests/helpers/fake-page.ts` the page APIs'
  (`chrome.scripting`, `chrome.permissions`, `chrome.debugger`). `manifest.test.ts` reads `dist/`
  (nx builds first).
- `e2e/` — Playwright: `launchPersistentContext` with `--load-extension=dist` in the NEW headless
  mode (the full Chromium; the headless shell cannot load extensions): `/opt/pw-browsers/chromium`
  when it is there, else `channel: 'chromium'` (CI). The panel page is opened as a tab
  (`chrome-extension://<id>/app/index.html`) at the panel's size (400 x 800), Google connected
  through the app's onboarding; Gemini is scripted by the app's `e2e/providers.ts` (the model
  listing too) on the CONTEXT's routes; any other request is aborted and fails the test. Over 40
  tools the core's tool search is on (the app's tools and the browser's): the scripted planner
  names the step's tools (`suggestedTools`), as a real planner does from the catalogue.
  `CHROME_RENDERS=<dir>` writes the panel's renders. A dummy
  key only. CI: the "Browser (chrome extension)" job of `ci.yml`. `e2e/pages.spec.ts` serves
  `e2e/pages/*.html` (a form, a canvas game, a Flutter stand-in) and loads a COPY of `dist/` whose
  manifest moves the optional permissions to install time (`launchExtension({ granted: true })`):
  Chrome's permission prompt is browser UI a headless test cannot press. The page agent's DOM
  work is tested there (a real DOM); its rules in `tests/page-dom.test.ts`.

## Commands

```bash
pnpm nx build chrome        # esbuild + the app's Vite (APP_HOST) → dist/ (load unpacked)
pnpm nx run chrome:build-switch    # dist-switch/: the same with the storage switch on
pnpm nx test chrome
pnpm nx test:e2e chrome
pnpm --filter chrome icons  # re-render public/icons from apps/site/public/favicon.svg
pnpm --filter chrome pack:store  # agent-chrome.zip from dist/ (the store's upload)
node apps/chrome/scripts/screenshots.mjs  # the README's docs/screenshots/ (e2e/screenshots.spec.ts)
```

The README's screenshots (`docs/screenshots/`) come from `e2e/screenshots.spec.ts` (skipped
unless `CHROME_SCREENSHOTS=<dir>`), run by `scripts/screenshots.mjs`, which composes the page and
the panel and quantizes the PNGs; the zip (`pack.mjs`, `dist/` only) carries none. Render them
again after a visible change to the panel and commit them.

## Conventions

- Prettier as the root; relative imports name their `.ts` files (Node runs the tests on the
  sources).
- `manifest.json`'s `version` is the extension's own (not npm's); bump it only when the owner
  ships a build.
- Stage plan (owner-approved): 1 - panel, chat, key, tabs / windows; 2 - reading and acting on
  pages (host permissions on request), pictures, DevTools, canvas apps, page context; 3 - sites'
  WebMCP tools (done: `site-tools.ts`, mirroring `@dudko.dev/agent-web/webmcp`); later - an
  offscreen document if the agent must outlive the panel (not built: the agent lives in the
  panel, and the tools already go through the worker, so moving it touches no tool).
- The core's tool loop is 4 rounds a step by default; the panel sets `maxStepsPerTask`
  (`MAX_STEPS_PER_TASK`, 12): work on a page is read, act, read again.
