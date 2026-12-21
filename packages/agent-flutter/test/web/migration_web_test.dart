// The move of the old database in a real browser (`flutter test --platform chrome test/web`): the
// sembast_web database the previous release wrote, opened and detached from its tabs, the Web Lock
// around the move, and the move itself onto the storage ports over IndexedDB - interrupted at
// every kind of place and resumed. The tabs here are connections of one page: IndexedDB treats a
// second connection of one page as it treats another tab's. The real tabs are
// `tool/web_migration_tabs.mjs`.

@TestOn('browser')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show openAgentDatabase;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/legacy_idb_web.dart';
import 'package:dudko_agent_flutter/src/store/migration/lock_web.dart'
    show webLocksAvailable, webLockName;
import 'package:dudko_agent_store/ports.dart' show StorageBackend;
import 'package:dudko_agent_store_indexeddb/conformance.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart' show IndexedDbStorage;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast.dart';
import 'package:sembast_web/sembast_web.dart' as sembast_web;
import 'package:web/web.dart' as web;

final _stamp = DateTime.now().microsecondsSinceEpoch;
var _count = 0;

/// A name that no other test of the run uses (IndexedDB outlives a test).
String fresh(String what) => 'mig-$what-$_stamp-${_count++}';

StoreRef<Object, Object?> storeOf(String name) =>
    name == Legacy.main ? StoreRef<Object, Object?>.main() : StoreRef<Object, Object?>(name);

/// The old database as the previous release wrote it: sembast_web through `openAgentDatabase`.
Future<void> seedOld(String name, {int chats = 2}) async {
  final db = await openAgentDatabase(name: name);
  Future<void> put(String store, Object key, Object? value) =>
      storeOf(store).record(key).put(db, value);
  for (var i = 0; i < chats; i++) {
    await put('chats', 'chat-$i', {
      'id': 'chat-$i',
      'title': 'Chat $i',
      'createdAt': 1000 + i,
      'updatedAt': 2000 + i,
      'totalUsage': {'inputTokens': 5, 'outputTokens': 7},
      'messages': [
        {'id': 'msg-0', 'role': 'user', 'content': 'hello $i', 'startedAt': 1000 + i},
        {'id': 'msg-1', 'role': 'assistant', 'content': 'hi there $i', 'startedAt': 1001 + i},
      ],
    });
    await put('memory', 'chat-$i', {
      'messages': [
        {'role': 'user', 'content': 'hello $i', 'ts': 1000 + i},
      ],
    });
  }
  await put('skills', 'notes', {'name': 'notes', 'description': 'Keep notes', 'content': 'Write.'});
  await put('runs', 'run-1', {
    'runId': 'run-1',
    'startedAt': 10,
    'status': 'executing',
    'goal': 'g',
    'sessionId': 'chat-0',
    'remaining': [
      {'id': 's1', 'description': 'One'},
    ],
  });
  await put('files', 'workspace:/notes.txt', {
    'path': '/notes.txt',
    'content': 'a note',
    'encoding': 'utf8',
    'mimeType': 'text/plain',
    'size': 6,
    'updatedAt': 555,
  });
  await put('files', 'workspace:/data.bin', {
    'path': '/data.bin',
    'content': base64Encode([for (var i = 0; i < 70000; i++) (i * 31 + 1) & 255]),
    'encoding': 'base64',
    'mimeType': 'application/octet-stream',
    'size': 70000,
    'updatedAt': 556,
  });
  await put('memory_facts', 'fact-1', {'id': 'fact-1', 'text': 'Likes tea', 'at': 5, 'by': 'user'});
  await put('search_vectors', 'model', 'embed-1');
  await put('search_vectors', 'v:aaa', base64Encode([0, 0, 128, 63, 0, 0, 0, 64]));
  await put('_main', 'settings', {'theme': 'dark', 'language': 'en'});
  await put('_main', 'consent', {'at': 9, 'version': 1});
  await put('extra', 'k', {'x': 1});
  await db.close();
}

