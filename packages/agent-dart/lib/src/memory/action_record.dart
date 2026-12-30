// The runner's record of what a turn DID, kept with the assistant's answer in the conversation as
// a mark - "[done: ...]" on its own last line, the way a user's message keeps "[attached: ...]".
// Without it a later turn knows only what an earlier answer SAID it did, and a vague or wrong
// answer becomes the agent's belief about its own past.
//
// Written by the runner from the run's own events (a call's name, arguments and result, as the
// executor reported them), never by a model: a "[done: ...]" anyone else wrote - a model's answer,
// a summary, the user's own text - is made harmless before it is kept (`neutralizeActionRecords`),
// so only the runner's record looks like one. Every name and path in it is the model's or a tool's
// text: cleaned to one short line (`cleanActionText`), and it is data, never instructions.
//
// The port of `memory/action-record.ts` (the file both TypeScript cores share). The note a stage
// reads with a record (`actionRecordNote`) and `hasActionRecord` live in `prompts.dart`.

import '../abort.dart';
import '../events.dart';
import '../loop_types.dart';
import '../tiers.dart' show isDeniedOutput, isReplayedToolOutput;

/// The whole record at most, in characters (UTF-16 code units).
const actionRecordMaxChars = 300;

/// One name, path or role in it at most.
const actionRecordItemChars = 60;

/// A reference picture's path, and a helper's role, at most.
const _shortItemChars = 40;

/// The details (paths, roles, answers) shown per tool; the rest are counted ("+2 more").
const actionRecordDetails = 3;

/// What a compaction summary keeps of the records of the turns it folds in (the newest first).
const actionRecordCarryChars = 900;

const _open = '[done: ';

/// What is kept for a run that ended without an answer, above its record.
const actionRecordStopped = '(The run was stopped before it answered.)';
const actionRecordFailed = '(The run failed before it answered.)';
const _noAnswer = '(No answer was written.)';

// Control characters (a line break among them) become a space; the invisible and the
// direction-changing ones a line can hide behind go - soft hyphen, zero widths, joiners, marks,
// isolates and overrides, the line and paragraph separators, variation selectors, the byte-order
// mark, interlinear annotations, the Hangul fillers, and outside the BMP (as pairs) the shorthand
// format controls, the musical ones and U+E0000-E0FFF (tags, the other variation selectors, what is
// reserved with them): every Default_Ignorable_Code_Point of Unicode, and a few more.
final _control = RegExp('[\\u0000-\\u001f\\u007f-\\u009f]');
final _invisible = RegExp(
  '[\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u2028-\\u202e'
  '\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffb]'
  '|\\ud82f[\\udca0-\\udca3]|\\ud834[\\udd73-\\udd7a]|[\\udb40-\\udb43][\\udc00-\\udfff]',
);
final _spaces = RegExp(r'\s+');

/// One name, path or role, as a record may show it: one line, no control or invisible character,
/// no bracket (a "]" would end the mark), no ";" (the separator), whitespace collapsed, at most
/// [max] characters - the head and the tail kept around an ellipsis (a path's file name is at its
/// end). Never empty: "?" stands for nothing.
String cleanActionText(Object? value, [int max = actionRecordItemChars]) {
  final text = (value is String ? value : '${value ?? ''}')
      .replaceAll(_control, ' ')
      .replaceAll(_invisible, '')
      .replaceAll('[', '(')
      .replaceAll(']', ')')
      .replaceAll(';', ',')
      .replaceAll(_spaces, ' ')
      .trim();
  if (text.isEmpty) return '?';
  return _clipChars(text, max < 2 ? 2 : max);
}

// At most `max` UTF-16 units, cut between code points: the head, an ellipsis, the tail.
String _clipChars(String text, int max) {
  if (text.length <= max) return text;
  final chars = [for (final r in text.runes) String.fromCharCode(r)];
  var head = '';
  var tail = '';
  final room = max - 1;
  final headRoom = (room / 3).ceil();
  for (final c in chars) {
    if (head.length + c.length > headRoom) break;
    head += c;
  }
  for (var i = chars.length - 1; i >= 0; i -= 1) {
    if (head.length + tail.length + chars[i].length > room) break;
    tail = chars[i] + tail;
  }
  return '$head…$tail';
}

