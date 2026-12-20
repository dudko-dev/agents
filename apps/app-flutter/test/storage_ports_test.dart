// The app's stores on the storage ports (a device after the move, `PortStorage`) and on sembast
// (the web, a launch whose move did not finish, `SembastStorage`): the same scenarios over both,
// so a store means the same on either. Then what is only the ports': the vectors, the restore of
// a chat as a backup holds it, the chats' text for the search, and a backup's round trip.

import 'dart:convert';
import 'package:dudko_agent/dudko_agent.dart' show Listing, ModelInfo, StoredMessage;
import 'package:dudko_agent_app/app/listings.dart';
import 'package:dudko_agent_app/memory/facts.dart';
import 'package:dudko_agent_app/memory/store.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/search/chats_source.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/vectors.dart' show unitVector;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/skills/import.dart';
import 'package:dudko_agent_app/skills/store.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/port_vectors.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/rigged_backend.dart';
import 'helpers/sqlite_backend.dart';

var _n = 0;

typedef Made = ({AppStorage storage, Future<void> Function() close});

Future<Made> _ports() async {
  final backend = SqliteBackend.open();
  return (storage: PortStorage(backend, erase: () async {}), close: backend.dispose);
}

Future<Made> _sembast() async {
  final db = await databaseFactoryMemory.openDatabase('storage-${_n++}');
  return (storage: SembastStorage(db), close: db.close);
}

final _places = <String, Future<Made> Function()>{'the ports': _ports, 'sembast': _sembast};

const _builtin = ['sql', 'files'];

