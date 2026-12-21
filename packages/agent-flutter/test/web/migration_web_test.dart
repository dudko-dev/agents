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

import 'fixtures/old_database.dart';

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

/// A database made raw, at IndexedDB version 1: [stores] maps a store's name to its rows (a null
/// key for the rows of a store with generated keys; `entry` has them, as sembast's does).
Future<void> rawMake(String name, Map<String, List<(Object?, Object?)>> stores) async {
  final made = Completer<void>();
  final request = web.window.indexedDB.open(name, 1);
  request.onupgradeneeded = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    for (final MapEntry(key: store, value: rows) in stores.entries) {
      final os = db.createObjectStore(
        store,
        web.IDBObjectStoreParameters(autoIncrement: store == 'entry'),
      );
      for (final (key, value) in rows) {
        if (key == null) {
          os.put(value.jsify());
        } else {
          os.put(value.jsify(), key.jsify());
        }
      }
    }
  }).toJS;
  request.onsuccess = ((web.Event _) {
    (request.result as web.IDBDatabase).close();
    made.complete();
  }).toJS;
  await made.future;
}

/// Runs [body] with a change to the browser's own objects, as JavaScript: [patch] is the body of a
/// function that makes it and returns a function that puts it back.
Future<T> withPatch<T>(String patch, Future<T> Function() body) async {
  final restore = globalContext.callMethod<JSFunction>('eval'.toJS, '(() => { $patch })()'.toJS);
  try {
    return await body();
  } finally {
    restore.callAsFunction();
  }
}

/// A read of the old database's meta record that fails (a request that says `error`).
const readFails = '''
  const proto = IDBObjectStore.prototype; const original = proto.get;
  proto.get = function () {
    const request = {};
    queueMicrotask(() => request.onerror && request.onerror({ preventDefault() {} }));
    return request;
  };
  return () => { proto.get = original; };
''';

/// A read that never answers and a transaction that is aborted under it (the browser gave the
/// storage up, a quota, a crash): only the transaction's own `abort` tells.
const readAborted = '''
  const proto = IDBObjectStore.prototype; const get = proto.get; const count = proto.count;
  proto.get = function () { const tx = this.transaction; queueMicrotask(() => tx.abort()); return {}; };
  proto.count = function () { return {}; };
  return () => { proto.get = get; proto.count = count; };
''';

