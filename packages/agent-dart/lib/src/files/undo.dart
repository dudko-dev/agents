// The way back of a change of a workspace file (`files/undo.ts`; `agent/task_undo_shared.dart` says
// what the rules are): the file as it was is read before the change, in the path's turn, and put
// back only while the file is still what the change left - its text and the time it was written,
// so another task that wrote the same words keeps its work. Of what a change left only a digest is
// kept: changes of one file by one task, with nothing written in between, are one change, and a
// later one needs no more room.

import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart' show Digest, sha256;

import '../agent/task_undo_shared.dart';
import 'vfs.dart';

/// The tools that write and delete in a workspace: an undo needs the one its way back amounts to.
typedef FileToolNames = ({String write, String delete});

/// What a file tool is asked and told by in a run that mounts it, with the names the file tools of
/// its workspace are mounted under: those are what the run's rules know them by.
abstract interface class MountedFileNames {
  ({String? write, String? delete}) get fileTools;
}

/// The names [undo] says the tools are mounted under, else those they were made with.
FileToolNames namesFor(FileToolNames made, Object? undo) {
  final mounted = undo is MountedFileNames ? undo.fileTools : null;
  return (write: mounted?.write ?? made.write, delete: mounted?.delete ?? made.delete);
}

final _turns = Expando<RecordedTurns>('fileTurns');

/// Changes of one path of a file system, one after the other where one of them is [recorded].
Future<T> inFileTurn<T>(
  VirtualFileSystem vfs,
  String path,
  bool recorded,
  Future<T> Function() fn,
) {
  final String key;
  try {
    key = normalizePath(path);
  } catch (_) {
    return fn(); // the file system refuses the path itself
  }
  return (_turns[vfs] ??= RecordedTurns()).run(key, recorded, fn);
}

/// A version that was put back has a new time: the times it had before.
final _putBack = Expando<Map<String, ({int now, Set<int> was})>>('filesPutBack');

bool _wasWrittenAt(VirtualFileSystem vfs, VirtualFile file, int at) {
  if (file.updatedAt == at) return true;
  final known = _putBack[vfs]?[file.path];
  return known != null && known.now == file.updatedAt && known.was.contains(at);
}

/// One file system from another: the same path in two of them is two things.
final _ids = Expando<int>('fileSystems');
int _lastId = 0;
String _keyFor(VirtualFileSystem vfs, String path) => '${_ids[vfs] ??= ++_lastId}$path';

Digest _digest(String text) => sha256.convert(utf8.encode(text));

Future<VirtualFile?> _readOrNull(VirtualFileSystem vfs, String path) async {
  try {
    return await vfs.read(path);
  } catch (_) {
    return null;
  }
}

Future<void> _restore(VirtualFileSystem vfs, String path, VirtualFile file) async {
  await vfs.write(path, file.content, mimeType: file.mimeType, encoding: file.encoding);
  final now = await _readOrNull(vfs, path);
  if (now == null) return;
  final paths = _putBack[vfs] ??= {};
  final known = paths[now.path];
  final was = known != null && known.now == file.updatedAt ? known.was : <int>{};
  was.add(file.updatedAt);
  paths[now.path] = (now: now.updatedAt, was: was);
}

bool _sameFile(VirtualFile a, VirtualFile b) =>
    a.content == b.content && a.encoding == b.encoding && a.mimeType == b.mimeType;

/// How a change that threw went, as far as the file says: not made where it is plainly as it was,
/// the write where it plainly holds its text, else not known. A deletion that threw is never taken
/// as made: a file that is gone may be the person's own doing, and is not brought back.
Future<void> _failed(
  VirtualFileSystem vfs,
  String path,
  VirtualFile? before,
  String? body,
  _Left left,
  UndoRecord record,
) async {
  final VirtualFile? now;
  try {
    now = await vfs.read(path);
  } catch (_) {
    left.failed = UndoOutcome.changed;
    record.settle(UndoMade.unknown);
    return;
  }
  final asItWas = before == null
      ? now == null
      : now != null && _sameFile(now, before) && _wasWrittenAt(vfs, now, before.updatedAt);
  if (asItWas) {
    left.failed = UndoOutcome.already;
    record.settle(UndoMade.notMade);
  } else if (body != null && now != null && now.text == body) {
    left.writtenAt = now.updatedAt;
    record.settle(UndoMade.made);
  } else {
    left.failed = UndoOutcome.changed;
    record.settle(UndoMade.unknown);
  }
}

/// What a change left.
class _Left {
  _Left(this.text);

  /// The digest of the file's text; null: the file was gone.
  final Digest? text;

  /// When it was written. Unknown (the write failed, or was not seen): never taken for ours.
  int? writtenAt;

  /// Set for a change that threw or did nothing: what an undo already going says of it.
  UndoOutcome? failed;
}

