// MCP elicitation (`mcp/elicitation.ts`, a byte-for-byte copy in both TypeScript cores): a server
// asks the user for input in the middle of a tool call, the HOST answers through a callback, and
// the call goes on. The limits, what a request must look like before a host sees it, what an
// answer must look like before a server sees it, the one function that asks, and the two ways a
// tool call with questions is driven (`elicitation/create` requests on the 2025 revisions,
// `input_required` results on 2026-07-28). The same caps, rules and sentences.
//
// A consent boundary. The server's text is third-party data: cleaned and capped here, shown only
// to the host's callback and in the `mcp.elicitation-requested` event, never put into a prompt.
// The answer goes to the server that asked and nowhere else: nothing here logs, emits or returns
// a value the user entered - events and errors carry field NAMES only.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import '../abort.dart';

// ── limits ───────────────────────────────────────────────────────────────

const mcpElicitationTimeoutMs = 300000;
const mcpElicitationTimeoutMaxMs = 2147483647;
const mcpElicitationMaxPerToolCall = 5;
const mcpElicitationMaxPerRun = 20;
const mcpElicitationMessageMaxChars = 2000;
const mcpElicitationLabelMaxChars = 200;
const mcpElicitationDescriptionMaxChars = 500;
const mcpElicitationMaxFields = 50;
const mcpElicitationMaxOptions = 100;
const mcpElicitationNameMaxChars = 200;
const mcpElicitationUrlMaxChars = 2048;
const mcpElicitationValueMaxChars = 10000;
const mcpElicitationTruncated = '... [truncated]';
const mcpInputRequiredMaxRounds = 10;
const mcpInputRequiredPacingMs = 250;
const mcpToolCallTimeoutMs = 60000;

// ── types ────────────────────────────────────────────────────────────────

/// A form's schema after [normalizeMcpElicitationSchema]: `{ type: 'object', properties,
/// required? }`, each field the flat subset (JSON, as the TypeScript object).
typedef McpElicitationSchema = Map<String, Object?>;

/// What the host's callback is given. Every string in it is third-party text.
class McpElicitationRequest {
  const McpElicitationRequest({
    required this.id,
    required this.server,
    required this.tool,
    required this.mode,
    required this.message,
    this.requestedSchema,
    this.url,
    this.elicitationId,
    this.runId,
    this.subagent,
  });
  final String id;
  final String server;
  final String tool;

  /// 'form' | 'url'
  final String mode;
  final String message;
  final McpElicitationSchema? requestedSchema;

  /// URL mode: the link, only handed over - nothing here fetches or opens it.
  final String? url;
  final String? elicitationId;
  final String? runId;
  final ({String id, int depth})? subagent;

  Map<String, Object?> toJson() => {
    'id': id,
    'server': server,
    'tool': tool,
    'mode': mode,
    'message': message,
    'requestedSchema': ?requestedSchema,
    'url': ?url,
    'elicitationId': ?elicitationId,
    'runId': ?runId,
    if (subagent != null) 'subagent': {'id': subagent!.id, 'depth': subagent!.depth},
  };
}

/// The host's answer: `accept` with the form's values (form mode) or nothing (URL mode),
/// `decline`, or `cancel`.
class McpElicitationResult {
  const McpElicitationResult.accept([this.content]) : action = 'accept';
  const McpElicitationResult.decline() : action = 'decline', content = null;
  const McpElicitationResult.cancel() : action = 'cancel', content = null;

  /// Any action, as a host's code may answer it (an unknown one is refused as invalid).
  const McpElicitationResult.raw(this.action, [this.content]);
  final String action;
  final Object? content;
}

/// `onElicitation`: the host decides, never the model. [signal] aborts when the answer is no
/// longer wanted (the run stopped, the time ran out).
typedef McpElicitationHandler =
    FutureOr<McpElicitationResult> Function(McpElicitationRequest request, AbortSignal signal);

/// The `elicitation` settings beside `onElicitation`.
class McpElicitationOptions {
  const McpElicitationOptions({
    this.timeoutMs,
    this.maxPerToolCall,
    this.maxPerRun,
    this.url = false,
    this.subagents = false,
  });

  /// Default 300 000. `0` (or more than 2^31 - 1) = no limit of its own.
  final num? timeoutMs;
  final num? maxPerToolCall;
  final num? maxPerRun;

  /// Also accept URL mode (a link to open). Default false: only forms are declared.
  final bool url;

  /// Let a helper's call ask too. Default false: its question is cancelled unasked.
  final bool subagents;
}

class McpResolvedElicitationOptions {
  const McpResolvedElicitationOptions({
    required this.timeoutMs,
    required this.maxPerToolCall,
    required this.maxPerRun,
    required this.url,
    required this.subagents,
  });
  final int timeoutMs;
  final int maxPerToolCall;
  final int maxPerRun;
  final bool url;
  final bool subagents;
}

/// A failure of this boundary.
class McpElicitationError implements NamedError {
  McpElicitationError(this.message);
  @override
  final String message;
  @override
  String get name => 'McpElicitationError';
  @override
  String toString() => message;
}

// ── settings ─────────────────────────────────────────────────────────────

String _shown(Object? v) => v is num ? '$v' : (v is String ? jsonEncode(v) : '$v');

