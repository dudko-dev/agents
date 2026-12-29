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
// - Nothing that goes wrong leaves the person on the "updating" screen for ever: any failure of an
//   attempt that is not "look again" is a blocked start (the screen with Try again).
// - A window that had to wait for the lock starts its attempt again once it has it: what it saw
//   before is not what it finds (the other window may have moved, or erased, everything). The
//   "updating" screen says that it waits, whatever it waits at (the move, a compaction put back, a
//   store that could not be made): the screen is shown by the first thing that needs it.
// - "Delete everything" removes the old database FIRST, while the new store is open, complete and
//   untouched: when the old file cannot be removed the erase stops there, and the store - which
//   is marked complete - never moves it again. Only then are the new store's files removed.
// - The lock and owner files beside the old database are never removed by an erase: whoever holds
//   them is held up by them, and the lock's release removes the owner file.

import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ZipLimits, ZipWriteError, writeZip;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart'
    show SqliteStorage, StorageBackend;
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sembast/sembast_io.dart';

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

/// The most the copy of a blocked start holds (a test makes it small).
@visibleForTesting
int copyLimit = ZipLimits.maxTotalBytes;

/// How a file or a directory is removed (a test makes it fail: a permission cannot be relied on).
@visibleForTesting
Future<void> Function(String path) removePath = _removePath;

