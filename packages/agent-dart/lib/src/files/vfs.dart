// A small virtual file system - the agent's (and the person's) workspace: attachments the person
// adds, reports the agent writes. A port of the browser core's `files/vfs.ts`: the same paths
// (POSIX-like, always absolute, a "directory" is a prefix), the same records and limits. Where it
// keeps the files is a `VfsStore`: in memory by default (`MemoryVfsStore`); the Flutter package
// gives one on the device's database (sembast).

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import '../base64_lenient.dart';

/// A file of the workspace (`VirtualFile`).
class VirtualFile {
  const VirtualFile({
    required this.path,
    required this.content,
    required this.encoding,
    required this.mimeType,
    required this.size,
    required this.updatedAt,
  });

  final String path;

  /// Text, or base64 for binary content (see [encoding]).
  final String content;

  /// 'utf8' | 'base64'
  final String encoding;
  final String mimeType;

  /// Size of the decoded content in bytes.
  final int size;
  final int updatedAt;

  /// The listing entry (no content).
  VirtualFileInfo get info => VirtualFileInfo(
    path: path,
    encoding: encoding,
    mimeType: mimeType,
    size: size,
    updatedAt: updatedAt,
  );

  /// The decoded bytes. Base64 is read as the browser's `atob` reads it (no padding needed, ASCII
  /// whitespace ignored), and in the url alphabet; a [FormatException] for what is not base64.
  Uint8List get bytes => encoding == 'base64'
      ? base64DecodeLenient(content)
      : Uint8List.fromList(utf8.encode(content));

  /// The text (a base64 file decoded as UTF-8, malformed bytes replaced).
  String get text => encoding == 'base64' ? utf8.decode(bytes, allowMalformed: true) : content;

  Map<String, Object?> toJson() => {
    'path': path,
    'content': content,
    'encoding': encoding,
    'mimeType': mimeType,
    'size': size,
    'updatedAt': updatedAt,
  };

  static VirtualFile? fromJson(Object? json) {
    if (json is! Map) return null;
    final path = json['path'];
    final content = json['content'];
    if (path is! String || content is! String) return null;
    return VirtualFile(
      path: path,
      content: content,
      encoding: json['encoding'] == 'base64' ? 'base64' : 'utf8',
      mimeType: json['mimeType'] is String ? json['mimeType'] as String : mimeFromPath(path),
      size: (json['size'] as num?)?.toInt() ?? 0,
      updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
    );
  }
}

/// A listing entry (`VirtualFileInfo`): a file without its content.
class VirtualFileInfo {
  const VirtualFileInfo({
    required this.path,
    required this.encoding,
    required this.mimeType,
    required this.size,
    required this.updatedAt,
  });
  final String path;
  final String encoding;
  final String mimeType;
  final int size;
  final int updatedAt;
  Map<String, Object?> toJson() => {
    'path': path,
    'encoding': encoding,
    'mimeType': mimeType,
    'size': size,
    'updatedAt': updatedAt,
  };
}

/// Where a file system keeps its files: one record per key (`<namespace>:<path>`).
abstract class VfsStore {
  Future<VirtualFile?> get(String key);
  Future<void> put(String key, VirtualFile file);
  Future<void> delete(String key);

  /// Every file whose key starts with [prefix].
  Future<List<VirtualFile>> all(String prefix);
}

/// A store that can say what it holds without reading it. A [VirtualFileSystem] lists through
/// [infos] when its store is one, so a listing of large files costs their headers only; a store
/// that is a [VfsStore] alone is listed through [VfsStore.all], as before.
abstract class VfsHeaderStore implements VfsStore {
  /// The entry of every file whose key starts with [prefix]: no content is read.
  Future<List<VirtualFileInfo>> infos(String prefix);
}

/// Files in memory (tests, a private session).
class MemoryVfsStore implements VfsStore {
  final Map<String, VirtualFile> _files = {};
  @override
  Future<VirtualFile?> get(String key) async => _files[key];
  @override
  Future<void> put(String key, VirtualFile file) async => _files[key] = file;
  @override
  Future<void> delete(String key) async => _files.remove(key);
  @override
  Future<List<VirtualFile>> all(String prefix) async => [
    for (final e in _files.entries)
      if (e.key.startsWith(prefix)) e.value,
  ];
}

/// A change made through a file system: 'write' | 'delete' and the path.
typedef VfsChange = ({String type, String path});

const _mime = {
  'txt': 'text/plain',
  'md': 'text/markdown',
  'json': 'application/json',
  'csv': 'text/csv',
  'html': 'text/html',
  'css': 'text/css',
  'js': 'text/javascript',
  'ts': 'text/typescript',
  'svg': 'image/svg+xml',
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'pdf': 'application/pdf',
  'xml': 'application/xml',
  'yaml': 'text/yaml',
  'yml': 'text/yaml',
};

/// A best-effort MIME type from a file name.
String mimeFromPath(String path) =>
    _mime[path.split('.').last.toLowerCase()] ?? 'application/octet-stream';

final _textMime = RegExp(r'^text\/|json|xml|yaml|javascript|typescript|svg');

/// True for MIME types the agent can read as text.
bool isTextMime(String mime) => _textMime.hasMatch(mime);