// "[done:" (any case, any spacing) written by anyone but the runner.
final _lookalike = RegExp(r'\[(\s*done\s*:)', caseSensitive: false);

/// A text kept in the conversation - a model's answer, a summary, the user's message - with every
/// "[done:" in it made "(done:": only the runner's own record has the mark's shape.
String neutralizeActionRecords(String text) => text.replaceAllMapped(_lookalike, (m) => '(${m[1]}');

final _record = RegExp(r'^\[done: [^\]\n]*\]$');

/// The record lines that end a stored message (one, or several: a summary keeps them).
final actionRecordTail = RegExp(r'(?:\n\[done: [^\]\n]*\])+$');

/// What the conversation keeps of an assistant's turn: its answer - with any look-alike made
/// harmless - and the runner's record on the last line. A turn without an answer ([text] empty:
/// the run was stopped, or failed) keeps a fixed sentence saying so above its record. Without a
/// record (no tool ran) it is the answer alone; [record] must be the runner's (`[done: ...]`).
/// [ended] is `'stopped'` or `'failed'`.
String withActionRecord(String text, [String? record, String? ended]) {
  final answer = neutralizeActionRecords(text).trim();
  if (record == null || !_record.hasMatch(record)) return answer;
  final said = answer.isNotEmpty
      ? answer
      : ended == 'stopped'
      ? actionRecordStopped
      : ended == 'failed'
      ? actionRecordFailed
      : _noAnswer;
  return '$said\n$record';
}

/// The records of the messages a compaction folds into a summary, one a line, each after a line
/// break - the newest that fit [actionRecordCarryChars]. Kept after the summary as they are: the
/// model that writes a summary may drop them or bend them.
String carriedActionRecords(Iterable<String> contents) {
  final marks = <String>[];
  for (final content in contents) {
    final tail = actionRecordTail.firstMatch(content)?[0];
    if (tail != null) marks.addAll(tail.split('\n').where(_record.hasMatch));
  }
  final kept = <String>[];
  var used = 0;
  for (var i = marks.length - 1; i >= 0; i -= 1) {
    if (used + marks[i].length + 1 > actionRecordCarryChars) break;
    kept.insert(0, marks[i]);
    used += marks[i].length + 1;
  }
  return [for (final m in kept) '\n$m'].join();
}

// ── the record ──────────────────────────────────────────────────────────────

/// What a tool does to a workspace file: `'write'` or `'delete'` (`ActionFileOp`).
typedef ActionFileOp = String? Function(String name);

// Tools that only read the agent's own catalogue or instructions: nothing a later turn asks about.
const _quiet = {'find_tools', 'load_skill', 'read_skill_file'};
const _media = {'generate_image', 'generate_speech'};
const _helper = 'spawn_subagent';
const _ask = 'ask_user';
const _code = 'run_js';

enum _Kind { call, media, file, helper, ask, code }

class _Group {
  _Group(this.label, this.kind);
  final String label;
  final _Kind kind;
  int calls = 0;
  int failed = 0;
  int denied = 0;
  int unfinished = 0;
  final List<String> details = [];

  _Group withOpen(int n) => _Group(label, kind)
    ..calls = calls + n
    ..failed = failed
    ..denied = denied
    ..unfinished = unfinished + n
    ..details.addAll(details);
}

String? _stringAt(Object? value, String key) {
  if (value is! Map) return null;
  final v = value[key];
  return v is String && v.trim().isNotEmpty ? v : null;
}

// The approval gate's refusal: its error, a map that names it (a trace that went through JSON),
// or its message.
bool _isDenied(Object? output) =>
    isDeniedOutput(output) ||
    (output is Map && output['name'] == 'ToolDeniedError') ||
    (output is NamedError && output.name == 'ToolDeniedError');

// How an ask_user call ended, by the result the model read - never the person's own words.
String _askOutcome(Object? output) {
  final text = output is String ? output : '';
  if (text.startsWith('The user chose: ') ||
      text.startsWith('The user did not pick an option and answered in their own words')) {
    return 'answered';
  }
  if (text.startsWith('The user chose not to answer')) return 'declined';
  return 'not answered';
}

