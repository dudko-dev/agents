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

## The storage switch

The panel is a build of the app, so it can move its data to the new storage as the web app did
(`apps/app/src/switch`). **It is off**: `export const STORAGE_SWITCH = 'off'` in
[`scripts/storage-switch.mjs`](scripts/storage-switch.mjs). For a test or a local build:

```bash
pnpm nx run chrome:build-switch                  # → apps/chrome/dist-switch, the switch on
CHROME_STORAGE_SWITCH=on pnpm nx build chrome    # apps/chrome/dist with it
```

The store's build (`pack:store`) takes the committed line only and refuses anything else.

### Turning it on

The owner's decision, made together with a store release: `STORAGE_SWITCH = 'on'` (and the pin in
`tests/storage-switch.test.ts`) in a pull request of its own, then "Publishing" below.

Before:

1. The web app's move has been live with no open fault.
2. `e2e/move.spec.ts` is green from the released version: `ci.yml` builds it (`CHROME_RELEASE`,
   the commit of `chrome-v1.5.0`; while the switch is off, move it along with each release).
3. Tried by hand in a desktop Chrome: the released tag's build loaded unpacked and used with a
   real key, chats and files, then a build with the switch put into the same folder and the
   extension reloaded.
4. The owner has decided whether to ask for `unlimitedStorage` (the move needs twice what the old
   data takes), and whether the waiting screens may go on saying "tab" in a side panel.

After:

- **Only forward.** Every later version has the switch on. A build without it is refused the moved
  databases: the panel says a newer version has taken the data over, and nothing else
  (`move.spec.ts`). The store takes no lower version, so a fault is fixed by a new version **with**
  the switch.
- The old databases stay (`agent-app*`), and the recovery script of `apps/app/MAINTAINERS.md`
  ("Recovering data after the storage move") is pasted into the panel's console (right-click the
  panel → Inspect).
- Chrome installs a store update only while no page of the extension is open, and a reload closes
  them all: no page of the old version is left to write beside the new store. So the extension
  needs no `which-build` question to its windows, as the web's service worker asks.

## Publishing to the Chrome Web Store

1. Bump `version` in `manifest.json` (a PR of its own; the store takes only a version higher than
   the published one) and merge it.
2. Run the **Publish Chrome extension** workflow (`.github/workflows/publish-chrome.yml`) from
   `main` (Actions → Publish Chrome extension → Run workflow). Tick **staged** for a deferred
   publish: after approval the version waits for **Publish** in the developer dashboard.

The workflow builds the STORE zip (`pack:store`, below), reads the item's status from the store
and skips a version that is already published, in review or staged; it refuses (red, with the
reason) a version older than the published one, a run while another version is still in review
or staged, and a taken-down item. Otherwise it uploads the zip, submits it for review (the store
reviews every submission) and writes the store's before / after status into the job summary.
The zip goes onto a `chrome-v<version>` GitHub release. The API calls are
`.github/scripts/chrome-store.mjs` (its decision is tested by `chrome-store.test.mjs`, in CI).

**Package Chrome extension** (`package-chrome.yml`) still builds the same zip onto the release
WITHOUT a store submission (both use `.github/actions/chrome-store-zip`): for an upload by hand in
the developer dashboard, or to try the store build. Locally:
`pnpm nx build chrome && pnpm --filter chrome pack:store`.

### One-time setup (the owner, by hand)

No secret is stored anywhere: the workflow's GitHub OIDC token is exchanged through Google Cloud
Workload Identity Federation for a short-lived token of a service account, and that service
account is the one the Chrome Web Store account trusts (Chrome Web Store API v2 takes service
accounts: https://developer.chrome.com/docs/webstore/service-accounts).

1. **Google Cloud project** (any; a new one is tidiest), with the APIs enabled:

   ```bash
   PROJECT_ID=<the project id>
   gcloud config set project "$PROJECT_ID"
   gcloud services enable chromewebstore.googleapis.com iamcredentials.googleapis.com \
     sts.googleapis.com iam.googleapis.com
   PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
   ```

2. **The service account** (no IAM roles on the project; the store's dashboard is what grants it):

   ```bash
   gcloud iam service-accounts create chrome-publisher \
     --display-name="Chrome Web Store publisher (GitHub Actions)"
   SA="chrome-publisher@$PROJECT_ID.iam.gserviceaccount.com"
   ```

3. **The Workload Identity pool and provider**, bound to this repository, this workflow on `main`
   and the `release` environment (a token of any other repository, workflow, branch or
   environment is refused by Google):

   ```bash
   gcloud iam workload-identity-pools create github --location=global \
     --display-name="GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc publish-chrome --location=global \
     --workload-identity-pool=github --display-name="dudko-dev/agents publish-chrome" \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.workflow_ref=assertion.workflow_ref,attribute.environment=assertion.environment" \
     --attribute-condition="assertion.repository == 'dudko-dev/agents' && assertion.workflow_ref == 'dudko-dev/agents/.github/workflows/publish-chrome.yml@refs/heads/main' && assertion.environment == 'release'"
   gcloud iam service-accounts add-iam-policy-binding "$SA" \
     --role="roles/iam.workloadIdentityUser" \
     --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/dudko-dev/agents"
   gcloud iam workload-identity-pools providers describe publish-chrome --location=global \
     --workload-identity-pool=github --format='value(name)'   # → CWS_WORKLOAD_IDENTITY_PROVIDER
   ```

4. **The Chrome Web Store developer dashboard** (https://chrome.google.com/webstore/devconsole):
   under **Account**, add the service account's e-mail (`$SA`; a publisher takes one service
   account). Copy the **publisher ID** from **Publisher → Settings**. 2-step verification must be on
   for the account that publishes.

5. **GitHub**: Settings → Environments → `release` (the one publish-vscode uses; keep its
   deployment branch rule to `main`) → **Environment variables** (variables, not secrets: none of
   them is a secret):

   | Variable | Value |
   | --- | --- |
   | `CWS_WORKLOAD_IDENTITY_PROVIDER` | the provider's name from step 3: `projects/<number>/locations/global/workloadIdentityPools/github/providers/publish-chrome` |
   | `CWS_SERVICE_ACCOUNT` | `chrome-publisher@<project id>.iam.gserviceaccount.com` |
   | `CWS_PUBLISHER_ID` | the publisher ID from step 4 |
   | `CWS_ITEM_ID` | optional: the item id (the item's Package tab); the workflow defaults to `jkkejkcocnbfmijgepkmophoamgkngll` |

   A run without one of the first three fails at its first step, naming the missing ones. IAM
   changes can take a few minutes to apply.

Renaming the workflow file, the environment or the repository breaks the provider's condition:
change it in step 3 too.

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

`e2e/move.spec.ts` is the storage move: one installed copy (`e2e/install.ts` - a folder Chrome
loads and a profile) written through the screens by the build without the switch, then the build
with it in the same folder, so the extension keeps its id and storage. Moved and shown the same;
stopped part way (the panel closed, the browser killed, the extension reloaded); two panels at
once; an update while a panel is open; a build without the switch afterwards. `test:e2e` builds
both (`dist-previous`, `dist-switch`); `CHROME_OLD_DIST=<folder>` names another build to write the
data with (CI: the released version). The other specs run on `dist/`; with
`CHROME_STORAGE_SWITCH=on` they run on the new storage.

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
