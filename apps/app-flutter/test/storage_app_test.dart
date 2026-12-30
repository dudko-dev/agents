// The app over the storage ports: the whole page (`DemoApp`) on a device's store, a launch on an old
// database over real files (the data is where the page reads it, the old file untouched), the
// notice of a launch that stayed on the old database, "Delete everything", the search over the
// chats of a store whose listing holds no message, and the screen shown while the old database is
// moved.

import 'dart:io';

import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/app/i18n/all.g.dart' show appWordsAsset;
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start.dart';
import 'package:dudko_agent_app/storage/start_io.dart' as io;
import 'package:dudko_agent_app/storage/error_screen.dart';
import 'package:dudko_agent_app/storage/update_screen.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AgentChat, ChatRecord;
import 'package:dudko_agent_flutter/migration.dart' show MigrationOptions;
import 'package:sembast/sembast_memory.dart' show databaseFactoryMemory;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;

import 'demo_app_test.dart' hide main;
import 'helpers/old_database.dart';
import 'helpers/sqlite_backend.dart';

Future<PortStorage> portStorage(WidgetTester tester, {void Function()? onErase}) async {
  final backend = SqliteBackend.open();
  addTearDown(backend.dispose);
  return PortStorage(backend, erase: () async => onErase?.call());
}

/// Settles until [done], for up to 20 s: a store in a file answers from its own isolate, in its own
/// time. What the page never comes to is said by the expectation after it.
Future<void> settleUntil(WidgetTester tester, bool Function() done) async {
  final waited = Stopwatch()..start();
  do {
    await settle(tester);
  } while (!done() && waited.elapsed < const Duration(seconds: 20));
}

