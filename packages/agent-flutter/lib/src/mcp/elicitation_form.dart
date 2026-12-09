// A server's questions on the person's side (a port of agent-web-ui's `elicitation.ts`): the
// queue the core's `onElicitation` waits on (`ElicitationQueue`), and the form's pure half - the
// fields a schema shows, the draft a form starts from, the answer the person's draft makes (held
// to the core's own validator: what passes here passes there), the link of URL mode, the
// countdown. No widget here; `ElicitationPrompt` draws it.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';

/// A question waiting for the person: the core's request and when it gives up (null: never).
class PendingElicitation {
  const PendingElicitation(this.request, this.expiresAt);
  final McpElicitationRequest request;
  final int? expiresAt;
  String get id => request.id;
}

/// The default wait of a question: the core's own.
const elicitationTimeoutMs = mcpElicitationTimeoutMs;

/// The countdown a question shows, or null when it waits until the run ends.
int? elicitationTimeoutOf(McpElicitationOptions? settings) {
  final raw = settings?.timeoutMs;
  if (raw == null) return elicitationTimeoutMs;
  if (!(raw > 0) || raw > mcpElicitationTimeoutMaxMs) return null;
  return raw.floor() < 1 ? 1 : raw.floor();
}

/// The questions of the MCP servers waiting for the person (`createElicitationQueue`): the
/// core's handler parks each one here until [answer] (the person), the core's own signal (a
/// timeout, a stopped run) or [cancel] / [dispose] settles it. A settled question leaves the list.
class ElicitationQueue {
  ElicitationQueue({this.timeoutMs, this.onChange, int Function()? now})
    : _now = now ?? (() => DateTime.now().millisecondsSinceEpoch);
  final int? Function()? timeoutMs;
  final void Function(List<PendingElicitation> pending)? onChange;
  final int Function() _now;
  final _waiting =
      <String, ({PendingElicitation request, void Function(McpElicitationResult) settle})>{};
  bool _disposed = false;

  List<PendingElicitation> get pending => [for (final w in _waiting.values) w.request];

  void _changed() {
    if (!_disposed) onChange?.call(pending);
  }

  /// The core's `onElicitation`.
  Future<McpElicitationResult> handler(McpElicitationRequest request, AbortSignal signal) {
    final done = Completer<McpElicitationResult>();
    if (_disposed || signal.aborted || _waiting.containsKey(request.id)) {
      return Future.value(const McpElicitationResult.cancel());
    }
    late void Function(McpElicitationResult) settle;
    void Function()? remove;
    settle = (result) {
      if (!identical(_waiting[request.id]?.settle, settle)) return;
      _waiting.remove(request.id);
      remove?.call();
      if (!done.isCompleted) done.complete(result);
    };
    final ms = timeoutMs?.call();
    _waiting[request.id] = (
      request: PendingElicitation(request, ms == null ? null : _now() + ms),
      settle: settle,
    );
    remove = signal.addListener(() {
      if (!identical(_waiting[request.id]?.settle, settle)) return;
      settle(const McpElicitationResult.cancel());
      _changed();
    });
    _changed();
    return done.future;
  }

  /// The person's answer to [id]. False when it no longer waits.
  bool answer(String id, McpElicitationResult result) {
    final entry = _waiting[id];
    if (entry == null) return false;
    entry.settle(result);
    _changed();
    return true;
  }

  /// Cancel the questions that [match] (all of them without one).
  void cancel([bool Function(PendingElicitation)? match]) {
    var any = false;
    for (final e in [..._waiting.values]) {
      if (match != null && !match(e.request)) continue;
      e.settle(const McpElicitationResult.cancel());
      any = true;
    }
    if (any) _changed();
  }

  void dispose() {
    _disposed = true;
    for (final e in [..._waiting.values]) {
      e.settle(const McpElicitationResult.cancel());
    }
  }
}

// ── the form ─────────────────────────────────────────────────────────────

