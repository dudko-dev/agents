// The engine's guards. A security boundary: every test here is named `guard: ...`, and each guard
// was mutation-checked (the guard broken, the test seen failing, the guard restored) - the
// package's CLAUDE.md lists the mutations.
//
// Run with --concurrency=1: the heap limit and the count of open databases are the process's.

import 'dart:async';
import 'dart:isolate';

import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';
import 'package:dudko_agent_sqlite/src/cap.dart';
import 'package:dudko_agent_sqlite/src/guard.dart';
import 'package:dudko_agent_sqlite/src/native.dart';
import 'package:test/test.dart';

const notAllowed =
    'Not allowed here: this database refuses ATTACH/DETACH, temporary tables, load_extension and pragmas that change its settings or size.';

/// Waits until every database is closed (a killed isolate's by its finalizer, after a
/// collection).
Future<int> settledDatabases({Duration within = const Duration(seconds: 10)}) async {
  final until = DateTime.now().add(within);
  var junk = <List<int>>[];
  while (liveSqlDatabases() > 0 && DateTime.now().isBefore(until)) {
    // Garbage, so that the isolate group's heap is collected and finalizers run.
    junk = [for (var i = 0; i < 2000; i++) List<int>.filled(1000, i)];
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
  junk.clear();
  return liveSqlDatabases();
}

/// [fn] on a fresh engine, closed after.
T withEngine<T>(
  T Function(SqlEngine e) fn, {
  SqlLimits limits = SqlLimits.defaults,
  int guards = dsqAll,
  bool textChecks = true,
}) {
  final e = SqlEngine.open(limits, guards, textChecks);
  try {
    return e.timed(() => fn(e));
  } finally {
    e.close();
  }
}

Object? errorOf(Map<String, Object?> r) {
  expect(r['ok'], false, reason: '$r');
  return r['error'];
}

void main() {
  group('the authorizer', () {
    test('guard: pragma writes outside the list are refused, reads and listed ones run', () {
      withEngine((e) {
        for (final sql in [
          'PRAGMA cache_size = 10',
          'PRAGMA writable_schema = 1',
          'PRAGMA temp_store = FILE',
          'PRAGMA "cache_size" = 10',
          'PRAGMA main.mmap_size(1000000)',
        ]) {
          expect(errorOf(e.run(sql)), notAllowed, reason: sql);
        }
        expect(e.run('PRAGMA cache_size')['ok'], true);
        expect(e.run('PRAGMA user_version = 3')['ok'], true);
        expect(e.run('CREATE TABLE t(x); PRAGMA table_info(t)')['rows'], hasLength(1));
      });
    });

    test('guard: ATTACH and DETACH are refused by the engine past the text check', () {
      withEngine((e) {
        expect(errorOf(e.run("ATTACH ':memory:' AS x")), notAllowed);
        expect(errorOf(e.run('DETACH main')), notAllowed);
      }, textChecks: false);
    });

    test('guard: nothing is created in the temp database', () {
      withEngine((e) {
        expect(e.run('CREATE TABLE t(x)')['ok'], true);
        for (final sql in [
          'CREATE TEMP TABLE a(x)',
          'CREATE TABLE temp.b(x)',
          'CREATE TEMP TABLE c AS SELECT 1',
          'CREATE TEMP VIEW v AS SELECT 1',
          'CREATE TEMP TRIGGER tr AFTER INSERT ON t BEGIN SELECT 1; END',
        ]) {
          expect(errorOf(e.run(sql)), notAllowed, reason: sql);
        }
      });
    });

    test('guard: VACUUM INTO is refused by the engine past the text check', () {
      withEngine((e) {
        final error = errorOf(e.run("VACUUM INTO 'copy.db'"));
        expect(error, 'authorization denied');
      }, textChecks: false);
    });
  });

  group('the limits', () {
    test('guard: the schema cannot be written by hand (defensive mode), even without the '
        'authorizer', () {
      withEngine(
        (e) {
          expect(e.run('CREATE TABLE t(x)')['ok'], true);
          expect(e.run('PRAGMA writable_schema = ON')['ok'], true);
          expect(
            errorOf(e.run("UPDATE sqlite_schema SET sql = 'CREATE TABLE t(y)' WHERE name = 't'")),
            'table sqlite_master may not be modified',
          );
        },
        guards: dsqLimits | dsqDeadline,
        textChecks: false,
      );
    });

    test('guard: no database can be attached, even without the authorizer', () {
      withEngine(
        (e) {
          expect(errorOf(e.run("ATTACH ':memory:' AS x")), 'too many attached databases - max 0');
          expect(errorOf(e.run("VACUUM INTO 'copy.db'")), 'too many attached databases - max 0');
        },
        guards: dsqLimits | dsqDeadline,
        textChecks: false,
      );
    });

    test('guard: one value is capped (SQLITE_LIMIT_LENGTH)', () {
      withEngine((e) {
        expect(errorOf(e.run('SELECT length(zeroblob(17000000))')), 'string or blob too big');
        expect(e.run('SELECT length(zeroblob(1000000)) AS n')['rows'], [
          [1000000],
        ]);
      });
    });

    test('guard: the database is capped (max_page_count)', () {
      withEngine((e) {
        expect(e.run('CREATE TABLE t(x)')['ok'], true);
        final r = e.run(
          'WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 400) '
          'INSERT INTO t SELECT randomblob(10000) FROM c',
        );
        expect(errorOf(r), 'database or disk is full');
        expect(e.run('SELECT count(*) AS n FROM t')['rows'], [
          [0],
        ]);
      }, limits: const SqlLimits(maxDatabaseBytes: 1024 * 1024));
    });

    test('guard: all of SQLite\'s memory is capped (the heap limit)', () {
      withEngine((e) {
        final error = errorOf(e.run('SELECT length(randomblob(12000000))'));
        expect(
          error,
          'Out of memory: the task\'s SQLite may use 8 MB in all. Work on less data at once, or aggregate.',
        );
        // The database stays usable.
        expect(e.run('SELECT 1 AS one')['rows'], [
          [1],
        ]);
      }, limits: const SqlLimits(maxHeapBytes: 8 * 1024 * 1024));
      // Back to the default for the tests after.
      withEngine((e) => e.run('SELECT 1'));
    });
  });

  group('what is compiled', () {
    test('guard: no extension loading, no mmap, temporary storage in memory', () {
      withEngine((e) {
        expect(errorOf(e.run("SELECT load_extension('x')")), 'no such function: load_extension');
        final options = [
          for (final row in e.run('PRAGMA compile_options')['rows']! as List) (row as List).first,
        ];
        expect(
          options,
          containsAll(['OMIT_LOAD_EXTENSION', 'TEMP_STORE=3', 'MAX_MMAP_SIZE=0', 'DQS=0']),
        );
        expect(e.run('PRAGMA temp_store')['rows'], [
          [2],
        ]);
      }, textChecks: false);
    });
  });

  group('the deadline', () {
    test('guard: a runaway statement is stopped at timeoutMs by the engine itself', () async {
      final clock = Stopwatch()..start();
      // In an isolate of its own: were the deadline gone, the statement would never return.
      final stopped = await Isolate.run(() {
        final e = SqlEngine.open(const SqlLimits(timeoutMs: 300));
        try {
          e.timed(
            () => e.run(
              'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c',
            ),
          );
          return false;
        } on SqlInterrupted {
          return true;
        } finally {
          e.close();
        }
      }).timeout(const Duration(seconds: 20));
      expect(stopped, true);
      expect(clock.elapsedMilliseconds, lessThan(5000));
    });
  });

  group('the text checks', () {
    test('guard: each refusal says why, before the engine sees the SQL', () {
      expect(
        sqlRefusal("ATTACH 'x' AS y"),
        'ATTACH and DETACH are not available: each task has one in-memory database, with a size cap.',
      );
      expect(
        sqlRefusal("select LOAD_EXTENSION ('x')"),
        'load_extension is not available: this SQLite has no extensions.',
      );
      for (final sql in [
        'PRAGMA max_page_count = 1',
        'PRAGMA "max_page_count" = 1',
        'PRAGMA main.[page_size](512)',
      ]) {
        expect(
          sqlRefusal(sql),
          'This PRAGMA would change the size cap of the database, which is fixed.',
          reason: sql,
        );
      }
      expect(
        sqlRefusal("VACUUM main INTO 'x.db'"),
        'VACUUM INTO writes another database file, which is not available.',
      );
      expect(
        sqlRefusal('SELECT 1;' * 30000),
        'The SQL is longer than 200000 characters. Insert the data in several smaller calls.',
      );
      // A word in a string or a comment is not code.
      expect(sqlRefusal("SELECT 'attach' -- detach\n"), isNull);
    });
  });

  group('the output', () {
    test('guard: rows, cells and the whole answer are capped, blobs described', () {
      withEngine((e) {
        final many = e.run(
          'WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 500) SELECT i FROM c',
        );
        expect((many['rows']! as List).length, 200);
        expect(many['rowCount'], 500);
        expect(many['truncated'], true);
        expect(
          many['note'],
          'Showing 200 of 500 rows. Aggregate in SQL (COUNT, SUM, GROUP BY, LIMIT) rather than reading many rows.',
        );
        final wide = e.run(
          "WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 100) SELECT printf('%.3000c', 'x') AS s FROM c",
        );
        final rows = wide['rows']! as List;
        // Cut to maxCellChars. The app cuts a collected cell twice, so the count after the cut is
        // that of the first cut's suffix (23), not 952: kept as the app's worker answers on the web.
        final cell = (rows.first as List).first! as String;
        expect(cell, startsWith('x' * 2048));
        expect(cell.substring(2048), '… [23 more characters]');
        expect(wide['truncated'], true);
        expect('${{'columns': wide['columns'], 'rows': rows}}'.length, lessThan(40000));
        expect(e.run('SELECT x\'00ff\' AS b')['rows'], [
          ['<blob, 2 bytes>'],
        ]);
        expect(e.run('SELECT 9007199254740993 AS big')['rows'], [
          ['9007199254740993'],
        ]);
      });
    });
  });

  group('the collector', () {
    test('guard: past maxRows a row is only counted, never kept', () {
      final c = RowCollector();
      for (var i = 0; i < 500; i++) {
        c.add([i, 'x' * 10]);
      }
      expect(c.rows, hasLength(200));
      expect(c.cut, true);
      // A row of huge cells: kept cut, and the next ones not kept once the answer is full.
      final big = RowCollector();
      for (var i = 0; i < 50; i++) {
        big.add(['y' * 100000]);
      }
      expect(big.rows.length, lessThan(50));
      expect((big.rows.first.first! as String).length, lessThan(2100));
    });
  });

  group('the isolate', () {
    test(
      'guard: a worker that does not answer in timeoutMs is terminated (the web\'s only stop)',
      () async {
        final port = _SilentPort();
        const limits = SqlLimits(timeoutMs: 300);
        final session = SqlSession(() => port, limits);
        final clock = Stopwatch()..start();
        final r = await session.run('SELECT 1');
        expect(r['error'], sqlTimeoutError(limits));
        expect(port.terminated, true);
        expect(clock.elapsedMilliseconds, lessThan(3000));
      },
    );

    test('guard: a call past its time ends the isolate and the task\'s database, and its '
        'database is freed', () async {
      const limits = SqlLimits(timeoutMs: 500);
      final sql = createSqlTools(worker: sqliteIsolateWorker(limits), limits: limits);
      final session = sql.sessions.of('run-1');
      expect((await session.run('CREATE TABLE t(x)'))['ok'], true);
      final clock = Stopwatch()..start();
      final r = await session.run(
        'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c',
      );
      expect(r['error'], sqlTimeoutError(limits));
      expect(clock.elapsedMilliseconds, lessThan(5000));
      // The database went with it: the next call starts an empty one.
      expect((await session.run('SELECT * FROM t'))['error'], 'no such table: t');
      sql.closeAll();
      expect(await settledDatabases(), 0);
      // And the process is fine.
      final again = createSqlTools(worker: sqliteIsolateWorker());
      expect((await again.sessions.of('x').run('SELECT 6 * 7 AS n'))['rows'], [
        [42],
      ]);
      again.closeAll();
      expect(await settledDatabases(), 0);
    });

    test('guard: a call the engine stopped at its deadline ends the task\'s database', () async {
      final ports = <_TimeoutPort>[];
      final session = SqlSession(() {
        final port = _TimeoutPort();
        ports.add(port);
        return port;
      });
      final r = await session.run('SELECT 1');
      expect(r['error'], sqlTimeoutError());
      expect(ports.single.terminated, true);
      // The next call starts a new database.
      await session.run('SELECT 1');
      expect(ports, hasLength(2));
    });

    test('guard: each run has its own database, ended with the run', () async {
      final sql = createSqlTools(worker: sqliteIsolateWorker());
      expect((await sql.sessions.of('a').run('CREATE TABLE t(x)'))['ok'], true);
      expect((await sql.sessions.of('b').run('SELECT * FROM t'))['error'], 'no such table: t');
      expect(sql.sessions.size, 2);
      sql.closeAll();
      expect(sql.sessions.size, 0);
      expect((await sql.sessions.of('a').run('SELECT * FROM t'))['error'], 'no such table: t');
      sql.closeAll();
      expect(await settledDatabases(), 0);
    });
  });

  group('a file loaded', () {
    test('guard: a header never reaches SQL, a name is checked, a load is all or nothing', () {
      withEngine((e) {
        final r = e.load(
          table: 'people',
          format: 'csv',
          text: 'x"); DROP TABLE t; --,2nd\n1,a\n2,b\n',
        );
        expect(r['ok'], true, reason: '$r');
        expect(r['columns'], [
          {'name': 'x_DROP_TABLE_t', 'type': 'INTEGER'},
          {'name': 'c_2nd', 'type': 'TEXT'},
        ]);
        expect(
          e.load(table: 'a b', format: 'csv', text: 'x\n1')['error'],
          startsWith('The table name'),
        );
        expect(
          e.load(table: 'sqlite_x', format: 'csv', text: 'x\n1')['error'],
          'Table names starting with sqlite_ are reserved.',
        );
        final big = StringBuffer('x\n');
        for (var i = 0; i < 300; i++) {
          big.writeln('y' * 5000);
        }
        expect(
          e.load(table: 'big', format: 'csv', text: '$big')['error'],
          'The file does not fit: the task\'s database is capped at 1 MB. Nothing was loaded.',
        );
        expect(e.run("SELECT count(*) FROM sqlite_schema WHERE name = 'big'")['rows'], [
          [0],
        ]);
      }, limits: const SqlLimits(maxDatabaseBytes: 1024 * 1024));
    });

    test('guard: a load that fails half-way is rolled back, and a table it replaced is kept', () {
      withEngine((e) {
        expect(e.load(table: 'keep', format: 'csv', text: 'x\n1\n2')['ok'], true);
        // The second row is over one value's cap: SQLite refuses that statement only, so the
        // table made and the row inserted go only by the engine's ROLLBACK.
        final text = 'x\nshort\n${'y' * 2000}\n';
        expect(e.load(table: 'keep', format: 'csv', text: text, replace: true)['ok'], false);
        expect(e.load(table: 'fresh', format: 'csv', text: text)['ok'], false);
        expect(e.run('SELECT count(*) FROM keep')['rows'], [
          [2],
        ]);
        expect(e.run("SELECT count(*) FROM sqlite_schema WHERE name = 'fresh'")['rows'], [
          [0],
        ]);
        // And no transaction is left open: the next write commits.
        expect(e.run('CREATE TABLE after(x)')['ok'], true);
      }, limits: const SqlLimits(maxValueBytes: 1000));
    });
  });
}

/// A worker that starts and then never answers: a query running away where nothing interrupts it.
class _SilentPort implements SqlWorkerPort {
  var terminated = false;
  @override
  void post(Map<String, Object?> message) {}
  @override
  void listen(void Function(Map<Object?, Object?> message) onMessage, void Function() onError) {
    scheduleMicrotask(() => onMessage({'id': 0, 'op': 'ready'}));
  }

  @override
  void terminate() => terminated = true;
}

/// A worker whose engine answers every call with its deadline passed.
class _TimeoutPort implements SqlWorkerPort {
  var terminated = false;
  void Function(Map<Object?, Object?> message)? _on;
  @override
  void post(Map<String, Object?> message) =>
      scheduleMicrotask(() => _on?.call({'id': message['id'], 'op': 'timeout'}));
  @override
  void listen(void Function(Map<Object?, Object?> message) onMessage, void Function() onError) {
    _on = onMessage;
    scheduleMicrotask(() => onMessage({'id': 0, 'op': 'ready'}));
  }

  @override
  void terminate() => terminated = true;
}
