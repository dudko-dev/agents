// The old database is written through the deprecated sembast stores, as the releases before the
// storage ports did.
// ignore_for_file: deprecated_member_use

// The start of the storage on a device (`lib/storage/start_io.dart`), over real files: an old
// sembast database moved once to the SQLite store, a fresh install, a move that fails (the launch
// stays on the old database, nothing is written to the new store, the next launch tries again), a
// second launch that moves nothing, and "Delete everything" on both.

import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_app/memory/store.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start_io.dart' as io;
import 'package:dudko_agent_app/storage/start_types.dart';
import 'package:dudko_agent_app/storage/swappable_backend.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/migration.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/old_database.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/start_files.dart';
import 'helpers/vectors.dart';

void main() {
  useLaunchDir();

  group('an old database', () {
    test('is moved once: its chats, settings and consent are in the new store, the old file is '
        'as it was', () async {
      await writeOldDatabase(oldPath);
      final before = File(oldPath).readAsBytesSync();
      final modified = File(oldPath).lastModifiedSync();

      final run = await launch();
      final s = run.storage;

      expect(run.start.failed, isFalse);
      expect(s.onPorts, isTrue);
      expect(run.updating, 1, reason: 'the "updating" screen is shown once, before the move');
      expect(run.fractions, isNotEmpty);
      expect(run.fractions.first, 0);
      expect(run.fractions.last, 1);
      expect(
        run.fractions.every((f) => f >= 0 && f <= 1),
        isTrue,
        reason: 'a fraction of the move',
      );
      for (var i = 1; i < run.fractions.length; i++) {
        expect(
          run.fractions[i],
          greaterThanOrEqualTo(run.fractions[i - 1]),
          reason: 'it only goes on',
        );
      }
      expect(run.log.join('\n'), contains('The old database was moved'));

      // The chat: its title from the first message, its messages as they were.
      final chats = await s.chats.list();
      expect([for (final c in chats) c.id], ['chat-1']);
      expect(chats.single.title, 'a question to keep');
      final chat = (await s.chats.get('chat-1'))!;
      expect(
        [for (final m in chat.messages) m['content']],
        ['a question to keep', 'and its answer'],
      );
      // The settings, the model, the consent, the note, the transcript, the lesson.
      expect((await SettingsStore(s.settings).load()).maxIterations, 9);
      expect((await SettingsStore(s.settings).loadModel()).id, 'own-server');
      final consent = ConsentStore(s.settings);
      await consent.load();
      expect(consent.has(Recipient.provider('google', 'Google AI')), isTrue);
      final facts = FactsStore(s.facts);
      await facts.load();
      expect([for (final f in facts.list()) f.text], ['I live in Lisbon']);
      expect((await s.context.load('chat-1')).single.content, 'hi');
      expect([for (final k in await s.notebook.list()) k.name], ['a-lesson']);

      // The old file: not a byte changed, not touched.
      expect(File(oldPath).readAsBytesSync(), before);
      expect(File(oldPath).lastModifiedSync(), modified);
      expect(File(newPath).existsSync(), isTrue);
    });

    test('is not moved again by the next launch: it is not read, nothing runs, the new store '
        'is the truth', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      var moves = 0;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
        moves++;
        return migrateFromSembast(legacy: legacy, backend: backend, options: options);
      };

      final run = await launch();
      expect(run.updating, 0, reason: 'no "updating" screen');
      expect(moves, 0);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      // What the app wrote since stays: the old database is not looked at for it.
      await run.storage.putChat(
        const ChatRecord(
          id: 'chat-2',
          title: 'Newer',
          createdAt: 1,
          updatedAt: 9000,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'x'},
          ],
        ),
      );
      await stop();
      final third = await launch();
      expect([for (final c in await third.storage.chats.list()) c.id]..sort(), [
        'chat-1',
        'chat-2',
      ]);
      expect(moves, 0);
    });

    test(
      'that changed after it was moved is told in the log, once, never moved over the new store',
      () async {
        await writeOldDatabase(oldPath);
        final first = await launch();
        expect(first.start.afterFirstFrame, isNotNull);
        // Nothing of the look is on the way to the first frame: it is what comes after it.
        expect(
          await (first.storage as PortStorage).backend.call('kv.get', {
            'ns': 'app',
            'key': 'legacy-check',
          }),
          isNull,
        );
        await stop();
        await addChatToOldDatabase(oldPath, 'chat-late');

        final run = await launch();
        expect(run.updating, 0);
        expect(run.log.any((l) => l.contains('changed after')), isFalse, reason: 'not before');
        await run.start.afterFirstFrame!();
        expect(run.log.any((l) => l.contains('changed after it was moved')), isTrue);
        expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
        await stop();

        // Looked at once: the next launches read the note and not the old database.
        await addChatToOldDatabase(oldPath, 'chat-later');
        final next = await launch();
        await next.start.afterFirstFrame!();
        expect(next.log.any((l) => l.contains('changed after')), isFalse);
        final note = await (next.storage as PortStorage).backend.call('kv.get', {
          'ns': 'app',
          'key': 'legacy-check',
        });
        expect((note as Map)['json'], containsPair('changed', true));
      },
    );

    test('that did not change is looked at once too, and said nothing of', () async {
      await writeOldDatabase(oldPath);
      final first = await launch();
      await first.start.afterFirstFrame!();
      expect(first.log.any((l) => l.contains('changed after')), isFalse);
      await stop();
      await addChatToOldDatabase(oldPath, 'chat-late');
      final next = await launch();
      await next.start.afterFirstFrame!();
      expect(
        next.log.any((l) => l.contains('changed after')),
        isFalse,
        reason: 'the look was made, once, before it changed',
      );
    });
  });

  test('the new store is never the old database: a name that already ends in .sqlite gets '
      'another', () {
    final a = io.StorageFiles('/data', 'dudko-agent-demo.db');
    expect(a.sqlite, '/data/dudko-agent-demo.sqlite');
    expect(a.blobs, '/data/dudko-agent-demo.sqlite-blobs');
    final b = io.StorageFiles('/data', 'agent.sqlite');
    expect(b.old, '/data/agent.sqlite');
    expect(b.sqlite, isNot(b.old));
    expect(b.sqlite, '/data/agent-store.sqlite');
  });

  test('the bar reaches the end when the move is done, whatever its last report said', () async {
    await writeOldDatabase(oldPath);
    // A move that reports nothing of its progress and completes.
    io.migrateOld =
        ({required legacy, required backend, options = const MigrationOptions()}) async {
          await markMigrationComplete(backend);
          return const MigrationReport([]);
        };
    final run = await launch();
    expect(run.start.failed, isFalse);
    expect(run.fractions, [0, 1]);
  });

  test('a fresh install has nothing to move: no "updating" screen, no old file made, the new '
      'store works', () async {
    final run = await launch();
    expect(run.start.failed, isFalse);
    expect(run.storage.onPorts, isTrue);
    expect(run.updating, 0);
    expect(File(oldPath).existsSync(), isFalse, reason: 'sembast is never opened');
    expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
    await run.storage.putChat(
      const ChatRecord(
        id: 'c',
        title: 'T',
        createdAt: 1,
        updatedAt: 2,
        messages: [
          {'id': 'm', 'role': 'user', 'content': 'x'},
        ],
      ),
    );
    await stop();
    final again = await launch();
    expect([for (final c in await again.storage.chats.list()) c.id], ['c']);
    expect(File(oldPath).existsSync(), isFalse);
  });

  group('a move that fails', () {
    test('leaves the launch on the old database, writes nothing to the new store, and the next '
        'launch moves it', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw MigrationMismatch(const MigrationReport([]));

      final run = await launch();
      final s = run.storage;
      expect(run.start.failed, isTrue, reason: 'the person is told');
      expect(
        run.start.stopped,
        MoveStopped.failed,
        reason: 'a move that failed, not a want of room',
      );
      expect(s.onPorts, isFalse);
      expect(run.log.join('\n'), contains('staying on the old one'));
      // The old data is there, and the app writes where it always did.
      expect([for (final c in await s.chats.list()) c.id], ['chat-1']);
      expect((await SettingsStore(s.settings).load()).maxIterations, 9);
      await (s.chats as ChatStore).save('chat-2', [
        {'id': 'msg-0', 'role': 'user', 'content': 'written while the move failed'},
      ]);
      await SettingsStore(s.settings).save(DemoSettings({'maxIterations': 4}));
      await stop();
      // The new store: nothing of the app's writes (the move that failed wrote nothing either).
      final inNew = newStore();
      expect(inNew.chats, isEmpty);
      expect(inNew.settings, isFalse);

      // The next launch: the move runs again, and takes what was written meanwhile.
      io.migrateOld = migrateFromSembast;
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(next.updating, 1);
      expect(next.storage.onPorts, isTrue);
      expect([for (final c in await next.storage.chats.list()) c.id]..sort(), ['chat-1', 'chat-2']);
      expect((await SettingsStore(next.storage.settings).load()).maxIterations, 4);
    });

    test('that ends without being complete is a failure too', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async =>
              const MigrationReport([]);
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect(run.log.join('\n'), contains('without completing'));
    });
  });

  group('"delete everything" on the ports', () {
    Future<Run> filled() async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      final s = run.storage;
      final files = VirtualFileSystem(store: s.files, namespace: 'demo');
      await files.write('/notes/a.md', '# a');
      // A file too big to sit in the database: its bytes are a file beside it.
      await files.write('/notes/big.txt', 'big text, ' * 30000);
      await s.vectors.put('a|m|2', {
        'h': Float32List.fromList([0.6, 0.8]),
      });
      return run;
    }

    test('everything is gone: the chats, the transcript of a chat that is gone, the records, the '
        'old database', () async {
      final run = await filled();
      final s = run.storage;
      expect(await s.chats.list(), isNotEmpty);
      expect(blobFiles(), greaterThan(0), reason: 'the test holds bytes beside the database');
      // What a move leaves beside the old database: its lock and owner (never removed: whoever
      // holds them is held up by them) and sembast's compacting file.
      final coordination = ['$oldPath.migrate.lock', '$oldPath.migrate.owner'];
      for (final f in [...coordination, oldTempPath]) {
        File(f).writeAsStringSync('left by a move');
      }
      await s.deleteEverything();
      expect(blobFiles(), 0, reason: 'no byte of what was deleted is left');
      expect(File(oldTempPath).existsSync(), isFalse);
      for (final f in coordination) {
        expect(File(f).existsSync(), isTrue, reason: '$f is not for an erase to remove');
      }

      expect(await s.chats.list(), isEmpty);
      expect(await s.chats.get('chat-1'), isNull);
      expect(await s.context.load('chat-1'), isEmpty, reason: 'a session no listing names');
      expect(await s.notebook.list(), isEmpty);
      expect(await s.settings.all(), isEmpty);
      expect(await s.listings.all(), isEmpty);
      expect(await s.facts.all(), isEmpty);
      expect(await s.skills.all(), isEmpty);
      expect(await VirtualFileSystem(store: s.files, namespace: 'demo').list(), isEmpty);
      expect(await readVectors(s.vectors, 'a|m|2'), isEmpty);
      expect(File(oldPath).existsSync(), isFalse, reason: 'the old data is deleted too');
    });

    test('the app goes on: the stores it holds write the new database, and a restart does not '
        'bring the old data back', () async {
      final run = await filled();
      final s = run.storage;
      final chats = s.chats;
      await s.deleteEverything();
      // The same store objects, now over the new, empty database: a chat of an id the old one had
      // is a new chat, with nothing of the old one's messages.
      await s.chats.save('chat-1', [
        {'id': 'msg-0', 'role': 'user', 'content': 'a new chat of an old id'},
      ], now: () => 9000);
      final reused = (await s.chats.get('chat-1'))!;
      expect([for (final m in reused.messages) m['content']], ['a new chat of an old id']);
      expect(reused.createdAt, 9000);
      await s.putChat(
        const ChatRecord(
          id: 'after',
          title: 'After',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'x'},
          ],
        ),
      );
      expect([for (final c in await chats.list()) c.id]..sort(), ['after', 'chat-1']);
      await SettingsStore(s.settings).save(DemoSettings({'maxIterations': 3}));
      await stop();

      final again = await launch();
      expect(again.updating, 0, reason: 'nothing to move: the old database is gone');
      expect([for (final c in await again.storage.chats.list()) c.id]..sort(), ['after', 'chat-1']);
      expect((await SettingsStore(again.storage.settings).load()).maxIterations, 3);
      expect(File(oldPath).existsSync(), isFalse);
    });

    test('a database that turns up again is not moved over the empty one', () async {
      final run = await filled();
      await run.storage.deleteEverything();
      await stop();
      await writeOldDatabase(oldPath);
      var moves = 0;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
        moves++;
        return migrateFromSembast(legacy: legacy, backend: backend, options: options);
      };
      final again = await launch();
      expect(moves, 0);
      expect(await again.storage.chats.list(), isEmpty);
    });
  });

  group('the backend the stores hold', () {
    test('forwards what it is asked and what it hears, and a swap changes what is under it '
        'while the stores keep holding it', () async {
      final a = SqliteBackend.open();
      final b = SqliteBackend.open();
      addTearDown(a.dispose);
      addTearDown(b.dispose);
      final swappable = SwappableBackend(a);
      final heard = <String>[];
      final sub = swappable.notices.listen((n) => heard.add('${n.kind}.${n.op}'));
      addTearDown(sub.cancel);
      await swappable.call('kv.put', {'ns': 'main', 'key': 'k', 'json': 'in a'});
      expect(heard, isNotEmpty);

      final during = <Future<Object?>>[];
      await swappable.swap((old) async {
        expect(old, same(a));
        // A call made while the backend is being replaced waits for the new one.
        during.add(swappable.call('kv.get', {'ns': 'main', 'key': 'k'}));
        await Future<void>.delayed(const Duration(milliseconds: 10));
        return b;
      });
      expect(await during.single, isNull, reason: 'it was answered by the new backend');
      await swappable.call('kv.put', {'ns': 'main', 'key': 'k', 'json': 'in b'});
      expect((await b.call('kv.get', {'ns': 'main', 'key': 'k'}) as Map)['json'], 'in b');
      expect((await a.call('kv.get', {'ns': 'main', 'key': 'k'}) as Map)['json'], 'in a');
      final before = heard.length;
      await swappable.call('kv.put', {'ns': 'main', 'key': 'k2', 'json': 1});
      expect(heard.length, greaterThan(before), reason: 'the notices of the new backend too');
    });

    test('a closed backend answers no call and takes no replacement', () async {
      final a = SqliteBackend.open();
      addTearDown(a.dispose);
      final swappable = SwappableBackend(a);
      await swappable.close();
      await swappable.close();
      await expectLater(
        swappable.call('kv.get', {'ns': 'main', 'key': 'k'}),
        throwsA(isA<StateError>()),
      );
      await expectLater(swappable.swap((old) async => old), throwsA(isA<StateError>()));
    });

    test('a replacement that fails changes nothing', () async {
      final a = SqliteBackend.open();
      addTearDown(a.dispose);
      final swappable = SwappableBackend(a);
      await expectLater(
        swappable.swap((old) async => throw StateError('no new store')),
        throwsA(isA<StateError>()),
      );
      expect(swappable.current, same(a));
      await swappable.call('kv.put', {'ns': 'main', 'key': 'k', 'json': 1});
    });
  });

  test('each platform start reaches only its own backend', () {
    // The web build follows `start_web.dart` only, a device build `start_io.dart` only
    // (`start.dart`'s conditional export): the web start must not import the SQLite backend (FFI),
    // `dart:io` or `path_provider`; the device start must not import the IndexedDB backend
    // (`dart:js_interop`). Both move the old database, so both reach the migration.
    bool imports(String path, String what) => File(path).readAsStringSync().contains(what);
    expect(
      File('lib/storage/start.dart').readAsStringSync(),
      contains("export 'start_web.dart' if (dart.library.io) 'start_io.dart';"),
    );
    for (final what in ['dudko_agent_store_sqlite', 'dart:io', 'path_provider']) {
      expect(imports('lib/storage/start_web.dart', what), isFalse, reason: what);
    }
    expect(imports('lib/storage/start_io.dart', 'dudko_agent_store_indexeddb'), isFalse);
    List<String> reachers(String import) => [
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>())
        if (f.path.endsWith('.dart') && imports(f.path, "import '$import"))
          f.path.replaceAll(r'\', '/'),
    ]..sort();
    expect(reachers('package:dudko_agent_store_sqlite'), ['lib/storage/start_io.dart']);
    expect(reachers('package:dudko_agent_store_indexeddb'), ['lib/storage/start_web.dart']);
    expect(reachers('package:dudko_agent_flutter/migration.dart'), [
      'lib/storage/start_io.dart',
      'lib/storage/start_web.dart',
    ]);
  });

  test('the web start touches the old database only through startMove', () {
    // The lock, then the look, then the open, in that order, is `startMove`'s: a start that looks
    // or opens on its own is a window that bumps the version under the one that moves.
    final code = [
      for (final line in File('lib/storage/start_web.dart').readAsLinesSync())
        if (!line.trimLeft().startsWith('//')) line,
    ].join('\n');
    for (final what in [
      'legacyExists(',
      'openLegacyDatabase(',
      'openLegacyDatabaseForWriting(',
      'sembastDatabaseExists(',
      'openFenced(',
    ]) {
      expect(code, isNot(contains(what)), reason: what);
    }
    expect(code, contains('= startMove;'));
    expect(code, contains('start.openForWriting('));
    expect(code, contains('deleteLegacyDatabase'));
    expect(code, contains('migrationStatus('));
  });
}
