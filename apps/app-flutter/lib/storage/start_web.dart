// The start of the web: the storage ports over IndexedDB (`dudko_agent_store_indexeddb`), in a
// database beside the old one - and, once, the move of what the old database (sembast_web, in
// IndexedDB too) holds. It is `start_io.dart`'s start with a browser's parts, and keeps its rules:
//
// - The move runs here, once per launch at most, BEFORE any store of the app exists: nothing writes
//   the new store, and nothing writes the old database, while it goes.
// - Complete (`isMigrationComplete`): from then on the app writes the new store and never the old
//   database again. A launch without an old database (a fresh install) marks it complete at once.
// - The old database is the data ONLY while the move is not complete: a launch falls back to it
//   (writable, as every release before the ports ran) when the new store is not there yet, or when
//   it opens and is not complete - and the move failed. This launch then writes nothing to the new
//   store, the person is told, the next launch tries again, and the launch holds the move's lock
//   (a Web Lock) until it ends, so that no other window completes the move under it.
// - A new store that is there and cannot be opened or read is NEVER answered with the old database
//   (it may hold the only copy of the work since the move): the start is blocked, and the person
//   is told. "There" includes "the browser cannot say" (`Existence.unknown`: Firefox before 126
//   has no list of databases): what cannot be seen is not taken for absent.
// - The old database is touched only through `startMove` (the Web Lock, then the look at whether it
//   is there, then the open - the only safe order), and never made (the look makes nothing). A
//   launch whose store is complete never takes the lock and never opens it.
// - A move needs room: before the first record is written the browser's quota is held against twice
//   the size of what the old database holds ([_checkRoom]). Less, or an estimate the browser will
//   not give, is a move that did not finish: the launch runs on the old data and asks again at the
//   next. The same is true of a move the browser cuts short once it began.
// - Nothing that goes wrong leaves the person on the "updating" screen for ever: any failure of an
//   attempt that is not "look again" is a blocked start (the screen with Try again).
// - A window that had to wait for the lock starts its attempt again once it has it: what it saw
//   before is not what it finds.
// - "Delete everything" removes the old database FIRST, while the new store is open, complete and
//   untouched: when the old database cannot be removed the erase stops there, and the store - which
//   is marked complete - never moves it again. Only then is the new store deleted and an empty one
//   made, marked complete.
//
// What is the web's own:
//
// - There are no files: both databases are IndexedDB databases, by name. The old one is the
//   database `openAgentDatabase(name:)` opened; the new one is the name without its extension,
//   plus `-store`.
// - The old database is shared with the TABS of the previous release, which hold it open and do
//   not let go (sembast_web ignores `versionchange`). The open `startMove` makes shuts them out
//   (IndexedDB version 3: the previous release cannot open it at all afterwards) and waits for them
//   to close; while it does, the person is told that another window is open (`onWaiting`). A launch
//   that runs on the old database opens it for writing under the same lock
//   (`MigrationStart.openForWriting`). The whole account is in `dudko_agent_flutter`'s
//   `src/store/migration/legacy_idb_web.dart` and `start_move.dart`.
// - The lock is a Web Lock, one holder across every tab of the origin; where there are none the
//   move is not made (the start is blocked).
// - Another tab or window can take the database from under this one (it deletes it with "Delete
//   everything", a newer release upgrades it, the person clears the site's data). The store says
//   so (`onDetached`) and the start passes it on as [StorageStart.detached]: the app shows its
//   screen at once, instead of failing on the next save.
// - There is no folder to copy and no way to quit: [StorageBlocked] carries none.
// - The web app is not rolled back to an older build once this start is deployed (see the README's
//   release checklist): the old database is shut away from it, and the new store is unknown to it.

import 'dart:async';
import 'dart:developer' as developer;
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart'
    show
        Existence,
        IdbErrorCode,
        IndexedDbStorage,
        RemoteNotice,
        StorageBackend,
        StorageError,
        StorageNotice;
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:sembast/sembast.dart' show Database;
import 'package:web/web.dart' as web;

import 'app_storage.dart';
import 'old_size.dart';
import 'start_types.dart';
import 'swappable_backend.dart';

/// The two databases of one start.
class StorageNames {
  StorageNames(String databaseName) : old = databaseName, store = _storeName(databaseName);