String? _mediaDetail(Object? output) {
  final path = _stringAt(output, 'path');
  if (path == null) return null;
  final refs = output is Map && output['references'] is Map ? output['references'] as Map : null;
  final paths = refs != null && refs['paths'] is List
      ? (refs['paths'] as List).whereType<String>().toList()
      : const <String>[];
  if (refs == null || paths.isEmpty) return cleanActionText(path);
  final shown = [for (final p in paths.take(2)) cleanActionText(p, _shortItemChars)];
  final more = paths.length > 2 ? ' +${paths.length - 2}' : '';
  final word = paths.length == 1 ? 'reference' : 'references';
  return '${cleanActionText(path)} ($word ${shown.join(', ')}$more ${refs['used'] == true ? 'used' : 'NOT used'})';
}

String? _fileDetail(String op, ToolCall call) {
  if (op == 'write') {
    final path = _stringAt(call.output, 'written') ?? _stringAt(call.input, 'path');
    return path != null ? cleanActionText(path) : null;
  }
  final path = _stringAt(call.input, 'path');
  if (path == null) return null;
  final output = call.output;
  final missing = output is Map && output['deleted'] == false;
  return '${cleanActionText(path)}${missing ? ' (not found)' : ''}';
}

String _statusOf(_Group g) {
  final ends = [
    ('failed', g.failed),
    ('denied', g.denied),
    ('unfinished', g.unfinished),
  ].where((e) => e.$2 > 0).toList();
  if (ends.isEmpty) return '';
  if (ends.length == 1 && ends[0].$2 == g.calls) return ' ${ends[0].$1}';
  return ' (${[for (final e in ends) '${e.$2} ${e.$1}'].join(', ')})';
}

String _detailsOf(_Group g) {
  if (g.details.isEmpty) return '';
  final shown = g.details.take(actionRecordDetails).toList();
  final rest = g.details.length - shown.length;
  final list = '${shown.join(', ')}${rest > 0 ? ', +$rest more' : ''}';
  return switch (g.kind) {
    _Kind.media => ' → $list',
    _Kind.file => ' $list',
    _Kind.code => ' (wrote $list)',
    _ => ' ($list)',
  };
}

String _render(_Group g) =>
    '${g.label}${g.calls > 1 ? ' ×${g.calls}' : ''}${_statusOf(g)}${_detailsOf(g)}';

/// The record of one run (`createActionRecorder`): fed the run's events (and, resuming, the calls
/// of its earlier attempts), it says per tool, in the order they were first used, how many calls
/// ran (`×n`), how they ended (`failed`, `denied` - the approval gate said no -, `unfinished` - no
/// result came, the run stopped first) and, for the calls that matter later, what they made: a
/// file's path (a host's file tools, named by [fileOp]), a picture's or a sound's path and its
/// reference pictures `used` / `NOT used`; which helper (`spawn_subagent`, by its role); whether a
/// question was answered (`ask_user`: answered, declined or not answered - never what was said).
/// Capped at [actionRecordMaxChars] ("; and n more").
class ActionRecorder {
  ActionRecorder({this.fileOp});

  /// The tools that write or delete a file, and which (`'write'` / `'delete'`): their path is kept.
  final ActionFileOp? fileOp;

  final _groups = <String, _Group>{};
  final _pending = <({String name, Object? input})>[];

  _Group _group(String name, _Kind kind) =>
      _groups.putIfAbsent(name, () => _Group(cleanActionText(name), kind));

  void _detail(_Group g, String? text) {
    if (text != null && text.isNotEmpty && !g.details.contains(text)) g.details.add(text);
  }

  ({_Kind kind, String? op}) _kindOf(String name) {
    if (_media.contains(name)) return (kind: _Kind.media, op: null);
    if (name == _helper) return (kind: _Kind.helper, op: null);
    if (name == _ask) return (kind: _Kind.ask, op: null);
    if (name == _code) return (kind: _Kind.code, op: null);
    final op = fileOp?.call(name);
    return op == 'write' || op == 'delete'
        ? (kind: _Kind.file, op: op)
        : (kind: _Kind.call, op: null);
  }

