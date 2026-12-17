// The platform's own file picker for the composer's "+" (`file_picker`: the system's dialog on
// desktop, the photo library and the files app on a phone, an <input type=file> on the web), and
// the media type of a picked file by its name.

import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';

/// A file the person picked: its name, media type and bytes.
class PickedFile {
  const PickedFile({required this.name, required this.mediaType, required this.bytes})
    : size = null;

  /// A file too large to be worth reading (a drop or a paste over every bound): only its length,
  /// so the composer refuses it in words without its bytes in memory.
  PickedFile.unread({required this.name, required this.mediaType, required int this.size})
    : bytes = Uint8List(0);
  final String name;
  final String mediaType;
  final Uint8List bytes;

  /// The length of a file that was not read ([PickedFile.unread]); null: [bytes] is the file.
  final int? size;

  /// The file's length in bytes.
  int get length => size ?? bytes.length;
}

const _types = {
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'heic': 'image/heic',
  'heif': 'image/heif',
  'bmp': 'image/bmp',
  'svg': 'image/svg+xml',
  'pdf': 'application/pdf',
  'txt': 'text/plain',
  'md': 'text/markdown',
  'markdown': 'text/markdown',
  'csv': 'text/csv',
  'tsv': 'text/tab-separated-values',
  'json': 'application/json',
  'xml': 'application/xml',
  'yaml': 'application/yaml',
  'yml': 'application/yaml',
  'html': 'text/html',
  'htm': 'text/html',
  'css': 'text/css',
  'js': 'text/javascript',
  'mjs': 'text/javascript',
  'ts': 'text/typescript',
  'tsx': 'text/typescript',
  'py': 'text/x-python',
  'sh': 'application/x-sh',
  'sql': 'application/sql',
  'toml': 'application/toml',
  'log': 'text/plain',
  'zip': 'application/zip',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'mp3': 'audio/mpeg',
  'wav': 'audio/wav',
  'm4a': 'audio/mp4',
  'webm': 'audio/webm',
};

/// A file's media type by its extension ('application/octet-stream' when unknown).
String mediaTypeFromName(String name) {
  final dot = name.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return _types[name.substring(dot + 1).toLowerCase()] ?? 'application/octet-stream';
}

/// Open the platform's picker; the files picked (none when the person cancelled).
Future<List<PickedFile>> pickComposerFiles({bool imagesOnly = false}) async {
  final picked = await FilePicker.pickFiles(type: imagesOnly ? FileType.image : FileType.any);
  return [
    for (final f in picked)
      PickedFile(name: f.name, mediaType: mediaTypeFromName(f.name), bytes: await f.readAsBytes()),
  ];
}
