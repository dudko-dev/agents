# @dudko.dev/agent-store-indexeddb - instructions for Claude

Published on npm (`release-plan.mjs` lists it). It is the IndexedDB backend of
the storage contract (`../agent-protocol/storage`) in TypeScript, the sibling of
`../agent-store-indexeddb-dart` and the backend of `apps/app` and `apps/chrome`. The two have the
SAME layout (one object store per table, keyPath `_pk`, indexes `_i_<name>`, schema version 1,
keys through `ck`): a change to the layout is a change to both, in one pull request. One schema, not
one database: each app has a database of its own and data crosses between apps only through the
backup. Never write a test or a feature that opens the other package's database.

The contract is the specification: `spec/ports.json` (68 operations), `spec/model.schema.json`,
`scenarios/*.json`, `fixtures/**` and `reference/memory.ts` as the semantics in code. A rule is
changed THERE first, with its scenario; this package follows.

## The published package

- `build` is tsup (`tsup.config.ts`, ESM + CJS + types, its tsconfig `tsconfig.build.json`): the
  entries `.`, `./move`, `./vfs`, `./conformance`. The repository's apps and tests use the build or
  the sources as before.
- The contract's schema is INSIDE the build (`args-schema.gen.ts`): the package depends on `idb`
  and nothing else at run time; `@dudko.dev/agent-web` is an optional peer (only `./vfs` imports
  it). `tests/packed.test.ts` packs it and holds that, and that nothing in the tarball refers to a
  private package or a path outside the package (`.github/scripts/packed-package.mjs`).
- `README.md` is for someone outside the repository (install, an example that runs, the API, the
  limits); what only a maintainer needs - the move's design, the tests - is `MAINTAINERS.md`. Both
  change with the code. The site's page is generated from the README.
- The version is in `package.json` and `src/version.ts`; a release is its own pull request.

## Layout

- `src/ports.ts` - the contract's constants, `StorageError`, `StorageNotice`, `StorageBackend`,
  the id and base64 helpers. `put-blob.ts` (`putBlob`: bytes put in as a blob in parts; the move
  and the app's file adapters share it). `order.ts` (`ck`, `prefixUpperBound`: PURE, Node tests load them),
  `keys.ts`, `cursor.ts`, `sha256.ts` (synchronous, incremental), `merge.ts` (a copy of
  `reference/merge.ts` without its fault hooks, held to it by a differential test),
  `validate.ts` + `args-schema.gen.ts` (the arguments check: GENERATED from the contract by
  `scripts/generate-schema.ts`, `schema:check` fails when it is stale, and ALSO when the contract
  uses a JSON Schema keyword `validate.ts` does not enforce: `schema-keywords.ts` is the list, held
  to `validate.ts`'s source by a test. A new keyword in the contract is handled in `validate.ts`
  AND added to that list, with a test, or it does not build).
- `src/idb.ts` - the only place that touches `idb` (open, delete, version listing, error mapping).
  `tables.ts` - every table's columns and indexes and the row <-> stored <-> model conversion.
  `core.ts` - `StoreCore` (opening, the upgrade, `call`, the per-op transaction, `Tx`, the
  counter, blob bookkeeping), `op.ts` (the operation type and helpers the groups share),
  `ops-*.ts` - the operations by port, `store.ts` - `IndexedDbStorage` (the BroadcastChannel,
  `exists`, `deleteDatabase`), `locks.ts` - Web Locks, `detached.ts`.
- `src/encoding.ts` - the ONE encoding of what JSON has no word for, shared by the move and the
  app's stores on the ports (`plain` / `unplain` / `materialize` / `encodeStored`; see
  `MAINTAINERS.md`).
  Every reader of a JSON column reads through `unplain`, every writer of a value through
  `encodeStored`; no second encoding, and no change of the format once a release has written it
  without a migration of what it wrote. `tests/encoding.test.ts` holds the round trip over generated
  values with keys that look like tags.
- `src/conformance.ts` - `ConformanceStore`: the test hooks (`clock.*`, `conformance.*`). The
  production store REFUSES them; never move them into it.
- `src/move/` (the `./move` subpath) - the one-time move of the previous release's nine IndexedDB
  databases and two `localStorage` keys into the store (see `MAINTAINERS.md`). `engine.ts` (`moveFromIdb`:
  the Web Lock, resume, the reconcile, `@complete`), `plan.ts` (the steps, `OLD_DATABASES`,
  `NEVER_READ`), `source.ts` (the old side: read only, opened at the bumped versions), `add.ts`
  (`addFromIdb`: what was written after the move, only additive), `handlers*.ts`
  (what each old store becomes), `canonical.ts` (the digests), `state.ts` (`importState` places,
  the snapshot, `@complete`). `web/legacy/` holds the previous and the next release's own storage
  code (bundled by `build:pages` into `build/legacy.js` and `build/next.js`), which writes the old
  data and must still read the keys after the move.
- `web/page.ts` - the page bundle the browser tests load (`build:pages`, esbuild); `tool/serve.ts` +
  `tool/browser-harness.ts` - the fake secure origin and the stdio bridge the contract's runner
  drives; `tool/merge-cases.ts` - the merge cases over the same bridge.

## Rules (each has a test; each was mutation-checked)

- **One call = ONE transaction** over the stores the operation names (`Op.stores`: a store an
  operation reaches that is not listed fails at run time with `NotFoundError`). Nothing inside it
  awaits anything that is not an IndexedDB request (a timer, a fetch, a lock, `crypto.subtle`): the
  browser commits a transaction with nothing queued.
- **A notice goes out only after the transaction COMPLETED**, once per call, never for a failed or
  empty call, never with a value.
