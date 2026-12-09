// A small JSON Schema checker for what the core validates: a tool's input and a structured
// answer (the TypeScript core's Zod schemas). It covers the subset tool schemas use - `type`
// (one or a list), `properties`, `required`, `additionalProperties` as a schema, `items`, `enum`, `minLength`,
// `const`, `anyOf` / `oneOf` - and answers the first problem as a sentence, or null. An unknown
// key is not a problem (a Zod object strips it): `stripUnknown` drops it from a closed object.

String _typeOf(Object? v) => switch (v) {
  null => 'null',
  String() => 'string',
  bool() => 'boolean',
  int() => 'integer',
  double() => v == v.roundToDouble() && v.isFinite ? 'integer' : 'number',
  List<Object?>() => 'array',
  Map<Object?, Object?>() => 'object',
  _ => 'unknown',
};

bool _isType(Object? v, String type) {
  final actual = _typeOf(v);
  if (type == 'number') return actual == 'number' || actual == 'integer';
  return actual == type;
}

String _at(String path) => path.isEmpty ? 'the value' : '"$path"';

/// The first way [value] breaks [schema], or null when it fits.
String? validateJsonSchema(Map<String, Object?> schema, Object? value, [String path = '']) {
  final any = schema['anyOf'] ?? schema['oneOf'];
  if (any is List) {
    final problems = [
      for (final s in any)
        if (s is Map) validateJsonSchema(s.cast<String, Object?>(), value, path),
    ];
    if (problems.contains(null)) return null;
    return problems.isEmpty ? null : problems.first;
  }
  final type = schema['type'];
  if (type != null) {
    final types = type is List ? type.cast<String>() : [type as String];
    if (!types.any((t) => _isType(value, t))) {
      return '${_at(path)} must be ${types.join(' or ')} (got ${_typeOf(value)})';
    }
  }
  if (schema.containsKey('const') && schema['const'] != value) {
    return '${_at(path)} must be ${schema['const']}';
  }
  final minLength = schema['minLength'];
  if (value is String && minLength is int && value.length < minLength) {
    return '${_at(path)} must have at least $minLength character(s)';
  }
  final en = schema['enum'];
  if (en is List && !en.contains(value)) {
    return '${_at(path)} must be one of ${en.join(', ')}';
  }
  if (value is Map) {
    final props = (schema['properties'] as Map?)?.cast<String, Object?>() ?? const {};
    for (final r in (schema['required'] as List?)?.cast<String>() ?? const <String>[]) {
      if (!value.containsKey(r) || value[r] == null && !_allowsNull(props[r])) {
        return '${_at(path.isEmpty ? r : '$path.$r')} is required';
      }
    }
    for (final e in value.entries) {
      final key = '${e.key}';
      final sub = props[key];
      final at = path.isEmpty ? key : '$path.$key';
      if (sub is Map) {
        if (e.value == null && !value.containsKey(key)) continue;
        final p = validateJsonSchema(sub.cast<String, Object?>(), e.value, at);
        if (p != null) return p;
      } else if (schema['additionalProperties'] is Map) {
        final p = validateJsonSchema(
          (schema['additionalProperties'] as Map).cast<String, Object?>(),
          e.value,
          at,
        );
        if (p != null) return p;
      }
    }
  }
  if (value is List && schema['items'] is Map) {
    final items = (schema['items'] as Map).cast<String, Object?>();
    for (var i = 0; i < value.length; i += 1) {
      final p = validateJsonSchema(items, value[i], '$path[$i]');
      if (p != null) return p;
    }
  }
  return null;
}

bool _allowsNull(Object? schema) {
  if (schema is! Map) return false;
  final t = schema['type'];
  return t == 'null' || (t is List && t.contains('null'));
}

/// A value with every property a closed schema (`additionalProperties: false`) does not list
/// dropped - what a Zod object does with an unknown key: it is not an error, it is not kept.
Object? stripUnknown(Map<String, Object?> schema, Object? value) {
  if (value is Map && schema['properties'] is Map && schema['additionalProperties'] == false) {
    final props = (schema['properties'] as Map).cast<String, Object?>();
    return {
      for (final e in value.entries)
        if (props.containsKey('${e.key}'))
          '${e.key}': props['${e.key}'] is Map
              ? stripUnknown((props['${e.key}'] as Map).cast<String, Object?>(), e.value)
              : e.value,
    };
  }
  if (value is List && schema['items'] is Map) {
    final items = (schema['items'] as Map).cast<String, Object?>();
    return [for (final x in value) stripUnknown(items, x)];
  }
  return value;
}
