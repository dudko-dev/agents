/// SQLite as the engine of `dudko_agent`'s SQL tools on the Dart VM (Android, iOS, macOS, Linux,
/// Windows): the official amalgamation compiled from source by the build hook, an isolate per
/// task holding one in-memory database, with the browser app's guards held by the engine itself
/// (the authorizer, the size / value / heap limits, a deadline that stops a statement).
///
/// ```dart
/// final sql = createSqlTools(worker: sqliteIsolateWorker(), files: files);
/// createAgent(AgentConfig(model: model, tools: {...sql.tools}));
/// // when a run ends: sql.closeAll();
/// ```
library;

export 'sql_tools.dart';
export 'src/engine.dart' show SqlEngine, SqlInterrupted, liveSqlDatabases;
export 'src/isolate.dart' show sqliteIsolateWorker;
