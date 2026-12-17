# dudko_agent_sqlite

The SQL tools of [`dudko_agent`](https://pub.dev/packages/dudko_agent) - `run_sql`, `sql_tables` and `sql_load_file` -
as the browser app has them: SQL over an in-memory SQLite database that lasts for one task (one
agent run), for data in rows and columns (totals, grouping, ranking, joins). On the Dart VM
(Android, iOS, macOS, Linux, Windows and a server) the engine is
[SQLite](https://sqlite.org) by FFI, compiled from source when your app is built. Each task's
database lives in an isolate of its own, and the engine holds the guards itself.

## Enabling it

```yaml
dependencies:
  dudko_agent: ^0.2.0
  dudko_agent_sqlite: ^0.1.0
```

```dart
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';

final sql = createSqlTools(worker: sqliteIsolateWorker(), files: files);
final agent = createAgent(AgentConfig(model: model, tools: {...sql.tools}));
// When a run ends (its tables last for that task only):
sql.closeAll();
```

`files` (a `VirtualFileSystem`) is optional: with it the model also gets `sql_load_file`, which
loads a CSV, TSV, JSON or JSON Lines file of the workspace into a table. The three tools are
read-only for the consent gate: they change nothing outside the task's own database.

### On the web

`package:dudko_agent_sqlite/sql_tools.dart` has no `dart:ffi`: it is the tools and the session
over a `SqlWorkerPort`. In the browser, give it a Web Worker that speaks the same messages (see
`SqlWorkerPort`) - the browser app's own SQL worker on `@sqlite.org/sqlite-wasm` does. A runaway
query is stopped by terminating the worker.

### Building

The build hook (`hook/build.dart`, `native_toolchain_c`) compiles the SQLite amalgamation that
ships in this package (`third_party/sqlite`) into a shared library, bundled with your app as a
native asset. The build needs a C compiler: Clang or GCC on Linux, Xcode's command-line tools on
macOS and iOS, the Android NDK, MSVC on Windows. Nothing is downloaded at build time, and the
repository holds no prebuilt binary. Native assets need Dart 3.10 or newer (Flutter 3.38 or
newer).

The library exports only its own `dsq_*` functions (`-fvisibility=hidden`), so it never clashes
with a system SQLite or another package's.

The CI here builds and tests on Linux x64 only. The macOS, iOS, Android and Windows builds come
from the same hook and the same sources, but they haven't been run yet.

## The limits

`SqlLimits` has the browser app's values:

| Limit | Value | What holds it |
| --- | --- | --- |
| A call's time | 10 s | A progress handler in C stops the statement at the deadline; the session then ends the task's database, as on the web, where the worker is terminated. The isolate is killed too if it does not answer. |
| The database | 64 MB | `max_page_count`. |
| One value | 16 MB | `SQLITE_LIMIT_LENGTH`. |
| All of SQLite's memory | 256 MB | `sqlite3_hard_heap_limit64` (process-wide). |
| The answer | 200 rows, 2048 characters a cell, 32,000 characters in all | Cut as the rows arrive; `truncated` and a note say so. |
| A file loaded | 8 million characters, 200,000 rows, 200 columns | Checked before and while parsing; a load is all or nothing. |

### What a statement may not do

- ATTACH / DETACH, VACUUM INTO, temporary tables, indexes, views and triggers, pragmas that change
  a setting outside the app's short list: refused by an authorizer in C (and, with a reason, by a
  text check first).
- Load an extension: compiled out (`SQLITE_OMIT_LOAD_EXTENSION`).
- Write the schema by hand: defensive mode.
- Touch a file: the database is `:memory:`, URIs are off, temporary storage is in memory, mmap is
  compiled out.

### A stop

The authorizer and the progress handler are C. Native code never calls into Dart, so the isolate
can be killed at any moment without taking the process down. A database in a killed isolate is
freed by a `NativeFinalizer`; `liveSqlDatabases()` counts those not freed yet.

## Licences

This package is MIT ([LICENSE](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-sqlite/LICENSE)). SQLite (3.55.0, unmodified, see
[third_party/sqlite/VERSION.md](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-sqlite/third_party/sqlite/VERSION.md)) is in the public domain
([NOTICE](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-sqlite/NOTICE)).