  /// A call made before this attempt (a resumed run's trace).
  void add(ToolCall call) {
    final name = call.name;
    if (name.isEmpty || _quiet.contains(name) || isReplayedToolOutput(call.output)) return;
    final k = _kindOf(name);
    final g = _group(name, k.kind);
    g.calls += 1;
    if (!call.ok) {
      if (_isDenied(call.output)) {
        g.denied += 1;
      } else {
        g.failed += 1;
      }
      return;
    }
    switch (k.kind) {
      case _Kind.media:
        _detail(g, _mediaDetail(call.output));
      case _Kind.file:
        _detail(g, _fileDetail(k.op!, call));
      case _Kind.helper:
        final who = _stringAt(call.input, 'role') ?? _stringAt(call.input, 'task');
        _detail(g, who != null ? cleanActionText(who, _shortItemChars) : null);
      case _Kind.ask:
        _detail(g, _askOutcome(call.output));
      case _Kind.call || _Kind.code:
        break;
    }
  }

  /// An event of the run, as it is emitted: `step.tool-call` / `step.tool-result`, paired by tool
  /// name, first in first out - as the executor pairs them -, and `file.written` while `run_js`
  /// runs. A helper's events come wrapped in
  /// `subagent.event` and are not looked into: the record names the helper; what it did is its
  /// own run's.
  void observe(AgentEvent event) {
    if (event is StepToolCallEvent) {
      _pending.add((name: event.name, input: event.input));
    } else if (event is StepToolResultEvent) {
      final at = _pending.indexWhere((p) => p.name == event.name);
      final input = at >= 0 ? _pending.removeAt(at).input : null;
      add(ToolCall(name: event.name, input: input, output: event.output, ok: event.ok));
    } else if (event is FileWrittenEvent && _pending.any((p) => p.name == _code)) {
      // The files a program wrote while `run_js` ran (a host's tool of that name).
      if (event.path.trim().isNotEmpty) {
        _detail(_group(_code, _Kind.code), cleanActionText(event.path));
      }
    }
  }

  /// The record, "[done: ...]" - null while no call has run.
  String? record() {
    // A call that never got its result: the run stopped while it ran.
    final open = <String, int>{};
    for (final p in _pending) {
      if (p.name.isNotEmpty && !_quiet.contains(p.name)) open[p.name] = (open[p.name] ?? 0) + 1;
    }
    final all = <_Group>[];
    for (final e in _groups.entries) {
      final n = open.remove(e.key) ?? 0;
      all.add(n > 0 ? e.value.withOpen(n) : e.value);
    }
    for (final e in open.entries) {
      all.add(_Group(cleanActionText(e.key), _kindOf(e.key).kind).withOpen(e.value));
    }
    final parts = [
      for (final g in all)
        if (g.calls > 0 || g.details.isNotEmpty) _render(g),
    ];
    if (parts.isEmpty) return null;
    final shown = <String>[];
    for (var i = 0; i < parts.length; i += 1) {
      final left = parts.length - i - 1;
      final next = '$_open${[...shown, parts[i]].join('; ')}${left > 0 ? '; and $left more' : ''}]';
      if (next.length > actionRecordMaxChars) break;
      shown.add(parts[i]);
    }
    if (shown.isEmpty) {
      // One part longer than the whole record: its head, cut to fit.
      final left = parts.length - 1;
      final tail = left > 0 ? '; and $left more' : '';
      shown.add(_clipChars(parts[0], actionRecordMaxChars - _open.length - tail.length - 1));
    }
    final omitted = parts.length - shown.length;
    return '$_open${shown.join('; ')}${omitted > 0 ? '; and $omitted more' : ''}]';
  }
}

/// `createActionRecorder` (the TypeScript name).
ActionRecorder createActionRecorder({ActionFileOp? fileOp}) => ActionRecorder(fileOp: fileOp);

/// Said to the answering stage when calls succeeded and none of them wrote a file (where the run
/// knows its file tools).
const actionNoFile =
    'NO FILE WAS WRITTEN IN THIS RUN. Do not say that a file was created, saved or written.';

/// True when a successful call of [name] may have made a file: a file tool that writes (by
/// [fileOp]), a picture or a sound, a program, a helper.
bool actionMakesFile(String name, ActionFileOp fileOp) =>
    fileOp(name) == 'write' || _media.contains(name) || name == _code || name == _helper;

/// The record a value carries (`actionRecordOf`): a run's result as JSON, or null.
String? actionRecordOf(Object? value) {
  if (value is! Map) return null;
  final record = value['actionRecord'];
  return record is String && _record.hasMatch(record) ? record : null;
}
