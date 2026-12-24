// "Search my files and chats" kept between launches in a browser: the index goes through the
// IndexedDB backend of the storage, a second launch reads no file and no chat, and a delete takes
// the index's copy with it. The rules themselves are `test/search_store_test.dart`, on the VM.

@TestOn('browser')
library;

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/index_store.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend, StorageNotice;
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart' show IndexedDbStorage;
import 'package:flutter_test/flutter_test.dart';

/// The store as it is, keeping the names of what is asked of it.
class _Counted implements StorageBackend {
  _Counted(this.inner);
  final StorageBackend inner;
  final calls = <String>[];

  @override
  Future<Object?> call(String op, Map<String, Object?> args) {
    calls.add(op);
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

({LocalSearchIndex index, PortStorage storage, VirtualFileSystem files}) _start(
  StorageBackend backend,
) {
  final storage = PortStorage(backend, erase: () async {});
  final files = VirtualFileSystem(store: storage.files, namespace: 'demo');
  final index = LocalSearchIndex(
    storage.searchSources(files),
    store: storage.searchIndex,
    vectorStore: storage.vectors,
  );
  return (index: index, storage: storage, files: files);
}

void main() {
  test('kept, read back without reading a source, and gone with its source', () async {
    final name = 'dudko-agent-search${DateTime.now().microsecondsSinceEpoch}';
    final store = await IndexedDbStorage.open(name, broadcast: false);
    addTearDown(() async {
      await store.close();
      await IndexedDbStorage.deleteDatabase(name);
    });
    final first = _start(store);
    await first.files.write('/notes/trip.md', 'The train to Lisbon leaves at nine.');
    await first.storage.chats.save('c1', [
      {'id': 'm0', 'role': 'user', 'content': 'How do I prune a quince?'},
    ], now: () => 1000);
    expect((await first.index.searchFiles('lisbon')).single.path, '/notes/trip.md');

    final counted = _Counted(store);
    final next = _start(counted);
    expect((await next.index.searchFiles('lisbon')).single.path, '/notes/trip.md');
    expect((await next.index.searchChats('quince')).map((h) => h.chatId).toSet(), {'c1'});
    expect(
      counted.calls.where(
        (c) => const {
          'files.get',
          'blobs.get',
          'chats.get',
          'messages.list',
          'search.putDoc',
          'search.deleteDoc',
        }.contains(c),
      ),
      isEmpty,
    );

    Future<List<String>> kept() async =>
        [for (final d in await PortIndexStore(store).docs()) d.key]..sort();
    expect(await kept(), ['chat:c1', 'file:/notes/trip.md']);
    await next.storage.chats.delete('c1');
    expect(await kept(), ['file:/notes/trip.md']);
    await next.files.delete('/notes/trip.md');
    expect(await kept(), isEmpty);
  });
}
