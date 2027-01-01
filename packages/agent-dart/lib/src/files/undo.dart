// The way back of a change of a workspace file (`files/undo.ts`; `agent/task_undo_shared.dart` says
// what the rules are): the file as it was is read before the change, in the path's turn, and put
// back only while the file is still what the change left - its text and the time it was written,
// so another task that wrote the same words keeps its work.

import 'dart:async';

import '../agent/task_undo_shared.dart';
import 'vfs.dart';

final _queues = Expando<Map<String, Future<void>>>('fileTurns');

/// Changes of one path of a file system, one after the other.
Future<T> inFileTurn<T>(VirtualFileSystem vfs, String path, Future<T> Function() fn) {
  final String key;
  try {
    key = normalizePath(path);
  } catch (_) {
    return fn(); // the file system refuses the path itself
  }
  final turns = _queues[vfs] ??= {};
  final prev = turns[key] ?? Future<void>.value();
  final next = prev.then((_) => fn());
  final tail = next.then<void>((_) {}, onError: (Object _) {});
  turns[key] = tail;
  unawaited(
    tail.then((_) {
      if (identical(turns[key], tail)) turns.remove(key);
    }),
  );
  return next;
}

/// A version that was put back has a new time: the times it had before.
final _putBack = Expando<Map<String, ({int now, Set<int> was})>>('filesPutBack');

bool _wasWrittenAt(VirtualFileSystem vfs, VirtualFile file, int at) {
  if (file.updatedAt == at) return true;
  final known = _putBack[vfs]?[file.path];
  return known != null && known.now == file.updatedAt && known.was.contains(at);
}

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

/// Make one change of a file inside its turn ([inFileTurn]), telling [undo] of it first. [body]:
/// the text the file will hold; null for a deletion.
Future<T> changeFile<T>(
  VirtualFileSystem vfs,
  String rawPath,
  String? body,
  ToolUndo? undo,
  bool? told,
  Future<T> Function() change,
) async {
  if (undo == null) return change();
  final path = normalizePath(rawPath);
  final VirtualFile? before;
  try {
    before = await vfs.read(path);
  } catch (_) {
    undo.record(TaskUndoItem(kind: 'file', name: path), told);
    return change();
  }
  if (before == null && body == null) return change();
  // When it was written. Unknown (the write failed, or was not seen): never taken for ours.
  int? writtenAt;
  Future<UndoOutcome> back() async {
    final now = await vfs.read(path);
    if (now == null) {
      if (body != null) return before != null ? UndoOutcome.changed : UndoOutcome.already;
      await _restore(vfs, path, before!);
      return UndoOutcome.undone;
    }
    final at = writtenAt;
    final ours = body != null && now.text == body && at != null && _wasWrittenAt(vfs, now, at);
    if (!ours) {
      return before != null && _sameFile(now, before) ? UndoOutcome.already : UndoOutcome.changed;
    }
    if (before != null) {
      await _restore(vfs, path, before);
    } else {
      await vfs.delete(path);
    }
    return UndoOutcome.undone;
  }

  undo.record(
    UndoableChange(
      kind: 'file',
      name: path,
      size: (before?.content.length ?? 0) + (body?.length ?? 0),
      undo: () => inFileTurn(vfs, path, back),
    ),
    told,
  );
  final out = await change();
  if (body != null) {
    final now = await _readOrNull(vfs, path);
    if (now != null && now.text == body) writtenAt = now.updatedAt;
  }
  return out;
}

/// Can this write or deletion be undone, as the file is now? [op] is `'write'` or `'delete'`.
Future<bool> canUndoFile(VirtualFileSystem vfs, Object? input, UndoRoom room, String op) async {
  if (input is! Map) return false;
  final path = input['path'];
  if (path is! String) return false;
  final before = (await vfs.read(path))?.content.length ?? 0;
  if (op == 'delete') return room.fits(before);
  final content = input['content'];
  if (content is! String) return false;
  return room.fits(before + content.length + (input['append'] == true ? before : 0));
}
