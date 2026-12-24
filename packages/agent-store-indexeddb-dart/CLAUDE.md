# dudko_agent_store_indexeddb - instructions for Claude

On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_store_indexeddb-v<version>` tag (its first version by the owner, by hand) -
`../agent-dart/PUBLISHING.md` - AFTER `dudko_agent_store`, which it depends on. It does not depend on
`dudko_agent`: it is the IndexedDB backend of the storage contract (`../agent-protocol/storage`), the
web sibling of `../agent-store-sqlite-dart`. Do not bump `version`; a release is its own pull request.

The contract is the specification: `spec/ports.json` (68 operations), `spec/model.schema.json`,
`scenarios/*.json`, `fixtures/**`, and `reference/memory.ts` as the semantics in code. A rule is
changed THERE first, with its scenario; this package follows. `.pubignore` keeps `test/`, `web/` and
`tool/` out of the archive (they read the contract from the monorepo).

## Layout

- The ports, the merge and the argument check are NOT here: they are `../agent-store-dart`
  (`dudko_agent_store`, pure Dart). This package IMPLEMENTS them over IndexedDB and depends on that
  one. Change a port, the merge or a schema there.
- `lib/ports.dart` - a re-export of `package:dudko_agent_store/ports.dart`. Do not add code to it.
- `lib/dudko_agent_store_indexeddb.dart` - the public entry: `ports.dart`, `IndexedDbStorage`,
  `RemoteNotice`, `IdbErrorCode`, `withWebLock`, `webLocksAvailable`.
- `lib/conformance.dart` - `ConformanceStore`: the test hooks (`clock.*`, `conformance.*`). The
  production store REFUSES them; never move them into it.
- `lib/src/order.dart` - PURE Dart (the VM tests load it): `ck` (the key remap), the range bound,
  the comparison tests use. `keys.dart` - the same as IndexedDB keys (`Top`, `keyOfParts`).
- `lib/src/idb.dart` - the only place that touches `package:web`'s IndexedDB: requests as futures,
  `IdbTx`, cursors, open / delete / version, error mapping. `tables.dart` - every table's columns,
  indexes and the row <-> JS <-> model conversion. `core.dart` - `StoreCore` (opening, the upgrade,
  `call`, the per-op transaction, `Tx`, the counter, blob bookkeeping), `ops_*.dart` - the
  operations by port, `cursor.dart` - keyset cursors bound to the call, `store.dart` -
  `IndexedDbStorage` (the BroadcastChannel), `locks.dart` - Web Locks.
- `web/storage_harness.dart` - the page the contract's runner drives; `tool/browser_harness.mjs` -
  its stdio bridge (Playwright's Chromium on a secure fake origin), `tool/merge_cases.ts` - the
  contract's merge cases over the same bridge. `web/tab_page.dart` + `tool/two_tabs.mjs` - the
  tabs: pages of ONE browser context (one origin, one IndexedDB, one BroadcastChannel) on one
  database, each a production `IndexedDbStorage`. `lib/src/full.dart` - the marks of a delete on a
  full store (`localStorage`); `web/full_page.dart` + `tool/full.mjs` - that path at a real quota.

## Rules (each has a test; each was mutation-checked)

- **One call = ONE transaction**, over the object stores the operation names (`Op.stores`; a write
  adds `meta` and `owner_state`). Nothing inside it awaits anything that is not an IndexedDB
  request (a timer, a fetch, a lock): the browser commits a transaction with nothing queued, and
  what follows would run on a finished transaction. Pure Dart work between requests (hashing in
  chunks) is fine - it only needs microtasks.
- **A notice goes out only after the transaction COMPLETED**, once per call, never for a failed or
  empty call. Remote notices carry kind, operation and key: never a value.
- **A failed call changes nothing**: an error inside the call aborts the transaction (`IdbTx`),
  whatever the error. `Tx.tick()` counts rows as the sqlite store does, so `conformance.crashAfter`
  lands on the same row.
- **IndexedDB order IS the contract's order**: keys go through `ck` (UTF-16 units D800-DFFF up by
  0x2000, E000-FFFF down by 0x800), so a string's key sorts by code point. The original string
  stays in the row; every read uses the row's, never the key's. A prefix list is a range
  (`prefixUpperBound`), never a scan with a filter. Descending order is a stored negative number.
- **The grace counts from `lastTouched`, strictly more than 24 h**; every operation that uses a
  blob and the RELEASE of a reference touches it, and `lastTouched` never goes back (max).
- **A complete blob is judged by its parts** (`_lens`, the manifest of part lengths, adds up to
  `size`, AND the part rows are as many as it lists: `StoreCore.wholeBlob`). `get` answers
  `blob_missing`, `has` / `requireBlob` say no, `put` rewrites (and compares every part's length),
  `begin` starts the set again. Never read the parts of a blob without that check, and any
  operation that calls `completeBlob` / `requireBlob` / `wholeBlob` lists `blob_parts` among its
  tables.
- **A blob is built in parts** (`complete = 0`, each part its own transaction); ONE transaction
  marks it complete and writes its manifest (the references are written by the holder's own call: commit
  and link are two transactions, as the contract has them; an orphan is the collector's after 24 hours).
  An unfinished set is collected.
- **A chat two tabs save is merged in ONE transaction** (`messages.saveChat` reads the stored chat,
  merges with `mergeChat` of `dudko_agent_store`, and writes in the same readwrite transaction), and
  the header takes a fresh `change_seq` whenever ANY row was written, even when its own fields did
  not change: that counter is what another tab's `base.changeSeq` is compared with. Never split the
  read from the write, and never skip the header stamp (`tool/two_tabs.mjs` has a scenario whose
  header does not change for exactly this).
- **A delete removes only when the store is full** (`Op.delete`, `Tx.kept`): everything it takes
  in one transaction, its marks held before the commit and dropped if it fails. A mark writes only
  where no row has its key, and pending marks are tried before the next write. A new write inside a
  delete has to be one `Tx._keepBack` knows, or a full store refuses the delete (`tool/full.mjs` is
  where to add it). Only a person's delete is made this way, never the scrub: the marks of a
  database are bounded (`_markRoom`), because localStorage is the app's too.
- **A refused write makes room once** (`_makeRoom`): removals only, one bounded transaction, what
  deletes released before what is an hour old, never a hash the call names; then one retry. An
  operation whose arguments name a blob in another way than by its hash would break that last rule.
- **A cursor is bound** to its operation and to a hash of its owner and arguments.
- **The counter is per owner** (`owner_state`); a refused or empty call takes none. Reading the
  counter and writing with it happen in the same transaction (never split them: two tabs would
  take the same number).
- **A schema newer than the code is refused** (`schema_too_new`) and nothing is written. Version
  is IndexedDB's own (`VersionError`, found through `indexedDB.databases()`). A refused store
  blocks every operation but `clock.*`, `conformance.*` and `store.reopen`. A connection that
  hears `versionchange` closes itself and marks the store refused (`schema_too_new`, or
  `store_unusable` when the database was deleted); `onclose` marks it unusable. EVERY one of those
  goes through `StoreCore._detach`, which also tells the host once (`onDetached`): a new way for
  the database to be taken from under a store must call it, or the host finds out on the next save.
- **"Cannot tell" is not "none"**: `versionOf` throws `DatabaseListUnavailable` where
  `indexedDB.databases()` is missing or fails (Firefox before 126), and `exists` answers
  `Existence.unknown`. Never turn it into `null` / `no`. A refusal without the version number is
  still a refusal. `openDatabase` reports `blocked` and never fails or times out the wait.
- **JS numbers**: on dart2wasm a JS number arrives as a `double`; every read of an integer column
  goes through `toDartDouble.toInt()` (`tables.dart`). Never cast a read value with `as int`.
- **`withWebLock` completes after the browser released the lock**, with the body's value or error.
  A lock request must not be made from inside a transaction.

## Tests

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test web tool example
dart test --concurrency=1          # the VM and Chrome (dart_test.yaml)
```

- `test/conformance_test.dart` (VM) compiles `web/storage_harness.dart` (`dart compile js -O1`) and
  runs the contract's Node runner with `node tool/browser_harness.mjs` as the harness, once per
  scenario, then the merge cases. It needs the monorepo's `pnpm install` (the runner is
  TypeScript, and Playwright is `packages/agent-web-react`'s) and a Chromium
  (`pnpm --filter @dudko.dev/agent-web-react exec playwright install --with-deps chromium`). Set
  `DUDKO_STORE_CHROME` to a Chrome / Chromium executable to use that one, `DUDKO_STORE_PAGE` for a
  compiled page. It FAILS when `CI` is set and a prerequisite is missing; it skips locally.
- `test/two_tabs_test.dart` (VM) compiles `web/tab_page.dart` and runs `tool/two_tabs.mjs`: two and
  three tabs saving one chat at once, in lockstep and free running, with and without a header that
  changes. It asserts that every run is in the chat exactly once, in order, with the usage summed,
  that every tab lists the same chat and heard the others' commits, and that the tabs really raced
  (some saves answered `merged: true`: a run with none proves nothing). The tabs' loop is
  serialised into the page (`run.toString()`): no closures. A store that re-adds a view to itself
  at every save doubles the chat each time, so the script stops a tab whose view outgrows what was
  saved.
- `test/full_test.dart` (VM) compiles `web/full_page.dart` and runs `tool/full.mjs`: the deletes
  and the scrub in a persistent Chromium context at a quota set over the DevTools protocol, with a
  page that dies between the two steps, a commit that fails, two tabs, marks past their room and no
  `localStorage`.
- `test/*_test.dart` with `@TestOn('browser')` run in Chrome (`dart test -p chrome`; add
  `--compiler dart2wasm` to run them as WebAssembly): the engine itself - key order, atomicity,
  blobs, locks, versions, notices between two instances. `test/support/` has the helpers
  (`freshName` gives every test a database of its own).
- On a shared machine run the browser tests under the shared `flock`.

A change to a rule above needs its test and a mutation check: break the rule, watch the test fail,
restore it (the pull request description lists what was broken).
