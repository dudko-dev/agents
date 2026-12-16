// The session lock and the relay on a DESKTOP (macOS, Linux, Windows): two windows of one app -
// two processes - can open the same database files, as two tabs of a site share IndexedDB.
// Pure `dart:io` (no Flutter import): a plain Dart process can use it too (the tests start one).
//
// - The LOCK is the operating system's file lock (`RandomAccessFile.lock`: `fcntl` on macOS and
//   Linux, `LockFileEx` on Windows) on one byte of a lock file per session - the OS frees it when
//   the process that holds it dies, however it dies, as a browser frees a closed tab's Web Lock.
//   POSIX locks belong to the PROCESS (and closing any handle to the file drops them all), so in
//   one process the locks are kept by one table per directory: one handle per lock file, every
//   operation on a name one after another, the process's own runs of a session queued in order.
//   Separate isolates of one process are not kept apart by the OS - an isolate subagent runs
//   under its caller's hold, so this never arises in the agent's own use.
//   A watcher asks "is it held?" with a SHARED lock it takes and drops at once (never the
//   exclusive one): a run that meets that instant sees a shared hold, which is not "busy", and
//   gets the lock on its next try.
// - The RELAY is a mailbox directory per channel: a message is a file written whole and renamed
//   into place (atomic), named by its time and its writer's tab id and sequence; a listener lists
//   the directory every [FileSyncOptions.pollMs], reads the files it has not seen, skips its own
//   and keeps each writer's order; files older than [FileSyncOptions.ttlMs] are deleted by
//   anyone. Chosen over a loopback socket: the files live in the app's own support directory -
//   the trust boundary of the database itself, as a BroadcastChannel is bounded by the origin -
//   while a port on 127.0.0.1 is open to every process and every user of the machine and would
//   need a secret of its own; and a directory needs no server that one instance must keep up.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';

/// The timings of the file platform.
class FileSyncOptions {
  const FileSyncOptions({this.pollMs = 40, this.lockPollMs = 50, this.ttlMs = 30000});

  /// How often a listening channel reads its mailbox.
  final int pollMs;

  /// How often a waiting run tries the lock again.
  final int lockPollMs;

  /// A message older than this is deleted.
  final int ttlMs;
}

String _fileName(String name) => sha256.convert(utf8.encode(name)).toString().substring(0, 40);

/// A tab of an app whose instances share [directory] (a directory beside the database).
SyncTab fileSyncTab(
  Directory directory, {
  String? id,
  FileSyncOptions options = const FileSyncOptions(),
}) {
  final tabId = id ?? newSyncId();
  return SyncTab(
    id: tabId,
    locks: FileSessionLock(Directory('${directory.path}/locks'), options: options),
    channels: (name) => FileSyncChannel(
      Directory('${directory.path}/channels/${_fileName(name)}'),
      tabId,
      options: options,
    ),
  );
}

// ── the lock ────────────────────────────────────────────────────────────────────────────────────

class _Slot {
  RandomAccessFile? file;
  bool held = false;
  Future<void> chain = Future.value();
  final List<Completer<void>> queue = [];
  final List<void Function()> freed = [];
}

class _Table {
  final Map<String, _Slot> slots = {};
}

// One table per directory in this isolate: every tab of the process shares it.
final Map<String, _Table> _tables = {};

/// The file lock: one lock file per name in [directory].
class FileSessionLock implements SessionLock {
  FileSessionLock(this.directory, {this.options = const FileSyncOptions()})
    : _table = _tables[directory.absolute.path] ??= _Table();
  final Directory directory;
  final FileSyncOptions options;
  final _Table _table;

  _Slot _slot(String name) => _table.slots[name] ??= _Slot();
  File _file(String name) => File('${directory.path}/${_fileName(name)}.lock');

  // One operation on a name at a time in this isolate (see the header: POSIX handles).
  Future<T> _serial<T>(String name, Future<T> Function(_Slot slot) op) {
    final slot = _slot(name);
    final run = slot.chain.then((_) => op(slot));
    slot.chain = run.then((_) {}, onError: (_) {});
    return run;
  }

