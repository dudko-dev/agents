// The run's data shapes (`agent/loop-types.ts` of the TypeScript core): plan steps, plans,
// usage, tool calls and step results, with `toJson` producing exactly the TypeScript objects.

import 'json.dart';

/// Executor models by strength (`config.executorTiers`), weakest first.
enum ModelTier {
  light,
  standard,
  strong;

  static ModelTier? parse(Object? v) => switch (v) {
    'light' => ModelTier.light,
    'standard' => ModelTier.standard,
    'strong' => ModelTier.strong,
    _ => null,
  };
}

/// How hard the planner rated a step (only with `executorTiers`).
enum StepComplexity {
  low,
  medium,
  high;

  static StepComplexity? parse(Object? v) => switch (v) {
    'low' => StepComplexity.low,
    'medium' => StepComplexity.medium,
    'high' => StepComplexity.high,
    _ => null,
  };
}

/// Why a step started on its tier.
enum TierReason { planned, default_, fallback }

String tierReasonName(TierReason r) => r == TierReason.default_ ? 'default' : r.name;

/// Why a step was retried on a stronger tier.
enum EscalationReason {
  blocked('blocked'),
  emptyResult('empty-result'),
  toolArguments('tool-arguments'),
  outputCut('output-cut'),
  error('error');

  const EscalationReason(this.wire);
  final String wire;
}

/// One escalation of a step, kept on its result.
class StepEscalation {
  const StepEscalation({required this.from, required this.to, required this.reason});
  final ModelTier from;
  final ModelTier to;
  final EscalationReason reason;
  Map<String, Object?> toJson() => {'from': from.name, 'to': to.name, 'reason': reason.wire};

  static StepEscalation? fromJson(Object? j) {
    if (j is! Map) return null;
    final from = ModelTier.parse(j['from']);
    final to = ModelTier.parse(j['to']);
    final reason = EscalationReason.values.where((r) => r.wire == j['reason']).firstOrNull;
    if (from == null || to == null || reason == null) return null;
    return StepEscalation(from: from, to: to, reason: reason);
  }
}

/// `config.escalation` as an object.
class EscalationConfig {
  const EscalationConfig({this.maxPerStep, this.maxPerRun});
  final int? maxPerStep;
  final int? maxPerRun;
}

/// A single step of a plan (`IPlanStep`).
class PlanStep {
  const PlanStep({
    required this.id,
    required this.description,
    this.expectedOutcome,
    this.suggestedTools,
    this.requiresTools,
    this.complexity,
    this.direct = false,
  });

  final String id;
  final String description;
  final String? expectedOutcome;

  /// Tools the planner thinks this step needs (drives 'plan-narrowed' selection).
  final List<String>? suggestedTools;
  final bool? requiresTools;
  final StepComplexity? complexity;

  /// Set by the runner (never a model) on the one step of a run without a planner.
  final bool direct;

  Map<String, Object?> toJson() => compact({
    'id': id,
    'description': description,
    'expectedOutcome': expectedOutcome,
    'suggestedTools': suggestedTools,
    'requiresTools': requiresTools,
    'complexity': complexity?.name,
    'direct': direct ? true : null,
  });

  static PlanStep fromJson(Map<String, Object?> j) => PlanStep(
    id: j['id'] as String,
    description: j['description'] as String,
    expectedOutcome: j['expectedOutcome'] as String?,
    suggestedTools: (j['suggestedTools'] as List<Object?>?)?.cast<String>(),
    requiresTools: j['requiresTools'] as bool?,
    complexity: StepComplexity.parse(j['complexity']),
    direct: j['direct'] == true,
  );
}

class Plan {
  const Plan({required this.thought, required this.steps});
  final String thought;
  final List<PlanStep> steps;
  Map<String, Object?> toJson() => {
    'thought': thought,
    'steps': [for (final s in steps) s.toJson()],
  };

