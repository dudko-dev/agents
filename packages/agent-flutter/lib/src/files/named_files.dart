// The workspace files an answer NAMES in its text, and what a file is to the UI: ports of
// agent-web-ui's `named-files.ts` and `file-kinds.ts`, the same rules and caps. Pure;
// `test/files_logic_test.dart` holds them to the TypeScript.
//
// What is read as a path, exactly: an inline code span whose whole content is an absolute path,
// and the destination of a Markdown link or image (percent-decoded). Nothing in plain words, a
// fenced block, an indented block or a URL. A path is absolute, one line, at most 512 characters,
// with no empty, `.` or `..` segment, no backslash or control character and no trailing slash -
// never normalised into another path. Then `namedFilesOf` keeps only the paths that EXIST in the
// workspace's listing. The scan is linear in the text (code spans by one pass over the runs of
// backticks, links by a pattern that cannot backtrack across brackets), and reads no more than
// [namedFilesTextMax] characters.

import '../markdown/parse.dart' show workspacePathOf;

export '../markdown/parse.dart' show workspacePathOf;

/// The most files an answer is shown with.
const namedFilesMax = 12;

/// The most distinct paths kept from one text.
const namedFilesScanMax = 200;

/// The most of a text that is scanned.
const namedFilesTextMax = 100000;

final _fenceOpen = RegExp(r'^ {0,3}(`{3,}|~{3,})');
final _fenceClose = RegExp(r'^ {0,3}(`{3,}|~{3,})\s*$');

String _withoutFences(String text) {
  final lines = text.split('\n');
  ({String char, int size})? fence;
  for (var i = 0; i < lines.length; i++) {
    if (fence == null) {
      final open = _fenceOpen.firstMatch(lines[i]);
      if (open != null &&
          !(open[1]![0] == '`' && lines[i].substring(open[0]!.length).contains('`'))) {
        fence = (char: open[1]![0], size: open[1]!.length);
        lines[i] = ' ' * lines[i].length;
      }
      continue;
    }
    final close = _fenceClose.firstMatch(lines[i]);
    if (close != null && close[1]![0] == fence.char && close[1]!.length >= fence.size) {
      fence = null;
    }
    lines[i] = ' ' * lines[i].length;
  }
  return lines.join('\n');
}

String _decoded(String s) {
  if (!s.contains('%')) return s;
  try {
    return Uri.decodeComponent(s);
  } catch (_) {
    return s;
  }
}

List<({int at, int end, String inner})> _codeSpansOf(String text) {
  final runs = <({int at, int size})>[];
  for (var i = text.indexOf('`'); i >= 0; i = text.indexOf('`', i)) {
    var j = i + 1;
    while (j < text.length && text.codeUnitAt(j) == 96) {
      j++;
    }
    runs.add((at: i, size: j - i));
    i = j;
    if (i >= text.length) break;
  }
  final next = List<int>.filled(runs.length, -1);
  final later = <int, int>{};
  for (var k = runs.length - 1; k >= 0; k--) {
    next[k] = later[runs[k].size] ?? -1;
    later[runs[k].size] = k;
  }
  final spans = <({int at, int end, String inner})>[];
  for (var k = 0; k < runs.length;) {
    final close = next[k];
    if (close < 0) {
      k++;
      continue;
    }
    final open = runs[k];
    final end = runs[close].at + runs[close].size;
    spans.add((at: open.at, end: end, inner: text.substring(open.at + open.size, runs[close].at)));
    k = close + 1;
  }
  return spans;
}

final _link = RegExp(
  r'''!?\[[^[\]\n]*\]\(\s*(<[^<>\n]+>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)''',
);