  /// The sembast_web database of every release before the storage ports.
  final String old;

  /// The new store (IndexedDB), beside it.
  final String store;

  static String _storeName(String databaseName) {
    final dot = databaseName.lastIndexOf('.');
    final stem = dot > 0 ? databaseName.substring(0, dot) : databaseName;
    return '$stem-store';
  }
}

/// What moves the old database to the new store (`migrateFromSembast`); a test puts its own here
/// (one that fails, one that counts how often it is called).
@visibleForTesting
Future<MigrationReport> Function({
  required Database legacy,
  required StorageBackend backend,
  MigrationOptions options,
})
migrateOld = migrateFromSembast;

/// The first steps of a move (`startMove`: the Web Lock, then the look at whether the old database
/// is there, then the open of it, shut away from the tabs of the previous release and never made).
/// Nothing else of the app opens the old database: a test counts the calls or makes it fail.
@visibleForTesting
Future<MigrationStart> Function(
  String path, {
  Duration? lockTimeout,
  bool writable,
  FutureOr<void> Function()? onFound,
  void Function()? onBlocked,
})
startOld = startMove;

/// How the old database is opened for writing, for a launch that runs on it (the move did not
/// finish): under the lock the launch holds, at the version the move's open has already given it.
@visibleForTesting
Future<Database> Function(MigrationStart start, {void Function()? onBlocked}) openOld =
    (start, {onBlocked}) => start.openForWriting(onBlocked: onBlocked);

/// What the browser says about its room for this origin: the quota and what is used of it, in
/// bytes; null when it would not say.
@visibleForTesting
Future<({int quota, int usage})?> Function() storageEstimate = _estimate;

Future<({int quota, int usage})?> _estimate() async {
  try {
    final e = await web.window.navigator.storage.estimate().toDart;
    final quota = e.quota;
    final usage = e.usage;
    return (quota: quota, usage: usage);
  } catch (_) {
    // No storage manager (an insecure page, an old browser), or a refusal.
    return null;
  }
}

/// How large the old database is (a test says it is larger than the room).
@visibleForTesting
Future<int> Function(Database db) measureOld = oldDatabaseSize;

/// How the new store is opened (a test makes it fail).
@visibleForTesting
Future<IndexedDbStorage> Function(String name, {void Function()? onBlocked}) openNew = _openNew;

Future<IndexedDbStorage> _openNew(String name, {void Function()? onBlocked}) =>
    IndexedDbStorage.open(name, onBlocked: onBlocked);

/// How a store of a launch with nothing to move is marked complete (a test makes it fail).
@visibleForTesting
Future<void> Function(StorageBackend backend) markComplete = markMigrationComplete;

/// How the old database is removed ("Delete everything"; a test makes it fail).
@visibleForTesting
Future<void> Function(String name) removeOld = deleteLegacyDatabase;

/// How the new store's database is deleted ("Delete everything"; a test makes it fail).
@visibleForTesting
Future<void> Function(String name) removeNew = _removeNew;

/// How long a delete may be held up by a window that does not let go before it is given up on.
@visibleForTesting
Duration deleteWait = const Duration(seconds: 10);

Future<void> _removeNew(String name) {
  final stuck = Completer<void>();
  Timer? give;
  final deleting = IndexedDbStorage.deleteDatabase(
    name,
    blocked: () => give ??= Timer(deleteWait, () {
      if (!stuck.isCompleted) stuck.complete();
    }),
  );
  return Future.any<void>([
    deleting.whenComplete(() => give?.cancel()),
    stuck.future.then(
      (_) => throw TimeoutException('the new store "$name" is held open by another window'),
    ),
  ]);
}

void _say(StorageStartOptions o, String line) {
  try {
    final log = o.log;
    if (log != null) {
      log(line);
    } else {
      developer.log(line, name: 'storage');
    }
  } catch (_) {
    // What tells the person what happened never fails the start.
  }
}

/// A stack trace as text. The trace of a raw error of the browser (a `DOMException` thrown through
/// as it is) has no frames to show, and the runtime fails to turn it into a string.
String _trace(StackTrace trace) {
  try {
    return '$trace';
  } catch (_) {
    return '(no stack trace)';
  }
}

