// "Search my files and chats" kept between launches (lib/search, over the storage ports): a start
// reads the index back and indexes only what changed since; what is deleted or written over takes
// its copy out of the database at once; a lost or damaged index is made again; off, nothing is
// kept. Over the real SQLite backend, counting every call made to it.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/index_store.dart';
import 'package:dudko_agent_app/search/semantic.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/deindexing.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatRecord, StorageBackend, StorageError, StorageErrorCode, StorageNotice, keyOf;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/sqlite_backend.dart';
import 'helpers/vectors.dart';
import 'semantic_test.dart' show FakeEmbedder, until;

/// One run of the app over a store: its storage, its files and its index.
class _Launch {
  _Launch(
    this.backend, {
    int? maxTotalChars,
    Future<void> Function()? breathe,
    VectorStore? vectors,
  }) {
    storage = PortStorage(backend, erase: () async {});
    files = VirtualFileSystem(store: storage.files, namespace: 'demo');
    index = LocalSearchIndex(
      storage.searchSources(files),
      store: storage.searchIndex,
      vectorStore: vectors ?? storage.vectors,
      maxTotalChars: maxTotalChars ?? 8000000,
      breathe: breathe,
    );
  }
  final StorageBackend backend;
  late final PortStorage storage;
  late final VirtualFileSystem files;
  late final LocalSearchIndex index;

  Future<void> file(String path, String text) async => files.write(path, text);

  Future<void> chat(String id, List<String> texts, {int at = 1000, String? title}) =>
      storage.chats.save(id, [
        for (var i = 0; i < texts.length; i++)
          {'id': '$id-$i', 'role': i.isEven ? 'user' : 'assistant', 'content': texts[i]},
      ], now: () => at);

  /// The files and chats [query] finds, each once.
  Future<List<String>> found(String query) async => {
    for (final h in await index.searchFiles(query)) h.path,
    for (final h in await index.searchChats(query)) 'chat:${h.chatId}',
  }.toList();
}

/// Every call as made, answering nothing.
class _Recorded implements StorageBackend {
  final calls = <String>[];
  String? fails;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    calls.add(op == 'search.deleteDoc' ? '$op ${args['key']}' : op);
    if (op == fails) throw StorageError(StorageErrorCode.crashed, 'gone');
    return null;
  }

  @override
  Stream<StorageNotice> get notices => const Stream.empty();

  @override
  Future<void> close() async {}
}

/// A vector store that does something else before it answers its first read.
class _Meanwhile implements VectorStore {
  _Meanwhile(this.inner, this.first);
  final VectorStore inner;
  Future<void> Function()? first;

  @override
  Future<void> read(String model, Future<void> Function(Map<String, Float32List> page) take) async {
    final then = first;
    first = null;
    await then?.call();
    await inner.read(model, take);
  }

  @override
  Future<String?> model() => inner.model();
  @override
  Future<void> put(String model, Map<String, Float32List> byHash) => inner.put(model, byHash);
  @override
  Future<void> retain(String model, Set<String> hashes) => inner.retain(model, hashes);
  @override
  Future<void> clear() => inner.clear();
}

/// The calls that read a source's content, or write the index.
List<String> _reads(Iterable<String> calls) => [
  for (final op in calls)
    if (const {
      'files.get',
      'blobs.get',
      'chats.get',
      'messages.list',
      'search.putDoc',
      'search.deleteDoc',
    }.contains(op))
      op,
];

/// Every file of the database's directory as one string: what is on disk, whatever table or log.
/// The log still holds pages as they were until it is emptied, which the app's store does two
/// seconds after its last call (and at close); this store runs on the test's isolate, so here.
String _disk(SqliteBackend backend) {
  expect(backend.store.truncateWal(), isTrue);
  return [
    for (final f in backend.dir.listSync(recursive: true).whereType<File>())
      latin1.decode(f.readAsBytesSync()),
  ].join('\n');
}

Future<List<String>> _keys(SqliteBackend backend) async =>
    [for (final d in await PortIndexStore(backend).docs()) d.key]..sort();

