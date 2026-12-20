// The start of a device (Android, iOS, macOS, Linux, Windows): the storage ports over SQLite, in a
// file beside the old sembast database - and, once, the move of what the old database holds.
//
// The rules (README, "Storage"):
//
// - The move runs here, once per launch at most, on the main isolate, BEFORE any store of the app
//   exists: nothing writes the new store, and nothing writes sembast, while it goes.
// - Complete (`isMigrationComplete`): from then on the app writes the new store and never sembast
//   again. A launch without an old database (a fresh install) marks it complete at once.
// - The old database is the data ONLY while the move is not complete: a launch falls back to it
//   (writable, as every release before the ports ran) when the new store's file is not there yet,
//   or when it opens and is not complete - and the move failed. This launch then writes nothing to
//   the new store, the person is told, the next launch tries again, and the launch holds the
//   move's lock until it ends, so that no other window completes the move under it.
// - A new store whose file is there and cannot be opened or read is NEVER answered with the old
//   database (it may hold the only copy of the work since the move): the start is blocked, the
//   person is told what can be done (try again, save a copy, quit), and nothing else is touched.
// - The old file is opened only where it exists (`DatabaseMode.existing`): it is never made.

import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart'
    show SqliteStorage, StorageBackend;
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sembast/sembast_io.dart';

import '../backup/zip_write.dart';
import 'app_storage.dart';
import 'start_types.dart';
import 'swappable_backend.dart';

/// The files of one start: the old sembast database and what is beside it, and the new store.
class StorageFiles {
  StorageFiles(String directory, String databaseName)
    : old = p.join(directory, databaseName),
      sqlite = p.join(directory, _sqliteName(databaseName));

  /// The sembast database of every release before the storage ports.
  final String old;

  /// The new store (SQLite); its bytes of blobs are in [blobs].
  final String sqlite;

  String get blobs => '$sqlite-blobs';

  /// The file sembast compacts into (`~<name>`): it replaces the database when a compaction is
  /// cut short after the database was removed.
  String get oldTemp => p.join(p.dirname(old), '~${p.basename(old)}');

  /// What is beside the old database: its migration's lock and owner files, and the file sembast
  /// compacts into.
  List<String> get oldSidecars => ['$old.migrate.lock', '$old.migrate.owner', oldTemp];

  /// The files of the new store: the database, its write-ahead log, and the blobs' directory is
  /// [blobs].
  List<String> get newFiles => [sqlite, '$sqlite-wal', '$sqlite-shm', '$sqlite-journal'];

  static String _sqliteName(String databaseName) {
    final stem = p.basenameWithoutExtension(databaseName);
    final name = '$stem.sqlite';
    return name == databaseName ? '$stem-store.sqlite' : name;
  }
}

/// What moves the old database to the new store (`migrateFromSembast`); a test puts its own
/// here (one that fails, one that counts how often it is called).
@visibleForTesting
Future<MigrationReport> Function({
  required Database legacy,
  required StorageBackend backend,
  MigrationOptions options,
})
migrateOld = migrateFromSembast;

/// How the old database is opened for a launch that runs on it: where it exists, and never made
/// (a test counts the calls).
@visibleForTesting
Future<Database> Function(String path) openOld = _openOld;

Future<Database> _openOld(String path) =>
    databaseFactoryIo.openDatabase(path, mode: DatabaseMode.existing);

/// How the new store is opened (a test makes it fail).
@visibleForTesting
Future<SqliteStorage> Function(String sqlite, String blobs) openNew = _openNew;

Future<SqliteStorage> _openNew(String sqlite, String blobs) =>
    SqliteStorage.open(sqlite, blobDir: blobs);

/// How a store of a launch with nothing to move is marked complete (a test makes it fail).
@visibleForTesting
Future<void> Function(StorageBackend backend) markComplete = markMigrationComplete;

/// How a file or a directory is removed (a test makes it fail: a permission cannot be relied on).
@visibleForTesting
Future<void> Function(String path) removePath = _removePath;

Future<void> _removePath(String path) async {
  final type = await FileSystemEntity.type(path);
  if (type == FileSystemEntityType.notFound) return;
  if (type == FileSystemEntityType.directory) {
    await Directory(path).delete(recursive: true);
  } else {
    await File(path).delete();
  }
}

void _say(StorageStartOptions o, String line) {
  final log = o.log;
  if (log != null) {
    log(line);
  } else {
    developer.log(line, name: 'storage');
  }
}

