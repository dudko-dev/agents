// What is deleted or written over is not left in the database's files: the space it had is
// overwritten (`secure_delete`), and the WAL, which still holds pages as they were, is emptied once
// the store is left alone. The tests read the bytes of the files.
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:dudko_agent_store_sqlite/src/core.dart' show StoreCore;
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

const _secret = 'zebra-quartz-secret';

/// Many pages of it: a large value has pages to itself, freed as whole pages.
final _large = List.filled(10000, _secret).join(' ');

/// Is [needle] anywhere in the bytes of the database or of its WAL?
bool _holds(String path, String needle) => [path, '$path-wal'].any((p) {
  final file = File(p);
  return file.existsSync() && latin1.decode(file.readAsBytesSync()).contains(needle);
});

int _wal(String path) {
  final file = File('$path-wal');
  return file.existsSync() ? file.lengthSync() : 0;
}

/// Waits until [done], up to 20 s.
Future<void> _until(bool Function() done, String what) async {
  final waited = Stopwatch()..start();
  while (!done()) {
    if (waited.elapsed > const Duration(seconds: 20)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

Map<String, Object?> _put(Object? json, [String key = 'k']) => {
  'ns': 'n',
  'key': key,
  'json': json,
};

void main() {
  late Directory dir;
  late String path;
  setUp(() {
    dir = scratch('removed-bytes');
    path = '${dir.path}/s.db';
  });
  tearDown(() => dir.deleteSync(recursive: true));

  /// Another connection, in the middle of a read: its snapshot is held until `COMMIT`.
  Database reader() {
    final raw = sqlite3.open(path)..execute('BEGIN');
    raw.select('SELECT count(*) FROM kv');
    addTearDown(raw.close);
    return raw;
  }

  group('the database holds nothing of', () {
    final cases = <String, (void Function(SqliteStore), void Function(SqliteStore))>{
      'a short deleted message': (
        (s) {
          for (final (session, content) in [('c', _secret), ('d', 'stays')]) {
            s.call('session.append', {
              'sessionId': session,
              'items': [
                {'role': 'user', 'content': content},
              ],
            });
          }
        },
        (s) => s.call('session.delete', {'sessionId': 'c'}),
      ),
      'a large deleted value': (
        (s) => s.call('kv.put', _put(_large)),
        (s) => s.call('kv.delete', {'ns': 'n', 'key': 'k'}),
      ),
      'a large value written over': (
        (s) => s.call('kv.put', _put(_large)),
        (s) => s.call('kv.put', _put('short')),
      ),
      'a deleted session': (
        (s) => s.call('session.append', {
          'sessionId': 'c',
          'items': [
            {'role': 'user', 'content': _large},
          ],
        }),
        (s) => s.call('session.delete', {'sessionId': 'c'}),
      ),
    };
    for (final MapEntry(key: what, value: (write, remove)) in cases.entries) {
      test(what, () {
        final first = SqliteStore.open(path);
        write(first);
        first.close();
        expect(_holds(path, _secret), isTrue, reason: 'the search sees what is there');
        final second = SqliteStore.open(path);
        remove(second);
        second.close();
        expect(_holds(path, _secret), isFalse);
      });
    }
  });

  test('the WAL is emptied once the store is left alone', () async {
    final store = await SqliteStorage.open(path, scrubAfter: null);
    addTearDown(store.close);
    await store.call('kv.put', _put(_secret));
    await store.call('kv.delete', {'ns': 'n', 'key': 'k'});
    expect(_holds(path, _secret), isTrue, reason: 'the WAL has the page as it was');
    await _until(() => _wal(path) == 0, 'the WAL to be emptied');
    expect(_holds(path, _secret), isFalse);
  });

  test('not while calls keep coming', () async {
    final store = await SqliteStorage.open(
      path,
      scrubAfter: null,
      truncateWalAfter: const Duration(seconds: 1),
    );
    addTearDown(store.close);
    await store.call('kv.put', _put(1));
    final busy = Stopwatch()..start();
    while (busy.elapsed < const Duration(milliseconds: 2500)) {
      await store.call('kv.get', {'ns': 'n', 'key': 'k'});
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    expect(_wal(path), isPositive);
    await _until(() => _wal(path) == 0, 'the WAL to be emptied');
  });

  test('what a process that was killed left in the WAL goes too', () async {
    SqliteStore.open(path).close();
    final left = sqlite3.open(path);
    addTearDown(left.close);
    left.execute("INSERT INTO meta (key, value) VALUES ('left', '$_secret')");
    expect(_wal(path), isPositive);
    final store = await SqliteStorage.open(
      path,
      scrubAfter: null,
      truncateWalAfter: const Duration(milliseconds: 100),
    );
    addTearDown(store.close);
    await _until(() => _wal(path) == 0, 'the WAL to be emptied');
  });

  test('a connection that is reading is not waited for', () {
    final store = StoreCore.open(path);
    addTearDown(store.close);
    store.call('kv.put', _put(1));
    final other = reader();
    store.call('kv.put', _put(2));
    final waited = Stopwatch()..start();
    expect(store.truncateWal(), isFalse);
    expect(
      waited.elapsed,
      lessThan(const Duration(seconds: 5)),
      reason: 'the busy timeout is 15 s',
    );
    expect(store.db.select('PRAGMA busy_timeout').single.columnAt(0), 15000);
    store.call('kv.put', _put(3));
    other.execute('COMMIT');
    expect(store.truncateWal(), isTrue);
    expect(_wal(path), 0);
  });

  test('and tried again once that connection is done, with no call to ask for it', () async {
    final store = await SqliteStorage.open(
      path,
      scrubAfter: null,
      truncateWalAfter: const Duration(milliseconds: 100),
    );
    addTearDown(store.close);
    await store.call('kv.put', _put(1));
    final other = reader();
    await store.call('kv.put', _put(2));
    await Future<void>.delayed(const Duration(milliseconds: 600));
    expect(_wal(path), isPositive);
    other.execute('COMMIT');
    await _until(() => _wal(path) == 0, 'the WAL to be emptied');
  });

  test('closing empties it while another process has the database open', () {
    final first = SqliteStore.open(path);
    final second = SqliteStore.open(path);
    addTearDown(second.close);
    first.call('kv.put', _put(1));
    expect(_wal(path), isPositive);
    first.close();
    expect(_wal(path), 0);
  });

  test('a database a newer release moved on is left as it is', () {
    final store = SqliteStore.open(path);
    store.call('kv.put', _put(1));
    final newer = sqlite3.open(path)..execute('PRAGMA user_version = 99');
    addTearDown(newer.close);
    // No call since: nothing has noticed yet.
    final before = _wal(path);
    expect(before, isPositive);
    expect(store.truncateWal(), isTrue, reason: 'nothing to try again');
    store.close();
    expect(_wal(path), before);
  });
}