void main() {
  testWidgets('the page on the ports: the latest chat opens, a row opens an older one', (
    tester,
  ) async {
    final s = await portStorage(tester);
    final h = await harness(tester, storage: s);
    await s.chats.save('default', [
      {'id': 'msg-0', 'role': 'user', 'content': 'an older chat'},
      {'id': 'msg-1', 'role': 'assistant', 'content': 'Older answer.'},
    ], now: () => 1000);
    await s.chats.save('0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f', [
      {'id': 'msg-0', 'role': 'user', 'content': 'the latest chat'},
      {'id': 'msg-1', 'role': 'assistant', 'content': 'Latest answer.'},
    ], now: () => 2000);
    await pumpApp(tester, h);
    final c = chatOf(tester).controller;
    expect(c.value.sessionId, '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f');
    expect(find.text('Latest answer.'), findsOneWidget);
    // The page holds the one store for its life: a rebuild hands the chat the same history.
    final history = chatOf(tester).history;
    for (var i = 0; i < 3; i++) {
      tester.element(find.byType(DemoApp)).markNeedsBuild();
      await settle(tester);
    }
    expect(identical(chatOf(tester).history, history), isTrue);
    expect(identical(history, s.chats), isTrue);
    await tap(tester, find.byKey(const ValueKey('history-toggle')));
    await tap(tester, find.text('an older chat'));
    expect(c.value.sessionId, 'default');
    expect(find.text('Older answer.'), findsOneWidget, reason: 'read when the row is opened');
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });

  test('delete everything after a storage that was lost goes back to the chats first', () async {
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final seen = <int>[];
    late final PortStorage s;
    s = PortStorage(
      backend,
      erase: () async {
        seen.add((await s.chats.list()).length);
        if (seen.length == 1) throw StorageLost(StateError('no room'));
      },
    );
    Future<void> save(String id) => s.chats.save(id, [
      {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
    ], now: () => 1000);
    await save('c1');

    await expectLater(s.deleteEverything(), throwsA(isA<StorageLost>()));
    await s.deleteEverything();
    await save('c2');
    await s.deleteEverything();

    expect(seen, [0, 0, 0], reason: 'a store that was lost once is a store like the others');
  });

  testWidgets('delete everything empties the store the page holds, once', (tester) async {
    var erased = 0;
    final s = await portStorage(tester, onErase: () => erased++);
    final h = await harness(tester, storage: s);
    await s.chats.save('c1', [
      {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
    ], now: () => 1000);
    await s.settings.put('lastBackup', 1700000000000);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    expect(erased, 1, reason: 'the store is asked to erase itself once');
    expect(await tester.runAsync(() => s.chats.list()), isEmpty);
    expect(h.vault.raw, isEmpty);
    expect(app.settings.overrides, isEmpty);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
  });

  group('a launch over real files', () {
    late Directory dir;
    setUp(() => dir = Directory.systemTemp.createTempSync('agent-app-launch-'));
    tearDown(() {
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });

    String oldFile() => p.join(dir.path, 'dudko-agent-demo.db');

    testWidgets('the app starts on an old database: its chat, settings and consent are read from '
        'the new store, and the old file is as it was', (tester) async {
      await tester.runAsync(() => writeOldDatabase(oldFile()));
      final before = File(oldFile()).readAsBytesSync();
      var updating = 0;
      final start = (await tester.runAsync(
        () => startStorage(
          databaseName: 'dudko-agent-demo.db',
          options: StorageStartOptions(
            supportPath: dir.path,
            onUpdating: () => updating++,
            log: (_) {},
          ),
        ),
      ))!;
      final s = start.storage;
      expect(updating, 1);
      expect(start.failed, isFalse);
      expect(s.onPorts, isTrue);
      final h = await harness(tester, storage: s);
      final app = await pumpApp(tester, h, storageFailed: start.failed);
      await settleUntil(tester, () => find.text('and its answer').evaluate().isNotEmpty);

      // The page shows what the old database held, read from the new store.
      expect(chatOf(tester).controller.value.sessionId, 'chat-1');
      expect(find.text('and its answer'), findsOneWidget);
      expect(app.settings.maxIterations, 9);
      expect(find.byType(SnackBar), findsNothing, reason: 'nothing went wrong, nothing is said');
      final consent = ConsentStore(s.settings);
      await tester.runAsync(consent.load);
      expect(consent.has(Recipient.provider('google', 'Google AI')), isTrue);
      expect(File(oldFile()).readAsBytesSync(), before, reason: 'the old file is not touched');

      await tester.pumpWidget(const SizedBox());
      await tester.runAsync(s.close);
    });

    testWidgets('a launch that stayed on the old database says so once, and the page works on it', (
      tester,
    ) async {
      await tester.runAsync(() => writeOldDatabase(oldFile()));
      // The move is cut short: the new store is there, not complete; the old database is the data.
      final real = io.migrateOld;
      addTearDown(() => io.migrateOld = real);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final start = (await tester.runAsync(
        () => startStorage(
          databaseName: 'dudko-agent-demo.db',
          options: StorageStartOptions(supportPath: dir.path, log: (_) {}),
        ),
      ))!;
      expect(start.failed, isTrue);
      final h = await harness(tester, storage: start.storage);
      final app = await pumpApp(tester, h, storageFailed: start.failed);
      await settle(tester);
      expect(find.text(tr('fl.storage.failed')), findsOneWidget);
      expect(find.text('and its answer'), findsOneWidget, reason: 'the old data is there');
      expect(app.settings.maxIterations, 9);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 15));
      await tester.runAsync(start.storage.close);
    });
  });

  group('"Delete everything" that does not finish', () {
    // A store whose erasing fails the first [fails] times.
    Future<({PortStorage storage, List<int> erased})> failing(
      WidgetTester tester, {
      int fails = 1,
    }) async {
      final backend = SqliteBackend.open();
      addTearDown(backend.dispose);
      final erased = <int>[];
      final storage = PortStorage(
        backend,
        erase: () async {
          erased.add(erased.length);
          if (erased.length <= fails) throw FileSystemException('permission denied', '/data/x.db');
        },
      );
      return (storage: storage, erased: erased);
    }

    Future<void> deleteAll(WidgetTester tester) async {
      await openSettings(tester, 'tools');
      await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
      await openSettings(tester, 'app');
      await tap(tester, find.byKey(const ValueKey('delete-all')));
      await tap(tester, find.byKey(const ValueKey('confirm-yes')));
      await settle(tester);
    }

    testWidgets('says what failed and keeps the keys; Try again finishes it', (tester) async {
      final f = await failing(tester);
      final h = await harness(tester, storage: f.storage);
      await f.storage.chats.save('c1', [
        {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
      ], now: () => 1000);
      final app = await pumpApp(tester, h, root: true);
      expect(h.vault.raw, isNotEmpty);

      await deleteAll(tester);

      expect(f.erased, [0]);
      expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);
      expect(find.textContaining('permission denied'), findsOneWidget);
      expect(h.vault.raw, isNotEmpty, reason: 'the keys stay while the data is not gone');

      await tap(tester, find.byKey(const ValueKey('confirm-yes')));
      await settle(tester);

      expect(f.erased, [0, 1], reason: 'asked again');
      expect(find.text(tr('fl.storage.deleteFailedTitle')), findsNothing);
      expect(h.vault.raw, isEmpty);
      expect(app.settings.overrides, isEmpty);
      expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('the person may leave it: the page goes on, nothing is half done', (tester) async {
      final f = await failing(tester);
      final h = await harness(tester, storage: f.storage);
      await f.storage.chats.save('c1', [
        {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
      ], now: () => 1000);
      await pumpApp(tester, h, root: true);
      await deleteAll(tester);
      expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);

      await tap(tester, find.text(tr('common.cancel')));
      await settle(tester);

      expect(f.erased, [0], reason: 'not tried again');
      expect(find.text(tr('fl.storage.deleteFailedTitle')), findsNothing);
      expect(h.vault.raw, isNotEmpty, reason: 'the keys are where they were');
      expect(find.byType(AgentChat, skipOffstage: false), findsOneWidget, reason: 'the page works');
      expect(tester.takeException(), isNull);
    });

    testWidgets('the chat is let go before anything is erased: a run cannot save into it', (
      tester,
    ) async {
      var chatAtErase = true;
      var keysAtErase = false;
      late final Harness h;
      final backend = SqliteBackend.open();
      addTearDown(backend.dispose);
      final s = PortStorage(
        backend,
        erase: () async {
          chatAtErase = find.byType(AgentChat, skipOffstage: false).evaluate().isNotEmpty;
          keysAtErase = h.vault.raw.isNotEmpty;
        },
      );
      h = await harness(tester, storage: s);
      await pumpApp(tester, h, root: true);
      expect(find.byType(AgentChat, skipOffstage: false), findsOneWidget);

      await deleteAll(tester);

      expect(chatAtErase, isFalse, reason: 'no chat, so no run that saves its chat again');
      expect(keysAtErase, isTrue, reason: 'the keys go after the data');
      expect(h.vault.raw, isEmpty);
    });

    group('when the new store cannot be made again', () {
      // A store whose erase says the files are gone and no new store opened, [lost] times.
      Future<({PortStorage storage, List<int> erased})> losing(
        WidgetTester tester, {
        int lost = 1,
      }) async {
        final backend = SqliteBackend.open();
        addTearDown(backend.dispose);
        final erased = <int>[];
        final storage = PortStorage(
          backend,
          erase: () async {
            erased.add(erased.length);
            if (erased.length <= lost) throw StorageLost(StateError('no room'));
          },
        );
        return (storage: storage, erased: erased);
      }

      testWidgets('says what failed; Try again finishes it, and the page is on the store', (
        tester,
      ) async {
        final f = await losing(tester);
        final h = await harness(tester, storage: f.storage);
        var restarted = 0;
        await pumpApp(tester, h, root: true, restartStorage: () async => restarted++);

        await deleteAll(tester);

        expect(f.erased, [0]);
        expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);
        expect(
          find.text(tr('fl.storage.deleteFailed', {'error': 'Bad state: no room'})),
          findsOneWidget,
          reason: 'the cause, not the wrapper',
        );
        expect(h.vault.raw, isNotEmpty, reason: 'the keys stay while the data is not made again');

        await tap(tester, find.byKey(const ValueKey('confirm-yes')));
        await settle(tester);

        expect(f.erased, [0, 1]);
        expect(restarted, 0, reason: 'the second go worked: the storage is not started again');
        expect(h.vault.raw, isEmpty);
        expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
        expect(tester.takeException(), isNull);
      });

      testWidgets('the person leaves it: the storage is started again, not left closed', (
        tester,
      ) async {
        final f = await losing(tester);
        final h = await harness(tester, storage: f.storage);
        var restarted = 0;
        await pumpApp(tester, h, root: true, restartStorage: () async => restarted++);
        await deleteAll(tester);
        expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);

        await tap(tester, find.text(tr('common.cancel')));
        await settle(tester);

        expect(f.erased, [0], reason: 'not tried again');
        expect(restarted, 1, reason: 'the start screens take the app from here');
        expect(tester.takeException(), isNull);
      });
    });

    group('on a launch that ran on the old database', () {
      Future<({SembastStorage old, PortStorage landed})> fallback(
        WidgetTester tester, {
        required Future<AppStorage> Function(PortStorage landed) land,
      }) async {
        final db = (await tester.runAsync(
          () => databaseFactoryMemory.openDatabase(
            'fallback-${DateTime.now().microsecondsSinceEpoch}',
          ),
        ))!;
        final landed = await portStorage(tester);
        final old = SembastStorage(db, land: (_) => land(landed));
        await tester.runAsync(
          () => old.putChat(
            const ChatRecord(
              id: 'old-chat',
              title: 'Old',
              createdAt: 1,
              updatedAt: 2,
              messages: [
                {'id': 'm', 'role': 'user', 'content': 'a question on the old database'},
              ],
            ),
          ),
        );
        return (old: old, landed: landed);
      }

      testWidgets('the page is built again on the new store, empty', (tester) async {
        var lands = 0;
        final f = await fallback(
          tester,
          land: (landed) async {
            lands++;
            return landed;
          },
        );
        final h = await harness(tester, storage: f.old);
        await pumpApp(tester, h, root: true, storageFailed: true);
        // The notice of the launch has gone from over the buttons.
        for (final seconds in [1, 13, 1]) {
          await tester.pump(Duration(seconds: seconds));
        }
        expect(find.text('a question on the old database'), findsOneWidget);

        await deleteAll(tester);

        expect(lands, 1);
        final now = tester.state<DemoAppState>(find.byType(DemoApp));
        expect(identical(now.widget.deps.storage, f.landed), isTrue);
        expect(now.widget.deps.storageFailed, isFalse, reason: 'it is on the new store now');
        expect(find.text('a question on the old database'), findsNothing);
        expect(h.vault.raw, isEmpty);
        expect(await tester.runAsync(() => f.landed.chats.list()), isEmpty);
        expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
        expect(tester.takeException(), isNull);
      });

      testWidgets('a file that would not go is told; Try again does not land twice', (
        tester,
      ) async {
        var lands = 0;
        final f = await fallback(
          tester,
          land: (landed) async {
            lands++;
            throw StorageEraseFailed(landed, const FileSystemException('in use', '/data/x.db'));
          },
        );
        final h = await harness(tester, storage: f.old);
        await pumpApp(tester, h, root: true, storageFailed: true);
        // The notice of the launch has gone from over the buttons.
        for (final seconds in [1, 13, 1]) {
          await tester.pump(Duration(seconds: seconds));
        }

        await deleteAll(tester);
        expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);
        expect(find.textContaining('in use'), findsOneWidget);
        expect(h.vault.raw, isNotEmpty);

        await tap(tester, find.byKey(const ValueKey('confirm-yes')));
        await settle(tester);

        expect(lands, 1, reason: 'the new store is made once: the second go is on it');
        expect(find.text(tr('fl.storage.deleteFailedTitle')), findsNothing);
        final now = tester.state<DemoAppState>(find.byType(DemoApp));
        expect(identical(now.widget.deps.storage, f.landed), isTrue);
        expect(h.vault.raw, isEmpty);
        expect(tester.takeException(), isNull);
      });

      testWidgets('leaving it after a file would not go: the page goes on, on the new store', (
        tester,
      ) async {
        final f = await fallback(
          tester,
          land: (landed) async =>
              throw StorageEraseFailed(landed, const FileSystemException('in use', '/data/x.db')),
        );
        final h = await harness(tester, storage: f.old);
        await pumpApp(tester, h, root: true, storageFailed: true);
        // The notice of the launch has gone from over the buttons.
        for (final seconds in [1, 13, 1]) {
          await tester.pump(Duration(seconds: seconds));
        }

        await deleteAll(tester);
        await tap(tester, find.text(tr('common.cancel')));
        await settle(tester);

        final now = tester.state<DemoAppState>(find.byType(DemoApp));
        expect(
          identical(now.widget.deps.storage, f.landed),
          isTrue,
          reason: 'never on the old file',
        );
        expect(h.vault.raw, isNotEmpty);
        expect(tester.takeException(), isNull);
      });
    });
  });

  testWidgets('a launch with nothing wrong says nothing', (tester) async {
    final s = await portStorage(tester);
    final h = await harness(tester, storage: s);
    await pumpApp(tester, h);
    expect(find.byType(SnackBar), findsNothing);
    expect(find.text(tr('fl.storage.failed')), findsNothing);
  });

  group('the screen while the old database is moved', () {
    tearDown(() {
      setAppLanguage('en');
      forgetAppLanguages();
    });

    testWidgets('names what is going on, with a bar that follows the move', (tester) async {
      final progress = ValueNotifier<double?>(null);
      await tester.pumpWidget(StorageUpdateScreen(progress: progress));
      expect(find.text('Updating storage'), findsOneWidget);
      expect(find.textContaining('This happens once'), findsOneWidget);
      LinearProgressIndicator bar() =>
          tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator));
      expect(bar().value, isNull, reason: 'not known yet');
      progress.value = 0.25;
      await tester.pump();
      expect(bar().value, 0.25);
      progress.value = 1;
      await tester.pump();
      expect(bar().value, 1);
    });

    testWidgets('speaks the language of the app', (tester) async {
      readAppWords = (tag) async => File(appWordsAsset(tag)).readAsStringSync();
      await tester.runAsync(() => loadAppLanguage('de'));
      setAppLanguage('de');
      await tester.pumpWidget(StorageUpdateScreen(progress: ValueNotifier<double?>(0.5)));
      expect(find.text('Speicher wird aktualisiert'), findsOneWidget);
      expect(find.text('Updating storage'), findsNothing);
    });

    testWidgets('fits a phone and a wide window', (tester) async {
      for (final size in [const Size(320, 568), const Size(1280, 800)]) {
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(StorageUpdateScreen(progress: ValueNotifier<double?>(0.5)));
        expect(tester.takeException(), isNull, reason: '$size');
      }
    });
  });
  group('the screen of a store that cannot be opened', () {
    tearDown(() {
      setAppLanguage('en');
      forgetAppLanguages();
    });

    StorageBlocked problem({
      Future<bool> Function()? export,
      void Function()? quit,
      String detail = 'SqliteException(11): database disk image is malformed',
    }) => StorageBlocked(detail: detail, export: export, quit: quit);

    Finder key(String k) => find.byKey(ValueKey(k));

    testWidgets('says what is wrong and what can be done: the store\'s words, Try again', (
      tester,
    ) async {
      var retried = 0;
      await tester.pumpWidget(StorageErrorScreen(problem: problem(), onRetry: () => retried++));
      expect(find.text('The data can’t be opened'), findsOneWidget);
      expect(find.textContaining('nothing has been changed'), findsOneWidget);
      expect(find.textContaining('malformed'), findsOneWidget);
      expect(key('storage-export'), findsNothing, reason: 'nothing to copy it with');
      expect(key('storage-quit'), findsNothing, reason: 'not on a phone');
      await tester.tap(key('storage-retry'));
      await tester.pump();
      expect(retried, 1);
      // Once: the screen waits for the answer.
      await tester.tap(key('storage-retry'), warnIfMissed: false);
      await tester.pump();
      expect(retried, 1);
    });

    testWidgets('a retry that fails too asks again: the buttons work for the new problem', (
      tester,
    ) async {
      var retried = 0;
      await tester.pumpWidget(StorageErrorScreen(problem: problem(), onRetry: () => retried++));
      await tester.tap(key('storage-retry'));
      await tester.pump();
      // What `runApp` does with the next problem: the same screen, updated.
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: problem(detail: 'still broken'),
          onRetry: () => retried++,
        ),
      );
      expect(find.textContaining('still broken'), findsOneWidget);
      await tester.tap(key('storage-retry'));
      await tester.pump();
      expect(retried, 2);
    });

    testWidgets('a copy of the data: saved, cancelled and failed are each told', (tester) async {
      final answers = <Object>[true, false, StateError('disk full')];
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: problem(
            export: () async {
              final a = answers.removeAt(0);
              if (a is bool) return a;
              throw a;
            },
          ),
          onRetry: () {},
        ),
      );
      Future<void> copy() async {
        await tester.tap(key('storage-export'));
        await tester.pump();
        await tester.pump();
      }

      await copy();
      expect(find.text('The copy was saved.'), findsOneWidget);
      await copy();
      expect(key('storage-export-result'), findsNothing, reason: 'the person cancelled: no word');
      await copy();
      expect(
        find.textContaining('The copy couldn’t be saved: Bad state: disk full'),
        findsOneWidget,
      );
    });

    testWidgets('names the folder of the data files, when it is known', (tester) async {
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: StorageBlocked(detail: 'x', folder: '/data/app'),
          onRetry: () {},
        ),
      );
      expect(find.text('The data files are in this folder: /data/app'), findsOneWidget);
      await tester.pumpWidget(StorageErrorScreen(problem: problem(), onRetry: () {}));
      expect(key('storage-folder'), findsNothing, reason: 'nothing to name');
    });

    testWidgets('a copy that is too large says so and names the folder to copy by hand', (
      tester,
    ) async {
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: StorageBlocked(
            detail: 'x',
            folder: '/data/app',
            export: () async => throw const StorageCopyTooLarge('/data/app'),
          ),
          onRetry: () {},
        ),
      );
      await tester.tap(key('storage-export'));
      await tester.pump();
      await tester.pump();
      expect(
        find.text('The data is too large to save as one copy. Copy this folder by hand: /data/app'),
        findsOneWidget,
      );
      expect(find.textContaining('couldn’t be saved'), findsNothing);
    });

    testWidgets('Quit is there when the app can quit, and quits', (tester) async {
      var quit = 0;
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: problem(quit: () => quit++),
          onRetry: () {},
        ),
      );
      await tester.tap(key('storage-quit'));
      expect(quit, 1);
    });

    testWidgets('speaks the language of the app', (tester) async {
      readAppWords = (tag) async => File(appWordsAsset(tag)).readAsStringSync();
      await tester.runAsync(() => loadAppLanguage('de'));
      setAppLanguage('de');
      await tester.pumpWidget(
        StorageErrorScreen(
          problem: problem(export: () async => true, quit: () {}),
          onRetry: () {},
        ),
      );
      expect(find.text('Die Daten lassen sich nicht öffnen'), findsOneWidget);
      expect(find.text('Erneut versuchen'), findsOneWidget);
      expect(find.text('Kopie der Daten speichern'), findsOneWidget);
      expect(find.text('Beenden'), findsOneWidget);
    });

    testWidgets('fits a phone and a wide window', (tester) async {
      for (final size in [const Size(320, 568), const Size(1280, 800)]) {
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(
          StorageErrorScreen(
            problem: problem(export: () async => true, quit: () {}),
            onRetry: () {},
          ),
        );
        expect(tester.takeException(), isNull, reason: '$size');
      }
    });
  });

  group('the screen of a window that waits for another', () {
    tearDown(() {
      setAppLanguage('en');
      forgetAppLanguages();
    });

    testWidgets('says why, with a bar that has no end, and goes back to the move when it is its '
        'turn', (tester) async {
      final progress = ValueNotifier<double?>(0.4);
      final waiting = ValueNotifier<bool>(false);
      await tester.pumpWidget(StorageUpdateScreen(progress: progress, waiting: waiting));
      Text body() => tester.widget<Text>(find.byKey(const ValueKey('storage-body')));
      LinearProgressIndicator bar() =>
          tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator));
      expect(body().data, startsWith('Your chats, notes'));
      expect(bar().value, 0.4);

      waiting.value = true;
      await tester.pump();
      expect(body().data, contains('Another window of the app is open'));
      expect(bar().value, isNull, reason: 'nobody knows how long it takes');

      waiting.value = false;
      await tester.pump();
      expect(body().data, startsWith('Your chats, notes'));
      expect(bar().value, 0.4);
    });

    testWidgets('speaks the language of the app', (tester) async {
      readAppWords = (tag) async => File(appWordsAsset(tag)).readAsStringSync();
      await tester.runAsync(() => loadAppLanguage('de'));
      setAppLanguage('de');
      await tester.pumpWidget(
        StorageUpdateScreen(progress: ValueNotifier<double?>(null), waiting: ValueNotifier(true)),
      );
      expect(find.textContaining('Ein anderes Fenster der App ist geöffnet'), findsOneWidget);
    });
  });
}