  // Try the OS lock once. The slot is not held by this process and nothing else runs on it.
  Future<bool> _tryOs(String name, _Slot slot) async {
    await directory.create(recursive: true);
    final raf = await _file(name).open(mode: FileMode.append);
    try {
      await raf.lock(FileLock.exclusive, 0, 1);
    } on FileSystemException {
      await raf.close();
      return false;
    }
    slot.file = raf;
    slot.held = true;
    return true;
  }

  SessionHold _hold(String name) => _FileHold(name, () => _release(name));

  Future<void> _release(String name) => _serial(name, (slot) async {
    if (!slot.held) return;
    final raf = slot.file;
    slot.file = null;
    slot.held = false;
    if (raf != null) {
      try {
        await raf.unlock(0, 1);
      } catch (_) {}
      await raf.close();
    }
    for (final f in [...slot.freed]) {
      f();
    }
  });

  @override
  Future<SessionHold?> tryAcquire(String name) => _serial(name, (slot) async {
    if (slot.held || slot.queue.isNotEmpty) return null;
    return await _tryOs(name, slot) ? _hold(name) : null;
  });

  @override
  Future<SessionHold> acquire(String name, {AbortSignal? signal}) async {
    if (signal?.aborted == true) throw signal!.reason ?? AbortError();
    final slot = _slot(name);
    final turn = Completer<void>();
    slot.queue.add(turn);
    void Function()? wake;
    final removeAbort = signal?.addListener(() => wake?.call());
    try {
      while (true) {
        if (signal?.aborted == true) throw signal!.reason ?? AbortError();
        // First in this process's queue: try the OS (another process may hold it).
        if (identical(slot.queue.first, turn)) {
          final got = await _serial(name, (s) async => !s.held && await _tryOs(name, s));
          if (got) return _hold(name);
        }
        // Wait for a release here, a poll interval (another process), or the abort.
        final next = Completer<void>();
        wake = () {
          if (!next.isCompleted) next.complete();
        };
        slot.freed.add(wake);
        final timer = Timer(Duration(milliseconds: options.lockPollMs), wake);
        await next.future;
        timer.cancel();
        slot.freed.remove(wake);
      }
    } finally {
      removeAbort?.call();
      slot.queue.remove(turn);
      // The next in line may try at once.
      for (final f in [...slot.freed]) {
        f();
      }
    }
  }

  @override
  Future<bool?> heldExclusively(String name) => _serial(name, (slot) async {
    if (slot.held) return true;
    final file = _file(name);
    if (!await file.exists()) return false;
    final raf = await file.open(mode: FileMode.read);
    try {
      await raf.lock(FileLock.shared, 0, 1);
    } on FileSystemException {
      await raf.close();
      return true;
    }
    try {
      await raf.unlock(0, 1);
    } catch (_) {}
    await raf.close();
    return false;
  });
}

class _FileHold implements SessionHold {
  _FileHold(this.name, this._release);
  @override
  final String name;
  final Future<void> Function() _release;
  Future<void>? _released;
  @override
  Future<void> release() => _released ??= _release();
}

// ── the relay ───────────────────────────────────────────────────────────────────────────────────

/// A message is refused above this size (a replay is about 2 M characters at most).
const fileSyncMaxMessageBytes = 8 * 1024 * 1024;

final _messageName = RegExp(r'^(\d{16})-([A-Za-z0-9_-]{1,64})-(\d{10})\.json$');

// The posts of every channel in this isolate not yet renamed into a mailbox.
final Set<Future<void>> _pendingWrites = {};

/// Completes once every message posted so far by this isolate's channels is in its mailbox (or
/// was given up on). A post returns at once and its file is written after it: a process that
/// exits right after a post - a window that closes on its last notice - awaits this first, or the
/// message dies with it.
Future<void> flushFileSync() async {
  while (_pendingWrites.isNotEmpty) {
    await Future.wait([..._pendingWrites]);
  }
}

