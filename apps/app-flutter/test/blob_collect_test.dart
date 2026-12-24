// What the app removes of deleted files' bytes, over the real SQLite store with a clock the test
// moves: nothing anything refers to, and nothing just written.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_app/storage/blob_collect.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:flutter_test/flutter_test.dart';

const _hour = 60 * 60 * 1000;

class _Store implements StorageBackend {
  _Store(String path) {
    store = SqliteStore.open(path, clock: () => now);
  }

  late final SqliteStore store;
  int now = 1000000;
  int collects = 0;
  final _told = StreamController<StorageNotice>.broadcast(sync: true);

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    if (op == 'blobs.collect') collects++;
    try {
      return store.call(op, args);
    } finally {
      store.takeNotices().forEach(_told.add);
    }
  }

  @override
  Stream<StorageNotice> get notices => _told.stream;

  @override
  Future<void> close() async => store.close();

  Future<bool> has(String sha) async =>
      (await call('blobs.has', {'sha256': sha}) as Map)['exists'] == true;

  /// A blob of [text], and a file that refers to it when [path] is given.
  Future<String> blob(String text, {String? path}) async {
    final put =
        await call('blobs.put', {'data': base64Encode(Uint8List.fromList(utf8.encode(text)))})
            as Map;
    final sha = put['sha256'] as String;
    if (path != null) await call('files.put', {'ns': 'w', 'path': path, 'sha256': sha});
    return sha;
  }
}

Future<void> _wait() => Future<void>.delayed(const Duration(milliseconds: 60));

void main() {
  late Directory dir;
  late _Store store;
  setUp(() {
    dir = Directory.systemTemp.createTempSync('agent-app-blobs-');
    store = _Store('${dir.path}/agent.db');
  });
  tearDown(() async {
    await store.close();
    dir.deleteSync(recursive: true);
  });

  test(
    'after the start: the bytes of a deleted file go, a referenced or a new blob stays',
    () async {
      final kept = await store.blob('kept', path: 'kept.bin');
      final gone = await store.blob('gone', path: 'gone.bin');
      final stray = await store.blob('stray');
      await store.call('files.delete', {'ns': 'w', 'path': 'gone.bin'});
      store.now += 25 * _hour;
      final young = await store.blob('young');
      final collector = BlobCollector(store, afterStart: const Duration(milliseconds: 20));
      expect(store.collects, 0, reason: 'never on the way to the first screen');
      await _wait();
      collector.dispose();
      expect(store.collects, 1);
      expect(await store.has(kept), isTrue);
      expect(await store.has(young), isTrue);
      expect(await store.has(gone), isFalse);
      expect(await store.has(stray), isFalse);
    },
  );

  test('a delete asks again, once for many; what it released waits out the 24 hours', () async {
    final a = await store.blob('a', path: 'a.bin');
    final b = await store.blob('b', path: 'b.bin');
    final collector = BlobCollector(
      store,
      afterStart: const Duration(milliseconds: 1),
      afterDelete: const Duration(milliseconds: 20),
    );
    await _wait();
    expect(store.collects, 1);
    await store.call('files.delete', {'ns': 'w', 'path': 'a.bin'});
    await store.call('files.delete', {'ns': 'w', 'path': 'b.bin'});
    await _wait();
    expect(store.collects, 2);
    expect(await store.has(a), isTrue);
    expect(await store.has(b), isTrue);
    collector.dispose();
    store.now += 25 * _hour;
    await store.call('files.put', {'ns': 'w', 'path': 'c.txt', 'inline': ''});
    await store.call('files.delete', {'ns': 'w', 'path': 'c.txt'});
    await _wait();
    expect(store.collects, 2, reason: 'a collector that was let go asks nothing');
  });

  test('a store that refuses is left for the next time', () async {
    final collector = BlobCollector(store, afterStart: const Duration(milliseconds: 1));
    await store.close();
    await _wait();
    collector.dispose();
    expect(store.collects, 1);
    store = _Store('${dir.path}/other.db');
  });
}
