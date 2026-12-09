// Model tiers (`config.executorTiers`) and escalation (`config.escalation`): the pure rules of
// `tiers.ts` - which tier a step runs on, which tier is tried after a failure, what counts as a
// failure a stronger model could fix, what the stronger model is shown of the attempt before
// it, and the write guard (a write that already succeeded in an earlier attempt is not run
// again). The same names and rules as both TypeScript cores.

import 'dart:convert';

import 'abort.dart';
import 'json.dart';
import 'limits.dart';
import 'llm/model.dart';
import 'loop_types.dart';

const modelTiers = [ModelTier.light, ModelTier.standard, ModelTier.strong];

ModelTier _tierOf(StepComplexity c) => switch (c) {
  StepComplexity.low => ModelTier.light,
  StepComplexity.medium => ModelTier.standard,
  StepComplexity.high => ModelTier.strong,
};

/// The tier a step runs on: the planner's complexity names it; a missing tier falls back to the
/// NEAREST configured one, the stronger of two equally near.
({ModelTier tier, TierReason reason}) pickTier(
  StepComplexity? complexity,
  Set<ModelTier> configured,
) {
  final wanted = complexity != null ? _tierOf(complexity) : ModelTier.standard;
  if (configured.contains(wanted)) {
    return (tier: wanted, reason: complexity != null ? TierReason.planned : TierReason.default_);
  }
  final at = modelTiers.indexOf(wanted);
  ModelTier? best;
  var bestDistance = 1 << 30;
  for (final tier in modelTiers) {
    if (!configured.contains(tier)) continue;
    final distance = (modelTiers.indexOf(tier) - at).abs();
    if (distance <= bestDistance) {
      best = tier;
      bestDistance = distance;
    }
  }
  if (best == null) throw StateError('no executor tier is configured');
  return (tier: best, reason: TierReason.fallback);
}

/// The next configured tier above [tier], or null when it is the strongest one.
ModelTier? nextStrongerTier(ModelTier tier, Set<ModelTier> configured) {
  for (final t in modelTiers.skip(modelTiers.indexOf(tier) + 1)) {
    if (configured.contains(t)) return t;
  }
  return null;
}

class ResolvedEscalation {
  const ResolvedEscalation({
    required this.enabled,
    required this.maxPerStep,
    required this.maxPerRun,
  });
  final bool enabled;
  final int maxPerStep;
  final int maxPerRun;
}

const defaultEscalationsPerStep = 1;
const defaultEscalationsPerRun = 3;

/// Escalation is ON by default once tiers are configured, and cannot be on without them.
/// [setting]: null, a bool, or an [EscalationConfig].
ResolvedEscalation resolveEscalation(Object? setting, bool tiersActive) {
  final cfg = setting is EscalationConfig ? setting : const EscalationConfig();
  int cap(int? v, int fallback) => v != null && v >= 0 ? v : fallback;
  final maxPerStep = cap(cfg.maxPerStep, defaultEscalationsPerStep);
  final maxPerRun = cap(cfg.maxPerRun, defaultEscalationsPerRun);
  return ResolvedEscalation(
    enabled: tiersActive && setting != false && maxPerStep > 0 && maxPerRun > 0,
    maxPerStep: maxPerStep,
    maxPerRun: maxPerRun,
  );
}

String _nameOf(Object? v) => errorName(v) ?? (v is ApiCallError ? v.name : '');

String _textOf(Object? v) {
  if (v is String) return v;
  if (v is Exception || v is Error) return errorMessage(v);
  return '';
}

/// A failed call the USER (or the approval policy) refused.
bool isDeniedOutput(Object? output) =>
    _nameOf(output) == 'ToolDeniedError' ||
    RegExp('Tool call denied by the user').hasMatch(_textOf(output));

/// A failed call the run's tool-call budget refused.
bool isBudgetOutput(Object? output) =>
    _nameOf(output) == 'ToolBudgetError' ||
    RegExp('tool-call budget exhausted', caseSensitive: false).hasMatch(_textOf(output));

/// A failed call whose ARGUMENTS the model got wrong.
bool isInvalidArgumentsOutput(Object? output) =>
    RegExp('InvalidToolInput|InvalidToolArguments|ToolCallRepair').hasMatch(_nameOf(output)) ||
    RegExp(
      r'InvalidToolInputError|Invalid input for tool |^invalid args for "',
      caseSensitive: false,
    ).hasMatch(_textOf(output));

bool _argumentsKeptFailing(List<ToolCall> calls) {
  final bad = <String, List<int>>{};
  for (var i = 0; i < calls.length; i += 1) {
    final c = calls[i];
    if (!c.ok && isInvalidArgumentsOutput(c.output)) (bad[c.name] ??= []).add(i);
  }
  return bad.entries.any(
    (e) => e.value.length >= 2 && !calls.skip(e.value.last + 1).any((c) => c.ok && c.name == e.key),
  );
}

