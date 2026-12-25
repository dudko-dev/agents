// The public synchronous store and its async twin that keeps the database in an isolate.
import 'dart:async';
import 'dart:isolate';

import 'package:dudko_agent_store/ports.dart';

import 'core.dart';

/// The store, synchronous: every call runs on the calling isolate and blocks it (a statement waits
/// up to the busy timeout for another process). Use it in a worker isolate, a CLI, a test;
/// [SqliteStorage] is the one for a UI isolate.
final class SqliteStore {
  SqliteStore._(this._core);

  /// Opens (creating) the database at [path]; the bytes of blobs go to `<path>-blobs` unless
  /// [blobDir] says otherwise. A database of a newer schema than this code is `schema_too_new`.
  factory SqliteStore.open(
    String path, {
    int busyTimeoutMs = 15000,
    String? blobDir,
    int Function()? clock,
  }) => SqliteStore._(
    StoreCore.open(
      path,
      StoreOptions(busyTimeoutMs: busyTimeoutMs, blobDir: blobDir, clock: clock),
    ),
  );

  final StoreCore _core;

  String get path => _core.path;

  /// One operation of the ports. Throws a [StorageError].
  Object? call(String op, Map<String, Object?> args) => _core.call(op, args);

  /// The notices of the calls that committed since the last time, oldest first.
  List<StorageNotice> takeNotices() {
    final out = List<StorageNotice>.of(_core.notices);
    _core.notices.clear();
    return out;
  }

  /// Empties the WAL, which still holds pages as they were before a delete or an overwrite.
  /// Nobody is waited for: false when another connection was in the way. [close] does it too.
  bool truncateWal() => _core.truncateWal();

  void close() => _core.close();
}

/// The store, asynchronous: the database lives in its own isolate, so a write that waits for
/// another process never blocks the caller's isolate.
final class SqliteStorage implements StorageBackend {
  SqliteStorage._(this._worker, this._requests, this._replies, this._exited);

  final Isolate _worker;
  final SendPort _requests;
  final ReceivePort _replies;

  /// Completes when the worker isolate is gone, however it went.
  final Future<void> _exited;
  final Map<int, Completer<Object?>> _waiting = {};
  final StreamController<StorageNotice> _notices = StreamController.broadcast(sync: true);
  int _next = 0;
  bool _closed = false;

  /// The worker stopped without [close]: nothing more will be answered.
  bool _gone = false;
  Timer? _scrub;

  /// Opens the store in a new isolate. See [SqliteStore.open] for the arguments.
  ///
  /// [scrubAfter] is how long after the opening the store blanks what old tombstones still hold
  /// ([scrubTombstones]), so that it is not in the way of the first screen; null for not at all.
  ///
  /// [truncateWalAfter] is how long the store is left without a call before its WAL, which still
  /// holds what was there before a delete or an overwrite, is emptied ([SqliteStore.truncateWal]);
  /// null for only at [close].
  static Future<SqliteStorage> open(
    String path, {
    int busyTimeoutMs = 15000,
    String? blobDir,
    Duration? scrubAfter = const Duration(seconds: 3),
    Duration? truncateWalAfter = const Duration(seconds: 2),
  }) async {
    final ready = ReceivePort();
    final exit = ReceivePort();
    // One message, which closes the port.
    final exited = exit.first;
    final worker = await Isolate.spawn(_run, [
      ready.sendPort,
      path,
      busyTimeoutMs,
      blobDir,
      truncateWalAfter,
    ], onExit: exit.sendPort);
    final first = await ready.first;
    ready.close();
    if (first is List && first.first == 'error') {
      exited.ignore();
      exit.close();
      throw StorageError(first[1] as String, first[2] as String);
    }
    final replies = ReceivePort();
    (first as SendPort).send(replies.sendPort);
    final s = SqliteStorage._(worker, first, replies, exited);
    replies.listen(s._onReply);
    unawaited(exited.then((_) => s._onExit()));
    if (scrubAfter != null) {
      // A store that was closed meanwhile, or a failure: the next opening goes on.
      s._scrub = Timer(
        scrubAfter,
        () => s.scrubTombstones().then<void>((_) {}, onError: (Object _) {}),
      );
    }
    return s;
  }

