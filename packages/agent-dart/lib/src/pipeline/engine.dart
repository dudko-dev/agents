// The pipeline engine (`pipeline/engine.ts`): the JSON definition, its validation, the edge
// conditions and the scheduler. Pure - no agent, no I/O: a node is run by the `runNode` it is
// handed. DETERMINISTIC, as the TypeScript engine by contract: no clock, no randomness, no
// timers; a run depends only on the definition, the input and the runner's answers in the order
// they arrive (and on when `signal` aborts).
//
// The definition is plain JSON (`Map<String, Object?>`), exactly the TypeScript shape - a
// definition may come from someone else, so it is read as untrusted data and validated
// (`validatePipeline`). The same rules, limits, events and texts as the TypeScript engine.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import '../abort.dart';

// ── Bounds ───────────────────────────────────────────────────────────────────

abstract final class PipelineLimits {
  static const maxNodeVisits = 3;
  static const maxRuns = 25;
  static const maxNodeVisitsCeiling = 100;
  static const maxRunsCeiling = 1000;
  static const maxNodes = 200;
  static const maxEdges = 1000;
  static const maxRoutes = 20;
  static const maxPatternLength = 500;
  static const maxPatternProgram = 1000;
  static const conditionInputChars = 50000;
  static const maxRouteReasonChars = 500;
}

// ── What a run hands out ─────────────────────────────────────────────────────

/// A node's input (`PipelineNodeInput`).
class PipelineNodeInput {
  const PipelineNodeInput({
    required this.request,
    required this.from,
    required this.visit,
    this.maxVisits,
    this.closedRoutes,
  });

  /// The original input of the run.
  final String request;

  /// The outputs that activated this visit: `{ nodeId, name?, text }`.
  final List<Map<String, Object?>> from;

  /// 1 for the first visit of this node.
  final int visit;
  final int? maxVisits;

  /// `{ label, to: [names] }` of the routes that can no longer go anywhere.
  final List<Map<String, Object?>>? closedRoutes;
}

/// What a node's runner resolves with (`PipelineNodeOutput`).
class PipelineNodeOutput {
  const PipelineNodeOutput({required this.text, this.usage, this.route, this.reason, this.failed});
  final Object? text;

  /// Token counts (`{ inputTokens, outputTokens, totalTokens, ... }`).
  final Map<String, Object?>? usage;
  final Object? route;
  final Object? reason;

  /// The visit failed, said as a result (with `revise` only; else it fails the run).
  final Object? failed;
}

class PipelineNodeContext {
  const PipelineNodeContext({required this.signal, required this.pipeline, required this.emit});
  final AbortSignal signal;
  final Map<String, Object?> pipeline;

  /// Forward one of the node's own events (a JSON object); the runner adds `nodeId` and `visit`.
  final void Function(Map<String, Object?> event) emit;
}

typedef PipelineNodeRunner =
    Future<PipelineNodeOutput> Function(
      Map<String, Object?> node,
      PipelineNodeInput input,
      PipelineNodeContext ctx,
    );

class PipelineResult {
  const PipelineResult({
    required this.text,
    required this.outputs,
    required this.trace,
    required this.usage,
    this.stoppedBy,
    required this.runs,
  });
  final String text;
  final Map<String, List<Map<String, Object?>>> outputs;
  final List<Map<String, Object?>> trace;
  final Map<String, Object?> usage;

  /// 'maxRuns' | 'maxNodeVisits' | 'aborted'
  final String? stoppedBy;
  final int runs;

  Map<String, Object?> toJson() => {
    'text': text,
    'outputs': outputs,
    'trace': trace,
    'usage': usage,
    'stoppedBy': ?stoppedBy,
    'runs': runs,
  };
}

/// One problem of a definition (`PipelineIssue`).
class PipelineIssue {
  const PipelineIssue(this.code, this.message, {this.nodeId, this.edgeId, this.edgeIndex});
  final String code;
  final String message;
  final String? nodeId;
  final String? edgeId;
  final int? edgeIndex;
  Map<String, Object?> toJson() => {
    'code': code,
    'message': message,
    'nodeId': ?nodeId,
    'edgeId': ?edgeId,
    'edgeIndex': ?edgeIndex,
  };
}

class PipelineValidation {
  const PipelineValidation(this.errors, this.warnings);
  bool get ok => errors.isEmpty;
  final List<PipelineIssue> errors;
  final List<PipelineIssue> warnings;
}

class PipelineValidationError implements Exception {
  PipelineValidationError(this.errors);
  final List<PipelineIssue> errors;
  String get message => 'Invalid pipeline: ${errors.map((e) => e.message).join('; ')}';
  @override
  String toString() => message;
}

class PipelineNodeError implements Exception {
  PipelineNodeError(this.nodeId, this.visit, this.cause);
  final String nodeId;
  final int visit;
  final Object? cause;
  String get message => 'Pipeline node "$nodeId" failed (visit $visit): ${errorMessage(cause)}';
  @override
  String toString() => message;
}

// ── `matches`: a matcher that cannot backtrack ───────────────────────────────
//
// A pattern is NOT run by RegExp: it is compiled to a small program and simulated over the input
// one character at a time, keeping the SET of positions the program can be in (a Pike VM): the
// work is bounded by (input length) x (program size), whatever the pattern. No backreferences, no
// lookaround, no \p{...}.

sealed class _Ast {}

class _Char extends _Ast {
  _Char(this.c);
  final int c;
}

class _Any extends _Ast {}

class _Set extends _Ast {
  _Set(this.r, this.neg);
  final List<int> r;
  final bool neg;
}

class _Assert extends _Ast {
  _Assert(this.k);
  final String k; // 'start' | 'end' | 'word' | 'not-word'
}

class _Cat extends _Ast {
  _Cat(this.items);
  final List<_Ast> items;
}

class _Alt extends _Ast {
  _Alt(this.items);
  final List<_Ast> items;
}

class _Rep extends _Ast {
  _Rep(this.item, this.min, this.max);
  final _Ast item;
  final int min;
  final int? max; // null = infinity
}

class _Inst {
  _Inst(this.op, {this.c = 0, this.r = const [], this.neg = false, this.k = '', this.x = 0});
  final String op; // char | any | set | assert | split | jmp | match
  final int c;
  final List<int> r;
  final bool neg;
  final String k;
  int x;
  int y = 0;
}

const _digit = [0x30, 0x39];
const _word = [0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a];
const _space = [
  0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, //
  0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff,
];
const _maxCodePoint = 0x10ffff;
const _maxRepeat = 1000;

bool _inRanges(List<int> r, int c) {
  for (var i = 0; i < r.length; i += 2) {
    if (c >= r[i] && c <= r[i + 1]) return true;
  }
  return false;
}

List<int> _complement(List<int> r) {
  final pairs = <(int, int)>[for (var i = 0; i < r.length; i += 2) (r[i], r[i + 1])]
    ..sort((a, b) => a.$1 - b.$1);
  final out = <int>[];
  var next = 0;
  for (final (lo, hi) in pairs) {
    if (lo > next) out.addAll([next, lo - 1]);
    if (hi + 1 > next) next = hi + 1;
  }
  if (next <= _maxCodePoint) out.addAll([next, _maxCodePoint]);
  return out;
}

bool _isLineEnd(int c) => c == 0x0a || c == 0x0d || c == 0x2028 || c == 0x2029;
bool _isWordChar(int? c) => c != null && _inRanges(_word, c);
bool _isHex(int? c) =>
    c != null && ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66));