/// What went wrong, as text the screen can show. Whatever was thrown: a raw error of the browser (a
/// `DOMException` that came through as it is) cannot always be turned into a string by the runtime,
/// and a start that dies of its own error message is a blank page.
String _describe(Object? error) {
  try {
    return '$error';
  } catch (_) {
    // Not an object that can say what it is.
  }
  try {
    if (error.isA<JSObject>()) {
      final raw = error as JSObject;
      final name = raw['name'].dartify();
      final message = raw['message'].dartify();
      return '$name: $message';
    }
  } catch (_) {
    // Nothing of it can be read.
  }
  return 'an error of the browser that cannot be put into words';
}

/// Whether [error] is the browser saying that the origin has no room left: the store's own code
/// for it, or the browser's `QuotaExceededError` as it came (a write that threw it).
@visibleForTesting
bool isQuotaFailure(Object? error) {
  if (error is StorageError) return error.code == IdbErrorCode.quotaExceeded;
  try {
    if (error.isA<JSObject>()) {
      return (error as JSObject)['name'].dartify() == 'QuotaExceededError';
    }
  } catch (_) {
    // Nothing of it can be read.
  }
  return false;
}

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

/// The move was not started, and not because anything failed: the browser has not room for the copy
/// of the old database, or will not say whether it has ([MoveStopped.noRoom], [MoveStopped.noEstimate]).
class _HeldBack implements Exception {
  _HeldBack(this.stopped, this.message);
  final MoveStopped stopped;
  final String message;

  @override
  String toString() => message;
}

/// Whether the room that a removal of the incomplete store gave back was already tried once for
/// this start: the start goes again on it once, not for ever.
class _RoomRetry {
  bool used = false;
}

/// What came of [_freeIncomplete].
enum _Freed {
  /// The store is where it was (the move did not stop for want of room, or it could not be
  /// removed).
  kept,

  /// The store is gone, and there is not room for the move yet.
  removed,

  /// The store is gone, and the browser now says there is room: the start goes again.
  fitsNow,
}

/// Another window made the new store while this one could not: look again.
class _Again implements Exception {
  const _Again();
}

/// Whether the "updating" screen is up: `onUpdating` was called and nothing took its place since.
class _Screen {
  bool up = false;

  Future<void> show(StorageStartOptions o) async {
    if (up) return;
    await o.onUpdating?.call();
    up = true;
  }
}

/// What this launch holds of the old database: the lock of the move, and the old database opened
/// under it (`startMove`'s [MigrationStart]), until it is let go of.
class _Session {
  _Session(this.screen);

  final _Screen screen;
  MigrationStart? start;

  Future<void> release() async {
    final s = start;
    start = null;
    await s?.release();
  }

  /// What is held, handed to whoever keeps it for the rest of the launch.
  MigrationStart? take() {
    final s = start;
    start = null;
    return s;
  }
}

/// What tells the app that the database was taken from under the store of this launch (all the
/// stores it holds in turn: "Delete everything" opens a new one).
class _Detach {
  final _stream = StreamController<StorageBlocked>.broadcast();

  Stream<StorageBlocked> get stream => _stream.stream;

  void watch(IndexedDbStorage store) {
    store.onDetached.listen((d) {
      if (_stream.isClosed) return;
      _stream.add(
        StorageBlocked(detail: 'the storage was changed by another window: ${d.message}'),
      );
    });
  }
}

Future<StorageStart> startStorage({
  required String databaseName,
  StorageStartOptions options = const StorageStartOptions(),
}) async {
  final names = StorageNames(databaseName);
  final screen = _Screen();
  final again = _RoomRetry();
  while (true) {
    try {
      return await _attempt(names, options, screen, again);
    } on _Again {
      continue;
    } catch (e, st) {
      // Whatever it was - a lock that cannot be taken, a browser that refuses storage - the person
      // gets the screen and a way to try again, never a screen that waits for ever.
      final b = e is _Blocked ? e : _Blocked(e, st);
      _say(
        options,
        'The storage cannot be opened, the old database is not used: ${_describe(b.cause)}\n${_trace(b.stack)}',
      );
      final ask = options.onBlocked;
      if (ask == null) throw StorageUnavailable(_describe(b.cause));
      // The screen that asks takes the place of the "updating" one.
      screen.up = false;
      await ask(StorageBlocked(detail: _describe(b.cause)));
    }
  }
}

