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
import 'package:dudko_agent_app/storage/update_screen.dart';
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

  testWidgets('delete everything empties the store the page holds, once', (tester) async {
    var erased = 0;
    final s = await portStorage(tester, onErase: () => erased++);
    final h = await harness(tester, storage: s);
    await s.chats.save('c1', [
      {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
    ], now: () => 1000);
    await s.settings.put('lastBackup', 1700000000000);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'app');
    await tap(tester, find.text('Autopilot'));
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
      await settle(tester);
      await settle(tester);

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
      Directory(p.join(dir.path, 'dudko-agent-demo.sqlite')).createSync();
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
}
