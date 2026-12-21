// IndexedDB as futures: the few things the engine needs from `package:web`, in one place.
//
// The rule of the whole package, made here: a transaction lives only as long as requests are
// issued from the callbacks of the ones before it (the microtasks after a callback count), so
// nothing inside a transaction may wait for anything but an IndexedDB request. Every helper below
// is a request completed from its own `success` / `error` event and nothing else.
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_store/ports.dart';
import 'package:web/web.dart';

/// Codes of this package that are not in the contract: no operation of `spec/ports.json` answers
/// them, a host that cares about them (a full disk) checks the code.
abstract final class IdbErrorCode {
  /// The browser refused a write for lack of space (`QuotaExceededError`).
  static const String quotaExceeded = 'quota_exceeded';

  /// IndexedDB failed in a way the contract has no word for.
  static const String internal = 'internal';
}

/// The database factory of the page, or `store_unusable` where there is none (a private window of
/// an old browser, a worker without it).
IDBFactory idbFactory() {
  if (!globalContext.has('indexedDB')) {
    throw StorageError(StorageErrorCode.storeUnusable, 'this browser has no IndexedDB');
  }
  return globalContext.getProperty<IDBFactory>('indexedDB'.toJS);
}

/// The `name` and `message` of what was thrown, when it is a JS error (a `DOMException`): a thrown
/// JS value reaches Dart as itself, anything else (a Dart error) has none.
({String name, String message})? domError(Object? e) {
  try {
    final js = e.jsify();
    if (js != null && js.isA<JSObject>()) {
      final o = js as JSObject;
      if (o.has('name')) {
        final name = o.getProperty<JSAny?>('name'.toJS).asString ?? '';
        final message = o.getProperty<JSAny?>('message'.toJS).asString ?? '';
        return (name: name, message: message);
      }
    }
  } catch (_) {
    // not a JS value
  }
  return null;
}

/// A failure of IndexedDB as the error of this package.
StorageError idbError(Object? cause, [String? what]) {
  if (cause is StorageError) return cause;
  final dom = domError(cause);
  final prefix = what == null ? '' : '$what: ';
  if (dom == null) return StorageError(IdbErrorCode.internal, '$prefix$cause');
  if (dom.name == 'QuotaExceededError') {
    return StorageError(
      IdbErrorCode.quotaExceeded,
      '${prefix}the browser has no room left: ${dom.message}',
    );
  }
  if (dom.name == 'VersionError') {
    return StorageError(
      StorageErrorCode.schemaTooNew,
      '${prefix}the database is newer: ${dom.message}',
    );
  }
  return StorageError(IdbErrorCode.internal, '$prefix${dom.name}: ${dom.message}');
}

/// The result of a request, when it succeeds; its error (as [idbError]) when it fails. A failed
/// request aborts its transaction (the event is not cancelled): the caller is rolled back.
Future<JSAny?> request(IDBRequest r) {
  final done = Completer<JSAny?>();
  r.onsuccess = ((Event _) {
    if (!done.isCompleted) done.complete(r.result);
  }).toJS;
  r.onerror = ((Event _) {
    if (!done.isCompleted) done.completeError(idbError(r.error));
  }).toJS;
  return done.future;
}

/// A transaction: its completion as a future, and an abort that cannot throw.
final class IdbTx {
  IdbTx(this.raw, {required this.writable}) {
    raw.oncomplete = ((Event _) {
      if (!_done.isCompleted) _done.complete();
    }).toJS;
    raw.onabort = ((Event _) {
      if (!_done.isCompleted) _done.completeError(idbError(raw.error, 'the transaction aborted'));
    }).toJS;
    // The failure of the transaction is reported to whoever awaits [finished]; this keeps a
    // failure nobody awaits (the body threw first) from being an unhandled error.
    _done.future.ignore();
  }

  final IDBTransaction raw;
  final bool writable;
  final Completer<void> _done = Completer<void>();
  bool _aborted = false;

  /// Completes when the transaction has committed (`complete`), fails when it aborted.
  Future<void> get finished => _done.future;

  bool get aborted => _aborted;

  IDBObjectStore store(String name) => raw.objectStore(name);

  /// Rolls the transaction back. Safe to call on one that has finished.
  void abort() {
    if (_aborted || _done.isCompleted) return;
    _aborted = true;
    try {
      raw.abort();
    } catch (_) {
      // already finished or aborting
    }
  }
}

/// A cursor read one step at a time: `step()` waits for the first row (or the end), `next()` for
/// the one after.
final class CursorReader {
  CursorReader(this._req) {
    _req.onsuccess = ((Event _) {
      final c = _wait;
      if (c == null) return;
      _wait = null;
      final r = _req.result;
      c.complete(r.isUndefinedOrNull ? null : r as IDBCursorWithValue);
    }).toJS;
    _req.onerror = ((Event _) {
      final c = _wait;
      if (c == null) return;
      _wait = null;
      c.completeError(idbError(_req.error));
    }).toJS;
  }