bool _isDigit(int? c) => c != null && c >= 0x30 && c <= 0x39;
bool _isAsciiLetter(int c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
int _cp(String s) => s.runes.first;

class _PatternError implements Exception {
  _PatternError(this.message);
  final String message;
  @override
  String toString() => message;
}

_Ast _parsePattern(String pattern) {
  final src = pattern.runes.toList();
  var i = 0;
  int? peek([int offset = 0]) => i + offset < src.length ? src[i + offset] : null;
  bool isCh(String ch, [int offset = 0]) => peek(offset) == _cp(ch);
  Never fail(String message) => throw _PatternError('$message (at $i)');

  int hex(int digits) {
    var value = 0;
    for (var n = 0; n < digits; n++) {
      if (!_isHex(peek())) fail('a bad hexadecimal escape');
      value = value * 16 + int.parse(String.fromCharCode(src[i++]), radix: 16);
    }
    return value;
  }

  // After the backslash: ({c}) one character, ({r}) ranges, ({k}) an assertion.
  ({int? c, List<int>? r, String? k}) escape(bool inClass) {
    final c = peek();
    if (c == null) fail('a pattern cannot end with a backslash');
    i++;
    final ch = String.fromCharCode(c);
    switch (ch) {
      case 'd':
        return (c: null, r: _digit, k: null);
      case 'D':
        return (c: null, r: _complement(_digit), k: null);
      case 'w':
        return (c: null, r: _word, k: null);
      case 'W':
        return (c: null, r: _complement(_word), k: null);
      case 's':
        return (c: null, r: _space, k: null);
      case 'S':
        return (c: null, r: _complement(_space), k: null);
      case 'b':
        return inClass ? (c: 0x08, r: null, k: null) : (c: null, r: null, k: 'word');
      case 'B':
        if (inClass) fail('\\B is not allowed in a class');
        return (c: null, r: null, k: 'not-word');
      case 'n':
        return (c: 0x0a, r: null, k: null);
      case 'r':
        return (c: 0x0d, r: null, k: null);
      case 't':
        return (c: 0x09, r: null, k: null);
      case 'f':
        return (c: 0x0c, r: null, k: null);
      case 'v':
        return (c: 0x0b, r: null, k: null);
      case '0':
        if (_isDigit(peek())) fail('octal escapes are not supported');
        return (c: 0, r: null, k: null);
      case 'x':
        return (c: hex(2), r: null, k: null);
      case 'u':
        if (!isCh('{')) return (c: hex(4), r: null, k: null);
        i++;
        var value = 0;
        var digits = 0;
        while (_isHex(peek())) {
          value = value * 16 + int.parse(String.fromCharCode(src[i++]), radix: 16);
          digits++;
          if (value > _maxCodePoint) fail('a code point out of range');
        }
        if (digits == 0 || !isCh('}')) fail('a bad \\u{...} escape');
        i++;
        return (c: value, r: null, k: null);
      case 'k':
        fail('backreferences are not supported');
      case 'p':
      case 'P':
        fail('\\p{...} is not supported');
      case 'c':
        fail('\\c control escapes are not supported');
      default:
        if (_isDigit(c)) fail('backreferences are not supported');
        if (_isAsciiLetter(c)) fail('unknown escape \\$ch');
        return (c: c, r: null, k: null);
    }
  }

  _Ast klass() {
    final neg = isCh('^');
    if (neg) i++;
    final r = <int>[];
    for (;;) {
      final c = peek();
      if (c == null) fail('an unterminated class');
      if (isCh(']')) {
        i++;
        break;
      }
      i++;
      int lo;
      if (c == _cp('\\')) {
        final e = escape(true);
        if (e.r != null) {
          r.addAll(e.r!);
          continue;
        }
        lo = e.c!;
      } else {
        lo = c;
      }
      if (isCh('-') && peek(1) != null && !isCh(']', 1)) {
        i++;
        var hi = src[i++];
        if (hi == _cp('\\')) {
          final e = escape(true);
          if (e.c == null) fail('a bad range in a class');
          hi = e.c!;
        }
        if (hi < lo) fail('a range out of order in a class');
        r.addAll([lo, hi]);
      } else {
        r.addAll([lo, lo]);
      }
    }
    return _Set(r, neg);
  }

  // `{n}`, `{n,}`, `{n,m}` at the cursor, or null when the brace is not a quantifier.
  ({int min, int? max})? braces() {
    var j = i + 1;
    int? number() {
      final start = j;
      while (j < src.length && _isDigit(src[j])) {
        j++;
      }
      return j > start ? int.parse(String.fromCharCodes(src.sublist(start, j))) : null;
    }

    final min = number();
    if (min == null) return null;
    int? max = min;
    var infinite = false;
    if (j < src.length && src[j] == _cp(',')) {
      j++;
      max = number();
      if (max == null) infinite = true;
    }
    if (j >= src.length || src[j] != _cp('}')) return null;
    i = j + 1;
    if (!infinite && max! < min) fail('a quantifier out of order');
    if (min > _maxRepeat || (!infinite && max! > _maxRepeat)) {
      fail('a repeat count above $_maxRepeat');
    }
    return (min: min, max: infinite ? null : max);
  }

  late _Ast Function() alternation;

  _Ast atom() {
    final c = src[i++];
    switch (String.fromCharCode(c)) {
      case '(':
        if (isCh('?')) {
          if (isCh(':', 1)) {
            i += 2;
          } else if (isCh('<', 1) && !isCh('=', 2) && !isCh('!', 2)) {
            // A named group: the name is dropped, nothing is captured.
            while (peek() != null && !isCh('>')) {
              i++;
            }
            if (peek() == null) fail('an unterminated group name');
            i++;
          } else {
            fail('lookaround is not supported');
          }
        }
        final inner = alternation();
        if (!isCh(')')) fail('an unterminated group');
        i++;
        return inner;
      case '[':
        return klass();
      case '.':
        return _Any();
      case '^':
        return _Assert('start');
      case r'$':
        return _Assert('end');
      case r'\':
        final e = escape(false);
        if (e.k != null) return _Assert(e.k!);
        return e.r != null ? _Set(e.r!, false) : _Char(e.c!);
      case '*':
      case '+':
      case '?':
        fail('nothing to repeat');
      case '{':
        i--;
        if (braces() != null) fail('nothing to repeat');
        i++;
        return _Char(c);
      default:
        return _Char(c);
    }
  }

  _Ast repetition() {
    var item = atom();
    for (;;) {
      ({int min, int? max})? q;
      if (isCh('*')) {
        q = (min: 0, max: null);
      } else if (isCh('+')) {
        q = (min: 1, max: null);
      } else if (isCh('?')) {
        q = (min: 0, max: 1);
      }
      if (q != null) {
        i++;
      } else if (isCh('{')) {
        q = braces();
      }
      if (q == null) return item;
      if (item is _Assert) fail('nothing to repeat');
      // Lazy (`*?`): the same answer for a yes/no test.
      if (isCh('?')) i++;
      item = _Rep(item, q.min, q.max);
    }
  }

  _Ast sequence() {
    final items = <_Ast>[];
    while (peek() != null && !isCh('|') && !isCh(')')) {
      items.add(repetition());
    }
    return items.length == 1 ? items.first : _Cat(items);
  }

  alternation = () {
    final items = [sequence()];
    while (isCh('|')) {
      i++;
      items.add(sequence());
    }
    return items.length == 1 ? items.first : _Alt(items);
  };

  final ast = alternation();
  if (i < src.length) fail('an unmatched )');
  return ast;
}

List<_Inst> _compileAst(_Ast ast) {
  final prog = <_Inst>[];
  int push(_Inst inst) {
    if (prog.length >= PipelineLimits.maxPatternProgram) {
      throw _PatternError(
        'the pattern is too complex (more than ${PipelineLimits.maxPatternProgram} steps once its repeats are unrolled)',
      );
    }
    prog.add(inst);
    return prog.length - 1;
  }

  void emit(_Ast node) {
    switch (node) {
      case _Char(:final c):
        push(_Inst('char', c: c));
      case _Any():
        push(_Inst('any'));
      case _Set(:final r, :final neg):
        push(_Inst('set', r: r, neg: neg));
      case _Assert(:final k):
        push(_Inst('assert', k: k));
      case _Cat(:final items):
        for (final item in items) {
          emit(item);
        }
      case _Alt(:final items):
        final exits = <_Inst>[];
        for (var index = 0; index < items.length; index++) {
          if (index == items.length - 1) {
            emit(items[index]);
            continue;
          }
          final split = _Inst('split');
          split.x = push(split) + 1;
          emit(items[index]);
          final exit = _Inst('jmp');
          push(exit);
          exits.add(exit);
          split.y = prog.length;
        }
        for (final exit in exits) {
          exit.x = prog.length;
        }
      case _Rep(:final item, :final min, :final max):
        for (var n = 0; n < min; n++) {
          emit(item);
        }
        if (max == null) {
          final split = _Inst('split');
          final at = push(split);
          split.x = at + 1;
          emit(item);
          push(_Inst('jmp', x: at));
          split.y = prog.length;
          return;
        }
        final skips = <_Inst>[];
        for (var n = min; n < max; n++) {
          final split = _Inst('split');
          split.x = push(split) + 1;
          skips.add(split);
          emit(item);
        }
        for (final split in skips) {
          split.y = prog.length;
        }
    }
  }

  emit(ast);
  push(_Inst('match'));
  return prog;
}

const _allowedFlags = 'imsu';

typedef _Matcher = bool Function(String text);

int _single(int c, String mapped) => mapped.runes.length == 1 ? mapped.runes.first : c;
int _lower(int c) => _single(c, String.fromCharCode(c).toLowerCase());
int _upper(int c) => _single(c, String.fromCharCode(c).toUpperCase());

// Throws a _PatternError that says what is wrong with the pattern or the flags.
_Matcher _compileMatcher(Object? pattern, [Object? flags = '']) {
  if (pattern is! String || pattern.isEmpty) throw _PatternError('the pattern is empty');
  if (pattern.length > PipelineLimits.maxPatternLength) {
    throw _PatternError('the pattern is longer than ${PipelineLimits.maxPatternLength} characters');
  }
  if (flags is! String) throw _PatternError('flags must be a string');
  for (final flag in flags.split('')) {
    if (!_allowedFlags.contains(flag)) {
      throw _PatternError('flag "$flag" is not allowed (allowed: $_allowedFlags)');
    }
  }
  if (flags.split('').toSet().length != flags.length) throw _PatternError('a flag is repeated');
  // The subset must also be a regular expression as the language reads it. Never executed.
  try {
    RegExp(
      pattern,
      caseSensitive: !flags.contains('i'),
      multiLine: flags.contains('m'),
      dotAll: flags.contains('s'),
      unicode: flags.contains('u'),
    );
  } on FormatException catch (err) {
    throw _PatternError(err.message);
  }
  final prog = _compileAst(_parsePattern(pattern));
  final ignoreCase = flags.contains('i');
  final multiline = flags.contains('m');
  final dotAll = flags.contains('s');

  return (text) {
    final cut = text.length > PipelineLimits.conditionInputChars
        ? text.substring(0, PipelineLimits.conditionInputChars)
        : text;
    final input = cut.runes.toList();
    final n = input.length;
    final mark = Int32List(prog.length);
    var generation = 0;
    var matched = false;
    final stack = <int>[];
    int? at(int p) => p >= 0 && p < n ? input[p] : null;

    bool holds(String k, int pos) => switch (k) {
      'start' => pos == 0 || (multiline && _isLineEnd(input[pos - 1])),
      'end' => pos == n || (multiline && _isLineEnd(input[pos])),
      'word' => _isWordChar(at(pos - 1)) != _isWordChar(at(pos)),
      _ => _isWordChar(at(pos - 1)) == _isWordChar(at(pos)),
    };

    void add(List<int> list, int start, int pos) {
      stack.add(start);
      while (stack.isNotEmpty) {
        final pc = stack.removeLast();
        if (mark[pc] == generation) continue;
        mark[pc] = generation;
        final inst = prog[pc];
        switch (inst.op) {
          case 'jmp':
            stack.add(inst.x);
          case 'split':
            stack
              ..add(inst.y)
              ..add(inst.x);
          case 'assert':
            if (holds(inst.k, pos)) stack.add(pc + 1);
          case 'match':
            matched = true;
          default:
            list.add(pc);
        }
      }
    }

    var current = <int>[];
    var next = <int>[];
    generation++;
    add(current, 0, 0);
    for (var pos = 0; pos < n && !matched; pos++) {
      final c = input[pos];
      final lo = ignoreCase ? _lower(c) : c;
      final up = ignoreCase ? _upper(c) : c;
      generation++;
      for (final pc in current) {
        final inst = prog[pc];
        var ok = false;
        if (inst.op == 'char') {
          ok =
              inst.c == c || (ignoreCase && (inst.c == lo || inst.c == up || _lower(inst.c) == lo));
        } else if (inst.op == 'any') {
          ok = dotAll || !_isLineEnd(c);
        } else if (inst.op == 'set') {
          final inside =
              _inRanges(inst.r, c) ||
              (ignoreCase && (_inRanges(inst.r, lo) || _inRanges(inst.r, up)));
          ok = inside != inst.neg;
        }
        if (ok) add(next, pc + 1, pos + 1);
      }
      // A match may start at any character.
      add(next, 0, pos + 1);
      current = next;
      next = [];
    }
    return matched;
  };
}

// ── Conditions ───────────────────────────────────────────────────────────────

const _conditionKinds = ['always', 'contains', 'matches', 'route', 'otherwise'];

/// Does a condition hold for a node's output? `otherwise` is not decided here (false). Throws on
/// an invalid pattern - validate first.
bool testPipelineCondition(
  Map<String, Object?>? when,
  ({String text, String? route}) output, [
  bool Function(String text)? matcher,
]) {
  if (when == null || when['kind'] == 'always') return true;
  switch (when['kind']) {
    case 'contains':
      final full = output.text;
      final text = full.length > PipelineLimits.conditionInputChars
          ? full.substring(0, PipelineLimits.conditionInputChars)
          : full;
      final want = '${when['text']}';
      return when['caseSensitive'] == true
          ? text.contains(want)
          : text.toLowerCase().contains(want.toLowerCase());
    case 'matches':
      return (matcher ?? _compileMatcher(when['pattern'], when['flags'] ?? ''))(output.text);
    case 'route':
      return output.route != null && output.route == when['label'];
    default:
      return false;
  }
}

// ── Validation ───────────────────────────────────────────────────────────────

bool _isId(Object? v) => v is String && v.trim().isNotEmpty;

String _edgeIdOf(Object? edge, int index) =>
    edge is Map && _isId(edge['id']) ? edge['id'] as String : 'e$index';

Object? _clone(Object? v) => jsonDecode(jsonEncode(v));

/// A copy of a definition in which every edge has an id (`e0`, `e1`, ... for the ones that had
/// none).
Map<String, Object?> normalizePipeline(Map<String, Object?> definition) {
  final def = (_clone(definition)! as Map).cast<String, Object?>();
  final edges = def['edges'];
  if (edges is List) {
    for (var index = 0; index < edges.length; index++) {
      final edge = edges[index];
      if (edge is Map) edge['id'] = _edgeIdOf(edge, index);
    }
  }
  return def;
}

bool _inRange(Object? v, int max) => v is int && v >= 1 && v <= max;

String _js(Object? v) {
  try {
    return v == null ? 'undefined' : jsonEncode(v);
  } catch (_) {
    return '$v';
  }
}

/// Check a definition. Pure: nothing is run, and a pattern is compiled but never executed.
PipelineValidation validatePipeline(Object? definition) {
  final errors = <PipelineIssue>[];
  final warnings = <PipelineIssue>[];
  void error(String code, String message, {String? nodeId, String? edgeId, int? edgeIndex}) =>
      errors.add(
        PipelineIssue(code, message, nodeId: nodeId, edgeId: edgeId, edgeIndex: edgeIndex),
      );
  PipelineValidation done() => PipelineValidation(errors, warnings);

  if (definition is! Map) {
    error('definition', 'a pipeline definition must be an object');
    return done();
  }
  final def = definition;
  if (def['version'] != 1) {
    error('version', 'unsupported pipeline version ${_js(def['version'])} (expected 1)');
  }
  final nodes = def['nodes'] is List ? def['nodes'] as List : null;
  final edges = def['edges'] is List ? def['edges'] as List : null;
  if (nodes == null || nodes.isEmpty) error('nodes', 'a pipeline needs at least one node');
  if (edges == null) error('edges', '`edges` must be an array');
  if (nodes != null && nodes.length > PipelineLimits.maxNodes) {
    error('nodes', 'more than ${PipelineLimits.maxNodes} nodes');
  }
  if (edges != null && edges.length > PipelineLimits.maxEdges) {
    error('edges', 'more than ${PipelineLimits.maxEdges} edges');
  }

  final ids = <String>{};
  final routesOf = <String, List<String>>{};
  for (var index = 0; index < (nodes?.length ?? 0); index++) {
    final node = nodes![index];
    if (node is! Map || !_isId(node['id'])) {
      error('node.id', 'node #${index + 1} has no id');
      continue;
    }
    final nodeId = node['id'] as String;
    if (ids.contains(nodeId)) {
      error('node.duplicate', 'duplicate node id "$nodeId"', nodeId: nodeId);
      continue;
    }
    ids.add(nodeId);
    final join = node['join'];
    if (node.containsKey('join') && join != null && join != 'all' && join != 'any') {
      error('node.join', 'node "$nodeId": join must be "all" or "any"', nodeId: nodeId);
    }
    final labels = <String>[];
    final routes = node['routes'];
    if (node.containsKey('routes') && routes != null) {
      if (routes is! List || routes.length > PipelineLimits.maxRoutes) {
        error(
          'node.routes',
          'node "$nodeId": routes must be a list of at most ${PipelineLimits.maxRoutes}',
          nodeId: nodeId,
        );
      } else {
        for (final route in routes) {
          if (route is! Map || !_isId(route['label'])) {
            error('node.routes', 'node "$nodeId": a route has no label', nodeId: nodeId);
          } else if (labels.contains(route['label'])) {
            error(
              'node.routes',
              'node "$nodeId": duplicate route "${route['label']}"',
              nodeId: nodeId,
            );
          } else {
            labels.add(route['label'] as String);
          }
        }
      }
    }
    routesOf[nodeId] = labels;
  }

  final entry = def['entry'];
  if (!_isId(entry)) {
    error('entry', 'the pipeline has no entry node');
  } else if (!ids.contains(entry)) {
    error('entry', 'the entry node "$entry" does not exist');
  }

  final out = <String, List<String>>{};
  final edgeIds = <String>{};
  final otherwise = <String>{};
  final routed = <String>{};
  for (var index = 0; index < (edges?.length ?? 0); index++) {
    final edge = edges![index];
    final edgeId = _edgeIdOf(edge, index);
    final label = 'edge "$edgeId"';
    if (edge is! Map) {
      error('edge', '$label is not an object', edgeId: edgeId, edgeIndex: index);
      continue;
    }
    if (edge.containsKey('id') && edge['id'] != null && !_isId(edge['id'])) {
      error('edge.id', '$label has an empty id', edgeId: edgeId, edgeIndex: index);
    }
    if (edgeIds.contains(edgeId)) {
      error('edge.duplicate', 'duplicate edge id "$edgeId"', edgeId: edgeId, edgeIndex: index);
    }
    edgeIds.add(edgeId);
    final from = edge['from'];
    final to = edge['to'];
    final fromOk = _isId(from) && ids.contains(from);
    final toOk = _isId(to) && ids.contains(to);
    if (!fromOk) {
      error(
        'edge.from',
        '$label starts at an unknown node ${_js(from)}',
        edgeId: edgeId,
        edgeIndex: index,
      );
    }
    if (!toOk) {
      error(
        'edge.to',
        '$label leads to an unknown node ${_js(to)}',
        edgeId: edgeId,
        edgeIndex: index,
      );
    }
    if (fromOk && toOk) (out[from as String] ??= []).add(to as String);

    final when = edge['when'];
    if (when == null) continue;
    if (when is! Map || !_conditionKinds.contains(when['kind'])) {
      error('edge.when', '$label has an unknown condition', edgeId: edgeId, edgeIndex: index);
      continue;
    }
    switch (when['kind']) {
      case 'contains':
        final text = when['text'];
        if (text is! String || text.isEmpty) {
          error('edge.when', '$label: "contains" needs a text', edgeId: edgeId, edgeIndex: index);
        }
      case 'matches':
        try {
          _compileMatcher(when['pattern'], when['flags'] ?? '');
        } on _PatternError catch (err) {
          error('edge.pattern', '$label: ${err.message}', edgeId: edgeId, edgeIndex: index);
        }
      case 'route':
        if (fromOk) routed.add(from as String);
        if (!_isId(when['label'])) {
          error('edge.route', '$label: "route" needs a label', edgeId: edgeId, edgeIndex: index);
        } else if (fromOk && !(routesOf[from] ?? const []).contains(when['label'])) {
          error(
            'edge.route',
            '$label: node "$from" has no route "${when['label']}"',
            edgeId: edgeId,
            edgeIndex: index,
            nodeId: from as String,
          );
        }
      case 'otherwise':
        if (fromOk) {
          if (otherwise.contains(from)) {
            error(
              'edge.otherwise',
              'node "$from" has more than one "otherwise" edge',
              edgeId: edgeId,
              edgeIndex: index,
              nodeId: from as String,
            );
          }
          otherwise.add(from as String);
        }
    }
  }

  final limits = def['limits'];
  if (def.containsKey('limits') && limits != null) {
    if (limits is! Map) {
      error('limits', '`limits` must be an object');
    } else {
      final maxNodeVisits = limits['maxNodeVisits'];
      final maxRuns = limits['maxRuns'];
      final onLimit = limits['onLimit'];
      if (maxNodeVisits != null && !_inRange(maxNodeVisits, PipelineLimits.maxNodeVisitsCeiling)) {
        error(
          'limits',
          'limits.maxNodeVisits must be a whole number from 1 to ${PipelineLimits.maxNodeVisitsCeiling}',
        );
      }
      if (maxRuns != null && !_inRange(maxRuns, PipelineLimits.maxRunsCeiling)) {
        error(
          'limits',
          'limits.maxRuns must be a whole number from 1 to ${PipelineLimits.maxRunsCeiling}',
        );
      }
      if (onLimit != null && onLimit != 'continue' && onLimit != 'stop') {
        error('limits', 'limits.onLimit must be "continue" or "stop"');
      }
    }
  }

  // Warnings describe a graph that is at least well-formed.
  if (errors.isNotEmpty || !_isId(entry)) return done();

  final reached = <String>{entry as String};
  final queue = [entry];
  while (queue.isNotEmpty) {
    for (final to in out[queue.removeLast()] ?? const <String>[]) {
      if (reached.add(to)) queue.add(to);
    }
  }
  for (final nodeId in ids) {
    if (!reached.contains(nodeId)) {
      warnings.add(
        PipelineIssue(
          'unreachable',
          'node "$nodeId" cannot be reached from the entry node',
          nodeId: nodeId,
        ),
      );
    }
    if ((routesOf[nodeId] ?? const []).isNotEmpty && !routed.contains(nodeId)) {
      warnings.add(
        PipelineIssue(
          'routes.unused',
          'node "$nodeId" has routes but no edge with a "route" condition',
          nodeId: nodeId,
        ),
      );
    }
  }

  // A cycle is allowed (the caps bound it); say so once, naming one.
  final state = <String, bool>{}; // true = open, false = closed
  final path = <String>[];
  List<String>? findCycle(String nodeId) {
    state[nodeId] = true;
    path.add(nodeId);
    for (final to in out[nodeId] ?? const <String>[]) {
      if (state[to] == true) return [...path.sublist(path.indexOf(to)), to];
      if (!state.containsKey(to)) {
        final found = findCycle(to);
        if (found != null) return found;
      }
    }
    path.removeLast();
    state[nodeId] = false;
    return null;
  }

  final cycle = findCycle(entry);
  if (cycle != null) {
    warnings.add(
      PipelineIssue(
        'cycle',
        'the pipeline has a loop (${cycle.join(' → ')}); limits.maxNodeVisits and limits.maxRuns bound it',
        nodeId: cycle.first,
      ),
    );
  }
  return done();
}

// ── What a node is told, and how it picks a route ────────────────────────────

String _titleOf(String nodeId, Object? name) => name is String && name.isNotEmpty ? name : nodeId;

/// The node's input as the plain text its agent reads (`renderPipelineNodeInput`).
String renderPipelineNodeInput(PipelineNodeInput input) {
  final limits = renderPipelineVisitLimits(
    visit: input.visit,
    maxVisits: input.maxVisits,
    closedRoutes: input.closedRoutes,
  );
  if (input.from.isEmpty && input.visit <= 1 && limits.isEmpty) return input.request;
  final parts = ['Request:\n${input.request}'];
  for (final source in input.from) {
    parts.add('Output of "${_titleOf('${source['nodeId']}', source['name'])}":\n${source['text']}');
  }
  if (limits.isNotEmpty) parts.add(limits);
  return parts.join('\n\n');
}

/// Where a visit stands against the run's limits, in words (`renderPipelineVisitLimits`).
String renderPipelineVisitLimits({
  required int visit,
  int? maxVisits,
  List<Map<String, Object?>>? closedRoutes,
}) {
  final lines = <String>[];
  if (visit > 1) {
    lines.add(
      maxVisits == null
          ? '(This is visit $visit of this step.)'
          : visit >= maxVisits
          ? '(This is visit $visit of this step, of at most $maxVisits: its LAST visit in this run.)'
          : '(This is visit $visit of this step, of at most $maxVisits.)',
    );
  }
  final closed = [
    for (final r in closedRoutes ?? const <Map<String, Object?>>[])
      if (r['label'] is String) r,
  ];
  if (closed.isNotEmpty) {
    lines.add(
      '(Closed routes - where they lead has used all its visits, so taking one stops that way at the limit and the steps after it do not run: ${closed.map((r) {
        final to = (r['to'] as List?) ?? const [];
        return '"${r['label']}"${to.isNotEmpty ? ' (to ${to.join(', ')})' : ''}';
      }).join('; ')}.)',
    );
  }
  return lines.join('\n');
}

