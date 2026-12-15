// Several instances of one app (`sync/tab.ts`): the plumbing the rest of `sync/` stands on.
//
// In a browser every tab of an origin shares IndexedDB; on a desktop two windows of one app can
// open the same database files. Nothing told one what the other did. A [SyncTab] is "this
// instance": a random id, the session locks it holds, and one hub per channel name, shared by
// everything in the instance that posts or listens under that name. A channel never delivers a
// message to the instance that posted it - only to the others.
//
// The browser core reads `navigator.locks` and `BroadcastChannel` from the page. Dart has no such
// globals, so the platform is a SEAM here: a [SyncTab] is built over a [SessionLock] (the lock
// manager) and a [SyncChannel] factory (the broadcast channel), either of which may be absent -
// then that part is a no-op, as in a browser that lacks the API. The Flutter package gives the
// platforms' own (Web Locks + BroadcastChannel on the web, a file lock + a file mailbox on a
// desktop, an in-process lock on a phone); `memory_sync.dart` is the in-memory one (tests, and
// a single-instance app).

import 'dart:async';
import 'dart:math';
import 'dart:typed_data';

import '../abort.dart';

/// What every message on a channel of this package carries: the shape's version.
const syncVersion = 1;

/// Ids that cross a channel: a tab's, a watcher's, a request's.
final syncIdRe = RegExp(r'^[A-Za-z0-9_-]{1,64}$');

final _random = Random.secure();

/// A fresh id for a tab, a watcher or a request (32 hex characters).
String newSyncId() {
  final b = Uint8List(16);
  for (var i = 0; i < b.length; i += 1) {
    b[i] = _random.nextInt(256);
  }
  return [for (final x in b) x.toRadixString(16).padLeft(2, '0')].join();
}

/// The name a database's channels and locks are under: one app's never meets another's
/// (`encodeURIComponent`, which `Uri.encodeComponent` matches).
String scopeOf(String dbName) => Uri.encodeComponent(dbName);

/// A map (the only shape a message may have) - not a list, not null.
bool isRecord(Object? value) => value is Map;

// ── the platform's seams ─────────────────────────────────────────────────────────────────────────

/// A broadcast channel of one name (`BroadcastChannel`): what one instance posts, every OTHER
/// instance that opened a channel of the same name receives - never the poster itself. Delivery
/// is asynchronous and keeps one poster's order. A message is a JSON value (maps, lists,
/// strings, numbers, booleans, null).
abstract interface class SyncChannel {
  void post(Object? message);

  /// The receiver; null stops delivery.
  set onMessage(void Function(Object? data)? handler);
  void close();
}

/// One held session lock.
abstract interface class SessionHold {
  String get name;

  /// Give the lock back; completes once the lock manager has freed it (so the next run of the
  /// session finds it free). Idempotent.
  Future<void> release();
}

/// A lock manager (the subset of Web Locks the session lock needs). Exclusive locks by name,
/// across every instance of the app that shares the database; a holder that dies (a closed tab, a
/// killed process) gives its locks back.
abstract interface class SessionLock {
  /// The lock at once when it is free (and nobody is queued for it); null otherwise. May throw
  /// when the platform refuses the lock altogether - the caller then runs unlocked.
  Future<SessionHold?> tryAcquire(String name);

  /// Wait for the lock. Throws an [AbortError] when [signal] aborts first (nothing is then held).
  Future<SessionHold> acquire(String name, {AbortSignal? signal});

  /// True while someone holds [name] EXCLUSIVELY (a run); null when it cannot be asked. A
  /// watcher reads it, it never takes the lock.
  Future<bool?> heldExclusively(String name);
}

// ── the tab ──────────────────────────────────────────────────────────────────────────────────────

/// One name's hub in a tab: shared by everything in the tab that posts or listens under it.
abstract interface class SyncHub {
  /// Post to the OTHER instances listening under this name (never to this one).
  void post(Map<String, Object?> message);

  /// Hear the other instances. Returns the unsubscribe; the channel closes with its last listener.
  void Function() listen(void Function(Object? data) listener);
}

/// This instance of the app ("the tab"): its id, the session locks it holds, its hubs.
class SyncTab {
  SyncTab({String? id, this.locks, SyncChannel Function(String name)? channels})
    : id = id ?? newSyncId(),
      _channels = channels;

  final String id;

  /// The lock manager; null where the platform has none (nothing is locked).
  final SessionLock? locks;
  final SyncChannel Function(String name)? _channels;

  /// The session locks this tab holds right now (their names).
  final Set<String> held = {};
  final Map<String, SyncHub> _hubs = {};

  /// Whether this tab can talk to the others at all (it has channels).
  bool get canBroadcast => _channels != null;

  /// The tab's hub for [name]; null where there are no channels.
  SyncHub? hubOf(String name) {
    final open = _channels;
    if (open == null) return null;
    return _hubs[name] ??= _Hub(() => open(name));
  }
}

class _Hub implements SyncHub {
  _Hub(this._open);
  final SyncChannel Function() _open;
  SyncChannel? _channel;
  final Set<void Function(Object? data)> _listeners = {};

  SyncChannel _ensure() {
    final known = _channel;
    if (known != null) return known;
    final opened = _open();
    opened.onMessage = (data) {
      for (final listener in [..._listeners]) {
        try {
          listener(data);
        } catch (_) {
          // One bad listener must not silence the others.
        }
      }
    };
    return _channel = opened;
  }

  @override
  void post(Map<String, Object?> message) {
    try {
      _ensure().post(message);
    } catch (_) {
      // A notice is best-effort: it must never break the write it reports.
    }
  }

  @override
  void Function() listen(void Function(Object? data) listener) {
    try {
      _ensure();
    } catch (_) {
      return () {};
    }
    _listeners.add(listener);
    return () {
      _listeners.remove(listener);
      final channel = _channel;
      if (_listeners.isEmpty && channel != null) {
        channel.onMessage = null;
        channel.close();
        _channel = null;
      }
    };
  }
}

/// Where a store's instances meet: the tab and the database's name (`dbName` in the browser
/// core). A store that has one shares its data with the app's other instances - its writes are
/// announced (`postStorageChange`), and a run of a session in it is locked (`sessionLock`).
class SyncScope {
  SyncScope(this.tab, this.dbName) {
    if (dbName.isEmpty) throw ArgumentError('a SyncScope needs a database name');
  }
  final SyncTab tab;
  final String dbName;
}

/// A store the app's instances share (`IndexedDBStore` and its `dbName`): the runner locks a
/// session of a `memory` that implements it and has a [sync] scope.
abstract interface class SharedStore {
  /// Null: this store is not shared (nothing is locked or announced).
  SyncScope? get sync;
}

/// True while [locks] says someone holds [name] exclusively; null when it cannot be asked.
Future<bool?> heldExclusively(SessionLock locks, String name) async {
  try {
    return await locks.heldExclusively(name);
  } catch (_) {
    return null;
  }
}

/// Wait for [future] or [signal], whichever comes first (an [AbortError] for the signal).
Future<T> untilAborted<T>(Future<T> future, AbortSignal? signal) {
  if (signal == null) return future;
  if (signal.aborted) return Future.error(signal.reason ?? AbortError());
  final done = Completer<T>();
  final remove = signal.addListener(() {
    if (!done.isCompleted) done.completeError(signal.reason ?? AbortError());
  });
  future.then(
    (v) {
      remove();
      if (!done.isCompleted) done.complete(v);
    },
    onError: (Object e, StackTrace st) {
      remove();
      if (!done.isCompleted) done.completeError(e, st);
    },
  );
  return done.future;
}
