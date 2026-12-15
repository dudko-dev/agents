// The SQL tools' engine (`run_sql`, `sql_tables`, `sql_load_file`): one in-memory SQLite database
// per run. Off the web: SQLite compiled from source by dudko_agent_sqlite's build hook, in an
// isolate of its own. On the web: the browser app's own SQL Web Worker on @sqlite.org/sqlite-wasm
// (web/sqlite/, built by tool/sql_worker.mjs). Both speak the same messages (`SqlWorkerPort`).
export 'sql_web.dart' if (dart.library.io) 'sql_native.dart';
