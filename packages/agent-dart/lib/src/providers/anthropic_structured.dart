// Structured output and forced tool use on Anthropic's Messages API: a port of `@ai-sdk/anthropic`
// 4.0.115 (`supports-native-structured-output-schema.ts`, `has-circular-schema-reference.ts`,
// `sanitize-json-schema.ts`, and the choice between native structured output and the JSON tool
// in `anthropic-language-model.ts`'s `getArgs`), without its warnings.
//
// A model that takes native structured output gets `output_config.format` (a JSON schema, relaxed
// to what the constrained decoder accepts), unless the schema is one it would refuse (a cycle of
// `$ref`s) or lose data from (an open object, too many optional properties): then a forced `json`
// tool answers. Opus 5.5, Sonnet 5.5 and Fable 5.1 / 5.2 refuse a forced `tool_choice`, and so does
// any model while it thinks with a budget: there `required` / a named tool become `auto` (a named
// tool: only that tool offered).

import 'dart:convert';

/// Anthropic refuses more optional properties in total; grammar compilation fails earlier.
const _maxOptionalProperties = 10;

const _subschemaKeywords = [
  'additionalProperties',
  'contains',
  'else',
  'if',
  'items',
  'not',
  'then',
];
const _subschemaListKeywords = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const _subschemaMapKeywords = ['dependentSchemas', 'patternProperties', 'properties'];

/// Whether native structured output (`output_config.format`) can carry [schema] without refusing
/// it or losing data: no `$ref` cycle, no open object (a map, a free-form object), at most 10
/// optional properties in all.
bool supportsNativeStructuredOutputSchema(Map<String, Object?> schema) {
  if (hasCircularSchemaReference(schema)) return false;
  final stats = _schemaStats(schema, schema, {});
  return !stats.open && stats.optional <= _maxOptionalProperties;
}

class _Stats {
  int optional = 0;
  bool open = false;
}

_Stats _schemaStats(Object? node, Map<String, Object?> root, Map<String, _Stats> refStats) {
  final stats = _Stats();
  if (node is! Map) return stats;
  void add(Object? child) {
    final c = _schemaStats(child, root, refStats);
    stats.optional += c.optional;
    stats.open = stats.open || c.open;
  }

  // References are counted at every use; the schema has no cycles here.
  final ref = node[r'$ref'];
  if (ref is String && ref.startsWith('#')) {
    var resolved = refStats[ref];
    if (resolved == null) {
      resolved = _schemaStats(resolveSchemaPointer(root, ref), root, refStats);
      refStats[ref] = resolved;
    }
    stats.optional += resolved.optional;
    stats.open = stats.open || resolved.open;
  }
  if (_isOpenObject(node)) stats.open = true;
  final properties = node['properties'];
  if (properties is Map) {
    final required = <Object?>{if (node['required'] is List) ...node['required'] as List};
    stats.optional += properties.keys.where((name) => !required.contains(name)).length;
  }
  for (final keyword in _subschemaKeywords) {
    final value = node[keyword];
    if (value is List) {
      value.forEach(add);
    } else {
      add(value);
    }
  }
  for (final keyword in _subschemaListKeywords) {
    final value = node[keyword];
    if (value is List) value.forEach(add);
  }
  for (final keyword in _subschemaMapKeywords) {
    final value = node[keyword];
    if (value is Map) value.values.forEach(add);
  }
  return stats;
}

bool _isOpenObject(Map<Object?, Object?> node) {
  final additional = node['additionalProperties'];
  if (additional == true || additional is Map) return true;
  final pattern = node['patternProperties'];
  if (pattern is Map && pattern.isNotEmpty) return true;
  final type = node['type'];
  final isObject = type == 'object' || (type is List && type.contains('object'));
  return isObject && node['properties'] == null && additional != false;
}

// Keywords whose values are maps of name -> schema, and keywords holding instance data.
const _schemaMapKeywords = {'dependentSchemas', 'patternProperties', 'properties'};
const _dataKeywords = {'const', 'default', 'enum', 'examples'};

/// Whether [schema] holds a cycle of local `$ref`s (a tree node whose children are the node).
bool hasCircularSchemaReference(Map<String, Object?> schema) {
  final visiting = <String>{};
  final visited = <String>{};
  bool visit(String pointer) {
    if (visiting.contains(pointer)) return true;
    if (visited.contains(pointer)) return false;
    final target = resolveSchemaPointer(schema, pointer);
    if (target == null) return false;
    visiting.add(pointer);
    final circular = _localRefs(target).any(visit);
    visiting.remove(pointer);
    visited.add(pointer);
    return circular;
  }

  return visit('#');
}

