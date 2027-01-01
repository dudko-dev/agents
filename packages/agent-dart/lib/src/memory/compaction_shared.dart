// The parts of context compaction that call no model themselves (`memory/compaction-shared.ts`):
// whether a summary call may ask for no thinking, how often it is tried and with what cap, the
// text that stands in when no summary can be had, and the threshold that leaves room for the
// answer of the next call. Kept in step with the TypeScript file, rule for rule.

import 'dart:math' as math;

import '../llm/model.dart';

// ── the summary call ────────────────────────────────────────────────────────

// Providers that turn `reasoning: 'none'` into something their model accepts (off, or its lowest
// level). An OpenAI-compatible server is not sent the word by its provider; a host's own model
// may refuse it.
final _takesNone = RegExp(
  r'^(?:anthropic|openai|azure|google|vertex|bedrock|amazon-bedrock|xai|deepseek|gateway)(?:\.|$)',
);

/// Whether `reasoning: 'none'` can be sent to a model that reasons (never to one that does not:
/// OpenAI refuses it there). A model named by id is the gateway's.
bool takesNoThinking(Object? model) {
  if (model is String) return true;
  return model is LanguageModel && _takesNone.hasMatch(model.provider);
}

final _thoughts = RegExp(r'<think(?:ing)?>[\s\S]*?(?:</think(?:ing)?>|$)', caseSensitive: false);
final _unopenedThoughts = RegExp(r'^[\s\S]*</think(?:ing)?>', caseSensitive: false);

/// The summary in a model's answer, or '' when there is none. A local reasoning model writes its
/// thoughts inline: cut off by the cap, they are all there is.
String summaryText(String? raw) =>
    (raw ?? '').replaceAll(_thoughts, '').replaceFirst(_unopenedThoughts, '').trim();

/// One attempt at a summary, as `writeSummary` asks for it.
class SummaryCall {
  const SummaryCall({this.maxTokens, required this.noThinking});

  /// The output cap of this attempt; null = none.
  final int? maxTokens;

  /// Ask the model not to think (`reasoning: 'none'`).
  final bool noThinking;
}

class SummaryAnswer {
  const SummaryAnswer({required this.text, this.cut = false, this.reasoned = false});
  final String text;

  /// Cut off by the cap (`finishReason: 'length'`).
  final bool cut;

  /// Its usage or content shows that the model reasoned.
  final bool reasoned;
}

int? _positive(int? v) => v != null && v > 0 ? v : null;

/// One summary, in at most two calls. The second is made only when it can do better: without the
/// default cap that left the first one empty, or - after a failure - without the default cap and
/// the no-thinking option, either of which the server may have refused. No `text` and not
/// `stopped`: there is no summary to be had.
///
/// [reasons]: the model is known to reason. [summaryMaxTokens]: the host's cap, never lifted
/// (0 = none). [defaultMaxTokens]: the cap for a model that does not reason, when nothing else
/// caps, lifted for the retry. [thinkingMaxTokens]: the cap for one that does (0 / null = none).
/// [stopped]: a stop by the person, nothing is tried again. [isFinal]: a failure that is not
/// tried again. [onReasoned]: the call showed that the model reasons.
Future<({String? text, bool stopped})> writeSummary({
  required Object? model,
  required bool reasons,
  int? summaryMaxTokens,
  int? defaultMaxTokens,
  int? thinkingMaxTokens,
  required Future<SummaryAnswer> Function(SummaryCall call) call,
  required bool Function() stopped,
  bool Function(Object error)? isFinal,
  void Function()? onReasoned,
}) async {
  var thinks = reasons;
  var noThinking = thinks && takesNoThinking(model);
  int? capOf(bool retry) {
    final own = thinks
        ? _positive(thinkingMaxTokens)
        : retry
        ? null
        : _positive(defaultMaxTokens);
    final host = _positive(summaryMaxTokens);
    return own != null && host != null ? math.min(own, host) : (own ?? host);
  }

  var retry = false;
  for (var attempt = 0; attempt < 2; attempt += 1) {
    if (stopped()) return (text: null, stopped: true);
    final maxTokens = capOf(retry);
    try {
      final answer = await call(SummaryCall(maxTokens: maxTokens, noThinking: noThinking));
      final text = summaryText(answer.text);
      final thought = answer.reasoned || (answer.cut && text.isEmpty);
      if (thought) {
        thinks = true;
        onReasoned?.call();
      }
      if (text.isNotEmpty) return (text: text, stopped: false);
      final quieter = thinks && takesNoThinking(model);
      if (capOf(true) == maxTokens && quieter == noThinking) break;
      noThinking = quieter;
    } catch (err) {
      if (stopped()) return (text: null, stopped: true);
      if (isFinal?.call(err) ?? false) break;
      noThinking = false;
    }
    retry = true;
  }
  return (text: null, stopped: false);
}

// ── no summary to be had ────────────────────────────────────────────────────

/// How a fallback says what it is, in the conversation itself.
const fallbackSummaryNote =
    '(Older messages were shortened without a summary, because none could be written: what '
    'follows is cut from them.)';