/// A broadcast channel over a mailbox directory.
class FileSyncChannel implements SyncChannel {
  FileSyncChannel(this.directory, this.tabId, {this.options = const FileSyncOptions()});
  final Directory directory;
  final String tabId;
  final FileSyncOptions options;
  void Function(Object? data)? _handler;
  Timer? _poll;
  bool _closed = false;
  bool _reading = false;
  int _seq = 0;
  int _stamp = 0;
  Set<String>? _seen;
  // Posts are written one after another: one writer's files keep their order.
  Future<void> _writes = Future.value();

  @override
  void post(Object? message) {
    if (_closed) return;
    final String text;
    try {
      text = jsonEncode(message);
    } catch (_) {
      return;
    }
    // A stamp that never goes back for this writer, and its own sequence.
    final now = DateTime.now().microsecondsSinceEpoch;
    _stamp = now > _stamp ? now : _stamp + 1;
    _seq += 1;
    final name =
        '${_stamp.toString().padLeft(16, '0')}-$tabId-${_seq.toString().padLeft(10, '0')}.json';
    _writes = _writes.then((_) async {
      try {
        await directory.create(recursive: true);
        final tmp = File('${directory.path}/.$name.tmp');
        await tmp.writeAsString(text, flush: true);
        await tmp.rename('${directory.path}/$name');
        await _sweep();
      } catch (_) {
        // Best-effort, as a BroadcastChannel post is.
      }
    });
    final pending = _writes;
    _pendingWrites.add(pending);
    unawaited(pending.whenComplete(() => _pendingWrites.remove(pending)));
  }

  /// Completes once every message this channel posted so far is in the mailbox (or was given up
  /// on). [close] does not drop them: they still land.
  Future<void> flush() => _writes;

  @override
  set onMessage(void Function(Object? data)? handler) {
    _handler = handler;
    if (handler == null) {
      _poll?.cancel();
      _poll = null;
    } else if (_poll == null && !_closed) {
      // What is in the mailbox now was posted before this channel opened: not for it.
      _seen = _list().map((e) => e.name).toSet();
      _poll = Timer.periodic(Duration(milliseconds: options.pollMs), (_) => _read());
    }
  }

  List<({String name, int stamp, String from, int seq, File file})> _list() {
    final out = <({String name, int stamp, String from, int seq, File file})>[];
    try {
      if (!directory.existsSync()) return out;
      for (final e in directory.listSync()) {
        if (e is! File) continue;
        final name = e.uri.pathSegments.last;
        final m = _messageName.firstMatch(name);
        if (m == null) continue;
        out.add((
          name: name,
          stamp: int.parse(m.group(1)!),
          from: m.group(2)!,
          seq: int.parse(m.group(3)!),
          file: e,
        ));
      }
    } catch (_) {}
    return out;
  }

  Future<void> _read() async {
    if (_reading || _closed) return;
    _reading = true;
    try {
      final seen = _seen ??= {};
      final entries = _list();
      final present = {for (final e in entries) e.name};
      seen.removeWhere((n) => !present.contains(n));
      final fresh = [
        for (final e in entries)
          if (!seen.contains(e.name) && e.from != tabId) e,
      ]..sort((a, b) => a.stamp != b.stamp ? a.stamp - b.stamp : a.seq - b.seq);
      for (final e in entries) {
        seen.add(e.name);
      }
      for (final e in fresh) {
        if (_closed || _handler == null) return;
        Object? data;
        try {
          if (await e.file.length() > fileSyncMaxMessageBytes) continue;
          data = jsonDecode(await e.file.readAsString());
        } catch (_) {
          continue; // gone, or not a message
        }
        _handler?.call(data);
      }
    } finally {
      _reading = false;
    }
  }

  // Messages older than the time to live go, whoever wrote them (a writer that died leaves its).
  Future<void> _sweep() async {
    final cutoff = DateTime.now().microsecondsSinceEpoch - options.ttlMs * 1000;
    for (final e in _list()) {
      if (e.stamp < cutoff) {
        try {
          await e.file.delete();
        } catch (_) {}
      }
    }
  }

  @override
  void close() {
    _closed = true;
    _handler = null;
    _poll?.cancel();
    _poll = null;
  }
}
