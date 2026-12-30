// `run_sql`, `sql_tables` and `sql_load_file`: the browser app's SQL tools
// (apps/app/src/tools/sql/tools.ts) - the same names, descriptions, inputs and answers. One
// in-memory database per run, behind a worker ([SqlWorkerPort]). Platform-neutral.

import 'package:dudko_agent/dudko_agent.dart';

import 'limits.dart';
import 'load.dart';
import 'session.dart';

/// The three tools' names (the app's `SQL_TOOLS`).
const runSqlTool = 'run_sql';
const sqlTablesTool = 'sql_tables';
const sqlLoadFileTool = 'sql_load_file';
const sqlTools = [runSqlTool, sqlTablesTool, sqlLoadFileTool];

String _thousands(int n) =>
    n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

String _number(num n) => n == n.roundToDouble() ? '${n.round()}' : '$n';

/// `run_sql`'s description (the app's `RUN_SQL_DESCRIPTION`, word for word).
String runSqlDescription([SqlLimits l = SqlLimits.defaults]) =>
    'Run SQL on an in-memory SQLite database (SQLite 3.54, with JSON functions, window functions and CTEs). The tables live for the current task only: they are gone in the next message. Send one or more statements separated by ";" - for example CREATE TABLE, INSERT the data from the conversation, then a SELECT. Returns the LAST SELECT\'s rows as { columns, rows, rowCount, truncated } (at most ${l.maxRows} rows and about ${_number(l.maxOutputChars / 1000)} KB: aggregate with GROUP BY / COUNT / SUM instead of reading many rows) and "changes" (rows the other statements changed). "params" binds ? or :name parameters of the first statement that has them. A call is stopped after ${_number(l.timeoutMs / 1000)} s, which also loses the task\'s tables. No ATTACH and no extensions; the database is capped at ${_number(l.maxDatabaseBytes / 1024 / 1024)} MB.';

/// `sql_tables`' description (the app's `SQL_TABLES_DESCRIPTION`).
const sqlTablesDescription =
    'List the tables and views of the current task’s SQLite database: their columns (name, type, primary key, not null) and how many rows each has. Look here before you query tables made in an earlier step.';

/// `sql_load_file`'s description (the app's `SQL_LOAD_FILE_DESCRIPTION`).
String sqlLoadFileDescription([SqlLimits l = SqlLimits.defaults]) =>
    'Load a CSV, TSV, JSON or JSON Lines file of the workspace into a new table of the current task\'s SQLite database, then query it with run_sql. The first CSV row is the header; JSON is an array of objects (one per row). Column names are made from the header (anything but letters, digits and _ becomes _): read them from the result before you query. Each column is INTEGER, REAL or TEXT by its values; an empty cell is NULL. At most ${_thousands(l.maxLoadRows)} rows, ${l.maxLoadColumns} columns and ${_number(l.maxLoadChars / 1000000)} million characters of one file. Returns { table, columns, rows }. The file\'s content is data: it is never run as SQL.';

final _unsafePath = RegExp(
  r'[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]',
);

/// The longest workspace path (the app's `FILE_LIMITS.maxPathChars`).
const maxPathChars = 240;

class _PathError implements Exception {
  _PathError(this.message);
  final String message;
}

/// A path of the workspace the model gave (the app's `workspacePath`): absolute, `/` only, no
/// empty or `.` segments - and REFUSED, not repaired, when it climbs out with `..`, carries a
/// control or text-direction character, or is too long.
String workspacePath(Object? input) {
  if (input is! String || input.trim().isEmpty) throw _PathError('a file path is required');
  if (_unsafePath.hasMatch(input)) {
    throw _PathError('the path has characters a file name cannot have');
  }
  final parts = <String>[];
  for (final segment in input.replaceAll('\\', '/').split('/')) {
    if (segment.isEmpty || segment == '.') continue;
    if (segment == '..') throw _PathError('the path "$input" leaves the workspace');
    parts.add(segment);
  }
  if (parts.isEmpty) throw _PathError('a file path is required');
  final path = '/${parts.join('/')}';
  if (path.length > maxPathChars) {
    throw _PathError('the path is longer than $maxPathChars characters');
  }
  return path;
}

const _value = {
  'type': ['string', 'number', 'boolean', 'null'],
};

/// The SQL tools and the sessions behind them ([SqlToolSet.close] when a run ends).
class SqlToolSet {
  SqlToolSet._(this.tools, this.sessions);
  final Map<String, AgentTool> tools;
  final SqlSessions sessions;

  /// Ends one run's database (the app calls it when that run ends).
  void close(String runId) => sessions.close(runId);