class _FileWay {
  _FileWay(this.vfs, this.path, this.before, this.left, this.tools, this.under);

  final VirtualFileSystem vfs;
  final String path;
  final VirtualFile? before;
  final _Left left;
  final FileToolNames tools;
  final String? under;

  UndoableChange change() => _FileChange(
    this,
    // A file that was not there is deleted again: that takes what the delete tool takes.
    inverse: before != null ? tools.write : (left.text != null ? tools.delete : null),
  );

  /// The file is [now] as the change left it.
  bool isLeft(VirtualFile? now) {
    final text = left.text;
    if (text == null) return now == null;
    final at = left.writtenAt;
    return now != null && at != null && _digest(now.text) == text && _wasWrittenAt(vfs, now, at);
  }

  UndoableChange? join(UndoableChange earlier) {
    // Nobody wrote in between: the file is, before this change, as the earlier one left it.
    if (earlier is! _FileChange || !earlier.way.isLeft(before)) return null;
    return _FileWay(vfs, path, earlier.way.before, left, tools, under).change();
  }

  Future<UndoOutcome> back() => inFileTurn(vfs, path, true, () async {
    // A write that outlived its call, and failed after all.
    final failed = left.failed;
    if (failed != null) return failed;
    final now = await vfs.read(path);
    final was = before;
    if (now == null) {
      if (was == null) return UndoOutcome.already;
      // Gone, and it was not this change that deleted it.
      if (left.text != null) return UndoOutcome.changed;
      await _restore(vfs, path, was);
      return UndoOutcome.undone;
    }
    if (!isLeft(now)) {
      return was != null && _sameFile(now, was) ? UndoOutcome.already : UndoOutcome.changed;
    }
    if (was != null) {
      await _restore(vfs, path, was);
    } else {
      await vfs.delete(path);
    }
    return UndoOutcome.undone;
  });
}

class _FileChange extends UndoableChange {
  _FileChange(this.way, {super.inverse})
    : super(
        kind: 'file',
        name: way.path,
        key: _keyFor(way.vfs, way.path),
        size: way.before?.content.length ?? 0,
        undo: way.back,
        join: way.join,
        under: way.under,
      );

  final _FileWay way;
}

/// Make one change of a file inside its turn ([inFileTurn]), telling [undo] of it first. [body]:
/// the text the file will hold; null for a deletion.
Future<T> changeFile<T>(
  VirtualFileSystem vfs,
  String rawPath,
  String? body,
  ToolUndo? undo,
  Future<T> Function() change, {
  required FileToolNames tools,
  bool? told,
  String? under,
}) async {
  if (undo == null) return change();
  final path = normalizePath(rawPath);
  // A deletion that found nothing to delete changed nothing.
  bool nothing(T out) => body == null && out == false;
  final VirtualFile? before;
  try {
    before = await vfs.read(path);
  } catch (_) {
    // No version to go back to.
    final record = undo.record(
      TaskUndoItem(kind: 'file', name: path, key: _keyFor(vfs, path)),
      told,
    );
    try {
      final out = await change();
      record.settle(nothing(out) ? UndoMade.notMade : UndoMade.made);
      return out;
    } catch (_) {
      record.settle(UndoMade.unknown);
      rethrow;
    }
  }
  if (before == null && body == null) return change();
  final left = _Left(body == null ? null : _digest(body));
  final record = undo.record(_FileWay(vfs, path, before, left, tools, under).change(), told);
  final T out;
  try {
    out = await change();
  } catch (_) {
    await _failed(vfs, path, before, body, left, record);
    rethrow;
  }
  if (nothing(out)) {
    left.failed = UndoOutcome.already;
    record.settle(UndoMade.notMade);
    return out;
  }
  if (body != null) {
    final now = await _readOrNull(vfs, path);
    if (now != null && now.text == body) left.writtenAt = now.updatedAt;
  }
  record.settle(UndoMade.made);
  return out;
}

/// Can this write or deletion be undone, as the file is now? [op] is `'write'` or `'delete'`.
Future<bool> canUndoFile(
  VirtualFileSystem vfs,
  Object? input,
  UndoRoom room,
  String op,
  FileToolNames tools,
) async {
  if (input is! Map) return false;
  final raw = input['path'];
  if (raw is! String || (op != 'delete' && input['content'] is! String)) return false;
  // A path no file can have throws: the gate takes a check that throws as a no.
  final path = normalizePath(raw);
  final before = await vfs.read(path);
  // The change as it would be recorded: what it joins and what taking it back needs count with the
  // earlier changes of the file. What the change will leave need not be known.
  final left = _Left(op == 'delete' ? null : _digest(''));
  final way = _FileWay(vfs, path, before, left, tools, null);
  return room.fits(before?.content.length ?? 0, way.change());
}