int _setting(Object? value, String name, int fallback, int min) {
  if (value == null) return fallback;
  if (value is! num || !value.isFinite || value < min) {
    throw ArgumentError(
      'elicitation.$name must be a number of at least $min (got ${_shown(value)})',
    );
  }
  return value.floor();
}

int _timeoutOf(Object? value) {
  if (value == null) return mcpElicitationTimeoutMs;
  if (value is! num || value.isNaN || value < 0) {
    throw ArgumentError(
      'elicitation.timeoutMs must be a number of at least 0 (0 or Infinity: no limit) (got ${_shown(value)})',
    );
  }
  return value == 0 || value > mcpElicitationTimeoutMaxMs ? 0 : math.max(1, value.floor());
}

/// The settings with their defaults. A value that is not a usable number is a configuration error.
McpResolvedElicitationOptions resolveMcpElicitationOptions(McpElicitationOptions? raw) =>
    McpResolvedElicitationOptions(
      timeoutMs: _timeoutOf(raw?.timeoutMs),
      maxPerToolCall: _setting(
        raw?.maxPerToolCall,
        'maxPerToolCall',
        mcpElicitationMaxPerToolCall,
        1,
      ),
      maxPerRun: _setting(raw?.maxPerRun, 'maxPerRun', mcpElicitationMaxPerRun, 1),
      url: raw?.url == true,
      subagents: raw?.subagents == true,
    );

/// The `elicitation` capability a client with a handler declares.
Map<String, Object?> mcpElicitationCapability(McpResolvedElicitationOptions options) => options.url
    ? {'form': <String, Object?>{}, 'url': <String, Object?>{}}
    : {'form': <String, Object?>{}};

// ── the request, before a host sees it ───────────────────────────────────

final _invisible = RegExp(
  r'[\x00-\x08\x0B-\x1F\x7F-\x9F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]',
);

bool _isObject(Object? v) => v is Map;

/// Third-party text as a host may show it: a string, invisible characters removed, capped.
String cleanMcpElicitationText(Object? raw, int max) {
  if (raw is! String) return '';
  final text = raw.replaceAll(RegExp(r'\r\n?'), '\n').replaceAll(_invisible, '').trim();
  return text.length > max
      ? '${text.substring(0, math.max(0, max))}$mcpElicitationTruncated'
      : text;
}

bool _isVerbatim(Object? v) =>
    v is String &&
    v.isNotEmpty &&
    v.length <= mcpElicitationNameMaxChars &&
    v.replaceAll(_invisible, '') == v &&
    !RegExp(r'[\r\n\t]').hasMatch(v);

const _unsafeNames = {'__proto__', 'constructor', 'prototype'};

String _fieldLabel(String name) =>
    jsonEncode(cleanMcpElicitationText(name, 64).replaceAll(RegExp(r'\s+'), ' '));

/// A check's outcome: a value, or why not.
class Checked<T> {
  const Checked.ok(T this.value) : reason = null;
  const Checked.bad(String this.reason) : value = null;
  final T? value;
  final String? reason;
  bool get ok => reason == null;
}

String? _label(Object? raw, int max) {
  final t = cleanMcpElicitationText(raw, max);
  return t.isEmpty ? null : t;
}

// null: absent; -1: not a whole number >= 0.
int? _count(Object? raw, Map<String, Object?> src, String key) {
  if (!src.containsKey(key)) return null;
  if (raw is num && raw == raw.roundToDouble() && raw.isFinite && raw >= 0) return raw.toInt();
  return -1;
}

List<String>? _plainOptions(Object? raw) =>
    raw is List &&
        raw.isNotEmpty &&
        raw.length <= mcpElicitationMaxOptions &&
        raw.every(_isVerbatim)
    ? [for (final o in raw) o as String]
    : null;

List<Map<String, Object?>>? _titledOptions(Object? raw) {
  if (raw is! List || raw.isEmpty || raw.length > mcpElicitationMaxOptions) return null;
  final out = <Map<String, Object?>>[];
  for (final o in raw) {
    if (o is! Map || !_isVerbatim(o['const'])) return null;
    out.add({
      'const': o['const'],
      'title': _label(o['title'], mcpElicitationLabelMaxChars) ?? o['const'],
    });
  }
  return out;
}

const _formats = {'email', 'uri', 'date', 'date-time'};