/// What is in IndexedDB for [name], raw: its version, sembast's revision and the number of entries
/// - the three things any write to the database moves. Null when there is no such database.
Future<({int version, Object? revision, int entries})?> rawState(String name) async {
  final found = await web.window.indexedDB.databases().toDart;
  if (!found.toDart.any((d) => d.name == name)) return null;
  final done = Completer<({int version, Object? revision, int entries})?>();
  final request = web.window.indexedDB.open(name);
  request.onerror = ((web.Event _) => done.complete(null)).toJS;
  request.onsuccess = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    if (!db.objectStoreNames.contains('info') || !db.objectStoreNames.contains('entry')) {
      db.close();
      done.complete((version: db.version, revision: null, entries: 0));
      return;
    }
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

Future<bool> idbHas(String name) async {
  final found = await web.window.indexedDB.databases().toDart;
  return found.toDart.any((d) => d.name == name);
}

/// The ports' store the move writes to: the contract's store with a clock that stands still (so two
/// runs of one move are comparable) behind the `StorageBackend` the engine takes.
class Store implements StorageBackend {
  Store._(this._inner);
  final ConformanceStore _inner;

  static Future<Store> open(String name) async =>
      Store._(await ConformanceStore.open(name, fresh: false));

  /// How many calls were made, and the call (1-based) that fails: null for none.
  int calls = 0;
  int? failAt;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    calls++;
    if (failAt != null && calls == failAt) throw StateError('injected failure at call $calls');
    return _inner.call(op, args);
  }

  @override
  Stream<Never> get notices => const Stream.empty();

  @override
  Future<void> close() => _inner.close();

  /// Every row of every table, without what a run's history changes (`changeSeq`, `updatedAt`).
  Future<String> dump() async {
    final d = await _inner.call('conformance.dump', {}) as Map<String, Object?>;
    Object? strip(Object? v) {
      if (v is Map) {
        return {
          for (final e in v.entries)
            if (e.key != 'changeSeq' && e.key != 'updatedAt') e.key: strip(e.value),
        };
      }
      if (v is List) return [for (final e in v) strip(e)];
      return v;
    }

    return jsonEncode(strip(d['tables']));
  }
}

Future<Map<String, Object?>> locks() async {
  final q = await web.window.navigator.locks.query().toDart;
  return {
    'held': [for (final l in q.held.toDart) l.name],
    'pending': [for (final l in q.pending.toDart) l.name],
  };
}

Future<void> pause([int ms = 150]) => Future<void>.delayed(Duration(milliseconds: ms));

/// Runs [body] on a browser that has no `indexedDB.databases()` (Firefox before 126, the ESR 115):
/// the method is hidden on the page's `indexedDB` object, and let back after. What [body] does not
/// need to look at IndexedDB by name has to be done before or after (the helpers above use it).
Future<T> withoutDatabasesList<T>(Future<T> Function() body) async {
  final factory = web.window.indexedDB as JSObject;
  final object = globalContext.getProperty<JSObject>('Object'.toJS);
  final hide = JSObject()
    ..['value'] = null
    ..['configurable'] = true.toJS;
  object.callMethod('defineProperty'.toJS, factory, 'databases'.toJS, hide);
  try {
    expect(factory['databases'], isNull);
    return await body();
  } finally {
    globalContext
        .getProperty<JSObject>('Reflect'.toJS)
        .callMethod('deleteProperty'.toJS, factory, 'databases'.toJS);
  }
}

/// Another window holding the move's lock, as a window of the app does: a raw Web Lock of the
/// lock's name (the in-isolate queue of this page knows nothing of it, so only the browser's lock
/// stands between it and a `MigrationLock`). The function it returns lets the lock go.
Future<Future<void> Function()> otherWindowHolds(String path) async {
  final held = Completer<void>();
  final free = Completer<void>();
  JSAny? granted(web.Lock? lock) {
    held.complete();
    return free.future.toJS;
  }

  final settled = web.window.navigator.locks
      .request(webLockName(path), web.LockOptions(mode: 'exclusive'), granted.toJS)
      .toDart;
  await held.future;
  return () async {
    free.complete();
    await settled;
  };
}