/// The workspace paths a text names, in the order they appear, each once, at most
/// [namedFilesScanMax].
List<String> pathsNamedIn(String text) {
  if (text.isEmpty) return const [];
  final head = text.length > namedFilesTextMax ? text.substring(0, namedFilesTextMax) : text;
  if (!head.contains('/')) return const [];
  final found = <({int at, String path})>[];
  var masked = _withoutFences(head);
  final spans = _codeSpansOf(masked);
  final parts = StringBuffer();
  var from = 0;
  for (final span in spans) {
    var inner = span.inner;
    if (inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ')) {
      inner = inner.substring(1, inner.length - 1);
    }
    final path = workspacePathOf(inner);
    if (path != null) found.add((at: span.at, path: path));
    parts
      ..write(masked.substring(from, span.at))
      ..write(' ' * (span.end - span.at));
    from = span.end;
  }
  masked = '$parts${masked.substring(from)}';
  for (final m in _link.allMatches(masked)) {
    final dest = m[1]!.startsWith('<') ? m[1]!.substring(1, m[1]!.length - 1) : m[1]!;
    final path = workspacePathOf(_decoded(dest));
    if (path != null) found.add((at: m.start, path: path));
  }
  // Stable, by position (JavaScript's sort is stable).
  final ordered = [for (var i = 0; i < found.length; i++) (i, found[i])]
    ..sort((a, b) {
      final d = a.$2.at - b.$2.at;
      return d != 0 ? d : a.$1 - b.$1;
    });
  final out = <String>[];
  final seen = <String>{};
  for (final (_, f) in ordered) {
    if (!seen.add(f.path)) continue;
    out.add(f.path);
    if (out.length >= namedFilesScanMax) break;
  }
  return out;
}

/// The paths of [named] that are files of the workspace ([exists] answers from its listing,
/// never by reading anything), without [exclude], in order, at most [max].
List<String> namedFilesOf(
  List<String> named,
  bool Function(String path) exists, {
  Iterable<String> exclude = const [],
  int max = namedFilesMax,
}) {
  final skip = {...exclude};
  final out = <String>[];
  for (final path in named) {
    if (out.length >= max) break;
    if (skip.contains(path) || !exists(path)) continue;
    skip.add(path);
    out.add(path);
  }
  return out;
}

// ── file-kinds.ts ─────────────────────────────────────────────────────────────

/// The core's `MEDIA_IMAGE_TYPES`: the pictures its media tools take.
const mediaImageTypes = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/// The core's `MEDIA_AUDIO_TYPES`.
const mediaAudioTypes = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
};

final _textMime = RegExp(r'^text\/|json|xml|yaml|javascript|typescript|svg');
final _code = RegExp(
  r'\.(?:js|mjs|cjs|jsx|ts|tsx|css|scss|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|sql|xml|svg|yaml|yml|toml)$',
  caseSensitive: false,
);
final _htmlName = RegExp(r'\.x?html?$', caseSensitive: false);
final _mdName = RegExp(r'\.(?:md|markdown)$', caseSensitive: false);
final _csvName = RegExp(r'\.(?:csv|tsv)$', caseSensitive: false);
final _jsonName = RegExp(r'\.json$', caseSensitive: false);
final _txtName = RegExp(r'\.(?:txt|log)$', caseSensitive: false);

String _mimeOf(String mediaType) => mediaType.toLowerCase().split(';').first.trim();

/// The kind of a file: 'html' | 'markdown' | 'csv' | 'json' | 'image' | 'code' | 'text' | 'file'
/// - by its MIME type first and its extension second. `image` is only what the core's media tools
/// take (never SVG, shown as its source); `file` cannot be shown as text.
String fileKindOf(String path, String mediaType) {
  final mime = _mimeOf(mediaType);
  if (mediaImageTypes.containsKey(mime)) return 'image';
  if (mime == 'text/html' || mime == 'application/xhtml+xml' || _htmlName.hasMatch(path)) {
    return 'html';
  }
  if (mime == 'text/markdown' || _mdName.hasMatch(path)) return 'markdown';
  if (mime == 'text/csv' || _csvName.hasMatch(path)) return 'csv';
  if (mime == 'application/json' || _jsonName.hasMatch(path)) return 'json';
  if (_code.hasMatch(path)) return 'code';
  if (mime == 'text/plain' || _txtName.hasMatch(path) || _textMime.hasMatch(mime)) return 'text';
  return 'file';
}

/// The last segment of a path: what a chip is called and what a download is saved as.
String fileNameOf(String path) {
  final parts = path.split('/').where((s) => s.isNotEmpty).toList();
  return parts.isEmpty ? 'file' : parts.last;
}

/// How a generated file may be shown: 'image' | 'audio' | null.
String? mediaFamilyOf(String mediaType) {
  final type = _mimeOf(mediaType);
  if (mediaImageTypes.containsKey(type)) return 'image';
  if (mediaAudioTypes.containsKey(type)) return 'audio';
  return null;
}