const pipelineCheckMaxProblems = 20;
const pipelineCheckMaxProblemChars = 500;

/// The problems a `checkNode` returned, made safe to put in a prompt.
List<String> normalizePipelineProblems(Object? problems) {
  if (problems is! List) return const [];
  final out = <String>[];
  for (final p in problems) {
    if (p is! String) continue;
    var line = p.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (line.length > pipelineCheckMaxProblemChars) {
      line = line.substring(0, pipelineCheckMaxProblemChars);
    }
    if (line.isNotEmpty) out.add(line);
    if (out.length >= pipelineCheckMaxProblems) break;
  }
  return out;
}

String renderPipelineCheckRequest(String request, List<String> problems) =>
    '$request\n\nYour previous answer to this step was CHECKED, and the work is not done - whatever that answer said:\n${problems.map((p) => '- $p').join('\n')}\nDo exactly this work now with your tools (a long file in several smaller writes), check that it is really there, then answer again.';

String withPipelineCheckNote(String text, List<String> problems) => problems.isNotEmpty
    ? '$text\n\n[Checked after this step - NOT done, whatever is said above:\n${problems.map((p) => '- $p').join('\n')}]'
    : text;

const pipelineRouterSystem =
    'You are the Router of one step in a pipeline of agents. The step has answered. Pick the ONE '
    'route label that fits its answer, from the list you are given. You read the decision, you do '
    'not judge the work again: when the answer states its decision with one of the labels (a '
    'closing "Verdict: <label>", say), that label is the route, even where findings it lists as '
    "notes would fit another route's description; the descriptions decide only when the answer "
    'names no label. Answer with a label exactly as it is written in the list, and nothing else. '
    'Where the answer has a `reason` field, say in it, in one short sentence, what in the '
    "step's answer decided the route.";