/// Whether something is at [path] (a file, a directory, a link).
Future<bool> _there(String path) async =>
    await FileSystemEntity.type(path, followLinks: false) != FileSystemEntityType.notFound;

/// The note kept in the new store once the old database was looked at after its move.
const _checkNs = 'app';
const _checkKey = 'legacy-check';

// What the start went through, as the rules above take it.

/// The new store cannot be opened or read, or there is nowhere to fall back to.
class _Blocked implements Exception {
  _Blocked(this.cause, this.stack);
  final Object cause;
  final StackTrace stack;
}

/// The move did not finish (the store itself works): the old database may be used.
class _MoveFailed implements Exception {
  _MoveFailed(this.cause, this.stack);
  final Object cause;
  final StackTrace stack;
}

/// Another window made the new store while this one could not: look again.
class _Again implements Exception {
  const _Again();
}

/// The lock of the move that this launch holds, and what is to let it go.
class _Session {
  MigrationLease? lease;

  Future<void> release() async {
    final l = lease;
    lease = null;
    await l?.release();
  }

  /// The lease, handed to whoever holds it for the rest of the launch.
  MigrationLease? take() {
    final l = lease;
    lease = null;
    return l;
  }
}

Future<StorageStart> startStorage({
  required String databaseName,
  StorageStartOptions options = const StorageStartOptions(),
}) async {
  final dir = options.supportPath ?? (await getApplicationSupportDirectory()).path;
  await Directory(dir).create(recursive: true);
  final files = StorageFiles(dir, databaseName);
  while (true) {
    try {
      return await _attempt(files, options);
    } on _Again {
      continue;
    } on _Blocked catch (b) {
      _say(
        options,
        'The storage cannot be opened, the old database is not used: ${b.cause}\n${b.stack}',
      );
      final ask = options.onBlocked;
      if (ask == null) throw StorageUnavailable('${b.cause}');
      await ask(_describe(files, options, b));
    }
  }
}

Future<StorageStart> _attempt(StorageFiles files, StorageStartOptions o) async {
  await _recoverOld(files);
  final oldHere = await File(files.old).exists();
  final newHere = await _there(files.sqlite);
  final session = _Session();
  SqliteStorage? store;
  try {
    try {
      store = await openNew(files.sqlite, files.blobs);
    } catch (e, st) {
      // Its file is there and does not open: the work may be only in it - never the old database.
      // Nowhere to fall back to is the same.
      if (newHere || !oldHere) throw _Blocked(e, st);
      // The file is not there and cannot be made (a full disk): nothing of the move can be
      // complete, and the old database is the data.
      _say(o, 'The new store could not be made, staying on the old one: $e\n$st');
      return await _fallback(files, o, session, null);
    }
    try {
      await _settle(store, files, oldHere, o, session);
    } on _MoveFailed catch (f) {
      _say(
        o,
        'The old database could not be moved, staying on the old one: ${f.cause}\n${f.stack}',
      );
      // Another window may have finished it while this one failed at it.
      final done = await _isComplete(store);
      if (!done) return await _fallback(files, o, session, store);
    }
    return await _ports(store, files, o, session);
  } catch (_) {
    await session.release();
    await _closeQuietly(store);
    rethrow;
  }
}

/// A database that a compaction cut short is the file `~<name>` alone: sembast puts it back when
/// it opens the database, and is not asked to here (the old file is only opened where it is).
Future<void> _recoverOld(StorageFiles files) async {
  if (await _there(files.old)) return;
  if (!await File(files.oldTemp).exists()) return;
  await File(files.oldTemp).rename(files.old);
}

Future<bool> _isComplete(SqliteStorage store) async {
  try {
    return await isMigrationComplete(store);
  } catch (e, st) {
    throw _Blocked(e, st);
  }
}

/// Bring [store] to "the migration is complete" - nothing to do, nothing to move, or the move.
/// Throws [_Blocked] when it cannot be read, [_MoveFailed] when the move does not finish.
Future<void> _settle(
  SqliteStorage store,
  StorageFiles files,
  bool oldHere,
  StorageStartOptions o,
  _Session session,
) async {
  if (await _isComplete(store)) return;
  if (!oldHere) {
    // A fresh install: nothing to move.
    try {
      await markComplete(store);
    } catch (e, st) {
      throw _Blocked(e, st);
    }
    return;
  }
  try {
    await _move(store, files, o, session);
  } catch (e, st) {
    throw _MoveFailed(e, st);
  }
}