// About half the room in tokens, as characters: a few exchanges at least, a page and a half at
// most (what a written summary takes).
const _fallbackMinChars = 800;
const _fallbackMaxChars = 4000;

String _headOf(String text, int max) {
  if (text.length <= max) return text;
  // Never half of a surrogate pair.
  final last = text.codeUnitAt(max - 2);
  return '${text.substring(0, last >= 0xd800 && last <= 0xdbff ? max - 2 : max - 1)}…';
}

final _actionRecord = RegExp(r'\n?\[done: [^\]\n]*\]');
final _spaces = RegExp(r'\s+');

// The runner's records are carried after the summary whole (`carriedActionRecords`); here a
// message is one line.
String _oneLine(String text) => text.replaceAll(_actionRecord, '').replaceAll(_spaces, ' ').trim();

// A link, an e-mail address, a path, a file name, a ticket-like id.
final _name = RegExp(
  r'^(?:https?://.+|[^@]+@[\w-]+(?:\.[\w-]+)+|[\w.@~-]*/[\w./@~-]+|[\w-]+(?:\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{1,4}|[A-Z][A-Z0-9]*-\d+|#\d+)$',
);
final _wordBreak = RegExp(r'''[\s"'`()\[\]{}<>,;|]+''');
final _wordEdges = RegExp(r'^[*_-]+|[*_.:!?-]+$');

// Word by word (a pattern run over a whole long message can take quadratic time).
String _namesIn(List<String> lines, int max) {
  final found = <String>{};
  var used = 0;
  for (var i = lines.length - 1; i >= 0; i -= 1) {
    for (final word in lines[i].split(_wordBreak)) {
      if (word.length < 2 || word.length > 200) continue;
      final name = word.replaceAll(_wordEdges, '');
      if (!_name.hasMatch(name) || found.contains(name) || used + name.length + 2 > max) continue;
      found.add(name);
      used += name.length + 2;
    }
  }
  return found.join(', ');
}

/// The text that stands in for messages (or steps) no summary could be written of: deterministic,
/// within a fixed budget, saying what it is. It keeps an earlier summary - or, without one, the
/// first request -, the names, paths and links, and the latest lines.
String fallbackSummary(List<String> lines, {String? first, String? earlier, int? roomTokens}) {
  final budget = math.min(
    _fallbackMaxChars,
    math.max(_fallbackMinChars, roomTokens ?? _fallbackMaxChars),
  );
  final out = <String>[fallbackSummaryNote];
  final before = _oneLine((earlier ?? '').split(fallbackSummaryNote).join(''));
  if (before.isNotEmpty) {
    out.add('Before these: ${_headOf(before, (budget * 0.4).floor())}');
  } else if (first != null && first.isNotEmpty) {
    out.add('First request: ${_headOf(_oneLine(first), (budget * 0.2).floor())}');
  }
  final names = _namesIn(lines, (budget * 0.15).floor());
  if (names.isNotEmpty) out.add('Names, paths and links: $names');
  var room = budget - out.join('\n').length;
  // A quarter of the budget a line: the latest one always fits after what stands above.
  final each = math.max(160, budget ~/ 4);
  final latest = <String>[];
  for (var i = lines.length - 1; i >= 0; i -= 1) {
    final line = _headOf(_oneLine(lines[i]), each);
    if (line.isEmpty) continue;
    if (line.length + 1 > room) break;
    latest.insert(0, line);
    room -= line.length + 1;
  }
  if (latest.isNotEmpty) out.addAll(['The latest of them:', ...latest]);
  return out.join('\n');
}

// ── room for the answer ─────────────────────────────────────────────────────

// What thinking may add to one call, by level: within what the providers spend (Anthropic's
// budget starts at 1024, Gemini's goes to 32k). No level said = their usual medium.
const _thinkingTokens = {
  'none': 0,
  'minimal': 1024,
  'low': 2048,
  'medium': 8192,
  'high': 16384,
  'xhigh': 24576,
  'max': 32768,
};

int thinkingTokens(String? level, [int? budgetTokens]) => level == 'none'
    ? 0
    : (_positive(budgetTokens) ?? _thinkingTokens[level] ?? _thinkingTokens['medium']!);

// Always left for the next answer: a few paragraphs.
const _minReserveTokens = 1024;

/// The automatic threshold: the share of the window, and never so close to its end that the next
/// answer ([reserveTokens]) has no room - at most half the window is kept for it.
int thresholdWithReserve(int thresholdTokens, int windowTokens, int reserveTokens) => math.min(
  thresholdTokens,
  windowTokens - math.min(windowTokens ~/ 2, math.max(_minReserveTokens, reserveTokens)),
);

/// The threshold a paid summary aims under: the one that leaves room for the answer, where a fold
/// can get there - what it leaves as it is ([staysTokens]) fits under it and what it folds
/// ([foldTokens]) is more than the summary that replaces it may take. Elsewhere the share of the
/// window decides alone: a call made for the reserve would be paid again and again, to no end.
int reachableThreshold(
  int thresholdTokens,
  int shareTokens,
  int staysTokens,
  int foldTokens,
  int summaryTokens,
) => staysTokens <= thresholdTokens && foldTokens > summaryTokens ? thresholdTokens : shareTokens;