Checked<Map<String, Object?>> _normalizeField(String name, Object? rawField) {
  final at = 'field ${_fieldLabel(name)}';
  if (rawField is! Map) return Checked.bad('$at is not a schema');
  final raw = rawField.cast<String, Object?>();
  final type = raw['type'];
  if (type != 'string' &&
      type != 'number' &&
      type != 'integer' &&
      type != 'boolean' &&
      type != 'array') {
    final shown = type is String ? type : _jsTypeOf(type);
    return Checked.bad(
      '$at has an unsupported type (${cleanMcpElicitationText(shown, 20)}); a form may hold only strings, numbers, booleans and selects',
    );
  }
  if (raw.containsKey('properties') || raw.containsKey('additionalProperties')) {
    return Checked.bad('$at is a nested object; a form is flat');
  }
  final field = <String, Object?>{'type': type};
  final title = _label(raw['title'], mcpElicitationLabelMaxChars);
  if (title != null) field['title'] = title;
  final description = _label(raw['description'], mcpElicitationDescriptionMaxChars);
  if (description != null) field['description'] = description;
  if (type == 'string') {
    if (raw.containsKey('enum') && raw.containsKey('oneOf')) {
      return Checked.bad('$at has both "enum" and "oneOf"');
    }
    if (raw.containsKey('enum')) {
      final options = _plainOptions(raw['enum']);
      if (options == null) return Checked.bad('$at has options that cannot be shown');
      field['enum'] = options;
      final names = raw['enumNames'];
      if (names is List && names.length == options.length) {
        field['enumNames'] = [
          for (var i = 0; i < names.length; i++)
            _label(names[i], mcpElicitationLabelMaxChars) ?? options[i],
        ];
      }
    } else if (raw.containsKey('oneOf')) {
      final options = _titledOptions(raw['oneOf']);
      if (options == null) return Checked.bad('$at has options that cannot be shown');
      field['oneOf'] = options;
    } else {
      final min = _count(raw['minLength'], raw, 'minLength');
      final max = _count(raw['maxLength'], raw, 'maxLength');
      if (min == -1 || max == -1) {
        return Checked.bad('$at has a length limit that is not a whole number');
      }
      if (min != null) field['minLength'] = min;
      if (max != null) field['maxLength'] = max;
      if (raw.containsKey('format')) {
        final f = raw['format'];
        if (f is! String || !_formats.contains(f)) {
          return Checked.bad('$at has an unsupported format');
        }
        field['format'] = f;
      }
    }
  } else if (type == 'number' || type == 'integer') {
    for (final key in const ['minimum', 'maximum']) {
      if (!raw.containsKey(key)) continue;
      final bound = raw[key];
      if (bound is! num || !bound.isFinite) {
        return Checked.bad('$at has a bound that is not a number');
      }
      field[key] = bound;
    }
  } else if (type == 'array') {
    final items = raw['items'];
    if (items is! Map || items.containsKey('properties')) {
      return Checked.bad('$at is a list of something other than options; a form is flat');
    }
    if (items.containsKey('enum') && !items.containsKey('anyOf')) {
      final options = _plainOptions(items['enum']);
      if (options == null || (items.containsKey('type') && items['type'] != 'string')) {
        return Checked.bad('$at has options that cannot be shown');
      }
      field['items'] = {'type': 'string', 'enum': options};
    } else if (items.containsKey('anyOf') && !items.containsKey('enum')) {
      final options = _titledOptions(items['anyOf']);
      if (options == null) return Checked.bad('$at has options that cannot be shown');
      field['items'] = {'anyOf': options};
    } else {
      return Checked.bad('$at is a list of something other than options; a form is flat');
    }
    final min = _count(raw['minItems'], raw, 'minItems');
    final max = _count(raw['maxItems'], raw, 'maxItems');
    if (min == -1 || max == -1) {
      return Checked.bad('$at has a size limit that is not a whole number');
    }
    if (min != null) field['minItems'] = min;
    if (max != null) field['maxItems'] = max;
  }
  // A default the field itself would refuse is left out, not shown.
  if (raw['default'] != null && _checkValue(name, field, raw['default']) == null) {
    final d = raw['default'];
    field['default'] = d is List ? [...d] : d;
  }
  return Checked.ok(field);
}

String _jsTypeOf(Object? v) => switch (v) {
  null => 'undefined',
  bool() => 'boolean',
  num() => 'number',
  String() => 'string',
  _ => 'object',
};

/// The form a server asked for, reduced to what a form may be (a flat object of strings,
/// numbers, booleans and selects), or refused with a reason.
Checked<McpElicitationSchema> normalizeMcpElicitationSchema(Object? raw) {
  if (raw is! Map || raw['type'] != 'object' || raw['properties'] is! Map) {
    return const Checked.bad('the form is not an object with properties');
  }
  final props = (raw['properties'] as Map).cast<String, Object?>();
  if (props.length > mcpElicitationMaxFields) {
    return const Checked.bad('the form has more than $mcpElicitationMaxFields fields');
  }
  final properties = <String, Object?>{};
  for (final name in props.keys) {
    if (!_isVerbatim(name) || _unsafeNames.contains(name)) {
      return Checked.bad('the form has a field name that cannot be used (${_fieldLabel(name)})');
    }
    final field = _normalizeField(name, props[name]);
    if (!field.ok) return Checked.bad(field.reason!);
    properties[name] = field.value;
  }
  final schema = <String, Object?>{'type': 'object', 'properties': properties};
  if (raw.containsKey('required')) {
    final req = raw['required'];
    if (req is! List) return const Checked.bad('the form\'s "required" is not a list');
    final required = <String>[];
    for (final name in req) {
      if (name is! String || !properties.containsKey(name)) {
        return const Checked.bad('the form requires a field it does not have');
      }
      if (!required.contains(name)) required.add(name);
    }
    if (required.isNotEmpty) schema['required'] = required;
  }
  return Checked.ok(schema);
}

const _loopbackHosts = {'localhost', '127.0.0.1', '[::1]', '::1'};

