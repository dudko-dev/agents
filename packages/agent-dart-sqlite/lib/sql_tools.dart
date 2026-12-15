/// The SQL tools of `dudko_agent` - `run_sql`, `sql_tables`, `sql_load_file` - as the browser
/// app has them, over a worker that holds one in-memory SQLite database per run. Platform-neutral
/// (no `dart:ffi`): the worker is a seam ([SqlWorkerPort]). On the VM it is
/// `sqliteIsolateWorker()` from `package:dudko_agent_sqlite/dudko_agent_sqlite.dart`; on the web a
/// host gives a Web Worker that speaks the same protocol (the app's own SQL worker on
/// `@sqlite.org/sqlite-wasm`).
library;

export 'src/limits.dart' show SqlLimits;
export 'src/load.dart' show formatOfPath, loadFormats;
export 'src/session.dart'
    show SqlWorkerPort, SqlSession, SqlSessions, sqlTimeoutError, sqlCrashError;
export 'src/tools.dart'
    show
        SqlToolSet,
        createSqlTools,
        runSqlTool,
        sqlTablesTool,
        sqlLoadFileTool,
        sqlTools,
        runSqlDescription,
        sqlTablesDescription,
        sqlLoadFileDescription,
        workspacePath;