  /// Rows one transaction of the scrub looks at: what a write of the app waits behind.
  static const int _scrubBatch = 500;

  /// Blanks what tombstones still hold - rows deleted before a delete blanked them, or by an older
  /// build open beside this one - with `tombstones.scrub`, a batch a transaction and the app's own
  /// calls between them. Answers how many rows it blanked. [open] runs it once, after
  /// `scrubAfter`; stopped anywhere, the next run does what is left.
  Future<int> scrubTombstones() async {
    var blanked = 0;
    String? cursor;
    while (!_closed) {
      final r =
          await call('tombstones.scrub', {'limit': _scrubBatch, 'cursor': ?cursor})
              as Map<Object?, Object?>;
      blanked += r['scrubbed']! as int;
      cursor = r['next'] as String?;
      if (cursor == null) break;
      await Future<void>.delayed(Duration.zero);
    }
    return blanked;
  }

  void _onReply(Object? m) {
    final r = m! as List<Object?>;
    final id = r[0]! as int;
    for (final n in r[4]! as List<Object?>) {
      final j = n! as Map<String, Object?>;
      _notices.add(
        StorageNotice(
          j['kind']! as String,
          j['op']! as String,
          key: j['key'] as String?,
          namespace: j['namespace'] as String?,
        ),
      );
    }
    final c = _waiting.remove(id);
    if (c == null) return;
    if (r[1] == true) {
      c.complete(r[2]);
    } else {
      c.completeError(StorageError(r[2]! as String, r[3]! as String));
    }
  }

  static StorageError _stopped() => StorageError('internal', 'the storage worker stopped');

  // After its last replies: an isolate's messages arrive in the order it sent them.
  void _onExit() {
    // [close] ends the worker itself, and answers for what is left.
    if (_closed) return;
    _gone = true;
    _scrub?.cancel();
    for (final c in _waiting.values) {
      c.completeError(_stopped());
    }
    _waiting.clear();
  }

  @override
  Stream<StorageNotice> get notices => _notices.stream;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) {
    if (_closed) throw StateError('the storage is closed');
    if (_gone) return Future.error(_stopped());
    final id = _next++;
    final c = Completer<Object?>();
    _waiting[id] = c;
    _requests.send([id, op, args]);
    return c.future;
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _scrub?.cancel();
    _requests.send(null);
    await _exited;
    _replies.close();
    await _notices.close();
    for (final c in _waiting.values) {
      c.completeError(StateError('the storage was closed'));
    }
    _waiting.clear();
    _worker.kill();
  }

  static void _run(List<Object?> init) {
    final ready = init[0]! as SendPort;
    final SqliteStore store;
    try {
      store = SqliteStore.open(
        init[1]! as String,
        busyTimeoutMs: init[2]! as int,
        blobDir: init[3] as String?,
      );
    } on StorageError catch (e) {
      ready.send(['error', e.code, e.message]);
      return;
    } catch (e) {
      ready.send(['error', 'internal', '$e']);
      return;
    }
    final inbox = ReceivePort();
    ready.send(inbox.sendPort);
    SendPort? out;
    final after = init[4] as Duration?;
    Timer? idle;
    // Once no call has come for [after]; again later while another connection is in the way.
    void whenIdle() {
      idle?.cancel();
      if (after == null) return;
      idle = Timer(after, () {
        if (!store.truncateWal()) whenIdle();
      });
    }

    // Also with no call at all: a process that was killed leaves its WAL.
    whenIdle();
    inbox.listen((m) {
      if (m is SendPort) {
        out = m;
        return;
      }
      if (m == null) {
        idle?.cancel();
        store.close();
        inbox.close();
        return;
      }
      final r = m as List<Object?>;
      final id = r[0]! as int;
      List<Object?> reply;
      try {
        final result = store.call(r[1]! as String, (r[2]! as Map).cast<String, Object?>());
        reply = [id, true, result, null];
      } on StorageError catch (e) {
        reply = [id, false, e.code, e.message];
      } catch (e) {
        reply = [id, false, 'internal', '$e'];
      }
      out!.send([
        ...reply,
        [for (final n in store.takeNotices()) n.toJson()],
      ]);
      whenIdle();
    });
  }
}
