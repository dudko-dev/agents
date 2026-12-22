// Opening a new database while another process is writing to it: the change to WAL is the one step
// that SQLite refuses at once, busy timeout or not, so the store waits for it itself.
import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

/// Holds the write lock of the database at [path] (not in WAL yet) until told to let go: what a
/// process that is making the store at the same moment does.
Future<void> _holdLock((String, SendPort) args) async {
  final (path, out) = args;
  final db = sqlite3.open(path)..execute('BEGIN IMMEDIATE');
  final go = ReceivePort();
  out.send(go.sendPort);
  final ms = await go.first as int;
  sleep(Duration(milliseconds: ms));
  db
    ..execute('ROLLBACK')
    ..close();
  Isolate.exit(out, 'released');
}

void main() {
  late Directory dir;
  setUp(() => dir = scratch('wal-open'));
  tearDown(() => dir.deleteSync(recursive: true));

  /// Another connection holds the write lock of a database not in WAL for [ms] from now on.
  Future<Future<Object?>> held(String path, int ms) async {
    sqlite3.open(path)
      ..execute('CREATE TABLE other (x)')
      ..close();
    final inbox = ReceivePort();
    final events = StreamIterator<Object?>(inbox);
    await Isolate.spawn(_holdLock, (path, inbox.sendPort));
    await events.moveNext();
    (events.current! as SendPort).send(ms);
    return () async {
      await events.moveNext();
      final last = events.current;
      inbox.close();
      return last;
    }();
  }

  test('waits for a writer that is there while the database is put in WAL mode', () async {
    final path = '${dir.path}/s.db';
    final released = await held(path, 400);
    final store = SqliteStore.open(path, busyTimeoutMs: 20000);
    addTearDown(store.close);
    expect(await released, 'released');
    store.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
    final raw = sqlite3.open(path);
    addTearDown(raw.close);
    expect(raw.select('PRAGMA journal_mode').single.columnAt(0), 'wal');
  });

  test('and no longer than the busy timeout', () async {
    final path = '${dir.path}/s.db';
    final released = await held(path, 3000);
    final clock = Stopwatch()..start();
    expect(
      () => SqliteStore.open(path, busyTimeoutMs: 300),
      throwsA(isA<SqliteException>().having((e) => e.resultCode, 'resultCode', 5)),
    );
    expect(clock.elapsedMilliseconds, inInclusiveRange(250, 2500));
    expect(await released, 'released');
  });
}