const _routerHeadChars = 2000;
const _routerTailChars = 6000;

/// The prompt of the small call that picks a route (`renderPipelineRoutePrompt`).
String renderPipelineRoutePrompt(
  Map<String, Object?> node,
  String text, [
  PipelineNodeInput? input,
]) {
  final routes = [
    for (final r in (node['routes'] as List?) ?? const [])
      if (r is Map)
        '- ${r['label']}${r['description'] is String && (r['description'] as String).isNotEmpty ? ': ${r['description']}' : ''}',
  ].join('\n');
  final answer = text.length > _routerHeadChars + _routerTailChars
      ? '${text.substring(0, _routerHeadChars)}\n[...]\n${text.substring(text.length - _routerTailChars)}'
      : text;
  final instructions = node['instructions'];
  return [
    'Step: ${_titleOf('${node['id']}', node['name'])}',
    if (instructions is String && instructions.isNotEmpty) 'Its role:\n$instructions',
    'Routes:\n$routes',
    if (input != null)
      renderPipelineVisitLimits(
        visit: input.visit,
        maxVisits: input.maxVisits,
        closedRoutes: input.closedRoutes,
      ),
    "The step's answer:\n$answer",
    'Which route? Answer with one label from the list.',
  ].where((s) => s.isNotEmpty).join('\n\n');
}

