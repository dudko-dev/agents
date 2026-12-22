// The notice that the storage is full: what counts as a quota failure, the once-per-run guard, the
// two handlers (`FlutterError.onError`, `PlatformDispatcher.instance.onError`) that carry what they
// did before, the ports store that reports a refused write whoever dropped the error, and the page
// that says it in a snackbar.

import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' show ErrorCallback, PlatformDispatcher;

import 'package:dudko_agent/dudko_agent.dart' show Skill, StoredMessage, VirtualFileSystem;
import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/full.dart';
import 'package:dudko_agent_app/storage/full_watch.dart';
import 'package:dudko_agent_app/storage/quota.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatRecord, StorageBackend, StorageError, StorageNotice;
import 'package:flutter/foundation.dart'
    show FlutterError, FlutterErrorDetails, FlutterExceptionHandler;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart' hide main;
import 'helpers/sqlite_backend.dart';

final quota = StorageError('quota_exceeded', 'the browser has no room left');

final _chat = ChatRecord(
  id: 'c1',
  title: 'mine',
  createdAt: 1000,
  updatedAt: 1000,
  messages: [
    {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
  ],
);

/// The text of the notice, as the page says it.
String get said => tr('fl.storage.full');

/// A backend whose writes the device refuses for want of room while [full] is set.
class FullBackend implements StorageBackend {
  FullBackend(this.inner);

  final StorageBackend inner;
  bool full = false;
  Object failure = StorageError('quota_exceeded', 'no room');

  /// Everything that is not a read is a write: the contract's reads are named for what they give.
  static bool _writes(String op) => !const [
    '.get',
    '.list',
    '.has',
    '.read',
    '.model',
    '.info',
    '.docs',
    '.chunks',
  ].any(op.endsWith);

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    if (full && _writes(op)) throw failure;
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

void main() {
  setUp(StorageFull.reset);
  tearDown(StorageFull.reset);

  group('what is a quota failure', () {
    test('the store\'s own code, and nothing else of the store', () {
      expect(isQuotaFailure(StorageError('quota_exceeded', 'x')), isTrue);
      expect(isQuotaFailure(StorageError('internal', 'x')), isFalse);
      expect(isQuotaFailure(StorageError('not_found', 'x')), isFalse);
      expect(isQuotaFailure(StorageError('crashed', 'x')), isFalse);
    });

    test('the device\'s full disk is not told by the store\'s code: left out', () {
      // SQLite's "database or disk is full" reaches the port as `internal` with the engine's text:
      // nothing but its words says what it was, and words are not matched.
      final full = StorageError('internal', 'SqliteException(13): database or disk is full');
      expect(isQuotaFailure(full), isFalse);
    });

    test('anything else is not: errors, strings, nothing', () {
      expect(isQuotaFailure(StateError('QuotaExceededError')), isFalse);
      expect(isQuotaFailure('QuotaExceededError'), isFalse);
      expect(isQuotaFailure(const FormatException('no room')), isFalse);
      expect(isQuotaFailure(null), isFalse);
    });
  });

  group('once per run', () {
    test('the first quota failure is told, the next ones are not', () {
      var told = 0;
      StorageFull.listen(() {
        told++;
        return true;
      });
      expect(StorageFull.report(quota), isTrue);
      expect(StorageFull.report(quota), isTrue);
      expect(StorageFull.report(StorageError('quota_exceeded', 'again')), isTrue);
      expect(told, 1);
      expect(StorageFull.told, isTrue);
    });

    test('an error that is not about room is not told, and does not use the one telling', () {
      var told = 0;
      StorageFull.listen(() {
        told++;
        return true;
      });
      expect(StorageFull.report(StateError('something else')), isFalse);
      expect(StorageFull.report(StorageError('internal', 'disk')), isFalse);
      expect(told, 0);
      expect(StorageFull.report(quota), isTrue);
      expect(told, 1);
    });

    test('a page that could not show it leaves the telling for the next failure', () {
      var shown = false;
      var tries = 0;
      StorageFull.listen(() {
        tries++;
        return shown;
      });
      StorageFull.report(quota);
      expect(StorageFull.told, isFalse);
      shown = true;
      StorageFull.report(quota);
      expect(StorageFull.told, isTrue);
      StorageFull.report(quota);
      expect(tries, 2);
    });

    test('nobody listening is no telling, and a later page is not told of what it never saw', () {
      expect(StorageFull.report(quota), isTrue);
      var told = 0;
      StorageFull.listen(() {
        told++;
        return true;
      });
      expect(told, 0);
      expect(StorageFull.told, isFalse);
    });

    test('a page that goes stops hearing it, and one that comes after it hears it', () {
      var first = 0;
      var second = 0;
      final stop = StorageFull.listen(() {
        first++;
        return true;
      });
      stop();
      StorageFull.listen(() {
        second++;
        return true;
      });
      StorageFull.report(quota);
      expect([first, second], [0, 1]);
      // The old page's stop does not take the new page's listener away.
      stop();
      StorageFull.reset();
      StorageFull.listen(() {
        second++;
        return true;
      });
      stop();
      StorageFull.report(quota);
      expect(second, 2);
    });

    test('a listener that throws is no telling, and the report goes on', () {
      StorageFull.listen(() => throw StateError('no page'));
      expect(StorageFull.report(quota), isTrue);
      expect(StorageFull.told, isFalse);
    });
  });

  group('the two handlers', () {
    late FlutterExceptionHandler? flutterBefore;
    late ErrorCallback? platformBefore;
    var told = 0;

    setUp(() {
      flutterBefore = FlutterError.onError;
      platformBefore = PlatformDispatcher.instance.onError;
      told = 0;
      StorageFull.listen(() {
        told++;
        return true;
      });
    });
    tearDown(() {
      FlutterError.onError = flutterBefore;
      PlatformDispatcher.instance.onError = platformBefore;
    });

    FlutterErrorDetails details(Object e) => FlutterErrorDetails(exception: e);

    test('a framework error goes on to the handler there was, whatever it is', () {
      final seen = <FlutterErrorDetails>[];
      FlutterError.onError = seen.add;
      final stop = watchStorageFull();
      final plain = details(StateError('a plain one'));
      FlutterError.onError!(plain);
      final full = details(quota);
      FlutterError.onError!(full);
      expect(seen, hasLength(2));
      expect(identical(seen[0], plain), isTrue);
      expect(identical(seen[1], full), isTrue, reason: 'the very same report, once');
      expect(told, 1, reason: 'only the quota failure, once');
      stop();
    });

    test('with no handler there was nothing printed before and nothing is now', () {
      FlutterError.onError = null;
      final stop = watchStorageFull();
      expect(() => FlutterError.onError!(details(quota)), returnsNormally);
      expect(told, 1);
      stop();
    });

    test('an async error is told, and the answer is the one the old handler gave', () {
      var answer = true;
      final seen = <Object>[];
      PlatformDispatcher.instance.onError = (e, st) {
        seen.add(e);
        return answer;
      };
      final stop = watchStorageFull();
      expect(PlatformDispatcher.instance.onError!(quota, StackTrace.current), isTrue);
      answer = false;
      expect(PlatformDispatcher.instance.onError!(StateError('x'), StackTrace.current), isFalse);
      expect(seen, hasLength(2));
      expect(told, 1);
      stop();
    });

    test('with no handler for async errors the error stays unhandled, as it was', () {
      PlatformDispatcher.instance.onError = null;
      final stop = watchStorageFull();
      expect(PlatformDispatcher.instance.onError!(quota, StackTrace.current), isFalse);
      expect(PlatformDispatcher.instance.onError!(StateError('x'), StackTrace.current), isFalse);
      expect(told, 1);
      stop();
    });

    test('watching twice puts one handler in, and stopping puts back what was there', () {
      final seen = <FlutterErrorDetails>[];
      void before(FlutterErrorDetails d) => seen.add(d);
      FlutterError.onError = before;
      bool beforeAsync(Object e, StackTrace s) => false;
      PlatformDispatcher.instance.onError = beforeAsync;
      final stop = watchStorageFull();
      final again = watchStorageFull();
      FlutterError.onError!(details(StateError('x')));
      expect(seen, hasLength(1), reason: 'the old handler hears it once');
      again();
      expect(FlutterError.onError, isNot(same(before)), reason: 'one of the two still watches');
      expect(PlatformDispatcher.instance.onError, isNot(same(beforeAsync)));
      stop();
      expect(FlutterError.onError, same(before));
      expect(PlatformDispatcher.instance.onError, same(beforeAsync));
    });

    test('stopping twice takes away one watcher, not two', () {
      final seen = <FlutterErrorDetails>[];
      void before(FlutterErrorDetails d) => seen.add(d);
      FlutterError.onError = before;
      final first = watchStorageFull();
      final second = watchStorageFull();
      first();
      first();
      FlutterError.onError!(details(quota));
      expect(told, 1, reason: 'the second watcher is still there');
      expect(seen, hasLength(1));
      second();
      expect(FlutterError.onError, same(before));
    });

    test('a page that cannot say it does not keep the old handler from hearing it', () {
      final seen = <FlutterErrorDetails>[];
      FlutterError.onError = seen.add;
      final stop = watchStorageFull();
      StorageFull.listen(() => throw StateError('the page is gone'));
      FlutterError.onError!(details(quota));
      expect(seen, hasLength(1));
      stop();
    });
  });

  group('the ports store', () {
    late FullBackend backend;
    late PortStorage storage;
    var told = 0;

    setUp(() {
      final inner = SqliteBackend.open();
      addTearDown(inner.dispose);
      backend = FullBackend(inner);
      storage = PortStorage(backend, erase: () async {});
      told = 0;
      StorageFull.listen(() {
        told++;
        return true;
      });
    });

    // Each writer of the app, over the one store: none of them says a word of room itself.
    final writers = <String, Future<void> Function(PortStorage s)>{
      'chats': (s) => s.chats.save('c1', [
        {'id': 'msg-0', 'role': 'user', 'content': 'mine'},
      ], now: () => 1000),
      'settings': (s) => s.settings.put('settings', {'maxIterations': 4}),
      'listings': (s) => s.listings.put('google', {'models': <Object>[]}),
      'skills': (s) => s.skills.put('mine', {'name': 'mine'}),
      'facts': (s) => s.facts.put('f1', {'text': 'a note'}),
      'notebook': (s) async =>
          s.notebook.save(Skill(name: 'notes', description: 'what I learnt', content: 'text')),
      'files': (s) => VirtualFileSystem(store: s.files, namespace: 'demo').write('/a.md', '# a'),
      'sessions': (s) => s.context.append('s1', const StoredMessage(role: 'user', content: 'hi')),
      'vectors': (s) => s.vectors.put('a|m|3', {
        'h1': Float32List.fromList([1, 0, 0]),
      }),
    };

    for (final entry in writers.entries) {
      test(
        '${entry.key}: a refused write is told, and the error is the caller\'s all the same',
        () async {
          backend.full = true;
          await expectLater(entry.value(storage), throwsA(isA<StorageError>()));
          expect(told, 1);
        },
      );
    }

    test('a failure that is not about room is the caller\'s only', () async {
      backend.full = true;
      backend.failure = StorageError('internal', 'a disk error');
      await expectLater(storage.settings.put('settings', {'a': 1}), throwsA(isA<StorageError>()));
      expect(told, 0);
    });

    test('writes that go through, and reads, say nothing', () async {
      await storage.settings.put('settings', {'a': 1});
      expect(await storage.settings.get('settings'), {'a': 1});
      backend.full = true;
      expect(await storage.settings.get('settings'), {'a': 1}, reason: 'a full store can be read');
      expect(told, 0);
    });

    test(
      'the store the page holds is the one that is watched: the chat list is the same',
      () async {
        expect(identical(storage.chats, storage.chats), isTrue);
        backend.full = true;
        await expectLater(storage.putChat(_chat), throwsA(isA<StorageError>()));
        expect(told, 1);
      },
    );
  });

  group('the page', () {
    testWidgets('tells it once, in a snackbar, and not again', (tester) async {
      final h = await harness(tester);
      await pumpApp(tester, h);
      expect(find.text(said), findsNothing);
      StorageFull.report(quota);
      await tester.pump();
      expect(find.text(said), findsOneWidget);
      // Gone, then another refused write: once per run.
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(seconds: 5));
      }
      expect(find.text(said), findsNothing);
      StorageFull.report(quota);
      await tester.pump();
      expect(find.text(said), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 15));
    });

    testWidgets('a refused save of the page\'s own, nobody waiting for it, is told', (
      tester,
    ) async {
      final inner = SqliteBackend.open();
      addTearDown(inner.dispose);
      final backend = FullBackend(inner);
      final storage = PortStorage(backend, erase: () async {});
      final h = await harness(tester, storage: storage);
      await pumpApp(tester, h);
      await settle(tester);
      expect(find.text(said), findsNothing);
      final uncaught = <Object>[];
      backend.full = true;
      // The page saves its settings without waiting (`unawaited`): the error is nobody's.
      await openSettings(tester, 'app');
      await runZonedGuarded(
        () => tap(tester, find.byKey(const ValueKey('check-showUsage'))),
        (e, st) => uncaught.add(e),
      );
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pump();
      expect(uncaught, [isA<StorageError>()], reason: 'nobody caught it: it is the caller\'s');
      expect(find.text(said), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 15));
    });

    testWidgets('a page that is gone no longer hears it', (tester) async {
      final h = await harness(tester);
      await pumpApp(tester, h);
      await tester.pumpWidget(const SizedBox());
      StorageFull.report(quota);
      expect(StorageFull.told, isFalse);
      await tester.pump(const Duration(seconds: 15));
    });
  });
}
