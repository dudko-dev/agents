// The app's own keyed records - the settings, the consents, the model listings, the person's skills
// and the assistant's notes - over the two places they can be kept: the storage ports (a device:
// `kv`, `skills` and `memory`) and sembast (the web, until the web has a backend of the ports; and
// a launch of a device whose migration did not finish).
//
// A store of the app (`SettingsStore`, `ConsentStore`, ...) holds a [Records] and nothing of where
// it is: the choice is made once, at start-up (`app_storage.dart`).

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show StorageBackend, StorageError, StorageErrorCode, keyBack, keyOf;
import 'package:sembast/sembast.dart';

import 'full.dart';

/// Records of one store, a JSON value under each text key.
abstract interface class Records {
  /// The value under [key], or null.
  Future<Object?> get(String key);

  /// Keep [value] under [key] (a record of that key is replaced).
  Future<void> put(String key, Object? value);

  /// Remove [key] (nothing happens when it is not there).
  Future<void> delete(String key);

  /// Every record, in the order of the keys.
  Future<List<MapEntry<String, Object?>>> all();

  /// Read and write as one change: [body] runs alone (no other change of these records meanwhile
  /// in this app), and on sembast a failure undoes what it wrote.
  Future<T> transaction<T>(Future<T> Function(Records records) body);
}

// ---------------------------------------------------------------------------------------------
// sembast

/// One sembast store of the demo's database.
class SembastRecords implements Records {
  SembastRecords(this.db, this.store) : _on = db;
  SembastRecords._(this.db, this.store, this._on);

  final Database db;
  final StoreRef<String, Object?> store;
  final DatabaseClient _on;

  /// The main store (`settings`, `model`, `consent`, `lastBackup`).
  factory SembastRecords.main(Database db) => SembastRecords(db, StoreRef<String, Object?>.main());

  /// A store by its name (`model_listings`, `user_skills`, `memory_facts`).
  factory SembastRecords.named(Database db, String name) =>
      SembastRecords(db, StoreRef<String, Object?>(name));

  @override
  Future<Object?> get(String key) => store.record(key).get(_on);

  @override
  Future<void> put(String key, Object? value) async {
    await told(() => store.record(key).put(_on, value));
  }

  @override
  Future<void> delete(String key) async {
    await told(() => store.record(key).delete(_on));
  }

  @override
  Future<List<MapEntry<String, Object?>>> all() async => [
    for (final r in await store.find(_on)) MapEntry(r.key, r.value),
  ];

  @override
  Future<T> transaction<T>(Future<T> Function(Records records) body) =>
      told(() => db.transaction((txn) => body(SembastRecords._(db, store, txn))));
}

// ---------------------------------------------------------------------------------------------
// the storage ports

/// One at a time, for the changes that read and then write (sembast's transaction, which the
/// ports do not have): every [PortRecords] of one app shares one.
class ChangeLock {
  Future<void> _tail = Future<void>.value();

  Future<T> run<T>(Future<T> Function() task) {
    final done = Completer<T>();
    final before = _tail;
    _tail = done.future.then<void>((_) {}, onError: (_) {});
    before.then((_) async {
      try {
        done.complete(await task());
      } catch (e, st) {
        done.completeError(e, st);
      }
    });
    return done.future;
  }
}

/// The most items a page of a listing holds (the contract's).
const _pageMax = 500;

/// Every item of a listing, a page at a time.
Future<List<Map<String, Object?>>> _listing(
  StorageBackend backend,
  String op,
  Map<String, Object?> args,
) async {
  final out = <Map<String, Object?>>[];
  String? cursor;
  do {
    final page = await backend.call(op, {...args, 'limit': _pageMax, 'cursor': ?cursor});
    if (page is! Map) break;
    for (final x in (page['items'] as List<Object?>? ?? const [])) {
      if (x is Map) out.add(x.cast<String, Object?>());
    }
    final next = page['next'];
    cursor = next is String ? next : null;
  } while (cursor != null);
  return out;
}

/// One namespace of the settings port (`kv`): the settings, the consents, the model listings.
class KvRecords implements Records {
  KvRecords(this.backend, this.ns, this._lock);

  final StorageBackend backend;
  final String ns;
  final ChangeLock _lock;

  @override
  Future<Object?> get(String key) async {
    final row = await backend.call('kv.get', {'ns': ns, 'key': keyOf(key).id});
    return row is Map ? row['json'] : null;
  }

  @override
  Future<void> put(String key, Object? value) async {
    final k = keyOf(key);
    await backend.call('kv.put', {'ns': ns, 'key': k.id, 'json': value, 'legacyKey': ?k.legacyKey});
  }

  @override
  Future<void> delete(String key) async {
    await backend.call('kv.delete', {'ns': ns, 'key': keyOf(key).id});
  }

  @override
  Future<List<MapEntry<String, Object?>>> all() async => [
    for (final r in await _listing(backend, 'kv.list', {'ns': ns}))
      MapEntry(keyBack(r['key']! as String, r['legacyKey']), r['json']),
  ];

  @override
  Future<T> transaction<T>(Future<T> Function(Records records) body) => _lock.run(() => body(this));
}

/// One of the ports of records - `skills` (the person's own skills), `memory` (the assistant's
/// notes) - as keyed values.
class PortRecords implements Records {
  PortRecords(this.backend, this.port, this._lock);

  final StorageBackend backend;

  /// `skills` or `memory`.
  final String port;
  final ChangeLock _lock;

  @override
  Future<Object?> get(String key) async {
    final row = await backend.call('$port.get', {'id': keyOf(key).id});
    return row is Map ? row['json'] : null;
  }

  @override
  Future<void> put(String key, Object? value) async {
    final k = keyOf(key);
    await backend.call('$port.put', {'id': k.id, 'json': value, 'legacyKey': ?k.legacyKey});
  }

  @override
  Future<void> delete(String key) async {
    try {
      await backend.call('$port.delete', {'id': keyOf(key).id});
    } on StorageError catch (e) {
      // Not there: nothing to remove.
      if (e.code != StorageErrorCode.notFound) rethrow;
    }
  }

  @override
  Future<List<MapEntry<String, Object?>>> all() async => [
    for (final r in await _listing(backend, '$port.list', const {}))
      MapEntry(keyBack(r['id']! as String, r['legacyKey']), r['json']),
  ];

  @override
  Future<T> transaction<T>(Future<T> Function(Records records) body) => _lock.run(() => body(this));
}