  static Plan fromJson(Map<String, Object?> j) => Plan(
    thought: j['thought'] as String? ?? '',
    steps: [
      for (final s in (j['steps'] as List<Object?>? ?? const []))
        PlanStep.fromJson((s! as Map).cast<String, Object?>()),
    ],
  );
}

/// Token (and call) usage (`IUsage`).
class Usage {
  const Usage({
    this.inputTokens = 0,
    this.outputTokens = 0,
    int? totalTokens,
    this.reasoningTokens = 0,
    this.cachedInputTokens = 0,
    this.cacheWriteTokens = 0,
    this.decisionCalls,
  }) : totalTokens = totalTokens ?? inputTokens + outputTokens;

  final int inputTokens;
  final int outputTokens;
  final int totalTokens;

  /// Output tokens spent thinking (a subset of outputTokens).
  final int reasoningTokens;
  final int cachedInputTokens;
  final int cacheWriteTokens;
  final int? decisionCalls;

  static const empty = Usage();

  Usage operator +(Usage b) {
    final calls = (decisionCalls ?? 0) + (b.decisionCalls ?? 0);
    return Usage(
      inputTokens: inputTokens + b.inputTokens,
      outputTokens: outputTokens + b.outputTokens,
      totalTokens: totalTokens + b.totalTokens,
      reasoningTokens: reasoningTokens + b.reasoningTokens,
      cachedInputTokens: cachedInputTokens + b.cachedInputTokens,
      cacheWriteTokens: cacheWriteTokens + b.cacheWriteTokens,
      decisionCalls: calls > 0 ? calls : null,
    );
  }

  Map<String, Object?> toJson() => compact({
    'inputTokens': inputTokens,
    'outputTokens': outputTokens,
    'totalTokens': totalTokens,
    'reasoningTokens': reasoningTokens,
    'cachedInputTokens': cachedInputTokens,
    'cacheWriteTokens': cacheWriteTokens,
    'decisionCalls': decisionCalls,
  });

  static Usage fromJson(Map<String, Object?> j) => Usage(
    inputTokens: (j['inputTokens'] as num?)?.toInt() ?? 0,
    outputTokens: (j['outputTokens'] as num?)?.toInt() ?? 0,
    totalTokens: (j['totalTokens'] as num?)?.toInt(),
    reasoningTokens: (j['reasoningTokens'] as num?)?.toInt() ?? 0,
    cachedInputTokens: (j['cachedInputTokens'] as num?)?.toInt() ?? 0,
    cacheWriteTokens: (j['cacheWriteTokens'] as num?)?.toInt() ?? 0,
    decisionCalls: (j['decisionCalls'] as num?)?.toInt(),
  );

  @override
  String toString() => 'Usage(${toJson()})';
}

/// One tool call of a step (`IToolCall`).
class ToolCall {
  const ToolCall({required this.name, required this.input, required this.output, required this.ok});
  final String name;
  final Object? input;
  final Object? output;
  final bool ok;
  Map<String, Object?> toJson() => {
    'name': name,
    'input': toJsonValue(input),
    'output': toJsonValue(output),
    'ok': ok,
  };

  static ToolCall fromJson(Map<String, Object?> j) => ToolCall(
    name: j['name'] as String? ?? '',
    input: j['input'],
    output: j['output'],
    ok: j['ok'] == true,
  );
}

/// What a step came to (`IStepResult`).
class StepResult {
  const StepResult({
    required this.step,
    required this.summary,
    required this.toolCalls,
    required this.blocked,
    this.tier,
    this.model,
    this.escalations,
  });
  final PlanStep step;
  final String summary;
  final List<ToolCall> toolCalls;

  /// True when the executor signalled it could not complete the step ([BLOCKER]).
  final bool blocked;
  final ModelTier? tier;
  final String? model;
  final List<StepEscalation>? escalations;

