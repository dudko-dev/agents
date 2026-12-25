import 'dart:async';
import 'dart:collection';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

/// Arguments the worker cannot even report a failure about: reading them throws a thing whose
/// `toString` throws, so the worker's isolate dies of an uncaught error.
class _Fatal extends MapBase<String, Object?> {
  Never _die() => throw _Mute();
  @override
  Object? operator [](Object? key) => _die();
  @override
  void operator []=(String key, Object? value) => _die();
  @override
  void clear() => _die();
  @override
  Iterable<String> get keys => _die();
  @override
  Object? remove(Object? key) => _die();
}

class _Mute {
  @override
  String toString() => throw StateError('mute');
}

void main() {
  late Directory dir;
  late SqliteStorage storage;

  setUp(() async {
    dir = scratch('async');
    storage = await SqliteStorage.open('${dir.path}/s.db');
  });

  tearDown(() async {
    await storage.close();
    dir.deleteSync(recursive: true);
  });

  test('a call is answered with the contract\'s JSON', () async {
    final h =
        await storage.call('chats.put', {
              'id': 'c1',
              'title': 'Hello',
              'createdAt': 10,
              'contentAt': 20,
            })
            as Map;
    expect(h, containsPair('id', 'c1'));
    expect(h['changeSeq'], 1);
    expect(await storage.call('chats.get', {'id': 'c1'}), containsPair('title', 'Hello'));
    expect(await storage.call('chats.get', {'id': 'nope'}), isNull);
  });

  test('an error comes back as a StorageError with the contract\'s code', () async {
    await expectLater(
      storage.call('chats.rename', {'id': 'nope', 'title': 'x'}),
      throwsA(isA<StorageError>().having((e) => e.code, 'code', 'not_found')),
    );
    await expectLater(
      storage.call('chats.put', {'id': '', 'title': 'x', 'createdAt': 1, 'contentAt': 1}),
      throwsA(isA<StorageError>().having((e) => e.code, 'code', 'invalid_argument')),
    );
  });

  test('calls made together are done in the order they were made', () async {
    final results = await Future.wait([
      for (var i = 0; i < 30; i++) storage.call('kv.put', {'ns': 'n', 'key': 'k$i', 'json': i}),
    ]);
    expect([for (final r in results) (r! as Map)['changeSeq']], [for (var i = 1; i <= 30; i++) i]);
  });

  test('a committed write is told on the notices stream, a failed one is not', () async {
    final seen = <StorageNotice>[];
    final sub = storage.notices.listen(seen.add);
    await storage.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
    await expectLater(
      storage.call('files.put', {'ns': 'w', 'path': 'p'}),
      throwsA(isA<StorageError>()),
    );
    await storage.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
    await Future<void>.delayed(Duration.zero);
    expect(seen, [
      const StorageNotice('kv', 'put', key: 'k', namespace: 'n'),
      const StorageNotice('chats', 'put', key: 'c'),
    ]);
    await sub.cancel();
  });

  test('a store of a newer schema is refused when it is opened', () async {
    final path = '${dir.path}/new.db';
    await (await SqliteStorage.open(path)).close();
    final raw = sqlite3.open(path);
    raw.execute("UPDATE meta SET value = '9' WHERE key = 'schema_version'");
    raw.close();
    await expectLater(
      SqliteStorage.open(path),
      throwsA(isA<StorageError>().having((e) => e.code, 'code', 'schema_too_new')),
    );
  });

  test('a worker that dies fails the calls waiting for it, and the later ones', () async {
    final stopped = throwsA(
      isA<StorageError>().having((e) => e.message, 'message', contains('worker stopped')),
    );
    final dying = storage.call('kv.put', _Fatal());
    final behind = storage.call('kv.get', {'ns': 'n', 'key': 'k'});
    await Future.wait([expectLater(dying, stopped), expectLater(behind, stopped)]);
    await expectLater(storage.call('kv.get', {'ns': 'n', 'key': 'k'}), stopped);
  }, timeout: const Timeout(Duration(seconds: 20)));

  test('after close every call fails at once', () async {
    await storage.close();
    expect(() => storage.call('kv.get', {'ns': 'n', 'key': 'k'}), throwsStateError);
  });

  test('two storages over one file see each other\'s committed writes', () async {
    final second = await SqliteStorage.open('${dir.path}/s.db');
    addTearDown(second.close);
    await storage.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 'from the first'});
    expect(
      await second.call('kv.get', {'ns': 'n', 'key': 'k'}),
      containsPair('json', 'from the first'),
    );
    final b = await second.call('kv.put', {'ns': 'n', 'key': 'k2', 'json': 2}) as Map;
    final a = await storage.call('kv.put', {'ns': 'n', 'key': 'k3', 'json': 3}) as Map;
    expect(a['changeSeq'], isNot(b['changeSeq']), reason: 'one counter per owner, not per handle');
  });
}
