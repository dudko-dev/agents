// The replanner (`agent/replanner.ts`): continue, revise the remaining steps, or finish. Native
// mode asks for structured output and falls back to the prompted salvage (a `retry` event); a
// replanner that fails both degrades to `continue`, marked `failed`. A stop is thrown.

import '../abort.dart';
import '../decision.dart';
import '../events.dart';
import '../llm/generate.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../prompts.dart';
import '../skills.dart';
import '../util.dart';
import 'internal.dart';
import 'schemas.dart';

class ReplanOutcome {
  const ReplanOutcome({
    required this.decision,
    required this.reason,
    required this.plan,
    required this.usage,
    this.failed = false,
    this.error,
    this.confidence,
  });

  /// Set when the decision model decided: the probability it gave its choice.
  final double? confidence;

  /// 'continue' | 'revise' | 'finish'
  final String decision;
  final String reason;
  final List<String> plan;
  final Usage usage;
  final bool failed;
  final String? error;
}

Future<ReplanOutcome> decideReplan(
  AgentContext ctx,
  String goal,
  List<String> done,
  List<String> remaining, {
  int newUpdates = 0,
  bool answered = false,
}) async {
  final state = await ctx.state();
  final updates = ctx.userUpdates?.call();
  ({StageCallOptions call, String prompt}) commonFor(String mode) {
    final parts = ctx.prompts.replanner!(
      ReplannerPromptContext(
        pageContext: pageContextOf(ctx),
        goal: goal,
        state: state,
        done: done,
        remaining: remaining,
        mode: mode,
        updates: updates != null && updates.isNotEmpty ? updates : null,
        updatesShared: ctx.updatesShared,
        newUpdates: updates != null && updates.isNotEmpty ? newUpdates : 0,
        answered: answered,
        tiers: ctx.tiers != null,
        activeSkills: ctx.activeSkills?.call().isNotEmpty == true
            ? renderActiveSkills(ctx.activeSkills!())
            : null,
      ),
    );
    return (call: stageCall(ctx, 'replanner', parts.system), prompt: parts.prompt);
  }

  var wasted = Usage.empty;
  if (ctx.plannerMode == 'native') {
    try {
      final result = await withReasoningRoom<StructuredResult>(
        ctx,
        'replanner',
        Phase.replan,
        () {
          final c = commonFor('native');
          return generateStructured(
            ctx.plannerModel,
            replanSchema,
            c.call.generateOptions(
              prompt: c.prompt,
              temperature: ctx.config.temperature,
              signal: ctx.signal,
              timeoutMs: ctx.config.chatTimeoutMs,
            ),
          );
        },
        (r) => (finishReason: r.finishReason, usage: r.usage),
        (spent) => wasted = wasted + spent,
      );
      return ReplanOutcome(
        decision: result.object['decision'] as String,
        reason: result.object['reason'] as String,
        plan: (result.object['plan'] as List?)?.cast<String>() ?? const [],
        usage: wasted + result.usage,
      );
    } catch (err) {
      if (ctx.aborted) rethrow;
      wasted = wasted + usageOfError(err);
      final why = errorMessage(withCapHint(ctx, 'replanner', err));
      ctx.log.warn('replanner: native structured output failed, salvaging:', why);
      ctx.emit(RetryEvent(Phase.replan, 1, why));
    }
  }

  try {
    final result = await withReasoningRoom<GenerateResult>(
      ctx,
      'replanner',
      Phase.replan,
      () {
        final c = commonFor('prompted');
        return generate(
          ctx.plannerModel,
          c.call.generateOptions(
            prompt: c.prompt,
            temperature: ctx.config.temperature,
            signal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          ),
        );
      },
      (r) => (finishReason: r.finishReason, usage: r.usage),
      (spent) => wasted = wasted + spent,
    );
    final parsed = parseReplannerResponse(result.text);
    return ReplanOutcome(
      decision: parsed.decision,
      reason: parsed.reason,
      plan: parsed.plan,
      usage: wasted + result.usage,
    );
  } catch (err) {
    if (ctx.aborted) rethrow;
    final error = errorMessage(err);
    return ReplanOutcome(
      decision: 'continue',
      reason: 'replanner failed: ${clip(error, 300)}',
      plan: const [],
      usage: wasted + usageOfError(err),
      failed: true,
      error: error,
    );
  }
}

/// The replanner's continue / finish asked of `config.decisionModel` first
/// (`decideReplanWithDecisionModel`). null when it is off, not confident enough, or chose
/// `revise` (a revised plan is text only the replanner writes): the replanner runs as before.
Future<ReplanOutcome?> decideReplanWithDecisionModel(
  AgentContext ctx,
  String goal,
  List<String> done,
  List<String> remaining,
  void Function(Usage usage) onUsage,
) async {
  final model = ctx.decisionModel;
  if (model == null || ctx.raw.decision?.replan == false) return null;
  final parts = ctx.prompts.replanner!(
    ReplannerPromptContext(
      goal: goal,
      state: await ctx.state(),
      done: done,
      remaining: remaining,
      mode: 'native',
      activeSkills: ctx.activeSkills?.call().isNotEmpty == true
          ? renderActiveSkills(ctx.activeSkills!())
          : null,
    ),
  );
  var outcome = await askDecisionModel(
    model,
    replanDecisionQuestion(parts.prompt),
    ctx.raw.decision,
    ctx.signal,
  );
  onUsage(decisionUsageOf(outcome));
  if (outcome.accepted && outcome.choice == 'revise') {
    outcome = outcome.notAccepted('needs-model');
  }
  ctx.emit(decisionEventOf('replan', outcome, model));
  if (!outcome.accepted || (outcome.choice != 'continue' && outcome.choice != 'finish')) {
    return null;
  }
  final confidence = outcome.confidence ?? 0;
  return ReplanOutcome(
    decision: outcome.choice!,
    reason: 'decision model: ${outcome.choice} (confidence ${confidence.toStringAsFixed(2)})',
    plan: const [],
    usage: Usage.empty,
    confidence: confidence,
  );
}