List<String> _labelsOf(Map<String, Object?> node) => [
  for (final r in (node['routes'] as List?) ?? const [])
    if (r is Map && r['label'] is String) r['label'] as String,
];

final _quoteLead = RegExp('^["\'`]+');
final _quoteTail = RegExp('(?<!["\'`.])["\'`.]+\$');

/// The label a router's answer names, or null (`matchPipelineRoute`).
String? matchPipelineRoute(Map<String, Object?> node, Object? answer) {
  final labels = _labelsOf(node);
  var value = answer;
  if (value is String) {
    final text = value.trim();
    if (text.startsWith('{')) {
      try {
        value = jsonDecode(text);
      } catch (_) {
        value = text;
      }
    } else {
      value = text;
    }
  }
  if (value is Map) value = value['route'];
  if (value is! String) return null;
  final wanted = value.trim().replaceAll(_quoteLead, '').replaceAll(_quoteTail, '').toLowerCase();
  for (final label in labels) {
    if (label.toLowerCase() == wanted) return label;
  }
  return null;
}

/// The reason a router's structured answer gives for its route (`pipelineRouteReason`).
String? pipelineRouteReason(Object? answer) {
  var value = answer;
  if (value is String) {
    final text = value.trim();
    if (!text.startsWith('{')) return null;
    try {
      value = jsonDecode(text);
    } catch (_) {
      return null;
    }
  }
  if (value is! Map || value['reason'] is! String) return null;
  final reason = (value['reason'] as String).replaceAll(RegExp(r'\s+'), ' ').trim();
  if (reason.isEmpty) return null;
  return reason.length > PipelineLimits.maxRouteReasonChars
      ? reason.substring(0, PipelineLimits.maxRouteReasonChars)
      : reason;
}