/// How long an open must stay held up before the person is told that another window is open. The
/// browser's `blocked` is an event, not a verdict: it can fire for a few milliseconds while a
/// connection of this very page is still closing (seen in Chromium under WebAssembly), and a window
/// that really is open does not close in that time. The storage package's own signal has no such
/// delay.
@visibleForTesting
Duration blockedGrace = const Duration(milliseconds: 300);

/// How long the look at the old database may take before the person is told that another window
/// is in the way. The look is quick; it is held back when a window of the previous release has the
/// database open and an earlier window's request for the new version is still queued behind it
/// (the browser keeps such a request after its page is gone, and answers what comes after it only
/// once it is through).
@visibleForTesting
Duration lookGrace = const Duration(milliseconds: 1500);

/// How long the look at the old database after the first frame waits for the lock (another window
/// may be moving): it asks again at the next launch.
const _lookLockWait = Duration(seconds: 2);

/// How long a window waits for the lock before it tells the person that another window holds it.
const _lockGrace = Duration(milliseconds: 400);

/// The wait for another window's connections, told to the person: the "updating" screen with its
/// line that says another window is open, put up if it was not yet.
class _Waits {
  _Waits(this.o, this.screen);

  final StorageStartOptions o;
  final _Screen screen;
  Timer? _timer;
  Future<void>? _told;
  bool _on = false;

  void _arm(Duration after) {
    if (_on || _timer != null) return;
    _timer = Timer(after, () {
      _on = true;
      _told = () async {
        await screen.show(o);
        await o.onWaiting?.call(true);
      }();
    });
  }

  /// What is given to an open as its `onBlocked`.
  void blocked() => _arm(blockedGrace);

  /// The look at the old database was asked: if it does not answer in [lookGrace], the person is
  /// told.
  void looking() => _arm(lookGrace);

  /// The look answered: it was not held back.
  void looked() {
    if (_on) return;
    _timer?.cancel();
    _timer = null;
  }

  /// Once the open has gone through (or failed): the person is told the wait is over.
  Future<void> over() async {
    _timer?.cancel();
    _timer = null;
    if (!_on) return;
    _on = false;
    try {
      await _told;
    } finally {
      await o.onWaiting?.call(false);
    }
  }
}

Future<T> _waiting<T>(
  StorageStartOptions o,
  _Screen screen,
  Future<T> Function(void Function() onBlocked) open,
) async {
  final waits = _Waits(o, screen);
  try {
    return await open(waits.blocked);
  } finally {
    await waits.over();
  }
}

Future<StorageStart> _attempt(
  StorageNames names,
  StorageStartOptions o,
  _Screen screen,
  _RoomRetry again,
) async {
  // Not "no" is "there": a browser that cannot list its databases says unknown, and a store that
  // may be there is never answered with the old database.
  final newHere = await IndexedDbStorage.exists(names.store) != Existence.no;
  final session = _Session(screen);
  final detach = _Detach();
  IndexedDbStorage? store;
  try {
    final IndexedDbStorage current;
    try {
      current = await _waiting(o, screen, (blocked) => openNew(names.store, onBlocked: blocked));
      store = current;
    } catch (e, st) {
      // The store is (or may be) there and does not open: the work may be only in it - never the
      // old database.
      if (newHere) throw _Blocked(e, st);
      // It is not there and cannot be made (a browser that gives this page no storage): nothing of
      // the move can be complete, and the old database, if there is one, is the data.
      _say(
        o,
        'The new store could not be made, staying on the old one: ${_describe(e)}\n${_trace(st)}',
      );
      return await _fallback(names, o, session, null, detach, cannotMake: _Blocked(e, st));
    }
    detach.watch(current);
    try {
      await _settle(current, names, o, session);
    } on _MoveFailed catch (f) {
      final cause = f.cause;
      final stopped = cause is _HeldBack ? cause.stopped : MoveStopped.failed;
      _say(o, switch (stopped) {
        MoveStopped.noEstimate =>
          'The old database was not moved: no estimate of the room there is (the browser would '
              'not give one), staying on the old one: ${_describe(cause)}',
        MoveStopped.noRoom =>
          'The old database was not moved: not enough room, staying on the old one: '
              '${_describe(cause)}',
        MoveStopped.failed =>
          'The old database could not be moved, staying on the old one: ${_describe(cause)}\n${_trace(f.stack)}',
      });
      // Another window may have finished it while this one failed at it. (A marker that cannot be
      // read is the blocking screen, as ever: nothing is taken away from a store that may be
      // complete.)
      final done = await _isComplete(current);
      if (!done) {
        // The part of the move that is in the new store keeps its room. When the move stopped for
        // want of room, that room is what the person's own saves on the old data need.
        final freed = await _freeIncomplete(names, o, session, current, stopped, cause, again);
        if (freed == _Freed.fitsNow) throw const _Again();
        return await _fallback(names, o, session, current, detach, stopped: stopped);
      }
    }
    return await _ports(current, names, o, session, detach);
  } catch (_) {
    await session.release();
    await _closeQuietly(store);
    rethrow;
  }
}

