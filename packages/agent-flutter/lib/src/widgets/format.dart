// What the web chat's `format.ts` does for a view: tokens, durations, a value's one-line preview.

import 'dart:convert';
import 'dart:math';

/// Markdown as the words it reads as, for a line of preview (the web's `plainText`, the same
/// rules): no `**`, `*`, `_`, backticks, heading or quote marks, or link addresses. Not a parser:
/// what a code span or a fence holds stays as written.
String plainText(String markdown) {
  final code = <String>[];
  String keep(String content) {
    code.add(content);
    return '\u0000${code.length - 1}\u0000';
  }

  var s = markdown.replaceAll('\u0000', '');
  for (final (mark, put) in <(RegExp, String Function(Match))>[
    (_fence, (m) => keep(m[1]!)),
    (_span, (m) => keep(m[2]!.trim())),
    (_link, (m) => m[1]!),
    (_heading, (_) => ''),
    (_quote, (_) => ''),
    (_rule, (_) => ''),
    (_bullet, (m) => '${m[1]}• '),
    (_bold, (m) => m[1]!),
    (_boldUnder, (m) => m[1]!),
    (_struck, (m) => m[1]!),
    (_italic, (m) => m[1]!),
    (_italicUnder, (m) => m[1]!),
    // A mark whose pair is not there (a text cut, or still streaming).
    (_loose, (_) => ''),
    (_kept, (m) => code[int.parse(m[1]!)]),
  ]) {
    s = s.replaceAllMapped(mark, put);
  }
  return s;
}

final _fence = RegExp(
  r'^[ \t]*(?:```|~~~)[^\n]*\n([\s\S]*?)(?:^[ \t]*(?:```|~~~)[ \t]*$|(?![\s\S]))',
  multiLine: true,
);
final _span = RegExp(r'(`+)(?!`)([^\n]*?[^`])\1(?!`)');
final _link = RegExp(r'!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"\n]*")?\)');
final _heading = RegExp(r'^[ \t]{0,3}#{1,6}[ \t]+', multiLine: true);
final _quote = RegExp(r'^[ \t]{0,3}(?:>[ \t]?)+', multiLine: true);
final _rule = RegExp(r'^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$', multiLine: true);
final _bullet = RegExp(r'^([ \t]*)[-*+][ \t]+', multiLine: true);
final _bold = RegExp(r'\*\*(?=\S)([\s\S]*?\S)\*\*');
final _boldUnder = RegExp(
  r'(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])',
  unicode: true,
);
final _struck = RegExp(r'~~(?=\S)([\s\S]*?\S)~~');
final _italic = RegExp(
  r'(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])',
  unicode: true,
);
final _italicUnder = RegExp(
  r'(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])',
  unicode: true,
);
final _loose = RegExp(
  r'(?<![\p{L}\p{N}*])\*\*(?=\S)|(?<=[^\s*])\*\*(?![\p{L}\p{N}*])',
  unicode: true,
);
final _kept = RegExp('\u0000(\\d+)\u0000');

/// 1234 → "1.2k", 12345 → "12k" (`formatTokens`).
String formatTokens(num n) =>
    n >= 1000 ? '${(n / 1000).toStringAsFixed(n >= 10000 ? 0 : 1)}k' : '${n.round()}';

/// 340 → "340 ms", 4200 → "4.2 s", 125000 → "2m 5s" (`formatDuration`).
String formatDuration(num ms) {
  if (ms < 1000) return '${ms.round()} ms';
  if (ms < 60000) return '${(ms / 1000).toStringAsFixed(ms < 10000 ? 1 : 0)} s';
  final s = (ms / 1000).round();
  return '${s ~/ 60}m ${s % 60}s';
}

/// A one-line preview of a tool's input or output, cut at [max] (`previewValue`). A row asks for it
/// on every rebuild and an input may be a whole file: the value is encoded only as far as the
/// preview shows it.
String previewValue(Object? value, [int max = 140]) {
  if (value == null) return '';
  var line = _Line(max);
  try {
    if (value is String) {
      line.add(value);
    } else {
      _encodeInto(line, value);
    }
  } catch (_) {
    // Not JSON (a number that is none, an object of the host's): its own words.
    line = _Line(max)..add('$value');
  }
  final text = line.text;
  return text.length > max ? '${text.substring(0, max - 1)}…' : text;
}

final _blank = RegExp(r'\s');

/// One line built up to just past [max]: a run of blanks is one space, none at either end.
class _Line {
  _Line(this.max);
  final int max;
  final _out = StringBuffer();
  bool _space = false;

  /// There is more than the preview shows: nothing further needs to be read.
  bool get full => _out.length > max;

  void add(String s) {
    for (var i = 0; i < s.length && !full; i++) {
      final c = s.codeUnitAt(i);
      if (c == 32 || (c >= 9 && c <= 13) || (c > 127 && _blank.hasMatch(s[i]))) {
        _space = _out.isNotEmpty;
        continue;
      }
      if (_space) _out.write(' ');
      _space = false;
      _out.writeCharCode(c);
    }
  }

  String get text => _out.toString();
}

/// [value] as `jsonEncode` writes it, a piece at a time, until [line] is full.
void _encodeInto(_Line line, Object? value) {
  if (line.full) return;
  switch (value) {
    case final String s:
      line.add('"');
      // In pieces that never cut a surrogate pair (half of one is written as an escape).
      for (var at = 0; at < s.length && !line.full;) {
        var end = min(at + 64, s.length);
        if (end < s.length && (s.codeUnitAt(end - 1) & 0xfc00) == 0xd800) end++;
        final piece = jsonEncode(s.substring(at, end));
        line.add(piece.substring(1, piece.length - 1));
        at = end;
      }
      line.add('"');
    case final Map<Object?, Object?> map:
      line.add('{');
      var first = true;
      for (final MapEntry(:key, value: entry) in map.entries) {
        if (line.full) return;
        if (!first) line.add(',');
        first = false;
        _encodeInto(line, key as String);
        line.add(':');
        _encodeInto(line, entry);
      }
      line.add('}');
    case final List<Object?> items:
      line.add('[');
      for (var i = 0; i < items.length && !line.full; i++) {
        if (i > 0) line.add(',');
        _encodeInto(line, items[i]);
      }
      line.add(']');
    default:
      line.add(jsonEncode(value));
  }
}

/// A value as indented JSON, for the details of a call.
String prettyValue(Object? value) {
  if (value is String) return value;
  try {
    return const JsonEncoder.withIndent('  ').convert(value);
  } catch (_) {
    return '$value';
  }
}

/// A countdown as `m:ss`.
String formatCountdown(Duration d) {
  final s = d.inSeconds < 0 ? 0 : d.inSeconds;
  return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
}

/// A file's size: bytes, KB or MB (1,024 per step).
String formatBytes(int bytes) {
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(bytes < 10 * 1024 ? 1 : 0)} KB';
  return '${(bytes / 1024 / 1024).toStringAsFixed(1)} MB';
}
