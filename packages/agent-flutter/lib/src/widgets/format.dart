// What the web chat's `format.ts` does for a view: tokens, durations, a value's one-line preview.

import 'dart:convert';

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

/// A one-line preview of a tool's input or output, cut at [max] (`previewValue`).
String previewValue(Object? value, [int max = 140]) {
  if (value == null) return '';
  var text = value is String ? value : _json(value);
  text = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  return text.length > max ? '${text.substring(0, max - 1)}…' : text;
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

String _json(Object? v) {
  try {
    return jsonEncode(v);
  } catch (_) {
    return '$v';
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