void main() {
  for (final MapEntry(key: place, value: make) in _places.entries) {
    group('stores on $place', () {
      late Made made;
      late AppStorage s;
      setUp(() async {
        made = await make();
        s = made.storage;
      });
      tearDown(() => made.close());

      test(
        'the settings and the chosen model are kept, and no key is in what is written',
        () async {
          const key = 'sk-test-0123456789abcdefghijklmnop';
          final store = SettingsStore(s.settings);
          await store.save(DemoSettings({'maxIterations': 9, 'lang': 'de', 'egressAllow': key}));
          await store.saveModel(
            const ModelChoice(id: 'own-server', ownServerUrl: 'http://localhost:11434/v1'),
          );
          final again = SettingsStore(s.settings);
          expect((await again.load()).maxIterations, 9);
          expect((await again.load()).lang, 'de');
          expect((await again.loadModel()).id, 'own-server');
          expect(
            jsonEncode([for (final e in await s.settings.all()) e.value]),
            isNot(contains(key)),
            reason: 'a text that looks like a credential is never written',
          );
        },
      );

      test('the consents are kept across a restart and withdrawn one by one', () async {
        final consent = ConsentStore(s.settings);
        await consent.load();
        await consent.grant(Recipient.provider('google', 'Google AI'));
        await consent.grant(Recipient.provider('openai', 'OpenAI'));
        final again = ConsentStore(s.settings);
        await again.load();
        expect(again.has(Recipient.provider('google', 'Google AI')), isTrue);
        expect([for (final g in again.given) g.key], hasLength(2));
        await again.withdraw(Recipient.provider('google', 'Google AI').key);
        final third = ConsentStore(s.settings);
        await third.load();
        expect(third.has(Recipient.provider('google', 'Google AI')), isFalse);
        expect(third.has(Recipient.provider('openai', 'OpenAI')), isTrue);
      });

      test('a provider\'s listing, the roles and the tunings are kept', () async {
        final listings = ModelListings(s.listings);
        const model = ModelInfo(id: 'gpt-x', label: 'GPT X', tools: true, contextWindow: 128000);
        await listings.put(const Listing(provider: 'openai', models: [model], fetchedAt: 42));
        await listings.choose('smart', (provider: 'openai', id: 'gpt-x'));
        await listings.setAcross(true);
        await listings.tune('openai', 'gpt-x', {'window': 32768});
        final again = ModelListings(s.listings);
        await again.load();
        expect(again.of('openai')!.models.single.id, 'gpt-x');
        expect(again.of('openai')!.fetchedAt, 42);
        expect(again.choices['smart'], (provider: 'openai', id: 'gpt-x'));
        expect(again.across, isTrue);
        expect(again.tuningOf('openai', 'gpt-x').window, 32768);
        await again.forget('openai');
        final third = ModelListings(s.listings);
        await third.load();
        expect(third.of('openai'), isNull);
        expect(third.choices['smart'], isNotNull, reason: 'its choices stay');
      });

      test('the assistant\'s notes: kept, and two at once never keep one note twice', () async {
        var t = 1000;
        final facts = FactsStore(s.facts, now: () => t++);
        await facts.load();
        final results = await Future.wait([
          facts.add('I live in Lisbon', FactBy.person),
          facts.add('I live in Lisbon', FactBy.person),
          facts.add('I use metric units', FactBy.person),
        ]);
        expect(results.where((r) => r.ok), hasLength(2));
        final again = FactsStore(s.facts);
        await again.load();
        expect([for (final f in again.list()) f.text], ['I live in Lisbon', 'I use metric units']);
        await again.remove(again.list().first.id);
        final third = FactsStore(s.facts);
        await third.load();
        expect([for (final f in third.list()) f.text], ['I use metric units']);
      });

      test('the person\'s skills: kept, a name is not taken over silently, removed', () async {
        final skills = UserSkillsStore(s.skills, _builtin);
        const draft = SkillDraft(
          name: 'my-skill',
          description: 'Does a thing.',
          content: 'Do the thing, in steps, when asked to.',
        );
        expect(await skills.save(draft), isNull);
        expect((await skills.save(draft))!.kind, SaveProblem.exists);
        expect(await skills.save(draft, replace: true), isNull);
        expect((await skills.save(draft.copyWith(name: 'sql')))!.kind, SaveProblem.builtin);
        // Two saves at the same moment: one keeps it, the other finds it taken.
        const other = SkillDraft(
          name: 'other-skill',
          description: 'Does another thing.',
          content: 'Do the other thing, in steps, when asked to.',
        );
        final both = await Future.wait([skills.save(other), skills.save(other)]);
        expect(both.where((r) => r == null), hasLength(1));
        expect(both.singleWhere((r) => r != null)!.kind, SaveProblem.exists);
        await skills.remove('other-skill');
        final again = UserSkillsStore(s.skills, _builtin);
        await again.load();
        expect([for (final k in again.skills) k.name], ['my-skill']);
        await again.remove('my-skill');
        final third = UserSkillsStore(s.skills, _builtin);
        await third.load();
        expect(third.skills, isEmpty);
      });

      test('the last backup\'s time is kept beside the settings', () async {
        expect(await s.settings.get('lastBackup'), isNull);
        await s.settings.put('lastBackup', 1700000000000);
        expect(await s.settings.get('lastBackup'), 1700000000000);
      });

      test(
        'the search by meaning\'s vectors: the model\'s, never another\'s, and cleared',
        () async {
          final v = unitVector([1, 2, 3])!;
          expect(await s.vectors.model(), isNull);
          await s.vectors.put('a|m|3', {'h1': v});
          // Another model's write while one is kept: nothing.
          await s.vectors.put('b|m|3', {'h2': v});
          expect((await s.vectors.load('a|m|3')).keys, ['h1']);
          expect(await s.vectors.load('b|m|3'), isEmpty);
          expect((await s.vectors.load('a|m|3'))['h1']![2], closeTo(v[2], 1e-6));
          await s.vectors.put('a|m|3', {'h3': v});
          await s.vectors.retain('a|m|3', {'h3'});
          expect((await s.vectors.load('a|m|3')).keys, ['h3']);
          // Not the model kept: nothing is kept or dropped.
          await s.vectors.retain('b|m|3', <String>{});
          expect((await s.vectors.load('a|m|3')).keys, ['h3']);
          await s.vectors.clear();
          expect(await s.vectors.load('a|m|3'), isEmpty);
          // With none kept, another model may take its place.
          await s.vectors.put('b|m|3', {'h2': v});
          expect((await s.vectors.load('b|m|3')).keys, ['h2']);
          expect(await s.vectors.load('a|m|3'), isEmpty);
        },
      );

      test('the workspace\'s files and the agent\'s transcript and notebook are kept', () async {
        final files = VirtualFileSystem(store: s.files, namespace: 'demo');
        await files.write('/notes/a.md', '# a\nhello');
        expect((await files.read('/notes/a.md'))!.content, '# a\nhello');
        expect([for (final f in await files.list()) f.path], ['/notes/a.md']);
        final msg = StoredMessage(role: 'user', content: 'hi', ts: 1);
        await s.context.replace('session-1', [msg]);
        expect((await s.context.load('session-1')).single.content, 'hi');
        await s.context.clear('session-1');
        expect(await s.context.load('session-1'), isEmpty);
      });
    });
  }

  group('the vectors on the ports', () {
    late SqliteBackend backend;
    setUp(() => backend = SqliteBackend.open());
    tearDown(() => backend.dispose());

    test('as many as there are: written in batches, read page by page', () async {
      final store = PortVectorStore(backend);
      final v = unitVector([1, 2, 3])!;
      const count = 1100;
      await store.put('a|m|3', {for (var i = 0; i < count; i++) 'h$i': v});
      final puts = backend.calls.where((c) => c == 'vectors.put').length;
      expect(puts, greaterThanOrEqualTo(6), reason: 'no call holds more than a batch');
      final loaded = await store.load('a|m|3');
      expect(loaded, hasLength(count), reason: 'every page of the listing is read');
      await store.retain('a|m|3', {for (var i = 0; i < 10; i++) 'h$i'});
      expect(await store.load('a|m|3'), hasLength(10));
    });

    test(
      'a write that finds the model changed meanwhile is dropped, any other failure is not',
      () async {
        final v = unitVector([1, 2, 3])!;
        final late = PortVectorStore(
          RiggedBackend(
            backend,
            (op, _) => op == 'vectors.put'
                ? StorageError(StorageErrorCode.modelMismatch, 'another model is kept')
                : null,
          ),
        );
        await late.put('a|m|3', {'h1': v});
        expect(await late.load('a|m|3'), isEmpty, reason: 'nothing of it was written');
        final broken = PortVectorStore(
          RiggedBackend(
            backend,
            (op, _) =>
                op == 'vectors.put' ? StorageError(StorageErrorCode.crashed, 'disk gone') : null,
          ),
        );
        await expectLater(broken.put('a|m|3', {'h1': v}), throwsA(isA<StorageError>()));
      },
    );
  });

  group('chats on the ports', () {
    late SqliteBackend backend;
    late PortStorage s;
    setUp(() {
      backend = SqliteBackend.open();
      s = PortStorage(backend, erase: () async {});
    });
    tearDown(() => backend.dispose());

    ChatRecord chat(String id, {String title = 'A chat', int at = 5000, int n = 2}) => ChatRecord(
      id: id,
      title: title,
      createdAt: 1000,
      updatedAt: at,
      messages: [
        for (var i = 0; i < n; i++)
          {'id': 'msg-$i', 'role': i.isEven ? 'user' : 'assistant', 'content': 'text $i'},
      ],
    );

    test(
      'a chat as a backup holds it is written as it is: its title, its times, its messages',
      () async {
        await s.putChat(chat('c1', title: 'Kept title', at: 5000));
        final back = (await s.chats.get('c1'))!;
        expect(back.title, 'Kept title', reason: 'not derived again from the first message');
        expect(back.createdAt, 1000);
        expect(back.updatedAt, 5000, reason: 'not stamped now');
        expect([for (final m in back.messages) m['content']], ['text 0', 'text 1']);
        expect([for (final m in back.messages) m['id']], ['msg-0', 'msg-1']);
      },
    );

    test(
      'a chat put over a chat of its id replaces it: no message of the earlier one is left',
      () async {
        await s.putChat(chat('c1', n: 4));
        await s.putChat(chat('c1', title: 'Shorter', at: 6000, n: 2));
        final back = (await s.chats.get('c1'))!;
        expect(back.messages, hasLength(2));
        expect(back.title, 'Shorter');
        expect(await s.chats.list(), hasLength(1));
      },
    );

    test('messages with no id or the same id twice are all kept, in order', () async {
      await s.putChat(
        ChatRecord(
          id: 'c2',
          title: 'Odd ids',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'role': 'user', 'content': 'one'},
            {'id': 'same', 'role': 'assistant', 'content': 'two'},
            {'id': 'same', 'role': 'user', 'content': 'three'},
          ],
        ),
      );
      final back = (await s.chats.get('c2'))!;
      expect([for (final m in back.messages) m['content']], ['one', 'two', 'three']);
    });

    test('the messages keep the order they were given, whatever their ids sort like', () async {
      await s.putChat(
        const ChatRecord(
          id: 'c3',
          title: 'Order',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'zeta', 'role': 'user', 'content': 'first'},
            {'id': 'alpha', 'role': 'assistant', 'content': 'second'},
            {'id': 'mid', 'role': 'user', 'content': 'third'},
          ],
        ),
      );
      final back = (await s.chats.get('c3'))!;
      expect([for (final m in back.messages) m['content']], ['first', 'second', 'third']);
    });

    test('a chat of more messages than a page holds is replaced whole, none of it left', () async {
      await s.putChat(chat('c4', n: 620));
      expect((await s.chats.get('c4'))!.messages, hasLength(620));
      await s.putChat(chat('c4', title: 'Short now', at: 6000, n: 1));
      final back = (await s.chats.get('c4'))!;
      expect(back.messages, hasLength(1), reason: 'the 619 that were not in the record are gone');
      expect(back.title, 'Short now');
    });

    test('a restore over a chat the app has read leaves the app a clean base: its next save is '
        'not a merge', () async {
      await s.chats.save('c5', [
        {'id': 'old-0', 'role': 'user', 'content': 'before the restore'},
        {'id': 'old-1', 'role': 'assistant', 'content': 'an answer'},
      ], now: () => 1000);
      await s.putChat(
        const ChatRecord(
          id: 'c5',
          title: 'Restored',
          createdAt: 1,
          updatedAt: 2000,
          messages: [
            {'id': 'r-0', 'role': 'user', 'content': 'restored question'},
            {'id': 'r-1', 'role': 'assistant', 'content': 'restored answer'},
          ],
        ),
      );
      // The view shows the restored chat and goes on with it.
      final saved = await s.chats.save('c5', [
        {'id': 'r-0', 'role': 'user', 'content': 'restored question'},
        {'id': 'r-1', 'role': 'assistant', 'content': 'restored answer'},
        {'id': 'r-2', 'role': 'user', 'content': 'and one more'},
      ], now: () => 3000);
      expect(saved.merged, isFalse, reason: 'nothing another window saved is missing');
      expect(
        [for (final m in saved.messages) m['content']],
        ['restored question', 'restored answer', 'and one more'],
      );
    });

    test('a listing has no messages: allChats reads every chat with its messages', () async {
      await s.putChat(chat('c1', at: 5000));
      await s.putChat(chat('c2', at: 6000));
      final heads = await s.chats.list();
      expect(heads.every((c) => !c.loaded), isTrue, reason: 'a list never reads every chat');
      final all = await s.allChats();
      expect([for (final c in all) c.id]..sort(), ['c1', 'c2']);
      expect(all.every((c) => c.loaded && c.messages.length == 2), isTrue);
    });

    test('a chat deleted is gone', () async {
      await s.putChat(chat('c1'));
      await s.chats.delete('c1');
      expect(await s.chats.get('c1'), isNull);
      expect(await s.chats.list(), isEmpty);
    });
  });

  test('a chat id a name cannot carry round-trips through a restore', () async {
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final s = PortStorage(backend, erase: () async {});
    const id = 'chat/with space%1';
    await s.putChat(
      const ChatRecord(
        id: id,
        title: 'T',
        createdAt: 1,
        updatedAt: 2,
        messages: [
          {'id': 'm 1', 'role': 'user', 'content': 'x'},
        ],
      ),
    );
    expect((await s.chats.get(id))!.messages.single['id'], 'm 1');
    expect([for (final c in await s.chats.list()) c.id], [id]);
  });

  group('the search over the chats of the ports', () {
    late SqliteBackend backend;
    late PortStorage s;
    late SearchableChats source;
    setUp(() {
      backend = SqliteBackend.open();
      s = PortStorage(backend, erase: () async {});
      source = SearchableChats(s.chats);
    });
    tearDown(() => backend.dispose());

    Future<void> save(String id, List<String> texts, int at) => s.chats.save(id, [
      for (var i = 0; i < texts.length; i++)
        {'id': 'msg-$i', 'role': i.isEven ? 'user' : 'assistant', 'content': texts[i]},
    ], now: () => at);

    int reads() => backend.calls.where((c) => c == 'messages.list').length;

    test('a listing has no messages, so the search reads each chat: with its messages', () async {
      await save('c1', ['Where to eat pasteis de nata?', 'Try Belem.'], 1000);
      await save('c2', ['Something else', 'Yes.'], 2000);
      final listed = await source.list();
      expect({for (final c in listed) c.id: c.messages.length}, {'c1': 2, 'c2': 2});
      expect(listed.firstWhere((c) => c.id == 'c1').title, 'Where to eat pasteis de nata?');
    });

    test('a chat that did not change is not read again; one that changed is', () async {
      await save('c1', ['first', 'answer'], 1000);
      await save('c2', ['second', 'answer'], 2000);
      await source.list();
      final first = reads();
      expect(first, greaterThan(0));
      await source.list();
      expect(reads(), first, reason: 'nothing changed: nothing read');
      await save('c1', ['first', 'answer', 'and more'], 3000);
      final again = await source.list();
      expect(reads(), greaterThan(first), reason: 'the chat that changed is read again');
      expect(again.firstWhere((c) => c.id == 'c1').messages, hasLength(3));
      final second = reads();
      await source.list();
      expect(reads(), second);
    });

    test(
      'a chat deleted and made again of the same name and time is read again, not remembered',
      () async {
        await save('c1', ['same first words', 'the first answer'], 1000);
        expect((await source.list()).single.messages.last['content'], 'the first answer');
        await s.chats.delete('c1');
        expect(await source.list(), isEmpty);
        await save('c1', ['same first words', 'another answer'], 1000);
        expect((await source.list()).single.messages.last['content'], 'another answer');
      },
    );

    test('one chat is read with its messages, a chat that is not there is null', () async {
      await save('c1', ['Where is Belem?', 'In Lisbon.'], 1000);
      final one = (await source.one('c1'))!;
      expect(one.messages, hasLength(2));
      expect(one.title, 'Where is Belem?');
      expect(await source.one('nothing'), isNull);
    });

    test('a renamed chat is read again (its title is searched), a deleted one is gone', () async {
      await save('c1', ['first', 'answer'], 1000);
      await source.list();
      await s.chats.rename('c1', 'A new name');
      expect((await source.list()).single.title, 'A new name');
      await s.chats.delete('c1');
      expect(await source.list(), isEmpty);
    });

    test('the index finds what a chat says, and what it says after it changed', () async {
      await save('c-lisbon', ['Where to eat pasteis de nata in Lisbon?', 'Try Belem.'], 1000);
      final index = LocalSearchIndex(
        SearchSources(
          listFiles: () async => [],
          readFile: (_) async => null,
          listChats: source.list,
          chat: source.one,
        ),
      );
      // A chat's title and its message are both hits: the chats found.
      Future<List<String>> found(String q) async =>
          {for (final h in await index.searchChats(q)) h.chatId}.toList();
      expect(await found('nata'), ['c-lisbon']);
      expect(await found('zebra'), isEmpty);
      await save('c-lisbon', [
        'Where to eat pasteis de nata in Lisbon?',
        'Try Belem.',
        'A zebra?',
      ], 5000);
      expect(await found('zebra'), ['c-lisbon']);
      await s.chats.delete('c-lisbon');
      expect(await found('nata'), isEmpty);
    });
  });
}
