# app — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/app`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this project only.

The everyday agent at **https://agent.dudko.dev/app/**: a Vite + React PWA built on
`@dudko.dev/agent-web-react` and `@dudko.dev/agent-web`. Private, never published. The site's
build copies `dist/` to `/app/` (`apps/site/scripts/assemble.mjs`); there is no deployment of
its own.

## Principles

- **Everything in the browser.** Each model call goes from the page straight to the provider
  with the user's own key (Google, Anthropic, OpenAI, OpenRouter, Cloudflare AI Gateway). No
  relay, no proxy, no Worker route of any kind - do not add one. A provider that refuses browser
  calls is said so in words (`err.cloudflare`), not routed around.
- **Keys at rest are the core's vault only**: `VaultCredentialStore` (AES-GCM, non-extractable
  key, IndexedDB). Never in `localStorage`, `sessionStorage`, a cache, a URL or a log.
  `e2e/app.spec.ts` ("the key at rest") scans every store; `tests/listing.test.ts` and
  `tests/registry.test.ts` pin that keys travel in headers only.
- **One storage namespace.** Every database, store, cache and `localStorage` key is named in
  `src/storage.ts` (`STORAGE`, `storageKey`); `tests/storage.test.ts` scans `src/` and fails on a
  store opened with another name. Cross-tab sync is the libraries' job: `onOtherTabChange` is the
  seam, inert until they provide it - do not build a mechanism here.
- **The app composes, the libraries do.** Agent logic stays in the core, UI in the React package
  (`AgentChat` configured by props, labels, slots). What the app cannot do through their public
  API is a proposal for them, not a patch in `node_modules` or a copy here.
- **Tiers from the provider's own listing.** `src/models/tiers.ts` is pure and unit-tested on
  recorded-shape fixtures (`tests/fixtures/`, fields only, no key). Only the listing and the
  user's overrides are stored; the picks are recomputed, so a better table helps old installs.
- **Consent as the core does it.** `toolApproval` defaults to `ask-writes`: `run_js` is a write
  for consent, so it asks (the card shows the code); `run_sql` / `sql_tables` are read-only (one
  in-memory database per run, nothing outside it). Do not weaken the default.
- **Files are data, and stay on the device.** The workspace is the core's `VirtualFileSystem`
  in a database of its own (`STORAGE.files`). PDF → Markdown and raster → SVG run in Web Workers
  in the browser (`@dudko.dev/pdf-to-md-core`, `@dudko.dev/vectorize-core`: Rust compiled to
  WebAssembly, no other code loaded, no network). A file's name, a path from the model, a CSV's
  header, an SVG's markup and an HTML file's content are never trusted: `src/files/names.ts`,
  `tools/docs/svg.ts`, `tools/docs/sniff.ts`, `tools/sql/load.ts` are the guards (below).
- **Every string through the catalog.** `src/i18n/en.ts` is the source (`MessageKey`); 32 more
  locales are lazily loaded chunks. A new key goes into every catalog in the same change
  (`tests/i18n.test.ts` fails on a missing key, a placeholder mismatch or a missing plural form).
  `reviewed: false` (machine-made, no native review) for `ht`, `qu`, `gn` only.

## Layout