// ── The scheduler ────────────────────────────────────────────────────────────

class PlannedPipelineEdge {
  PlannedPipelineEdge(this.edge, this.matcher);
  final Map<String, Object?> edge;
  final bool Function(String text)? matcher;
}

/// A validated definition, ready to run (`PipelinePlan`).
class PipelinePlan {
  PipelinePlan._({
    required this.definition,
    required this.nodes,
    required this.outgoing,
    required this.maxNodeVisits,
    required this.maxRuns,
    required this.onLimit,
    required this.reaches,
  });

  /// The normalised copy (every edge has an id).
  final Map<String, Object?> definition;
  final Map<String, Map<String, Object?>> nodes;
  final Map<String, List<PlannedPipelineEdge>> outgoing;
  final int maxNodeVisits;
  final int maxRuns;

  /// 'continue' | 'stop'
  final String onLimit;

  /// Can `from` reach `to` along the edges (conditions aside)?
  final bool Function(String from, String to) reaches;
}

/// Validate and compile a definition (`preparePipeline`). Throws [PipelineValidationError].
PipelinePlan preparePipeline(Map<String, Object?> definition) {
  final errors = validatePipeline(definition).errors;
  if (errors.isNotEmpty) throw PipelineValidationError(errors);
  final def = normalizePipeline(definition);
  final nodeList = [for (final n in def['nodes']! as List) (n as Map).cast<String, Object?>()];
  final nodes = {for (final n in nodeList) n['id'] as String: n};
  final outgoing = {for (final n in nodeList) n['id'] as String: <PlannedPipelineEdge>[]};
  for (final e in def['edges']! as List) {
    final edge = (e as Map).cast<String, Object?>();
    final when = edge['when'];
    final matcher = when is Map && when['kind'] == 'matches'
        ? _compileMatcher(when['pattern'], when['flags'] ?? '')
        : null;
    outgoing[edge['from']]?.add(PlannedPipelineEdge(edge, matcher));
  }
  final closure = <String, Set<String>>{};
  Set<String> descendants(String from) => closure.putIfAbsent(from, () {
    final seen = <String>{};
    final queue = [from];
    while (queue.isNotEmpty) {
      for (final p in outgoing[queue.removeLast()] ?? const <PlannedPipelineEdge>[]) {
        final to = p.edge['to'] as String;
        if (seen.add(to)) queue.add(to);
      }
    }
    return seen;
  });
  final limits = def['limits'] is Map ? def['limits'] as Map : const {};
  return PipelinePlan._(
    definition: def,
    nodes: nodes,
    outgoing: outgoing,
    maxNodeVisits: (limits['maxNodeVisits'] as int?) ?? PipelineLimits.maxNodeVisits,
    maxRuns: (limits['maxRuns'] as int?) ?? PipelineLimits.maxRuns,
    onLimit: (limits['onLimit'] as String?) ?? 'continue',
    reaches: (from, to) => descendants(from).contains(to),
  );
}

// What `from` reaches in ONE pass of every loop: along the edges, but never along a loop's way
// back - an edge whose target dominates its source (the loop's head).
bool Function(String from, String to) _passReach(PipelinePlan plan) {
  final entry = plan.definition['entry'] as String;
  final order = [entry];
  final preds = <String, List<String>>{entry: []};
  for (var i = 0; i < order.length; i++) {
    for (final p in plan.outgoing[order[i]] ?? const <PlannedPipelineEdge>[]) {
      final to = p.edge['to'] as String;
      if (!preds.containsKey(to)) {
        preds[to] = [];
        order.add(to);
      }
      preds[to]!.add(order[i]);
    }
  }
  final dom = <String, Set<String>>{
    for (final nodeId in order) nodeId: nodeId == entry ? {entry} : order.toSet(),
  };
  for (var changed = true; changed;) {
    changed = false;
    for (final nodeId in order) {
      if (nodeId == entry) continue;
      final sets = [for (final p in preds[nodeId]!) dom[p]!];
      final next = <String>{nodeId};
      for (final d in sets.first) {
        if (sets.skip(1).every((set) => set.contains(d))) next.add(d);
      }
      if (next.length < dom[nodeId]!.length) {
        dom[nodeId] = next;
        changed = true;
      }
    }
  }
  final closure = <String, Set<String>>{};
  return (from, to) => closure
      .putIfAbsent(from, () {
        final found = <String>{};
        final queue = [from];
        while (queue.isNotEmpty) {
          final at = queue.removeLast();
          for (final p in plan.outgoing[at] ?? const <PlannedPipelineEdge>[]) {
            final next = p.edge['to'] as String;
            if ((dom[at]?.contains(next) ?? false) || found.contains(next)) continue;
            found.add(next);
            queue.add(next);
          }
        }
        return found;
      })
      .contains(to);
}

/// What the reviser sees at a boundary (`PipelineRevisionView`). Copies.
class PipelineRevisionView {
  const PipelineRevisionView({
    required this.version,
    required this.definition,
    required this.wave,
    required this.visits,
    required this.runs,
    required this.pending,
    required this.failed,
    required this.trace,
  });
  final int version;
  final Map<String, Object?> definition;
  final int wave;
  final Map<String, int> visits;
  final int runs;

  /// `{ nodeId, from: [ids] }`
  final List<Map<String, Object?>> pending;

  /// `{ nodeId, visit, error }`
  final List<Map<String, Object?>> failed;
  final List<Map<String, Object?>> trace;
}

/// A revision at a boundary (`PipelineRevision`).
class PipelineRevision {
  const PipelineRevision({this.definition, this.enqueue, this.finish = false, this.reason});
  final Map<String, Object?>? definition;

  /// `{ nodeId, from: [ids] }`
  final List<Map<String, Object?>>? enqueue;
  final bool finish;
  final String? reason;
}

typedef PipelineReviser = FutureOr<PipelineRevision?> Function(PipelineRevisionView view);

class _VisitRecord {
  _VisitRecord(this.nodeId, this.name, this.text, this.wave, this.live);
  final String nodeId;
  final String? name;
  final String text;
  final int wave;
  int live;
}

class _Activation {
  _Activation(this.source, this.record);
  final Map<String, Object?> source;
  final _VisitRecord record;
}

void _addUsage(Map<String, Object?> into, Map<String, Object?>? usage) {
  if (usage == null) return;
  for (final e in usage.entries) {
    final v = e.value;
    if (v is num && v.isFinite) into[e.key] = ((into[e.key] as num?) ?? 0) + v;
  }
}

String? _nameOf(Map<String, Object?> node) =>
    node['name'] is String ? node['name'] as String : null;