/// A link a server wants the user to open, or why it is refused: https (http on a loopback
/// host), no credentials. Never fetched or opened here.
Checked<String> checkMcpElicitationUrl(Object? raw) {
  if (raw is! String || raw.isEmpty || raw.length > mcpElicitationUrlMaxChars) {
    return const Checked.bad('the link is missing or too long');
  }
  if (raw.replaceAll(_invisible, '') != raw || RegExp(r'\s').hasMatch(raw)) {
    return const Checked.bad('the link contains characters that cannot be shown');
  }
  final parsed = Uri.tryParse(raw);
  if (parsed == null || !parsed.hasScheme || !parsed.hasAuthority || parsed.host.isEmpty) {
    return const Checked.bad('the link is not a valid URL');
  }
  if (parsed.scheme != 'https' &&
      !(parsed.scheme == 'http' && _loopbackHosts.contains(parsed.host))) {
    return const Checked.bad('only https links are accepted (http on a loopback host)');
  }
  if (parsed.userInfo.isNotEmpty) return const Checked.bad('the link carries credentials');
  return Checked.ok(parsed.toString());
}

class _Parsed {
  _Parsed.form(this.message, McpElicitationSchema this.schema)
    : mode = 'form',
      url = null,
      elicitationId = null,
      reason = null,
      detail = null;
  _Parsed.url(this.message, String this.url, this.elicitationId)
    : mode = 'url',
      schema = null,
      reason = null,
      detail = null;
  _Parsed.bad(String this.reason, String this.detail)
    : mode = '',
      message = '',
      schema = null,
      url = null,
      elicitationId = null;
  final String mode;
  final String message;
  final McpElicitationSchema? schema;
  final String? url;
  final String? elicitationId;
  final String? reason;
  final String? detail;
  bool get ok => reason == null;
}

_Parsed _parseParams(Object? params, McpResolvedElicitationOptions options) {
  if (params is! Map) return _Parsed.bad('invalid-request', 'the request has no parameters');
  final mode = params['mode'] ?? 'form';
  if (mode != 'form' && mode != 'url') {
    return _Parsed.bad('unsupported-mode', 'the mode is neither form nor url');
  }
  if (params['message'] is! String) {
    return _Parsed.bad('invalid-request', 'the request has no message');
  }
  final message = cleanMcpElicitationText(params['message'], mcpElicitationMessageMaxChars);
  if (mode == 'url') {
    if (!options.url) {
      return _Parsed.bad('unsupported-mode', 'URL mode was not offered (elicitation.url)');
    }
    final url = checkMcpElicitationUrl(params['url']);
    if (!url.ok) return _Parsed.bad('insecure-url', url.reason!);
    return _Parsed.url(
      message,
      url.value!,
      _label(params['elicitationId'], mcpElicitationNameMaxChars),
    );
  }
  final schema = normalizeMcpElicitationSchema(params['requestedSchema']);
  if (!schema.ok) return _Parsed.bad('unsupported-schema', schema.reason!);
  return _Parsed.form(message, schema.value!);
}

// ── the answer, before a server sees it ──────────────────────────────────

List<String>? _optionValues(Map<String, Object?> field) {
  if (field['enum'] is List) return (field['enum'] as List).cast<String>();
  if (field['oneOf'] is List) {
    return [for (final o in field['oneOf'] as List) (o as Map)['const'] as String];
  }
  return null;
}

bool _validFormat(Object? format, String value) {
  switch (format) {
    case 'email':
      return RegExp(r'^[^@\s]+@[^@\s]+$').hasMatch(value);
    case 'uri':
      final u = Uri.tryParse(value);
      return u != null && u.hasScheme;
    case 'date':
      return RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value) && DateTime.tryParse(value) != null;
    case 'date-time':
      return RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(value) && DateTime.tryParse(value) != null;
    default:
      return true;
  }
}

String? _checkValue(String name, Map<String, Object?> field, Object? value) {
  final at = 'field ${_fieldLabel(name)}';
  switch (field['type']) {
    case 'string':
      if (value is! String) return '$at must be a text';
      final options = _optionValues(field);
      if (options != null) return options.contains(value) ? null : '$at is not one of the options';
      if (value.length > ((field['maxLength'] as int?) ?? mcpElicitationValueMaxChars)) {
        return '$at is too long';
      }
      final min = field['minLength'] as int?;
      if (min != null && value.length < min) return '$at is too short';
      return _validFormat(field['format'], value)
          ? null
          : '$at is not a valid ${field['format'] ?? 'text'}';
    case 'number':
    case 'integer':
      if (value is! num || !value.isFinite) return '$at must be a number';
      if (field['type'] == 'integer' && value != value.roundToDouble()) {
        return '$at must be a whole number';
      }
      final min = field['minimum'] as num?;
      if (min != null && value < min) return '$at is below the minimum';
      final max = field['maximum'] as num?;
      return max != null && value > max ? '$at is above the maximum' : null;
    case 'boolean':
      return value is bool ? null : '$at must be true or false';
    case 'array':
      final items = field['items'] is Map ? field['items'] as Map : const {};
      final options = items['enum'] is List
          ? (items['enum'] as List).cast<String>()
          : items['anyOf'] is List
          ? [for (final o in items['anyOf'] as List) (o as Map)['const'] as String]
          : const <String>[];
      if (value is! List || !value.every((i) => i is String)) {
        return '$at must be a list of options';
      }
      if (!value.every(options.contains)) {
        return '$at holds something that is not one of the options';
      }
      final min = field['minItems'] as int?;
      if (min != null && value.length < min) return '$at has too few selected';
      final max = field['maxItems'] as int?;
      return (max != null && value.length > max) || value.length > mcpElicitationMaxOptions
          ? '$at has too many selected'
          : null;
  }
  return null;
}

