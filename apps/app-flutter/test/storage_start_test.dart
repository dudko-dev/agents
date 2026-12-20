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
import 'package:dudko_agent_app/storage/start.dart';
import 'package:dudko_agent_app/storage/start_io.dart' as io;
import 'package:dudko_agent_app/storage/swappable_backend.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart' show SqliteStore;
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'helpers/old_database.dart';
import 'helpers/sqlite_backend.dart';

const name = 'dudko-agent-demo.db';

late Directory dir;
final started = <AppStorage>[];

String get oldPath => p.join(dir.path, name);
String get newPath => p.join(dir.path, 'dudko-agent-demo.sqlite');

class Run {
  Run(this.start, this.updating, this.fractions, this.log);
  final StorageStart start;
  final int updating;
  final List<double> fractions;
  final List<String> log;
  AppStorage get storage => start.storage;
}

Future<Run> launch() async {
  var updating = 0;
  final fractions = <double>[];
  final log = <String>[];
  final start = await startStorage(
    databaseName: name,
    options: StorageStartOptions(
      supportPath: dir.path,
      onUpdating: () => updating++,
      onProgress: fractions.add,
      log: log.add,
    ),
  );
  started.add(start.storage);
  return Run(start, updating, fractions, log);
}

Future<void> stop() async {
  for (final s in started) {
    await s.close();
  }
  started.clear();
}

/// What the new store file holds, read on its own (no app on it): its chats, and whether it holds
/// a settings record.
({List<String> chats, bool settings}) newStore() {
  final store = SqliteStore.open(newPath);
  try {
    final page = store.call('chats.list', {'limit': 500}) as Map;
    return (
      chats: [for (final c in page['items'] as List) (c as Map)['id'] as String],
      settings: store.call('kv.get', {'ns': 'main', 'key': 'settings'}) != null,
    );
  } finally {
    store.close();
  }
}

/// The files the new store keeps beside its database (the bytes of blobs).
int blobFiles() {
  final d = Directory('$newPath-blobs');
  return d.existsSync() ? d.listSync(recursive: true).whereType<File>().length : 0;
}

void main() {
  setUp(() {
    dir = Directory.systemTemp.createTempSync('agent-app-start-');
    io.migrateOld = migrateFromSembast;
  });
  tearDown(() async {
    io.migrateOld = migrateFromSembast;
    await stop();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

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
      'that changed after it was moved is told in the log, never moved over the new store',
      () async {
        await writeOldDatabase(oldPath);
        await launch();
        await stop();
        await addChatToOldDatabase(oldPath, 'chat-late');

        final run = await launch();
        expect(run.updating, 0);
        for (var i = 0; i < 100 && !run.log.any((l) => l.contains('changed after')); i++) {
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
        expect(run.log.any((l) => l.contains('changed after it was moved')), isTrue);
        expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      },
    );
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

    test('a new store that will not open leaves the launch on the old database', () async {
      await writeOldDatabase(oldPath);
      Directory(newPath).createSync();
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test('"delete everything" on such a launch empties the old database and removes the new '
        'store', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final run = await launch();
      expect(File(newPath).existsSync(), isTrue, reason: 'what the move began is there');
      // The bytes of a blob the move had written before it was cut short.
      Directory('$newPath-blobs/ab').createSync(recursive: true);
      File('$newPath-blobs/ab/blob').writeAsStringSync('half a move');
      await run.storage.deleteEverything();
      expect(await run.storage.chats.list(), isEmpty);
      expect(await run.storage.settings.get('settings'), isNull);
      expect(await run.storage.settings.get('consent'), isNull);
      expect(File(newPath).existsSync(), isFalse);
      expect(Directory('$newPath-blobs').existsSync(), isFalse);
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
      // What a move leaves beside the old database: its lock, its owner, sembast's compacting file.
      final sidecars = [
        '$oldPath.migrate.lock',
        '$oldPath.migrate.owner',
        p.join(dir.path, '~$name'),
      ];
      for (final f in sidecars) {
        File(f).writeAsStringSync('left by a move');
      }
      await s.deleteEverything();
      expect(blobFiles(), 0, reason: 'no byte of what was deleted is left');
      for (final f in sidecars) {
        expect(File(f).existsSync(), isFalse, reason: f);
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
      expect(await s.vectors.load('a|m|2'), isEmpty);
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

  test('the web start has no road to SQLite or to the move', () {
    // The web build follows `start_web.dart` only (`start.dart`'s conditional export): nothing it
    // reaches may import the SQLite backend or the migration.
    bool imports(String path, String what) => File(path).readAsStringSync().contains(what);
    expect(
      File('lib/storage/start.dart').readAsStringSync(),
      contains("export 'start_web.dart' if (dart.library.io) 'start_io.dart';"),
    );
    for (final what in ['dudko_agent_store_sqlite', 'migration.dart', 'dart:io', 'path_provider']) {
      expect(imports('lib/storage/start_web.dart', what), isFalse, reason: what);
    }
    final reachers = [
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>())
        if (f.path.endsWith('.dart') &&
            (imports(f.path, "import 'package:dudko_agent_store_sqlite") ||
                imports(f.path, "import 'package:dudko_agent_flutter/migration.dart")))
          f.path.replaceAll(r'\', '/'),
    ];
    expect(reachers, ['lib/storage/start_io.dart']);
  });
}
