// The workspace a sandbox is bound to (the port of `sandbox/files.ts`): the virtual file system
// the agent's own file tools work on, and - per operation - the NAME of the tool that grants it.
// The guest gets an operation only when the agent has the tool for it (a read-only mount gives no
// `writeFile`), and every call passes the consent gate under that tool's name, so a rule that
// denies `fs_write` denies the guest's writes too.

import 'dart:convert';

import '../agent/task_undo_shared.dart';
import '../files/tools.dart';
import '../files/undo.dart';
import '../files/vfs.dart';
import '../tools/tool.dart';
import 'engine.dart';

/// The file tools a sandbox is bound to (`SandboxFiles`).
class SandboxFiles {
  SandboxFiles(this.vfs);
  final VirtualFileSystem vfs;
  String? read;
  String? write;
  String? list;
}

/// The agent's consent gate, as a tool reaches it (`ToolRunContext.approve`). One that answers
/// true (`ToolRunContext.approveRecorded`) allowed a write as one that can be undone.
typedef SandboxApprove = Future<void> Function(String toolName, Object? input, bool readOnly);

/// Find the file tools among the mounted tools (the first file system that can be read wins).
SandboxFiles? sandboxFilesOf(ToolSet tools) {
  SandboxFiles? files;
  for (final e in tools.entries) {
    final binding = fileToolBindingOf(e.value);
    if (binding == null || binding.op == 'delete') continue;
    files ??= SandboxFiles(binding.vfs);
    if (!identical(files.vfs, binding.vfs)) continue;
    switch (binding.op) {
      case 'read':
        files.read ??= e.key;
      case 'write':
        files.write ??= e.key;
      case 'list':
        files.list ??= e.key;
    }
  }
  return files != null && (files.read != null || files.write != null || files.list != null)
      ? files
      : null;
}

List<String> sandboxHostOps(SandboxFiles files) => [
  if (files.read != null) 'readFile',
  if (files.write != null) 'writeFile',
  if (files.list != null) 'readdir',
];

String _pathOf(Object? value, String what) {
  if (value is! String || value.isEmpty) throw StateError('$what: a path (string) is required');
  // Throws on a path that climbs out of the root; there is nothing above it to reach.
  try {
    return normalizePath(value);
  } on ArgumentError catch (e) {
    throw StateError('${e.message}');
  }
}

/// Read one workspace file as text, under the same rules as `fs_read` plus a size cap.
Future<String> readWorkspaceText(
  SandboxFiles files,
  String path,
  SandboxApprove? approve,
  int maxChars,
) async {
  final read = files.read;
  if (read == null) throw StateError('reading files is not available in this sandbox');
  await approve?.call(read, {'path': path}, true);
  final f = await files.vfs.read(path);
  if (f == null) throw StateError('no file "$path"');
  if (f.encoding == 'base64' && !isTextMime(f.mimeType)) {
    throw StateError('"$path" is a binary file (${f.mimeType}) and cannot be read as text');
  }
  // `atob`: each byte one character.
  final text = f.encoding == 'base64' ? latin1.decode(f.bytes) : f.content;
  if (text.length > maxChars) {
    throw StateError('"$path" is ${text.length} characters; the sandbox reads at most $maxChars');
  }
  return text;
}

/// The journal's record of a program's write: an undo of it needs what the write tool needs, not
/// the program's tool alone.
class _UnderTool implements ToolUndo {
  _UnderTool(this._undo, this._tool);
  final ToolUndo _undo;
  final String _tool;

  @override
  bool fits(int size) => _undo.fits(size);

  @override
  void record(TaskUndoItem change, [bool? told]) => _undo.record(
    change is UndoableChange
        ? UndoableChange(
            kind: change.kind,
            name: change.name,
            size: change.size,
            undo: change.undo,
            under: _tool,
          )
        : change,
    told,
  );
}

/// Serves the guest's `fs` calls on the agent's side of the boundary. [onWrite] is told about
/// every file the guest wrote, after the write succeeded (the run's `file.written`); [undo] of
/// every write before it is made (a task's undo journal).
SandboxHostCall createFileHost(
  SandboxFiles files,
  SandboxApprove? approve, [
  void Function(VirtualFileInfo file)? onWrite,
  ToolUndo? undo,
]) => (op, args) async {
  Object? arg(int i) => i < args.length ? args[i] : null;
  switch (op) {
    case 'readFile':
      return readWorkspaceText(files, _pathOf(arg(0), 'fs.readFile'), approve, sandboxMaxFileChars);
    case 'writeFile':
      final write = files.write;
      if (write == null) throw StateError('writing files is not available in this sandbox');
      final path = _pathOf(arg(0), 'fs.writeFile');
      final content = arg(1);
      if (content is! String) throw StateError('fs.writeFile: the content must be a string');
      if (content.length > sandboxMaxFileChars) {
        throw StateError(
          'fs.writeFile: ${content.length} characters; the sandbox writes at most $sandboxMaxFileChars',
        );
      }
      final asked = approve?.call(write, {'path': path, 'content': content}, false);
      final allowed = await (asked as Future<Object?>?);
      final recorder = undo == null ? null : _UnderTool(undo, write);
      final info = await inFileTurn(
        files.vfs,
        path,
        () => changeFile(
          files.vfs,
          path,
          content,
          recorder,
          allowed == true ? true : null,
          () => files.vfs.write(path, content),
        ),
      );
      onWrite?.call(info);
      return null;
    case 'readdir':
      final list = files.list;
      if (list == null) throw StateError('listing files is not available in this sandbox');
      final a = arg(0);
      final prefix = a == null || a == '/' ? '/' : _pathOf(a, 'fs.readdir');
      await approve?.call(list, {'prefix': prefix}, true);
      return [for (final f in await files.vfs.list(prefix)) f.path];
    default:
      throw StateError(
        'fs.${op.length > 40 ? op.substring(0, 40) : op} is not available in this sandbox',
      );
  }
};

/// The workspace modules a program refers to, by literal path, followed through their own
/// imports: what the guest's loader will be able to load. A file that is missing, too large, of
/// another kind, or outside the root is simply not handed over - the guest's `import` of it then
/// fails with the reason. Bounded in count and total size.
Future<Map<String, String>> collectModules(
  SandboxFiles files,
  String code,
  String filename,
  SandboxApprove? approve,
  int maxModuleChars,
) async {
  final modules = <String, String>{};
  if (files.read == null) return modules;
  final seen = <String>{};
  final queue = <({String source, String base})>[(source: code, base: filename)];
  var total = 0;
  while (queue.isNotEmpty) {
    final next = queue.removeAt(0);
    for (final spec in moduleSpecifiersOf(next.source)) {
      String path;
      try {
        path = normalizePath(resolveModulePath(next.base, spec));
      } catch (_) {
        continue;
      }
      if (!seen.add(path)) continue;
      if (!sandboxModuleExtensions.any((ext) => path.toLowerCase().endsWith(ext))) continue;
      if (seen.length > sandboxMaxModules) return modules;
      String text;
      try {
        text = await readWorkspaceText(files, path, approve, maxModuleChars);
      } catch (_) {
        continue;
      }
      if (total + text.length > sandboxMaxModuleCharsTotal) continue;
      total += text.length;
      modules[path] = text;
      if (!path.toLowerCase().endsWith('.json')) queue.add((source: text, base: path));
    }
  }
  return modules;
}