/// An accepted form checked against the schema it answers: every value of its field's type and
/// within its limits, every required field there, NO field the form did not ask for. A fresh
/// object of the form's own fields; a refusal names the field and the rule, never the value.
Checked<Map<String, Object?>> validateMcpElicitationContent(
  McpElicitationSchema schema,
  Object? content,
) {
  if (content != null && content is! Map) {
    return const Checked.bad('the answer is not an object of field values');
  }
  final given = content == null
      ? const <String, Object?>{}
      : (content as Map).cast<String, Object?>();
  final properties = (schema['properties'] as Map).cast<String, Object?>();
  for (final name in given.keys) {
    if (!properties.containsKey(name)) {
      return Checked.bad('${_fieldLabel(name)} is not a field of the form');
    }
  }
  final required = {...((schema['required'] as List?) ?? const []).cast<String>()};
  final value = <String, Object?>{};
  for (final e in properties.entries) {
    final answered = given[e.key];
    if (answered == null) {
      if (required.contains(e.key)) return Checked.bad('field ${_fieldLabel(e.key)} is required');
      continue;
    }
    final problem = _checkValue(e.key, (e.value as Map).cast<String, Object?>(), answered);
    if (problem != null) return Checked.bad(problem);
    value[e.key] = answered is List ? [...answered] : answered;
  }
  return Checked.ok(value);
}

// ── asking ───────────────────────────────────────────────────────────────

/// One tool call, as far as its questions are concerned.
class McpElicitationCall {
  McpElicitationCall({
    required this.server,
    required this.tool,
    this.signal,
    this.emit,
    this.runId,
    this.subagent,
    required this.run,
    this.pause,
  });
  final String server;
  final String tool;
  final AbortSignal? signal;
  final void Function(Map<String, Object?> event)? emit;
  final String? runId;
  final ({String id, int depth})? subagent;

  /// The questions asked in this run so far (one holder per run).
  final ({int Function() get, void Function() add}) run;
  int asked = 0;

  /// Set by the first answer nobody decided: the call then FAILS with this text.
  String? failure;
  void Function(bool waiting)? onWait;
  final void Function() Function()? pause;
  void Function(Object reason)? abort;
}

class McpElicitationDeps {
  const McpElicitationDeps({required this.handler, required this.options, required this.log});
  final McpElicitationHandler handler;
  final McpResolvedElicitationOptions options;
  final void Function(String level, String message) log;
}

String _newId() {
  final r = math.Random.secure();
  final h = List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-4${h.substring(13, 16)}-${h.substring(16, 20)}-${h.substring(20, 32)}';
}

bool _isTimeoutAbort(AbortSignal? s) => s?.reason is TimeoutError;

Object _abortReason(AbortSignal? s) => s?.reason ?? AbortError('Aborted');

/// What a tool call fails with when one of its questions was answered without the host deciding.
String mcpElicitationFailure(
  String tool,
  String reason,
  McpResolvedElicitationOptions options, [
  String? detail,
]) {
  final why = switch (reason) {
    'unsupported-schema' => 'the form it sent cannot be shown (${detail ?? 'unsupported schema'})',
    'unsupported-mode' =>
      'it asked in a way this client does not offer (${detail ?? 'unsupported mode'})',
    'insecure-url' => 'the link it sent was refused (${detail ?? 'not https'})',
    'invalid-request' => 'its request was malformed (${detail ?? 'invalid'})',
    'subagent' =>
      'a helper is not allowed to ask the user (elicitation.subagents); the question was not shown',
    'cap-per-call' =>
      'it had already asked ${options.maxPerToolCall} time(s) in this call (elicitation.maxPerToolCall)',
    'cap-per-run' =>
      '${options.maxPerRun} question(s) were already asked in this run (elicitation.maxPerRun)',
    'handler-error' => 'the host could not ask the user (its elicitation handler failed)',
    'timeout' => 'nobody answered within ${options.timeoutMs} ms (elicitation.timeoutMs)',
    'invalid-answer' => 'the answer did not fit the form (${detail ?? 'invalid'}) and was not sent',
    'aborted' => 'the run was stopped',
    'step-timeout' => "the tool call's time limit ended before the question was answered",
    'after-failure' => 'an earlier question of the same call had already failed',
    _ => 'no tool call was in progress',
  };
  return 'MCP tool "$tool" did not finish: the server asked the user for input, and $why. '
      'The call was not repeated; do not call the tool again only because of this.';
}

/// The wire answer: `{ action, content? }`.
typedef McpWireAnswer = Map<String, Object?>;

const _declining = {'unsupported-schema', 'unsupported-mode', 'insecure-url', 'invalid-request'};