/// Normalise a path: absolute, forward slashes, no "." / ".." / empty segments. Throws on a path
/// that escapes the root.
String normalizePath(String input) {
  final parts = <String>[];
  for (final seg in input.replaceAll('\\', '/').split('/')) {
    if (seg.isEmpty || seg == '.') continue;
    if (seg == '..') {
      if (parts.isEmpty) throw ArgumentError('path "$input" escapes the root');
      parts.removeLast();
      continue;
    }
    parts.add(seg);
  }
  if (parts.isEmpty) throw ArgumentError('a file path is required');
  return '/${parts.join('/')}';
}

final _trailingPad = RegExp(r'(?<!=)=+$');

int _byteLength(String content, String encoding) => encoding == 'base64'
    ? (content.replaceFirst(_trailingPad, '').length * 3) ~/ 4
    : utf8.encode(content).length;

/// The paths as a listing orders them (case folded first, then the code units).
int comparePaths(String a, String b) {
  final c = a.toLowerCase().compareTo(b.toLowerCase());
  return c != 0 ? c : a.compareTo(b);
}

final _stores = Expando<VfsStore>('fileStores');

/// The store [vfs] keeps its files in. Internal (the undo of a task asks it); null for a class that
/// only implements [VirtualFileSystem].
VfsStore? fileStoreOf(VirtualFileSystem vfs) => _stores[vfs];

/// The workspace (`VirtualFileSystem`).
class VirtualFileSystem {
  VirtualFileSystem({
    VfsStore? store,
    this.namespace = 'default',
    int maxFileBytes = 10 * 1024 * 1024,
    int Function()? now,
  }) : _store = store ?? MemoryVfsStore(),
       _maxFileBytes = maxFileBytes,
       _now = now ?? (() => DateTime.now().millisecondsSinceEpoch) {
    _stores[this] = _store;
  }

  final VfsStore _store;

  /// Isolates several file systems in one store.
  final String namespace;
  final int _maxFileBytes;
  final int Function() _now;
  final _changes = StreamController<VfsChange>.broadcast(sync: true);

  /// The writes and deletes made through THIS file system (e.g. to refresh a file list).
  Stream<VfsChange> get changes => _changes.stream;

  /// The largest file it takes, in bytes.
  int get maxFileBytes => _maxFileBytes;

  String _key(String path) => '$namespace:$path';

  void _notify(String type, String path) {
    if (!_changes.isClosed) _changes.add((type: type, path: path));
  }

  /// Write a file: [content] a String (text, or base64 with `encoding: 'base64'`) or bytes.
  Future<VirtualFileInfo> write(
    String path,
    Object content, {
    String? mimeType,
    String? encoding,
  }) async {
    final p = normalizePath(path);
    final binary = content is Uint8List;
    final enc = binary ? 'base64' : (encoding ?? 'utf8');
    final text = binary ? base64Encode(content) : '$content';
    final size = binary ? content.length : _byteLength(text, enc);
    if (size > _maxFileBytes) {
      throw StateError('"$p" is $size bytes; the limit is $_maxFileBytes');
    }
    final file = VirtualFile(
      path: p,
      content: text,
      encoding: enc,
      mimeType: mimeType ?? mimeFromPath(p),
      size: size,
      updatedAt: _now(),
    );
    await _store.put(_key(p), file);
    _notify('write', p);
    return file.info;
  }

  static final _dataUrl = RegExp(r'^data:([^;,]+)?(;base64)?,(.*)$', dotAll: true);

  /// Store a data URL ("data:image/png;base64,…") as a file.
  Future<VirtualFileInfo> writeDataUrl(String path, String dataUrl) {
    final m = _dataUrl.firstMatch(dataUrl);
    if (m == null) throw const FormatException('not a data URL');
    final mimeType = m[1] ?? 'application/octet-stream';
    return m[2] != null
        ? write(path, m[3]!, mimeType: mimeType, encoding: 'base64')
        : write(path, Uri.decodeComponent(m[3]!), mimeType: mimeType);
  }

  Future<VirtualFile?> read(String path) => _store.get(_key(normalizePath(path)));

  /// The file as a data URL.
  Future<String?> readDataUrl(String path) async {
    final f = await read(path);
    if (f == null) return null;
    return f.encoding == 'base64'
        ? 'data:${f.mimeType};base64,${f.content}'
        : 'data:${f.mimeType};charset=utf-8,${Uri.encodeComponent(f.content)}';
  }

  Future<bool> delete(String path) async {
    final p = normalizePath(path);
    bool existed;
    try {
      existed = await _store.get(_key(p)) != null;
    } catch (_) {
      // There, and not readable (a store may list a file whose content is gone): still removed.
      existed = true;
    }
    await _store.delete(_key(p));
    if (existed) _notify('delete', p);
    return existed;
  }

  /// Files under a prefix ("/" = all), sorted by path.
  Future<List<VirtualFileInfo>> list([String prefix = '/']) async {
    final dir = prefix == '/' ? '/' : '${normalizePath(prefix)}/';
    final store = _store;
    final files = store is VfsHeaderStore
        ? await store.infos('$namespace:')
        : [for (final f in await store.all('$namespace:')) f.info];
    return [
      for (final f in files)
        if (dir == '/' || f.path.startsWith(dir)) f,
    ]..sort((a, b) => comparePaths(a.path, b.path));
  }

  /// Remove every file (of this namespace).
  Future<void> clear() async {
    for (final f in await list()) {
      await delete(f.path);
    }
  }

  /// Stop telling listeners about changes.
  Future<void> close() => _changes.close();
}