/// The real store, refusing or hooking one operation.
class _Hooked implements StorageBackend {
  _Hooked(this.inner);
  final SqliteBackend inner;
  String? refuse;
  Future<void> Function(Map<String, Object?> args)? before;
  String? hooked;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    if (op == refuse) throw StorageError(StorageErrorCode.crashed, 'full');
    if (op == hooked) await before?.call(args);
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

void main() {
  late SqliteBackend backend;
  setUp(() => backend = SqliteBackend.open());
  tearDown(() => backend.dispose());

  Future<_Launch> filled() async {
    final a = _Launch(backend);
    await a.file('/notes/garden.md', '# Garden\n\nWe plant tomatoes in May.');
    await a.file('/notes/trip.md', 'The train to Lisbon leaves at nine.');
    await a.file('/data/people.csv', 'id,name\n1,Anna');
    await a.chat('c1', ['Where to eat pasteis de nata?', 'Try Belem.'], at: 2000);
    await a.chat('c2', ['How do I prune a quince?', 'In late winter.'], at: 3000);
    await a.index.refresh();
    return a;
  }

  const queries = ['tomatoes', 'lisbon', 'anna', 'nata', 'quince'];

  group('after a start', () {
    test('a search finds the same, reading no file and no chat and writing nothing', () async {
      final a = await filled();
      final before = [for (final q in queries) await a.found(q)];
      expect(before.expand((x) => x), hasLength(queries.length));
      backend.calls.clear();
      final b = _Launch(backend);
      final after = [for (final q in queries) await b.found(q)];
      expect(after, before);
      expect(_reads(backend.calls), isEmpty);
      expect(b.index.status.files, 3);
      expect(b.index.status.chats, 2);
    });

    test('the kept index is read once, not at every search', () async {
      await filled();
      final b = _Launch(backend);
      backend.calls.clear();
      await b.found('tomatoes');
      await b.found('lisbon');
      await b.index.refresh();
      expect(backend.calls.where((c) => c == 'search.docs'), hasLength(1));
      expect(backend.calls.where((c) => c == 'search.chunks'), hasLength(1));
    });

    test('only what changed since is read and indexed again', () async {
      final a = await filled();
      await a.file('/notes/garden.md', '# Garden\n\nWe plant beans in June.');
      await a.chat('c1', ['Where to eat pasteis de nata?', 'Try Belem.', 'And fado?'], at: 4000);
      await a.file('/notes/new.md', 'Zucchini soup.');
      await a.files.delete('/notes/trip.md');
      await a.storage.chats.delete('c2');
      backend.calls.clear();
      final b = _Launch(backend);
      expect(await b.found('beans'), ['/notes/garden.md']);
      expect(backend.calls.where((c) => c == 'files.get'), hasLength(2)); // garden, new
      expect(backend.calls.where((c) => c == 'messages.list'), hasLength(1)); // c1
      expect(backend.calls.where((c) => c == 'search.putDoc'), hasLength(3));
      expect(await b.found('fado'), ['chat:c1']);
      expect(await b.found('zucchini'), ['/notes/new.md']);
      expect(await b.found('tomatoes'), isEmpty);
      expect(await b.found('lisbon'), isEmpty);
      expect(await b.found('quince'), isEmpty);
    });

    test('what went without the app\'s own delete leaves the index at the next search', () async {
      final a = await filled();
      // Under the app's storage: as an older release, or a delete the index could not follow.
      await backend.call('files.delete', {'ns': 'demo', 'path': '/notes/trip.md'});
      await backend.call('chats.delete', {'id': 'c2'});
      expect(await _keys(backend), hasLength(5));
      final b = _Launch(backend);
      await b.index.refresh();
      expect(await _keys(backend), ['chat:c1', 'file:/data/people.csv', 'file:/notes/garden.md']);
      expect(_disk(backend), isNot(contains('leaves at nine')));
      expect(a.index.status.files, 3, reason: 'the first launch has not looked since');
    });

    test('a renamed chat is read again: its title is searched', () async {
      final a = await filled();
      await a.storage.chats.rename('c1', 'Portuguese sweets');
      expect(await _Launch(backend).found('portuguese'), ['chat:c1']);
    });

    test('a chat deleted and made again of the same id and time is read again', () async {
      final a = await filled();
      await a.storage.chats.delete('c1');
      await a.chat('c1', ['Where to eat pasteis de nata?', 'Try Alfama.'], at: 2000);
      final b = _Launch(backend);
      expect(await b.found('alfama'), ['chat:c1']);
      expect(await b.found('belem'), isEmpty);
    });

    test('a source with nothing in it, or over the cap, is not read again', () async {
      final a = _Launch(backend, maxTotalChars: 60);
      await a.file('/empty.md', '   \n');
      await a.file('/old.md', 'alpha ${'x' * 80}');
      await a.index.refresh();
      expect(a.index.status.overCap, 1);
      expect(a.index.status.files, 0);
      backend.calls.clear();
      final b = _Launch(backend, maxTotalChars: 60);
      await b.index.refresh();
      expect(b.index.status.overCap, 1);
      expect(_reads(backend.calls), isEmpty);
      // With room for it again, it is read and indexed.
      final c = _Launch(backend);
      expect(await c.found('alpha'), ['/old.md']);
    });

    test('a kept document the cap has no room for now is left out, and counted', () async {
      final a = _Launch(backend);
      await a.file('/a.md', 'alpha ${'x' * 80}');
      await a.index.refresh();
      final b = _Launch(backend, maxTotalChars: 60);
      await b.index.refresh();
      expect(b.index.status.files, 0);
      expect(b.index.status.overCap, 1);
      expect(await PortIndexStore(backend).docs(), hasLength(1));
      backend.calls.clear();
      await _Launch(backend, maxTotalChars: 60).index.refresh();
      expect(_reads(backend.calls), isEmpty);
    });
  });

  group('deleted text leaves the database with the delete', () {
    // Each marker is a word of its own, found nowhere else.
    Future<_Launch> marked() async {
      final a = _Launch(backend);
      await a.file('/secret.md', 'xqzfilemarker in a note');
      await a.chat('c1', ['xqzchatmarker is what I said', 'Noted.']);
      await a.file('/kept.md', 'xqzkeptmarker stays');
      await a.index.refresh();
      expect(await _keys(backend), ['chat:c1', 'file:/kept.md', 'file:/secret.md']);
      return a;
    }

    test('a deleted chat', () async {
      final a = await marked();
      expect(_disk(backend), contains('xqzchatmarker'));
      await a.storage.chats.delete('c1');
      // Before any other search.
      expect(await _keys(backend), ['file:/kept.md', 'file:/secret.md']);
      expect(_disk(backend), isNot(contains('xqzchatmarker')));
      expect(_disk(backend), contains('xqzkeptmarker'));
    });

    test('a deleted file', () async {
      final a = await marked();
      expect(_disk(backend), contains('xqzfilemarker'));
      await a.files.delete('/secret.md');
      expect(await _keys(backend), ['chat:c1', 'file:/kept.md']);
      expect(_disk(backend), isNot(contains('xqzfilemarker')));
    });

    test('a file written over: its old text', () async {
      final a = await marked();
      await a.file('/secret.md', 'nothing to see');
      expect(await _keys(backend), ['chat:c1', 'file:/kept.md']);
      expect(_disk(backend), isNot(contains('xqzfilemarker')));
    });

    test('a chat written over by a restore', () async {
      final a = await marked();
      await a.storage.putChat(
        const ChatRecord(
          id: 'c1',
          title: 'Restored',
          createdAt: 1,
          updatedAt: 9,
          messages: [
            {'id': 'r1', 'role': 'user', 'content': 'another text'},
          ],
        ),
      );
      expect(await _keys(backend), ['file:/kept.md', 'file:/secret.md']);
      expect(_disk(backend), isNot(contains('xqzchatmarker')));
    });

    test('everything deleted', () async {
      final a = await marked();
      await a.storage.chats.clear();
      expect(await _keys(backend), ['file:/kept.md', 'file:/secret.md']);
      expect(_disk(backend), isNot(contains('xqzchatmarker')));
    });

    test('names the store keeps encoded: the same', () async {
      final a = _Launch(backend);
      await a.file('/50% off.md', 'xqzpercentmarker');
      await a.chat('chat 50%', ['xqzidmarker', 'ok']);
      await a.index.refresh();
      expect(await _keys(backend), hasLength(2));
      expect(keyOf('/50% off.md').id, isNot('/50% off.md'));
      await a.files.delete('/50% off.md');
      await a.storage.chats.delete('chat 50%');
      expect(await _keys(backend), isEmpty);
      expect(_disk(backend), isNot(contains('xqzpercentmarker')));
      expect(_disk(backend), isNot(contains('xqzidmarker')));
    });

    test('a very long name has a key of its own', () {
      final long = 'a' * 1100;
      expect(indexKey('file', long).length, lessThanOrEqualTo(1024));
      expect(indexKey('file', long), isNot(indexKey('file', '${long}b')));
      expect(indexKey('file', long), startsWith('file#'));
    });

    test('a chat deleted while it is being indexed leaves nothing', () async {
      final hooked = _Hooked(backend);
      final a = _Launch(hooked);
      await a.chat('c1', ['xqzracemarker', 'ok']);
      hooked.hooked = 'search.putDoc';
      hooked.before = (_) async {
        hooked.hooked = null;
        await a.storage.chats.delete('c1');
      };
      await a.index.refresh();
      expect(await _keys(backend), isEmpty);
      expect(a.index.status.chats, 0);
      expect(_disk(backend), isNot(contains('xqzracemarker')));
    });

    test('a file written while it is being indexed is read again, not kept old', () async {
      final hooked = _Hooked(backend);
      final a = _Launch(hooked);
      await a.file('/a.md', 'xqzoldmarker');
      hooked.hooked = 'search.putDoc';
      hooked.before = (_) async {
        hooked.hooked = null;
        await a.file('/a.md', 'xqznewmarker');
      };
      await a.index.refresh();
      expect(_disk(backend), isNot(contains('xqzoldmarker')));
      expect(await a.found('xqznewmarker'), ['/a.md']);
      expect(await a.found('xqzoldmarker'), isEmpty);
    });
  });

  group('the index is derived: lost or damaged, it is made again', () {
    test('all of it gone', () async {
      final a = await filled();
      final before = [for (final q in queries) await a.found(q)];
      for (final d in await PortIndexStore(backend).docs()) {
        await backend.call('search.deleteDoc', {'key': d.key});
      }
      final b = _Launch(backend);
      expect([for (final q in queries) await b.found(q)], before);
      expect(await _keys(backend), hasLength(5));
    });

    Future<void> damaged(
      Map<String, Object?> Function(Map<String, Object?> chunk) change, {
      Map<String, Object?> restamp = const {},
    }) async {
      await filled();
      final store = PortIndexStore(backend);
      final doc = (await store.docs()).firstWhere((d) => d.key == 'file:/notes/trip.md');
      final rows = <KeptChunk>[];
      await store.chunks((page) async => rows.addAll(page.where((r) => r.doc == doc.key)));
      await backend.call('search.putDoc', {
        'key': doc.key,
        'kind': doc.kind,
        'stamp': jsonEncode({...jsonDecode(doc.stamp) as Map<String, Object?>, ...restamp}),
        'chunks': [
          for (final r in rows) change({'text': r.text, 'terms': r.terms, 'textHash': r.textHash}),
        ],
      });
      backend.calls.clear();
      final b = _Launch(backend);
      expect(await b.found('lisbon'), ['/notes/trip.md']);
      // That one document was read again, the others were not.
      expect(backend.calls.where((c) => c == 'files.get'), hasLength(1));
      expect(backend.calls.where((c) => c == 'messages.list'), isEmpty);
    }

    test('words that are not this format', () => damaged((c) => {...c, 'terms': 'not json'}));

    test(
      'words of another shape',
      () => damaged((c) => {...c, 'terms': '[1,2,"",null,null,0,["a"],[]]'}),
    );

    // The stamp as it was but for one field: the signature still matches, so only that field says
    // the document is not to be taken.
    test('a stamp of another format', () => damaged((c) => c, restamp: {'v': 2}));

    test('a stamp of another tokenizer', () => damaged((c) => c, restamp: {'t': 't0'}));

    test('a stamp that counts other rows', () => damaged((c) => c, restamp: {'n': 2}));

    test('a row missing', () async {
      await filled();
      final store = PortIndexStore(backend);
      final doc = (await store.docs()).firstWhere((d) => d.key == 'file:/notes/trip.md');
      await backend.call('search.putDoc', {
        'key': doc.key,
        'kind': doc.kind,
        'stamp': doc.stamp,
        'chunks': <Object?>[],
      });
      backend.calls.clear();
      expect(await _Launch(backend).found('lisbon'), ['/notes/trip.md']);
      expect(backend.calls.where((c) => c == 'files.get'), hasLength(1));
    });

    test('a store that cannot be read: the search works, in memory', () async {
      await filled();
      final hooked = _Hooked(backend)..refuse = 'search.docs';
      final b = _Launch(hooked);
      expect(await b.found('lisbon'), ['/notes/trip.md']);
    });

    test('a store that takes no more: the search works, and keeps no old text', () async {
      final a = await filled();
      await a.file('/notes/trip.md', 'The bus to Porto leaves at ten.');
      // Another window's index of the old text, as if the delete had not reached it.
      await backend.call('search.putDoc', {
        'key': 'file:/notes/trip.md',
        'kind': 'file',
        'stamp': '{}',
        'chunks': [
          {'text': 'xqzstalemarker', 'terms': '[]', 'textHash': 'h'},
        ],
      });
      final hooked = _Hooked(backend)..refuse = 'search.putDoc';
      final b = _Launch(hooked);
      expect(await b.found('porto'), ['/notes/trip.md']);
      expect(await _keys(backend), isNot(contains('file:/notes/trip.md')));
      expect(_disk(backend), isNot(contains('xqzstalemarker')));
      // Taking writes again, the next pass keeps it.
      hooked.refuse = null;
      await b.file('/notes/trip.md', 'The bus to Porto leaves at eleven.');
      await b.index.refresh();
      expect(await _keys(backend), contains('file:/notes/trip.md'));
    });
  });

  group('a delete takes the index\'s copy with it (deindexing.dart)', () {
    const calls = <String, (Map<String, Object?>, String)>{
      'chats.delete': ({'id': 'x'}, 'chat:x'),
      'chats.put': ({'id': 'x'}, 'chat:x'),
      'messages.delete': ({'chatId': 'x', 'msgId': 'm'}, 'chat:x'),
      'files.delete': ({'ns': 'demo', 'path': '/x'}, 'file:/x'),
      'files.put': ({'ns': 'demo', 'path': '/x'}, 'file:/x'),
    };
    for (final MapEntry(key: op, value: (args, key)) in calls.entries) {
      test('$op: before it and after it, also when it fails', () async {
        final seen = _Recorded();
        await DeindexingBackend(seen).call(op, args);
        expect(seen.calls, ['search.deleteDoc $key', op, 'search.deleteDoc $key']);
        seen.calls.clear();
        seen.fails = op;
        await expectLater(DeindexingBackend(seen).call(op, args), throwsA(isA<StorageError>()));
        expect(seen.calls, ['search.deleteDoc $key', op, 'search.deleteDoc $key']);
      });
    }

    test('an index that cannot be written never stops the delete', () async {
      final seen = _Recorded()..fails = 'search.deleteDoc';
      await DeindexingBackend(seen).call('chats.delete', {'id': 'x'});
      expect(seen.calls, contains('chats.delete'));
    });

    test('nothing else touches the index', () async {
      final seen = _Recorded();
      for (final op in ['chats.get', 'messages.put', 'messages.saveChat', 'files.get', 'kv.put']) {
        await DeindexingBackend(seen).call(op, {'id': 'x', 'chatId': 'x', 'path': '/x'});
      }
      expect(seen.calls.where((c) => c.startsWith('search.')), isEmpty);
    });
  });

  test('a listing longer than a page is read whole', () async {
    final a = _Launch(backend);
    for (var i = 0; i < 501; i++) {
      await a.file('/f$i.md', 'x');
    }
    final listed = await a.storage.searchSources(a.files).listFiles();
    expect(listed, hasLength(501));
  });

  group('off', () {
    test('nothing is kept, and on again it is made again', () async {
      final a = await filled();
      await a.index.clear();
      expect(await _keys(backend), isEmpty);
      expect(a.index.status.files, 0);
      expect(_disk(backend), isNot(contains('pasteis de nata?\nTry')));
      expect(await a.found('nata'), ['chat:c1']);
      expect(await _keys(backend), hasLength(5));
    });

    test('off at a start empties what was kept, once', () async {
      await filled();
      final b = _Launch(backend);
      backend.calls.clear();
      await b.index.clear();
      expect(await _keys(backend), isEmpty);
      backend.calls.clear();
      await b.index.clear();
      expect(backend.calls, isEmpty);
    });

    test('turned off while a file with nothing in it is noted: nothing comes back', () async {
      final a = await filled();
      // The newest, so the pass comes to it first, before the kept documents.
      await Future<void>.delayed(const Duration(milliseconds: 5));
      await a.file('/zz-empty.md', '   ');
      final hooked = _Hooked(backend);
      final b = _Launch(hooked);
      Future<void>? off;
      hooked.hooked = 'search.putDoc';
      hooked.before = (_) async {
        hooked.hooked = null;
        off = b.index.clear();
      };
      await b.index.refresh();
      await off;
      expect(b.index.status.files + b.index.status.chats, 0);
      expect(await _keys(backend), isEmpty);
    });

    test('turned off while it is being made: nothing stays', () async {
      final a = _Launch(backend, breathe: () async {});
      for (var i = 0; i < 6; i++) {
        await a.file('/f$i.md', 'word$i here');
      }
      final hooked = _Hooked(backend);
      final b = _Launch(hooked);
      hooked.hooked = 'search.putDoc';
      Future<void>? off;
      hooked.before = (_) async {
        hooked.hooked = null;
        off = b.index.clear();
      };
      await b.index.refresh();
      await off;
      expect(await _keys(backend), isEmpty);
      expect(b.index.status.files, 0);
    });
  });

  test('the event loop is given back while a large index is made and read back', () async {
    var turns = 0;
    Future<void> breathe() async => turns++;
    final a = _Launch(backend, breathe: breathe);
    for (var i = 0; i < 40; i++) {
      await a.file('/f$i.md', List.generate(10, (j) => '# H$j\n\nline $i $j').join('\n\n'));
    }
    await a.index.refresh();
    expect(turns, greaterThanOrEqualTo(400 ~/ 48));
    turns = 0;
    await _Launch(backend, breathe: breathe).index.refresh();
    expect(turns, greaterThanOrEqualTo(400 ~/ 48));
  });

  group('by meaning', () {
    test(
      'after a start the kept vectors are read in pages, and nothing is embedded again',
      () async {
        final a = _Launch(backend);
        for (var i = 0; i < 6; i++) {
          await a.file(
            '/f$i.md',
            List.generate(100, (j) => '# H$j\n\nfile $i line $j').join('\n\n'),
          );
        }
        final first = FakeEmbedder();
        await a.index.setSemantic(first);
        await until(a.index, (p) => p.state == 'done');
        expect(a.index.progress.value.embedded, 600);

        backend.calls.clear();
        final b = _Launch(backend);
        final second = FakeEmbedder();
        await b.index.setSemantic(second);
        await until(b.index, (p) => p.state == 'done');
        expect(b.index.progress.value.embedded, 600);
        expect(second.documents, 0);
        // 600 pieces and 600 vectors, at most 500 a page: two, one after the other.
        expect(backend.calls.where((c) => c == 'search.chunks'), hasLength(2));
        expect(_reads(backend.calls), isEmpty);
        expect(backend.calls.where((c) => c == 'vectors.list'), hasLength(2));
        expect(await readVectors(b.storage.vectors, second.key), hasLength(600));
      },
    );

    test('a text that comes up while its vector is being read is not embedded again', () async {
      final a = _Launch(backend);
      await a.file('/a.md', 'first text');
      await a.file('/b.md', 'second text');
      final first = FakeEmbedder();
      await a.index.setSemantic(first);
      await until(a.index, (p) => p.state == 'done');
      await a.files.delete('/b.md');

      late _Launch b;
      final store = _Meanwhile(a.storage.vectors, () async {
        await b.file('/c.md', 'second text');
        await b.index.refresh();
      });
      b = _Launch(backend, vectors: store);
      final second = FakeEmbedder();
      await b.index.setSemantic(second);
      await until(b.index, (p) => p.state == 'done' && p.embedded == 2);
      expect(second.documents, 0);
    });
  });

  test('the words are kept, not made again from the text', () async {
    await filled();
    final store = PortIndexStore(backend);
    final rows = <KeptChunk>[];
    await store.chunks((page) async => rows.addAll(page));
    final row = rows.firstWhere((r) => r.doc == 'file:/notes/trip.md');
    final read = decodeTerms(row.terms, row.text)!;
    expect(read.words.words, containsAll(['train', 'lisbon', 'nine']));
    expect(read.chunk.text, row.text);
  });
}