/// What one executor attempt at a step came to, as far as escalation needs to know.
class AttemptOutcome {
  const AttemptOutcome({
    required this.toolCalls,
    required this.blocked,
    required this.empty,
    required this.cut,
    required this.stopped,
  });
  final List<ToolCall> toolCalls;
  final bool blocked;
  final bool empty;
  final bool cut;
  final bool stopped;
}

/// Why an attempt that RETURNED should be retried on a stronger model, or null.
EscalationReason? escalationReasonOf(AttemptOutcome o) {
  if (o.stopped || o.toolCalls.any((c) => !c.ok && isBudgetOutput(c.output))) return null;
  if (o.toolCalls.any((c) => !c.ok && isDeniedOutput(c.output))) return null;
  if (o.cut) return EscalationReason.outputCut;
  if (o.blocked) return EscalationReason.blocked;
  if (_argumentsKeptFailing(o.toolCalls)) return EscalationReason.toolArguments;
  if (o.empty && !o.toolCalls.any((c) => c.ok)) return EscalationReason.emptyResult;
  return null;
}

/// Whether an attempt that THREW may be retried on a stronger model.
bool isEscalatableError(Object? err) {
  final name = _nameOf(err);
  if (name == 'AbortError' || name == 'TimeoutError') return false;
  if (err is ToolBudgetError || isDeniedOutput(err) || isBudgetOutput(err)) return false;
  if (err is ApiCallError) {
    final s = err.statusCode;
    if (s == 401 || s == 403 || s == 429) return false;
  }
  return true;
}

class EarlierAttempt {
  const EarlierAttempt({
    required this.tier,
    required this.reason,
    required this.summary,
    required this.toolCalls,
  });
  final ModelTier tier;
  final EscalationReason reason;
  final String summary;
  final List<ToolCall> toolCalls;
}

String _asText(Object? v, int max) {
  final s = v is String ? v : asJson(v);
  return s.length > max ? '${s.substring(0, max)}... [truncated, ${s.length - max} chars]' : s;
}

const _why = {
  EscalationReason.blocked: 'it reported that it was blocked',
  EscalationReason.emptyResult: 'it produced no result',
  EscalationReason.toolArguments: 'it kept calling a tool with arguments that did not parse',
  EscalationReason.outputCut: 'its output was cut off by the output cap',
  EscalationReason.error: 'its model call failed',
};

/// What the stronger model is shown of the attempts before it (USER prompt).
String renderEarlierAttempts(List<EarlierAttempt> attempts) {
  if (attempts.isEmpty) return '';
  final blocks = <String>[];
  for (var i = 0; i < attempts.length; i += 1) {
    final a = attempts[i];
    final calls = a.toolCalls.isNotEmpty
        ? a.toolCalls
              .map(
                (c) =>
                    '    - ${c.name} ${_asText(c.input, 400)} -> ${c.ok ? 'ok' : 'FAILED'}: ${_asText(c.output, 1500)}',
              )
              .join('\n')
        : '    (no tool calls)';
    final said = _asText(a.summary, 1500);
    blocks.add(
      [
        'Attempt ${i + 1} (${a.tier.name} model) stopped because ${_why[a.reason]}.',
        '  It said: ${said.isEmpty ? '(nothing)' : said}',
        '  Tool calls it made:',
        calls,
      ].join('\n'),
    );
  }
  return [
    'EARLIER ATTEMPT AT THIS STEP - a smaller model started this step and did not finish it. You are continuing it, not starting over.',
    'Every tool call below marked ok was REALLY executed and its effect is already in place: do not make it again, use its result. Redo only what FAILED or is still missing.',
    ...blocks,
  ].join('\n');
}

Object? _stable(Object? v) {
  if (v is List) return v.map(_stable).toList();
  if (v is Map) {
    final keys = v.keys.map((k) => '$k').toList()..sort();
    return {for (final k in keys) k: _stable(v[k])};
  }
  return v;
}

/// Identity of a tool call: its name and its arguments, key order aside.
String toolCallKey(String name, Object? input) {
  try {
    return '$name\u0000${jsonEncode(toJsonValue(_stable(input)))}';
  } catch (_) {
    return '$name\u0000$input';
  }
}

/// The writes of the step in flight, kept while it may be escalated (`IStepWrites`).
class StepWrites {
  int attempt = 0;
  final Map<String, ({int attempt, Object? output})> done = {};
}

/// The earlier result to hand back instead of running the call, or null to run it.
({Object? output})? replayedWrite(StepWrites? writes, String name, Object? input) {
  final hit = writes?.done[toolCallKey(name, input)];
  return hit != null && hit.attempt < writes!.attempt ? (output: hit.output) : null;
}

void recordWrite(StepWrites? writes, String name, Object? input, Object? output) {
  writes?.done[toolCallKey(name, input)] = (attempt: writes.attempt, output: output);
}

const replayNote =
    '[not run again: this exact call already succeeded in an earlier attempt at this step, and its effect is in place. Its result then:]';

String replayOutput(Object? output) => '$replayNote ${_asText(output, 20000)}';

bool isReplayedToolOutput(Object? output) => output is String && output.startsWith(replayNote);
