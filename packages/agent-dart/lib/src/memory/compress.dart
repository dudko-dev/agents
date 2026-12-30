// Context compaction (`memory/compress.ts`): long transcripts and long runs are folded into a
// summary - the oldest material summarised by a model, the most recent kept verbatim - and the
// token estimate everything is judged by, calibrated HIGH on Claude's tokenizer (1.1-1.4x the
// real count, never below it): a deliberate copy of the TypeScript cores' `estimateTokens`.

import '../abort.dart';
import '../llm/generate.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../thinking.dart';
import '../util.dart';
import 'action_record.dart';
import 'compaction_shared.dart';
import 'store.dart';

class CompactionConfig {
  const CompactionConfig({
    this.auto,
    this.contextWindowTokens,
    this.thresholdTokens,
    this.thresholdRatio,
    this.keepRecentTurns,
    this.keepRecentSteps,
    this.summaryMaxTokens,
    this.maxToolOutputChars,
    this.clearToolResultsAfterTokens,
    this.keepToolResults,
    this.model,
  });

  /// Compact automatically before planning and between steps (default true).
  final bool? auto;

  /// The model's context window, in tokens (default 128 000).
  final int? contextWindowTokens;

  /// Compact past this many estimated tokens of the whole context. Default: [thresholdRatio] of
  /// the window, or less where the next answer would not fit after it
  /// (`compactionThresholdTokens`).
  final int? thresholdTokens;

  /// The threshold as a share of the window, 0 < ratio <= 1 (default 0.85).
  final double? thresholdRatio;
  final int? keepRecentTurns;
  final int? keepRecentSteps;

  /// Output cap of a summary call (default: a share of the window; none for a model that reasons,
  /// whose thoughts count against it).
  final int? summaryMaxTokens;

  /// Cap on ONE tool result as the model sees it, in chars (default 20 000; 0 = no cap).
  final int? maxToolOutputChars;

  /// Inside one step's tool loop: clear the oldest results past this (default: a quarter of the
  /// window; 0 = never).
  final int? clearToolResultsAfterTokens;
  final int? keepToolResults;

  /// The model that writes the summaries (default: the synthesizer's).
  final LanguageModel? model;
}

class ResolvedCompaction {
  const ResolvedCompaction({
    required this.auto,
    required this.contextWindowTokens,
    required this.thresholdTokens,
    required this.thresholdRatio,
    required this.keepRecentTurns,
    required this.keepRecentSteps,
    required this.summaryMaxTokens,
    required this.maxToolOutputChars,
    required this.clearToolResultsAfterTokens,
    required this.keepToolResults,
  });
  final bool auto;
  final int contextWindowTokens;
  final int thresholdTokens;
  final double thresholdRatio;
  final int keepRecentTurns;
  final int keepRecentSteps;
  final int summaryMaxTokens;
  final int maxToolOutputChars;
  final int clearToolResultsAfterTokens;
  final int keepToolResults;
}

/// Compaction starts at this share of the window unless configured.
const defaultCompactionThresholdRatio = 0.85;

ResolvedCompaction resolveCompaction(CompactionConfig? c) {
  final window = c?.contextWindowTokens ?? 128000;
  final r = c?.thresholdRatio;
  final ratio = r != null && r > 0 && r <= 1 ? r : defaultCompactionThresholdRatio;
  return ResolvedCompaction(
    auto: c?.auto ?? true,
    contextWindowTokens: window,
    thresholdTokens: c?.thresholdTokens ?? (window * ratio).floor(),
    thresholdRatio: ratio,
    keepRecentTurns: c?.keepRecentTurns ?? 4,
    keepRecentSteps: c?.keepRecentSteps ?? 3,
    summaryMaxTokens: c?.summaryMaxTokens ?? 1024,
    maxToolOutputChars: c?.maxToolOutputChars ?? 20000,
    clearToolResultsAfterTokens: c?.clearToolResultsAfterTokens ?? window ~/ 4,
    keepToolResults: c?.keepToolResults ?? 3,
  );
}

bool _isWide(int c) =>
    (c >= 0x3040 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xd800 && c <= 0xdfff);

/// Cheap, provider-independent token estimate by kind of character (letters ~2.5 a token,
/// digits and punctuation ~1, a space a quarter, a newline one, other scripts two characters,
/// CJK and emoji one), times 1.1. Errs high ON PURPOSE. UTF-16 code units, as in JavaScript.
int estimateTokens(String? text) {
  final s = text ?? '';
  var letters = 0, digits = 0, spaces = 0, newlines = 0, punct = 0, other = 0, wide = 0;
  for (final c in s.codeUnits) {
    if (c < 128) {
      if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) {
        letters += 1;
      } else if (c >= 48 && c <= 57) {
        digits += 1;
      } else if (c == 32 || c == 9) {
        spaces += 1;
      } else if (c == 10) {
        newlines += 1;
      } else {
        punct += 1;
      }
    } else if (_isWide(c)) {
      wide += 1;
    } else {
      other += 1;
    }
  }
  final thousandths =
      440 * letters +
      1100 * digits +
      1210 * punct +
      275 * spaces +
      1100 * newlines +
      550 * other +
      1100 * wide;
  return (thousandths + 999) ~/ 1000;
}