List<String> _localRefs(Object? node, [List<String>? into]) {
  final refs = into ?? <String>[];
  if (node is List) {
    for (final item in node) {
      _localRefs(item, refs);
    }
    return refs;
  }
  if (node is! Map) return refs;
  for (final e in node.entries) {
    final key = e.key;
    final value = e.value;
    if (key == r'$ref') {
      if (value is String && value.startsWith('#')) refs.add(value);
    } else if (_schemaMapKeywords.contains(key) && value is Map) {
      for (final sub in value.values) {
        _localRefs(sub, refs);
      }
    } else if (key != r'$defs' && key != 'definitions' && !_dataKeywords.contains(key)) {
      // Definitions are reached only through a `$ref`.
      _localRefs(value, refs);
    }
  }
  return refs;
}

/// The node a local JSON pointer (`#`, `#/definitions/a`) names in [schema]; null when none.
Object? resolveSchemaPointer(Map<String, Object?> schema, String pointer) {
  if (pointer == '#') return schema;
  if (!pointer.startsWith('#/')) return null;
  String decoded;
  try {
    decoded = Uri.decodeComponent(pointer.substring(2));
  } on ArgumentError {
    return null;
  } on FormatException {
    return null;
  }
  Object? current = schema;
  for (final raw in decoded.split('/')) {
    final segment = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (current is List) {
      final i = int.tryParse(segment);
      current = i == null || i < 0 || i >= current.length ? null : current[i];
    } else if (current is Map) {
      current = current[segment];
    } else {
      return null;
    }
  }
  return current;
}

const _supportedStringFormats = {
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
};

const _descriptionConstraintKeys = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'not',
];

/// [schema] without the keywords `output_config.format.schema` refuses: objects closed
/// (`additionalProperties: false`), `oneOf` as `anyOf`, unsupported formats and constraints moved
/// into the description. The full schema still checks the answer.
Map<String, Object?> sanitizeJsonSchema(Map<String, Object?> schema) => _sanitize(schema);

Object? _sanitizeDefinition(Object? definition) =>
    definition is Map ? _sanitize(definition.cast<String, Object?>()) : definition;

Map<String, Object?> _sanitize(Map<String, Object?> schema) {
  // Keep the definitions next to a `$ref`, so a top-level reference still resolves.
  if (schema[r'$ref'] != null) {
    return {r'$ref': schema[r'$ref'], ..._sanitizeDefinitions(schema)};
  }
  final out = <String, Object?>{};
  for (final key in [r'$schema', r'$id', 'title', 'description']) {
    if (schema[key] != null) out[key] = schema[key];
  }
  if (schema.containsKey('default')) out['default'] = schema['default'];
  if (schema.containsKey('const')) out['const'] = schema['const'];
  if (schema['enum'] != null) out['enum'] = schema['enum'];
  if (schema['type'] != null) out['type'] = schema['type'];
  if (schema['anyOf'] is List) {
    out['anyOf'] = (schema['anyOf'] as List).map(_sanitizeDefinition).toList();
  } else if (schema['oneOf'] is List) {
    out['anyOf'] = (schema['oneOf'] as List).map(_sanitizeDefinition).toList();
  }
  if (schema['allOf'] is List) {
    out['allOf'] = (schema['allOf'] as List).map(_sanitizeDefinition).toList();
  }
  out.addAll(_sanitizeDefinitions(schema));
  final properties = schema['properties'];
  if (schema['type'] == 'object' || properties != null) {
    if (properties is Map) {
      out['properties'] = {
        for (final e in properties.entries) '${e.key}': _sanitizeDefinition(e.value),
      };
    }
    out['additionalProperties'] = false;
    if (schema['required'] != null) out['required'] = schema['required'];
  }
  final items = schema['items'];
  if (items != null) {
    out['items'] = items is List
        ? items.map(_sanitizeDefinition).toList()
        : _sanitizeDefinition(items);
  }
  final format = schema['format'];
  if (format is String && _supportedStringFormats.contains(format)) out['format'] = format;
  final constraints = _constraintDescription(schema);
  if (constraints != null) {
    out['description'] = out['description'] == null
        ? constraints
        : '${out['description']}\n$constraints';
  }
  return out;
}

Map<String, Object?> _sanitizeDefinitions(Map<String, Object?> schema) {
  Map<String, Object?> all(Map<Object?, Object?> defs) => {
    for (final e in defs.entries) '${e.key}': _sanitizeDefinition(e.value),
  };
  return {
    if (schema['definitions'] is Map) 'definitions': all(schema['definitions'] as Map),
    if (schema[r'$defs'] is Map) r'$defs': all(schema[r'$defs'] as Map),
  };
}

