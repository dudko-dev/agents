// What the engine and the tools do when nothing is refused: the app's `tests/sql.test.ts` cases
// that are about behaviour, not guards.
@TestOn('vm')
library;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';
import 'package:test/test.dart';

ToolCallOptions opts([String? runId]) => ToolCallOptions(
  toolCallId: 'c1',
  agentRun: runId == null
      ? null
      : ToolRunContext(
          runId: runId,
          emit: (_) {},
          addUsage: (_, [_]) {},
          approve: (_, _, _, [_]) async {},
        ),
);

void main() {
  group('the engine', () {
    late SqlEngine e;
    setUp(() => e = SqlEngine.open());
    tearDown(() => e.close());

    test('several statements: the last SELECT\'s rows and the changes of the others', () {
      final r = e.run(
        'CREATE TABLE s(region TEXT, amount INT); '
        "INSERT INTO s VALUES ('n', 10), ('n', 5), ('s', 7); "
        'SELECT region, sum(amount) AS total FROM s GROUP BY region ORDER BY total DESC',
      );
      expect(r['ok'], true);
      expect(r['statements'], 3);
      expect(r['changes'], 3);
      expect(r['columns'], ['region', 'total']);
      expect(r['rows'], [
        ['n', 15],
        ['s', 7],
      ]);
      expect(r['truncated'], false);
    });

    test('window functions, JSON and math are there', () {
      final r = e.run(
        "SELECT json_extract('{\"a\":[1,2]}', '\$.a[1]') AS j, sqrt(16.0) AS q, "
        'row_number() OVER () AS n',
      );
      expect(r['rows'], [
        [2, 4.0, 1],
      ]);
    });

    test('params: positional and named, as sqlite-wasm binds them', () {
      e.run('CREATE TABLE t(a, b)');
      expect(e.run('INSERT INTO t VALUES (?, ?)', [1, 'x'])['changes'], 1);
      expect(e.run('INSERT INTO t VALUES (:a, :b)', {'a': 2.0, 'b': null})['changes'], 1);
      expect(e.run('SELECT a, b FROM t ORDER BY a')['rows'], [
        [1, 'x'],
        [2, null],
      ]);
      expect(e.run('SELECT ?', [1, 2])['error'], 'Bind index 2 is out of range.');
      expect(e.run('SELECT :a', {'z': 1})['error'], 'Invalid bind() parameter name: :z');
    });

    test('an SQL error is SQLite\'s own message', () {
      expect(e.run('SELECT * FROM nope')['error'], 'no such table: nope');
      expect(e.run('  ;  ')['error'], 'There is no SQL statement to run.');
    });

    test('tables: columns, keys and row counts', () {
      e.run(
        'CREATE TABLE p(id INTEGER PRIMARY KEY, name TEXT NOT NULL, x); INSERT INTO p VALUES (1, \'a\', 2)',
      );
      e.run('CREATE VIEW v AS SELECT name FROM p');
      final t = e.tables();
      expect(t.map((x) => x['name']), ['p', 'v']);
      expect(t.first['rows'], 1);
      expect(t.first['columns'], [
        {'name': 'id', 'type': 'INTEGER', 'primaryKey': true, 'notNull': false},
        {'name': 'name', 'type': 'TEXT', 'primaryKey': false, 'notNull': true},
        {'name': 'x', 'type': 'ANY', 'primaryKey': false, 'notNull': false},
      ]);
      expect(t.last['type'], 'view');
    });

    test('load: CSV and JSON into typed columns, replace, a name taken', () {
      final csv = e.load(
        table: 'sales',
        format: 'csv',
        text: 'region,amount,share\nn,10,0.5\ns,,1.5\n',
      );
      expect(csv['ok'], true, reason: '$csv');
      expect(csv['rows'], 2);
      expect(e.run('SELECT typeof(amount), typeof(share) FROM sales LIMIT 1')['rows'], [
        ['integer', 'real'],
      ]);
      expect(e.run('SELECT amount FROM sales WHERE region = \'s\'')['rows'], [
        [null],
      ]);
      final taken = e.load(table: 'sales', format: 'json', text: '[{"a": 1}]');
      expect(taken['error'], contains('exists already'));
      final json = e.load(
        table: 'sales',
        format: 'json',
        text: '[{"a": 1}, {"a": 2}]',
        replace: true,
      );
      expect(json['ok'], true, reason: '$json');
      expect(e.run('SELECT sum(a) FROM sales')['rows'], [
        [3],
      ]);
    });
  });

  group('the tools', () {
    test('run_sql, sql_tables and sql_load_file over one database per run, read-only', () async {
      final files = VirtualFileSystem();
      await files.write('/attachments/a.csv', 'x,y\n1,2\n3,4\n');
      final sql = createSqlTools(worker: sqliteIsolateWorker(), files: files);
      addTearDown(sql.closeAll);
      expect(sql.tools.keys, [runSqlTool, sqlTablesTool, sqlLoadFileTool]);
      expect(sql.tools.values.every((t) => t.readOnly), true);
      final load = await sql.tools[sqlLoadFileTool]!.execute!({
        'path': '/attachments/a.csv',
        'table': 'a',
      }, opts());
      expect((load as Map)['ok'], true, reason: '$load');
      final run = await sql.tools[runSqlTool]!.execute!({
        'sql': 'SELECT sum(x + y) AS s FROM a',
      }, opts());
      expect((run as Map)['rows'], [
        [10],
      ]);
      final tables = await sql.tools[sqlTablesTool]!.execute!(const {}, opts());
      expect(((tables as Map)['tables'] as List).single['name'], 'a');
      final missing = await sql.tools[sqlLoadFileTool]!.execute!({
        'path': '/attachments/none.csv',
        'table': 'b',
      }, opts());
      expect((missing as Map)['error'], 'There is no file /attachments/none.csv in the workspace.');
    });

    test('two runs at once: ending one keeps the other\'s database', () async {
      final sql = createSqlTools(worker: sqliteIsolateWorker());
      addTearDown(sql.closeAll);
      Future<Object?> run(String runId, String text) async =>
          sql.tools[runSqlTool]!.execute!({'sql': text}, opts(runId));
      await run('run-a', 'CREATE TABLE a (x INTEGER)');
      await run('run-b', 'CREATE TABLE b (y INTEGER); INSERT INTO b VALUES (7)');
      expect(sql.sessions.size, 2);
      sql.close('run-a');
      expect(sql.sessions.size, 1);
      expect(((await run('run-b', 'SELECT y FROM b')) as Map)['rows'], [
        [7],
      ]);
      // The ended run's database went with it: asked again, it is a new, empty one.
      expect(((await run('run-a', 'SELECT x FROM a')) as Map)['ok'], false);
      sql.close('never-ran');
      expect(sql.sessions.size, 2);
    });

    test('no workspace, no sql_load_file', () {
      final sql = createSqlTools(worker: sqliteIsolateWorker());
      expect(sql.tools.keys, [runSqlTool, sqlTablesTool]);
    });
  });
}