/// This launch's turn at the old database: the lock first (another window may be moving it, or
/// running on it), then the move. On success the lock is let go; on failure it stays held (the
/// launch that falls back to the old database keeps it).
Future<void> _move(
  SqliteStorage store,
  StorageFiles files,
  StorageStartOptions o,
  _Session session,
) async {
  await o.onUpdating?.call();
  o.onProgress?.call(0);
  session.lease = await _lease(files, o);
  // Another window may have finished the move while this one waited.
  if (await isMigrationComplete(store)) {
    await session.release();
    o.onProgress?.call(1);
    return;
  }
  final legacy = await openLegacyDatabase(files.old);
  try {
    final report = await migrateOld(
      legacy: legacy,
      backend: store,
      options: MigrationOptions(
        // The lock is held here already, for the launch.
        lock: MigrationLock.inIsolate('app:${files.old}'),
        onProgress: (m) {
          final at = Legacy.known.indexOf(m.store);
          if (at < 0 || m.total <= 0) return;
          o.onProgress?.call((at + m.done / m.total) / Legacy.known.length);
        },
      ),
    );
    _say(o, 'The old database was moved: ${report.toJson()}');
  } finally {
    await legacy.close();
  }
  // "No error" is not enough: another run may have been the one that finished (or not).
  if (!await isMigrationComplete(store)) {
    throw StateError('the move of the old database ended without completing');
  }
  await session.release();
  o.onProgress?.call(1);
}

/// The lock beside the old database: at once when nobody holds it, else after the window that does
/// has ended (the person is told that this one waits, and why).
Future<MigrationLease> _lease(StorageFiles files, StorageStartOptions o) async {
  final lock = MigrationLock.beside(files.old);
  try {
    return await lock.acquire(timeout: const Duration(milliseconds: 400));
  } on TimeoutException {
    await o.onWaiting?.call(true);
    try {
      return await lock.acquire();
    } finally {
      await o.onWaiting?.call(false);
    }
  }
}

/// The launch that runs on the old database: opened where it is, held by this launch alone until
/// it ends. Throws [_Blocked] when it cannot be opened.
Future<StorageStart> _fallback(
  StorageFiles files,
  StorageStartOptions o,
  _Session session,
  SqliteStorage? store,
) async {
  if (session.lease == null) {
    // The move was not tried (the store could not be made): the lock is taken now. Another window
    // that made the store meanwhile has the say.
    session.lease = await _lease(files, o);
    if (await _there(files.sqlite)) throw const _Again();
  }
  await _closeQuietly(store);
  final Database db;
  try {
    db = await openOld(files.old);
  } catch (e, st) {
    throw _Blocked(e, st);
  }
  final lease = session.take()!;
  final storage = SembastStorage(
    db,
    land: () => _land(files, lease.release),
    onClose: lease.release,
  );
  return StorageStart(storage, failed: true);
}

/// The new store is the data: the ports, over a backend that can be replaced.
Future<StorageStart> _ports(
  SqliteStorage store,
  StorageFiles files,
  StorageStartOptions o,
  _Session session,
) async {
  await session.release();
  final storage = _portsOver(store, files);
  return StorageStart(storage, afterFirstFrame: () => _lookAtOld(storage.backend, files, o));
}

PortStorage _portsOver(SqliteStorage store, StorageFiles files) {
  final backend = SwappableBackend(store);
  return PortStorage(backend, erase: () => _erase(backend, files));
}

/// What the old database became since it was moved: looked at ONCE (the result is kept as a note
/// in the new store, and the next launches read the note and nothing else), told in the log,
/// never moved again. Nothing is written to the old database, and the one write is the note.
Future<void> _lookAtOld(StorageBackend backend, StorageFiles files, StorageStartOptions o) async {
  try {
    final kept = await backend.call('kv.get', {'ns': _checkNs, 'key': _checkKey});
    if (kept is Map) return;
    if (!await File(files.old).exists()) return;
    final s = await migrationStatus(backend, legacyPath: files.old);
    if (s.legacyChanged) {
      _say(o, 'The old database changed after it was moved (${s.note}); not moved again.');
    }
    await backend.call('kv.put', {
      'ns': _checkNs,
      'key': _checkKey,
      'json': {'v': 1, 'changed': s.legacyChanged, 'at': DateTime.now().millisecondsSinceEpoch},
    });
  } catch (e) {
    _say(o, 'The old database could not be looked at: $e');
  }
}