/// The new store of a move that stopped for want of room is removed before the launch goes on the
/// old data: what the move wrote keeps its room, so every later check of room would answer "none",
/// the move would never be tried again, and the person's saves on the old data would have less.
///
/// Only a store that is not complete ([_isComplete] was read again just before, and says so: a store
/// that cannot be read is never got here), only under the lock of the old database that this launch
/// holds (nobody else is moving into it, or completing it), and only for want of room: a move that
/// failed for another reason keeps what it wrote and resumes at the next launch. A removal that
/// fails, or that a window holds back, is told and nothing more: the launch goes on the old data.
///
/// When the check of room refused, the room is estimated once more with the store gone (once for a
/// start): where it fits now, the start goes again and the move is made.
Future<_Freed> _freeIncomplete(
  StorageNames names,
  StorageStartOptions o,
  _Session session,
  IndexedDbStorage store,
  MoveStopped stopped,
  Object cause,
  _RoomRetry again,
) async {
  final shortOfRoom =
      stopped == MoveStopped.noRoom || (stopped == MoveStopped.failed && isQuotaFailure(cause));
  if (!shortOfRoom) return _Freed.kept;
  final held = session.start;
  if (held == null) {
    _say(o, 'The incomplete new store was kept: the lock of the old database is not held.');
    return _Freed.kept;
  }
  // This launch's own connection would hold the delete back.
  await _closeQuietly(store);
  try {
    await removeNew(names.store);
  } catch (e, st) {
    _say(
      o,
      'The incomplete new store could not be removed, staying on the old data with it: '
      '${_describe(e)}\n${_trace(st)}',
    );
    return _Freed.kept;
  }
  _say(o, 'The incomplete new store was removed to give its room back.');
  final old = held.database;
  if (stopped != MoveStopped.noRoom || again.used || old == null) return _Freed.removed;
  try {
    if (await _roomVerdict(old) != null) return _Freed.removed;
  } catch (_) {
    // Whatever it was, the launch is on the old data and the next one asks again.
    return _Freed.removed;
  }
  again.used = true;
  _say(o, 'There is room for the move now: starting again.');
  return _Freed.fitsNow;
}

Future<bool> _isComplete(StorageBackend store) async {
  try {
    return await isMigrationComplete(store);
  } catch (e, st) {
    throw _Blocked(e, st);
  }
}

/// Bring [store] to "the migration is complete" - nothing to do, nothing to move, or the move.
/// Throws [_Blocked] when it cannot be read, [_MoveFailed] when the move does not finish.
///
/// Whatever is seen before the lock is taken is not what is there once it is: another window may
/// have finished the move, or deleted the old database, while this one waited. So the old database
/// is looked at under the lock ([_takeOld]), and the store's state is read again after it.
Future<void> _settle(
  IndexedDbStorage store,
  StorageNames names,
  StorageStartOptions o,
  _Session session,
) async {
  if (await _isComplete(store)) return;
  final start = await _takeOld(names, o, session, store);
  if (await _isComplete(store)) {
    await session.release();
    return;
  }
  final old = start.database;
  if (old == null) {
    // A fresh install: nothing to move.
    try {
      await markComplete(store);
    } catch (e, st) {
      throw _Blocked(e, st);
    }
    await session.release();
    return;
  }
  try {
    await _move(store, names, o, session, old);
  } catch (e, st) {
    throw _MoveFailed(e, st);
  }
}

