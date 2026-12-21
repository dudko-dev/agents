// One migration at a time. Two instances of a desktop app (or two apps on one database) can start
// the move together: the loser waits here, then finds every store done.
//
// Three things keep two migrations apart, each for what the others cannot:
//
// - a queue in this ISOLATE (a lock path's waiters take turns, in order);
// - an owner file (`<database>.migrate.owner`, created exclusively, its time kept fresh while the
//   migration runs) for the other isolates of this PROCESS, which the OS lock cannot tell apart
//   from each other: POSIX locks belong to the process, not to a file handle, and closing any
//   handle of the file drops the lock of all of them;
// - the OS's own lock on a file beside the old database (`<database>.migrate.lock`) for other
//   PROCESSES: a process that dies - killed, crashed, power cut - frees it by dying, and an owner
//   file is judged left behind only when the OS lock says its process is gone.
//
// In a browser the third is a Web Lock (`lock_web.dart`): one lock of the origin, held by one tab,
// window or worker at a time, and given back by the browser when the tab that holds it is closed or
// crashes - there are no files, no owner to be left behind, and no other process than the browser's.
//
// None of them is the only thing between two migrations and a lost write: the migration itself
// looks, before each store and at every checkpoint, at whether another run finished what it is
// doing (`engine.dart`). Even so, run it from ONE isolate.

import 'dart:async';

import 'lock_stub.dart'
    if (dart.library.io) 'lock_io.dart'
    if (dart.library.js_interop) 'lock_web.dart'
    as platform;

/// What a held lock is given back with.
abstract class MigrationLease {
  /// Let go. Safe to call twice.
  Future<void> release();
}

/// A lock around the whole migration.
abstract class MigrationLock {
  const MigrationLock();

  /// The lock for the database at [path] (the old one: files beside it on a device; a Web Lock of
  /// that name in a browser, which throws an [UnsupportedError] where there are no Web Locks - the
  /// move is then not made, rather than made without a lock between the windows).
  ///
  /// The owner file's time is kept fresh every [heartbeat] by the migration that holds the lock;
  /// one that has not been touched for [staleAfter] and whose process is gone is left behind, and
  /// taken over - for an owner of ANOTHER process, when its OS lock is free (a time in the future,
  /// from a clock that was set back, does not hold it); for one of THIS process (an isolate that
  /// was killed, or one that is only stopped) by the waiter's own monotonic clock: [staleAfter]
  /// from when it first saw the file as it is, whatever the file's time says. Both are for tests;
  /// the defaults are right for an app.
  factory MigrationLock.beside(
    String path, {
    Duration heartbeat = const Duration(seconds: 1),
    Duration staleAfter = const Duration(seconds: 10),
  }) => _QueuedLock(
    platform.lockKey(path),
    (deadline) => platform.lockFile(path, deadline, heartbeat, staleAfter),
  );

  /// A lock between the callers of this isolate only (no file, no other process or isolate).
  factory MigrationLock.inIsolate(String key) =>
      _QueuedLock('isolate:$key', (_) async => platform.nothing());

  /// Wait for the lock; fail with a [TimeoutException] after [timeout] (null: wait as long as it
  /// takes - the other migration may be a large one).
  Future<MigrationLease> acquire({Duration? timeout});
}

final _tails = <String, Future<void>>{};

class _QueuedLock extends MigrationLock {
  const _QueuedLock(this.key, this.hold);

  /// What this isolate's queue is kept under.
  final String key;

  /// Take what the queue does not cover.
  final Future<HeldFile> Function(DateTime? deadline) hold;

  @override
  Future<MigrationLease> acquire({Duration? timeout}) async {
    final deadline = timeout == null ? null : DateTime.now().add(timeout);
    // This isolate's queue: whoever is ahead finishes (or fails) first.
    final before = _tails[key] ?? Future<void>.value();
    final mine = Completer<void>();
    _tails[key] = mine.future;
    void leave() {
      if (!mine.isCompleted) mine.complete();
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
      final held = await hold(deadline);
      return _Lease(() async {
        try {
          await held.release();
        } finally {
          leave();
        }
      });
    } catch (_) {
      // This caller gives up, but the one ahead of it may still hold the lock: whoever waits
      // behind this caller is let in when that one is done, not now.
      unawaited(before.whenComplete(leave));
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

/// A lock held on files (or nothing to hold, where there are no files).
abstract class HeldFile {
  Future<void> release();
}