- **A failed call changes nothing**: an error inside the call aborts the transaction, whatever the
  error. `Tx.tick()` counts rows as the sqlite store does, so `conformance.crashAfter` lands on the
  same row.
- **IndexedDB order IS the contract's order**: keys go through `ck`. The original string stays in
  the row; every read uses the row's. A prefix list is a range (`prefixUpperBound`), never a scan
  with a filter. Descending order is a stored negative number.
- **The grace counts from `lastTouched`, strictly more than 24 h**; every operation that uses a
  blob and the release of a reference touches it, and `lastTouched` never goes back.
- **A complete blob is judged by its parts** (`StoreCore.wholeBlob`: the manifest `_lens` adds up
  to `size`, and there are as many part rows). `get` answers `blob_missing`, `has` / `requireBlob`
  say no, `put` rewrites, `begin` starts the set again. Never read the parts of a blob without it.
- **A chat two tabs save is merged in ONE transaction** (`messages.saveChat` reads the stored
  chat, merges with `mergeChat`, writes in the same readwrite transaction), and the header takes a
  fresh `change_seq` whenever ANY row was written, even when its own fields did not change. Never
  split the read from the write. A save reads the chat's rows and references once each
  (`StoreCore.refsUnder`), never one read a message: one more turn of a long chat costs that turn.
- **A cursor is bound** to its operation and to a hash of its owner and arguments.
- **The counter is per owner** (`owner_state`); a refused or empty call takes none; reading it and
  writing with it are in the same transaction.
- **A schema newer than the code is refused** (`schema_too_new`) and nothing is written. A
  connection that hears `versionchange` or `close` goes through `StoreCore.#detach`, which tells the
  host once (`onDetached`): a new way for the database to be taken from under a store must call it.
- **"Cannot tell" is not "none"**: `exists` answers `unknown` where `indexedDB.databases()` is
  missing or fails. `onBlocked` is a signal, never a failure or a time limit.
- **The arguments of every call are checked** against the contract's schema, whatever the caller.

## Tests

```bash
pnpm install --frozen-lockfile
pnpm --filter @dudko.dev/agent-store-indexeddb typecheck
pnpm --filter @dudko.dev/agent-store-indexeddb format:check
pnpm --filter @dudko.dev/agent-store-indexeddb schema:check
pnpm --filter @dudko.dev/agent-store-indexeddb test
pnpm --filter @dudko.dev/agent-store-indexeddb build:pages && \
  pnpm --filter @dudko.dev/agent-store-indexeddb test:e2e
```

- `tests/*.test.ts` run in Node (`node --test`): the pure parts. `e2e/*.spec.ts` run in Chromium
  (Playwright): `contract.spec.ts` is the contract's runner against `tool/browser-harness.ts`, the
  rest is the engine (keys, atomicity, blobs, locks, versions and signals, notices between tabs).
  `tabs.spec.ts` is two and three pages of ONE browser context (one origin, one IndexedDB, one
  BroadcastChannel) on one database, each a production `IndexedDbStorage`, saving one chat at
  once with `messages.saveChat`, in lockstep and free running, with and without a header that
  changes: every run of every tab is in the chat exactly once, in order, with the usage summed,
  every tab lists the same chat and heard the others' commits, and some saves merged (a run with
  none proves nothing). The tab's loop is serialised into the page (`run.toString()`): no
  closures. A store that re-adds a view to itself at every save doubles the chat each time, so a
  tab whose view outgrows what was saved is stopped.
  Rebuild the page (`build:pages`) after a change to `src/`, or the browser runs the old code.
- Chromium is Playwright's (`/opt/pw-browsers/chromium` or `DUDKO_STORE_CHROME`); `--no-sandbox`
  is added when the process is root. On a shared machine run the browser tests under the shared
  `flock`.

## Rules of the move (`src/move`)

- **The vault is never read**: `NEVER_READ` (`agent-app`: `keys`, `secrets`) names no step; a test
  holds every step to it and the e2e test records the transactions. `agent-app` is not a read-only
  old database after the move: the next release opens it at the bumped version and writes to it.
- **`OLD_DATABASES` is one above `PREVIOUS_VERSIONS`**, and the release that calls the move opens the
  core's databases (3 to 4) and the chat history (1 to 2) at the bumped version through the `version`
  OPTION of their openers - the published packages' default `DB_VERSION`s stay (3 and 1: a host that
  does not call the move is not bumped) - and the app's own databases (models, memory, voices 1 to 2,
  knowledge 2 to 3; their `onupgradeneeded` made idempotent), in the SAME pull request: a move that
  bumps to a version its own app does not open locks the app out of its keys.
  `tests/move-versions.test.ts` reads the real constants out of the sources and fails on a mixed state.
- **Before `@complete`, a last look at every old store** (`MOVE_LOOKS` rounds, then `MoveUnsettled`): an
  open with no version, and `localStorage`, are not shut out by the bump. **Room is checked before the
  bump** (`room.ts`: twice the measured size free; no estimate is no room). **One record's unreadable
  Blob is carried as `unreadable:<key>`**, never blocks the move; every other error still does.
- **Nothing is chosen for the person**: settings verbatim, no default, no migration, no row for what
  was not set. `tests` for it are the `consent:` group of `e2e/move.spec.ts`.
- **A store is done only after its read-back matched**; `@complete` only after every store and one
  last look at whether another run finished first; after `@complete` the old data is never opened.
- **Only the move's own rows are removed as stale**, and only those the snapshot names.
- **Never write the old data**; never write the new store before `@complete` except the move itself.
- A change to the old-store reading is a change to `web/legacy/entry.ts` (its seed) and the e2e
  expectations (`WANT`, the carried rows) in the same pull request.

A change to a rule above needs its test and a mutation check: break the rule, watch a test fail,
restore it (the pull request description lists what was broken).