/// Answer one `elicitation/create` on behalf of a tool call (`answerMcpElicitation`): the
/// host's callback only when every guard passes, its answer checked against the form. In every
/// other case the answer is made here and `call.failure` is set. Throws only when the call's
/// signal aborted.
Future<McpWireAnswer> answerMcpElicitation(
  McpElicitationDeps deps,
  McpElicitationCall call,
  Object? params,
) async {
  final options = deps.options;
  final id = _newId();
  final where = '[mcp] ${call.server}: elicitation during ${call.tool}';
  void answered(String action, bool automatic, [String? reason, List<String>? fields]) =>
      call.emit?.call({
        'type': 'mcp.elicitation-answered',
        'id': id,
        'server': call.server,
        'tool': call.tool,
        'action': action,
        'automatic': automatic,
        'reason': ?reason,
        'fields': ?fields,
      });
  McpWireAnswer refuse(String reason, [String? detail]) {
    final action = _declining.contains(reason) ? 'decline' : 'cancel';
    call.failure ??= mcpElicitationFailure(call.tool, reason, options, detail);
    deps.log(
      'warn',
      '$where answered "$action" automatically - $reason${detail != null ? ': $detail' : ''}',
    );
    answered(action, true, reason);
    return {'action': action};
  }

  if (call.failure != null) return refuse('after-failure');
  final parsed = _parseParams(params, options);
  if (!parsed.ok) return refuse(parsed.reason!, parsed.detail);
  if (call.subagent != null && !options.subagents) return refuse('subagent');
  if (call.asked >= options.maxPerToolCall) return refuse('cap-per-call');
  if (call.run.get() >= options.maxPerRun) return refuse('cap-per-run');
  if (call.signal?.aborted == true) {
    answered('cancel', true, _isTimeoutAbort(call.signal) ? 'step-timeout' : 'aborted');
    throw _abortReason(call.signal);
  }
  call.asked += 1;
  call.run.add();

  final request = McpElicitationRequest(
    id: id,
    server: call.server,
    tool: call.tool,
    mode: parsed.mode,
    message: parsed.message,
    requestedSchema: parsed.schema,
    url: parsed.url,
    elicitationId: parsed.mode == 'url' ? parsed.elicitationId : null,
    runId: call.runId,
    subagent: call.subagent,
  );
  call.emit?.call({
    'type': 'mcp.elicitation-requested',
    'id': id,
    'server': call.server,
    'tool': call.tool,
    'mode': request.mode,
    'message': request.message,
    'requestedSchema': ?request.requestedSchema,
    'url': ?request.url,
    if (call.subagent != null) 'subagent': {'id': call.subagent!.id, 'depth': call.subagent!.depth},
  });

  final controller = AbortController();
  final outcome = Completer<(String, Object?)>();
  Timer? timer;
  call.onWait?.call(true);
  final resume = call.pause?.call();
  if (options.timeoutMs > 0) {
    timer = Timer(Duration(milliseconds: options.timeoutMs), () {
      if (!outcome.isCompleted) outcome.complete(('timeout', null));
    });
  }
  final removeAbort = call.signal?.addListener(() {
    if (!outcome.isCompleted) outcome.complete(('aborted', null));
  });
  unawaited(
    Future<McpElicitationResult>(() => deps.handler(request, controller.signal)).then(
      (v) {
        if (!outcome.isCompleted) outcome.complete(('answer', v));
      },
      onError: (Object e) {
        if (!outcome.isCompleted) outcome.complete(('error', e));
      },
    ),
  );
  final (kind, value) = await outcome.future;
  resume?.call();
  call.onWait?.call(false);
  timer?.cancel();
  removeAbort?.call();
  controller.abort();

  if (kind == 'aborted') {
    final reason = _isTimeoutAbort(call.signal) ? 'step-timeout' : 'aborted';
    call.failure ??= mcpElicitationFailure(call.tool, reason, options);
    if (reason == 'step-timeout') {
      deps.log(
        'warn',
        "$where: a time limit on the tool call's signal ended while the question was waiting for an answer; only the step's own limit stops while a person is asked, not a limit on the run's signal",
      );
    }
    answered('cancel', true, reason);
    throw _abortReason(call.signal);
  }
  if (kind == 'timeout') return refuse('timeout');
  if (kind == 'error') {
    // The handler's message is the host's own text and may quote what the user typed: only the
    // kind of error is said.
    final name = errorName(value) ?? value.runtimeType.toString();
    return refuse('handler-error', name.length > 40 ? name.substring(0, 40) : name);
  }
  final result = value is McpElicitationResult ? value : null;
  final action = result?.action;
  if (action == 'decline' || action == 'cancel') {
    answered(action!, false);
    return {'action': action};
  }
  if (action != 'accept') {
    return refuse('invalid-answer', 'the handler returned no accept, decline or cancel');
  }
  if (parsed.mode == 'url') {
    answered('accept', false);
    return {'action': 'accept'};
  }
  final content = validateMcpElicitationContent(parsed.schema!, result!.content);
  if (!content.ok) return refuse('invalid-answer', content.reason);
  answered('accept', false, null, content.value!.keys.toList());
  return {'action': 'accept', 'content': content.value};
}

