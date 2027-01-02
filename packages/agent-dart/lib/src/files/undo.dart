// The way back of a change of a workspace file (`files/undo.ts`; `agent/task_undo_shared.dart` says
// what the rules are): the file as it was is read before the change, in the path's turn, and put
// back only while the file is still what the change left - its text and the time it was written,
// so another task that wrote the same words keeps its work. Of what a change left only a digest is
// kept: changes of one file by one task, with nothing written in between, are one change, and a
// later one needs no more room.

import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart' show Digest, sha256;

import '../abort.dart';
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

final _turns = RecordedTurns();

/// Changes of one file, one after the other where one of them is [recorded]. One file is a path in
/// one workspace: a write that never ends in another holds nothing up. One that [stop] aborts while
/// it waits is not made.
Future<T> inFileTurn<T>(
  VirtualFileSystem vfs,
  String path,
  bool recorded,
  Future<T> Function() fn, [
  AbortSignal? stop,
]) {
  final String key;
  try {
    key = _keyFor(vfs, normalizePath(path));
  } catch (_) {
    return fn(); // the file system refuses the path itself
  }
  return _turns.run(key, recorded, fn, stop);
}

/// A file system as an undo knows it, settled the first time it is asked: keep one object to one
/// workspace for its life.
class _Workspace {
  _Workspace(this.id, this.at);

  /// Two objects have one only where it is certain that they are of one set of files.
  final int id;

  /// What is known of where those files are.
  final UndoWorkspace at;
}

int _lastId = 0;

final _workspaces = Expando<_Workspace>('fileSystems');
final _shared = Expando<Map<String, int>>('namespaces');
final _stores = Expando<int>('stores');

_Workspace _workspaceOf(VirtualFileSystem vfs) => _workspaces[vfs] ??= _settle(vfs);

_Workspace _settle(VirtualFileSystem vfs) {
  final store = fileStoreOf(vfs);
  // Only the package's own way to files - [VirtualFileSystem] itself, no class over it - is known
  // to lead where its store and namespace say.
  if (vfs.runtimeType != VirtualFileSystem || store == null) {
    return _Workspace(++_lastId, const UndoWorkspace());
  }
  return _Workspace(
    (_shared[store] ??= {})[vfs.namespace] ??= ++_lastId,
    UndoWorkspace(
      // The package's own store holds its files itself; one of a host's may share its backend.
      backend: store.runtimeType == MemoryVfsStore
          ? 'memory ${_stores[store] ??= ++_lastId}'
          : null,
      namespace: vfs.namespace,
    ),
  );
}

/// A number for the workspace of [vfs]: what is told apart by it is never taken for one another.
int workspaceIdOf(VirtualFileSystem vfs) => _workspaceOf(vfs).id;

/// A version that was put back has a new time: by that time, the path of the record and what it
/// holds ([_versionOf]), the times it had before. It only answers whether a text is exactly one an
/// undo wrote, so it is shared by all that keep the file in one place ([_keptAt]), views that read
/// other records than their paths say included. Held by the changes that go by it and by nothing
/// else, so it goes with their journals.
class _PutBack {
  final at = <String, Set<int>>{};
}

/// One version of a file: the record it is, what it holds and the time it was written ([at]).
String _versionOf(VirtualFile file, [int? at]) =>
    '${at ?? file.updatedAt}\n${file.path}\n${file.encoding}\n${_digest(file.content)}';

final _putBack = <String, WeakReference<_PutBack>>{};
final _letGo = Finalizer<String>((key) {
  if (_putBack[key]?.target == null) _putBack.remove(key);
});

_PutBack _putBackOf(String key) {
  final known = _putBack[key]?.target;
  if (known != null) return known;
  final made = _PutBack();
  _putBack[key] = WeakReference(made);
  _letGo.attach(made, key);
  return made;
}

/// What is remembered of, by its key (a test's).
Iterable<String> get putBackMemories => _putBack.keys;

String _keyFor(VirtualFileSystem vfs, String path) => '${_workspaceOf(vfs).id}\n$path';

/// Where [vfs] keeps the file of [path]: its store and the key there. Every object over them shares
/// it - a view or a class of the host's too - whatever its workspace. Of one with no store to ask:
/// the file of its workspace.
String _keptAt(VirtualFileSystem vfs, String path) {
  final store = fileStoreOf(vfs);
  if (store == null) return _keyFor(vfs, path);
  return 'store ${_stores[store] ??= ++_lastId}\n${vfs.namespace}:$path';
}

Digest _digest(String text) => sha256.convert(utf8.encode(text));

Future<VirtualFile?> _readOrNull(VirtualFileSystem vfs, String path) async {
  try {
    return await vfs.read(path);
  } catch (_) {
    return null;
  }
}

