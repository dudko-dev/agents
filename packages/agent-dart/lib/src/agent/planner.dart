// The planner (`agent/planner.ts`). Native mode asks for the plan as structured output; prompted
// mode salvages `{ reply, plan }` from text. A native failure falls back to the prompted parse
// (a `retry` event says why) rather than failing the run. An empty plan means "answer directly";
// a planner that wrote NOTHING readable is `failed` - never taken for an empty plan.

import '../abort.dart';
import '../events.dart';
import '../llm/generate.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../prompts.dart';
import '../skills.dart';
import '../subagent/dynamic_shared.dart';
import '../tools/ask_user.dart';
import 'internal.dart';
import 'schemas.dart';

class PlanOutcome {
  const PlanOutcome({required this.plan, required this.usage, this.skills = const [], this.failed});
  final Plan plan;
  final Usage usage;
  final List<String> skills;

  /// Set when the planner produced NO plan at all: why.
  final String? failed;
}

List<PlanStep> _toSteps(List<Map<String, Object?>> raw, int cap) {
  final kept = raw.where((s) => (s['description'] as String? ?? '').trim().isNotEmpty).toList();
  final n = cap < 1 ? 1 : cap;
  return [
    for (var i = 0; i < kept.length && i < n; i += 1)
      PlanStep(
        id: 's${i + 1}',
        description: (kept[i]['description'] as String).trim(),
        expectedOutcome: kept[i]['expectedOutcome'] as String?,
        suggestedTools: (kept[i]['suggestedTools'] as List?)?.cast<String>(),
        complexity: StepComplexity.parse(kept[i]['complexity']),
      ),
  ];
}

/// The planner's picks among the configured skills; an unknown name is dropped, said in the log.
List<String> _validSkills(AgentContext ctx, Object? names) {
  final known = {for (final s in ctx.skills ?? const <Skill>[]) s.name};
  final picked = <String>{
    if (names is List)
      for (final n in names)
        if (n is String) n,
  }.toList();
  final kept = picked.where(known.contains).toList();
  if (kept.length < picked.length) {
    ctx.log.warn('planner picked unknown skills, dropped:', [
      for (final n in picked)
        if (!known.contains(n)) n,
    ]);
  }
  return kept;
}

Future<PlanOutcome> createPlan(AgentContext ctx, String goal, [String? nudge]) async {
  final state = await ctx.state();
  final effectiveGoal = nudge != null ? '$goal\n\n$nudge' : goal;
  final cap = ctx.config.maxPlanSteps;
  ({StageCallOptions call, String prompt}) commonFor(String mode) {
    final parts = ctx.prompts.planner!(
      PlannerPromptContext(
        pageContext: pageContextOf(ctx),
        goal: effectiveGoal,
        attachments: ctx.attachmentsNote,
        state: state,
        toolCatalog: ctx.toolCatalog,
        mode: mode,
        history: ctx.historyMessages,
        searchMode: ctx.strategy == 'search',
        subagents: ctx.subagents ? spawnPlannerNote : null,
        sandbox: ctx.sandbox?.planner,
        askUser: ctx.askUser ? askUserPlannerNote : null,
        tiers: ctx.tiers != null,
        skills: ctx.skills != null && ctx.skills!.isNotEmpty ? renderSkillIndex(ctx.skills!) : null,
      ),
    );
    return (call: stageCall(ctx, 'planner', parts.system), prompt: parts.prompt);
  }

  var wasted = Usage.empty;
  if (ctx.plannerMode == 'native') {
    try {
      final result = await withReasoningRoom<StructuredResult>(
        ctx,
        'planner',
        Phase.plan,
        () {
          final c = commonFor('native');
          return generateStructured(
            ctx.plannerModel,
            ctx.tiers != null ? tieredPlanSchema : planSchema,
            c.call.generateOptions(
              prompt: promptFor(ctx, c.prompt).prompt,
              messages: promptFor(ctx, c.prompt).messages,
              temperature: ctx.config.temperature,
              signal: ctx.signal,
              timeoutMs: ctx.config.chatTimeoutMs,
            ),
          );
        },
        (r) => (finishReason: r.finishReason, usage: r.usage),
        (spent) => wasted = wasted + spent,
      );
      ctx.log.debug('planner (native):', result.object);
      final steps = (result.object['steps'] as List)
          .map((s) => (s as Map).cast<String, Object?>())
          .toList();
      return PlanOutcome(
        plan: Plan(thought: result.object['thought'] as String, steps: _toSteps(steps, cap)),
        usage: wasted + result.usage,
        skills: _validSkills(ctx, result.object['skills']),
      );
    } catch (err) {
      if (ctx.aborted) rethrow;
      final refused = imageRefusal(ctx, err, ctx.plannerModel);
      if (refused != null) throw refused;
      final overflow = contextOverflowOf(err, ctx.plannerModel);
      if (overflow != null) throw overflow;
      wasted = wasted + usageOfError(err);
      final why = errorMessage(withCapHint(ctx, 'planner', err));
      ctx.log.warn('planner: native structured output failed, salvaging:', why);
      ctx.emit(RetryEvent(Phase.plan, 1, why));
    }
  }

  GenerateResult result;
  try {
    result = await withReasoningRoom<GenerateResult>(
      ctx,
      'planner',
      Phase.plan,
      () {
        final c = commonFor('prompted');
        return generate(
          ctx.plannerModel,
          c.call.generateOptions(
            prompt: promptFor(ctx, c.prompt).prompt,
            messages: promptFor(ctx, c.prompt).messages,
            temperature: ctx.config.temperature,
            signal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          ),
        );
      },
      (r) => (finishReason: r.finishReason, usage: r.usage),
      (spent) => wasted = wasted + spent,
    );
  } catch (err) {
    throw imageRefusal(ctx, err, ctx.plannerModel) ??
        contextOverflowOf(err, ctx.plannerModel) ??
        err;
  }
  final parsed = parsePlannerResponse(result.text);
  final cut = result.finishReason == 'length';
  final failed = parsed.plan.isEmpty && (cut || result.text.trim().isEmpty)
      ? (capNotice(ctx, 'planner', result.finishReason) ??
            (cut
                ? "[planner] the model's output was cut off before it wrote a plan"
                : '[planner] the model returned no text (finish reason: ${result.finishReason})'))
      : null;
  ctx.log.debug('planner (prompted) raw:', result.text);
  return PlanOutcome(
    plan: Plan(
      thought: parsed.reply,
      steps: _toSteps([
        for (final d in parsed.plan)
          if (ctx.tiers != null)
            () {
              final t = splitComplexityTag(d);
              return <String, Object?>{'description': t.description, 'complexity': t.complexity};
            }()
          else
            {'description': d},
      ], cap),
    ),
    usage: wasted + result.usage,
    skills: _validSkills(ctx, parsed.skills),
    failed: failed,
  );
}