// ── driving a tool call ──────────────────────────────────────────────────

/// One request of a tool call, as the connector sends it.
class McpToolCallLeg {
  const McpToolCallLeg({this.signal, this.retry, this.ownTimeout = false});
  final AbortSignal? signal;

  /// 2026-07-28, after an `input_required` answer: what to add to the original params.
  final Map<String, Object?>? retry;

  /// 2025 revisions: the request's own deadline is replaced by the session's pausable one.
  final bool ownTimeout;
}

String mcpInputRequestUnsupportedMessage(String toolName, Object? method) =>
    'MCP tool "$toolName" did not finish: the server asked for input this client does not provide '
    '(${cleanMcpElicitationText(method is String ? method : 'a malformed request', 60)}; only elicitation is answered). '
    'The call was not repeated.';

String mcpInputRequiredRoundsMessage(String toolName) =>
    'MCP tool "$toolName" did not finish: the server still asked for input after '
    '$mcpInputRequiredMaxRounds rounds. The call was not repeated.';

String mcpToolCallTimeoutMessage(String toolName) =>
    'MCP tool "$toolName" timed out after $mcpToolCallTimeoutMs ms (not counting the time '
    'its questions waited for the user).';

/// What a session is told of a call.
class McpElicitationCallInfo {
  const McpElicitationCallInfo({
    required this.tool,
    required this.toolName,
    this.signal,
    this.emit,
    this.runId,
    this.subagent,
    this.run,
    this.pause,
    this.runKey,
    this.sessionId,
    this.holdForTurn,
    this.onWait,
  });

  /// The tool's name as the model called it.
  final String tool;

  /// Its own name on the server.
  final String toolName;
  final AbortSignal? signal;
  final void Function(Map<String, Object?> event)? emit;
  final String? runId;
  final ({String id, int depth})? subagent;

  /// The run's counter; absent outside a run (the call counts alone).
  final ({int Function() get, void Function() add})? run;
  final void Function() Function()? pause;

  /// Which run the host started this call belongs to (its helpers' and subagents' calls
  /// included); null for a call of no run (an app's).
  final Object? runKey;

  /// That run's session, told to the runs that wait for it.
  final String? sessionId;

  /// [pause] for the time the call waits for its turn behind a call of ANOTHER run: that wait is
  /// as long as the other call, and as a question it may be asking a person.
  final void Function() Function()? holdForTurn;

  /// A wait behind another run's call began ([id] names this wait; [holderSessionId] is that
  /// run's session, none for a call of no run). Returns what says it is over.
  final void Function() Function(String id, String? holderSessionId)? onWait;
}

/// Waits said so far: each one's id, unlike every other on any connection.
int _waits = 0;

Future<void> _sleep(int ms, AbortSignal? signal) =>
    raceAbort(Future<void>.delayed(Duration(milliseconds: ms)), signal);

/// The elicitation side of one connection to one server (`createMcpElicitationSession`). On the
/// 2025 revisions the calls run one at a time (a server's question names no call); a call's own
/// clock ([mcpToolCallTimeoutMs]) stops while a question waits. On 2026-07-28 each
/// `input_required` is answered and the call sent again with the answers and the server's
/// `requestState`, byte for byte; after an automatic answer nothing is sent again.
class McpElicitationSession {
  McpElicitationSession(this.server, this.deps);
  final String server;
  final McpElicitationDeps deps;
  McpElicitationCall? _current;
  Future<void> _tail = Future.value();

  /// Whose call has the turn. Null: free. A call of no run has a key of its own.
  ({Object key, String? sessionId})? _holder;

  /// The calls waiting for their turn, told when it changes hands.
  final Set<void Function()> _waiting = {};

  Map<String, Object?> get capability => mcpElicitationCapability(deps.options);

  Future<void Function()> _acquire(McpElicitationCallInfo info) async {
    final before = _tail;
    final release = Completer<void>();
    _tail = release.future;
    // While another run's call has the turn, the waiting one's step limit does not run, and it
    // says what it waits for. Behind a call of its own run it runs as ever. A call of no run (an
    // app's) is nobody else's: to every other it is another run's.
    final key = info.runKey ?? Object();
    void Function()? resume;
    ({Object key, void Function()? over})? behind;
    void end() {
      behind?.over?.call();
      behind = null;
      resume?.call();
      resume = null;
    }

    void follow() {
      final holder = _holder;
      if (holder == null || identical(holder.key, key)) {
        end();
        return;
      }
      resume ??= info.holdForTurn?.call();
      if (identical(behind?.key, holder.key)) return;
      behind?.over?.call();
      _waits += 1;
      behind = (key: holder.key, over: info.onWait?.call('mcp-wait-$_waits', holder.sessionId));
    }

    _waiting.add(follow);
    follow();
    try {
      await raceAbort(before, info.signal);
    } catch (_) {
      unawaited(
        before.then((_) {
          if (!release.isCompleted) release.complete();
        }),
      );
      rethrow;
    } finally {
      _waiting.remove(follow);
      end();
    }
    _holder = (key: key, sessionId: info.sessionId);
    for (final other in List.of(_waiting)) {
      other();
    }
    return () {
      _holder = null;
      if (!release.isCompleted) release.complete();
    };
  }

