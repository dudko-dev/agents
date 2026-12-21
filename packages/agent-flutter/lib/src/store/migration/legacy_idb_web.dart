// The old database on the web: sembast_web's IndexedDB database, opened for the move - and held
// apart from the tabs of the previous release that still run on it.
//
// What the checks in `test/web` and `tool/web_migration_tabs.mjs` found out about sembast_web
// (2.4.7 over idb_shim 2.11.x, in Chromium), which this file is built on:
//
// - It opens its database at IndexedDB version 2 (fixed in idb_shim's `JdbFactoryIdb.open`) and does
//   NOT handle `versionchange`: a tab that has the database open keeps its connection open when
//   another connection asks for a higher version (or a deletion), and keeps writing through it.
//   Nothing from outside can make that tab let go. So a request for version 3 is not "close the
//   old tabs"; it is a barrier: it stays pending (`blocked`) until the last connection of the
//   previous release is closed, and tabs of the previous release that open meanwhile are queued
//   behind it.
// - Once the database is at version 3, sembast_web in a tab of the previous release cannot open it:
//   `VersionError` (it asks for 2). No connection of the previous release exists then, and none
//   can be made. NOT CHECKED here: what a tab that is only RELOADED loads under a service worker.
//   If the service worker serves it the old build once more, that build is the previous release
//   again and fails the same way (it asks for 2): an error in that tab, not a write.
// - `DatabaseMode.readOnly` is not read only on the web: sembast refuses a write only AFTER the
//   entry reached IndexedDB (the check is in `commitInMemory`, after the jdb storage wrote), so the
//   write throws and is kept. [openFenced] therefore refuses every read-write transaction at the
//   IndexedDB level.
// - sembast's own check that a database exists (`exists`) opens it without a version, and so MAKES
//   an empty one when there is none. [sembastDatabaseExists] looks first and makes nothing.
//
// So the move opens the old database through a factory of its own that asks for version 3 where
// sembast_web asks for 2: the schema does not change (version 3 has the stores of version 2), the
// request is the barrier above, and what is read is read by sembast itself.

import 'dart:async';
import 'dart:js_interop';

import 'package:idb_shim/idb_client_native.dart' show idbFactoryWeb;
import 'package:idb_shim/idb_jdb.dart' show JdbFactoryIdb;
import 'package:idb_shim/idb_shim.dart' as idb;
import 'package:path/path.dart' as p;
import 'package:sembast/sembast.dart';
import 'package:sembast/utils/jdb.dart' show DatabaseFactoryJdb;
import 'package:web/web.dart' as web;

/// The version sembast_web opens its database at.
const sembastIdbVersion = 2;

/// The version the move opens it at: the stores are the same, and no tab of the previous release
/// can open or hold it.
const fencedIdbVersion = 3;

// What sembast's jdb layer keeps in IndexedDB (idb_shim `jdb_constant.dart`): the `info` store holds
// the `meta` record, which says `sembast: <version>`.
const _infoStore = 'info';
const _entryStore = 'entry';
const _metaKey = 'meta';

/// Whether the IndexedDB database [name] is a sembast database, without making one: opening a
/// database that is not there makes it, so the upgrade that does is aborted (nothing is left).
Future<bool> sembastDatabaseExists(String name) {
  final answer = Completer<bool>();
  final request = web.window.indexedDB.open(name);
  var made = false;
  request.onupgradeneeded = ((web.Event _) {
    made = true;
    request.transaction?.abort();
  }).toJS;
  request.onerror = ((web.Event e) {
    // The abort above, or a real failure (a browser that does not give this page storage).
    e.preventDefault();
    if (answer.isCompleted) return;
    if (made) {
      answer.complete(false);
    } else {
      answer.completeError(
        StateError('IndexedDB "$name" cannot be opened: ${request.error?.name}'),
      );
    }
  }).toJS;
  request.onsuccess = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    void done(bool v) {
      db.close();
      if (!answer.isCompleted) answer.complete(v);
    }

    if (!db.objectStoreNames.contains(_infoStore) || !db.objectStoreNames.contains(_entryStore)) {
      done(false);
      return;
    }
    final get = db
        .transaction(_infoStore.toJS, 'readonly')
        .objectStore(_infoStore)
        .get(_metaKey.toJS);
    get.onsuccess = ((web.Event _) {
      final meta = get.result.dartify();
      // A number is an int in JavaScript's own terms and a double in WebAssembly's.
      done(meta is Map && meta['sembast'] is num);
    }).toJS;
    get.onerror = ((web.Event _) => done(false)).toJS;
  }).toJS;
  return answer.future;
}

