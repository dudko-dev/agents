// A text cut into the pieces the index ranks (apps/app's `knowledge/chunk.ts`): by Markdown
// headings and paragraphs, about 1-2 KB each, every piece with its line range (1-based,
// inclusive) - so a hit names the lines the model reads next (`fs_read` with `startLine` /
// `endLine`). Pure.

import 'limits.dart';

/// A piece of a text: its lines, the heading it is under, its text.
class Chunk {
  const Chunk({
    required this.from,
    required this.to,
    required this.heading,
    required this.text,
    this.message,
    this.role,
  });

  /// The first and last line of the piece in the text (1-based, inclusive).
  final int from;
  final int to;

  /// The Markdown heading the piece is under ('' when none; a CSV's header row).
  final String heading;
  final String text;

  /// A chat's chunk: the message's place in the chat and who wrote it.
  final int? message;
  final String? role;

  Chunk withMessage(int message, String role) =>
      Chunk(from: from, to: to, heading: heading, text: text, message: message, role: role);
}

final _heading = RegExp(r'^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$');
final _fence = RegExp(r'^ {0,3}(`{3,}|~{3,})');
final _blankEnd = RegExp(r'\n\s*$');

/// A heading's text as a title: markup and runs of white space gone, cut.
String _headingText(String raw) {
  final text = raw.replaceAll(RegExp(r'[*_`[\]<>]'), '').replaceAll(RegExp(r'\s+'), ' ').trim();
  return text.length > 200 ? text.substring(0, 200) : text;
}

/// The lines of a text cut into chunks: a Markdown heading (outside a code fence) starts a new
/// chunk and is the heading of the chunks under it; otherwise a chunk is closed at a blank line
/// once it holds [target] characters, and before a line that would take it past [max]. A line
/// longer than [max] is a chunk of its own, cut into pieces of [max].
List<Chunk> chunkLines(
  List<String> lines, {
  bool markdown = false,
  String? heading,
  int target = SearchLimits.chunkTargetChars,
  int max = SearchLimits.chunkMaxChars,
}) {
  final out = <Chunk>[];
  var under = heading ?? '';
  var buffer = <String>[];
  var from = 0;
  var size = 0;
  var body = false;
  String? fence;
  void flush() {
    if (buffer.any((l) => l.trim().isNotEmpty)) {
      out.add(
        Chunk(from: from, to: from + buffer.length - 1, heading: under, text: buffer.join('\n')),
      );
    }
    buffer = [];
    size = 0;
    body = false;
  }

  void add(String line, int n) {
    if (buffer.isEmpty) from = n;
    buffer.add(line);
    size += line.length + 1;
  }

  for (var i = 0; i < lines.length; i++) {
    final n = i + 1;
    final raw = lines[i];
    final line = raw.endsWith('\r') ? raw.substring(0, raw.length - 1) : raw;
    if (markdown && heading == null) {
      final f = _fence.firstMatch(line);
      if (f != null) {
        final mark = f[1]![0];
        fence = fence == null ? mark : (fence == mark ? null : fence);
      }
      final h = fence == null && f == null ? _heading.firstMatch(line) : null;
      if (h != null) {
        // Headings in a row stay together, with the text under the last.
        if (body) flush();
        under = _headingText(h[1]!);
        add(line, n);
        continue;
      }
    }
    if (line.trim().isEmpty) {
      if (size >= target) {
        flush();
      } else if (buffer.isNotEmpty) {
        add(line, n);
      }
      continue;
    }
    if (line.length > max) {
      flush();
      for (var at = 0; at < line.length; at += max) {
        final end = at + max < line.length ? at + max : line.length;
        out.add(Chunk(from: n, to: n, heading: under, text: line.substring(at, end)));
      }
      continue;
    }
    if (size + line.length + 1 > max) flush();
    add(line, n);
    body = true;
  }
  flush();
  // A blank line kept at the end of a chunk says nothing: its range ends at the last text.
  return [
    for (final c in out)
      if (_blankEnd.hasMatch(c.text))
        () {
          final kept = c.text.replaceFirst(_blankEnd, '');
          return Chunk(
            from: c.from,
            to: c.from + kept.split('\n').length - 1,
            heading: c.heading,
            text: kept,
          );
        }()
      else
        c,
  ];
}

const _entities = {'amp': '&', 'lt': '<', 'gt': '>', 'quot': '"', 'apos': "'", 'nbsp': ' '};

/// One entity as its character; a number out of range, or a name not known, as it was.
String _entity(String whole, String body) {
  if (body.startsWith('#')) {
    final hex = body.length > 1 && (body[1] == 'x' || body[1] == 'X');
    final code = int.tryParse(hex ? body.substring(2) : body.substring(1), radix: hex ? 16 : 10);
    return code != null && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCharCode(code)
        : whole;
  }
  return _entities[body.toLowerCase()] ?? whole;
}

/// What a run of markup leaves: only its line breaks, so the lines stay where they are.
String _breaksOf(String markup) => markup.replaceAll(RegExp(r'[^\n]'), '');

/// The text of an HTML file, LINE FOR LINE: tags, comments, scripts and styles become nothing but
/// the line breaks they held. Entities are decoded; nothing is parsed as a document.
String htmlText(String html) => html
    .replaceAllMapped(RegExp(r'<!--[\s\S]*?(?:-->|$)'), (m) => _breaksOf(m[0]!))
    .replaceAllMapped(
      RegExp(
        r'<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)',
        caseSensitive: false,
      ),
      (m) => _breaksOf(m[0]!),
    )
    .replaceAllMapped(RegExp(r'<[^>]*>?'), (m) => m[0]!.contains('\n') ? _breaksOf(m[0]!) : ' ')
    .replaceAllMapped(
      RegExp(r'&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});', caseSensitive: false),
      (m) => _entity(m[0]!, m[1]!),
    );

/// The chunks of a file's text, by what kind of text it is.
List<Chunk> chunkFile(String text, String format) {
  final plain = format == 'html' ? htmlText(text) : text;
  final lines = plain.split('\n');
  if (format == 'csv') {
    var header = lines.first;
    if (header.endsWith('\r')) header = header.substring(0, header.length - 1);
    return chunkLines(lines, heading: header.length > 200 ? header.substring(0, 200) : header);
  }
  return chunkLines(lines, markdown: format == 'markdown');
}

/// A chat's message as the index has it: where it is in the chat, who wrote it, its text.
typedef ChatMessageText = ({int index, String role, String text});

/// The chunks of a chat's messages: each message cut like a Markdown text (answers are Markdown).
List<Chunk> chunkChat(List<ChatMessageText> messages) => [
  for (final m in messages)
    for (final c in chunkLines(m.text.split('\n'), markdown: true)) c.withMessage(m.index, m.role),
];
