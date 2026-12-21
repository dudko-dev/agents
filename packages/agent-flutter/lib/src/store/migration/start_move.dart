// The first steps of a move, in the only order that is safe: the lock, then the look at whether the
// old database is there, then the open.
//
// - The LOCK first. In a browser the open is a version bump that waits for every window and tab of
//   the previous release to close its connection, and shuts them out afterwards: only one window
//   may do that at a time, and only the window that holds the lock may write the old database.
//   A look or an open without the lock is a window that bumps the version under the one that
//   moves, or that runs on data another window is moving.
// - The LOOK second, under the lock: another window may have deleted the old database, moved it,
//   or made it while this one waited, and what was seen before the lock is not what is there now.
//   A look that cannot be finished is an error ([legacyExists]), never "not there".
// - The OPEN last: for reading (the move), or for writing (a launch that runs on the old database
//   because the move did not finish) - the same fence either way.
//
// Nothing else is to open the old database for a move or a launch. The host takes the steps through
// [startMove], and lets go of what it holds with [MigrationStart.release] (or keeps it for as long
// as the launch lasts: the launch that runs on the old database holds the lock until it ends).

import 'dart:async';

import 'package:sembast/sembast.dart' show Database;

import 'legacy_open.dart';
import 'lock.dart';

/// What [startMove] holds: the lock of the move, and the old database opened under it (null when
/// there is none).
class MigrationStart {
  MigrationStart._(this._path, this._lease, this._database, {required bool writable})
    : _writable = writable;

  final String _path;
  final MigrationLease _lease;
  Database? _database;
  bool _writable;
  bool _released = false;

  /// The old database, opened (read only, or writable when [startMove] was asked for that) - null
  /// when there is no old database: nothing to move, and the lock is still held (a fresh install
  /// marks its store complete under it, so that no other window moves while it does).
  Database? get database => _database;

  /// Whether there is an old database.
  bool get found => _database != null;

  /// Whether [database] is the writable one.
  bool get writable => _writable;

  /// Open the old database for WRITING, under the lock that is held: the move did not finish, and
  /// this launch runs on the old data (it is the data until the move is complete). The read only
  /// connection of the move is closed first. The tabs of the previous release are shut out already
  /// (the open that [startMove] made is the fence), so this waits for nobody. Never for a store that
  /// is complete: the caller looks at that first, under this same lock.
  Future<Database> openForWriting({void Function()? onBlocked}) async {
    if (_released) throw StateError('the move was let go of');
    if (_database == null) {
      throw StateError('there is no old database to run on');
    }
    final readOnly = _database!;
    _database = null;
    await readOnly.close();
    final db = await openLegacyDatabaseForWriting(_path, onBlocked: onBlocked);
    _database = db;
    _writable = true;
    return db;
  }

  /// Close what is open and let go of the lock. Safe to call twice.
  Future<void> release() async {
    if (_released) return;
    _released = true;
    final db = _database;
    _database = null;
    try {
      await db?.close();
    } finally {
      await _lease.release();
    }
  }
}

/// Take the lock of the move for the old database at [path], look for it, open it - in that order,
/// and nothing else is to open it.
///
/// [lockTimeout] gives up on the lock with a [TimeoutException] (null waits as long as the other
/// window takes: it may be a large move). [onFound] is called when the old database is there, before
/// the open - which in a browser can wait for other windows: the host puts its screen up. [onBlocked]
/// is the open's: it has to wait for connections of other windows (see [openLegacyDatabase]).
///
/// With [writable] the open is [openLegacyDatabaseForWriting]. When anything fails after the lock
/// was taken the lock is let go before the error reaches the caller.
Future<MigrationStart> startMove(
  String path, {
  Duration? lockTimeout,
  bool writable = false,
  FutureOr<void> Function()? onFound,
  void Function()? onBlocked,
}) async {
  final lease = await MigrationLock.beside(path).acquire(timeout: lockTimeout);
  try {
    if (!await legacyExists(path)) {
      return MigrationStart._(path, lease, null, writable: writable);
    }
    await onFound?.call();
    final db = writable
        ? await openLegacyDatabaseForWriting(path, onBlocked: onBlocked)
        : await openLegacyDatabase(path, onBlocked: onBlocked);
    return MigrationStart._(path, lease, db, writable: writable);
  } catch (_) {
    await lease.release();
    rethrow;
  }
}