void main() {
  group('the old database is looked for, and made by nobody', () {
    test('absent: not there, not made by the question, not made by the open', () async {
      final name = fresh('absent');
      expect(await legacyExists(name), isFalse);
      expect(await idbHas(name), isFalse, reason: 'sembast\'s own check would have made it');
      await expectLater(openLegacyDatabase(name), throwsA(anything));
      expect(await idbHas(name), isFalse);
    });

    test('a database that goes between the look and sembast\'s own is not made either', () async {
      final name = fresh('gone');
      final look = lookBeforeOpening;
      lookBeforeOpening = (_) async => true;
      addTearDown(() => lookBeforeOpening = look);
      await expectLater(openLegacyDatabase(name), throwsA(anything));
      expect(await idbHas(name), isFalse);
    });

    test('there: found, and as it was', () async {
      final name = fresh('there');
      await seedOld(name);
      final before = await rawState(name);
      expect(await legacyExists(name), isTrue);
      expect(await rawState(name), before);
      expect(before!.version, sembastIdbVersion);
    });

    test('an IndexedDB database that is not sembast\'s is not it, and is left alone', () async {
      final name = fresh('other');
      final made = Completer<void>();
      final request = web.window.indexedDB.open(name, 1);
      request.onupgradeneeded = ((web.Event _) {
        (request.result as web.IDBDatabase).createObjectStore('something');
      }).toJS;
      request.onsuccess = ((web.Event _) {
        (request.result as web.IDBDatabase).close();
        made.complete();
      }).toJS;
      await made.future;
      expect(await legacyExists(name), isFalse);
      expect((await rawState(name))!.version, 1, reason: 'asking made nothing of it');
    });

    test('a database with sembast\'s stores and nothing of sembast\'s in them is not it', () async {
      final name = fresh('empty');
      final made = Completer<void>();
      final request = web.window.indexedDB.open(name, 1);
      request.onupgradeneeded = ((web.Event _) {
        final db = request.result as web.IDBDatabase;
        db.createObjectStore('info');
        db.createObjectStore('entry', web.IDBObjectStoreParameters(autoIncrement: true));
      }).toJS;
      request.onsuccess = ((web.Event _) {
        (request.result as web.IDBDatabase).close();
        made.complete();
      }).toJS;
      await made.future;
      expect(await legacyExists(name), isFalse);
    });
  });

  group('a browser with no list of databases (Firefox before 126)', () {
    // `indexedDB.databases()` is missing there. The old database is looked for by opening it, so
    // the answer never depends on the list: "no list" must never read as "no old database" (a fresh
    // install, marked complete) or as "nothing to move".
    test('the old database is found when it is there and not made when it is not', () async {
      final there = fresh('nolist-there');
      final absent = fresh('nolist-absent');
      await seedOld(there, chats: 3);
      final before = await rawState(there);
      await withoutDatabasesList(() async {
        expect(await legacyExists(there), isTrue);
        expect(await legacyExists(absent), isFalse);
        await expectLater(openLegacyDatabase(absent), throwsA(anything));
        final legacy = await openLegacyDatabase(there);
        try {
          final chats = await storeOf('chats').count(legacy);
          expect(chats, 3);
        } finally {
          await legacy.close();
        }
      });
      expect(await idbHas(absent), isFalse, reason: 'looking made nothing');
      final after = await rawState(there);
      expect(after!.revision, before!.revision);
      expect(after.entries, before.entries);
    });

    test('the move is made, and a second look finds it done', () async {
      final oldName = fresh('nolist-old');
      final newName = fresh('nolist-new');
      await seedOld(oldName, chats: 4);
      final store = await IndexedDbStorage.open(newName, broadcast: false);
      addTearDown(store.close);
      await withoutDatabasesList(() async {
        // The move takes its own lock (the browser's Web Lock), as the app's does.
        expect(await legacyExists(oldName), isTrue);
        final legacy = await openLegacyDatabase(oldName);
        final report = await migrateFromSembast(legacy: legacy, backend: store);
        await legacy.close();
        expect(report.ok, isTrue, reason: '$report');
        final status = await migrationStatus(store, legacyPath: oldName);
        expect(status.complete, isTrue);
        expect(status.legacyChanged, isFalse, reason: '${status.note}');
        expect(status.note, isNull);
      });
      final list = await store.call('chats.list', {}) as Map;
      expect((list['items'] as List), hasLength(4));
    });

    test('and when the old database is gone the status says so, never an error', () async {
      final oldName = fresh('nolist-gone');
      final store = await Store.open(fresh('nolist-gone-new'));
      addTearDown(store.close);
      await withoutDatabasesList(() async {
        final status = await migrationStatus(store, legacyPath: oldName);
        expect(status.complete, isFalse);
        expect(await legacyExists(oldName), isFalse);
      });
      expect(await idbHas(oldName), isFalse);
    });
  });

  group('the old database is opened for reading, at a version of its own', () {
    test('what the previous release wrote is what is read', () async {
      final name = fresh('read');
      await seedOld(name, chats: 3);
      final db = await openLegacyDatabase(name);
      addTearDown(db.close);
      expect(await storeOf('chats').count(db), 3);
      expect(await storeOf('files').count(db), 2);
      final chat = await storeOf('chats').record('chat-2').get(db) as Map;
      expect(chat['title'], 'Chat 2');
      expect((chat['messages'] as List), hasLength(2));
      expect(await storeOf('_main').record('consent').get(db), {'at': 9, 'version': 1});
    });

    test('the open raises the version from sembast_web\'s 2 to 3 and keeps the stores', () async {
      final name = fresh('version');
      await seedOld(name);
      expect((await rawState(name))!.version, sembastIdbVersion);
      final db = await openLegacyDatabase(name);
      await db.close();
      final after = await rawState(name);
      expect(after!.version, fencedIdbVersion);
      expect(after.entries, greaterThan(0));
    });

    test('a write is refused, and nothing of it reaches IndexedDB', () async {
      final name = fresh('write');
      await seedOld(name);
      final db = await openLegacyDatabase(name);
      final before = await rawState(name);
      await expectLater(storeOf('chats').record('new').put(db, {'x': 1}), throwsA(anything));
      await expectLater(storeOf('chats').record('chat-0').delete(db), throwsA(anything));
      await expectLater(storeOf('chats').drop(db), throwsA(anything));
      await db.close();
      final after = await rawState(name);
      expect(after!.revision, before!.revision);
      expect(after.entries, before.entries);
    });

    test('sembast_web\'s own read-only mode writes through (why the guard is there)', () async {
      // The canary: if this ever fails, sembast_web has fixed it and the guard in
      // `legacy_idb_web.dart` is a second line of defence, no longer the only one.
      final name = fresh('canary');
      await seedOld(name);
      final before = await rawState(name);
      final db = await sembast_web.databaseFactoryWeb.openDatabase(
        name,
        mode: DatabaseMode.readOnly,
      );
      await expectLater(storeOf('chats').record('new').put(db, {'x': 1}), throwsA(anything));
      await db.close();
      final after = await rawState(name);
      expect(after!.entries, before!.entries + 1, reason: 'the write was refused, and kept');
    });
  });

  group('the tabs of the previous release', () {
    test('a tab that does not yield holds the open back, and its writes are read', () async {
      final name = fresh('barrier');
      await seedOld(name);
      // The previous release's tab: sembast_web open, as `openAgentDatabase` opens it.
      final old = await openAgentDatabase(name: name);
      var blocked = 0;
      Database? opened;
      final opening = openLegacyDatabase(name, onBlocked: () => blocked++).then((d) => opened = d);
      await pause(400);
      expect(blocked, 1, reason: 'told that it waits');
      expect(opened, isNull, reason: 'sembast_web does not close its connection when asked');
      // It keeps writing meanwhile: IndexedDB lets it, and the move must see it.
      await storeOf('chats').record('late').put(old, {'id': 'late', 'title': 'Late'});
      await pause(100);
      expect(opened, isNull);
      await old.close();
      final db = await opening;
      addTearDown(db.close);
      expect(blocked, 1);
      expect(await storeOf('chats').record('late').get(db), isNotNull);
      expect(await storeOf('chats').count(db), 3);
    });

    test('and the previous release cannot open it afterwards (it asks for version 2)', () async {
      final name = fresh('after');
      await seedOld(name);
      final db = await openLegacyDatabase(name);
      await db.close();
      await expectLater(
        openAgentDatabase(name: name),
        throwsA(predicate((e) => '$e'.contains('VersionError'), 'a VersionError')),
      );
      // Nothing of it was written.
      expect((await rawState(name))!.version, fencedIdbVersion);
    });

    test('the connection of the move gives way to a delete: nobody waits for it', () async {
      final name = fresh('delete');
      await seedOld(name);
      final db = await openLegacyDatabase(name);
      addTearDown(db.close);
      final gone = Completer<String>();
      final request = web.window.indexedDB.deleteDatabase(name);
      request.onsuccess = ((web.Event _) => gone.complete('deleted')).toJS;
      request.onblocked = ((web.Event _) => gone.complete('blocked')).toJS;
      request.onerror = ((web.Event _) => gone.complete('error')).toJS;
      expect(await gone.future.timeout(const Duration(seconds: 10)), 'deleted');
      expect(await idbHas(name), isFalse);
    });
  });

  group('the lock', () {
    test('one at a time, in order, and the browser says which is held', () async {
      final path = fresh('lock');
      final lock = MigrationLock.beside(path);
      final first = await lock.acquire();
      final order = <String>[];
      final second = lock.acquire().then((l) {
        order.add('second');
        return l;
      });
      await pause(200);
      expect(order, isEmpty);
      final seen = await locks();
      expect(seen['held'], contains('dudko-agent:migrate:$path'));
      order.add('first released');
      await first.release();
      final lease = await second;
      expect(order, ['first released', 'second']);
      await lease.release();
      expect((await locks())['held'], isNot(contains('dudko-agent:migrate:$path')));
    });

    test('two locks of one path are one lock (two windows)', () async {
      final path = fresh('lock2');
      final a = await MigrationLock.beside(path).acquire();
      // Another object, another queue of this isolate: only the browser's lock keeps them apart.
      await expectLater(
        MigrationLock.beside(path).acquire(timeout: const Duration(milliseconds: 200)),
        throwsA(isA<TimeoutException>()),
      );
      await a.release();
      await (await MigrationLock.beside(
        path,
      ).acquire(timeout: const Duration(seconds: 5))).release();
    });

    test(
      'a lock another window holds is waited for in the browser, and taken when it is let go',
      () async {
        final path = fresh('lock6');
        final letGo = await otherWindowHolds(path);
        MigrationLease? lease;
        final waiting = MigrationLock.beside(path).acquire().then((l) => lease = l);
        await pause(300);
        expect(lease, isNull);
        expect((await locks())['pending'], contains(webLockName(path)));
        await letGo();
        await waiting;
        expect(lease, isNotNull);
        expect((await locks())['held'], contains(webLockName(path)));
        await lease!.release();
      },
    );

    test('a wait for another window\'s lock ends at its time, and leaves nothing queued', () async {
      final path = fresh('lock7');
      final letGo = await otherWindowHolds(path);
      await expectLater(
        MigrationLock.beside(path).acquire(timeout: const Duration(milliseconds: 250)),
        throwsA(isA<TimeoutException>()),
      );
      expect((await locks())['pending'], isNot(contains(webLockName(path))));
      await letGo();
      await pause(100);
      // Nobody is queued behind the window that let go: the lock is free at once.
      expect((await locks())['held'], isNot(contains(webLockName(path))));
      final next = await MigrationLock.beside(path).acquire(timeout: const Duration(seconds: 5));
      await next.release();
    });

    test('a waiter that gave up leaves nothing queued, and is never given the lock', () async {
      final path = fresh('lock3');
      final holder = await MigrationLock.beside(path).acquire();
      await expectLater(
        MigrationLock.beside(path).acquire(timeout: const Duration(milliseconds: 100)),
        throwsA(isA<TimeoutException>()),
      );
      expect((await locks())['pending'], isNot(contains('dudko-agent:migrate:$path')));
      await holder.release();
      await pause(100);
      expect((await locks())['held'], isNot(contains('dudko-agent:migrate:$path')));
    });

    test('other databases have other locks, and releasing twice is harmless', () async {
      final a = await MigrationLock.beside(fresh('lock4a')).acquire();
      final b = await MigrationLock.beside(
        fresh('lock4b'),
      ).acquire(timeout: const Duration(milliseconds: 200));
      await a.release();
      await a.release();
      await b.release();
    });

    test('without Web Locks the move is not made (and not made without a lock)', () async {
      final navigator = web.window.navigator as JSObject;
      final object = globalContext.getProperty<JSObject>('Object'.toJS);
      final descriptor = JSObject()
        ..['value'] = null
        ..['configurable'] = true.toJS;
      object.callMethod('defineProperty'.toJS, navigator, 'locks'.toJS, descriptor);
      try {
        await expectLater(
          MigrationLock.beside(fresh('lock5')).acquire(),
          throwsA(isA<UnsupportedError>()),
        );
        // And the queue of this isolate is not left holding it.
        await expectLater(
          MigrationLock.beside(fresh('lock5')).acquire(),
          throwsA(isA<UnsupportedError>()),
        );
      } finally {
        (globalContext.getProperty<JSObject>(
          'Reflect'.toJS,
        )).callMethod('deleteProperty'.toJS, navigator, 'locks'.toJS);
      }
      expect(webLocksAvailable(), isTrue);
    });
  });

  group('the move, in a browser', () {
    test(
      'every store is moved onto IndexedDB through the ports, and the old one is not changed',
      () async {
        final oldName = fresh('moveold');
        final newName = fresh('movenew');
        await seedOld(oldName, chats: 3);
        final store = await IndexedDbStorage.open(newName, broadcast: false);
        addTearDown(store.close);
        final legacy = await openLegacyDatabase(oldName);
        final shut = await rawState(oldName);
        final report = await migrateFromSembast(legacy: legacy, backend: store);
        await legacy.close();
        expect(report.ok, isTrue, reason: '$report');
        expect(await isMigrationComplete(store), isTrue);
        final head = await store.call('chats.get', {'id': 'chat-1'}) as Map;
        expect(head['title'], 'Chat 1');
        expect(head['contentAt'], 2001);
        final messages = await store.call('messages.list', {'chatId': 'chat-1'}) as Map;
        expect(
          [for (final m in messages['items'] as List) (m as Map)['msgId']],
          ['msg-0', 'msg-1'],
        );
        final files = await store.call('files.list', {'ns': 'workspace'}) as Map;
        expect((files['items'] as List), hasLength(2));
        // Nothing was written to the old database by moving it (it was raised to version 3 first).
        final after = await rawState(oldName);
        expect(after!.version, fencedIdbVersion);
        expect(after.revision, shut!.revision);
        expect(after.entries, shut.entries);
        // A second call is a call on a complete move: nothing more is moved.
        final again = await openLegacyDatabase(oldName);
        final second = await migrateFromSembast(legacy: again, backend: store);
        await again.close();
        expect(second.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
        expect(second.legacyChanged, isFalse);
      },
    );

    test('a move cut short anywhere is the same move when it is resumed', () async {
      final oldName = fresh('resumeold');
      await seedOld(oldName, chats: 12);
      Future<Store> target(String what) async => Store.open(fresh(what));
      const options = MigrationOptions(checkpointRecords: 3);

      final straight = await target('straight');
      final legacy = await openLegacyDatabase(oldName);
      expect(
        (await migrateFromSembast(legacy: legacy, backend: straight, options: options)).ok,
        isTrue,
      );
      await legacy.close();
      final wanted = await straight.dump();
      final total = straight.calls;
      expect(total, greaterThan(40));

      var cut = 0;
      for (final at in [2, 7, total ~/ 5, total ~/ 3, total ~/ 2, total * 3 ~/ 4, total - 2]) {
        final store = await target('resumed');
        store.failAt = at;
        final first = await openLegacyDatabase(oldName);
        Object? failure;
        try {
          await migrateFromSembast(legacy: first, backend: store, options: options);
        } catch (e) {
          failure = e;
        }
        await first.close();
        if (failure != null) {
          cut++;
          expect(await isMigrationComplete(store), isFalse, reason: 'cut at call $at');
        }
        store.failAt = null;
        final second = await openLegacyDatabase(oldName);
        final report = await migrateFromSembast(legacy: second, backend: store, options: options);
        await second.close();
        expect(report.ok, isTrue, reason: 'resumed after a cut at call $at: $report');
        expect(
          report.stores.fold<int>(0, (n, s) => n + s.rewritten),
          0,
          reason: 'what was saved as moved is moved: nothing to write again (cut at call $at)',
        );
        expect(await isMigrationComplete(store), isTrue);
        expect(await store.dump(), wanted, reason: 'resumed after a cut at call $at');
      }
      expect(cut, greaterThanOrEqualTo(6), reason: 'the cuts must really have cut something');
    });

    test('two windows start the move together: one moves, the other finds it done', () async {
      final oldName = fresh('twoold');
      final newName = fresh('twonew');
      await seedOld(oldName, chats: 8);
      Future<MigrationReport> window() async {
        // Each window has its own store object, and takes the lock as the app does: first the lock
        // (the move's), then the old database, then the move under the lock it holds.
        final store = await IndexedDbStorage.open(newName, broadcast: false);
        try {
          final lease = await MigrationLock.beside(oldName).acquire();
          try {
            final legacy = await openLegacyDatabase(oldName);
            try {
              return await migrateFromSembast(
                legacy: legacy,
                backend: store,
                options: MigrationOptions(
                  lock: MigrationLock.inIsolate('held:$oldName'),
                  checkpointRecords: 2,
                ),
              );
            } finally {
              await legacy.close();
            }
          } finally {
            await lease.release();
          }
        } finally {
          await store.close();
        }
      }

      final reports = await Future.wait([window(), window(), window()]);
      expect(reports.every((r) => r.ok), isTrue);
      final moved = reports
          .where((r) => r.stores.any((s) => s.outcome == StoreOutcome.migrated))
          .length;
      expect(moved, 1, reason: 'exactly one window did the move: $reports');
      final check = await IndexedDbStorage.open(newName, broadcast: false);
      addTearDown(check.close);
      expect(await isMigrationComplete(check), isTrue);
      final list = await check.call('chats.list', {}) as Map;
      expect((list['items'] as List), hasLength(8));
    });

    test('where the old database stands: found, unchanged, gone', () async {
      final oldName = fresh('statusold');
      await seedOld(oldName);
      final store = await Store.open(fresh('status'));
      addTearDown(store.close);
      final legacy = await openLegacyDatabase(oldName);
      await migrateFromSembast(legacy: legacy, backend: store);
      await legacy.close();
      final same = await migrationStatus(store, legacyPath: oldName);
      expect(same.complete, isTrue);
      expect(same.legacyChanged, isFalse, reason: '${same.note}');
      expect(
        same.note,
        isNull,
        reason: 'the old database is there, and it is the one that was moved',
      );
      // Another database under the old one's name (what a window of the previous release would have
      // written had it been let in): told, never moved over the new store.
      await sembast_web.databaseFactoryWeb.deleteDatabase(oldName);
      final other = await sembast_web.databaseFactoryWeb.openDatabase(oldName);
      await storeOf(
        'chats',
      ).record('stranger').put(other, {'id': 'stranger', 'title': 'Not moved'});
      await other.close();
      final changed = await migrationStatus(store, legacyPath: oldName);
      expect(changed.complete, isTrue);
      expect(changed.legacyChanged, isTrue);
      expect(changed.note, contains('changed after the migration was completed'));
      // Removed: told, never an error.
      await sembast_web.databaseFactoryWeb.deleteDatabase(oldName);
      final gone = await migrationStatus(store, legacyPath: oldName);
      expect(gone.complete, isTrue);
      expect(gone.note, contains('no old database'));
    });
  });
}