/// The estimate of a transcript (`estimateMessagesTokens`).
int estimateMessagesTokens(List<StoredMessage> msgs) =>
    msgs.fold(0, (n, m) => n + estimateTokens('${m.role}: ${m.content}\n'));

String _newestWithin(List<String> lines, int? maxTokens) {
  if (maxTokens == null) {
    final all = lines.join('\n');
    return all.length > 48000 ? all.substring(all.length - 48000) : all;
  }
  final kept = <String>[];
  var used = 0;
  for (var i = lines.length - 1; i >= 0; i -= 1) {
    final t = estimateTokens(lines[i]) + 1;
    if (used + t > maxTokens) {
      if (kept.isEmpty) {
        final n = (maxTokens < 1 ? 1 : maxTokens) * 2;
        kept.add(lines[i].length > n ? lines[i].substring(lines[i].length - n) : lines[i]);
      }
      break;
    }
    kept.insert(0, lines[i]);
    used += t;
  }
  return kept.join('\n');
}

class CompressOptions {
  const CompressOptions({
    this.maxChars,
    this.thresholdTokens,
    this.keepRecent,
    this.summaryMaxTokens,
    this.defaultMaxTokens,
    this.thinkingMaxTokens,
    this.reasons = false,
    this.onReasoned,
    this.skipModel = false,
    this.onSummaryFailed,
    this.onFallback,
    this.maxInputTokens,
    this.force = false,
    this.timeoutMs,
    this.abortSignal,
    this.onUsage,
  });
  final int? maxChars;
  final int? thresholdTokens;
  final int? keepRecent;

  /// Output cap of the summary call, never lifted (0 = none; default 400, or 600 for steps).
  final int? summaryMaxTokens;

  /// The cap when [summaryMaxTokens] sets none: lifted to try an empty answer once more.
  final int? defaultMaxTokens;

  /// The cap for a model that reasons (default none: its thoughts count against it).
  final int? thinkingMaxTokens;

  /// The model is known to reason although its id does not say so.
  final bool reasons;

  /// A summary call showed that the model reasons.
  final void Function()? onReasoned;

  /// Do not ask the model (it wrote no summary a moment ago): the fallback alone.
  final bool skipModel;

  /// The model wrote no summary (not called for a stop).
  final void Function()? onSummaryFailed;

  /// The older part was shortened without a summary ([fallbackSummary]). What comes back then is
  /// for sending, not for storing: a later attempt wants the whole of it.
  final void Function()? onFallback;
  final int? maxInputTokens;
  final bool force;
  final int? timeoutMs;
  final AbortSignal? abortSignal;
  final void Function(Usage usage)? onUsage;
}

const _summarySystem =
    'Summarize the following conversation into a compact set of durable facts, decisions, '
    'identifiers, open tasks and user preferences. Keep names, numbers and IDs verbatim. '
    'A "[done: ...]" line is the agent\'s own record of what that turn actually did (tools called '
    'and how they ended, files written or deleted, media made and whether reference pictures were '
    'used): keep those facts, paths verbatim, over anything an answer said about that turn. '
    'Output plain text only.';

const _summaryHead = 'Summary of earlier conversation:\n';

// The summary of `prompt`, at most two calls of the model (`writeSummary`). No text and not
// `stopped`: the model wrote none.
Future<({String? text, bool stopped})> _summarise(
  LanguageModel model,
  String system,
  String prompt,
  CompressOptions opts,
  int defaultCap,
) async {
  AbortSignal? deadline;
  bool stopped() => opts.abortSignal?.aborted ?? false;
  if (opts.skipModel) return (text: null, stopped: stopped());
  final written = await writeSummary(
    model: model,
    reasons: opts.reasons || reasonsByDefault(model),
    summaryMaxTokens: opts.summaryMaxTokens,
    defaultMaxTokens: opts.defaultMaxTokens ?? (opts.summaryMaxTokens == null ? defaultCap : 0),
    thinkingMaxTokens: opts.thinkingMaxTokens,
    call: (c) async {
      final bound = scopedTimeout(opts.abortSignal, opts.timeoutMs);
      deadline = bound.signal;
      try {
        final result = await generate(
          model,
          GenerateOptions(
            system: system,
            prompt: prompt,
            reasoning: c.noThinking ? 'none' : null,
            maxOutputTokens: c.maxTokens,
            abortSignal: bound.signal,
          ),
        );
        opts.onUsage?.call(result.usage);
        return SummaryAnswer(
          text: result.text,
          cut: result.finishReason == 'length',
          reasoned: result.usage.reasoningTokens > 0 || result.reasoning.isNotEmpty,
        );
      } finally {
        bound.done();
      }
    },
    stopped: stopped,
    // Out of time: a second call would take as long again.
    isFinal: (_) => deadline?.aborted ?? false,
    onReasoned: opts.onReasoned,
  );
  if (written.text == null && !written.stopped) opts.onSummaryFailed?.call();
  return written;
}

