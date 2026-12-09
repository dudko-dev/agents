// agent-protocol's conformance matchers in Dart (packages/agent-protocol/src/matchers.ts): how a
// scenario says what an answer or an event must hold, without fixing wording or ids.

import 'dart:convert';

const _absent = Object();

String _show(Object? v) {
  if (identical(v, _absent)) return 'nothing';
  final s = jsonEncode(v);
  return s.length > 120 ? '${s.substring(0, 117)}...' : s;
}

String _typeOf(Object? v) {
  if (v == null) return 'null';
  if (v is List) return 'array';
  if (v is int || (v is double && v == v.truncateToDouble())) return 'integer';
  if (v is num) return 'number';
  if (v is String) return 'string';
  if (v is bool) return 'boolean';
  return 'object';
}

/// Why [actual] does not match [expected] (null: it does). [actual] may be [absentValue].
String? mismatch(Object? actual, Object? expected, Map<String, Object?> vars, [String path = '']) {
  final at = path.isEmpty ? '(root)' : path;
  if (expected is Map) {
    if (expected.containsKey(r'$present')) {
      return identical(actual, _absent) ? '$at: missing' : null;
    }
    if (expected.containsKey(r'$absent')) {
      return identical(actual, _absent) ? null : '$at: expected nothing, got ${_show(actual)}';
    }
    if (expected.containsKey(r'$type')) {
      final t = identical(actual, _absent) ? 'undefined' : _typeOf(actual);
      final want = expected[r'$type'];
      final ok = t == want || (want == 'number' && t == 'integer');
      return ok ? null : '$at: expected a $want, got ${_show(actual)}';
    }
    if (expected[r'$oneOf'] is List) {
      return (expected[r'$oneOf'] as List).any((m) => mismatch(actual, m, vars, path) == null)
          ? null
          : '$at: ${_show(actual)} matches none of ${_show(expected[r'$oneOf'])}';
    }
    if (expected.containsKey(r'$contains')) {
      if (actual is! List) return '$at: expected an array, got ${_show(actual)}';
      return actual.any((x) => mismatch(x, expected[r'$contains'], vars, path) == null)
          ? null
          : '$at: no element matches ${_show(expected[r'$contains'])}';
    }
    if (expected.containsKey(r'$var')) {
      final name = '${expected[r'$var']}';
      if (!vars.containsKey(name)) return '$at: the scenario captured no "$name"';
      return mismatch(actual, vars[name], vars, path);
    }
    if (expected.containsKey(r'$includes')) {
      return actual is String && actual.contains('${expected[r'$includes']}')
          ? null
          : '$at: expected text with ${_show(expected[r'$includes'])}, got ${_show(actual)}';
    }
    if (expected.containsKey(r'$gte')) {
      return actual is num && actual >= (expected[r'$gte'] as num)
          ? null
          : '$at: expected at least ${expected[r'$gte']}, got ${_show(actual)}';
    }
    if (actual is! Map) return '$at: expected an object, got ${_show(actual)}';
    for (final e in expected.entries) {
      final v = actual.containsKey(e.key) ? actual[e.key] : _absent;
      final m = mismatch(v, e.value, vars, '$path.${e.key}');
      if (m != null) return m;
    }
    return null;
  }
  if (expected is List) {
    if (actual is! List) return '$at: expected an array, got ${_show(actual)}';
    if (actual.length != expected.length) {
      return '$at: expected ${expected.length} elements, got ${actual.length}';
    }
    for (var i = 0; i < expected.length; i++) {
      final m = mismatch(actual[i], expected[i], vars, '$path[$i]');
      if (m != null) return m;
    }
    return null;
  }
  if (actual is num && expected is num) {
    return actual == expected ? null : '$at: expected $expected, got $actual';
  }
  return actual == expected ? null : '$at: expected ${_show(expected)}, got ${_show(actual)}';
}

/// [mismatch] == null.
bool matchesScenario(Object? actual, Object? expected, Map<String, Object?> vars) =>
    mismatch(actual, expected, vars) == null;

/// A step's value with `{ "$var": name }` replaced by the captured value (request bodies, paths).
Object? withVars(Object? v, Map<String, Object?> vars) {
  if (v is Map) {
    if (v.length == 1 && v.containsKey(r'$var')) return vars['${v[r'$var']}'];
    return {for (final e in v.entries) '${e.key}': withVars(e.value, vars)};
  }
  if (v is List) return [for (final x in v) withVars(x, vars)];
  return v;
}

/// A path with `{name}` replaced by the captured value.
String pathWithVars(String path, Map<String, Object?> vars) =>
    path.replaceAllMapped(RegExp(r'\{(\w+)\}'), (m) => Uri.encodeComponent('${vars[m[1]] ?? ''}'));
