// One migration at a time. Two instances of a desktop app (or two apps on one database) can start
// the move together: the loser waits here, then finds every store done. The lock is the OS's own
// (a lock on a file beside the old database), so a process that dies - killed, crashed, power cut
// - frees it by dying, and the other takes over from what the importState says; nothing to clean
// up, no stale lock to break.
//
// Within one process the OS lock does not exclude (POSIX locks belong to the process, not to a file
// handle), so each lock path also has a queue in this isolate.

import 'dart:async';

import 'lock_stub.dart' if (dart.library.io) 'lock_io.dart' as platform;

/// What a held lock is given back with.
abstract class MigrationLease {
  /// Let go. Safe to call twice.
  Future<void> release();
}

/// A lock around the whole migration.
abstract class MigrationLock {
  const MigrationLock();

  /// The lock for the database at [path] (the old one: a file beside it on a device; in this
  /// isolate only, where there is no file system).
  factory MigrationLock.beside(String path) => _BesideLock(path);

  /// Wait for the lock; fail with a [TimeoutException] after [timeout] (null: wait as long as it
  /// takes - the other migration may be a large one).
  Future<MigrationLease> acquire({Duration? timeout});
}

final _tails = <String, Future<void>>{};

class _BesideLock extends MigrationLock {
  const _BesideLock(this.path);
  final String path;

  @override
  Future<MigrationLease> acquire({Duration? timeout}) async {
    final key = platform.lockKey(path);
    final deadline = timeout == null ? null : DateTime.now().add(timeout);
    // This isolate's queue: whoever is ahead finishes (or fails) first.
    final before = _tails[key] ?? Future<void>.value();
    final mine = Completer<void>();
    _tails[key] = mine.future;
    void leave() {
      mine.complete();
      if (identical(_tails[key], mine.future)) _tails.remove(key);
    }

    try {
      if (deadline == null) {
        await before;
      } else {
        await before.timeout(
          deadline.difference(DateTime.now()),
          onTimeout: () => throw TimeoutException('another migration holds the lock', timeout),
        );
      }
      final file = await platform.lockFile(path, deadline);
      return _Lease(() async {
        try {
          await file.release();
        } finally {
          leave();
        }
      });
    } catch (_) {
      leave();
      rethrow;
    }
  }
}

class _Lease implements MigrationLease {
  _Lease(this._release);
  Future<void> Function()? _release;

  @override
  Future<void> release() async {
    final r = _release;
    _release = null;
    if (r != null) await r();
  }
}

/// A lock held on a file (or nothing to hold, where there are no files).
abstract class HeldFile {
  Future<void> release();
}
