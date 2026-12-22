// The start of the storage in a browser (`lib/storage/start_web.dart`), in Chrome, over real
// IndexedDB databases: the old sembast_web database moved once to the new store (the storage ports
// over IndexedDB), a fresh install, a browser that cannot list its databases, a move that fails
// (the launch stays on the old database and holds its lock), a new store that does not open (never
// answered with the old database), windows that wait for each other, "Delete everything" in every
// order it can fail in, and the database taken from under a launch by another window.
//
// The windows here are launches of one page: IndexedDB treats a second connection of one page as it
// treats another tab's, and a Web Lock is the browser's own. The seams of `start_web.dart` are put
// back after each test.
// ignore_for_file: deprecated_member_use

@TestOn('browser')
library;

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_app/memory/store.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start_types.dart';
import 'package:dudko_agent_app/storage/start_web.dart' as web_start;
import 'package:dudko_agent_app/storage/taken.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatRecord, ChatStore, openAgentDatabase;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/legacy_idb_web.dart'
    show deleteFenced, fencedIdbVersion;
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart'
    show IdbErrorCode, IndexedDbStorage, StorageError, StorageNotice;
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

import '../helpers/old_content.dart';

/// An error that cannot be turned into text (what a raw error of the browser can be).
class Unsayable {
  @override
  String toString() => throw StateError('it cannot say what it is');
}

final _stamp = DateTime.now().microsecondsSinceEpoch;
var _count = 0;

/// The name of this test's old database (IndexedDB outlives a test, so none is used twice).
late String oldName;

/// The new store beside it.
String get storeName => web_start.StorageNames(oldName).store;

final started = <AppStorage>[];
final holds = <Future<void> Function()>[];

/// What `start_web.dart` does by default, kept before any test changes a seam.
class Defaults {
  final migrateOld = web_start.migrateOld;
  final startOld = web_start.startOld;
  final openOld = web_start.openOld;
  final storageEstimate = web_start.storageEstimate;
  final measureOld = web_start.measureOld;
  final openNew = web_start.openNew;
  final markComplete = web_start.markComplete;
  final removeOld = web_start.removeOld;
  final removeNew = web_start.removeNew;
  final deleteWait = web_start.deleteWait;
  final blockedGrace = web_start.blockedGrace;
  final lookGrace = web_start.lookGrace;
}

late Defaults defaults;

void resetSeams() {
  web_start.migrateOld = defaults.migrateOld;
  web_start.startOld = defaults.startOld;
  web_start.openOld = defaults.openOld;
  web_start.storageEstimate = defaults.storageEstimate;
  web_start.measureOld = defaults.measureOld;
  web_start.openNew = defaults.openNew;
  web_start.markComplete = defaults.markComplete;
  web_start.removeOld = defaults.removeOld;
  web_start.removeNew = defaults.removeNew;
  web_start.deleteWait = defaults.deleteWait;
  web_start.blockedGrace = defaults.blockedGrace;
  web_start.lookGrace = defaults.lookGrace;
}

/// A delete that gives up at once if something holds the database (cleanup never waits for one).
Future<void> deleteQuietly(String name) async {
  try {
    await deleteFenced(name, blockedFor: const Duration(milliseconds: 500));
  } catch (_) {
    // Held by something the test did not close: the name is not used again.
  }
}

/// What the person was shown, what the start did: every callback of a launch, kept.
class Watch {
  var updating = 0;
  final fractions = <double>[];
  final log = <String>[];
  final waits = <bool>[];
  final blocked = <StorageBlocked>[];

  /// `updating` (the screen is put up), `waiting` (it says this window waits for another),
  /// `resumed` (it is let in), `blocked` (the screen that asks what to do).
  final screens = <String>[];
}

class Run {
  Run(this.start, this.watch);
  final StorageStart start;
  final Watch watch;
  AppStorage get storage => start.storage;
}

Future<Run> launch({Future<void> Function(StorageBlocked problem)? onBlocked, Watch? watch}) async {
  final w = watch ?? Watch();
  final StorageStart start;
  try {
    start = await _start(w, onBlocked);
  } catch (_) {
    // What the start said on its way (a test that fails shows it).
    // ignore: avoid_print
    print(w.log.join('\n'));
    rethrow;
  }
  started.add(start.storage);
  return Run(start, w);
}

Future<StorageStart> _start(
  Watch w,
  Future<void> Function(StorageBlocked problem)? onBlocked,
) async {
  final start = await web_start.startStorage(
    databaseName: oldName,
    options: StorageStartOptions(
      onUpdating: () {
        w.updating++;
        w.screens.add('updating');
      },
      onProgress: w.fractions.add,
      onWaiting: (waits) {
        w.waits.add(waits);
        w.screens.add(waits ? 'waiting' : 'resumed');
      },
      onBlocked: onBlocked == null
          ? null
          : (b) {
              w.blocked.add(b);
              w.screens.add('blocked');
              return onBlocked(b);
            },
      log: w.log.add,
    ),
  );
  return start;
}

Future<void> stop() async {
  for (final s in started) {
    await s.close();
  }
  started.clear();
}

Future<void> until(bool Function() done, {int seconds = 15}) async {
  final end = DateTime.now().add(Duration(seconds: seconds));
  while (!done()) {
    if (DateTime.now().isAfter(end)) fail('timed out');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

Future<bool> idbHas(String name) async {
  final found = await web.window.indexedDB.databases().toDart;
  return found.toDart.any((d) => d.name == name);
}

/// The old database as the previous release wrote it: sembast_web through `openAgentDatabase`.
Future<void> seedOld() async {
  final db = await openAgentDatabase(name: oldName);
  await writeOldContent(db);
  await db.close();
}

/// What a launch does to the old database: [starts] are the first steps of a move (the lock, the
/// look, the open), [opens] the open for writing of a launch that runs on it.
class OldCalls {
  var starts = 0;
  var opens = 0;
}

OldCalls countOld() {
  final calls = OldCalls();
  web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) {
    calls.starts++;
    return defaults.startOld(
      path,
      lockTimeout: lockTimeout,
      writable: writable,
      onFound: onFound,
      onBlocked: onBlocked,
    );
  };
  web_start.openOld = (start, {onBlocked}) {
    calls.opens++;
    return defaults.openOld(start, onBlocked: onBlocked);
  };
  return calls;
}

/// Runs [body] with a change to the browser's own objects, as JavaScript: [patch] is the body of a
/// function that makes it and returns a function that puts it back.
Future<T> withPatch<T>(String patch, Future<T> Function() body) async {
  final restore = installPatch(patch);
  try {
    return await body();
  } finally {
    restore();
  }
}

/// The change [patch] makes (see [withPatch]), left in place until the function it returns is called.
void Function() installPatch(String patch) {
  final restore = globalContext.callMethod<JSFunction>('eval'.toJS, '(() => { $patch })()'.toJS);
  return () => restore.callAsFunction();
}

/// The browser gives up on a write to [database], after [after] writes to it: the transaction that
/// holds the write is aborted (what a browser does when its quota is used up, or the page is
/// short of storage).
String quotaRunsOut(String database, {int after = 1}) =>
    '''
  const proto = IDBObjectStore.prototype; const put = proto.put; const add = proto.add;
  let writes = 0;
  const guard = (original) => function (...args) {
    const request = original.apply(this, args);
    if (this.transaction.db.name === '$database' && ++writes > $after) {
      const tx = this.transaction;
      queueMicrotask(() => { try { tx.abort(); } catch (_) {} });
    }
    return request;
  };
  proto.put = guard(put); proto.add = guard(add);
  return () => { proto.put = put; proto.add = add; };
''';

/// The browser refuses a write to [database], after [after] writes to it, as it does when the
/// origin's quota is used up: the write throws a `QuotaExceededError` (what was written before
/// stays).
String quotaExceeded(String database, {int after = 1}) =>
    '''
  const proto = IDBObjectStore.prototype; const put = proto.put; const add = proto.add;
  let writes = 0;
  const guard = (original) => function (...args) {
    if (this.transaction.db.name === '$database' && ++writes > $after) {
      throw new DOMException('the quota is used up', 'QuotaExceededError');
    }
    return original.apply(this, args);
  };
  proto.put = guard(put); proto.add = guard(add);
  return () => { proto.put = put; proto.add = add; };
''';

/// Every read of [database] fails (a store that cannot be read: its marker cannot be either).
String readsFail(String database) =>
    '''
  const proto = IDBObjectStore.prototype;
  const names = ['get', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count'];
  const originals = names.map((n) => proto[n]);
  names.forEach((n, i) => {
    proto[n] = function (...args) {
      if (this.transaction.db.name === '$database') {
        throw new DOMException('cannot read', 'UnknownError');
      }
      return originals[i].apply(this, args);
    };
  });
  return () => { names.forEach((n, i) => { proto[n] = originals[i]; }); };
''';

/// An IndexedDB database [name] at [version] with nothing in it (what a release that knows a newer
/// schema leaves), made or raised to it.
Future<void> rawVersion(String name, int version) async {
  final made = Completer<void>();
  final request = web.window.indexedDB.open(name, version);
  request.onerror = ((web.Event _) => made.completeError(
    StateError('${request.error?.name}'),
  )).toJS;
  request.onsuccess = ((web.Event _) {
    (request.result as web.IDBDatabase).close();
    made.complete();
  }).toJS;
  await made.future;
}

/// One more chat in the old database, as a launch that stayed on it writes (the fence is up, and
/// the previous release's code cannot open it any more).
Future<void> addOldChat(String id) async {
  final db = await openLegacyDatabaseForWriting(oldName);
  await writeOldChat(db, id);
  await db.close();
}

/// IndexedDB's own account of [name]: its version, sembast's revision and the number of entries -
/// what any write to the database moves. Null when there is no such database.
Future<({int version, Object? revision, int entries})?> rawState(String name) async {
  if (!await idbHas(name)) return null;
  final done = Completer<({int version, Object? revision, int entries})?>();
  final request = web.window.indexedDB.open(name);
  request.onerror = ((web.Event _) => done.complete(null)).toJS;
  request.onsuccess = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    final tx = db.transaction(['info'.toJS, 'entry'.toJS].toJS, 'readonly');
    final revision = tx.objectStore('info').get('revision'.toJS);
    final entries = tx.objectStore('entry').count();
    tx.oncomplete = ((web.Event _) {
      db.close();
      done.complete((
        version: db.version,
        revision: revision.result.dartify(),
        entries: (entries.result.dartify() as num).toInt(),
      ));
    }).toJS;
  }).toJS;
  return done.future;
}

