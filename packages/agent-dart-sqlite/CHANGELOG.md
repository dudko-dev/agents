# Changelog

## 0.1.2

_2026-12-31_

- `SqlToolSet.close(runId)` and `SqlSessions.close(runId)`: one run's database ended, the other
  runs' databases kept.

## 0.1.1

_2026-12-25_

- Works with `dudko_agent` 0.3 as well as 0.2. No code change.

## 0.1.0

_2026-12-17_

- The first version: SQLite (3.55.0, the official amalgamation, public domain) as the engine of
  the SQL tools on the Dart VM - `run_sql`, `sql_tables` and `sql_load_file` as the browser app
  (`apps/app/src/tools/sql`) has them, their descriptions and every sentence word for word.
  Compiled from source by a build hook (`native_toolchain_c`), no prebuilt binary, nothing
  downloaded.
- The app's guards, held by the engine: the authorizer (no ATTACH / DETACH, nothing in the temp
  database, pragmas with an argument only from the app's list), the size cap
  (`max_page_count`), one value's cap (`SQLITE_LIMIT_LENGTH`), no attached database
  (`SQLITE_LIMIT_ATTACHED` 0), defensive mode, the heap cap, a progress handler that stops a
  statement at its deadline - all in C, never a call back into Dart. No extension loading, no
  mmap, temporary storage in memory (compiled so).
- One in-memory database per run in an isolate of its own (`sqliteIsolateWorker`), killed on a
  timeout, freed by a `NativeFinalizer`. The worker is a seam (`SqlWorkerPort`): on the web the
  app's own Web Worker on `@sqlite.org/sqlite-wasm` speaks the same protocol.
