// The file tools over a workspace (`createFileTools`): list, read (with a line range), write
// (with append, writes to one path one after another) and delete - a port of the browser core's
// `files/tools.ts`, the same names, descriptions, schemas and answers. List and read are marked
// read-only, so `ask-writes` asks before a write or a delete; a write that succeeded emits
// `file.written`, a delete of a file that was there `file.deleted`.

import 'dart:async';

import '../agent/task_undo_shared.dart';
import '../events.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import 'undo.dart';
import 'vfs.dart';

/// What one of these tools does, and on which file system (`FileToolBinding`); [op] is
/// `'list'`, `'read'`, `'write'` or `'delete'`.
typedef FileToolBinding = ({VirtualFileSystem vfs, String op});

final _bindings = Expando<FileToolBinding>('fileTool');

/// The file-system binding of a tool made by [createFileTools] (null for any other tool): how
/// the runner's action record knows which tools write or delete a file, whatever their prefix.
FileToolBinding? fileToolBindingOf(Object? tool) => tool is AgentTool ? _bindings[tool] : null;

/// `createFileTools` options.
class FileToolsOptions {
  const FileToolsOptions({this.prefix = 'fs_', this.readOnly = false, this.maxReadChars = 50000});

  /// Tool-name prefix (default 'fs_' → fs_list, fs_read, fs_write, fs_delete).
  final String prefix;

  /// Mount only the read tools.
  final bool readOnly;

  /// Cap on the text fs_read returns (the rest is cut with a marker).
  final int maxReadChars;
}

({int from, int? to})? _lineRangeOf(Object? startLine, Object? endLine) {
  if (startLine == null && endLine == null) return null;
  bool whole(Object? v) => v is int && v >= 1 || v is double && v == v.roundToDouble() && v >= 1;
  if (startLine != null && !whole(startLine)) {
    throw ArgumentError('startLine is a whole number, 1 or more (1 is the first line)');
  }
  if (endLine != null && !whole(endLine)) {
    throw ArgumentError('endLine is a whole number, 1 or more');
  }
  final from = (startLine as num?)?.toInt() ?? 1;
  final to = (endLine as num?)?.toInt();
  if (to != null && to < from) throw ArgumentError('endLine ($to) is before startLine ($from)');
  return (from: from, to: to);
}

String _readLines(String path, String text, ({int from, int? to}) range, int maxChars) {
  final lines = text.split('\n');
  final count = lines.length > 1 && lines.last.isEmpty ? lines.length - 1 : lines.length;
  if (range.from > count) {
    throw ArgumentError(
      '"$path" has $count line${count == 1 ? '' : 's'}; startLine ${range.from} is past its end',
    );
  }
  final last = (range.to ?? count) < count ? (range.to ?? count) : count;
  final out = <String>[];
  var size = 0;
  var line = range.from;
  for (; line <= last; line++) {
    final next = lines[line - 1];
    if (size + next.length + 1 > maxChars && out.isNotEmpty) break;
    out.add(next.length > maxChars ? '${next.substring(0, maxChars)}… [line cut]' : next);
    size += next.length + 1;
  }
  final shown = line - 1;
  final head = '[$path, lines ${range.from}-$shown of $count]';
  final tail = shown < last
      ? '\n… [truncated at $maxChars chars: read on from line ${shown + 1}]'
      : '';
  return '$head\n${out.join('\n')}$tail';
}

Map<String, Object?> _args(Object? input) =>
    input is Map ? input.cast<String, Object?>() : const {};