  McpElicitationCall _newCall(McpElicitationCallInfo info, AbortSignal? signal) {
    var own = 0;
    return McpElicitationCall(
      server: server,
      tool: info.tool,
      signal: signal,
      emit: info.emit,
      runId: info.runId,
      subagent: info.subagent,
      run: info.run ?? (get: () => own, add: () => own++),
      pause: info.pause,
    );
  }

  /// 2025 revisions: answer the server's `elicitation/create` for the call in flight.
  Future<McpWireAnswer> onRequest(Object? params) async {
    final call = _current;
    if (call == null) {
      deps.log(
        'warn',
        '[mcp] $server: the server asked the user for input while no tool call was in progress; cancelled',
      );
      return {'action': 'cancel'};
    }
    final failedBefore = call.failure != null;
    final answer = await answerMcpElicitation(deps, call, params);
    if (failedBefore) call.abort?.call(McpElicitationError(call.failure!));
    return answer;
  }

  /// Make one tool call through [send].
  Future<Map<String, Object?>> call(
    String era,
    McpElicitationCallInfo info,
    Future<Map<String, Object?>> Function(McpToolCallLeg leg) send,
  ) => era == 'modern' ? _callModern(info, send) : _callLegacy(info, send);

  Future<Map<String, Object?>> _callLegacy(
    McpElicitationCallInfo info,
    Future<Map<String, Object?>> Function(McpToolCallLeg leg) send,
  ) async {
    final release = await _acquire(info);
    final controller = AbortController();
    final removeOuter = info.signal?.addListener(() => controller.abort(_abortReason(info.signal)));
    var left = mcpToolCallTimeoutMs;
    var startedAt = DateTime.now();
    var timedOut = false;
    Timer? timer;
    void start() {
      startedAt = DateTime.now();
      timer = Timer(Duration(milliseconds: math.max(0, left)), () {
        timedOut = true;
        controller.abort(McpElicitationError(mcpToolCallTimeoutMessage(info.toolName)));
      });
    }

    void stop() {
      if (timer != null) {
        timer!.cancel();
        timer = null;
        left -= DateTime.now().difference(startedAt).inMilliseconds;
      }
    }

    final call = _newCall(info, controller.signal)
      ..abort = ((reason) => controller.abort(reason))
      ..onWait = ((waiting) => waiting ? stop() : start());
    _current = call;
    try {
      if (info.signal?.aborted == true) throw _abortReason(info.signal);
      start();
      final result = await send(McpToolCallLeg(signal: controller.signal, ownTimeout: true));
      if (call.failure != null) throw McpElicitationError(call.failure!);
      return result;
    } catch (err) {
      if (info.signal?.aborted == true) rethrow;
      if (call.failure != null) throw McpElicitationError(call.failure!);
      if (timedOut) throw McpElicitationError(mcpToolCallTimeoutMessage(info.toolName));
      rethrow;
    } finally {
      stop();
      removeOuter?.call();
      if (identical(_current, call)) _current = null;
      release();
    }
  }

  Future<Map<String, Object?>> _callModern(
    McpElicitationCallInfo info,
    Future<Map<String, Object?>> Function(McpToolCallLeg leg) send,
  ) async {
    final call = _newCall(info, info.signal);
    Map<String, Object?>? retry;
    for (var round = 0; ; round++) {
      final result = await send(McpToolCallLeg(signal: info.signal, retry: retry));
      if (result['resultType'] != 'input_required') return result;
      if (round >= mcpInputRequiredMaxRounds) {
        throw McpElicitationError(mcpInputRequiredRoundsMessage(info.toolName));
      }
      final inputRequests = result['inputRequests'];
      final requests = inputRequests is Map
          ? [for (final e in inputRequests.entries) MapEntry('${e.key}', e.value)]
          : <MapEntry<String, Object?>>[];
      final state = result['requestState'] is String ? result['requestState'] as String : null;
      if (requests.isEmpty && state == null) {
        throw McpElicitationError(
          mcpInputRequestUnsupportedMessage(info.toolName, 'an empty input_required result'),
        );
      }
      for (final e in requests) {
        final entry = e.value;
        if (entry is! Map || entry['method'] != 'elicitation/create') {
          throw McpElicitationError(
            mcpInputRequestUnsupportedMessage(info.toolName, entry is Map ? entry['method'] : null),
          );
        }
      }
      final responses = <String, Object?>{};
      for (final e in requests) {
        final answer = await answerMcpElicitation(deps, call, (e.value as Map)['params']);
        if (call.failure != null) throw McpElicitationError(call.failure!);
        responses[e.key] = answer;
      }
      if (requests.isEmpty) await _sleep(mcpInputRequiredPacingMs, info.signal);
      retry = {if (requests.isNotEmpty) 'inputResponses': responses, 'requestState': ?state};
    }
  }
}

/// Exposed for a test: the private check of a value against its field.
String? checkMcpElicitationValue(String name, Map<String, Object?> field, Object? value) =>
    _checkValue(name, field, value);

/// Unused import guard for `_isObject` (kept for parity with the TypeScript helper).
bool isMcpElicitationObject(Object? v) => _isObject(v);