/// This launch's turn at the old database: the lock first (another window may be moving it, or
/// running on it), then the look, then the open that shuts the tabs of the previous release out
/// ([startMove] does the three, in that order, and nothing else opens the old database). The result
/// is kept in [session]: the lock stays held until the session lets go of it, and a launch that
/// falls back to the old database keeps it for as long as it runs.
///
/// A wait for another window's lock ends the attempt (`_Again`): it starts over, with the store
/// opened afresh and everything looked at again.
Future<MigrationStart> _takeOld(
  StorageNames names,
  StorageStartOptions o,
  _Session session,
  IndexedDbStorage? store,
) async {
  final waits = _Waits(o, session.screen)..looking();
  try {
    final start = await startOld(
      names.old,
      lockTimeout: _lockGrace,
      onFound: () async {
        waits.looked();
        await session.screen.show(o);
      },
      onBlocked: waits.blocked,
    );
    session.start = start;
    return start;
  } on TimeoutException {
    await waits.over();
    await _closeQuietly(store);
    await session.screen.show(o);
    await o.onWaiting?.call(true);
    final MigrationLease lease;
    try {
      lease = await MigrationLock.beside(names.old).acquire();
    } finally {
      await o.onWaiting?.call(false);
    }
    await lease.release();
    throw const _Again();
  } finally {
    await waits.over();
  }
}

/// The move itself, with the old database [old] open for reading under the lock [session] holds.
/// On success the lock is let go; on failure it stays held (the launch that falls back to the old
/// database keeps it).
Future<void> _move(
  IndexedDbStorage store,
  StorageNames names,
  StorageStartOptions o,
  _Session session,
  Database old,
) async {
  await session.screen.show(o);
  o.onProgress?.call(0);
  await _checkRoom(old);
  final report = await migrateOld(
    legacy: old,
    backend: store,
    options: MigrationOptions(
      // The lock is held here already, for the launch.
      lock: MigrationLock.inIsolate('app:${names.old}'),
      onProgress: (m) {
        final at = Legacy.known.indexOf(m.store);
        if (at < 0 || m.total <= 0) return;
        o.onProgress?.call((at + m.done / m.total) / Legacy.known.length);
      },
    ),
  );
  _say(o, 'The old database was moved: ${report.toJson()}');
  // "No error" is not enough: another run may have been the one that finished (or not).
  if (!await isMigrationComplete(store)) {
    throw StateError('the move of the old database ended without completing');
  }
  await session.release();
  o.onProgress?.call(1);
}

/// The move writes the old database's records again in the new store: it is not started when the
/// browser cannot say it has room for them ([oldRoomFactor] times their size), or will not say. The
/// launch then runs on the old data, as for any move that does not finish, and asks again at the
/// next one.
Future<void> _checkRoom(Database old) async {
  final refused = await _roomVerdict(old);
  if (refused != null) throw refused;
}

/// Null when the browser says there is room for the copy of [old]; else why not.
Future<_HeldBack?> _roomVerdict(Database old) async {
  final size = await measureOld(old);
  final room = await storageEstimate();
  if (room == null) {
    return _HeldBack(
      MoveStopped.noEstimate,
      'the browser would not say how much room there is for the copy of the old database '
      '($size bytes): not moved',
    );
  }
  final free = room.quota - room.usage;
  if (free < size * oldRoomFactor) {
    return _HeldBack(
      MoveStopped.noRoom,
      'there is not room for the copy of the old database: it is $size bytes and $free are free '
      '(${room.usage} of ${room.quota} used); not moved',
    );
  }
  return null;
}