  final IDBRequest _req;
  Completer<IDBCursorWithValue?>? _wait;

  /// The first row, or null when there is none. Call once, first.
  Future<IDBCursorWithValue?> first() => _arm();

  /// Moves [cursor] on and waits for the row it lands on (null at the end).
  Future<IDBCursorWithValue?> next(IDBCursorWithValue cursor) {
    final f = _arm();
    cursor.continue_();
    return f;
  }

  Future<IDBCursorWithValue?> _arm() {
    final c = Completer<IDBCursorWithValue?>();
    _wait = c;
    return c.future;
  }
}

/// Opens (creating, upgrading) the database [name] at [version]. [upgrade] runs in the
/// `versionchange` transaction with the version the database had (0: new).
///
/// [blocked] is told when another connection (a tab of an older release, which does not close at
/// `versionchange`) keeps an upgrade waiting. The open is not failed, and no time limit is put on
/// it: it goes through the moment that connection closes, so what a host does with the call is its
/// own (tell the person to close the other windows, and go on waiting).
Future<IDBDatabase> openDatabase(
  String name,
  int version,
  void Function(IDBDatabase db, IDBTransaction tx, int oldVersion) upgrade, {
  void Function()? blocked,
}) {
  final done = Completer<IDBDatabase>();
  final IDBOpenDBRequest req;
  try {
    req = idbFactory().open(name, version);
  } catch (e) {
    return Future.error(idbError(e, 'open $name'));
  }
  Object? failure;
  req.onupgradeneeded = ((IDBVersionChangeEvent e) {
    try {
      upgrade(req.result as IDBDatabase, req.transaction!, e.oldVersion);
    } catch (err) {
      // An upgrade that throws is rolled back, and the open fails with its cause.
      failure = err;
      try {
        req.transaction?.abort();
      } catch (_) {
        // already aborting
      }
    }
  }).toJS;
  req.onblocked = ((Event _) {
    if (!done.isCompleted) blocked?.call();
  }).toJS;
  req.onsuccess = ((Event _) {
    if (!done.isCompleted) done.complete(req.result as IDBDatabase);
  }).toJS;
  req.onerror = ((Event e) {
    // Cancel the default (the error would bubble to the window) and report it here.
    e.preventDefault();
    if (!done.isCompleted) done.completeError(idbError(failure ?? req.error, 'open $name'));
  }).toJS;
  return done.future;
}

/// The browser cannot list its databases: `indexedDB.databases()` is missing (Firefox before 126,
/// the ESR 115) or failed. It says nothing about whether a database is there.
final class DatabaseListUnavailable implements Exception {
  const DatabaseListUnavailable(this.cause);

  final Object cause;

  @override
  String toString() => 'the browser cannot list its databases: $cause';
}

/// The version of an existing database (the newer one a refused opening found), or null if there
/// is none. Asks the browser for its list of databases, so it never creates or upgrades anything.
///
/// Throws [DatabaseListUnavailable] where the browser cannot list: "I cannot tell" is not "there
/// is none", and a caller that treats the two alike takes a database it could not see for one it
/// is free to make.
Future<int?> versionOf(String name) async {
  final factory = idbFactory();
  final JSArray<IDBDatabaseInfo> names;
  try {
    names = await factory.databases().toDart;
  } catch (e) {
    throw DatabaseListUnavailable(e);
  }
  for (final info in names.toDart) {
    if (info.name == name) return info.version;
  }
  return null;
}

/// Deletes the database [name]. Waits for the other connections to close (each of ours does when
/// it hears `versionchange`); [blocked] is told when something keeps it waiting.
Future<void> deleteDatabase(String name, {void Function()? blocked}) {
  final done = Completer<void>();
  final IDBOpenDBRequest req;
  try {
    req = idbFactory().deleteDatabase(name);
  } catch (e) {
    return Future.error(idbError(e, 'delete $name'));
  }
  req.onsuccess = ((Event _) {
    if (!done.isCompleted) done.complete();
  }).toJS;
  req.onerror = ((Event _) {
    if (!done.isCompleted) done.completeError(idbError(req.error, 'delete $name'));
  }).toJS;
  req.onblocked = ((Event _) => blocked?.call()).toJS;
  return done.future;
}

extension JsPlain on JSAny? {
  /// A number of a row as a double: a JS number is a `double` on WebAssembly, an `int` or `double`
  /// on JavaScript; both are asked the same way here.
  double? get asDouble => isUndefinedOrNull ? null : (this! as JSNumber).toDartDouble;

  String? get asString => isUndefinedOrNull ? null : (this! as JSString).toDart;
}
