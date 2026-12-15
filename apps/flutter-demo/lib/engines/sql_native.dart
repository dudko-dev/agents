// Off the web: SQLite by FFI, one isolate per run's database, killed when a call runs too long.
import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';

import 'sql_licences.dart';

/// A worker per run's database.
SqlWorkerPort Function() sqlWorker() => sqliteIsolateWorker();

/// SQLite's notice in the app's licences.
void registerSqlEngineLicences() => registerSqlLicences();
