import 'dart:convert';

import 'abort.dart';

/// A map without its null values - how the TypeScript core's `...(x ? { x } : {})` spreads
/// leave an optional field out of an object.
Map<String, Object?> compact(Map<String, Object?> m) {
  m.removeWhere((_, v) => v == null);
  return m;
}

/// A value as `JSON.stringify` would see it: objects with `toJson` are asked, errors become their
/// message (the core's errors carry `toJSON(): message`), everything else is left as it is.
Object? toJsonValue(Object? v) {
  if (v == null || v is String || v is num || v is bool) return v;
  if (v is Map) {
    return {for (final e in v.entries) '${e.key}': toJsonValue(e.value)};
  }
  if (v is Iterable) return [for (final x in v) toJsonValue(x)];
  if (v is Exception || v is Error) return errorMessage(v);
  try {
    // ignore: avoid_dynamic_calls
    return toJsonValue((v as dynamic).toJson());
  } catch (_) {
    return v.toString();
  }
}

/// `JSON.stringify(value) ?? String(value)` that never throws.
String asJson(Object? v) {
  if (v is String) return v;
  try {
    return jsonEncode(toJsonValue(v));
  } catch (_) {
    return '$v';
  }
}

/// `JSON.stringify` for any value (a string is quoted), never throws.
String jsonStringify(Object? v) {
  try {
    return jsonEncode(toJsonValue(v));
  } catch (_) {
    return '"$v"';
  }
}

/// `JSON.parse` that answers null instead of throwing.
Object? tryJsonDecode(String? s) {
  if (s == null || s.isEmpty) return null;
  try {
    return jsonDecode(s);
  } catch (_) {
    return null;
  }
}

/// A decoded JSON object as a typed map, or null.
Map<String, Object?>? asObject(Object? v) =>
    v is Map ? {for (final e in v.entries) '${e.key}': e.value} : null;

/// A deep copy of plain JSON (`JSON.parse(JSON.stringify(value))` for maps, lists and scalars).
Object? jsonCopy(Object? v) => v is Map
    ? <String, Object?>{for (final e in v.entries) '${e.key}': jsonCopy(e.value)}
    : v is List
    ? [for (final x in v) jsonCopy(x)]
    : v;
