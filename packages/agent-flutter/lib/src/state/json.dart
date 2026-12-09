// The state is JSON: the same objects the web UI's reducer keeps (`AgentUiState` of
// @dudko.dev/agent-web-ui), as Dart maps and lists - so a state can be compared with the web UI's
// field by field (the client traces of packages/agent-protocol), saved and read back as it is.
// These helpers give the reducer what TypeScript's spreads give it: a key that is ABSENT is not a
// key whose value is null (`JSON.stringify` drops `undefined` and keeps `null`).

import 'dart:convert';

/// A JSON object.
typedef Json = Map<String, Object?>;

/// `undefined`: a key that is not there. Passed in a patch, it removes the key.
const Object undef = _Undefined();

class _Undefined {
  const _Undefined();
  @override
  String toString() => 'undefined';
}

/// `m[k]`, or [undef] when the key is absent (a present `null` stays `null`).
Object? val(Json? m, String k) => m != null && m.containsKey(k) ? m[k] : undef;

/// `m[k]` as a string, or null.
String? str(Object? m, String k) {
  if (m is! Map) return null;
  final v = m[k];
  return v is String ? v : null;
}

/// `m[k]` as an object, or null.
Json? obj(Object? m, String k) {
  if (m is! Map) return null;
  return asJsonObject(m[k]);
}

/// `m[k]` as a list (empty when absent).
List<Object?> list(Object? m, String k) {
  if (m is! Map) return const [];
  final v = m[k];
  return v is List ? v : const [];
}

/// `m[k]` as a list of objects (non-objects left out).
List<Json> objs(Object? m, String k) => [
  for (final x in list(m, k))
    if (x is Map) asJsonObject(x)!,
];

/// A value as a JSON object (the same object when it is one already: identity matters to the
/// reducer, which copies only what changed), or null.
Json? asJsonObject(Object? v) {
  if (v is Json) return v;
  if (v is Map) return {for (final e in v.entries) '${e.key}': e.value};
  return null;
}

/// `m[k]` as a number, or null.
num? numOf(Object? m, String k) {
  if (m is! Map) return null;
  final v = m[k];
  return v is num ? v : null;
}

/// `m[k] == true`.
bool truthy(Object? m, String k) => m is Map && m[k] == true;

/// JavaScript truthiness of a JSON value.
bool isTruthy(Object? v) {
  if (v == null || identical(v, undef)) return false;
  if (v is bool) return v;
  if (v is num) return v != 0 && !v.isNaN;
  if (v is String) return v.isNotEmpty;
  return true;
}

/// `{ ...base, ...patch }`: a new object; a patch value of [undef] removes the key.
Json spread(Json base, [Map<String, Object?> patch = const {}]) {
  final out = Json.of(base);
  patch.forEach((k, v) {
    if (identical(v, undef)) {
      out.remove(k);
    } else {
      out[k] = v;
    }
  });
  return out;
}

/// The object without `keys` (`const { a, ...rest } = m`).
Json without(Json m, Iterable<String> keys) {
  final out = Json.of(m);
  for (final k in keys) {
    out.remove(k);
  }
  return out;
}

/// `{ ...(cond ? { k: v } : {}) }`.
Map<String, Object?> when(bool cond, String k, Object? v) => cond ? {k: v} : const {};

/// `JSON.stringify(value)` as JavaScript writes it: a whole double as an integer (`1`, not
/// `1.0`), `undefined` as null (the caller decides what an absent value is).
String jsStringify(Object? value) => jsonEncode(_jsValue(value));

Object? _jsValue(Object? v) {
  if (identical(v, undef)) return null;
  if (v is double) {
    if (v.isNaN || v.isInfinite) return null;
    if (v == v.truncateToDouble() && v.abs() < 9007199254740992) return v.toInt();
    return v;
  }
  if (v is Map) {
    return {
      for (final e in v.entries)
        if (!identical(e.value, undef)) '${e.key}': _jsValue(e.value),
    };
  }
  if (v is List) return [for (final x in v) _jsValue(x)];
  return v;
}

/// Deep equality of two JSON values; numbers compare by value (`1 == 1.0`).
bool jsonEquals(Object? a, Object? b) {
  if (identical(a, b)) return true;
  if (a is num && b is num) return a == b;
  if (a is Map && b is Map) {
    if (a.length != b.length) return false;
    for (final e in a.entries) {
      if (!b.containsKey(e.key)) return false;
      if (!jsonEquals(e.value, b[e.key])) return false;
    }
    return true;
  }
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!jsonEquals(a[i], b[i])) return false;
    }
    return true;
  }
  return a == b;
}

/// A deep copy of a JSON value as plain maps and lists (what `JSON.parse(JSON.stringify(x))`
/// gives, `undefined` left out).
Object? jsonClone(Object? v) {
  if (v is Map) {
    return <String, Object?>{
      for (final e in v.entries)
        if (!identical(e.value, undef)) '${e.key}': jsonClone(e.value),
    };
  }
  if (v is List) return [for (final x in v) jsonClone(x)];
  return v;
}

/// The first difference between two JSON values, as a path and both sides (`null`: equal). For
/// a test's message.
String? jsonDiff(Object? a, Object? b, [String path = r'$']) {
  if (a is Map && b is Map) {
    for (final k in {...a.keys, ...b.keys}) {
      if (!a.containsKey(k)) return '$path.$k: missing on the left, right ${jsStringify(b[k])}';
      if (!b.containsKey(k)) return '$path.$k: left ${jsStringify(a[k])}, missing on the right';
      final d = jsonDiff(a[k], b[k], '$path.$k');
      if (d != null) return d;
    }
    return null;
  }
  if (a is List && b is List) {
    for (var i = 0; i < a.length && i < b.length; i++) {
      final d = jsonDiff(a[i], b[i], '$path[$i]');
      if (d != null) return d;
    }
    if (a.length != b.length) return '$path: length ${a.length} vs ${b.length}';
    return null;
  }
  return jsonEquals(a, b) ? null : '$path: left ${jsStringify(a)}, right ${jsStringify(b)}';
}