/// The launch that runs on the old database: opened for writing under the lock this launch holds,
/// at the version the open that looked at it already gave it, and held by this launch alone until
/// it ends. Throws [_Blocked] when it cannot be opened, or when there is no old database to run on.
Future<StorageStart> _fallback(
  StorageNames names,
  StorageStartOptions o,
  _Session session,
  IndexedDbStorage? store,
  _Detach detach, {
  _Blocked? cannotMake,
  MoveStopped stopped = MoveStopped.failed,
}) async {
  var start = session.start;
  if (start == null) {
    // The move was not tried (the store could not be made): the lock is taken now, and the old
    // database looked for under it.
    start = await _takeOld(names, o, session, store);
    if (!start.found) {
      await session.release();
      throw cannotMake ??
          _Blocked(StateError('there is no old database to run on'), StackTrace.current);
    }
    // Another window that made the store meanwhile has the say.
    if (await IndexedDbStorage.exists(names.store) != Existence.no) throw const _Again();
  }
  await _closeQuietly(store);
  final Database db;
  try {
    db = await _waiting(o, session.screen, (blocked) => openOld(start!, onBlocked: blocked));
  } catch (e, st) {
    throw _Blocked(e, st);
  }
  final held = session.take()!;
  final storage = SembastStorage(
    db,
    land: (closeOld) => _land(names, closeOld, held.release, detach),
    onClose: held.release,
  );
  return StorageStart(storage, failed: true, stopped: stopped, detached: detach.stream);
}

/// The new store is the data: the ports, over a backend that can be replaced.
Future<StorageStart> _ports(
  IndexedDbStorage store,
  StorageNames names,
  StorageStartOptions o,
  _Session session,
  _Detach detach,
) async {
  await session.release();
  final storage = _portsOver(store, names, detach);
  return StorageStart(
    storage,
    afterFirstFrame: () => _lookAtOld(storage.backend, names, o),
    detached: detach.stream,
  );
}

PortStorage _portsOver(IndexedDbStorage store, StorageNames names, _Detach detach) {
  final backend = SwappableBackend(_Tabs(store));
  final erasing = _Erasing();
  return PortStorage(backend, erase: () => _erase(backend, names, erasing, detach));
}

/// The store as a backend of the app: what other tabs of the origin commit is told as notices too
/// (the chat list of this window reads what another window saved), not only what this one did.
class _Tabs implements StorageBackend {
  _Tabs(this._store) {
    _subs = [
      _store.notices.listen(_notices.add),
      _store.remoteNotices.listen((RemoteNotice r) => _notices.add(r.notice)),
    ];
  }

  final IndexedDbStorage _store;
  late final List<StreamSubscription<Object?>> _subs;
  final _notices = StreamController<StorageNotice>.broadcast(sync: true);

  @override
  Stream<StorageNotice> get notices => _notices.stream;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) => _store.call(op, args);

  @override
  Future<void> close() async {
    for (final s in _subs) {
      await s.cancel();
    }
    await _store.close();
    await _notices.close();
  }
}

/// What the old database became since it was moved: looked at ONCE (the result is kept as a note
/// in the new store, and the next launches read the note and nothing else), told in the log,
/// never moved again. Nothing is written to the old database, and the one write is the note.
Future<void> _lookAtOld(StorageBackend backend, StorageNames names, StorageStartOptions o) async {
  try {
    final kept = await backend.call('kv.get', {'ns': _checkNs, 'key': _checkKey});
    if (kept is Map) return;
    // The look goes through the move's first steps (the lock, the look, the open): a database that
    // is not there is a result too, and kept, so that the lock is not taken at every launch.
    final s = await migrationStatus(backend, legacyPath: names.old, lockTimeout: _lookLockWait);
    if (s.legacyChanged) {
      _say(o, 'The old database changed after it was moved (${s.note}); not moved again.');
    }
    await backend.call('kv.put', {
      'ns': _checkNs,
      'key': _checkKey,
      'json': {'v': 1, 'changed': s.legacyChanged, 'at': DateTime.now().millisecondsSinceEpoch},
    });
  } catch (e) {
    _say(o, 'The old database could not be looked at: ${_describe(e)}');
  }
}

Future<void> _closeQuietly(IndexedDbStorage? store) async {
  try {
    await store?.close();
  } catch (_) {
    // Closed or never opened.
  }
}

// ---------------------------------------------------------------------------------------------
// Delete everything

/// What an erase of the ports knows from the one before.
class _Erasing {
  /// The last erase made no new store ([StorageLost]): nothing is open under the page.
  bool lost = false;
}

