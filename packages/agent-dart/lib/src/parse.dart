// Robust parsing of model output (`parse.ts`). Small local models emit JSON wrapped in prose or
// code fences, truncate it mid-token when they loop, or drift to plain text. Every parser here is
// defensive: it salvages what it can and NEVER throws, and it never surfaces raw JSON as
// user-facing text. This is the backbone of the "prompted" tool-mode.

import 'dart:convert';

import 'json.dart';

/// A tool the executor asked to run.
class RawAction {
  const RawAction(this.tool, this.args);
  final String tool;
  final Map<String, Object?> args;
}

final _thinkOpen = RegExp(r'<think(?:ing)?>', caseSensitive: false);
final _thinkClose = RegExp(r'</think(?:ing)?>', caseSensitive: false);

RegExpMatch? _firstFrom(RegExp re, String text, int start) {
  if (start > text.length) return null;
  final it = re.allMatches(text, start).iterator;
  return it.moveNext() ? it.current : null;
}

/// Inline `<think>` blocks out; an unterminated block is reasoning to the end of the text.
String stripThinking(String text) {
  final out = StringBuffer();
  var i = 0;
  for (;;) {
    final open = _firstFrom(_thinkOpen, text, i);
    if (open == null) break;
    out.write(text.substring(i, open.start));
    final close = _firstFrom(_thinkClose, text, open.end);
    if (close == null) return out.toString();
    i = close.end;
  }
  out.write(text.substring(i));
  final s = out.toString();
  final orphan = _thinkClose.firstMatch(s);
  return orphan != null ? s.substring(orphan.end) : s;
}

String _stripFences(String text) =>
    stripThinking(text).replaceAll(RegExp(r'```(?:json)?', caseSensitive: false), '').trim();

/// The first balanced {...} or [...] block, respecting strings.
String? _extractBalanced(String text, String open) {
  final close = open == '{' ? '}' : ']';
  final start = text.indexOf(open);
  if (start < 0) return null;
  var depth = 0;
  var inStr = false;
  var esc = false;
  for (var i = start; i < text.length; i += 1) {
    final c = text[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (c == r'\') {
        esc = true;
      } else if (c == '"') {
        inStr = false;
      }
      continue;
    }
    if (c == '"') {
      inStr = true;
    } else if (c == open) {
      depth += 1;
    } else if (c == close) {
      depth -= 1;
      if (depth == 0) return text.substring(start, i + 1);
    }
  }
  return null;
}

final _jsonKey = RegExp(r'"(tool|args|plan|reply|actions|decision)"\s*:');

/// True when a string is (or is dominated by) raw JSON - kept out of the UI.
bool looksLikeJson(String s) {
  final t = s.trim();
  return t.startsWith('{') || t.startsWith('[') || _jsonKey.hasMatch(t);
}

Map<String, Object?>? _asObject(String text) {
  final v = tryJsonDecode(text) ?? tryJsonDecode(_extractBalanced(text, '{'));
  return v is Map ? asObject(v) : null;
}

// A number a step may carry, written the same way by every port of the core: an integer without
// a fraction, anything else as it is. Outside this range the languages print exponents their own
// way, so such a number is left out.
String _stepNumber(num n) {
  if (!n.isFinite || n.abs() >= 1e15 || (n != 0 && n.abs() < 1e-6)) return '';
  return n == n.truncateToDouble() ? n.toInt().toString() : n.toString();
}

/// A step a small model wrote as an object (`{"step": "lookup_order", "detail": "…"}`) instead of
/// a string: its string and number values, in order, as one line. Nested objects and arrays,
/// booleans and nulls are left out; an object with no text is no step.
String _stepOfObject(Map<Object?, Object?> obj) {
  final parts = <String>[];
  for (final v in obj.values) {
    final part = v is String ? v.trim() : (v is num ? _stepNumber(v) : '');
    if (part.isNotEmpty) parts.add(part);
  }
  return parts.join(': ');
}

List<String> _normalizeItems(Object? arr, int cap, {required bool objects}) {
  if (arr is! List) return [];
  final seen = <String>{};
  final out = <String>[];
  for (final s in arr) {
    if (out.length >= cap) continue;
    final String step;
    if (s is String) {
      step = s.trim();
    } else if (objects && s is Map) {
      step = _stepOfObject(s);
    } else {
      continue;
    }
    final key = step.toLowerCase();
    if (step.isEmpty || seen.contains(key)) continue;
    seen.add(key);
    out.add(step);
  }
  return out;
}

/// Trim, drop empties, de-duplicate (case-insensitive), cap length. An item that is an object
/// becomes one step from its string and number values (see [_stepOfObject]).
List<String> normalizeSteps(Object? arr, [int cap = 12]) =>
    _normalizeItems(arr, cap, objects: true);

/// Names (the planner's `skills`): strings only - an object is never read as a name.
List<String> _normalizeNames(Object? arr) => _normalizeItems(arr, 12, objects: false);

String _decodeJsonString(String body) {
  final v = tryJsonDecode('"$body"');
  return v is String ? v : body;
}

