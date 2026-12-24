# dudko_agent_store_sqlite - instructions for Claude

On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_store_sqlite-v<version>` tag (its first version by the owner, by hand) -
`../agent-dart/PUBLISHING.md` - AFTER `dudko_agent_store`, which it depends on. It does not depend on
`dudko_agent`: it is the SQLite backend of the storage contract (`../agent-protocol/storage`).

The contract is the specification: `spec/ports.json` (68 operations), `spec/model.schema.json`,
`scenarios/*.json`, `fixtures/**`, and `reference/memory.ts` as the semantics in code. A rule is
changed THERE first, with its scenario; this package follows. `.pubignore` keeps `test/` and
`tool/` out of the archive (they read the contract from the monorepo).

## Layout

- The ports, the merge and the argument check are NOT here: they are `../agent-store-dart`
  (`dudko_agent_store`, pure Dart: `StorageBackend`, `StorageError`, `legacyId` / `keyOf`,
  `mergeChat`, `ArgsValidator` and the generated `args_schema.g.dart` with its `generate_schema`
  tool). This package IMPLEMENTS them over SQLite and depends on that one; a host depends on that
  one too and takes the backend as an argument (only an app depends on this package). Change a
  port, the merge or a schema there.
- `lib/ports.dart` - a re-export of `package:dudko_agent_store/ports.dart`, so this package's API
  is what it was. Do not add code to it.
- `lib/dudko_agent_store_sqlite.dart` - the public entry: `ports.dart` + `SqliteStore` (sync) and
  `SqliteStorage` (the same in an isolate, a broadcast stream of notices).
- `lib/conformance.dart` - `ConformanceStore`: the test hooks (`clock.*`, `conformance.*`). The
  production store REFUSES them; never move them into it.
- `lib/src/core.dart` - `StoreCore`: opening (pragmas, migrator), the transaction wrappers
  (`_read`, `_write` = `BEGIN IMMEDIATE`), `Tx.tick()` (rows counted for `crashAfter`), keyset
  paging, the per-owner counter, blob bookkeeping. `openings.dart` - the lock over openings,
  shared by every isolate. `ops_chats.dart`, `ops_blobs.dart`,
  `ops_records.dart`, `ops_search.dart` hold the operations by port (they call `mergeChat` of
  `dudko_agent_store`).
- `lib/src/schema.dart` - `schemaV1` (the DDL) and the `Migrator`. `table_defs.dart` maps columns
  to the model's rows (for `dump` / `load`).
- Every call's arguments are checked in production with `ArgsValidator` of `dudko_agent_store`.
- `lib/src/blob_files.dart` - bytes on disk; `dir_sync.dart` - the directory flush (dart:ffi).
  `cursor.dart` - keyset cursors bound to the call.
- `bin/storage_harness.dart` - the stdio harness the contract's runner drives.
- `tool/native_check/` - a Flutter app, built in CI only, that proves the SQLite library builds
  and loads on every platform (see below).

## Rules (each has a test; each was mutation-checked)

- **Every write is `BEGIN IMMEDIATE`**, with `busy_timeout` set before anything else and WAL on.
  Files are written AFTER the rows and BEFORE the commit, inside the lock; a failure rolls the
  rows back. A reader never takes the write lock.
- **The grace counts from `lastTouched`, strictly more than 24 h** (`now - lastTouched > 86400000`);
  every operation that uses a blob (begin, putPart, commit, put) and the RELEASE of a reference
  to it touches it, and `lastTouched` never goes back.
- **The collector deletes rows first, then sweeps files** (a directory without a `blobs` row,
  re-checked under the write lock); another owner's directories are never looked at. The sweep and
  every step after a COMMIT (`afterCommit`) catch EVERYTHING per item and carry on: a committed
  `collect` is never reported as failed. The sweep also removes `*.tmp-*` leftovers (in a live
  blob's directory, and `writePart` does it for the blob it writes).
- **A complete blob is judged by its files, not only by its row** (`BlobFiles.intact`: parts
  0..n-1, no gap, lengths add up to `size`). `get` answers `blob_missing` (also for a file that
  vanishes mid-read), `has` / `requireBlob` say no, `put` rewrites, `begin` starts the set again.
  Never read the files of a blob without that check: a missing file reads as empty bytes.
- **A write is durable before its COMMIT**: the part's directory is flushed after the rename and so
  is the parent of every directory the write created (`dir_sync.dart`, dart:ffi: `open` with
  `O_DIRECTORY`, `fsync`, `close`; the flag differs per OS and ABI; nothing on Windows). A flush
  that fails fails the write. Tests replace `BlobFiles.syncDir`; one pins the flag by flushing a
  regular file (it must fail).
- **Prefix lists are ranges** (`>= p AND < upper(p)`), never `LIKE`; strings sort by code point.
- **A cursor is bound** to its operation (checked as it is) and to a hash of its owner and
  arguments (`bindingOf`): reusing it elsewhere is `invalid_cursor`.
- **The counter is per owner** (`owner_state`); a refused or empty call takes none.
- **A notice goes out only after COMMIT**, once per call, and never for a failed call.
- **A schema newer than the code is refused** (`schema_too_new`) and the file is not touched: the
  version is `PRAGMA user_version` (stamped by the migrator together with `meta.schema_version`),
  read before any connection that can write is opened - from the file header with `dart:io` when no
  `-wal` / `-shm` lies beside the path or its link's target, else through a read-only connection
  (header and `meta`) - then from `meta` before `journal_mode = WAL` or any lock. Every `_write` / `inWriteTx` re-reads it right after
  `BEGIN IMMEDIATE` (another process may have migrated); the harness's `load` is the only
  exception and keeps the header in step with the `meta` it loads.
- **The database file is never opened beside SQLite while this process may hold a lock on it**:
  closing ANY descriptor of a file drops every POSIX lock the process has on it, and another
  process then removes a log this one is writing to. `openings.dart` is a lock over openings for
  the whole process (a `memdb` database whose name starts with `/`: isolates share no Dart memory):
  shared by every opening, alone for the header read, which looks for a log again after waiting.
  Do not add another `dart:io` / FFI open of the database file. `test/two_openings_test.dart` asks
  `python3` (another process, the system's SQLite) who holds the lock and what is lost.
- **A put keeps what it writes over until the commit** (`PartsSwap`): the new part is written and
  flushed under a temporary name first, the stored parts are set aside (`<n>.old-<pid>`), put back
  if the call does not commit (under the write lock - taken again after a failed COMMIT, unless
  another call has completed the blob meanwhile) and deleted only after it.
- **Opening asserts what it needs**: `journal_mode = WAL` must answer `wal`, and a `meta` table
  with data and no `schema_version` row is a corrupt store (`store_unusable`), never stamped as 1
  (an EMPTY one - what the harness's `load {}` leaves - is made version 1).
- Add a column or table: `schema.dart` (a NEW version and a migration step - the version-1 DDL
  and `fixtures/schema/v1.json` are frozen), `table_defs.dart`, the model, and a scenario.

## Tests

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test bin tool example
dart test --concurrency=1
```

`test/conformance_test.dart` builds the harness (`dart build cli -t bin/storage_harness.dart`, AOT:
a start in milliseconds, where `dart run` takes seconds per scenario) and runs the contract's Node
runner over it, once per scenario. It needs the monorepo's `pnpm install` (the runner is
TypeScript); it skips locally when that is missing and FAILS when `CI` is set. Set
`DUDKO_STORE_HARNESS` to use a built harness. `test/two_process_test.dart` starts three processes
on one database. On a shared machine, run under the shared `flock`.

A change to a rule above needs its test and a mutation check: break the rule, watch the test
fail, restore it (the PR description lists what was broken). Two mutants are equivalent and live
on: `placeOrds`'s first check (`h > last` against `>=`: the last check of the same function
renumbers an equal pair anyway) and `_placeByTurn`'s `theirs == null` branch (the stored messages
it looks at all have a time).

## The SQLite library

`sqlite3` ^3.9 builds from source with `hooks.user_defines.sqlite3` (`source: source`, `path:`) -
only in the ROOT package's `pubspec.yaml`. This package's own points at the amalgamation of
`../agent-dart-sqlite/third_party/sqlite` (3.55.0), so the monorepo's tests and apps run on that
exact library; the section is ignored by anything that depends on the package. The apps do the
same in their own pubspec. `dart pub publish` must still pass (`--dry-run` only: never publish).

`.github/workflows/dart-store-platforms.yml` builds `tool/native_check` (an app made at CI time by
`flutter create`, depending on this package AND `dudko_agent_sqlite`) on Linux, macOS, Windows,
iOS (simulator: run) and Android (build), and asserts both libraries are in the build and report
the same SQLite version. If a platform fails to build the amalgamation, fall back to the package's
bundled library for that platform and write down why here and in the README.
