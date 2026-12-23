/// The contract's argument schemas (args_schema.g.dart, generated from spec/ports.json and
/// spec/model.schema.json) as a validator: the keywords those two documents use and no others.
/// A call whose arguments it refuses is `invalid_argument`, exactly as the contract says.
library;

import 'dart:convert';

import 'ports.dart';
import 'src/args_schema.g.dart';

/// Checks the arguments of an operation against the contract.
final class ArgsValidator {
  ArgsValidator._(this._doc);

  factory ArgsValidator() => ArgsValidator._(jsonDecode(argsSchemaJson) as Map<String, Object?>);

  final Map<String, Object?> _doc;
  final Map<String, RegExp> _patterns = {};

  Map<String, Object?> get _ops => _doc['ops']! as Map<String, Object?>;

  bool hasOp(String op) => _ops.containsKey(op);

  bool isGlobal(String op) => (_ops[op]! as Map<String, Object?>)['global'] == true;

  /// The names of every operation of the contract.
  Iterable<String> get ops => _ops.keys;

  /// Why [args] are not the arguments of [op] (empty: they are).
  List<String> check(String op, Object? args) {
    final spec = _ops[op]! as Map<String, Object?>;
    final params = spec['params']! as Map<String, Object?>;
    final props = Map<String, Object?>.of(params['properties']! as Map<String, Object?>);
    if (spec['global'] != true) props['owner'] = const {r'$ref': r'model.schema.json#/$defs/Owner'};
    final schema = <String, Object?>{
      'type': 'object',
      'additionalProperties': false,
      'properties': props,
      'required': params['required'] ?? const <Object?>[],
    };
    final out = <String>[];
    _walk(schema, args, '', out, 'ports.json');
    return out;
  }

  /// Why [value] is not a [def] of the model, e.g. `Dump` (empty: it is).
  List<String> checkModel(String def, Object? value) {
    final out = <String>[];
    _walk({r'$ref': 'model.schema.json#/\$defs/$def'}, value, '', out, 'model.schema.json');
    return out;
  }

  // ---- the walk

  Object? _resolve(String ref, String from) {
    final hash = ref.indexOf('#');
    var node = _docOf(ref, from) == 'ports.json' ? _doc['ports'] : _doc['model'];
    for (final part in ref.substring(hash + 1).split('/').where((p) => p.isNotEmpty)) {
      node = (node! as Map<String, Object?>)[part];
    }
    return node;
  }

  String _docOf(String ref, String from) {
    final hash = ref.indexOf('#');
    return hash == 0
        ? from
        : ref.substring(0, hash).startsWith('model.schema.json')
        ? 'model.schema.json'
        : 'ports.json';
  }