/// Tools that give the agent the workspace: `<prefix>list`, `<prefix>read` and - unless
/// [FileToolsOptions.readOnly] - `<prefix>write`, `<prefix>delete`.
ToolSet createFileTools(VirtualFileSystem vfs, [FileToolsOptions opts = const FileToolsOptions()]) {
  final p = opts.prefix;
  final maxRead = opts.maxReadChars;
  final tools = <String, AgentTool>{
    '${p}list': AgentTool(
      description:
          'List the files in the workspace (attachments the user added, files you wrote). Optionally only under a directory prefix.',
      inputSchema: const {
        'type': 'object',
        'properties': {
          'prefix': {'type': 'string', 'description': 'Directory prefix, e.g. "/docs"'},
        },
        'additionalProperties': false,
      },
      readOnly: true,
      execute: (input, _) async {
        final prefix = _args(input)['prefix'];
        return [
          for (final f in await vfs.list(prefix is String && prefix.isNotEmpty ? prefix : '/'))
            {'path': f.path, 'mimeType': f.mimeType, 'size': f.size},
        ];
      },
    ),
    '${p}read': AgentTool(
      description:
          'Read a text file from the workspace by its path. For part of a long file, pass a line range: startLine (1 is the first line) and endLine (inclusive; to the end when left out).',
      inputSchema: const {
        'type': 'object',
        'properties': {
          'path': {'type': 'string', 'description': 'Absolute path, e.g. "/notes.md"'},
          'startLine': {
            'type': 'integer',
            'minimum': 1,
            'description': 'The first line to read (1-based). Leave out for the whole file.',
          },
          'endLine': {
            'type': 'integer',
            'minimum': 1,
            'description': 'The last line to read (inclusive). Leave out to read to the end.',
          },
        },
        'required': ['path'],
        'additionalProperties': false,
      },
      readOnly: true,
      execute: (input, _) async {
        final a = _args(input);
        final path = '${a['path'] ?? ''}';
        final range = _lineRangeOf(a['startLine'], a['endLine']);
        final f = await vfs.read(path);
        if (f == null) {
          final known = (await vfs.list()).map((x) => x.path).take(30).toList();
          throw StateError('no file "$path"; files: ${known.isEmpty ? 'none' : known.join(', ')}');
        }
        if (f.encoding == 'base64' && !isTextMime(f.mimeType)) {
          return '"${f.path}" is a binary file (${f.mimeType}, ${f.size} bytes) and cannot be read as text.';
        }
        final text = f.text;
        if (range != null) return _readLines(f.path, text, range, maxRead);
        return text.length > maxRead
            ? '${text.substring(0, maxRead)}… [truncated ${text.length - maxRead} chars]'
            : text;
      },
    ),
  };
  void bind() {
    for (final e in tools.entries) {
      _bindings[e.value] = (vfs: vfs, op: e.key.substring(p.length));
    }
  }

  if (opts.readOnly) {
    bind();
    return tools;
  }
  // Writes to one path run one after another: an append is a read and then a write.
  final queues = <String, Future<void>>{};
  Future<T> serialised<T>(String path, Future<T> Function() fn) {
    String key;
    try {
      key = normalizePath(path);
    } catch (_) {
      return fn(); // the file system refuses the path itself
    }
    final prev = queues[key] ?? Future<void>.value();
    final next = prev.then((_) => fn());
    final tail = next.then<void>((_) {}, onError: (Object _) {});
    queues[key] = tail;
    unawaited(
      tail.then((_) {
        if (identical(queues[key], tail)) queues.remove(key);
      }),
    );
    return next;
  }

  // For the undo journal: which tool a way back amounts to, as mounted in the run.
  final made = (write: '${p}write', delete: '${p}delete');

  tools['${p}write'] = AgentTool(
    description:
        'Write a text file to the workspace (creates or replaces it). Use it for reports, drafts, data the user should be able to open. A long file goes in parts: the first call writes the beginning, each next one adds a part with append: true.',
    inputSchema: const {
      'type': 'object',
      'properties': {
        'path': {'type': 'string', 'description': 'Absolute path, e.g. "/reports/summary.md"'},
        'content': {
          'type': 'string',
          'description': 'The file content (with append: true, the part to add at its end)',
        },
        'mimeType': {'type': 'string', 'description': 'Optional MIME type (guessed from the name)'},
        'append': {
          'type': 'boolean',
          'description':
              'true: add the content at the end of the existing text file (or create it). Leave out to replace the file.',
        },
      },
      'required': ['path', 'content'],
      'additionalProperties': false,
    },
    execute: (input, options) async {
      final a = _args(input);
      final path = '${a['path'] ?? ''}';
      final content = '${a['content'] ?? ''}';
      final mimeType = a['mimeType'] is String ? a['mimeType'] as String : null;
      final undo = toolUndoOf(options);
      // Where a change of the file is recorded, no other one runs alongside it.
      final info = await serialised(
        path,
        () => inFileTurn(vfs, path, undo != null, (waited) async {
          // Stopped while it waited for its turn: nothing is written.
          if (waited) options.abortSignal?.throwIfAborted();
          var body = content;
          if (a['append'] == true) {
            final before = await vfs.read(path);
            if (before != null && before.encoding == 'base64') {
              throw StateError('"${before.path}" is a binary file: append adds to text files only');
            }
            if (before != null) body = before.content + content;
          }
          Future<VirtualFileInfo> write() => vfs.write(path, body, mimeType: mimeType);
          return changeFile(
            vfs,
            path,
            body,
            undo,
            write,
            tools: namesFor(made, undo),
            stop: options.abortSignal,
          );
        }),
      );
      final run = toolRunContextOf(options);
      run?.emit(
        FileWrittenEvent(
          path: info.path,
          mediaType: info.mimeType,
          bytes: info.size,
          step: run.step,
        ),
      );
      return {'written': info.path, 'size': info.size};
    },
  );
  tools['${p}delete'] = AgentTool(
    description: 'Delete a file from the workspace.',
    inputSchema: const {
      'type': 'object',
      'properties': {
        'path': {'type': 'string'},
      },
      'required': ['path'],
      'additionalProperties': false,
    },
    execute: (input, options) async {
      final path = '${_args(input)['path'] ?? ''}';
      final undo = toolUndoOf(options);
      final deleted = await inFileTurn(vfs, path, undo != null, (waited) async {
        if (waited) options.abortSignal?.throwIfAborted();
        return changeFile(
          vfs,
          path,
          null,
          undo,
          () => vfs.delete(path),
          tools: namesFor(made, undo),
          stop: options.abortSignal,
        );
      });
      final run = toolRunContextOf(options);
      if (deleted) run?.emit(FileDeletedEvent(path: normalizePath(path), step: run.step));
      return {'deleted': deleted};
    },
  );
  bind();
  withUndo(
    tools['${p}write']!,
    (input, room) => canUndoFile(vfs, input, room, 'write', namesFor(made, room)),
  );
  withUndo(
    tools['${p}delete']!,
    (input, room) => canUndoFile(vfs, input, room, 'delete', namesFor(made, room)),
  );
  return tools;
}