/// How a field is drawn.
enum ElicitationControl { text, email, url, date, datetime, number, checkbox, select, multiselect }

class ElicitationOption {
  const ElicitationOption(this.value, this.label);
  final String value;
  final String label;
}

class ElicitationField {
  const ElicitationField({
    required this.name,
    required this.label,
    this.description,
    required this.required,
    required this.control,
    this.options,
    required this.schema,
  });
  final String name;
  final String label;
  final String? description;
  final bool required;
  final ElicitationControl control;
  final List<ElicitationOption>? options;
  final Map<String, Object?> schema;
}

List<ElicitationOption> _titled(List<Object?> options) => [
  for (final o in options.whereType<Map<Object?, Object?>>())
    ElicitationOption(
      '${o['const']}',
      (o['title'] is String && (o['title'] as String).isNotEmpty)
          ? o['title'] as String
          : '${o['const']}',
    ),
];

List<ElicitationOption>? _optionsOf(Map<String, Object?> schema) {
  if (schema['type'] == 'array') {
    final items = schema['items'] is Map ? schema['items'] as Map : const {};
    if (items['anyOf'] is List) return _titled(items['anyOf'] as List);
    return [for (final v in (items['enum'] as List?) ?? const []) ElicitationOption('$v', '$v')];
  }
  if (schema['type'] != 'string') return null;
  if (schema['oneOf'] is List) return _titled(schema['oneOf'] as List);
  if (schema['enum'] is List) {
    final values = (schema['enum'] as List).map((v) => '$v').toList();
    final names = schema['enumNames'] is List ? schema['enumNames'] as List : null;
    return [
      for (var i = 0; i < values.length; i++)
        ElicitationOption(
          values[i],
          names != null && i < names.length && '${names[i]}'.isNotEmpty ? '${names[i]}' : values[i],
        ),
    ];
  }
  return null;
}

ElicitationControl _controlOf(Map<String, Object?> schema) {
  switch (schema['type']) {
    case 'boolean':
      return ElicitationControl.checkbox;
    case 'number':
    case 'integer':
      return ElicitationControl.number;
    case 'array':
      return ElicitationControl.multiselect;
  }
  if (schema['enum'] != null || schema['oneOf'] != null) return ElicitationControl.select;
  return switch (schema['format']) {
    'email' => ElicitationControl.email,
    'uri' => ElicitationControl.url,
    'date' => ElicitationControl.date,
    'date-time' => ElicitationControl.datetime,
    _ => ElicitationControl.text,
  };
}

/// The fields of a (normalized) schema, in its order.
List<ElicitationField> elicitationFields(Map<String, Object?>? schema) {
  final required = {...((schema?['required'] as List?) ?? const []).map((e) => '$e')};
  final props = schema?['properties'] is Map
      ? (schema!['properties'] as Map).cast<String, Object?>()
      : const <String, Object?>{};
  return [
    for (final e in props.entries)
      if (e.value is Map)
        () {
          final field = (e.value as Map).cast<String, Object?>();
          final title = field['title'];
          return ElicitationField(
            name: e.key,
            label: title is String && title.isNotEmpty ? title : e.key,
            description: field['description'] is String ? field['description'] as String : null,
            required: required.contains(e.key),
            control: _controlOf(field),
            options: _optionsOf(field),
            schema: field,
          );
        }(),
  ];
}

String _pad(int n) => n.toString().padLeft(2, '0');

String _toLocalInput(String value) {
  final d = DateTime.tryParse(value)?.toLocal();
  if (d == null) return '';
  return '${d.year}-${_pad(d.month)}-${_pad(d.day)}T${_pad(d.hour)}:${_pad(d.minute)}';
}

