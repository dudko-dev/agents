// Keyset cursors. A cursor names the operation (checked as it is) and holds a hash of the owner and
// every argument but the page's own (`limit`, `cursor`) - the chat, the namespace, the prefix,
// `fromOrd` - and the sort key of the last item: used with another operation or other arguments it
// is not the place it names (`invalid_cursor`).
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store/ports.dart';

// 64 and 53-bit numbers read the same: 1 and 1.0 are one argument.
Object? _canon(Object? v) => v is double && v.isFinite && v == v.truncateToDouble() ? v.toInt() : v;

/// What a cursor is bound to besides its operation.
String bindingOf(Map<String, Object?> args, String owner) {
  final keys = args.keys.where((k) => k != 'limit' && k != 'cursor' && k != 'owner').toList()
    ..sort();
  final rest = [
    for (final k in keys) [k, _canon(args[k])],
  ];
  final text = jsonEncode([owner, rest]);
  return sha256.convert(utf8.encode(text)).toString().substring(0, 16);
}

String encodeCursor(String op, String bind, List<Object> key) =>
    base64Url.encode(utf8.encode(jsonEncode([op, bind, ...key]))).replaceAll('=', '');

StorageError _bad(String why) => StorageError(StorageErrorCode.invalidCursor, why);

/// What a cursor's text says, unchecked.
Object? readCursor(String cursor) {
  try {
    return jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(cursor))));
  } on FormatException {
    throw _bad('the cursor is not one this operation gave');
  }
}

/// The sort key a cursor holds. [types] names each part: `n` a number, `s` a string.
List<Object> decodeCursor(String op, String bind, String types, String cursor) {
  final v = readCursor(cursor);
  if (v is! List || v.length != types.length + 2 || v[0] != op || v[1] != bind) {
    throw _bad('the cursor is not one these arguments gave');
  }
  for (var i = 0; i < types.length; i++) {
    final part = v[i + 2];
    final ok = types[i] == 'n' ? part is num && part.isFinite : part is String;
    if (!ok) throw _bad('the cursor is not one these arguments gave');
  }
  return [for (final p in v.skip(2)) p! as Object];
}