/// A database that cannot start a transaction (it is closing, its stores are gone).
const transactionThrows = '''
  const proto = IDBDatabase.prototype; const original = proto.transaction;
  proto.transaction = function () { throw new DOMException('the database is closing', 'InvalidStateError'); };
  return () => { proto.transaction = original; };
''';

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

    test('a database with no object store at all holds nothing: it is not there', () async {
      final name = fresh('nostores');
      await rawMake(name, {});
      expect(await legacyExists(name), isFalse);
    });

    test(
      'sembast\'s stores with neither a meta record nor an entry hold nothing: not there',
      () async {
        final name = fresh('empty');
        await rawMake(name, {'info': [], 'entry': []});
        expect(await legacyExists(name), isFalse);
      },
    );

    test('and with a real meta record they are there, whatever else is in them', () async {
      final name = fresh('meta-only');
      await rawMake(name, {
        'info': [
          ('meta', {'version': 1, 'sembast': 1}),
        ],
        'entry': [],
      });
      expect(await legacyExists(name), isTrue);
    });
  });

  group('a look that cannot be finished is an error, never "not there"', () {
    // "Not there" is a fresh install: the new store is marked complete and the old data is never
    // moved. So only what is shown to hold nothing is "not there"; the rest is told, and the start
    // shows its screen with Try again.
    Future<void> isUnreadable(String name, {String? why}) => expectLater(
      legacyExists(name).timeout(const Duration(seconds: 5)),
      throwsA(
        isA<StateError>().having(
          (e) => e.message,
          'message',
          allOf(contains(name), contains(why ?? '')),
        ),
      ),
    );

    test('object stores that are not sembast\'s', () async {
      final name = fresh('other');
      await rawMake(name, {'something': []});
      await isUnreadable(name, why: "not sembast's");
      expect((await rawState(name))!.version, 1, reason: 'asking made nothing of it');
    });

    test('one of sembast\'s two stores and not the other', () async {
      final name = fresh('half');
      await rawMake(name, {
        'info': [
          ('meta', {'version': 1, 'sembast': 1}),
        ],
      });
      await isUnreadable(name, why: "not sembast's");
      final other = fresh('half-entry');
      await rawMake(other, {'entry': []});
      await isUnreadable(other, why: "not sembast's");
    });

    test('a meta record that does not say sembast: a number', () async {
      for (final (label, meta) in [
        ('text', {'version': 1, 'sembast': 'one'}),
        ('missing', {'version': 1}),
        ('not a map', 'sembast'),
        ('null field', {'sembast': null}),
      ]) {
        final name = fresh('meta-$label'.replaceAll(' ', '-'));
        await rawMake(name, {
          'info': [('meta', meta)],
          'entry': [],
        });
        await isUnreadable(name);
      }
    });

    test('entries and no meta record', () async {
      final name = fresh('no-meta');
      await rawMake(name, {
        'info': [('revision', 3)],
        'entry': [
          (
            null,
            {
              'store': 'chats',
              'key': 'c1',
              'value': {'id': 'c1'},
            },
          ),
        ],
      });
      await isUnreadable(name);
    });

    test('a read that fails', () async {
      final name = fresh('read-fails');
      await seedOld(name);
      await withPatch(readFails, () => isUnreadable(name));
      await withPatch(
        readFails,
        () => expectLater(openLegacyDatabase(name), throwsA(isA<StateError>())),
      );
      expect(
        (await rawState(name))!.version,
        sembastIdbVersion,
        reason: 'nothing was opened for it',
      );
      expect(await legacyExists(name), isTrue, reason: 'and once it reads, it is there');
    });

    test('a read that fails where there is a meta record and nothing else', () async {
      // Without the request's own error the answer would be "no entries, so nothing there".
      final name = fresh('read-fails-empty');
      await rawMake(name, {
        'info': [
          ('meta', {'version': 1, 'sembast': 1}),
        ],
        'entry': [],
      });
      expect(await legacyExists(name), isTrue);
      await withPatch(readFails, () => isUnreadable(name));
    });

    test('a transaction that reports an error of its own', () async {
      final name = fresh('tx-error');
      await seedOld(name);
      await withPatch('''
        const proto = IDBDatabase.prototype; const original = proto.transaction;
        proto.transaction = function (...args) {
          const tx = original.apply(this, args);
          queueMicrotask(() => tx.onerror && tx.onerror({ preventDefault() {} }));
          return tx;
        };
        return () => { proto.transaction = original; };
        ''', () => isUnreadable(name));
      expect(await legacyExists(name), isTrue);
    });

    test('a count that answers with something that is not a number', () async {
      final name = fresh('count-garbage');
      await rawMake(name, {'info': [], 'entry': []});
      expect(await legacyExists(name), isFalse, reason: 'as it is: sembast\'s stores, empty');
      await withPatch('''
        const proto = IDBObjectStore.prototype; const original = proto.count;
        proto.count = function () { return { result: 'not a number' }; };
        return () => { proto.count = original; };
        ''', () => isUnreadable(name));
    });

    test('a look that failed leaves nothing open: the database can be deleted at once', () async {
      final name = fresh('left-open');
      await seedOld(name);
      await withPatch(readFails, () => isUnreadable(name));
      await deleteFenced(name, blockedFor: const Duration(seconds: 2));
      expect(await idbHas(name), isFalse);
    });

    test('a delete that the browser refuses is told, and the database is as it was', () async {
      final name = fresh('delete-refused');
      await seedOld(name);
      await withPatch('''
        const proto = IDBFactory.prototype; const original = proto.deleteDatabase;
        proto.deleteDatabase = function () {
          const request = {};
          queueMicrotask(() => request.onerror && request.onerror({}));
          return request;
        };
        return () => { proto.deleteDatabase = original; };
        ''', () => expectLater(deleteFenced(name), throwsA(isA<StateError>())));
      expect(await idbHas(name), isTrue);
    });

    test('a count that fails', () async {
      final name = fresh('count-fails');
      await seedOld(name);
      await withPatch('''
        const proto = IDBObjectStore.prototype; const original = proto.count;
        proto.count = function () {
          const request = {};
          queueMicrotask(() => request.onerror && request.onerror({ preventDefault() {} }));
          return request;
        };
        return () => { proto.count = original; };
        ''', () => isUnreadable(name));
      expect(await legacyExists(name), isTrue);
    });

    test(
      'a transaction that is aborted: the look does not wait for an answer that is not coming',
      () async {
        final name = fresh('aborted');
        await seedOld(name);
        await withPatch(readAborted, () => isUnreadable(name));
        expect(await legacyExists(name), isTrue);
      },
    );

    test('a transaction that cannot be started', () async {
      final name = fresh('throws');
      await seedOld(name);
      await withPatch(transactionThrows, () => isUnreadable(name));
      expect(await legacyExists(name), isTrue);
    });

    test(
      'a browser that refuses the open is an error too, and the look is not left open',
      () async {
        final name = fresh('refused');
        await withPatch('''
        const proto = IDBFactory.prototype; const original = proto.open;
        proto.open = function () {
          const request = {};
          queueMicrotask(() => request.onerror && request.onerror({ preventDefault() {} }));
          return request;
        };
        return () => { proto.open = original; };
        ''', () => isUnreadable(name));
      },
    );
  });

  group('startMove: the lock, then the look, then the open', () {
    test('the lock first: while another window holds it nothing is looked at or opened', () async {
      final name = fresh('order');
      await seedOld(name);
      final release = await otherWindowHolds(name);
      var looks = 0;
      final look = lookBeforeOpening;
      lookBeforeOpening = (n) {
        looks++;
        return look(n);
      };
      addTearDown(() => lookBeforeOpening = look);
      await expectLater(
        startMove(name, lockTimeout: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
      expect(looks, 0, reason: 'no look without the lock');
      expect((await rawState(name))!.version, sembastIdbVersion, reason: 'no open without it');
      await release();
      final start = await startMove(name, lockTimeout: const Duration(seconds: 5));
      addTearDown(start.release);
      expect(start.found, isTrue);
      expect(looks, 1);
      expect((await rawState(name))!.version, fencedIdbVersion);
      expect(await storeOf('chats').count(start.database!), 2);
    });

    test(
      'the look under the lock: a database that was gone while the window waited is not there',
      () async {
        final name = fresh('gone-while-waiting');
        await seedOld(name);
        final release = await otherWindowHolds(name);
        final starting = startMove(name);
        await pause(200);
        await deleteLegacyDatabase(name);
        await release();
        final start = await starting;
        addTearDown(start.release);
        expect(start.found, isFalse);
        expect(start.database, isNull);
        expect(await idbHas(name), isFalse, reason: 'nothing was made');
      },
    );

    test(
      'where there is no old database the lock is still held: nobody else starts a move',
      () async {
        final name = fresh('none');
        final start = await startMove(name);
        expect(start.found, isFalse);
        await expectLater(
          MigrationLock.beside(name).acquire(timeout: const Duration(milliseconds: 300)),
          throwsA(isA<TimeoutException>()),
        );
        await start.release();
        await (await MigrationLock.beside(
          name,
        ).acquire(timeout: const Duration(seconds: 5))).release();
      },
    );

    test('let go twice is let go once, and the database is closed', () async {
      final name = fresh('release');
      await seedOld(name);
      final start = await startMove(name, writable: true);
      await start.release();
      await start.release();
      await (await MigrationLock.beside(
        name,
      ).acquire(timeout: const Duration(seconds: 5))).release();
      await deleteFenced(name, blockedFor: const Duration(seconds: 2));
      expect(await idbHas(name), isFalse, reason: 'a connection left open would have held it');
    });

    test('a look that fails lets go of the lock before the error is told', () async {
      final name = fresh('look-fails');
      await seedOld(name);
      await withPatch(readFails, () => expectLater(startMove(name), throwsA(isA<StateError>())));
      await (await MigrationLock.beside(
        name,
      ).acquire(timeout: const Duration(seconds: 2))).release();
    });

    test('an open that fails lets go of the lock too', () async {
      final name = fresh('open-fails');
      await seedOld(name);
      final look = lookBeforeOpening;
      lookBeforeOpening = (_) async => false;
      addTearDown(() => lookBeforeOpening = look);
      await expectLater(startMove(name), throwsA(anything));
      await (await MigrationLock.beside(
        name,
      ).acquire(timeout: const Duration(seconds: 2))).release();
    });

    test('onFound is told before the open, and only when the database is there', () async {
      final name = fresh('found');
      await seedOld(name);
      final told = <int>[];
      final start = await startMove(
        name,
        onFound: () async => told.add((await rawState(name))!.version),
      );
      addTearDown(start.release);
      expect(told, [sembastIdbVersion], reason: 'before the version was bumped');
      final none = fresh('found-none');
      var calls = 0;
      final empty = await startMove(none, onFound: () => calls++);
      await empty.release();
      expect(calls, 0);
    });

    test('a tab of the previous release holds the open back, and onBlocked says so', () async {
      final name = fresh('blocked');
      await seedOld(name);
      final old = await openAgentDatabase(name: name);
      var blocked = 0;
      final starting = startMove(name, onBlocked: () => blocked++);
      await pause(400);
      expect(blocked, 1);
      await old.close();
      final start = await starting;
      addTearDown(start.release);
      expect(start.found, isTrue);
    });

    test('writable: the database is the launch\'s, and what it writes is kept', () async {
      final name = fresh('writable-start');
      await seedOld(name);
      final start = await startMove(name, writable: true);
      expect(start.writable, isTrue);
      await storeOf('chats').record('late').put(start.database!, {'id': 'late'});
      await start.release();
      final read = await startMove(name);
      addTearDown(read.release);
      expect(await storeOf('chats').record('late').get(read.database!), isNotNull);
    });

    test(
      'openForWriting: the move\'s read gives way to the launch that runs on the data',
      () async {
        final name = fresh('reopen');
        await seedOld(name);
        final start = await startMove(name);
        addTearDown(start.release);
        final read = start.database!;
        expect(start.writable, isFalse);
        final db = await start.openForWriting();
        expect(identical(db, read), isFalse);
        expect(start.writable, isTrue);
        expect(identical(start.database, db), isTrue);
        // The connection of the move's read is closed, not left open beside the new one.
        await expectLater(() async => storeOf('chats').count(read), throwsA(anything));
        await storeOf('chats').record('late').put(db, {'id': 'late'});
        expect(await storeOf('chats').count(db), 3);
        // The lock was held all along: another window never had it between the two.
        await expectLater(
          MigrationLock.beside(name).acquire(timeout: const Duration(milliseconds: 300)),
          throwsA(isA<TimeoutException>()),
        );
      },
    );

    test('openForWriting where there is no old database, or after let go, is an error', () async {
      final none = await startMove(fresh('reopen-none'));
      await expectLater(none.openForWriting(), throwsA(isA<StateError>()));
      await none.release();
      final name = fresh('reopen-released');
      await seedOld(name);
      final start = await startMove(name);
      await start.release();
      await expectLater(
        start.openForWriting(),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('let go'))),
      );
    });

    test('the status of a move that was made goes through it: the lock first', () async {
      final oldName = fresh('status-old');
      final newName = fresh('status-new');
      await seedOld(oldName);
      final store = await IndexedDbStorage.open(newName, broadcast: false);
      addTearDown(store.close);
      final move = await startMove(oldName);
      final report = await migrateFromSembast(
        legacy: move.database!,
        backend: store,
        options: MigrationOptions(lock: MigrationLock.inIsolate('status')),
      );
      await move.release();
      expect(report.ok, isTrue);
      final release = await otherWindowHolds(oldName);
      await expectLater(
        migrationStatus(store, legacyPath: oldName, lockTimeout: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
      await release();
      final status = await migrationStatus(store, legacyPath: oldName);
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isFalse, reason: '${status.note}');
    });
  });

  group('a database as the releases before the ports wrote it', () {
    // The frozen raw contents of a database made by sembast 3.10.1 / sembast_web 2.4.7 (see the
    // fixture): what a user's browser holds, which a newer sembast or idb_shim in this build did not
    // write. It is rebuilt store by store, at IndexedDB version 2, and read through the fence.
    Future<void> rebuild(String name) async {
      final dump = jsonDecode(oldDatabaseFixture) as Map<String, Object?>;
      final made = Completer<void>();
      final request = web.window.indexedDB.open(name, dump['version'] as int);
      request.onupgradeneeded = ((web.Event _) {
        final db = request.result as web.IDBDatabase;
        for (final raw in dump['stores'] as List) {
          final store = raw as Map<String, Object?>;
          final os = db.createObjectStore(
            store['name'] as String,
            web.IDBObjectStoreParameters(
              autoIncrement: store['autoIncrement'] as bool,
              keyPath: (store['keyPath'] as String?)?.toJS,
            ),
          );
          for (final ix in store['indexes'] as List) {
            final index = ix as Map<String, Object?>;
            os.createIndex(
              index['name'] as String,
              (index['keyPath'] is List
                  ? (index['keyPath'] as List).jsify()
                  : (index['keyPath'] as String).toJS)!,
              web.IDBIndexParameters(
                unique: index['unique'] as bool,
                multiEntry: index['multiEntry'] as bool,
              ),
            );
          }
          for (final row in store['rows'] as List) {
            final r = row as Map<String, Object?>;
            os.put(r['value'].jsify(), (r['key'] as Object).jsify());
          }
        }
      }).toJS;
      request.onsuccess = ((web.Event _) {
        (request.result as web.IDBDatabase).close();
        made.complete();
      }).toJS;
      await made.future;
    }

    test('is found, opened through the fence, and read as it was written', () async {
      final name = fresh('frozen');
      await rebuild(name);
      expect((await rawState(name))!.version, sembastIdbVersion);
      expect(await legacyExists(name), isTrue);
      final db = await openLegacyDatabase(name);
      addTearDown(db.close);
      expect((await rawState(name))!.version, fencedIdbVersion);
      expect(await storeOf('chats').count(db), 1, reason: 'chat-1 was deleted');
      final chat = await storeOf('chats').record('chat-0').get(db) as Map;
      expect(chat['title'], 'Chat 0');
      expect(((chat['messages'] as List).last as Map)['content'], 'hi there 0');
      expect(await storeOf('chats').record('chat-1').get(db), isNull);
      expect(await storeOf('memory').count(db), 2);
      expect(await storeOf('skills').record('notes').get(db), isNotNull);
      expect(await storeOf('files').count(db), 2);
      expect(await storeOf('_main').record('settings').get(db), {
        'theme': 'dark',
        'language': 'en',
      });
      expect(await storeOf('extra').record('k').get(db), {'x': 1});
      // And it is read only for real.
      await expectLater(storeOf('chats').record('new').put(db, {'x': 1}), throwsA(anything));
    });

    test('is moved onto the ports, whole, and the previous release cannot open it after', () async {
      final oldName = fresh('frozen-old');
      final newName = fresh('frozen-new');
      await rebuild(oldName);
      final store = await IndexedDbStorage.open(newName, broadcast: false);
      addTearDown(store.close);
      final move = await startMove(oldName);
      final report = await migrateFromSembast(
        legacy: move.database!,
        backend: store,
        options: MigrationOptions(lock: MigrationLock.inIsolate('frozen')),
      );
      await move.release();
      expect(report.ok, isTrue, reason: '$report');
      final chats = await store.call('chats.list', {}) as Map;
      expect([for (final c in chats['items'] as List) (c as Map)['id']], ['chat-0']);
      final status = await migrationStatus(store, legacyPath: oldName);
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isFalse, reason: '${status.note}');
      await expectLater(
        openAgentDatabase(name: oldName),
        throwsA(predicate((e) => '$e'.contains('VersionError'), 'a VersionError')),
      );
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

  group('the old database, for the launch that runs on it', () {
    test('is opened at the fenced version, read and written as sembast does', () async {
      final name = fresh('writable');
      await seedOld(name, chats: 2);
      final before = await rawState(name);
      final db = await openLegacyDatabaseForWriting(name);
      expect(await storeOf('chats').count(db), 2);
      await storeOf('chats').record('chat-new').put(db, {'id': 'chat-new', 'title': 'Written'});
      await storeOf('chats').record('chat-0').delete(db);
      await db.close();
      final after = await rawState(name);
      expect(after!.version, fencedIdbVersion);
      expect(after.revision, isNot(before!.revision), reason: 'what it wrote reached IndexedDB');
      // And is what the next open of any kind reads.
      final again = await openLegacyDatabase(name);
      addTearDown(again.close);
      expect(await storeOf('chats').record('chat-new').get(again), isNotNull);
      expect(await storeOf('chats').record('chat-0').get(again), isNull);
    });

    test('shuts out the previous release as the read does (it asks for version 2)', () async {
      final name = fresh('writable-fence');
      await seedOld(name);
      final db = await openLegacyDatabaseForWriting(name);
      await expectLater(
        openAgentDatabase(name: name),
        throwsA(predicate((e) => '$e'.contains('VersionError'), 'a VersionError')),
      );
      await db.close();
      await expectLater(
        openAgentDatabase(name: name),
        throwsA(predicate((e) => '$e'.contains('VersionError'), 'a VersionError')),
      );
    });

    test('makes nothing where there is nothing', () async {
      final name = fresh('writable-absent');
      await expectLater(openLegacyDatabaseForWriting(name), throwsA(anything));
      expect(await idbHas(name), isFalse);
    });

    test('waits for a tab of the previous release, and says so once', () async {
      final name = fresh('writable-barrier');
      await seedOld(name);
      final old = await openAgentDatabase(name: name);
      var blocked = 0;
      Database? opened;
      final opening = openLegacyDatabaseForWriting(
        name,
        onBlocked: () => blocked++,
      ).then((d) => opened = d);
      await pause(400);
      expect(blocked, 1);
      expect(opened, isNull);
      await old.close();
      final db = await opening;
      addTearDown(db.close);
      expect(blocked, 1);
      expect(await storeOf('chats').count(db), 2);
    });

    test('does not give way to a delete: the launch that runs on it keeps it', () async {
      // Unlike the read of the move (which can be started again), this connection is the
      // launch's data: whoever deletes the database waits for it to close.
      final name = fresh('writable-holds');
      await seedOld(name);
      final db = await openLegacyDatabaseForWriting(name);
      final outcome = await deleteFenced(
        name,
        blockedFor: const Duration(milliseconds: 300),
      ).then((_) => 'deleted', onError: (Object e) => e is TimeoutException ? 'held' : '$e');
      expect(outcome, 'held');
      expect(await idbHas(name), isTrue);
      expect(await storeOf('chats').count(db), 2, reason: 'still readable');
      await db.close();
    });
  });

  group('the old database is deleted', () {
    test('and is gone, whatever it held', () async {
      final name = fresh('delete-old');
      await seedOld(name);
      expect(await legacyExists(name), isTrue);
      await deleteLegacyDatabase(name);
      expect(await idbHas(name), isFalse);
      expect(await legacyExists(name), isFalse);
    });

    test('where it is not, it is not an error and nothing is made', () async {
      final name = fresh('delete-absent');
      await deleteLegacyDatabase(name);
      expect(await idbHas(name), isFalse);
    });

    test('while the move\'s read of it is open: the read gives way', () async {
      final name = fresh('delete-read');
      await seedOld(name);
      final db = await openLegacyDatabase(name);
      addTearDown(db.close);
      await deleteLegacyDatabase(name);
      expect(await idbHas(name), isFalse);
    });

    test('while a tab of the previous release holds it: it waits, then says so, and goes '
        'when the tab lets go', () async {
      final name = fresh('delete-held');
      await seedOld(name);
      final old = await openAgentDatabase(name: name);
      await expectLater(
        deleteFenced(name, blockedFor: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
      expect(await idbHas(name), isTrue, reason: 'held open by the tab');
      await old.close();
      // The request is still in the browser's queue: it is carried out the moment the tab lets go.
      for (var i = 0; i < 50 && await idbHas(name); i++) {
        await pause(50);
      }
      expect(await idbHas(name), isFalse);
    });

    test('and what is not the old database\'s is left alone', () async {
      final name = fresh('delete-mine');
      final other = fresh('delete-other');
      await seedOld(name);
      await seedOld(other);
      await deleteLegacyDatabase(name);
      expect(await idbHas(other), isTrue);
      await deleteLegacyDatabase(other);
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