/// A form's starting draft: the field's default where it has one. Values are `String`, `bool`
/// or `List<String>`.
Map<String, Object> elicitationInitialDraft(Map<String, Object?>? schema) {
  final draft = <String, Object>{};
  for (final f in elicitationFields(schema)) {
    final preset = f.schema['default'];
    switch (f.control) {
      case ElicitationControl.checkbox:
        draft[f.name] = preset == true;
      case ElicitationControl.multiselect:
        draft[f.name] = preset is List ? [for (final v in preset) '$v'] : <String>[];
      case ElicitationControl.number:
        draft[f.name] = preset is num ? _numText(preset) : '';
      case ElicitationControl.datetime:
        draft[f.name] = preset is String ? _toLocalInput(preset) : '';
      default:
        draft[f.name] = preset is String ? preset : '';
    }
  }
  return draft;
}

String _numText(num n) => n == n.roundToDouble() && n.abs() < 1e15 ? '${n.toInt()}' : '$n';

/// What is wrong with a field: its kind (`elicitErr.<kind>`) and the limit it names.
class ElicitationIssue {
  const ElicitationIssue(this.kind, [this.limit]);
  final String kind;
  final num? limit;
  @override
  bool operator ==(Object other) =>
      other is ElicitationIssue && other.kind == kind && other.limit == limit;
  @override
  int get hashCode => Object.hash(kind, limit);
}

const elicitationValueMaxChars = mcpElicitationValueMaxChars;
const elicitationMaxOptions = mcpElicitationMaxOptions;

final _number = RegExp(r'^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$', caseSensitive: false);

num? _numberOf(String text) {
  final t = text.trim();
  if (!_number.hasMatch(t)) return null;
  final n = num.tryParse(t.startsWith('+') ? t.substring(1) : t) ?? double.tryParse(t);
  return n != null && n.isFinite ? n : null;
}

String? _formatIssue(Object? format, String value) {
  switch (format) {
    case 'email':
      return RegExp(r'^[^@\s]+@[^@\s]+$').hasMatch(value) ? null : 'email';
    case 'uri':
      final u = Uri.tryParse(value);
      return u != null && u.hasScheme ? null : 'uri';
    case 'date':
      return RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value) && DateTime.tryParse(value) != null
          ? null
          : 'date';
    case 'date-time':
      return RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(value) && DateTime.tryParse(value) != null
          ? null
          : 'dateTime';
  }
  return null;
}

String _dateTimeOf(String value) {
  final d = DateTime.tryParse(value);
  return d == null ? value : d.toUtc().toIso8601String();
}

/// The outcome of a submitted form: the content to send, or what to correct.
class ElicitationFormOutcome {
  const ElicitationFormOutcome.ok(Map<String, Object> this.content) : issues = const {};
  const ElicitationFormOutcome.wrong(this.issues) : content = null;
  final Map<String, Object>? content;
  final Map<String, ElicitationIssue> issues;
  bool get ok => content != null;
}

