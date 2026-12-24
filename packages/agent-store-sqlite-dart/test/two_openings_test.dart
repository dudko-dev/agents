// Two openings of one database in one process (two isolates, two windows of one app): the second
// must not take the first one's lock away. Closing any descriptor of a file drops every POSIX lock
// the process holds on it, and a program that then closes the store takes itself for the last one
// and removes the log the first is still writing.
//
// Python is the other process here: it takes the lock SQLite would take, and its SQLite is the
// system's, not the one under test.
import 'dart:io';
import 'dart:isolate';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:dudko_agent_store_sqlite/src/openings.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

/// The system's Python first: on Linux and macOS its SQLite is an older one, and an older one is
/// what removes a log it takes for its own.
final String? _python = ['/usr/bin/python3', 'python3'].where((p) {
  try {
    return Process.runSync(p, ['-c', 'import fcntl, sqlite3']).exitCode == 0;
  } on ProcessException {
    return false;
  }
}).firstOrNull;

String _run(String script, List<String> args) {
  final r = Process.runSync(_python!, ['-c', script, ...args]);
  expect(r.exitCode, 0, reason: '${r.stderr}');
  return (r.stdout as String).trim();
}

/// `held` while another process cannot take the whole database: SQLite's shared lock is the 510
/// bytes at 0x40000002.
String _lockSeenByAnotherProcess(String path) => _run(
  '''
import fcntl, sys
with open(sys.argv[1], 'r+b') as f:
    try:
        fcntl.lockf(f, fcntl.LOCK_EX | fcntl.LOCK_NB, 510, 0x40000002)
        print('free')
    except OSError:
        print('held')
''',
  [path],
);

/// Another program opens the database, writes one row and closes it.
void _anotherProgramWrites(String path, String key) => _run(
  '''
import sqlite3, sys
c = sqlite3.connect(sys.argv[1], isolation_level=None)
c.execute("INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) "
          "VALUES ('local', 'n', ?, '1', 1, 1)", (sys.argv[2],))
c.close()
''',
  [path, key],
);

void _put(SqliteStore store, String key) =>
    store.call('kv.put', {'ns': 'n', 'key': key, 'json': 1});

/// Opens the store and closes it in an isolate of its own, which says when it is about to.
Future<void> _openElsewhere(String path, SendPort starting) => Isolate.run(() {
  starting.send(null);
  SqliteStore.open(path).close();
});

/// [_openElsewhere], started: `done` says whether it is over.
Future<({Future<void> over, bool Function() done})> _started(String path) async {
  final starting = ReceivePort();
  var done = false;
  final over = _openElsewhere(path, starting.sendPort).then((_) {
    done = true;
  });
  await starting.first;
  return (over: over, done: () => done);
}

/// Until someone waits to be alone: a new opening is refused then, and not before.
Future<void> _someoneWaitsToBeAlone() async {
  final waited = Stopwatch()..start();
  while (true) {
    try {
      holdOpenings(alone: false, waitMs: 0)();
    } on SqliteException {
      return;
    }
    if (waited.elapsed > const Duration(seconds: 20)) fail('nothing waited to be alone');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

void main() {
  late Directory dir;
  late String path;

  setUp(() {
    dir = scratch('openings');
    path = '${dir.path}/s.db';
  });

  tearDown(() => dir.deleteSync(recursive: true));

  group('the lock over openings', () {
    /// A connection that keeps a log beside the database, as an open store does.
    Database withLog() {
      final db = sqlite3.open(path);
      db.execute('PRAGMA journal_mode = WAL');
      db.select('SELECT count(*) FROM sqlite_schema');
      return db;
    }

    // A wait, because suites run side by side share the lock.
    void Function() hold({required bool alone}) => holdOpenings(alone: alone, waitMs: 20000);

    test('a database file is not read while an opening of another isolate is under way', () async {
      SqliteStore.open(path).close();
      final opening = hold(alone: false);
      final other = await _started(path);
      await _someoneWaitsToBeAlone();
      expect(other.done(), isFalse);
      opening();
      await other.over;
    });

    test('no opening is made while a database file is read', () async {
      SqliteStore.open(path).close();
      final db = withLog(); // the other isolate has nothing to read, only to open
      addTearDown(db.close);
      final reading = hold(alone: true);
      final other = await _started(path);
      await Future<void>.delayed(const Duration(seconds: 1));
      expect(other.done(), isFalse);
      reading();
      await other.over;
    });

    test('the file is not read if the opening it waited for has made a log', () async {
      if (_python == null) return _noPython();
      SqliteStore.open(path).close();
      final opening = hold(alone: false);
      final other = await _started(path);
      await _someoneWaitsToBeAlone();
      final db = withLog();
      addTearDown(db.close);
      opening();
      await other.over;
      expect(_lockSeenByAnotherProcess(path), 'held', reason: 'its lock was not dropped');
    }, testOn: '!windows');

    test('is let go by every opening, a refused one too', () {
      void free() => hold(alone: true)();

      SqliteStore.open(path).close();
      free();
      final db = withLog();
      addTearDown(db.close);
      SqliteStore.open(path).close();
      free();
      db.execute('PRAGMA user_version = 99'); // refused through the log
      expect(() => SqliteStore.open(path), throwsA(isA<StorageError>()));
      free();
      db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close(); // and from the header, with no log
      expect(() => SqliteStore.open(path), throwsA(isA<StorageError>()));
      free();
    });
  });

  group('two openings in one process', () {
    late String link;

    setUp(() {
      Directory('${dir.path}/elsewhere').createSync();
      link = '${dir.path}/elsewhere/link.db';
      Link(link).createSync(path);
    });

    for (final (name, viaLink) in [
      ('of one path', (false, false)),
      ('the second through a symbolic link', (false, true)),
      ('the first through a symbolic link', (true, false)),
      ('both through a symbolic link', (true, true)),
    ]) {
      String first() => viaLink.$1 ? link : path;
      String second() => viaLink.$2 ? link : path;

      /// The store is made before it is opened through the link (nothing is there to follow yet).
      SqliteStore openFirst() {
        SqliteStore.open(path).close();
        return SqliteStore.open(first());
      }

      test('$name: the lock stays', () {
        if (_python == null) return _noPython();
        final a = openFirst();
        _put(a, 'before');
        expect(_lockSeenByAnotherProcess(path), 'held');
        final b = SqliteStore.open(second());
        expect(_lockSeenByAnotherProcess(path), 'held');
        b.close();
        expect(_lockSeenByAnotherProcess(path), 'held');
        a.close();
        expect(_lockSeenByAnotherProcess(path), 'free');
      });

      test('$name, and another program that comes and goes: nothing is lost', () {
        if (_python == null) return _noPython();
        final a = openFirst();
        _put(a, 'before');
        final b = SqliteStore.open(second());
        _anotherProgramWrites(path, 'other-1');
        expect(File('$path-wal').existsSync(), isTrue, reason: 'the log is still ours');
        _put(a, 'own-1');
        _put(b, 'own-2');
        _anotherProgramWrites(path, 'other-2');
        _put(a, 'later');
        a.close();
        b.close();

        final db = sqlite3.open(path);
        addTearDown(db.close);
        expect(db.select('PRAGMA integrity_check').single.columnAt(0), 'ok');
        expect(db.select('SELECT key FROM kv ORDER BY key').map((r) => r['key']), [
          'before',
          'later',
          'other-1',
          'other-2',
          'own-1',
          'own-2',
        ]);
      });
    }
  }, testOn: '!windows');
}

void _noPython() {
  if (Platform.environment['CI'] != null) fail('python3 is not there');
  markTestSkipped('python3 is not there');
}