/// Summarise everything except the last `keepRecent` messages into one system message once the
/// transcript is too long. When the model writes no summary and the transcript is over
/// `thresholdTokens`, the older part is shortened without one (`onFallback`); a forced call, a
/// stop and the chars threshold leave it as it is. Returns the same list when nothing is done;
/// never throws.
Future<List<StoredMessage>> compressHistory(
  List<StoredMessage> messages,
  LanguageModel model, [
  CompressOptions opts = const CompressOptions(),
]) async {
  final keepRecent = opts.keepRecent ?? 6;
  if (messages.length <= keepRecent + 1) return messages;
  if (!opts.force) {
    if (opts.thresholdTokens != null) {
      if (opts.thresholdTokens! <= 0 || estimateMessagesTokens(messages) <= opts.thresholdTokens!) {
        return messages;
      }
    } else {
      final maxChars = opts.maxChars ?? 12000;
      final chars = messages.fold(0, (n, m) => n + m.content.length);
      if (maxChars <= 0 || chars <= maxChars) return messages;
    }
  }
  final head = messages.sublist(0, messages.length - keepRecent);
  final tail = messages.sublist(messages.length - keepRecent);
  final transcript = _newestWithin([
    for (final m in head) '${m.role}: ${m.content}',
  ], opts.maxInputTokens);
  try {
    final written = await _summarise(model, _summarySystem, transcript, opts, 400);
    var body = written.text;
    if (body == null) {
      if (written.stopped || opts.force || opts.thresholdTokens == null) return messages;
      final earlier = head.first.content.startsWith(_summaryHead) ? head.first : null;
      final rest = earlier == null ? head : head.sublist(1);
      body = fallbackSummary(
        [for (final m in rest) '${m.role}: ${m.content}'],
        first: rest.where((m) => m.role == 'user').firstOrNull?.content,
        earlier: earlier?.content.substring(_summaryHead.length),
        roomTokens: opts.thresholdTokens,
      );
    }
    final out = [
      StoredMessage(
        role: 'system',
        // The model's summary may drop or bend the runner's records of the turns it folds in:
        // the newest are kept after it as they are (a look-alike it wrote is made harmless).
        content:
            '$_summaryHead${neutralizeActionRecords(body)}${carriedActionRecords(head.map((m) => m.content))}',
        ts: head.first.ts,
      ),
      ...tail,
    ];
    if (written.text == null) {
      if (estimateMessagesTokens(out) >= estimateMessagesTokens(messages)) return messages;
      opts.onFallback?.call();
    }
    return out;
  } catch (_) {
    return messages;
  }
}

const _traceSystem =
    'Summarize these completed agent steps into a compact progress note: what was done, '
    'what was found (keep names, numbers and IDs verbatim) and what failed. Plain text only.';

final _stepsHead = RegExp(r'^Summary of \d+ earlier step\(s\): ');

/// Fold the oldest entries of a run's step log into one summary entry (`compactSteps`). Without a
/// summary from the model the older entries are shortened as [compressHistory] shortens a
/// transcript.
Future<List<String>> compactSteps(
  List<String> done,
  LanguageModel model,
  int thresholdTokens, [
  CompressOptions opts = const CompressOptions(),
]) async {
  final keepRecent = opts.keepRecent ?? 3;
  if (done.length <= keepRecent + 1) return done;
  if (!opts.force && estimateTokens(done.join('\n')) <= thresholdTokens) return done;
  final head = done.sublist(0, done.length - keepRecent);
  try {
    final written = await _summarise(
      model,
      _traceSystem,
      _newestWithin([
        for (var i = 0; i < head.length; i += 1) '${i + 1}. ${head[i]}',
      ], opts.maxInputTokens ?? 1000000000),
      opts,
      600,
    );
    var body = written.text;
    if (body == null) {
      if (written.stopped || opts.force) return done;
      final earlier = _stepsHead.hasMatch(head.first) ? head.first : null;
      body = fallbackSummary(
        earlier == null ? head : head.sublist(1),
        earlier: earlier?.replaceFirst(_stepsHead, ''),
        roomTokens: thresholdTokens,
      );
    }
    final out = ['Summary of ${head.length} earlier step(s): $body', ...done.sublist(head.length)];
    if (written.text == null) {
      if (estimateTokens(out.join('\n')) >= estimateTokens(done.join('\n'))) return done;
      opts.onFallback?.call();
    }
    return out;
  } catch (_) {
    return done;
  }
}