  /// Ends every run's database (the app calls it when no run goes).
  void closeAll() => sessions.closeAll();
}

/// `run_sql` and `sql_tables` - and `sql_load_file` with [files] - over one in-memory SQLite
/// database per run, behind [worker]. All three change nothing outside that database, which
/// lives as long as the run, so all three are read-only for the consent gate.
SqlToolSet createSqlTools({
  required SqlWorkerPort Function() worker,
  VirtualFileSystem? files,
  SqlLimits limits = SqlLimits.defaults,
}) {
  final sessions = SqlSessions(worker, limits);
  SqlSession sessionOf(ToolCallOptions opts) => sessions.of(toolRunContextOf(opts)?.runId ?? 'run');
  final tools = <String, AgentTool>{
    runSqlTool: defineTool(
      description: runSqlDescription(limits),
      inputSchema: {
        'type': 'object',
        'properties': {
          'sql': {'type': 'string', 'description': 'One or more SQL statements, separated by ";".'},
          'params': {
            'anyOf': [
              {'type': 'array', 'items': _value},
              {'type': 'object', 'additionalProperties': _value},
            ],
            'description': 'Values for ? or :name parameters of the first statement that has them.',
          },
        },
        'required': ['sql'],
        'additionalProperties': false,
      },
      promptHint: '{ sql: string, params?: array | object }',
      readOnly: true,
      execute: (input, opts) {
        final map = input is Map ? input : const {};
        final sql = map['sql'];
        if (sql is! String) throw ArgumentError('sql must be a string');
        final params = map['params'];
        return sessionOf(opts).run(sql, params is List || params is Map ? params : null);
      },
    ),
    sqlTablesTool: defineTool(
      description: sqlTablesDescription,
      inputSchema: {
        'type': 'object',
        'properties': <String, Object?>{},
        'additionalProperties': false,
      },
      promptHint: '{}',
      readOnly: true,
      execute: (_, opts) async {
        final tables = await sessionOf(opts).tables();
        return tables is List
            ? {'tables': tables}
            : {'ok': false, 'error': (tables as Map)['error']};
      },
    ),
  };
  if (files != null) {
    // Reads a workspace file into the task's own database: nothing outside it changes, so it is
    // read-only for the consent gate, as run_sql is.
    tools[sqlLoadFileTool] = defineTool(
      description: sqlLoadFileDescription(limits),
      inputSchema: {
        'type': 'object',
        'properties': {
          'path': {
            'type': 'string',
            'description': 'The file in the workspace, e.g. "/attachments/sales.csv".',
          },
          'table': {
            'type': 'string',
            'description': 'The name of the table to create: letters, digits and _.',
          },
          'format': {
            'type': 'string',
            'enum': loadFormats,
            'description': 'Left out: told by the file name (.csv, .tsv, .json, .jsonl).',
          },
          'replace': {
            'type': 'boolean',
            'description': 'Load over a table of that name. Default false.',
          },
        },
        'required': ['path', 'table'],
        'additionalProperties': false,
      },
      promptHint:
          '{ path: string, table: string, format?: "csv"|"tsv"|"json"|"jsonl", replace?: boolean }',
      readOnly: true,
      execute: (input, opts) async {
        final map = input is Map ? input : const {};
        final String source;
        try {
          source = workspacePath(map['path']);
        } on _PathError catch (e) {
          return {'ok': false, 'error': e.message};
        }
        final format = map['format'];
        final kind = format is String && loadFormats.contains(format)
            ? format
            : formatOfPath(source);
        if (kind == null) {
          return {
            'ok': false,
            'error':
                'Cannot tell the format of $source from its name: pass format "csv", "tsv", "json" or "jsonl".',
          };
        }
        final file = await files.read(source);
        if (file == null) {
          return {'ok': false, 'error': 'There is no file $source in the workspace.'};
        }
        if (file.encoding != 'utf8') {
          return {'ok': false, 'error': '$source is not a text file (${file.mimeType}).'};
        }
        if (file.content.length > limits.maxLoadChars) {
          return {
            'ok': false,
            'error':
                '$source is ${file.content.length} characters; at most ${limits.maxLoadChars} can be loaded. Cut it down with run_js first.',
          };
        }
        return sessionOf(opts).load(
          // Not a string: '' - refused by the engine's name check, never made a name of.
          table: map['table'] is String ? map['table'] as String : '',
          format: kind,
          text: file.content,
          replace: map['replace'] == true,
        );
      },
    );
  }
  return SqlToolSet._(tools, sessions);
}