  void _walk(Object? schema, Object? value, String at, List<String> out, String doc) {
    if (schema is! Map<String, Object?>) return;
    final ref = schema[r'$ref'];
    if (ref is String) {
      _walk(_resolve(ref, doc), value, at, out, _docOf(ref, doc));
      return;
    }
    final any = schema['anyOf'];
    if (any is List) {
      for (final s in any) {
        final trial = <String>[];
        _walk(s, value, at, trial, doc);
        if (trial.isEmpty) return;
      }
      out.add('${_name(at)} matches none of the allowed shapes');
      return;
    }
    final type = schema['type'];
    if (type is String && !_isType(type, value)) {
      out.add('${_name(at)} must be $type');
      return;
    }
    final en = schema['enum'];
    if (en is List && !en.any((e) => _same(e, value))) {
      out.add('${_name(at)} must be one of ${en.join(', ')}');
      return;
    }
    if (value is num) {
      final min = schema['minimum'];
      final max = schema['maximum'];
      if (min is num && value < min) out.add('${_name(at)} must be >= $min');
      if (max is num && value > max) out.add('${_name(at)} must be <= $max');
    }
    if (value is String) {
      final minLen = schema['minLength'];
      final maxLen = schema['maxLength'];
      // Ajv counts a string's length in code points; so does this.
      if (minLen is int || maxLen is int) {
        final n = value.runes.length;
        if (minLen is int && n < minLen) out.add('${_name(at)} is shorter than $minLen');
        if (maxLen is int && n > maxLen) out.add('${_name(at)} is longer than $maxLen');
      }
      final pattern = schema['pattern'];
      if (pattern is String && !_matches(pattern, value)) {
        out.add('${_name(at)} does not match its pattern');
      }
    }
    if (value is List) {
      final minItems = schema['minItems'];
      if (minItems is int && value.length < minItems) {
        out.add('${_name(at)} needs at least $minItems items');
      }
      final maxItems = schema['maxItems'];
      if (maxItems is int && value.length > maxItems) {
        out.add('${_name(at)} has more than $maxItems items');
      }
      if (schema['uniqueItems'] == true) {
        final seen = <String>{};
        for (final v in value) {
          if (!seen.add(jsonEncode(v))) {
            out.add('${_name(at)} has an item twice');
            break;
          }
        }
      }
      final items = schema['items'];
      if (items != null) {
        for (var i = 0; i < value.length; i++) {
          _walk(items, value[i], '$at/$i', out, doc);
        }
      }
    }
    if (value is Map<String, Object?>) {
      final props = schema['properties'];
      final propMap = props is Map<String, Object?> ? props : const <String, Object?>{};
      final required = schema['required'];
      if (required is List) {
        for (final r in required) {
          if (!value.containsKey(r)) out.add('${_name(at)} lacks "$r"');
        }
      }
      if (schema['additionalProperties'] == false) {
        for (final k in value.keys) {
          if (!propMap.containsKey(k)) out.add('${_name('$at/$k')} is not allowed');
        }
      }
      for (final e in propMap.entries) {
        if (value.containsKey(e.key)) _walk(e.value, value[e.key], '$at/${e.key}', out, doc);
      }
    }
  }

  String _name(String at) => at.isEmpty ? '(arguments)' : at;

  bool _isType(String type, Object? v) => switch (type) {
    'string' => v is String,
    'boolean' => v is bool,
    'null' => v == null,
    'number' => v is num && v.isFinite,
    'integer' => v is int || (v is double && v.isFinite && v == v.truncateToDouble()),
    'array' => v is List,
    'object' => v is Map,
    _ => true,
  };

  bool _same(Object? a, Object? b) => a == b;

  // The two patterns that run over the biggest values are checked by hand: a backtracking
  // regular expression over megabytes of base64 is slow and may run out of stack.
  static const String _base64Pattern =
      r'^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$';

  bool _matches(String pattern, String value) {
    if (pattern == _base64Pattern) return isBase64(value);
    final re = _patterns.putIfAbsent(pattern, () => RegExp(pattern));
    return re.hasMatch(value);
  }
}

/// Standard base64 with padding (RFC 4648 section 4), the shape of the contract's `Base64`.
bool isBase64(String s) {
  final n = s.length;
  if (n % 4 != 0) return false;
  var end = n;
  if (end > 0 && s.codeUnitAt(end - 1) == 0x3d) end--;
  if (end > 0 && s.codeUnitAt(end - 1) == 0x3d) end--;
  for (var i = 0; i < end; i++) {
    final c = s.codeUnitAt(i);
    final ok =
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x61 && c <= 0x7a) ||
        (c >= 0x30 && c <= 0x39) ||
        c == 0x2b ||
        c == 0x2f;
    if (!ok) return false;
  }
  return true;
}

/// Throws the `invalid_argument` the contract names when [args] are not [op]'s arguments.
void requireArgs(ArgsValidator v, String op, Map<String, Object?> args) {
  if (!v.hasOp(op)) throw StorageError(StorageErrorCode.invalidArgument, 'no such operation: $op');
  final bad = v.check(op, args);
  if (bad.isNotEmpty) throw StorageError(StorageErrorCode.invalidArgument, bad.join('; '));
}