/// Pull "..."-quoted strings out of a (possibly truncated) named array, bounded to the array.
List<String> _salvageStringArray(String text, String field) {
  final m = RegExp('"${RegExp.escape(field)}"\\s*:\\s*\\[').firstMatch(text);
  if (m == null) return [];
  final out = <String>[];
  var i = m.end;
  while (i < text.length && text[i] != ']') {
    if (text[i] != '"') {
      i += 1;
      continue;
    }
    var j = i + 1;
    var esc = false;
    while (j < text.length && (esc || text[j] != '"')) {
      esc = !esc && text[j] == r'\';
      j += 1;
    }
    if (j >= text.length) break; // truncated mid-string - drop the fragment
    out.add(_decodeJsonString(text.substring(i + 1, j)));
    i = j + 1;
  }
  return out;
}

String _salvageString(String text, String field) {
  final m = RegExp('"${RegExp.escape(field)}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"').firstMatch(text);
  return m != null ? _decodeJsonString(m.group(1)!).trim() : '';
}

/// A step a model rated by prefixing it: "[high] Refactor the parser".
({String description, String? complexity}) splitComplexityTag(String step) {
  final m = RegExp(
    r'^\s*\[\s*(low|medium|high)\s*\]\s*[:\-–—]?\s*([\s\S]*\S)\s*$',
    caseSensitive: false,
  ).firstMatch(step);
  if (m == null) return (description: step, complexity: null);
  return (description: m.group(2)!, complexity: m.group(1)!.toLowerCase());
}

// --- planner ---------------------------------------------------------------

class PlannerResult {
  const PlannerResult({required this.reply, required this.plan, required this.skills});
  final String reply;
  final List<String> plan;
  final List<String> skills;
}

final _planKey = RegExp(r'"plan"\s*:');

PlannerResult parsePlannerResponse(String raw) {
  final text = _stripFences(raw);
  final obj = _asObject(text);
  if (obj != null) {
    final reply = obj['reply'] is String ? (obj['reply'] as String).trim() : '';
    return PlannerResult(
      reply: reply,
      plan: normalizeSteps(obj['plan']),
      skills: _normalizeNames(obj['skills']),
    );
  }
  if (_planKey.hasMatch(text)) {
    return PlannerResult(
      reply: _salvageString(text, 'reply'),
      plan: normalizeSteps(_salvageStringArray(text, 'plan')),
      skills: _normalizeNames(_salvageStringArray(text, 'skills')),
    );
  }
  return PlannerResult(reply: looksLikeJson(text) ? '' : text.trim(), plan: [], skills: []);
}

// --- executor (tool calls) -------------------------------------------------

class ExecutorResult {
  const ExecutorResult({required this.reply, required this.actions});
  final String reply;
  final List<RawAction> actions;
}

List<RawAction> _toActions(Object? value) {
  if (value is! List) return [];
  final out = <RawAction>[];
  for (final a in value) {
    if (a is Map && a['tool'] is String) {
      final args = a['args'];
      out.add(RawAction(a['tool'] as String, args is Map ? asObject(args)! : {}));
    }
  }
  return out;
}

ExecutorResult parseExecutorResponse(String raw) {
  final text = _stripFences(raw);
  final obj = _asObject(text);
  if (obj != null) {
    final reply = obj['reply'] is String ? (obj['reply'] as String).trim() : '';
    return ExecutorResult(reply: reply, actions: _toActions(obj['actions']));
  }
  final arr = tryJsonDecode(_extractBalanced(text, '['));
  if (arr is List) return ExecutorResult(reply: '', actions: _toActions(arr));
  return ExecutorResult(reply: looksLikeJson(text) ? '' : text.trim(), actions: []);
}

// --- replanner -------------------------------------------------------------

class ReplannerResult {
  const ReplannerResult({required this.decision, required this.reason, required this.plan});

  /// 'continue' | 'revise' | 'finish'
  final String decision;
  final String reason;
  final List<String> plan;
}

ReplannerResult parseReplannerResponse(String raw) {
  final obj = _asObject(_stripFences(raw));
  final d = obj?['decision'];
  final decision = d == 'revise' || d == 'finish' ? d as String : 'continue';
  final reason = obj?['reason'] is String ? (obj!['reason'] as String).trim() : '';
  return ReplannerResult(decision: decision, reason: reason, plan: normalizeSteps(obj?['plan']));
}

// --- plain text (synthesizer / chat answers) -------------------------------

/// A clean human sentence, never raw JSON.
String parsePlainText(String raw) {
  final text = _stripFences(raw);
  final obj = _asObject(text);
  if (obj != null && obj['reply'] is String) return (obj['reply'] as String).trim();
  if (looksLikeJson(text)) return '';
  // Prose: the fences are the answer's own code blocks and stay.
  return stripThinking(raw).trim();
}

/// `JSON.parse` of a whole text into an object, for a structured answer (null when it is not).
Map<String, Object?>? parseJsonObject(String text) {
  try {
    final v = jsonDecode(text);
    return v is Map ? asObject(v) : null;
  } catch (_) {
    return null;
  }
}
