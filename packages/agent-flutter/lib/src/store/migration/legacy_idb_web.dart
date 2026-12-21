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
///
/// "No" is only said of what is shown to hold nothing: no such database, no object store in it
/// (an empty database a probe made), or sembast's stores with neither a meta record nor an entry.
/// A look that cannot be finished - the browser refuses the open, the transaction throws or is
/// aborted, a read fails - and a database that is there but is not read as sembast's (stores that
/// are not its own, a meta record that does not say `sembast: <number>`, entries and no meta) is an
/// ERROR, never "no": "no" starts a fresh install (marked complete, the old data never moved), and
/// a database that may hold the person's work must not be taken for absent. The start shows its
/// blocking screen for the error, and Try again looks again.
Future<bool> sembastDatabaseExists(String name) {
  final answer = Completer<bool>();
  void fail(String why) {
    if (!answer.isCompleted) {
      answer.completeError(StateError('IndexedDB "$name" cannot be read as a database: $why'));
    }
  }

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
      fail('it cannot be opened: ${request.error?.name}');
    }
  }).toJS;
  request.onsuccess = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    void done(bool v) {
      db.close();
      if (!answer.isCompleted) answer.complete(v);
    }

    void unreadable(String why) {
      db.close();
      fail(why);
    }

    try {
      final stores = db.objectStoreNames;
      if (stores.length == 0) {
        // Nothing in it: no data, whoever made it.
        done(false);
        return;
      }
      if (!stores.contains(_infoStore) || !stores.contains(_entryStore)) {
        unreadable('it has object stores that are not sembast\'s');
        return;
      }
      final tx = db.transaction([_infoStore.toJS, _entryStore.toJS].toJS, 'readonly');
      tx.onabort = ((web.Event _) => unreadable('the read was aborted: ${tx.error?.name}')).toJS;
      tx.onerror = ((web.Event e) {
        e.preventDefault();
        unreadable('the read failed: ${tx.error?.name}');
      }).toJS;
      final get = tx.objectStore(_infoStore).get(_metaKey.toJS);
      final count = tx.objectStore(_entryStore).count();
      get.onerror = ((web.Event e) {
        e.preventDefault();
        unreadable('the read of its meta record failed: ${get.error?.name}');
      }).toJS;
      count.onerror = ((web.Event e) {
        e.preventDefault();
        unreadable('the count of its entries failed: ${count.error?.name}');
      }).toJS;
      tx.oncomplete = ((web.Event _) {
        try {
          final meta = get.result.dartify();
          if (meta == null) {
            // Sembast's stores and nothing written in them yet: it holds nothing. Entries without
            // a meta record are not that.
            final entries = (count.result.dartify() as num).toInt();
            if (entries == 0) {
              done(false);
            } else {
              unreadable('it has $entries entries and no meta record');
            }
            return;
          }
          // A number is an int in JavaScript's own terms and a double in WebAssembly's.
          if (meta is Map && meta['sembast'] is num) {
            done(true);
          } else {
            unreadable('its meta record does not say which sembast wrote it');
          }
        } catch (e) {
          unreadable('$e');
        }
      }).toJS;
    } catch (e) {
      // `transaction` throws where the database is closing, or its stores went; whatever it is, the
      // start does not wait for a look that is not coming.
      unreadable('$e');
    }
  }).toJS;
  return answer.future;
}

/// The look at whether the old database is there that [openFenced] makes first; a test puts its own
/// here (one that says yes of a database that is gone by the time sembast looks for it).
Future<bool> Function(String name) lookBeforeOpening = sembastDatabaseExists;

/// The old sembast_web database [name] for reading only, at [fencedIdbVersion] - or, with
/// [writable], for a launch that runs on it (the move did not finish: the old database is the
/// data until it does), at the same version: the tabs of the previous release are shut out all the
/// same, and what is read and written is sembast's own.
///
/// Waits for every tab that has it open to close it (`onBlocked` is called once when that is so:
/// the host tells the person to close the other windows of the app, which are on an older
/// version). The database must be there ([sembastDatabaseExists]); nothing is made.
Future<Database> openFenced(
  String name, {
  void Function()? onBlocked,
  bool writable = false,
}) async {
  if (!await lookBeforeOpening(name)) {
    throw DatabaseException.databaseNotFound(
      'Database (open existing or read-only) $name not found',
    );
  }
  final factory = DatabaseFactoryJdb(
    JdbFactoryIdb(_Fence(idbFactoryWeb, onBlocked, readOnly: !writable)),
  );
  return factory.openDatabase(name, mode: writable ? DatabaseMode.existing : DatabaseMode.readOnly);
}

/// Deletes the old database [name] (what "Delete everything" does first). The browser deletes it
/// when every connection to it is closed: the connections of this app give way (the read-only one
/// of the move does), a tab of the previous release does not, and such a tab - the database is
/// not yet at version 3, so one may be open - holds the delete back. If [blockedFor] passes after
/// the browser said so, this throws a [TimeoutException]: the request cannot be taken back, and
/// the database is deleted the moment that tab lets go, but the caller does not wait for it.
Future<void> deleteFenced(String name, {Duration blockedFor = const Duration(seconds: 10)}) {
  final done = Completer<void>();
  Timer? give;
  final request = web.window.indexedDB.deleteDatabase(name);
  request.onsuccess = ((web.Event _) {
    give?.cancel();
    if (!done.isCompleted) done.complete();
  }).toJS;
  request.onerror = ((web.Event _) {
    give?.cancel();
    if (!done.isCompleted) {
      done.completeError(StateError('the old database "$name" could not be deleted'));
    }
  }).toJS;
  request.onblocked = ((web.Event _) {
    give ??= Timer(blockedFor, () {
      if (!done.isCompleted) {
        done.completeError(
          TimeoutException('the old database "$name" is held open by another window', blockedFor),
        );
      }
    });
  }).toJS;
  return done.future;
}

/// idb_shim's factory, asked for version 2 and given version 3, and handing out connections that
/// cannot write and that give way to anyone who wants to change the database.
class _Fence implements idb.IdbFactory {
  _Fence(this._inner, this._onBlocked, {required this.readOnly});

  final idb.IdbFactory _inner;
  final void Function()? _onBlocked;

  /// Whether the connections it hands out refuse to write (the move) or are sembast's own (a
  /// launch that runs on the old database).
  final bool readOnly;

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
    if (!fenced || !readOnly) return db;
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
