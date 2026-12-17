# dudko_agent_sqlite - instructions for Claude

On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_sqlite-v<version>` tag (its first version by the owner, by hand) - `../agent-dart/PUBLISHING.md`. It
asks for the hosted `dudko_agent`; `pubspec_overrides.yaml` (never in the archive) resolves the
local copy here. `.pubignore` keeps `test/` out of the archive.

The browser app's SQL tools (`apps/app/src/tools/sql`: `run_sql`, `sql_tables`, `sql_load_file`)
ported to Dart, with SQLite as their engine on the Dart VM. It must behave as the app does,
sentence for sentence: the descriptions, the refusals, the error texts and the caps are the app's.
A change to the app's SQL tool is made here too.

## Layout

- `third_party/sqlite/` - the official amalgamation (`sqlite3.c`, `sqlite3.h`), UNMODIFIED, with a
  `VERSION.md` (version, URL, SHA3-256 / SHA-256, how to update). Public domain. Never edit the
  two files: options go in the C shim.
- `src/dudko_sqlite.c` - the C shim. It sets the compile options (`#define`s before
  `#include "sqlite3.c"`: one translation unit) and exports only `dsq_*` (`-fvisibility=hidden`).
  It holds the authorizer (the app's `authorizerOf`), the progress handler and its deadline,
  `dsq_open` with the limits (`max_page_count`, `SQLITE_LIMIT_LENGTH`, `SQLITE_LIMIT_ATTACHED` 0,
  the hard heap limit, defensive mode), and thin wrappers over prepare / step / column / bind.
- `hook/build.dart` - compiles the shim with `native_toolchain_c` into the asset
  `package:dudko_agent_sqlite/src/native.dart`.
- `lib/src/native.dart` - the `@Native` bindings and the `NativeFinalizer`.
- `lib/src/limits.dart` (`SqlLimits`: the app's `SQL_LIMITS`), `guard.dart` (`sqlRefusal`, the text
  checks), `cap.dart` (the answer's caps), `load.dart` (CSV / TSV / JSON / JSON Lines into rows),
  `engine.dart` (`SqlEngine`: the app's `createSqlEngine` on FFI), `session.dart` (the app's
  `client.ts`: `SqlWorkerPort`, `SqlSession`, `SqlSessions`), `tools.dart` (the three tools, the
  app's `tools.ts`), `isolate.dart` (`sqliteIsolateWorker`: an isolate per database).
- `lib/sql_tools.dart` has no `dart:ffi`: a web build imports it and gives a Web Worker (the
  app's own SQL worker). `lib/dudko_agent_sqlite.dart` adds the VM engine.

## The rule that keeps the kill safe

**Native code never calls into Dart.** The authorizer and the progress handler are C. A Dart FFI
callback that runs after `Isolate.kill` aborts the whole process. Never add a `NativeCallable` or
a `Pointer.fromFunction` to the engine's path. A database in a killed isolate is freed by the
`NativeFinalizer`; `liveSqlDatabases()` counts what is not freed yet (the tests wait for 0).

## Guards (a security boundary)

Each guard has a test named `guard: ...` in `test/guards_test.dart`, and each was
mutation-checked: break the guard, watch the named test fail, restore it.

| Guard | Where it lives |
| --- | --- |
| The authorizer | `authorize()` in C: pragmas with an argument only from the app's list; ATTACH / DETACH (and so VACUUM INTO); nothing created in the temp database; `load_extension`. |
| The limits | `dsq_open`: `max_page_count` from the database's cap, `SQLITE_LIMIT_LENGTH`, `SQLITE_LIMIT_ATTACHED` 0 (holds without the authorizer), the hard heap limit (process-wide), defensive mode. |
| What is compiled | `SQLITE_OMIT_LOAD_EXTENSION`, `SQLITE_TEMP_STORE` 3, `SQLITE_MAX_MMAP_SIZE` 0, `SQLITE_USE_URI` 0, `SQLITE_DQS` 0. |
| The deadline | The progress handler interrupts a statement past `timeoutMs` (`dsq_arm`); the session then ends the task's database, as the app's worker is terminated. |
| The text checks | `sqlRefusal`: the app's sentences before the engine sees the SQL. |
| The answer | `RowCollector` / `capRows` / `cellOf`: rows, cells, the whole answer. |
| The isolate | `SqlSession`'s timer terminates a worker that does not answer (the web's only stop); a call past its time loses the database; one database per run, ended with the run. |
| A file loaded | Header names sanitised, table names checked, a load all or nothing (`ROLLBACK`). |

A change to any of them needs the test and a mutation check again.

## Faithful to the app, warts included

- The app's engine cuts a collected cell twice (`createRowCollector`, then `capRows`), so a cell
  cut once says "… [23 more characters]" (the first cut's suffix). Kept: the web build runs the
  app's own worker, and the two must answer the same. Fix it in the app and here together.
- `runSqlDescription` says "SQLite 3.54", as the app's does; both engines are 3.55.0.
- Column names are not NFC-normalised (the app's `normalize('NFC')`): Dart has no NFC in the core
  libraries.

## Commands

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test hook
dart test --concurrency=1   # the deadlines are measured: one file at a time
```

The nx targets are `dart:*` (`project.json`). CI is `.github/workflows/dart-sqlite.yml` (Linux,
not required). On a shared machine, run tests under the shared `flock` and kill a hung `dart test`
with `timeout -s KILL`. `test/texts_test.dart` reads the app's sources from the monorepo.

## Updating SQLite

Follow `third_party/sqlite/VERSION.md`: the new amalgamation, its SHA3-256 checked against
sqlite.org's download page, the two files copied unchanged, the whole suite and the mutation
checks. Keep the version the app's `@sqlite.org/sqlite-wasm` ships when you can.