- `src/main.tsx` — boot: settings, locale detection, catalog, `<html lang>`, the root
  `ErrorBoundary` ("Reload" / "Reset this chat": never a blank page), SW registration (production
  only). `src/App.tsx` — screens (start → connect → tiers → chat, settings), the chat provider
  (`roles.chat`); the chat itself is `ui/ChatRoute.tsx`, a lazy chunk (core, `ai`, zod, the React
  package's chat) loaded after onboarding and precached.
- `src/storage.ts` — the namespace (see above), incl. the `files` database (the workspace; its
  own, so clearing files never touches keys), the not-yet-opened `knowledge` database, and
  `DATABASES` ("delete everything").
- `src/files/` — `workspace` (`Workspace`: the core's `VirtualFileSystem` on `STORAGE.files`, plus
  `onWriteFailure` - a write that failed is said in the chat - and `writeOwn`), `names`
  (`safeFileName`, `workspacePath`, `outputPath`: a name is one segment, a model's path cannot
  leave the workspace, an output has the extension of what was made), `limits`, `errors` (the size
  cap / the browser's quota as catalog sentences), `attach` (the composer's `convertFile`: a PDF is
  kept and becomes Markdown; an image or file the chat model cannot read is refused in words).
- `src/providers/` — one module per provider (`google.ts`, `anthropic.ts`, `openai.ts`,
  `openrouter.ts`, `cloudflare.ts`), each a `ProviderDef` (`def.ts`: fields, `list`, `chat`,
  `classify`, `isChat`, `isUnavailable`, how an unanswered request is said; later phases add their
  factories there); `registry.ts` is a record of them - nothing else branches on a provider's
  name. `list/*.ts` — each provider's listing with its zod schema (`list/common.ts`: a model that
  does not fit is dropped, a page that does not fit is `bad-response`), lazy chunks. `http.ts` —
  `providerFetch` (`redirect: 'error'` on every provider call, the SDKs' too) and the listings'
  size cap. `cloudflare.ts` checks account and gateway ids where the URL is made. `errors.ts`,
  `user-error.ts` (`toUserError`: every error of a key check or a run as a catalog sentence - never
  the provider's text; `providerMarker` is what a run's error may contain), `unavailable.ts`
  ("this model is not available to this key"; `tests/unavailable.test.ts` + mutation checks),
  `cloudflare-models.ts`, `types.ts`.
- `src/models/image.ts` — the image role: `pickImageModel` (pure, from the listing:
  `ProviderDef.image.rank`, the person's choice on top), `resolveImageProvider`, `readsImages`.
  A provider makes images only where its AI SDK package has an image model (`ProviderDef.image`:
  Google - the Gemini image models -, OpenAI, OpenRouter; not Anthropic, not Cloudflare's
  gateway). `watchImageModel` (`models/watch.ts`): a refusal is reported with a marker and
  rethrown - one request, no retry, no other model.
- `src/models/` — `families` (the family tables as one dated `FAMILY_DATA`; `tests/families.test.ts`
  fails when a fixture's newest model is in no family - update the data, or list it under
  `reviewedOutside`), `classify` (through the registry), `tiers` (`pickTiers`, `applyOverrides`,
  `runWindow`, staleness: 7 days), `store` (the ONE owner of listings, overrides and refresh;
  `useModels` via `useSyncExternalStore` - Settings' re-check is the picks everywhere), `watch`
  (every built model is wrapped: "unavailable" → `ModelUnavailableError`, any other provider error
  → the same `APICallError` with the marker in place of the provider's text, retryability kept).
- `src/state/` — `vault` (the core's `IndexedDBVault`: connected providers by their refs, nothing
  decrypted; a credential is decrypted at use and never held in React state - an e2e test walks
  the fiber tree for the key), `credentials` (refs `app:<provider>`, fields as JSON), `settings`
  (versioned `v`, `migrateSettings`; `roles` per capability - `chat` now, `image` / `speech` /
  `transcription` / `embeddings` / `decision` / `search` for later phases), `models-db`,
  `use-connections` (ids + a version per provider; `navigator.storage.persist()` after the first
  key), `wipe` ("Delete everything on this device").
- `src/agent/` — `instructions` (the system instruction: run-stable, answers in the user's
  language, when to compute with `run_js` / `run_sql`; `describeContext` carries the date),
  `use-app-agent` (the core config: model = medium, planner + synthesizer = smart,
  `executorTiers` light = cheap / strong = smart with escalation, compaction at the smallest
  window, sandbox, SQL tools, skills, memory; keyed on the credential's version, never the
  secret), `use-unavailable` (the models a run could not use, said in the chat with a button to
  Models; nothing stored, replaced or retried).
- `src/tools/sql/` — `run_sql` / `sql_tables`: `guard` (text checks, a first line: ATTACH /
  DETACH, `load_extension`, the size-cap PRAGMAs however quoted, `VACUUM INTO`, length), `engine`
  (the bounds that hold: `max_page_count`, temp storage in memory, `SQLITE_LIMIT_LENGTH`,
  `SQLITE_LIMIT_ATTACHED` = 0, the authorizer - no pragma writes outside `PRAGMAS_WITH_ARGUMENT`,
  no temp objects, no ATTACH, no `load_extension` - and `sqliteModuleOptions`: the WebAssembly
  memory's maximum bounds everything SQLite allocates, as this build has no heap-limit API),
  `cap` (rows bounded as they arrive: cells cut, a byte budget), `limits`, `client`, `sql.worker`,
  `tools`, and `load` (`sql_load_file`: a workspace CSV / TSV / JSON / JSON Lines file as a table -
  the header becomes checked column names, cells are bound parameters, rows / columns / characters
  bounded, all or nothing). Security boundary: every guard has a test in `tests/sql.test.ts` /
  `tests/sql-load.test.ts` and a mutation check.
- `src/skills/` — built-in skills (`run-js/SKILL.md`, `sql/SKILL.md`, `files/SKILL.md`).
- `src/pwa/` — `manifest`, `sw-core` (pure: pages are never stored at run time - an OAuth
  callback's query must not reach Cache Storage - offline they get the shell; `/assets/` kept only
  as script / style / wasm / font / image; answers only from the app's own `agent-app-shell-*`
  caches; an old version's cache kept while other windows are open), `sw` (one classic script; the
  install fails, and leaves no cache, when a shell file is not a 200; it never skips waiting by
  itself), `register` + `use-update` + `update-policy` (a new version takes over at once when idle,
  after "Update ready - Reload" during a run or a draft), `install` + `use-install`.
- `src/i18n/` — `en` (source), `locales/*`, `detect`, `format`, `agent-labels`. Add a key to every
  catalog with `node scripts/add-i18n-key.mjs <key> <after-key> <texts.json>`.
- `src/ui/` — the screens and their parts (`WorkspacePanel`: the React package's `FilesPanel`
  with the app's upload and "Delete all files"; `SvgPicture`: an SVG file as an `<img>`, never as
  markup; `ChatScreen` passes `htmlPreview={false}` - an HTML file is shown as its source, the
  page's CSP has no frames; `markdown/`: the answers' Markdown - a linear scanner,
  elements only, links only http(s) / mailto, parses cached by content); `src/app.css`.
- `src/zod-config.ts` — zod `jitless` (its `new Function` probe is a CSP violation), imported first
  wherever zod comes in.
- `vite.config.ts` — the app shell plan (entry, the chat route, the run_js and run_sql workers'
  files from their own builds), and the worker output nothing loads left out (QuickJS's debug /
  asyncify variants, SQLite's Worker1 and OPFS proxy). The two document workers
  (`LAZY_WORKER_ENTRY`) are NOT in the shell: megabytes of WebAssembly are fetched at first use
  and kept by the service worker's run-time cache of `/assets/`.
- `tests/` — `node --test` over the pure modules (and real SQLite on Node).
- `e2e/` — Playwright over the BUILT app (`vite preview` under `/app/`): every provider answered
  by `page.route` (`e2e/providers.ts`), never a real API; every spec uses `e2e/test.ts`.
  `playwright.site.config.ts` runs the same suite against the built SITE served with
  `apps/site/public/_headers` (`e2e/serve-site.mjs`): the app under its Content-Security-Policy,
  and a test fails on any violation (page, worker or service worker).

## Commands

```bash
pnpm nx build app        # vite build → dist (sw.js, manifest.webmanifest, hashed assets)
pnpm nx test app         # node --test tests/*.test.ts
pnpm nx test:e2e app     # Playwright over the built app (builds first)
pnpm nx build site && pnpm --filter app run test:e2e:site   # the same, under the site's CSP
pnpm nx typecheck app && pnpm nx format:check app
```

## Conventions

- Prettier as the root (`src/**/*.{ts,tsx,css}`, `tests`, `e2e`, the configs).
- Imports with `.ts` / `.tsx` extensions (Vite and Node's type stripping both read them).
- A new provider: `PROVIDER_IDS` (`types.ts`), its module `providers/<id>.ts` (a `ProviderDef`) and
  `list/<id>.ts` (zod schema + listing) with a fixture and tests, an entry in `PROVIDERS`, its family
  data in `FAMILY_DATA`, its host in the CSP's `connect-src` (`apps/site/public/_headers`), its
  catalog strings in every locale, and an e2e route in `e2e/providers.ts`.
- The CSP for `/app/*` is in `apps/site/public/_headers`; a change to it, or anything new the app
  loads, is proved by `test:e2e:site` (zero violations). The files phase changed nothing in it:
  the converters are same-origin module workers and WebAssembly (`'wasm-unsafe-eval'`), pictures
  are `data:` / `blob:` images, and image generation calls the providers' hosts already listed.
- A new image provider: `ProviderDef.image` (`is`, `rank`, `build`) with
  `capabilities: CHAT_AND_IMAGES`, its listing keeping the image models (bump `LISTING_SCHEMA` in
  `models/tiers.ts` when what is kept of a listing changes: stored listings are then read again),
  tests in `tests/image.test.ts`.
- A new tool that takes a path from the model: `workspacePath` (and `outputPath` for what it
  writes) from `src/files/names.ts`, never the string as given.
- The site serves `/app/assets/*` immutable and `/app/sw.js` + the manifest `no-cache`
  (`apps/site/public/_headers`); `assemble.mjs` checks that `dist/` has the page, the worker and
  a manifest whose `id`, `scope` and `start_url` are `/app/`.