/// "Delete everything on this device", on the ports: the contract has no call that removes what
/// it cannot list (a session of a chat that is gone, a namespace a migration carried), so the new
/// store's database is deleted - the old database too (it holds the same data, kept only until
/// the releases that move it are behind us) - and an empty store is opened in its place.
///
/// The ORDER is what keeps the deleted data deleted: the old database is the data of any launch
/// whose new store is missing or not complete, so it goes FIRST, while the new store is open,
/// complete and untouched. When the old database cannot be removed (a tab of the previous release
/// holds it open) the erase stops there, with that failure: the store is as it was - complete, so
/// that the old database is never moved into it - and a restart finds what it found. Only after
/// the old database is gone is the new store deleted and an empty one made; if that cannot be done
/// the storage is lost ([StorageLost]: nothing is open, and there is no old database left for a
/// restart to move back).
///
/// The one case where there is no store to keep is a try after [StorageLost]: the old database
/// that cannot be removed then does not stop it - the way out is a new store, marked complete (an
/// old database that is left is never moved into it) - and the failure is told after.
Future<void> _erase(
  SwappableBackend backend,
  StorageNames names,
  _Erasing erasing,
  _Detach detach,
) async {
  Object? failure;
  StackTrace? at;
  try {
    await removeOld(names.old);
  } catch (e, st) {
    if (!erasing.lost) rethrow;
    failure = e;
    at = st;
  }
  await backend.swap((old) async {
    await old.close();
    try {
      await removeNew(names.store);
    } on TimeoutException catch (e, st) {
      // A window holds the store and does not let go. The delete cannot be taken back: it is in the
      // browser's queue, and an open now would wait behind it, for as long as that window holds on.
      // Nothing is open under the page: the storage is lost, and a second go finds the end of it.
      erasing.lost = true;
      Error.throwWithStackTrace(StorageLost(e), st);
    } catch (e, st) {
      // Open the store that is there all the same (the app goes on); the failure is told below.
      failure ??= e;
      at ??= st;
    }
    try {
      return await _openEmpty(names, detach);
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
Future<_Tabs> _openEmpty(StorageNames names, _Detach detach) async {
  final IndexedDbStorage fresh;
  try {
    fresh = await openNew(names.store);
  } catch (e, st) {
    Error.throwWithStackTrace(StorageLost(e), st);
  }
  try {
    await markComplete(fresh);
  } catch (e, st) {
    await _closeQuietly(fresh);
    Error.throwWithStackTrace(StorageLost(e), st);
  }
  detach.watch(fresh);
  return _Tabs(fresh);
}

/// "Delete everything" on a launch that ran on the old database: the app goes on with a new, empty
/// store marked complete - never on an old database that the next launch does not read. The new
/// store is made FIRST, while the old database is still the page's (if it cannot be made there is
/// somewhere to go on); then the old database is closed and removed. The lock beside it is kept
/// until all that is done, so that a window that waits for it finds the end, not the middle.
///
/// Once the fresh store is made and marked complete there is no way back to the old database: a
/// page that went on with it would write a database that the next launch does not read, under a
/// store that hides it. So an old database that cannot be closed is a failure like one that cannot
/// be removed - told, with the fresh store to go on with - and the removal is tried all the same;
/// one that stays is never moved into the complete store.
Future<AppStorage> _land(
  StorageNames names,
  Future<void> Function() closeOld,
  Future<void> Function() letGo,
  _Detach detach,
) async {
  Object? failure;
  StackTrace? at;
  try {
    await removeNew(names.store);
  } on TimeoutException catch (e, st) {
    // The delete is queued behind a window that holds the store (see `_erase`): an open now would
    // wait for it. Nothing is lost: the old database is untouched and open, and this launch goes
    // on with it.
    Error.throwWithStackTrace(e, st);
  } catch (e, st) {
    failure = e;
    at = st;
  }
  final _Tabs fresh;
  try {
    fresh = await _openEmpty(names, detach);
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
    await removeOld(names.old);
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
  final backend = SwappableBackend(fresh);
  final erasing = _Erasing();
  final next = PortStorage(backend, erase: () => _erase(backend, names, erasing, detach));
  if (failure != null) Error.throwWithStackTrace(StorageEraseFailed(next, failure), at!);
  return next;
}