/// The person's draft as an answer (`elicitationFormAnswer`): typed values made what the field
/// takes (a number from its text, a date and time in UTC), empty optional fields left out, every
/// rule of the field checked - the core checks again before anything is sent.
ElicitationFormOutcome elicitationFormAnswer(
  Map<String, Object?>? schema,
  Map<String, Object> draft,
) {
  final content = <String, Object>{};
  final issues = <String, ElicitationIssue>{};
  for (final f in elicitationFields(schema)) {
    final raw = draft[f.name];
    final s = f.schema;
    Object? value;
    ElicitationIssue? issue;
    var empty = false;
    switch (f.control) {
      case ElicitationControl.checkbox:
        value = raw == true;
      case ElicitationControl.multiselect:
        final picked = raw is List ? [for (final v in raw) '$v'] : <String>[];
        if (picked.isEmpty && !f.required) {
          empty = true;
          break;
        }
        final allowed = {for (final o in f.options ?? const <ElicitationOption>[]) o.value};
        final max = (s['maxItems'] as num?)?.toInt() ?? elicitationMaxOptions;
        final cap = max < elicitationMaxOptions ? max : elicitationMaxOptions;
        if (!picked.every(allowed.contains)) {
          issue = const ElicitationIssue('notAnOption');
        } else if (s['minItems'] is num && picked.length < (s['minItems'] as num)) {
          issue = ElicitationIssue('tooFew', s['minItems'] as num);
        } else if (picked.length > cap) {
          issue = ElicitationIssue('tooMany', cap);
        } else {
          value = picked;
        }
      case ElicitationControl.number:
        final text = raw is String ? raw.trim() : '';
        if (text.isEmpty) {
          empty = true;
          break;
        }
        final n = _numberOf(text);
        if (n == null) {
          issue = const ElicitationIssue('notNumber');
        } else if (s['type'] == 'integer' && n != n.roundToDouble()) {
          issue = const ElicitationIssue('notInteger');
        } else if (s['minimum'] is num && n < (s['minimum'] as num)) {
          issue = ElicitationIssue('belowMinimum', s['minimum'] as num);
        } else if (s['maximum'] is num && n > (s['maximum'] as num)) {
          issue = ElicitationIssue('aboveMaximum', s['maximum'] as num);
        } else {
          value = s['type'] == 'integer' ? n.toInt() : n;
        }
      case ElicitationControl.select:
        final text = raw is String ? raw : '';
        if (text.isEmpty) {
          empty = true;
          break;
        }
        value = (f.options ?? const []).any((o) => o.value == text) ? text : null;
        if (value == null) issue = const ElicitationIssue('notAnOption');
      default:
        final typed = raw is String ? raw : '';
        if (typed.isEmpty) {
          empty = true;
          break;
        }
        final text = f.control == ElicitationControl.datetime ? _dateTimeOf(typed) : typed;
        final max = (s['maxLength'] as num?)?.toInt() ?? elicitationValueMaxChars;
        if (text.length > max) {
          issue = ElicitationIssue('tooLong', max);
        } else if (s['minLength'] is num && text.length < (s['minLength'] as num)) {
          issue = ElicitationIssue('tooShort', s['minLength'] as num);
        } else {
          final fmt = _formatIssue(s['format'], text);
          if (fmt != null) {
            issue = ElicitationIssue(fmt);
          } else {
            value = text;
          }
        }
    }
    if (issue != null) {
      issues[f.name] = issue;
    } else if (empty) {
      if (f.required) issues[f.name] = const ElicitationIssue('required');
    } else if (value != null) {
      content[f.name] = value;
    }
  }
  return issues.isNotEmpty
      ? ElicitationFormOutcome.wrong(issues)
      : ElicitationFormOutcome.ok(content);
}

/// A link of URL mode as the card shows it: its host, the whole address, and whether it may be
/// opened at all (https, or http on a loopback host; no credentials, no blank).
class ElicitationLink {
  const ElicitationLink(this.host, this.href, this.openable);
  final String host;
  final String href;
  final bool openable;
}

const _loopbackHosts = {'localhost', '127.0.0.1', '[::1]', '::1'};

ElicitationLink elicitationLink(Object? raw) {
  final text = raw is String ? raw : '';
  final u = Uri.tryParse(text);
  if (u == null || !u.hasScheme || u.host.isEmpty) return ElicitationLink('', text, false);
  final secure = u.scheme == 'https' || (u.scheme == 'http' && _loopbackHosts.contains(u.host));
  final host = u.hasPort ? '${u.host}:${u.port}' : u.host;
  return ElicitationLink(
    host,
    u.toString(),
    secure && u.userInfo.isEmpty && !RegExp(r'\s').hasMatch(text),
  );
}

/// The reason key (`elicitReason.<key>`) the card says for an automatic answer.
String elicitationReasonKey(String? reason) => switch (reason) {
  'timeout' || 'step-timeout' => 'timeout',
  'aborted' || 'stopped' => 'stopped',
  'cap-per-call' || 'cap-per-run' => 'caps',
  'subagent' => 'subagent',
  'invalid-answer' => 'invalidAnswer',
  _ => 'cannotShow',
};
