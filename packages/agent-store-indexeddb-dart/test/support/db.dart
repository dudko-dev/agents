// Helpers of the browser tests: a database of its own per test, a clock the test moves, a raw look
// at IndexedDB (what another release or another tab would do to it).
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:dudko_agent_store_indexeddb/conformance.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:dudko_agent_store_indexeddb/src/keys.dart' show keyOfParts;
import 'package:test/test.dart';
import 'package:web/web.dart' as web;

int _n = 0;

/// A database name nobody else uses (the page's origin is shared by every test of the file).
String freshName([String hint = 'db']) =>
    'test-$hint-${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}-${_n++}';

/// A store whose clock the test moves (`clock.advance` style, by `now`).
final class Clock {
  int now = 1000000;
  int call() => now;
}

/// Opens a store and deletes its database when the test ends.
Future<IndexedDbStorage> openStore(
  String name, {
  Clock? clock,
  bool broadcast = true,
  bool cleanup = true,
  void Function()? onBlocked,
  int? idbVersion,
}) async {
  final s = await IndexedDbStorage.open(
    name,
    clock: clock?.call,
    broadcast: broadcast,
    onBlocked: onBlocked,
    idbVersion: idbVersion,
  );
  if (cleanup) {
    addTearDown(() async {
      await s.close();
      await IndexedDbStorage.deleteDatabase(name);
    });
  }
  return s;
}

Future<ConformanceStore> openConformance(String name) async {
  final s = await ConformanceStore.open(name);
  addTearDown(() async {
    await s.close();
    await IndexedDbStorage.deleteDatabase(name);
  });
  return s;
}

/// The answer of a request, or its failure.
Future<JSAny?> rawRequest(web.IDBRequest r) {
  final done = Completer<JSAny?>();
  r.onsuccess = ((web.Event _) => done.complete(r.result)).toJS;
  r.onerror = ((web.Event _) => done.completeError(StateError('${r.error?.name}'))).toJS;
  return done.future;
}

/// Opens the database the way a newer release would: at [version], running [upgrade].
Future<web.IDBDatabase> rawOpen(
  String name,
  int version, {
  void Function(web.IDBDatabase db)? upgrade,
  void Function()? blocked,
}) {
  final done = Completer<web.IDBDatabase>();
  final req = web.window.indexedDB.open(name, version);
  req.onupgradeneeded = ((web.Event _) => upgrade?.call(req.result as web.IDBDatabase)).toJS;
  req.onblocked = ((web.Event _) => blocked?.call()).toJS;
  req.onsuccess = ((web.Event _) => done.complete(req.result as web.IDBDatabase)).toJS;
  req.onerror = ((web.Event _) => done.completeError(StateError('${req.error?.name}'))).toJS;
  return done.future;
}

/// How many rows the object store [store] of the database [name] holds (a raw look: what the
/// store says about itself is not what a test of its cleaning up must trust).
Future<int> rowsIn(String name, String store) async {
  final raw = await rawOpen(name, 1);
  try {
    final n = await rawRequest(raw.transaction(store.toJS, 'readonly').objectStore(store).count());
    return (n.dartify()! as num).toInt();
  } finally {
    raw.close();
  }
}

/// Deletes the row of [store] with the key [key] of the database [name], as another window's
/// cleanup or a browser that lost a record would (a raw write: the store is not asked).
Future<void> rawDeleteRow(String name, String store, List<Object> key) async {
  final raw = await rawOpen(name, 1);
  try {
    final tx = raw.transaction(store.toJS, 'readwrite');
    final done = Completer<void>();
    tx.oncomplete = ((web.Event _) => done.complete()).toJS;
    tx.onerror = ((web.Event _) => done.completeError(StateError('${tx.error?.name}'))).toJS;
    tx.objectStore(store).delete(keyOfParts(key));
    await done.future;
  } finally {
    raw.close();
  }
}

/// Replaces the part [idx] of the blob [sha] with [data] (a part cut short, say), raw.
Future<void> rawWritePart(String name, String sha, int idx, Uint8List data) async {
  final raw = await rawOpen(name, 1);
  try {
    final tx = raw.transaction('blob_parts'.toJS, 'readwrite');
    final done = Completer<void>();
    tx.oncomplete = ((web.Event _) => done.complete()).toJS;
    tx.onerror = ((web.Event _) => done.completeError(StateError('${tx.error?.name}'))).toJS;
    final row = JSObject()
      ..['owner_id'] = 'local'.toJS
      ..['sha256'] = sha.toJS
      ..['idx'] = idx.toJS
      ..['data'] = data.toJS
      // The key the store's own rows carry (`pkProperty` of tables.dart).
      ..['_pk'] = keyOfParts(['local', sha, idx]);
    tx.objectStore('blob_parts').put(row);
    await done.future;
  } finally {
    raw.close();
  }
}

/// What a call is expected to fail with.
Matcher storageError(String code, [Pattern? message]) => isA<StorageError>()
    .having((e) => e.code, 'code', code)
    .having((e) => e.message, 'message', message == null ? anything : contains(message));

Future<void> flush() => Future<void>.delayed(const Duration(milliseconds: 30));

/// Runs [body] on a browser whose `indexedDB.databases()` is [source] (the body of a JS function:
/// one that throws, one that returns a rejected promise) or, with no [source], missing, as in
/// Firefox before 126 (the ESR 115). The method is put back after.
Future<T> withDatabasesList<T>(Future<T> Function() body, {String? source}) async {
  final factory = web.window.indexedDB as JSObject;
  final object = globalContext.getProperty<JSObject>('Object'.toJS);
  final replacement = JSObject()
    ..['value'] = source == null
        ? null
        : globalContext
              .getProperty<JSFunction>('Function'.toJS)
              .callAsConstructor<JSFunction>(source.toJS)
    ..['configurable'] = true.toJS
    ..['writable'] = true.toJS;
  object.callMethod('defineProperty'.toJS, factory, 'databases'.toJS, replacement);
  try {
    return await body();
  } finally {
    globalContext
        .getProperty<JSObject>('Reflect'.toJS)
        .callMethod('deleteProperty'.toJS, factory, 'databases'.toJS);
  }
}
