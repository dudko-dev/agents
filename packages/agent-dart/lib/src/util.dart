import 'dart:math';

/// Truncate to [max] characters, ellipsising the overflow (`clip`).
String clip(String s, int max) => s.length > max ? '${s.substring(0, max - 1)}…' : s;

/// `clip` for a log a model reads: the cut says it is this log's (`clipForLog`).
String clipForLog(String s, int max) => s.length > max
    ? '${s.substring(0, max)}… [${s.length - max} more characters not shown in this log - not missing from the result itself]'
    : s;

final _random = Random.secure();

/// A random UUID v4 (`crypto.randomUUID()` in the TypeScript core).
String randomUuid() {
  final b = List<int>.generate(16, (_) => _random.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}