/// Takes [name] away from [target] (a browser without it): a property the page's own object
/// answers null to, until [unhide].
void hide(JSObject target, String name) {
  final object = globalContext.getProperty<JSObject>('Object'.toJS);
  final descriptor = JSObject()
    ..['value'] = null
    ..['configurable'] = true.toJS;
  object.callMethod('defineProperty'.toJS, target, name.toJS, descriptor);
}

void unhide(JSObject target, String name) {
  globalContext
      .getProperty<JSObject>('Reflect'.toJS)
      .callMethod('deleteProperty'.toJS, target, name.toJS);
}

/// A browser that cannot list its databases (Firefox before 126): `indexedDB.databases` is not
/// there for the length of [body].
Future<T> withoutDatabasesList<T>(Future<T> Function() body) async {
  final factory = web.window.indexedDB as JSObject;
  hide(factory, 'databases');
  try {
    expect(factory['databases'], isNull);
    return await body();
  } finally {
    unhide(factory, 'databases');
  }
}

/// The new store as another window would read it: opened on its own, read, closed. Only where it
/// is (opening makes it).
Future<({List<String> chats, bool settings, bool complete})> newStore() async {
  expect(await idbHas(storeName), isTrue);
  final store = await IndexedDbStorage.open(storeName, broadcast: false);
  try {
    final page = await store.call('chats.list', {'limit': 500}) as Map;
    return (
      chats: [for (final c in page['items'] as List) (c as Map)['id'] as String],
      settings: await store.call('kv.get', {'ns': 'main', 'key': 'settings'}) != null,
      complete: await isMigrationComplete(store),
    );
  } finally {
    await store.close();
  }
}

Future<List<String>> chatIds(AppStorage s) async =>
    [for (final c in await s.chats.list()) c.id]..sort();

const aChat = ChatRecord(
  id: 'after',
  title: 'After',
  createdAt: 1,
  updatedAt: 2,
  messages: [
    {'id': 'm', 'role': 'user', 'content': 'written after'},
  ],
);

/// Another window that holds the move's lock (the lock is the browser's: the queue of this page
/// knows nothing of the other window, so only the browser stands between it and a launch).
Future<MigrationLease> otherWindowHolds() => MigrationLock.beside(oldName).acquire();