Future<void> _closeQuietly(SqliteStorage? store) async {
  try {
    await store?.close();
  } catch (_) {
    // Closed or never opened.
  }
}

// ---------------------------------------------------------------------------------------------
// Delete everything

/// Remove [paths] (a directory with what is in it); the first failure is thrown after the rest
/// were tried.
Future<void> _remove(Iterable<String> paths) async {
  Object? first;
  StackTrace? at;
  for (final path in paths) {
    try {
      await removePath(path);
    } catch (e, st) {
      first ??= e;
      at ??= st;
    }
  }
  if (first != null) Error.throwWithStackTrace(first, at!);
}

/// Everything the app made on a device, the new store's files and the old database's.
List<String> _everything(StorageFiles files) => [
  ...files.oldSidecars,
  files.old,
  ...files.newFiles,
  files.blobs,
];

/// "Delete everything on this device", on the ports: the contract has no call that removes what
/// it cannot list (a session of a chat that is gone, a namespace a migration carried), so the
/// new store's files go - the old database too (it holds the same data, kept only until the
/// releases that move it are behind us) - and an empty store is opened in their place.
Future<void> _erase(SwappableBackend backend, StorageFiles files) async {
  Object? failure;
  StackTrace? at;
  await backend.swap((old) async {
    await old.close();
    try {
      await _remove(_everything(files));
    } catch (e, st) {
      // Open the store that is there all the same (the app goes on); the failure is told below.
      failure = e;
      at = st;
    }
    final fresh = await openNew(files.sqlite, files.blobs);
    // Nothing of the old database is to be moved into it, whatever turns up there later.
    await markMigrationComplete(fresh);
    return fresh;
  });
  final failed = failure;
  if (failed != null) Error.throwWithStackTrace(failed, at!);
}

/// "Delete everything" on a launch that ran on the old database: the old database is closed and
/// removed with what is beside it, the new store's files too, and the app goes on with a new,
/// empty store marked complete - never on a sembast file that the next launch does not read.
Future<AppStorage> _land(StorageFiles files, Future<void> Function() letGo) async {
  // The lock is a file beside the old database: let go of it before it is removed.
  await letGo();
  Object? failure;
  StackTrace? at;
  try {
    await _remove(_everything(files));
  } catch (e, st) {
    failure = e;
    at = st;
  }
  final fresh = await openNew(files.sqlite, files.blobs);
  await markMigrationComplete(fresh);
  final next = _portsOver(fresh, files);
  if (failure != null) Error.throwWithStackTrace(StorageEraseFailed(next, failure), at!);
  return next;
}

// ---------------------------------------------------------------------------------------------
// A blocked start

StorageBlocked _describe(StorageFiles files, StorageStartOptions o, _Blocked b) {
  final save = o.save;
  return StorageBlocked(
    detail: '${b.cause}',
    export: save == null ? null : () => _exportCopy(files, save),
    quit: Platform.isLinux || Platform.isMacOS || Platform.isWindows ? () => exit(0) : null,
  );
}

/// A copy of what the store is made of, in one ZIP the person saves where they want: the new
/// store's database, its log, its folder of blobs, and the old database that is still beside it.
/// False when the person cancelled; throws when there is nothing to copy or it cannot be read.
Future<bool> _exportCopy(StorageFiles files, StorageSaveFile save) async {
  final entries = <(String, Uint8List)>[];
  var total = 0;
  Future<void> add(String path, String name) async {
    final bytes = await File(path).readAsBytes();
    total += bytes.length;
    if (total > ZipLimits.maxTotalBytes) {
      throw const ZipWriteError('too-large', 'more data than one copy can hold');
    }
    entries.add((name, bytes));
  }

  for (final path in [files.old, files.sqlite, '${files.sqlite}-wal', '${files.sqlite}-shm']) {
    if (await File(path).exists()) await add(path, p.basename(path));
  }
  final blobs = Directory(files.blobs);
  if (await blobs.exists()) {
    await for (final f in blobs.list(recursive: true, followLinks: false)) {
      if (f is File) {
        final inside = p.split(p.relative(f.path, from: files.blobs)).join('/');
        await add(f.path, '${p.basename(files.blobs)}/$inside');
      }
    }
  }
  if (entries.isEmpty) throw StateError('there is no file of the store to copy');
  final now = DateTime.now();
  String two(int n) => n.toString().padLeft(2, '0');
  final name = 'agent-data-${now.year}${two(now.month)}${two(now.day)}.zip';
  return save(name, writeZip(entries));
}