/// The look at whether the old database is there that [openFenced] makes first; a test puts its own
/// here (one that says yes of a database that is gone by the time sembast looks for it).
Future<bool> Function(String name) lookBeforeOpening = sembastDatabaseExists;

/// The old sembast_web database [name] for reading only, at [fencedIdbVersion].
///
/// Waits for every tab that has it open to close it (`onBlocked` is called once when that is so:
/// the host tells the person to close the other windows of the app, which are on an older
/// version). The database must be there ([sembastDatabaseExists]); nothing is made.
Future<Database> openFenced(String name, {void Function()? onBlocked}) async {
  if (!await lookBeforeOpening(name)) {
    throw DatabaseException.databaseNotFound(
      'Database (open existing or read-only) $name not found',
    );
  }
  final factory = DatabaseFactoryJdb(JdbFactoryIdb(_Fence(idbFactoryWeb, onBlocked)));
  return factory.openDatabase(name, mode: DatabaseMode.readOnly);
}

/// idb_shim's factory, asked for version 2 and given version 3, and handing out connections that
/// cannot write and that give way to anyone who wants to change the database.
class _Fence implements idb.IdbFactory {
  _Fence(this._inner, this._onBlocked);

  final idb.IdbFactory _inner;
  final void Function()? _onBlocked;

  @override
  Future<idb.Database> open(
    String dbName, {
    int? version,
    idb.OnUpgradeNeededFunction? onUpgradeNeeded,
    idb.OnBlockedFunction? onBlocked,
  }) async {
    // sembast's own look at whether the database exists opens it without a version, and goes
    // through here too: only the open that reads it is fenced, and that look makes nothing (its
    // upgrade, which is the database being made, is aborted: the open fails, and sembast answers
    // "not there").
    final fenced = version == sembastIdbVersion;
    final db = await _inner.open(
      dbName,
      version: fenced ? fencedIdbVersion : version,
      onUpgradeNeeded: version == null
          ? (e) {
              if (e.oldVersion == 0) e.transaction.abort();
            }
          : onUpgradeNeeded,
      onBlocked: (e) {
        onBlocked?.call(e);
        _onBlocked?.call();
      },
    );
    if (!fenced) return db;
    // Whoever asks to change or delete the database (another window's "Delete everything") is not
    // held up by a read that can be started again.
    db.onVersionChange.listen((_) => db.close());
    return _ReadOnlyDatabase(db);
  }

  @override
  int cmp(Object first, Object second) => _inner.cmp(first, second);

  @override
  Future<idb.IdbFactory> deleteDatabase(String name, {idb.OnBlockedFunction? onBlocked}) =>
      throw StateError('the old database is read only');

  // ignore: deprecated_member_use
  @override
  bool get supportsDatabaseNames => false;

  // ignore: deprecated_member_use
  @override
  Future<List<String>> getDatabaseNames() async => const [];

  @override
  String get name => _inner.name;

  @override
  Future<String> getDatabaseFullPath(String name) => _inner.getDatabaseFullPath(name);

  @override
  bool get persistent => _inner.persistent;

  @override
  p.Context get pathContext => _inner.pathContext;
}

/// A connection that refuses every transaction that could write: sembast's read-only mode does not
/// (see the top of this file), and the old database is never changed by the move.
class _ReadOnlyDatabase extends idb.Database {
  _ReadOnlyDatabase(this._inner) : super(_inner.factory);

  final idb.Database _inner;

  static const _readOnly = 'the old database is read only';

  @override
  idb.ObjectStore createObjectStore(String name, {Object? keyPath, bool? autoIncrement}) =>
      throw StateError(_readOnly);

  @override
  void deleteObjectStore(String name) => throw StateError(_readOnly);

  @override
  idb.Transaction transaction(Object storeNameOrStoreNames, String mode) {
    _check(mode);
    return _inner.transaction(storeNameOrStoreNames, mode);
  }

  @override
  idb.Transaction transactionList(List<String> storeNames, String mode) {
    _check(mode);
    return _inner.transactionList(storeNames, mode);
  }

  static void _check(String mode) {
    if (mode != idb.idbModeReadOnly) throw StateError('$_readOnly ("$mode" transaction)');
  }

  @override
  Iterable<String> get objectStoreNames => _inner.objectStoreNames;

  @override
  void close() => _inner.close();

  @override
  int get version => _inner.version;

  @override
  Stream<idb.VersionChangeEvent> get onVersionChange => _inner.onVersionChange;

  @override
  String get name => _inner.name;
}
