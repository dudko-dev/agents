// The lock on a device (the design is in `lock.dart`): an owner file beside the old database
// (`<database>.migrate.owner`, created exclusively, so one creator wins - isolates of one process
// included) and, held by whoever owns it, the OS's exclusive lock on `<database>.migrate.lock`
// (for the other processes: it is gone when the process is).
//
// A handle of the lock file is opened, locked and closed by the owner and - to ask whether the
// owner's process is alive - by a process that is NOT the owner's. Never by two isolates of one
// process: a POSIX lock belongs to the process, so a second handle would be granted the lock the
// first one holds, and closing it would drop that lock.

import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'lock.dart';

String lockKey(String path) => File(path).absolute.path;

HeldFile nothing() => _Nothing();

class _Nothing implements HeldFile {
  @override
  Future<void> release() async {}
}

/// Who owns the lock: this process's id, and something no other owner has.
String _newToken() {
  final r = Random.secure();
  final salt = List.generate(4, (_) => r.nextInt(1 << 16).toRadixString(16)).join();
  return '$pid:$salt';
}

Future<HeldFile> lockFile(
  String path,
  DateTime? deadline,
  Duration heartbeat,
  Duration staleAfter,
) async {
  final owner = File('$path.migrate.owner');
  final os = File('$path.migrate.lock');
  await owner.parent.create(recursive: true);
  final token = _newToken();
  final sight = _Sight();

  bool late() => deadline != null && DateTime.now().isAfter(deadline);

  // 1. The owner file: whoever creates it owns the lock.
  var wait = 5;
  while (true) {
    if (await _create(owner, token)) break;
    final stale = await _stale(owner, os, staleAfter, sight);
    if (stale != null && await _break(owner, stale)) continue;
    if (late()) throw TimeoutException('another migration holds the lock', null);
    await Future<void>.delayed(Duration(milliseconds: wait));
    if (wait < 200) wait *= 2;
  }

  // 2. The OS lock, for the other processes.
  RandomAccessFile? raf;
  Timer? beat;
  try {
    raf = await os.open(mode: FileMode.append);
    // A byte to lock: a range of an empty file is not a range on every platform.
    if (await raf.length() == 0) await raf.writeByte(10);
    wait = 5;
    while (true) {
      try {
        await raf.lock(FileLock.exclusive, 0, 1);
        break;
      } on FileSystemException {
        // Somebody is asking whether the previous owner's process is alive: a moment.
        if (late()) throw TimeoutException('another process holds the migration lock', null);
        await Future<void>.delayed(Duration(milliseconds: wait));
        if (wait < 200) wait *= 2;
      }
    }
    // 3. Say, every beat, that this owner is alive.
    beat = Timer.periodic(heartbeat, (_) => unawaited(_touch(owner, token)));
    return _Held(owner, token, raf, beat);
  } catch (_) {
    beat?.cancel();
    try {
      await raf?.close();
    } on FileSystemException {
      // Nothing more to let go.
    }
    await _remove(owner, token);
    rethrow;
  }
}

/// Create the owner file with [token] in it; false when there is one.
Future<bool> _create(File owner, String token) async {
  try {
    await owner.create(exclusive: true);
  } on FileSystemException {
    return false;
  }
  try {
    await owner.writeAsString(token, flush: true);
  } catch (_) {
    await _remove(owner, null);
    rethrow;
  }
  return true;
}

/// How long the owner file has shown no sign of life, by a clock that only goes forward: from
/// when THIS waiter first saw the file as it is now (its content and its time), and again from
/// zero whenever either changes. A wall clock that was set back (or forward) is no use for this.
class _Sight {
  String? _content;
  int? _modified;
  final _watch = Stopwatch();

  Duration quiet(String content, DateTime modified) {
    final at = modified.millisecondsSinceEpoch;
    if (content != _content || at != _modified) {
      _content = content;
      _modified = at;
      _watch
        ..reset()
        ..start();
    }
    return _watch.elapsed;
  }
}

/// What the owner file says, when it was left behind: not touched for [staleAfter] and its process
/// gone.
///
/// - The owner is another process: the file's time says it is quiet (a time in the future - the
///   clock was set back - says nothing, and the OS lock alone decides), and the OS says it is
///   gone (its lock is free).
/// - The owner is this process (another isolate, or one that was killed and did not let go): there
///   is no OS word for it, so the time alone decides - [staleAfter] of no sign of life, counted
///   by this waiter's own monotonic clock from when it first saw the file as it is. A holder that
///   is only stopped (a debugger, a long synchronous stretch) looks the same, and is taken over;
///   the migration looks at whether it was, at every few rows (`engine.dart`), and run from ONE
///   isolate.
///
/// Null: not stale (or gone).
Future<String?> _stale(File owner, File os, Duration staleAfter, _Sight sight) async {
  final String content;
  final DateTime modified;
  try {
    final stat = await owner.stat();
    if (stat.type == FileSystemEntityType.notFound) return null;
    modified = stat.modified;
    content = await owner.readAsString();
  } on FileSystemException {
    return null;
  }
  final quiet = sight.quiet(content, modified);
  final who = int.tryParse(content.split(':').first);
  if (who == pid) return quiet > staleAfter ? content : null;
  final age = DateTime.now().difference(modified);
  if (!age.isNegative && age <= staleAfter) return null;
  return await _osLockIsFree(os) ? content : null;
}

/// Whether nobody holds the OS lock. Only for a lock of ANOTHER process (see the top).
Future<bool> _osLockIsFree(File os) async {
  final RandomAccessFile raf;
  try {
    raf = await os.open(mode: FileMode.append);
  } on FileSystemException {
    return false;
  }
  try {
    await raf.lock(FileLock.exclusive, 0, 1);
    await raf.unlock(0, 1);
    return true;
  } on FileSystemException {
    return false;
  } finally {
    await raf.close();
  }
}

/// Remove an owner file that was judged left behind - if it is still the one that was judged.
Future<bool> _break(File owner, String judged) async {
  try {
    if (await owner.readAsString() != judged) return false;
    await owner.delete();
    return true;
  } on FileSystemException {
    return false;
  }
}

/// Remove the owner file if it is [token]'s (null: whoever's).
Future<void> _remove(File owner, String? token) async {
  try {
    if (token != null && await owner.readAsString() != token) return;
    await owner.delete();
  } on FileSystemException {
    // Gone already.
  }
}

Future<void> _touch(File owner, String token) async {
  try {
    if (await owner.readAsString() == token) await owner.setLastModified(DateTime.now());
  } on FileSystemException {
    // The next beat, or not: the owner is judged by what it did last.
  }
}

class _Held implements HeldFile {
  _Held(this._owner, this._token, this._raf, this._beat);
  final File _owner;
  final String _token;
  final RandomAccessFile _raf;
  final Timer _beat;

  @override
  Future<void> release() async {
    _beat.cancel();
    try {
      await _raf.unlock(0, 1);
    } finally {
      await _raf.close();
      // After the OS lock: whoever creates the owner file next opens the lock file afresh.
      await _remove(_owner, _token);
    }
  }
}