  StepResult copyWith({
    String? summary,
    List<ToolCall>? toolCalls,
    bool? blocked,
    ModelTier? tier,
    String? model,
    List<StepEscalation>? escalations,
  }) => StepResult(
    step: step,
    summary: summary ?? this.summary,
    toolCalls: toolCalls ?? this.toolCalls,
    blocked: blocked ?? this.blocked,
    tier: tier ?? this.tier,
    model: model ?? this.model,
    escalations: escalations ?? this.escalations,
  );

  Map<String, Object?> toJson() => compact({
    'step': step.toJson(),
    'summary': summary,
    'toolCalls': [for (final c in toolCalls) c.toJson()],
    'blocked': blocked,
    'tier': tier?.name,
    'model': model,
    'escalations': escalations?.map((e) => e.toJson()).toList(),
  });

  static StepResult fromJson(Map<String, Object?> j) => StepResult(
    step: PlanStep.fromJson((j['step']! as Map).cast<String, Object?>()),
    summary: j['summary'] as String? ?? '',
    toolCalls: [
      for (final c in (j['toolCalls'] as List<Object?>? ?? const []))
        ToolCall.fromJson((c! as Map).cast<String, Object?>()),
    ],
    blocked: j['blocked'] == true,
    tier: ModelTier.parse(j['tier']),
    model: j['model'] as String?,
    escalations: (j['escalations'] as List<Object?>?)
        ?.map(StepEscalation.fromJson)
        .whereType<StepEscalation>()
        .toList(),
  );
}

/// Sentinel the executor emits when it cannot complete a step.
const blockerToken = '[BLOCKER]';

/// The sentinel's word, as a model that drops the brackets writes it.
const _blockerWord = 'BLOCKER';

/// What a model plausibly wraps the leading word in: `**BLOCKER**`, `(BLOCKER)`, a half-bracket.
const _blockerWraps = <(String, String)>[
  ('**', '**'),
  ('`', '`'),
  ('(', ')'),
  ('<', '>'),
  ('[', ''),
  ('', ']'),
  ('', ''),
];

/// What may follow the leading word for it to be the sentinel (or the reply ends there).
const _blockerFollows = ' \t\n\r:-.,';

/// What is dropped between the leading word and the reason after it.
const _blockerSeparators = '$_blockerFollows\u2013\u2014';

/// How many characters of [text] (already trimmed at the start) the bare sentinel takes, or 0. A
/// small model writes the word without its brackets (`BLOCKER`, `BLOCKER: no such file`). It
/// counts only in UPPERCASE and only as the reply's LEADING token: the word in a sentence ("the
/// main BLOCKER is ..."), in another case, or as part of a longer one (`BLOCKERS`, `BLOCKER_X`)
/// is ordinary text - a false positive turns a good answer into a blocked step.
int _leadingBlockerLength(String text) {
  for (final (open, close) in _blockerWraps) {
    final token = '$open$_blockerWord$close';
    if (!text.startsWith(token)) continue;
    if (text.length == token.length || _blockerFollows.contains(text[token.length])) {
      return token.length;
    }
  }
  return 0;
}

/// THE test for the sentinel, used wherever a reply is read for it (`readBlocker` in the
/// TypeScript cores): whether the executor said it could not complete the step, and the reply
/// without the sentinel. Blocked on the exact `[BLOCKER]` anywhere, or on the bare word leading
/// the reply (see [_leadingBlockerLength]). The text comes back trimmed, without any copy of the
/// sentinel and without the separator after a leading bare word, so the reason reads cleanly; a
/// reply that is not blocked comes back as is.
({bool blocked, String text}) readBlocker(String raw) {
  final start = raw.trimLeft();
  final lead = _leadingBlockerLength(start);
  if (lead == 0 && !raw.contains(blockerToken)) return (blocked: false, text: raw);
  var rest = start;
  if (lead > 0) {
    var end = lead;
    while (end < start.length && _blockerSeparators.contains(start[end])) {
      end++;
    }
    rest = start.substring(end);
  }
  return (blocked: true, text: rest.split(blockerToken).join().trim());
}