/// Run a prepared pipeline once, with [runNode] running every node (`runPipelineGraph`). Events
/// are JSON objects: the `pipeline.*` events and the nodes' own (with `nodeId` and `visit`).
/// [onAbort]: 'reject' (default) or 'resolve'. [start]: `{ nodeId, from? }`.
Future<PipelineResult> runPipelineGraph(
  PipelinePlan prepared,
  PipelineNodeRunner runNode, {
  required String input,
  AbortSignal? signal,
  void Function(Map<String, Object?> event)? onEvent,
  String onAbort = 'reject',
  Map<String, Object?>? start,
  PipelineReviser? revise,
}) async {
  var plan = prepared;
  var definition = prepared.definition;
  var version = 1;
  final stopper = AbortController();
  String? halted; // 'aborted' | 'failed'
  final haltCompleter = Completer<Never>();
  final haltFuture = haltCompleter.future..ignore();
  void halt(Object err) {
    if (!haltCompleter.isCompleted) haltCompleter.completeError(err);
  }

  void emit(Map<String, Object?> event) {
    try {
      onEvent?.call(event);
    } catch (_) {
      // A handler that throws must not break the run.
    }
  }

  final visits = <String, int>{};
  final Map<String, Object?> usage = {'inputTokens': 0, 'outputTokens': 0, 'totalTokens': 0};
  final outputs = <String, List<Map<String, Object?>>>{};
  final trace = <Map<String, Object?>>[];
  final terminals = <_VisitRecord>[];
  final capped = <String>{};
  final lastRecord = <String, ({_VisitRecord record, Map<String, Object?> source})>{};
  var failedNow = <Map<String, Object?>>[];
  var runs = 0;
  var wave = 0;
  final startAt = start?['nodeId'] is String
      ? start!['nodeId'] as String
      : definition['entry'] as String;
  if (!plan.nodes.containsKey(startAt)) {
    throw PipelineValidationError([
      PipelineIssue('start', 'there is no node "$startAt" to start at', nodeId: startAt),
    ]);
  }
  final startFrom = [
    for (final s in (start?['from'] as List?) ?? const [])
      if (s is Map)
        _Activation({
          'nodeId': '${s['nodeId']}',
          if (s['name'] is String) 'name': s['name'],
          'text': s['text'] is String ? s['text'] : '',
        }, _VisitRecord('${s['nodeId']}', null, '', -1, 1)),
  ];
  // Activated nodes that have not started, in the order they were first activated.
  final pending = <String, List<_Activation>>{startAt: startFrom};

  PipelineResult result([String? stoppedBy]) {
    var lastWave = -1;
    for (final t in terminals) {
      if (t.wave > lastWave) lastWave = t.wave;
    }
    final last = terminals.where((t) => t.wave == lastWave).toList();
    final text = last.length == 1
        ? last.first.text
        : last.map((t) => '## ${_titleOf(t.nodeId, t.name)}\n\n${t.text}').join('\n\n');
    return PipelineResult(
      text: text,
      outputs: outputs,
      trace: trace,
      usage: usage,
      stoppedBy: stoppedBy,
      runs: runs,
    );
  }

  void onOuterAbort() {
    if (halted != null) return;
    halted = 'aborted';
    stopper.abort();
    halt(AbortError('Aborted'));
  }

  List<Map<String, Object?>>? closedRoutesOf(Map<String, Object?> node) {
    final closed = <Map<String, Object?>>[];
    bool full(String id) => (visits[id] ?? 0) >= plan.maxNodeVisits || runs >= plan.maxRuns;
    final id = node['id'] as String;
    for (final label in _labelsOf(node)) {
      final to = [
        for (final p in plan.outgoing[id] ?? const <PlannedPipelineEdge>[])
          if (p.edge['when'] is Map &&
              (p.edge['when'] as Map)['kind'] == 'route' &&
              (p.edge['when'] as Map)['label'] == label)
            p.edge['to'] as String,
      ];
      if (to.isNotEmpty && to.every(full)) {
        closed.add({
          'label': label,
          'to': [for (final t in to.toSet()) _titleOf(t, plan.nodes[t]?['name'])],
        });
      }
    }
    return closed.isEmpty ? null : closed;
  }

  Future<void> visit(String nodeId, List<_Activation> activations) async {
    final node = plan.nodes[nodeId]!;
    final number = (visits[nodeId] ?? 0) + 1;
    visits[nodeId] = number;
    runs++;
    final from = [for (final a in activations) a.source['nodeId'] as String];
    emit({'type': 'pipeline.node.started', 'nodeId': nodeId, 'visit': number, 'from': from});

    PipelineNodeOutput output;
    try {
      output = await runNode(
        node,
        PipelineNodeInput(
          request: input,
          from: [for (final a in activations) Map.of(a.source)],
          visit: number,
          maxVisits: plan.maxNodeVisits,
          closedRoutes: closedRoutesOf(node),
        ),
        PipelineNodeContext(
          signal: stopper.signal,
          pipeline: definition,
          emit: (event) {
            if (halted == null) emit({...event, 'nodeId': nodeId, 'visit': number});
          },
        ),
      );
    } catch (err) {
      if (halted != null) return;
      halted = 'failed';
      emit({
        'type': 'pipeline.node.failed',
        'nodeId': nodeId,
        'visit': number,
        'error': errorMessage(err),
      });
      stopper.abort();
      halt(PipelineNodeError(nodeId, number, err));
      return;
    }
    if (halted != null) return;

    final text = output.text is String ? output.text! as String : '';
    final failed = output.failed;
    final failedWith = failed is String && failed.isNotEmpty
        ? (failed.length > 2000 ? failed.substring(0, 2000) : failed)
        : null;
    if (failedWith != null && revise == null) {
      halted = 'failed';
      emit({
        'type': 'pipeline.node.failed',
        'nodeId': nodeId,
        'visit': number,
        'error': failedWith,
      });
      stopper.abort();
      halt(PipelineNodeError(nodeId, number, StateError(failedWith)));
      return;
    }
    if (failedWith != null) {
      _addUsage(usage, output.usage);
      trace.add({
        'type': 'node',
        'nodeId': nodeId,
        'visit': number,
        'wave': wave,
        'from': from,
        'text': text,
        'usage': ?output.usage,
        'failed': failedWith,
      });
      emit({
        'type': 'pipeline.node.finished',
        'nodeId': nodeId,
        'visit': number,
        'text': text,
        'usage': ?output.usage,
        'failed': failedWith,
      });
      failedNow.add({'nodeId': nodeId, 'visit': number, 'error': failedWith});
      lastRecord[nodeId] = (
        record: _VisitRecord(nodeId, _nameOf(node), text, wave, 0),
        source: {
          'nodeId': nodeId,
          'name': ?_nameOf(node),
          'text': text.isNotEmpty ? text : '[failed] $failedWith',
        },
      );
      return;
    }
    final route = output.route is String && _labelsOf(node).contains(output.route)
        ? output.route! as String
        : null;
    final rawReason = output.reason;
    final reason = route != null && rawReason is String && rawReason.trim().isNotEmpty
        ? (rawReason.trim().length > PipelineLimits.maxRouteReasonChars
              ? rawReason.trim().substring(0, PipelineLimits.maxRouteReasonChars)
              : rawReason.trim())
        : null;
    _addUsage(usage, output.usage);
    (outputs[nodeId] ??= []).add({
      'visit': number,
      'text': text,
      'route': ?route,
      'reason': ?reason,
    });
    trace.add({
      'type': 'node',
      'nodeId': nodeId,
      'visit': number,
      'wave': wave,
      'from': from,
      'text': text,
      'route': ?route,
      'reason': ?reason,
      'usage': ?output.usage,
    });
    emit({
      'type': 'pipeline.node.finished',
      'nodeId': nodeId,
      'visit': number,
      'text': text,
      'route': ?route,
      'reason': ?reason,
      'usage': ?output.usage,
    });

    // Every edge whose condition holds fires; `otherwise` only when none of the others did.
    final edges = plan.outgoing[nodeId] ?? const <PlannedPipelineEdge>[];
    final fired = [
      for (final p in edges)
        testPipelineCondition((p.edge['when'] as Map?)?.cast<String, Object?>(), (
          text: text,
          route: route,
        ), p.matcher),
    ];
    final anyFired = fired.any((f) => f);
    final record = _VisitRecord(nodeId, _nameOf(node), text, wave, 0);
    final source = {'nodeId': nodeId, 'name': ?_nameOf(node), 'text': text};
    lastRecord[nodeId] = (record: record, source: source);
    final targets = <String>{};
    for (var index = 0; index < edges.length; index++) {
      final edge = edges[index].edge;
      final when = edge['when'];
      final fires = when is Map && when['kind'] == 'otherwise' ? !anyFired : fired[index];
      final decision = {
        'from': nodeId,
        'to': edge['to'],
        'edgeId': edge['id'],
        'visit': number,
        'fired': fires,
      };
      trace.add({'type': 'edge', ...decision});
      emit({'type': 'pipeline.edge', ...decision});
      final to = edge['to'] as String;
      // Two edges to the same node carry the output once.
      if (!fires || targets.contains(to)) continue;
      targets.add(to);
      (pending[to] ??= []).add(_Activation(Map.of(source), record));
    }
    record.live = targets.length;
    // Terminal: it ran and activated nothing.
    if (record.live == 0) terminals.add(record);
  }

  void drop(String nodeId, List<_Activation> activations, String reason) {
    if (reason != 'removed') capped.add(reason);
    final from = [for (final a in activations) a.source['nodeId']];
    trace.add({'type': 'dropped', 'nodeId': nodeId, 'from': from, 'reason': reason});
    emit({'type': 'pipeline.node.skipped', 'nodeId': nodeId, 'from': from, 'reason': reason});
    for (final a in activations) {
      a.record.live--;
      // The start node's handed-in outputs are not visits of this run: never terminal.
      if (a.record.live == 0 && a.record.wave >= 0) terminals.add(a.record);
    }
  }

  // join 'all': wait while another pending node can still reach this one through the graph.
  bool deferred(String nodeId, List<String> all, [bool Function(String, String)? reaches]) {
    final r = reaches ?? plan.reaches;
    return (plan.nodes[nodeId]?['join'] ?? 'all') == 'all' &&
        all.any((other) => other != nodeId && r(other, nodeId));
  }

  bool Function(String, String)? inPass;

  Future<void> boundary() async {
    final failed = failedNow;
    failedNow = [];
    final reviser = revise;
    if (reviser == null) return;
    final view = PipelineRevisionView(
      version: version,
      definition: (_clone(definition)! as Map).cast<String, Object?>(),
      wave: wave,
      visits: Map.of(visits),
      runs: runs,
      pending: [
        for (final e in pending.entries)
          {
            'nodeId': e.key,
            'from': [for (final a in e.value) a.source['nodeId']],
          },
      ],
      failed: [for (final f in failed) Map.of(f)],
      trace: [for (final t in _clone(trace)! as List) (t as Map).cast<String, Object?>()],
    );
    final revision = await Future.any<PipelineRevision?>([
      Future.sync(() => reviser(view)),
      haltFuture,
    ]);
    if (halted != null) return;
    if (revision == null ||
        (revision.definition == null && (revision.enqueue?.isEmpty ?? true) && !revision.finish)) {
      if (failed.isNotEmpty) {
        final first = failed.first;
        emit({
          'type': 'pipeline.node.failed',
          'nodeId': first['nodeId'],
          'visit': first['visit'],
          'error': first['error'],
        });
        halted = 'failed';
        stopper.abort();
        halt(
          PipelineNodeError(
            first['nodeId']! as String,
            first['visit']! as int,
            StateError('${first['error']}'),
          ),
        );
      }
      return;
    }
    final r = revision.reason?.trim();
    final reason = r != null && r.isNotEmpty
        ? (r.length > PipelineLimits.maxRouteReasonChars
              ? r.substring(0, PipelineLimits.maxRouteReasonChars)
              : r)
        : null;
    if (revision.definition != null) {
      plan = preparePipeline(revision.definition!);
      definition = plan.definition;
      inPass = null;
      version += 1;
      trace.add({'type': 'revised', 'version': version, 'wave': wave, 'reason': ?reason});
      emit({
        'type': 'pipeline.revised',
        'version': version,
        'definition': _clone(definition),
        'reason': ?reason,
      });
      for (final nodeId in pending.keys.toList()) {
        if (plan.nodes.containsKey(nodeId)) continue;
        final activations = pending.remove(nodeId)!;
        drop(nodeId, activations, 'removed');
      }
    }
    if (revision.finish) {
      for (final nodeId in pending.keys.toList()) {
        drop(nodeId, pending.remove(nodeId)!, 'removed');
      }
      return;
    }
    for (final item in revision.enqueue ?? const <Map<String, Object?>>[]) {
      final target = item['nodeId'];
      if (target is! String || !plan.nodes.containsKey(target)) continue;
      for (final fromId in (item['from'] as List?) ?? const []) {
        final last = lastRecord[fromId];
        if (last == null) continue;
        terminals.remove(last.record);
        last.record.live += 1;
        final waiting = pending[target] ?? [];
        if (waiting.any((a) => a.source['nodeId'] == fromId)) {
          last.record.live -= 1;
          if (last.record.live == 0) terminals.add(last.record);
          continue;
        }
        waiting.add(_Activation(Map.of(last.source), last.record));
        pending[target] = waiting;
      }
    }
  }

  final name = definition['name'];
  emit({'type': 'pipeline.started', if (name is String && name.isNotEmpty) 'pipeline': name});
  final removeAbort = signal?.addListener(onOuterAbort);
  try {
    var settled = false;
    for (;;) {
      if (halted != null) break;
      if (revise != null && settled) {
        settled = false;
        await boundary();
        if (halted != null) break;
      }
      if (pending.isEmpty) break;
      final waiting = pending.keys.toList();
      var ready = [
        for (final id in waiting)
          if (!deferred(id, waiting)) id,
      ];
      if (ready.isEmpty) {
        final reaches = inPass ??= _passReach(plan);
        ready = [
          for (final id in waiting)
            if (!deferred(id, waiting, reaches)) id,
        ];
      }
      if (ready.isEmpty) ready = waiting;
      String? capOf(String nodeId) => (visits[nodeId] ?? 0) >= plan.maxNodeVisits
          ? 'maxNodeVisits'
          : runs >= plan.maxRuns
          ? 'maxRuns'
          : null;
      final cause = plan.onLimit == 'stop'
          ? ready.map(capOf).firstWhere((c) => c != null, orElse: () => null)
          : null;
      if (cause != null) {
        for (final nodeId in pending.keys.toList()) {
          drop(nodeId, pending.remove(nodeId)!, capOf(nodeId) ?? cause);
        }
        break;
      }
      final starting = <Future<void>>[];
      for (final nodeId in ready) {
        final activations = pending.remove(nodeId)!;
        if ((visits[nodeId] ?? 0) >= plan.maxNodeVisits) {
          drop(nodeId, activations, 'maxNodeVisits');
        } else if (runs >= plan.maxRuns) {
          drop(nodeId, activations, 'maxRuns');
        } else {
          starting.add(visit(nodeId, activations));
        }
      }
      if (starting.isEmpty) continue;
      await Future.any<Object?>([Future.wait(starting), haltFuture]);
      wave++;
      settled = true;
    }
    if (halted != null) await haltFuture;
  } catch (err) {
    if (halted != 'aborted') rethrow;
    emit({'type': 'pipeline.finished', 'stoppedBy': 'aborted', 'runs': runs});
    if (onAbort == 'reject') rethrow;
    return result('aborted');
  } finally {
    removeAbort?.call();
  }
  final stoppedBy = capped.contains('maxRuns')
      ? 'maxRuns'
      : capped.contains('maxNodeVisits')
      ? 'maxNodeVisits'
      : null;
  emit({'type': 'pipeline.finished', 'stoppedBy': ?stoppedBy, 'runs': runs});
  return result(stoppedBy);
}