void main() {
  defaults = Defaults();

  setUp(() {
    oldName = 'dudko-agent-t$_stamp-${_count++}.db';
    resetSeams();
  });
  tearDown(() async {
    resetSeams();
    for (final release in holds) {
      try {
        await release();
      } catch (_) {
        // Let go already.
      }
    }
    holds.clear();
    await stop();
    await deleteQuietly(oldName);
    try {
      await web_start.removeNew(storeName).timeout(const Duration(seconds: 3));
    } catch (_) {
      // Held by something the test did not close.
    }
  });

  group('an old database', () {
    test('is moved once: its chats, settings and consent are in the new store, the old database '
        'is as it was', () async {
      await seedOld();
      final before = (await rawState(oldName))!;
      expect(before.version, 2, reason: 'sembast_web\'s own version');

      final run = await launch();
      final s = run.storage;
      final w = run.watch;

      expect(run.start.failed, isFalse);
      expect(s.onPorts, isTrue);
      expect(w.updating, 1, reason: 'the "updating" screen is shown once, before the move');
      expect(w.fractions.first, 0);
      expect(w.fractions.last, 1);
      for (var i = 1; i < w.fractions.length; i++) {
        expect(w.fractions[i], greaterThanOrEqualTo(w.fractions[i - 1]), reason: 'only goes on');
      }
      expect(w.log.join('\n'), contains('The old database was moved'));

      final chats = await s.chats.list();
      expect([for (final c in chats) c.id], ['chat-1']);
      expect(chats.single.title, 'a question to keep');
      final chat = (await s.chats.get('chat-1'))!;
      expect(
        [for (final m in chat.messages) m['content']],
        ['a question to keep', 'and its answer'],
      );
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

      // The old database: what it holds is what it held. Its version is the fence's (3: the
      // previous release cannot open it), nothing else about it moved.
      final after = (await rawState(oldName))!;
      expect(after.version, fencedIdbVersion);
      expect(after.revision, before.revision);
      expect(after.entries, before.entries);
      await expectLater(
        openAgentDatabase(name: oldName),
        throwsA(predicate((e) => '$e'.contains('VersionError'), 'a VersionError')),
        reason: 'the tabs of the previous release are shut out of the old data',
      );
    });

    test('is not moved again by the next launch: it is not opened, nothing runs, the new store '
        'is the truth', () async {
      await seedOld();
      await launch();
      await stop();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      final old = countOld();

      final run = await launch();
      expect(run.watch.updating, 0, reason: 'no "updating" screen');
      expect(moves, 0);
      expect(old.starts + old.opens, 0, reason: 'no lock, no look, no open');
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
      await run.storage.putChat(aChat);
      await stop();
      final third = await launch();
      expect(await chatIds(third.storage), ['after', 'chat-1']);
      expect(moves, 0);
    });

    test('that changed after it was moved is told in the log, once, never moved over the new '
        'store', () async {
      await seedOld();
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
      await addOldChat('chat-late');

      final run = await launch();
      expect(run.watch.updating, 0);
      expect(run.watch.log.any((l) => l.contains('changed after')), isFalse, reason: 'not before');
      await run.start.afterFirstFrame!();
      expect(run.watch.log.any((l) => l.contains('changed after it was moved')), isTrue);
      expect(await chatIds(run.storage), ['chat-1']);
      await stop();

      // Looked at once: the next launches read the note and not the old database.
      await addOldChat('chat-later');
      final next = await launch();
      await next.start.afterFirstFrame!();
      expect(next.watch.log.any((l) => l.contains('changed after')), isFalse);
      final note = await (next.storage as PortStorage).backend.call('kv.get', {
        'ns': 'app',
        'key': 'legacy-check',
      });
      expect((note as Map)['json'], containsPair('changed', true));
    });

    test('is looked at even where the browser cannot list its databases, and is moved', () async {
      await seedOld();
      final run = await withoutDatabasesList(launch);
      expect(run.start.failed, isFalse);
      expect(run.watch.updating, 1);
      expect(await chatIds(run.storage), ['chat-1']);
      expect((await newStore()).complete, isTrue);
    });

    test('the previous release\'s tab, still open, holds the move back: the person is told, and '
        'the move goes on when it lets go', () async {
      await seedOld();
      // The previous release: sembast_web, open, and not yielding.
      final tab = await openAgentDatabase(name: oldName);
      final w = Watch();
      final starting = launch(watch: w);
      await until(() => w.waits.contains(true));
      expect(w.screens, ['updating', 'waiting']);
      expect(w.log.any((l) => l.contains('was moved')), isFalse, reason: 'not before it lets go');
      await tab.close();
      final run = await starting;
      expect(w.waits, [true, false]);
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
    });
  });

  group('the look at the old database after the move', () {
    test('is kept once, also where there is no old database: the next launches read the note and '
        'take no lock', () async {
      final run = await launch();
      await run.start.afterFirstFrame!();
      final backend = (run.storage as PortStorage).backend;
      final note = await backend.call('kv.get', {'ns': 'app', 'key': 'legacy-check'});
      expect((note as Map)['json'], containsPair('changed', false));
      expect(await idbHas(oldName), isFalse, reason: 'the look makes nothing');
      await stop();

      final next = await launch();
      final other = await otherWindowHolds();
      holds.add(other.release);
      final took = Stopwatch()..start();
      await next.start.afterFirstFrame!();
      expect(took.elapsedMilliseconds, lessThan(1500), reason: 'it did not wait for the lock');
      expect(next.watch.log.any((l) => l.contains('could not be looked at')), isFalse);
    });

    test('where another window holds the lock is not waited for: it is told in the log, and tried '
        'at the next launch', () async {
      await seedOld();
      final run = await launch();
      await stop();
      final next = await launch();
      final other = await otherWindowHolds();
      holds.add(other.release);
      await next.start.afterFirstFrame!();
      expect(next.watch.log.any((l) => l.contains('could not be looked at')), isTrue);
      final backend = (next.storage as PortStorage).backend;
      expect(await backend.call('kv.get', {'ns': 'app', 'key': 'legacy-check'}), isNull);
      expect(run.start.failed, isFalse);
    });
  });

  group('a fresh install', () {
    test('has nothing to move: no "updating" screen, no old database made, the new store '
        'works', () async {
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(run.watch.updating, 0);
      expect(await idbHas(oldName), isFalse, reason: 'sembast is never opened');
      expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
      await run.storage.putChat(aChat);
      await stop();
      final again = await launch();
      expect(await chatIds(again.storage), ['after']);
      expect(await idbHas(oldName), isFalse);
    });

    test('where the browser cannot list its databases: the same', () async {
      final run = await withoutDatabasesList(launch);
      expect(run.start.failed, isFalse);
      expect(run.watch.updating, 0);
      expect(await idbHas(oldName), isFalse);
      expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
    });

    test('whose store cannot be marked: the person is asked, and a retry goes on', () async {
      web_start.markComplete = (_) async => throw StateError('read-only');
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('read-only'));
          web_start.markComplete = defaults.markComplete;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(run.start.failed, isFalse);
      expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
      expect(await idbHas(oldName), isFalse);
    });
  });

  group('a move that fails', () {
    test('leaves the launch on the old database, writes nothing to the new store, holds the '
        'lock, and the next launch moves it', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw MigrationMismatch(const MigrationReport([]));

      final run = await launch();
      final s = run.storage;
      expect(run.start.failed, isTrue, reason: 'the person is told');
      expect(s.onPorts, isFalse);
      expect(run.watch.log.join('\n'), contains('staying on the old one'));
      expect(
        (await rawState(oldName))!.version,
        fencedIdbVersion,
        reason: 'the old database was shut away from the previous release before the move began',
      );
      // The old data is there, and the app writes where it always did.
      expect(await chatIds(s), ['chat-1']);
      expect((await SettingsStore(s.settings).load()).maxIterations, 9);
      await (s.chats as ChatStore).save('chat-2', [
        {'id': 'msg-0', 'role': 'user', 'content': 'written while the move failed'},
      ]);
      await SettingsStore(s.settings).save(DemoSettings({'maxIterations': 4}));
      // One window writes the old database: the lock is this launch's until it ends.
      await expectLater(
        MigrationLock.beside(oldName).acquire(timeout: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
      await stop();
      final lease = await MigrationLock.beside(
        oldName,
      ).acquire(timeout: const Duration(seconds: 5));
      await lease.release();

      // The new store: nothing of the app's writes (the move that failed wrote nothing either).
      final inNew = await newStore();
      expect(inNew.chats, isEmpty);
      expect(inNew.settings, isFalse);
      expect(inNew.complete, isFalse);

      // The next launch: the move runs again, and takes what was written meanwhile.
      web_start.migrateOld = migrateFromSembast;
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(next.watch.updating, 1);
      expect(next.storage.onPorts, isTrue);
      expect(await chatIds(next.storage), ['chat-1', 'chat-2']);
      expect((await SettingsStore(next.storage.settings).load()).maxIterations, 4);
    });

    test('that ends without being complete is a failure too', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async =>
              const MigrationReport([]);
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect(run.watch.log.join('\n'), contains('without completing'));
    });

    test('after another window completed it is not a launch on the old database', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            // The other window's move finished while this one failed at its own.
            await markMigrationComplete(backend);
            throw StateError('cut short');
          };
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
    });

    test('with an old database that cannot be opened: the person is asked, never a blank '
        'start', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      web_start.openOld = (start, {onBlocked}) async => throw StateError('no old database');
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('no old database'));
          web_start.openOld = defaults.openOld;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(run.start.failed, isTrue, reason: 'then it is on the old database, as before');
      expect(await chatIds(run.storage), ['chat-1']);
    });
  });

  group('a move the browser cuts short', () {
    test('a quota that runs out while the new store is written, after the old database was shut '
        'away: the launch runs on the old data, and the next one moves it', () async {
      await seedOld();
      // The quota runs out while the move writes (the new store was made and opened before).
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) => withPatch(
            quotaRunsOut(storeName),
            () => migrateFromSembast(legacy: legacy, backend: backend, options: options),
          );
      final run = await launch();
      web_start.migrateOld = defaults.migrateOld;
      final s = run.storage;
      expect(run.start.failed, isTrue, reason: 'the person is told');
      expect(s.onPorts, isFalse);
      expect(run.watch.log.join('\n'), contains('staying on the old one'));
      expect((await rawState(oldName))!.version, fencedIdbVersion, reason: 'shut away already');
      expect(await chatIds(s), ['chat-1']);
      await (s.chats as ChatStore).save('chat-2', [
        {'id': 'msg-0', 'role': 'user', 'content': 'written on the old data'},
      ]);
      await stop();

      // The next launch (the browser has room again) moves what the old database holds now.
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(next.storage.onPorts, isTrue);
      expect(next.watch.updating, 1);
      expect(await chatIds(next.storage), ['chat-1', 'chat-2']);
      expect((await newStore()).complete, isTrue);
    });

    test('after it is complete the old data is never the data again: a launch whose store is '
        'complete does not touch the old database, whatever the browser\'s quota is', () async {
      await seedOld();
      await launch();
      await stop();
      final old = countOld();
      web_start.storageEstimate = () async => (quota: 1, usage: 1);
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(old.starts + old.opens, 0);
    });

    test('less than twice the old database free: the move is not started, the launch runs on the '
        'old data, and says why', () async {
      await seedOld();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      web_start.measureOld = (_) async => 1000;
      web_start.storageEstimate = () async => (quota: 10000, usage: 8001);
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect(moves, 0, reason: 'not a single record was written to the new store');
      expect(run.watch.log.join('\n'), contains('there is not room'));
      // Not enough room is not "no estimate": the state the app reports says which, and so does the
      // log.
      expect(run.start.stopped, MoveStopped.noRoom);
      expect(run.watch.log.join('\n'), contains('not enough room'));
      expect(run.watch.log.join('\n'), isNot(contains('no estimate')));
      expect(await chatIds(run.storage), ['chat-1']);
      expect(await idbHas(storeName), isFalse, reason: 'the store this launch made is not kept');
      await stop();

      // Twice as much as it holds is enough.
      web_start.storageEstimate = () async => (quota: 10000, usage: 8000);
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(moves, 1);
      expect(await chatIds(next.storage), ['chat-1']);
    });

    test('a move that fails is neither: its own reason, with the trace in the log', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.start.stopped, MoveStopped.failed);
      final log = run.watch.log.join('\n');
      expect(log, contains('could not be moved'));
      expect(log, isNot(contains('no estimate')));
      expect(log, isNot(contains('not enough room')));
      await stop();
      // A launch that is not on the old database has no reason to give.
      web_start.migrateOld = defaults.migrateOld;
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(next.start.stopped, isNull);
    });

    test('a browser that will not say how much room there is: not moved either', () async {
      await seedOld();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      web_start.storageEstimate = () async => null;
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(moves, 0);
      expect(run.watch.log.join('\n'), contains('would not say'));
      // No estimate is not "not enough room": the app can tell the two apart, and so can the log.
      expect(run.start.stopped, MoveStopped.noEstimate);
      expect(run.watch.log.join('\n'), contains('no estimate'));
      expect(run.watch.log.join('\n'), isNot(contains('not enough room')));
      expect(await chatIds(run.storage), ['chat-1']);
      await stop();

      web_start.storageEstimate = defaults.storageEstimate;
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(moves, 1);
    });

    test('the browser\'s own estimate is read, and an estimate that is refused is "would not '
        'say"', () async {
      final room = await defaults.storageEstimate();
      expect(room, isNotNull);
      expect(room!.quota, greaterThan(0));
      expect(room.usage, greaterThanOrEqualTo(0));

      await withPatch(
        '''
        const proto = StorageManager.prototype; const original = proto.estimate;
        proto.estimate = () => Promise.reject(new Error('refused'));
        return () => { proto.estimate = original; };
        ''',
        () async {
          expect(await defaults.storageEstimate(), isNull);
          await seedOld();
          final run = await launch();
          expect(run.start.failed, isTrue, reason: 'no estimate, no move');
          expect(run.start.stopped, MoveStopped.noEstimate);
        },
      );
    });

    test('a fresh install asks nobody for room: there is nothing to copy', () async {
      web_start.storageEstimate = () async => null;
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
    });

    test('the old database\'s size is measured by what it holds', () async {
      await seedOld();
      final db = await openLegacyDatabase(oldName);
      try {
        final size = await defaults.measureOld(db);
        expect(size, greaterThan(100), reason: 'a chat, settings, a lesson and more');
        expect(size, lessThan(100000));
      } finally {
        await db.close();
      }
    });

    test(
      'a look that answered is not told as held back, however long the open after it takes',
      () async {
        await seedOld();
        web_start.lookGrace = const Duration(milliseconds: 100);
        web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) {
          return defaults.startOld(
            path,
            lockTimeout: lockTimeout,
            writable: writable,
            onFound: () async {
              await onFound?.call();
              await Future<void>.delayed(const Duration(milliseconds: 500));
            },
            onBlocked: onBlocked,
          );
        };
        final run = await launch();
        expect(run.watch.waits, isEmpty);
        expect(run.start.failed, isFalse);
      },
    );

    test('a store that another window completed while this one took the lock is not moved '
        'again', () async {
      await seedOld();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async {
        // The other window's whole move, between this launch's look at its store and the lock.
        final store = await IndexedDbStorage.open(storeName);
        final legacy = await openLegacyDatabase(oldName);
        await migrateFromSembast(
          legacy: legacy,
          backend: store,
          options: MigrationOptions(lock: MigrationLock.inIsolate('other-window')),
        );
        await legacy.close();
        await store.close();
        return defaults.startOld(
          path,
          lockTimeout: lockTimeout,
          writable: writable,
          onFound: onFound,
          onBlocked: onBlocked,
        );
      };
      final run = await launch();
      expect(moves, 0, reason: 'what was seen before the lock is not what is there after it');
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test(
      'a look at the old database that is held back is told, and over when it answers',
      () async {
        await seedOld();
        web_start.lookGrace = const Duration(milliseconds: 100);
        web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async {
          await Future<void>.delayed(const Duration(milliseconds: 400));
          return defaults.startOld(
            path,
            lockTimeout: lockTimeout,
            writable: writable,
            onFound: onFound,
            onBlocked: onBlocked,
          );
        };
        final run = await launch();
        expect(run.watch.waits, [true, false]);
        expect(run.watch.screens.take(2), ['updating', 'waiting']);
        expect(run.start.failed, isFalse);
      },
    );
  });

  group('a new store that cannot be opened is never answered with the old database', () {
    test('after the move was complete: the person is asked, the old database is not opened, '
        'and a retry that works goes on', () async {
      await seedOld();
      await launch();
      await stop();
      final old = countOld();
      web_start.openNew = (name, {onBlocked}) async => throw StateError('no room');

      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('no room'));
          web_start.openNew = defaults.openNew;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(run.watch.screens, ['blocked']);
      expect(old.starts + old.opens, 0, reason: 'the old database was not opened');
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('without a way to ask the start fails, and opens nothing', () async {
      await seedOld();
      await launch();
      await stop();
      final old = countOld();
      web_start.openNew = (name, {onBlocked}) async => throw StateError('no room');
      await expectLater(launch(), throwsA(isA<StorageUnavailable>()));
      expect(old.starts + old.opens, 0);
    });

    test(
      'where the browser cannot say whether it is there: it may be, so it is the same',
      () async {
        await seedOld();
        final old = countOld();
        web_start.openNew = (name, {onBlocked}) async => throw StateError('cannot say');
        var touched = -1;
        final run = await withoutDatabasesList(
          () => launch(
            onBlocked: (b) async {
              touched = old.starts + old.opens;
              web_start.openNew = defaults.openNew;
            },
          ),
        );
        expect(run.watch.blocked, hasLength(1));
        expect(touched, 0, reason: 'what cannot be seen is not taken for absent');
        expect(old.opens, 0);
        expect(run.start.failed, isFalse);
        expect(await chatIds(run.storage), ['chat-1']);
      },
    );

    test('a store that is there, is not complete and opens: the old database is the data, as '
        'before', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      await launch();
      await stop();
      // The store is there (the move began in it) and is not complete.
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('that cannot be made (and the list says it is not there) leaves the old database the '
        'data, and the launch its lock', () async {
      await seedOld();
      web_start.openNew = (name, {onBlocked}) async => throw StateError('no storage for a page');
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
      expect(await idbHas(storeName), isFalse, reason: 'it was not made');
      await expectLater(
        MigrationLock.beside(oldName).acquire(timeout: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
    });

    test('a store another window made while this launch took the lock for the old database has '
        'the say: the launch starts over on it', () async {
      await seedOld();
      var made = false;
      web_start.openNew = (name, {onBlocked}) async {
        if (!made) throw StateError('no storage for a page');
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async {
        final start = await defaults.startOld(
          path,
          lockTimeout: lockTimeout,
          writable: writable,
          onFound: onFound,
          onBlocked: onBlocked,
        );
        if (!made) {
          // Another window got a store made and moved into it, while this one was at the lock.
          made = true;
          final store = await IndexedDbStorage.open(storeName);
          await markMigrationComplete(store);
          await store.close();
        }
        return start;
      };
      final run = await launch();
      expect(run.start.failed, isFalse, reason: 'not a launch on the old database');
      expect(run.storage.onPorts, isTrue);
    });

    test('and with no old database either, nowhere to go: the person is asked', () async {
      web_start.openNew = (name, {onBlocked}) async => throw StateError('no storage for a page');
      final run = await launch(
        onBlocked: (b) async {
          web_start.openNew = defaults.openNew;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(run.start.failed, isFalse);
      expect(await idbHas(oldName), isFalse, reason: 'no old database is made');
    });
  });

  group('a move that ran out of room frees what it wrote', () {
    /// The move writes one record and is then refused by the browser for want of room.
    void runOutOfRoom() {
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) => withPatch(
            quotaExceeded(storeName),
            () => migrateFromSembast(legacy: legacy, backend: backend, options: options),
          );
    }

    /// What was asked to be removed of the new store.
    List<String> watchRemovals() {
      final removed = <String>[];
      web_start.removeNew = (name) {
        removed.add(name);
        return defaults.removeNew(name);
      };
      return removed;
    }

    test('the incomplete store is removed before the launch goes on the old data, and the next '
        'launch moves from scratch', () async {
      await seedOld();
      final removed = watchRemovals();
      runOutOfRoom();
      final run = await launch();
      web_start.migrateOld = defaults.migrateOld;
      expect(run.start.failed, isTrue);
      expect(run.start.stopped, MoveStopped.failed);
      expect(run.storage.onPorts, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
      expect(removed, [storeName]);
      expect(await idbHas(storeName), isFalse, reason: 'what the move wrote keeps room: gone');
      expect(run.watch.log.join('\n'), contains('incomplete new store was removed'));
      await stop();

      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(next.storage.onPorts, isTrue);
      expect(await chatIds(next.storage), ['chat-1']);
      expect((await newStore()).complete, isTrue);
    });

    test('a store removed is removed under the lock of the old database, which the launch '
        'goes on to hold', () async {
      await seedOld();
      var lockedDuring = false;
      web_start.removeNew = (name) async {
        await expectLater(
          MigrationLock.beside(oldName).acquire(timeout: const Duration(milliseconds: 200)),
          throwsA(isA<TimeoutException>()),
        );
        lockedDuring = true;
        return defaults.removeNew(name);
      };
      runOutOfRoom();
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(lockedDuring, isTrue);
      await expectLater(
        MigrationLock.beside(oldName).acquire(timeout: const Duration(milliseconds: 200)),
        throwsA(isA<TimeoutException>()),
      );
    });

    test(
      'a move that fails for another reason keeps what it wrote: the next launch resumes it',
      () async {
        await seedOld();
        final removed = watchRemovals();
        // The browser aborts the write (not for want of room): what was written stays.
        web_start.migrateOld =
            ({required legacy, required backend, options = const MigrationOptions()}) => withPatch(
              quotaRunsOut(storeName),
              () => migrateFromSembast(legacy: legacy, backend: backend, options: options),
            );
        final run = await launch();
        web_start.migrateOld = defaults.migrateOld;
        expect(run.start.failed, isTrue);
        expect(removed, isEmpty);
        expect(await idbHas(storeName), isTrue);
        expect((await newStore()).complete, isFalse);
        await stop();

        final next = await launch();
        expect(next.start.failed, isFalse);
        expect(await chatIds(next.storage), ['chat-1']);
        expect(removed, isEmpty);
      },
    );

    test('a plain failure of the move is not one of room either', () async {
      await seedOld();
      final removed = watchRemovals();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(removed, isEmpty);
      expect(await idbHas(storeName), isTrue);
    });

    test('a store that another window completed meanwhile is never removed', () async {
      await seedOld();
      final removed = watchRemovals();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            await markMigrationComplete(backend);
            throw StorageError(IdbErrorCode.quotaExceeded, 'no room');
          };
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(removed, isEmpty);
      expect((await newStore()).complete, isTrue);
    });

    test('a store whose marker cannot be read is not removed: the person is asked, and a '
        'retry goes on', () async {
      await seedOld();
      final removed = watchRemovals();
      late void Function() unpatch;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            unpatch = installPatch(readsFail(storeName));
            throw StorageError(IdbErrorCode.quotaExceeded, 'no room');
          };
      final run = await launch(
        onBlocked: (b) async {
          unpatch();
          web_start.migrateOld = defaults.migrateOld;
          expect(removed, isEmpty, reason: 'what cannot be read is not taken for incomplete');
          expect(await idbHas(storeName), isTrue);
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(removed, isEmpty);
      expect(run.start.failed, isFalse, reason: 'the retry moved');
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test(
      'a removal that fails is told, and the launch goes on the old data all the same',
      () async {
        await seedOld();
        web_start.removeNew = (name) async => throw StateError('the browser refuses');
        runOutOfRoom();
        final run = await launch();
        expect(run.start.failed, isTrue);
        expect(await chatIds(run.storage), ['chat-1']);
        expect(run.watch.log.join('\n'), contains('could not be removed'));
        expect(await idbHas(storeName), isTrue, reason: 'nothing was taken away');
      },
    );

    test(
      'a removal that a window holds back is given up on, and the launch goes on the old data',
      () async {
        await seedOld();
        web_start.deleteWait = const Duration(milliseconds: 300);
        web_start.migrateOld =
            ({required legacy, required backend, options = const MigrationOptions()}) async {
              // A window that does not let go of the store (no `versionchange` handler).
              final held = Completer<web.IDBDatabase>();
              final open = web.window.indexedDB.open(storeName);
              open.onsuccess = ((web.Event _) => held.complete(
                open.result as web.IDBDatabase,
              )).toJS;
              final db = await held.future;
              holds.add(() async => db.close());
              return withPatch(
                quotaExceeded(storeName),
                () => migrateFromSembast(legacy: legacy, backend: backend, options: options),
              );
            };
        final run = await launch();
        expect(run.start.failed, isTrue);
        expect(await chatIds(run.storage), ['chat-1']);
        expect(run.watch.log.join('\n'), contains('could not be removed'));
      },
    );

    test('too little room with an incomplete store: it is removed, room is estimated once more, '
        'and the move goes on in the same launch', () async {
      await seedOld();
      // A first launch leaves a part of the move in the new store.
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) => withPatch(
            quotaRunsOut(storeName),
            () => migrateFromSembast(legacy: legacy, backend: backend, options: options),
          );
      await launch();
      await stop();
      expect(await idbHas(storeName), isTrue);

      // What the part holds is what leaves too little room; without it there is enough.
      final removed = watchRemovals();
      var estimates = 0;
      var moves = 0;
      web_start.measureOld = (_) async => 1000;
      web_start.storageEstimate = () async {
        estimates++;
        return (quota: 10000, usage: removed.isEmpty ? 8500 : 1000);
      };
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      final run = await launch();
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(await chatIds(run.storage), ['chat-1']);
      expect(removed, [storeName]);
      expect(run.watch.log.join('\n'), contains('starting again'));
      expect(estimates, 3, reason: 'refused, once more after the removal, then the move\'s own');
      expect(moves, 1);
      expect((await newStore()).complete, isTrue);
    });

    test('and when there is still too little room: removed all the same, the old data is '
        'the data, and nothing starts over', () async {
      await seedOld();
      final removed = watchRemovals();
      var estimates = 0;
      web_start.measureOld = (_) async => 1000;
      web_start.storageEstimate = () async {
        estimates++;
        return (quota: 10000, usage: 9500);
      };
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.start.stopped, MoveStopped.noRoom);
      expect(await chatIds(run.storage), ['chat-1']);
      expect(removed, [storeName]);
      expect(estimates, 2);
      expect(await idbHas(storeName), isFalse);
      await stop();

      // Room again: the next launch moves.
      web_start.storageEstimate = defaults.storageEstimate;
      final next = await launch();
      expect(next.start.failed, isFalse);
      expect(await chatIds(next.storage), ['chat-1']);
    });

    test('an estimate that cannot be made after the removal is no reason to go again', () async {
      await seedOld();
      final old = countOld();
      var measures = 0;
      web_start.measureOld = (_) async {
        if (++measures > 1) throw StateError('it cannot be measured now');
        return 1000;
      };
      web_start.storageEstimate = () async => (quota: 10000, usage: 9500);
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.start.stopped, MoveStopped.noRoom);
      expect(measures, 2);
      expect(old.starts, 1, reason: 'the start was not made again');
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('an estimate that fits and then refuses is not followed for ever: one new go', () async {
      await seedOld();
      final removed = watchRemovals();
      var estimates = 0;
      web_start.measureOld = (_) async => 1000;
      // Refused, fits (after the removal), refused again (the move's own), then the same again.
      web_start.storageEstimate = () async {
        estimates++;
        return (quota: 10000, usage: estimates.isEven ? 1000 : 9500);
      };
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.start.stopped, MoveStopped.noRoom);
      expect(estimates, lessThan(8));
      expect(removed.length, lessThan(4));
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('a browser that will not say how much room there is: nothing is removed', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      await launch();
      await stop();
      final removed = watchRemovals();
      web_start.storageEstimate = () async => null;
      final run = await launch();
      expect(run.start.stopped, MoveStopped.noEstimate);
      expect(removed, isEmpty);
      expect(await idbHas(storeName), isTrue);
    });

    test('on the old data (the fallback) a save the browser refuses for want of room is an error '
        'to whoever saved, nothing is half written, and the next save goes through', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      final chats = run.storage.chats as ChatStore;
      Future<void> save(String id) => chats.save(id, [
        {'id': 'msg-0', 'role': 'user', 'content': 'written on the old data'},
      ]);
      await withPatch(quotaExceeded(oldName, after: 0), () async {
        await expectLater(save('chat-2'), throwsA(anything));
      });
      expect(await chatIds(run.storage), ['chat-1'], reason: 'the refused save wrote nothing');
      await save('chat-2');
      expect(await chatIds(run.storage), ['chat-1', 'chat-2']);
    });

    test('what is a failure of room: the contract\'s code and the browser\'s own error, and '
        'nothing else', () {
      expect(web_start.isQuotaFailure(StorageError(IdbErrorCode.quotaExceeded, 'x')), isTrue);
      expect(web_start.isQuotaFailure(StorageError(IdbErrorCode.internal, 'x')), isFalse);
      expect(web_start.isQuotaFailure(StateError('QuotaExceededError')), isFalse);
      expect(web_start.isQuotaFailure('QuotaExceededError'), isFalse);
      expect(web_start.isQuotaFailure(null), isFalse);
      JSAny? raw(String name) => globalContext.callMethod<JSAny?>(
        'eval'.toJS,
        "(() => { try { throw new DOMException('x', '$name'); } catch (e) { return e; } })()".toJS,
      );
      expect(web_start.isQuotaFailure(raw('QuotaExceededError')), isTrue);
      expect(web_start.isQuotaFailure(raw('AbortError')), isFalse);
    });
  });

  group('whatever goes wrong, the person gets the screen and a way to try again', () {
    test('a lock that cannot be taken (no Web Locks): blocked once, the old database is not '
        'used, and a retry that works goes on to the move', () async {
      await seedOld();
      final old = countOld();
      final navigator = web.window.navigator as JSObject;
      hide(navigator, 'locks');
      addTearDown(() => unhide(navigator, 'locks'));
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('Web Locks'));
          unhide(navigator, 'locks');
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(old.opens, 0, reason: 'a launch without the lock does not write the old database');
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('and with no way to ask, StorageUnavailable: never a start that does not end', () async {
      await seedOld();
      final navigator = web.window.navigator as JSObject;
      hide(navigator, 'locks');
      addTearDown(() => unhide(navigator, 'locks'));
      await expectLater(launch(), throwsA(isA<StorageUnavailable>()));
    });

    test('the screen that asks takes the place of the "updating" one: after a retry it is put '
        'up again', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      var asked = 0;
      web_start.openOld = (start, {onBlocked}) async {
        // Twice the old database cannot be opened for the launch that runs on it, then it can.
        if (asked < 2) throw StateError('no old database');
        return defaults.openOld(start, onBlocked: onBlocked);
      };
      final run = await launch(onBlocked: (b) async => asked++);
      expect(asked, 2);
      expect(run.watch.screens, ['updating', 'blocked', 'updating', 'blocked', 'updating']);
      expect(run.start.failed, isTrue);
    });

    test('a store of a newer schema than this release knows: the person is asked, with the '
        'reason - never a blank page', () async {
      await rawVersion(storeName, 99);
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, isNotEmpty);
          await deleteFenced(storeName);
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(run.watch.screens, ['blocked']);
      expect(run.start.failed, isFalse);
    });

    test('an old database of a newer schema (a release that went on without this one): the same, '
        'and the move is not made over it', () async {
      await seedOld();
      await rawVersion(oldName, 99);
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, isNotEmpty);
          await deleteFenced(oldName);
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(moves, 0);
      expect(run.start.failed, isFalse, reason: 'with the old database gone it is a fresh install');
    });

    test('what the browser throws raw (a DOMException) is told as it is: asked, never a blank '
        'page', () async {
      await seedOld();
      web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async {
        globalContext.callMethod<JSAny?>(
          'eval'.toJS,
          "throw new DOMException('the quota is used up', 'QuotaExceededError')".toJS,
        );
        throw StateError('not reached');
      };
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('quota'));
          web_start.startOld = defaults.startOld;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('an error that cannot say what it is is told all the same', () async {
      await seedOld();
      web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async =>
          throw Unsayable();
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, contains('cannot be put into words'));
          web_start.startOld = defaults.startOld;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('a start that throws something nobody expected is the same: asked, never a blank '
        'page', () async {
      await seedOld();
      web_start.startOld = (path, {lockTimeout, writable = false, onFound, onBlocked}) async =>
          throw 'a string';
      final run = await launch(
        onBlocked: (b) async {
          expect(b.detail, 'a string');
          web_start.startOld = defaults.startOld;
        },
      );
      expect(run.watch.blocked, hasLength(1));
      expect(await chatIds(run.storage), ['chat-1']);
    });
  });

  group('windows', () {
    test('a window that finds the lock held waits, says why, and starts over once it has it: the '
        'move that the other window made is not made again', () async {
      await seedOld();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      // The other window, moving the old database.
      final other = await otherWindowHolds();
      holds.add(other.release);
      final w = Watch();
      final starting = launch(watch: w);
      await until(() => w.waits.contains(true));
      expect(w.screens, ['updating', 'waiting']);
      // The other window's move: done under the lock, by a store of its own.
      final store = await IndexedDbStorage.open(storeName);
      final legacy = await openLegacyDatabase(oldName);
      final report = await migrateFromSembast(
        legacy: legacy,
        backend: store,
        options: MigrationOptions(lock: MigrationLock.inIsolate('other-window')),
      );
      await legacy.close();
      await store.close();
      expect(report.ok, isTrue);
      await other.release();
      final run = await starting;
      expect(w.screens, ['updating', 'waiting', 'resumed']);
      expect(moves, 0, reason: 'what it saw before the wait is not what it found');
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('two windows that start together: one moves, the other waits for it and finds it '
        'done', () async {
      await seedOld();
      final gate = Completer<void>();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            moves++;
            await gate.future;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      final wa = Watch();
      final wb = Watch();
      final a = launch(watch: wa);
      await until(() => moves == 1);
      final b = launch(watch: wb);
      await until(() => wb.waits.contains(true));
      expect(moves, 1);
      gate.complete();
      final ra = await a;
      final rb = await b;
      expect(moves, 1);
      expect(wa.waits, isEmpty);
      expect(wb.waits, [true, false]);
      expect(ra.start.failed, isFalse);
      expect(rb.start.failed, isFalse);
      expect(await chatIds(ra.storage), ['chat-1']);
      expect(await chatIds(rb.storage), ['chat-1']);
    });

    test('a window behind a launch that runs on the old database waits for it, and moves '
        'once it ends', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final first = await launch();
      expect(first.start.failed, isTrue);
      web_start.migrateOld = defaults.migrateOld;
      final w = Watch();
      final starting = launch(watch: w);
      await until(() => w.waits.contains(true));
      // The first window ends: its lock is let go.
      await first.storage.close();
      final run = await starting;
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('a second window behind a launch that runs on the old database is told within a few '
        'seconds that it waits, and goes on waiting as long as that launch lasts', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final first = await launch();
      expect(first.start.failed, isTrue);
      web_start.migrateOld = defaults.migrateOld;
      final w = Watch();
      final clock = Stopwatch()..start();
      final starting = launch(watch: w);
      await until(() => w.waits.contains(true), seconds: 5);
      expect(clock.elapsed, lessThan(const Duration(seconds: 5)));
      // The screen that says what the window is doing, then the line that says why it waits.
      expect(w.screens, ['updating', 'waiting']);
      // It is not a failure that ends the wait: the launch it waits for may be open for hours.
      await Future<void>.delayed(const Duration(seconds: 2));
      expect(w.screens, ['updating', 'waiting']);
      expect(w.blocked, isEmpty);
      var started = false;
      unawaited(starting.then((_) => started = true));
      await Future<void>.delayed(const Duration(milliseconds: 200));
      expect(started, isFalse, reason: 'not let in while the other window runs on the old data');

      await first.storage.close();
      final run = await starting;
      expect(w.screens, ['updating', 'waiting', 'resumed']);
      expect(run.start.failed, isFalse);
      expect(await chatIds(run.storage), ['chat-1']);
    });

    test('a blocked open that is over in a moment is not told to the person: the browser says '
        '"blocked" for a few milliseconds while a connection of this page is closing', () async {
      web_start.openNew = (name, {onBlocked}) async {
        onBlocked?.call();
        onBlocked?.call();
        await Future<void>.delayed(const Duration(milliseconds: 50));
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      final run = await launch();
      // Nothing is left running that tells the person after the open is through.
      await Future<void>.delayed(web_start.blockedGrace + const Duration(milliseconds: 150));
      expect(run.watch.waits, isEmpty);
      expect(run.watch.screens, isEmpty);
      expect(run.start.failed, isFalse);
    });

    test('and one that goes on is: once, with its end', () async {
      web_start.blockedGrace = const Duration(milliseconds: 100);
      web_start.openNew = (name, {onBlocked}) async {
        onBlocked?.call();
        onBlocked?.call();
        await Future<void>.delayed(const Duration(milliseconds: 400));
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      final run = await launch();
      expect(run.watch.waits, [true, false]);
      expect(run.watch.screens, ['updating', 'waiting', 'resumed']);
    });

    test('a window\'s own wait lets go of its store first: nothing it holds stands in the '
        'other window\'s way', () async {
      await seedOld();
      final opened = <IndexedDbStorage>[];
      web_start.openNew = (name, {onBlocked}) async {
        final store = await defaults.openNew(name, onBlocked: onBlocked);
        opened.add(store);
        return store;
      };
      final other = await otherWindowHolds();
      holds.add(other.release);
      final w = Watch();
      final starting = launch(watch: w);
      await until(() => w.waits.contains(true));
      final taken = <Object>[];
      opened.first.onDetached.listen(taken.add);
      // Another window deleting the new store is not held up by this one.
      await IndexedDbStorage.deleteDatabase(storeName).timeout(const Duration(seconds: 5));
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(taken, isEmpty, reason: 'it was let go of, so nothing was taken from it');
      await other.release();
      final run = await starting;
      expect(await chatIds(run.storage), ['chat-1']);
    });
  });

  group('"delete everything" on the ports', () {
    Future<Run> filled() async {
      await seedOld();
      final run = await launch();
      await run.storage.putChat(aChat);
      return run;
    }

    test('everything is gone: the chats, the records, the old database, and the app goes on '
        'on the new store', () async {
      final run = await filled();
      final s = run.storage;
      expect(await s.chats.list(), isNotEmpty);
      expect(await idbHas(oldName), isTrue);

      final next = await s.deleteEverything();
      expect(identical(next, s), isTrue);

      expect(await s.chats.list(), isEmpty);
      expect(await s.chats.get('chat-1'), isNull);
      expect(await s.context.load('chat-1'), isEmpty);
      expect(await s.notebook.list(), isEmpty);
      expect(await s.settings.all(), isEmpty);
      expect(await s.facts.all(), isEmpty);
      expect(await idbHas(oldName), isFalse, reason: 'the old data is deleted too');

      // The same store objects, over the new, empty database; and a restart does not bring the
      // old data back.
      await s.putChat(aChat);
      await SettingsStore(s.settings).save(DemoSettings({'maxIterations': 3}));
      expect((await newStore()).complete, isTrue);
      await stop();
      final again = await launch();
      expect(again.watch.updating, 0, reason: 'nothing to move: the old database is gone');
      expect(await chatIds(again.storage), ['after']);
      expect((await SettingsStore(again.storage.settings).load()).maxIterations, 3);
      expect(await idbHas(oldName), isFalse);
    });

    test('the old database goes first: when it cannot be removed nothing else is - the store '
        'stays open and complete, and a restart finds what it found', () async {
      final run = await filled();
      final s = run.storage as PortStorage;
      var opens = 0;
      var removals = 0;
      web_start.openNew = (name, {onBlocked}) {
        opens++;
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      web_start.removeNew = (name) {
        removals++;
        return defaults.removeNew(name);
      };
      web_start.removeOld = (name) async => throw StateError('held by a tab');
      Object? failed;
      try {
        await s.deleteEverything();
      } on StorageEraseFailed catch (e) {
        failed = e.cause;
        expect(identical(e.next, s), isTrue);
      }
      expect('$failed', contains('held by a tab'));
      expect(opens, 0, reason: 'the store was not closed and made again');
      expect(removals, 0, reason: 'nothing of the new store was deleted');
      expect(await idbHas(oldName), isTrue, reason: 'the one that failed is still there');
      // The store goes on as it was: complete (the old database that stayed is never moved into
      // it), and what is written is kept.
      expect(await isMigrationComplete(s.backend), isTrue);
      await s.putChat(
        const ChatRecord(
          id: 'kept',
          title: 'Kept',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'written after'},
          ],
        ),
      );
      expect(await chatIds(s), ['kept']);
      await stop();
      web_start.removeOld = defaults.removeOld;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('the old database is never moved into a complete store');
      final again = await launch();
      expect(again.watch.updating, 0);
      expect(again.start.failed, isFalse);
      expect(await chatIds(again.storage), ['kept']);
    });

    test('a tab of the previous release that holds the old database open is waited for, then '
        'told', () async {
      final run = await filled();
      web_start.removeOld = (name) =>
          deleteFenced(name, blockedFor: const Duration(milliseconds: 300));
      // A connection that does not yield, as the previous release's tab holds it.
      final held = Completer<void>();
      final request = web.window.indexedDB.open(oldName);
      request.onsuccess = ((web.Event _) => held.complete()).toJS;
      await held.future;
      final connection = request.result as web.IDBDatabase;
      holds.add(() async => connection.close());
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(isA<StorageEraseFailed>().having((e) => e.cause, 'cause', isA<TimeoutException>())),
      );
      expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
      expect(await idbHas(storeName), isTrue, reason: 'the store was not touched');
      connection.close();
    });

    test('a new store that cannot be deleted is told, and the app goes on with it', () async {
      final run = await filled();
      web_start.removeNew = (name) async => throw StateError('held by another window');
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(
          isA<StorageEraseFailed>().having(
            (e) => '${e.cause}',
            'cause',
            contains('held by another window'),
          ),
        ),
      );
      expect(await idbHas(oldName), isFalse, reason: 'the old database went first');
      // The page is on a store that works: what it writes is read.
      await run.storage.putChat(
        const ChatRecord(
          id: 'one-more',
          title: 'More',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'x'},
          ],
        ),
      );
      expect(await chatIds(run.storage), contains('one-more'));
      expect((await newStore()).complete, isTrue);
    });

    test('a new store that is held by a window that does not let go is given up on after the '
        'wait: the storage is lost (the delete is queued, an open would wait behind it), and a '
        'second go, once the window lets go, makes it', () async {
      final run = await filled();
      web_start.deleteWait = const Duration(milliseconds: 300);
      var opens = 0;
      web_start.openNew = (name, {onBlocked}) {
        opens++;
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      // Another window's connection that does not yield to a delete.
      final held = Completer<void>();
      final request = web.window.indexedDB.open(storeName);
      request.onsuccess = ((web.Event _) => held.complete()).toJS;
      await held.future;
      final connection = request.result as web.IDBDatabase;
      holds.add(() async => connection.close());
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(isA<StorageLost>().having((e) => e.cause, 'cause', isA<TimeoutException>())),
      );
      expect(opens, 0, reason: 'an open would wait behind the delete for the window');
      await expectLater(run.storage.chats.list(), throwsA(anything), reason: 'nothing is open');

      // The window lets go: the delete that was queued goes through.
      connection.close();
      for (var i = 0; i < 100 && await idbHas(storeName); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(await idbHas(storeName), isFalse);
      final again = await run.storage.deleteEverything();
      expect(identical(again, run.storage), isTrue);
      expect(await again.chats.list(), isEmpty);
      expect(await isMigrationComplete((again as PortStorage).backend), isTrue);
    });

    test('a storage that cannot be opened again is lost, not left closed under the page; a second '
        'go makes it', () async {
      final run = await filled();
      var fails = true;
      web_start.openNew = (name, {onBlocked}) async {
        if (fails) throw StateError('no room');
        return defaults.openNew(name, onBlocked: onBlocked);
      };
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(isA<StorageLost>().having((e) => '${e.cause}', 'cause', contains('no room'))),
      );
      await expectLater(run.storage.chats.list(), throwsA(anything), reason: 'nothing is open');
      expect(await idbHas(oldName), isFalse, reason: 'the old database went before');

      fails = false;
      final again = await run.storage.deleteEverything();
      expect(identical(again, run.storage), isTrue);
      expect(await again.chats.list(), isEmpty);
      expect(await isMigrationComplete((again as PortStorage).backend), isTrue);
    });

    test(
      'a try after the storage was lost goes on to a new store even where the old database '
      'cannot be removed: marked complete, never moved into, and the failure is told after',
      () async {
        final run = await filled();
        var fails = true;
        web_start.openNew = (name, {onBlocked}) async {
          if (fails) throw StateError('no room');
          return defaults.openNew(name, onBlocked: onBlocked);
        };
        await expectLater(run.storage.deleteEverything(), throwsA(isA<StorageLost>()));
        expect(await idbHas(oldName), isFalse, reason: 'the old database went first');
        // The old database turns up again (another window made it) and cannot be removed.
        await seedOld();
        fails = false;
        web_start.removeOld = (name) async => throw StateError('held by a tab');
        await expectLater(
          run.storage.deleteEverything(),
          throwsA(
            isA<StorageEraseFailed>().having(
              (e) => '${e.cause}',
              'cause',
              contains('held by a tab'),
            ),
          ),
        );
        expect(await run.storage.chats.list(), isEmpty);
        expect(await isMigrationComplete((run.storage as PortStorage).backend), isTrue);
        await stop();
        web_start.removeOld = defaults.removeOld;
        var moves = 0;
        web_start.migrateOld =
            ({required legacy, required backend, options = const MigrationOptions()}) {
              moves++;
              return migrateFromSembast(legacy: legacy, backend: backend, options: options);
            };
        final again = await launch();
        expect(
          moves,
          0,
          reason: 'an old database that is left is never moved into a complete store',
        );
        expect(await again.storage.chats.list(), isEmpty);
      },
    );

    test('a store that cannot be marked after the erase is lost too, and closed', () async {
      final run = await filled();
      web_start.markComplete = (_) async => throw StateError('read-only');
      await expectLater(run.storage.deleteEverything(), throwsA(isA<StorageLost>()));
      web_start.markComplete = defaults.markComplete;
      expect(await (await run.storage.deleteEverything()).chats.list(), isEmpty);
    });

    test('a database that turns up again is not moved over the empty one', () async {
      final run = await filled();
      await run.storage.deleteEverything();
      await stop();
      await seedOld();
      var moves = 0;
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) {
            moves++;
            return migrateFromSembast(legacy: legacy, backend: backend, options: options);
          };
      final again = await launch();
      expect(moves, 0);
      expect(await again.storage.chats.list(), isEmpty);
    });
  });

  group('"delete everything" on a launch that ran on the old database', () {
    Future<Run> fallback() async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      web_start.migrateOld = defaults.migrateOld;
      return run;
    }

    test('goes on with an empty new store marked complete: the old database is gone, none is '
        'made again, and the lock is let go', () async {
      final run = await fallback();
      final next = await run.storage.deleteEverything();
      started.add(next);

      expect(identical(next, run.storage), isFalse);
      expect(next.onPorts, isTrue, reason: 'never on a sembast database the next launch skips');
      expect(await idbHas(oldName), isFalse);
      expect(await next.chats.list(), isEmpty);
      expect(await isMigrationComplete((next as PortStorage).backend), isTrue);
      final lease = await MigrationLock.beside(
        oldName,
      ).acquire(timeout: const Duration(seconds: 5));
      await lease.release();

      // The app goes on there: what it writes is what the next launch reads.
      await next.putChat(aChat);
      await stop();
      final again = await launch();
      expect(again.watch.updating, 0);
      expect(again.start.failed, isFalse);
      expect(await chatIds(again.storage), ['after']);
      expect(await idbHas(oldName), isFalse, reason: 'no old database is made');
    });

    test('removes what the move began in the new store', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            // What a move that was cut short left in the new store.
            await backend.call('kv.put', {
              'ns': 'main',
              'key': 'settings',
              'json': {'half': true},
            });
            throw StateError('cut short');
          };
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect((await newStore()).settings, isTrue, reason: 'the move wrote that much');
      final landed = await run.storage.deleteEverything();
      started.add(landed);
      expect(
        await (landed as PortStorage).backend.call('kv.get', {'ns': 'main', 'key': 'settings'}),
        isNull,
      );
      expect((await newStore()).complete, isTrue);
    });

    test('a new store that cannot be made leaves the page on the old database, intact', () async {
      final run = await fallback();
      web_start.openNew = (name, {onBlocked}) async => throw StateError('no room');
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(predicate((e) => '$e'.contains('no room'))),
      );
      expect(await chatIds(run.storage), ['chat-1']);
      expect(await idbHas(oldName), isTrue);
    });

    test('a new store held by a window that does not let go leaves the page on the old database, '
        'intact', () async {
      final run = await fallback();
      web_start.deleteWait = const Duration(milliseconds: 300);
      // The store is there (the move that failed began it), held by a window that does not yield.
      final held = Completer<void>();
      final request = web.window.indexedDB.open(storeName);
      request.onsuccess = ((web.Event _) => held.complete()).toJS;
      await held.future;
      final connection = request.result as web.IDBDatabase;
      holds.add(() async => connection.close());
      await expectLater(run.storage.deleteEverything(), throwsA(isA<TimeoutException>()));
      expect(await chatIds(run.storage), ['chat-1']);
      expect(await idbHas(oldName), isTrue);
      connection.close();
    });

    test(
      'an old database that cannot be removed is told, with the new store to go on with',
      () async {
        final run = await fallback();
        web_start.removeOld = (name) async => throw StateError('held by a tab');
        StorageEraseFailed? failed;
        try {
          await run.storage.deleteEverything();
        } on StorageEraseFailed catch (e) {
          failed = e;
        }
        expect(failed, isNotNull);
        final next = failed!.next;
        started.add(next);
        expect('${failed.cause}', contains('held by a tab'));
        expect(next.onPorts, isTrue);
        expect(
          await isMigrationComplete((next as PortStorage).backend),
          isTrue,
          reason: 'what is left of the old database is never moved into it',
        );
      },
    );
  });

  group('the database taken from under a launch', () {
    test('by another window that deletes the store: the app is told at once, and again after '
        '"Delete everything" made a new one', () async {
      await seedOld();
      final run = await launch();
      final told = <StorageBlocked>[];
      run.start.detached!.listen(told.add);

      await IndexedDbStorage.deleteDatabase(storeName).timeout(const Duration(seconds: 10));
      await until(() => told.isNotEmpty);
      expect(told.single.detail, contains('another window'));

      // A launch that goes on (the person asked to start again) is told the same way of the next.
      final second = await launch();
      final seen = <StorageBlocked>[];
      second.start.detached!.listen(seen.add);
      await second.storage.deleteEverything();
      expect(seen, isEmpty, reason: 'its own erase is not "another window"');
      await IndexedDbStorage.deleteDatabase(storeName).timeout(const Duration(seconds: 10));
      await until(() => seen.isNotEmpty);
      expect(seen.single.detail, contains('another window'));
    });

    test('Try again closes the storage the app is on: after "Delete everything" on a launch that '
        'ran on the old database that is the new store, not the old database the launch began '
        'with', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      // What the app holds: the launch's storage, then the one it goes on with (`DemoDeps.storage`).
      AppStorage current = run.start.storage;
      final retries = <Future<void> Function()>[];
      var restarts = 0;
      final taken = StorageTaken(
        current: () => current,
        show: (problem, retry) async => retries.add(retry),
        restart: () async => restarts++,
      );
      taken.watch(run.start);
      current = await run.storage.deleteEverything();
      expect(identical(current, run.start.storage), isFalse);
      expect(current.onPorts, isTrue);

      // Another window takes the new store from under the app.
      await IndexedDbStorage.deleteDatabase(storeName).timeout(const Duration(seconds: 10));
      await until(() => retries.isNotEmpty);
      // A store the browser took away is detached, not closed: only Try again closes it.
      await expectLater(
        (current as PortStorage).backend.call('kv.get', {'ns': 'main', 'key': 'k'}),
        throwsA(isA<Object>().having((e) => '$e', 'text', isNot(contains('is closed')))),
      );
      await retries.first();
      expect(restarts, 1);
      await expectLater(
        current.backend.call('kv.get', {'ns': 'main', 'key': 'k'}),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('is closed'))),
      );
    });

    test('a launch on the old database is told too', () async {
      await seedOld();
      web_start.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) =>
              throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(run.start.detached, isNotNull);
    });

    test('what another window commits is told to this one as a notice', () async {
      final run = await launch();
      final heard = <StorageNotice>[];
      (run.storage as PortStorage).backend.notices.listen(heard.add);
      final other = await IndexedDbStorage.open(storeName);
      addTearDown(other.close);
      await other.call('kv.put', {'ns': 'main', 'key': 'k', 'json': 1});
      await until(() => heard.isNotEmpty);
      expect(heard.first, const StorageNotice('kv', 'put', key: 'k', namespace: 'main'));
    });
  });

  test('the names: the old database is the name, the new store its stem and "-store"', () {
    final a = web_start.StorageNames('dudko-agent-demo.db');
    expect(a.old, 'dudko-agent-demo.db');
    expect(a.store, 'dudko-agent-demo-store');
    expect(web_start.StorageNames('agent').store, 'agent-store');
    expect(web_start.StorageNames('.hidden').store, '.hidden-store');
    expect(web_start.StorageNames('a.b.db').store, 'a.b-store');
  });
}