String? _constraintDescription(Map<String, Object?> schema) {
  final parts = <String>[
    for (final key in _descriptionConstraintKeys)
      if (schema[key] != null && schema[key] != false)
        '${key.replaceAllMapped(RegExp('[A-Z]'), (m) => ' ${m[0]!.toLowerCase()}')}: '
            '${_constraintValue(schema[key])}',
  ];
  final format = schema['format'];
  if (format is String && !_supportedStringFormats.contains(format)) parts.add('format: $format');
  return parts.isEmpty ? null : '${parts.join('; ')}.';
}

String _constraintValue(Object? value) => value is String ? value : _stringify(value);

// JSON.stringify of a constraint's value (a number, a bool, a schema for `not`): a whole double
// is written as an integer, as JavaScript writes it.
String _stringify(Object? value) {
  if (value is double && value.isFinite && value == value.truncateToDouble()) {
    return value.toInt().toString();
  }
  if (value is Map) {
    return '{${value.entries.map((e) => '${jsonEncode('${e.key}')}:${_stringify(e.value)}').join(',')}}';
  }
  if (value is List) return '[${value.map(_stringify).join(',')}]';
  return jsonEncode(value);
}

/// How a call asks for structured output and which tool choice it sends (the SDK's `getArgs`).
class AnthropicToolPlan {
  const AnthropicToolPlan({
    required this.nativeFormat,
    required this.jsonTool,
    this.toolChoice,
    this.onlyTool,
    this.noTools = false,
  });

  /// `output_config.format` (the relaxed schema), or null.
  final Map<String, Object?>? nativeFormat;

  /// The forced `json` tool answers.
  final bool jsonTool;

  /// The wire `tool_choice` (null: none sent).
  final Map<String, Object?>? toolChoice;

  /// Only this one of the call's tools is offered (a named choice that cannot be forced, or the
  /// JSON tool beside a named choice).
  final String? onlyTool;

  /// None of the call's tools is offered (the JSON tool with tool choice `none`).
  final bool noTools;
}

/// What a call on a model sends for [responseSchema] (null: no structured output) and the portable
/// [toolChoice] (null / `auto`, `required`, `none`, or a tool's name), given whether the model
/// takes native structured output and forced tool use and whether it thinks with a budget.
/// [structuredOutputMode] is the host's `providerOptions.anthropic.structuredOutputMode`
/// (`auto`, `outputFormat`, `jsonTool`).
AnthropicToolPlan planAnthropicTools({
  required bool nativeStructuredOutput,
  required bool forcedToolUse,
  required bool budgetThinking,
  Map<String, Object?>? responseSchema,
  String? toolChoice,
  String? structuredOutputMode,
  bool hasTools = false,
}) {
  final rejectsForced = !forcedToolUse || budgetThinking;
  final mode = structuredOutputMode ?? 'auto';
  final schemaFits = responseSchema == null || supportsNativeStructuredOutputSchema(responseSchema);
  var native = mode == 'outputFormat' || (mode == 'auto' && nativeStructuredOutput && schemaFits);
  // The JSON tool needs forced tool use: where it is refused, native output when the schema fits.
  if (!native &&
      rejectsForced &&
      nativeStructuredOutput &&
      responseSchema != null &&
      supportsNativeStructuredOutputSchema(responseSchema)) {
    native = true;
  }
  if (responseSchema != null && !native) {
    final named = toolChoice != null && !const {'auto', 'required', 'none'}.contains(toolChoice);
    return AnthropicToolPlan(
      nativeFormat: null,
      jsonTool: true,
      onlyTool: named ? toolChoice : null,
      noTools: toolChoice == 'none',
      toolChoice: rejectsForced
          ? const {'type': 'auto', 'disable_parallel_tool_use': true}
          : const {'type': 'any', 'disable_parallel_tool_use': true},
    );
  }
  final format = responseSchema == null
      ? null
      : {'type': 'json_schema', 'schema': sanitizeJsonSchema(responseSchema)};
  if (!hasTools) return AnthropicToolPlan(nativeFormat: format, jsonTool: false);
  final choice = switch (toolChoice) {
    null || 'auto' => null,
    'none' => const {'type': 'none'},
    'required' => rejectsForced ? const {'type': 'auto'} : const {'type': 'any'},
    final name => rejectsForced ? const {'type': 'auto'} : {'type': 'tool', 'name': name},
  };
  final narrowed =
      rejectsForced &&
      toolChoice != null &&
      !const {'auto', 'required', 'none'}.contains(toolChoice);
  return AnthropicToolPlan(
    nativeFormat: format,
    jsonTool: false,
    toolChoice: choice,
    onlyTool: narrowed ? toolChoice : null,
  );
}