Future<void> _restore(VirtualFileSystem vfs, String path, VirtualFile file, _PutBack memory) async {
  final wrote = await vfs.write(
    path,
    file.content,
    mimeType: file.mimeType,
    encoding: file.encoding,
  );
  // The time of this very write: read back, another's of the same words could be taken for it.
  final now = _versionOf(file, wrote.updatedAt);
  memory.at[now] = {...?memory.at[now], ...?memory.at[_versionOf(file)], file.updatedAt};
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
      : now != null && _sameFile(now, before) && now.updatedAt == before.updatedAt;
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
  _FileWay(this.vfs, this.path, this.before, this.left, this.tools, this.under, this.putBack);

  final VirtualFileSystem vfs;
  final String path;
  final VirtualFile? before;
  final _Left left;
  final FileToolNames tools;
  final String? under;
  final _PutBack putBack;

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
    return now != null &&
        at != null &&
        _digest(now.text) == text &&
        (now.updatedAt == at || (putBack.at[_versionOf(now)]?.contains(at) ?? false));
  }

  UndoableChange? join(UndoableChange earlier) {
    // Nobody wrote in between: the file is, before this change, as the earlier one left it.
    if (earlier is! _FileChange || !earlier.way.isLeft(before)) return null;
    return _FileWay(vfs, path, earlier.way.before, left, tools, under, putBack).change();
  }

  Future<UndoOutcome> back(AbortSignal gaveUp) => inFileTurn(vfs, path, true, () async {
    // A write that outlived its call, and failed after all.
    final failed = left.failed;
    if (failed != null) return failed;
    final now = await vfs.read(path);
    final was = before;
    // Anything but what this change left is not ours to touch, and not called as before either,
    // however much it looks it: where two file systems are one workspace without it being certain,
    // another task may be the one who wrote it, and undoing that one would bring this change back.
    if (!isLeft(now)) return UndoOutcome.changed;
    // Made and deleted again by the task itself: nothing was there, and nothing is.
    if (was == null && now == null) return UndoOutcome.already;
    if (was != null) {
      await _restore(vfs, path, was, putBack);
    } else {
      await vfs.delete(path);
    }
    return UndoOutcome.undone;
  }, gaveUp);
}

class _FileChange extends UndoableChange {
  _FileChange(this.way, {super.inverse})
    : super(
        kind: 'file',
        name: way.path,
        key: _keyFor(way.vfs, way.path),
        workspace: _workspaceOf(way.vfs).at,
        // Only the version to go back to is held, so only it counts (the browser core holds the
        // text left too, and counts both).
        size: way.before?.content.length ?? 0,
        undo: way.back,
        join: way.join,
        under: way.under,
      );

  final _FileWay way;
}

/// Make one change of a file inside its turn ([inFileTurn]), telling [undo] of it first. [body]:
/// the text the file will hold; null for a deletion. A call stopped by [stop] before the change
/// begins makes none, where it is recorded.
Future<T> changeFile<T>(
  VirtualFileSystem vfs,
  String rawPath,
  String? body,
  ToolUndo? undo,
  Future<T> Function() change, {
  required FileToolNames tools,
  bool? told,
  String? under,
  AbortSignal? stop,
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
    stop?.throwIfAborted();
    final record = undo.record(
      TaskUndoItem(
        kind: 'file',
        name: path,
        key: _keyFor(vfs, path),
        workspace: _workspaceOf(vfs).at,
      ),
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
  // Stopped while the version before was read: nothing is recorded, and nothing done.
  stop?.throwIfAborted();
  if (before == null && body == null) return change();
  final left = _Left(body == null ? null : _digest(body));
  final way = _FileWay(vfs, path, before, left, tools, under, _putBackOf(_keptAt(vfs, path)));
  final record = undo.record(way.change(), told);
  final T out;
  try {
    out = await change();
  } catch (_) {
    await _failed(vfs, path, before, body, left, record);
    rethrow;
  }
  if (nothing(out)) {
    // The file was there when it was read: somebody else took it since.
    left.failed = UndoOutcome.changed;
    record.settle(UndoMade.notMade);
    return out;
  }
  if (body != null) {
    // A file that holds something else by now was overtaken: what the task wrote is not there.
    final now = await _readOrNull(vfs, path);
    // The time is the write's own where it says one: read back, another's of the same words could
    // be taken for it.
    if (now != null && now.text == body) {
      left.writtenAt = out is VirtualFileInfo ? out.updatedAt : now.updatedAt;
    }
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
  // Only asked about: nothing new is remembered.
  final memory = _putBack[_keptAt(vfs, path)]?.target ?? _PutBack();
  final way = _FileWay(vfs, path, before, left, tools, null, memory);
  return room.fits(before?.content.length ?? 0, way.change());
}