/// What is at [path] may go by itself in the middle of it, or be held for a moment by something else
/// (a virus check, a backup or an index of the system's, a folder just written into): looked at and
/// tried again before the failure is told.
Future<void> _removePath(String path) async {
  for (var left = 4; ; left--) {
    // Asked each time: "not found" may be of a file inside a folder that is still there.
    final type = await FileSystemEntity.type(path, followLinks: false);
    if (type == FileSystemEntityType.notFound) return;
    try {
      await (type == FileSystemEntityType.directory ? Directory(path) : File(path)).delete(
        recursive: type == FileSystemEntityType.directory,
      );
      return;
    } on FileSystemException {
      if (left == 0) rethrow;
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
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

/// Whether the "updating" screen is up: `onUpdating` was called and nothing took its place since.
/// It is shown once, by whatever needs it first - the move, or a wait for another window.
class _Screen {
  bool up = false;

  Future<void> show(StorageStartOptions o) async {
    if (up) return;
    await o.onUpdating?.call();
    up = true;
  }
}

/// The lock of the move that this launch holds, and what is to let it go.
class _Session {
  _Session(this.screen);

  final _Screen screen;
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
  StorageFiles? files;
  final screen = _Screen();
  while (true) {
    try {
      files ??= await _prepare(databaseName, options);
      return await _attempt(files, options, screen);
    } on _Again {
      continue;
    } catch (e, st) {
      // Whatever it was - a file that cannot be made, a lock that cannot be taken, a disk that is
      // full - the person gets the screen and a way to try again, never a screen that waits for
      // ever.
      final b = e is _Blocked ? e : _Blocked(e, st);
      _say(
        options,
        'The storage cannot be opened, the old database is not used: ${b.cause}\n${b.stack}',
      );
      final ask = options.onBlocked;
      if (ask == null) throw StorageUnavailable('${b.cause}');
      // The screen that asks takes the place of the "updating" one.
      screen.up = false;
      await ask(_describe(files, options, b));
    }
  }
}

Future<StorageFiles> _prepare(String databaseName, StorageStartOptions options) async {
  final dir = options.supportPath ?? (await getApplicationSupportDirectory()).path;
  await Directory(dir).create(recursive: true);
  return StorageFiles(dir, databaseName);
}

Future<StorageStart> _attempt(StorageFiles files, StorageStartOptions o, _Screen screen) async {
  await _recoverOld(files, o, screen);
  final oldHere = await File(files.old).exists();
  final newHere = await _there(files.sqlite);
  final session = _Session(screen);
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
      return await _fallback(files, o, session, null, newHere: newHere);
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
      if (!done) return await _fallback(files, o, session, store, newHere: newHere);
    }
    return await _ports(store, files, o, session);
  } catch (_) {
    await session.release();
    await _closeQuietly(store);
    rethrow;
  }
}

/// A database that a compaction cut short is the file `~<name>` alone: sembast puts it back when
/// it opens the database, and is not asked to here (the old file is only opened where it is). A
/// rename is a write to the old database's files, so it is made under the lock: another window
/// may be at the same files.
Future<void> _recoverOld(StorageFiles files, StorageStartOptions o, _Screen screen) async {
  if (await _there(files.old)) return;
  if (!await File(files.oldTemp).exists()) return;
  final lease = await _lease(files, o, screen);
  try {
    if (!await _there(files.old) && await File(files.oldTemp).exists()) {
      await File(files.oldTemp).rename(files.old);
    }
  } finally {
    await lease.release();
  }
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
  } on _Again {
    rethrow;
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
  await session.screen.show(o);
  o.onProgress?.call(0);
  // A wait for another window ends the attempt (`_Again`): it starts over, with the store opened
  // afresh and the files looked at again. Nothing that was seen before the wait is used after it.
  session.lease = await _lease(files, o, session.screen, beforeWait: () => _closeQuietly(store));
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

/// The lock beside the old database: at once when nobody holds it. When another window does, the
/// person is told that this one waits, and why ([beforeWait] lets go of what it has open first;
/// the "updating" screen that says it is put up if no one has yet: a wait that comes before any
/// move has none); after the wait the lock is given back and the attempt starts over (`_Again`).
Future<MigrationLease> _lease(
  StorageFiles files,
  StorageStartOptions o,
  _Screen screen, {
  Future<void> Function()? beforeWait,
}) async {
  final lock = MigrationLock.beside(files.old);
  try {
    return await lock.acquire(timeout: const Duration(milliseconds: 400));
  } on TimeoutException {
    await beforeWait?.call();
    await screen.show(o);
    await o.onWaiting?.call(true);
    final MigrationLease lease;
    try {
      lease = await lock.acquire();
    } finally {
      await o.onWaiting?.call(false);
    }
    await lease.release();
    throw const _Again();
  }
}

/// The launch that runs on the old database: opened where it is, held by this launch alone until
/// it ends. Throws [_Blocked] when it cannot be opened. [newHere] is whether the new store's file
/// was there before this attempt.
Future<StorageStart> _fallback(
  StorageFiles files,
  StorageStartOptions o,
  _Session session,
  SqliteStorage? store, {
  required bool newHere,
}) async {
  if (session.lease == null) {
    // The move was not tried (the store could not be made, or the lock could not be had): the
    // lock is taken now.
    session.lease = await _lease(files, o, session.screen, beforeWait: () => _closeQuietly(store));
    if (await _there(files.sqlite)) {
      // Another window that made the store meanwhile has the say. Or it is this attempt's own
      // failed open that made the file: the opener creates it before it can fail (a file system
      // that refuses WAL, a migrator that fails) - a stub with no store in it, which is removed,
      // or the launch would find a store that does not open and be blocked at every start.
      final stub = store == null && !newHere && await _removeStub(files);
      if (!stub) throw const _Again();
    }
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
    land: (closeOld) => _land(files, closeOld, lease.release),
    onClose: lease.release,
  );
  return StorageStart(storage, failed: true);
}

/// Removes the new store's file that a failed open of THIS attempt left, with its log, its shared
/// memory and an empty folder of blobs - and only that: never a file with a schema version in its
/// header, with committed data in its log, or with blobs beside it. False when it is not removed.
Future<bool> _removeStub(StorageFiles files) async {
  try {
    if (await FileSystemEntity.type(files.sqlite, followLinks: false) !=
        FileSystemEntityType.file) {
      return false;
    }
    final raf = await File(files.sqlite).open();
    final Uint8List head;
    try {
      head = await raf.read(100);
    } finally {
      await raf.close();
    }
    // What this code makes of a store stamps its schema version in the header (`user_version`,
    // four bytes at 60) together with the `meta` row.
    if (head.length >= 64 && ByteData.sublistView(head).getInt32(60) != 0) return false;
    final log = File('${files.sqlite}-wal');
    if (await log.exists() && await log.length() > 0) return false;
    final blobs = Directory(files.blobs);
    if (await blobs.exists() && !await blobs.list().isEmpty) return false;
    await _remove([
      files.sqlite,
      '${files.sqlite}-wal',
      '${files.sqlite}-shm',
      '${files.sqlite}-journal',
      files.blobs,
    ]);
    return true;
  } catch (_) {
    return false;
  }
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
  return StorageStart(
    storage,
    afterFirstFrame: () {
      storage.collectBlobs();
      return _lookAtOld(storage.backend, files, o);
    },
  );
}

PortStorage _portsOver(SqliteStorage store, StorageFiles files) {
  final backend = SwappableBackend(store);
  final erasing = _Erasing();
  return PortStorage(backend, erase: () => _erase(backend, files, erasing));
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

/// What an erase removes of the old database: its file and sembast's compacting file - but not the
/// lock and owner files beside it (`<old>.migrate.lock`, `.migrate.owner`): whoever holds them is
/// held up by them (a lock file removed while it is held is a lock nobody else can see), and the
/// owner file goes with the lock's release.
List<String> _oldFiles(StorageFiles files) => [files.oldTemp, files.old];

/// What an erase removes of the new store: its database, its log and the bytes of its blobs.
List<String> _newFiles(StorageFiles files) => [...files.newFiles, files.blobs];

/// What an erase of the ports knows from the one before.
class _Erasing {
  /// The last erase made no new store ([StorageLost]): nothing is open under the page.
  bool lost = false;
}

/// "Delete everything on this device", on the ports: the contract has no call that removes what
/// it cannot list (a session of a chat that is gone, a namespace a migration carried), so the
/// new store's files go - the old database too (it holds the same data, kept only until the
/// releases that move it are behind us) - and an empty store is opened in their place.
///
/// The ORDER is what keeps the deleted data deleted: the old database is the data of any launch
/// whose new store is missing or not complete, so it goes FIRST, while the new store is open,
/// complete and untouched. When the old file cannot be removed (it is in use) the erase stops
/// there, with that failure: the store is as it was - complete, so that the old file is never
/// moved into it - and a restart finds what it found. Only after the old files are gone are the
/// new store's removed and an empty one made; if that cannot be done the storage is lost
/// ([StorageLost]: its files are gone and nothing is open), and there is no old database left
/// for a restart to move back.
///
/// The one case where there is no store to keep is a try after [StorageLost]: the old file that
/// cannot be removed then does not stop it - the way out is a new store, marked complete (an old
/// file that is left is never moved into it) - and the failure is told after.
Future<void> _erase(SwappableBackend backend, StorageFiles files, _Erasing erasing) async {
  Object? failure;
  StackTrace? at;
  try {
    await _remove(_oldFiles(files));
  } catch (e, st) {
    if (!erasing.lost) rethrow;
    failure = e;
    at = st;
  }
  await backend.swap((old) async {
    await old.close();
    try {
      await _remove(_newFiles(files));
    } catch (e, st) {
      // Open the store that is there all the same (the app goes on); the failure is told below.
      failure ??= e;
      at ??= st;
    }
    try {
      return await _openEmpty(files);
    } on StorageLost {
      erasing.lost = true;
      rethrow;
    }
  });
  erasing.lost = false;
  final failed = failure;
  if (failed != null) Error.throwWithStackTrace(failed, at!);
}

/// A new store, empty, marked complete (nothing of the old database is to be moved into it,
/// whatever turns up there later). [StorageLost] when it cannot be had.
Future<SqliteStorage> _openEmpty(StorageFiles files) async {
  final SqliteStorage fresh;
  try {
    fresh = await openNew(files.sqlite, files.blobs);
  } catch (e, st) {
    Error.throwWithStackTrace(StorageLost(e), st);
  }
  try {
    await markComplete(fresh);
  } catch (e, st) {
    await _closeQuietly(fresh);
    Error.throwWithStackTrace(StorageLost(e), st);
  }
  return fresh;
}

/// "Delete everything" on a launch that ran on the old database: the app goes on with a new,
/// empty store marked complete - never on a sembast file that the next launch does not read. The
/// new store is made FIRST, while the old database is still the page's (if it cannot be made
/// there is somewhere to go on); then the old database is closed and removed. The lock beside it
/// is kept until all that is done, so that a window that waits for it finds the end, not the
/// middle.
///
/// Once the fresh store is made and marked complete there is no way back to the old database: a
/// page that went on with it would write a file that the next launch does not read, under a store
/// that hides it. So an old database that cannot be closed is a failure like a file that cannot be
/// removed - told, with the fresh store to go on with - and the old files are removed all the same;
/// one that stays is never moved into the complete store.
Future<AppStorage> _land(
  StorageFiles files,
  Future<void> Function() closeOld,
  Future<void> Function() letGo,
) async {
  Object? failure;
  StackTrace? at;
  try {
    await _remove(_newFiles(files));
  } catch (e, st) {
    failure = e;
    at = st;
  }
  final SqliteStorage fresh;
  try {
    fresh = await _openEmpty(files);
  } on StorageLost catch (lost, st) {
    // Nothing is lost: the old database is untouched and open, and this launch goes on with it.
    Error.throwWithStackTrace(lost.cause, st);
  }
  try {
    await closeOld();
  } catch (e, st) {
    failure ??= e;
    at ??= st;
  }
  try {
    await _remove(_oldFiles(files));
  } catch (e, st) {
    failure ??= e;
    at ??= st;
  }
  try {
    await letGo();
  } catch (e, st) {
    failure ??= e;
    at ??= st;
  }
  final next = _portsOver(fresh, files);
  if (failure != null) Error.throwWithStackTrace(StorageEraseFailed(next, failure), at!);
  return next;
}

// ---------------------------------------------------------------------------------------------
// A blocked start

StorageBlocked _describe(StorageFiles? files, StorageStartOptions o, _Blocked b) {
  final save = o.save;
  return StorageBlocked(
    detail: '${b.cause}',
    folder: files == null ? null : p.dirname(files.sqlite),
    export: save == null || files == null ? null : () => _exportCopy(files, save),
    quit: Platform.isLinux || Platform.isMacOS || Platform.isWindows ? () => exit(0) : null,
  );
}

/// A copy of what the store is made of, in one ZIP the person saves where they want: the new
/// store's database, its log, its folder of blobs, and the old database that is still beside it.
/// False when the person cancelled; throws when there is nothing to copy, it cannot be read, or it
/// is more than one copy holds ([StorageCopyTooLarge]: the folder is then copied by hand).
Future<bool> _exportCopy(StorageFiles files, StorageSaveFile save) async {
  final folder = p.dirname(files.sqlite);
  final entries = <(String, Uint8List)>[];
  var total = 0;
  Future<void> add(String path, String name) async {
    total += await File(path).length();
    if (total > copyLimit) throw StorageCopyTooLarge(folder);
    entries.add((name, await File(path).readAsBytes()));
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
  final Uint8List zip;
  try {
    zip = writeZip(entries);
  } on ZipWriteError {
    // Too many files, or a name or a size the format cannot hold.
    throw StorageCopyTooLarge(folder);
  }
  return save(name, zip);
}
