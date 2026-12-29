// The executor (`agent/executor.ts`): one plan step through the tool loop (native or prompted),
// its events, the [BLOCKER] sentinel, the narrowing of 'plan-narrowed', a step the output cap
// or the time limit cut off (blocked, and said so), and when the replanner is consulted.

import 'dart:async';

import '../abort.dart';
import '../config.dart';
import '../events.dart';
import '../llm/context_editing.dart';
import '../llm/tool_loop.dart';
import '../loop_types.dart';
import '../prompts.dart';
import '../skills.dart';
import '../subagent/dynamic_shared.dart';
import '../tiers.dart';
import '../tools/ask_user.dart';
import '../tools/media_shared.dart';
import '../tools/search.dart';
import '../tools/tool.dart';
import '../util.dart';
import '../wait_clock.dart';
import 'internal.dart';

/// Split the executor's reply into a clean summary and the `blocked` flag.
({String summary, bool blocked}) splitBlocker(String raw) {
  if (!raw.contains(blockerToken)) return (summary: raw.trim(), blocked: false);
  return (summary: raw.split(blockerToken).join().trim(), blocked: true);
}

List<String>? _activeToolNames(AgentContext ctx, PlanStep step) {
  final strategy = ctx.strategy;
  final builtins = ctx.builtinTools.where(ctx.tools.containsKey).toList();
  final suggested = step.suggestedTools ?? const <String>[];
  final known = suggested.where(ctx.tools.containsKey).toList();
  // The notebook's tools are not the plan's to hand out: a narrowed step still gets them.
  final notebook = (ctx.learning?.tools ?? const <String>[]).where(ctx.tools.containsKey);
  if (strategy == 'search') {
    final found = ctx.discovered?.call() ?? const <String>[];
    final discovered = found.length > 16 ? found.sublist(found.length - 16) : found;
    return {...builtins, ...notebook, ...known, ...discovered}.toList();
  }
  if (strategy != 'plan-narrowed') return null;
  if (step.direct) return ctx.tools.keys.toList();
  if (known.isEmpty && suggested.isNotEmpty) return ctx.tools.keys.toList();
  return {...known, ...builtins, ...notebook}.toList();
}

String? _active(AgentContext ctx) {
  final active = ctx.activeSkills?.call() ?? const <Skill>[];
  return active.isEmpty ? null : renderActiveSkills(active);
}

const cutStepNote =
    "[cut off: this step's output reached the output limit before it finished. A tool call it was writing (a file's content, say) may not have run - check what is really there, and write long content in several smaller calls.]";

const timedOutStepNote =
    "[timed out: this step ran out of time (chatTimeoutMs) before it finished. A tool call it was writing (a file's content, say) may not have run - check what is really there, and write long content in several smaller calls.]";

/// True for the error a step's time limit ends it with.
bool isStepTimeout(Object? err) => errorName(err) == 'TimeoutError';

String _summaryOf(String text, int toolCallCount) {
  if (text.isNotEmpty) return text;
  return toolCallCount > 0 ? 'Executed $toolCallCount tool call(s).' : 'Step produced no output.';
}

String _catalogFor(AgentContext ctx, List<String> names) => renderCatalog({
  for (final n in names)
    if (ctx.tools[n] != null) n: ctx.tools[n]!,
}, ctx.toolHint);

/// One attempt at a step on a given tier.
class StepAttempt {
  StepAttempt({this.tier, this.earlier, this.calls});
  final ModelTier? tier;
  final List<EarlierAttempt>? earlier;
  final List<ToolCall>? calls;
}

class StepOutcome {
  const StepOutcome({
    required this.result,
    required this.usage,
    required this.stoppedByBudget,
    required this.outcome,
  });
  final StepResult result;
  final Usage usage;
  final bool stoppedByBudget;
  final AttemptOutcome outcome;
}

Future<StepOutcome> executeStep(
  AgentContext base,
  String goal,
  PlanStep step,
  int index,
  int total,
  List<String> done, [
  StepAttempt? attempt,
]) async {
  attempt ??= StepAttempt();
  final t = attempt.tier != null ? base.tiers?.byTier[attempt.tier] : null;
  final ctx = t != null ? base.forTier(t) : base;
  final state = await ctx.state();
  ctx.setCurrentStep?.call(step);
  final initial = _activeToolNames(ctx, step);
  final searchMode = ctx.strategy == 'search';
  final toolCatalog = _catalogFor(ctx, initial ?? ctx.tools.keys.toList());
  final parts = ctx.prompts.executor!(
    ExecutorPromptContext(
      pageContext: pageContextOf(ctx),
      goal: goal,
      attachments: ctx.attachmentsNote,
      state: state,
      step: step.description,
      direct: step.direct,
      history: step.direct ? ctx.historyMessages : null,
      index: index,
      total: total,
      toolCatalog: toolCatalog,
      done: done,
      mode: ctx.executorMode,
      updates: ctx.userUpdates?.call(),
      updatesShared: ctx.updatesShared,
      searchMode: searchMode && ctx.tools.containsKey(findToolsName),
      subagents: ctx.subagents ? spawnExecutorNote : null,
      sandbox: ctx.sandbox?.executor,
      askUser: ctx.askUser ? askUserExecutorNote : null,
      skills: ctx.skills != null && ctx.skills!.isNotEmpty ? renderSkillIndex(ctx.skills!) : null,
      activeSkills: _active(ctx),
      // No web_fetch in this core: the nudge's `fetch` is false.
      learning: ctx.learning?.nudge == true ? (fetch: false) : null,
    ),
  );
  final prompt = attempt.earlier != null && attempt.earlier!.isNotEmpty
      ? '${parts.prompt}\n\n${renderEarlierAttempts(attempt.earlier!)}'
      : parts.prompt;
  final inFlight = <({String name, Object? input})>[];
  // Said just before the call or the result it is about, and good for that one only.
  String? nextCallId;
  String? takeCallId() {
    final id = nextCallId;
    nextCallId = null;
    return id;
  }

  final deadline = deadlineSignal(ctx.clock, ctx.signal, ctx.config.chatTimeoutMs);
  final compaction = ctx.config.compaction;
  // media.viewGenerated: the pictures generate_image makes in this step are shown to its model
  // once, when it reads pictures (and its adapter carries them in a tool result). Native tool
  // calls only: the prompted path is text.
  final pictures = ctx.pictures;
  if (pictures != null) {
    closeGeneratedPictures(pictures.desk);
    pictures.desk.open =
        ctx.executorMode == 'native' &&
        ctx.tools[generateImageTool] != null &&
        viewsGeneratedPictures(
          ctx.executorModel,
          pictures.setting,
          pictures.readsImages(ctx.executorModel),
        );
  }
  // One call of the step, with the stage's settings as they are when it is made.
  Future<ToolLoopResult> once() async {
    final call = stageCall(ctx, 'executor', parts.system);
    try {
      return await runToolLoop(
        ctx.executorModel,
        ToolLoopOptions(
          mode: ctx.executorMode,
          system: call.system,
          cacheSystem: call.cacheSystem,
          reasoning: call.reasoning,
          providerOptions: call.providerOptions,
          maxOutputTokens: call.maxOutputTokens,
          prompt: promptFor(ctx, prompt).prompt,
          messages: promptFor(ctx, prompt).messages,
          tools: ctx.tools,
          // In search mode the active set grows while the step runs.
          activeTools: searchMode
              ? () => {...?initial, ...?ctx.discovered?.call()}.toList()
              : () => initial,
          describeTools: (names) => _catalogFor(ctx, names),
          maxSteps: ctx.config.maxStepsPerTask,
          shouldStop: ctx.overBudget,
          takeUpdates: ctx.takeRoundUpdates,
          updatesShared: ctx.updatesShared,
          pictures: pictures != null && pictures.desk.open ? pictures.desk : null,
          temperature: ctx.config.temperature,
          abortSignal: deadline.signal,
          clearToolResults: compaction.clearToolResultsAfterTokens > 0
              ? ToolResultClearing(
                  triggerTokens: compaction.clearToolResultsAfterTokens,
                  keep: compaction.keepToolResults,
                )
              : null,
          callbacks: ToolLoopCallbacks(
            onThinkingDropped: (info) => ctx.log.info(
              "dropped the signed thinking of ${info.messages} earlier message(s): the step's history was edited before them",
            ),
            onToolResultsCleared: (info) {
              ctx.log.info("cleared ${info.cleared} stale tool result(s) from the step's context");
              ctx.emit(
                ContextCompactedEvent(
                  scope: 'tool-results',
                  beforeTokens: info.beforeTokens,
                  afterTokens: info.afterTokens,
                ),
              );
            },
            onTextDelta: (d) => ctx.emit(StepTextDeltaEvent(step, d)),
            onReasoningDelta: (d) => ctx.emit(StepReasoningDeltaEvent(step, d)),
            onToolCallId: (id) => nextCallId = id.isEmpty ? null : id,
            onToolCall: (name, input) {
              ctx.log.info('tool call: $name', input);
              ctx.emit(StepToolCallEvent(step, name, input, callId: takeCallId()));
              if (attempt!.calls != null) inFlight.add((name: name, input: input));
            },
            onToolResult: (name, output, ok) {
              ctx.log.debug(
                'tool result: $name ${ok ? 'ok' : 'FAILED'}',
                toolResultForLog(name, output),
              );
              ctx.emit(StepToolResultEvent(step, name, output, ok, callId: takeCallId()));
              final calls = attempt!.calls;
              if (calls != null) {
                final at = inFlight.indexWhere((c) => c.name == name);
                final input = at >= 0 ? inFlight.removeAt(at).input : null;
                calls.add(ToolCall(name: name, input: input, output: output, ok: ok));
              }
            },
          ),
        ),
      );
    } catch (err) {
      throw imageRefusal(ctx, err, ctx.executorModel) ??
          contextOverflowOf(err, ctx.executorModel) ??
          err;
    }
  }

  ToolLoopResult loop;
  try {
    loop = await once();
    // A step the output cap cut off is silent otherwise: the text just stops, or a tool call's
    // arguments (a file body) end mid-JSON and the call never happens.
    final cut = capNotice(ctx, 'executor', loop.finishReason);
    if (cut != null) ctx.log.warn(cut);
    // A model seen to reason here (one that thinks by default) has no default cap from the next
    // step on: the rule of a stage that thinks. A step whose tools may have run is not repeated;
    // one the DEFAULT cap cut off before it wrote a word or called a tool did nothing, so it is
    // made once more, without the cap (`stageCall` leaves it out now).
    final silent = loop.text.trim().isEmpty && loop.toolCalls.isEmpty;
    if (cutWhileReasoning(
          ctx,
          'executor',
          loop.finishReason,
          loop.usage,
          silent || loop.reasoned,
        ) &&
        silent) {
      final message =
          "${cut ?? "[executor] the model's output was cut off"} before it wrote anything: repeating the step without the default cap (this stage is not capped for this agent from now on)";
      ctx.log.warn(message);
      ctx.emit(RetryEvent(Phase.execute, 1, message));
      final spent = loop.usage;
      final again = await once();
      loop = ToolLoopResult(
        text: again.text,
        toolCalls: again.toolCalls,
        usage: spent + again.usage,
        stoppedByBudget: again.stoppedByBudget,
        finishReason: again.finishReason,
        reasoned: again.reasoned,
      );
    }
  } finally {
    deadline.done();
    // Nothing this step made waits for another step: its prompt is built anew.
    if (pictures != null) closeGeneratedPictures(pictures.desk);
  }
  final split = splitBlocker(loop.text);
  final isCut = loop.finishReason == 'length';
  final said = _summaryOf(split.summary, loop.toolCalls.length);
  return StepOutcome(
    result: StepResult(
      step: step,
      summary: isCut ? '$said\n$cutStepNote' : said,
      toolCalls: loop.toolCalls,
      blocked: split.blocked || isCut,
    ),
    usage: loop.usage,
    stoppedByBudget: loop.stoppedByBudget,
    outcome: AttemptOutcome(
      toolCalls: loop.toolCalls,
      blocked: split.blocked,
      empty: split.summary.isEmpty,
      cut: isCut,
      stopped: loop.stoppedByBudget,
    ),
  );
}

/// The replanner runs when a step was blocked or a tool call failed and stayed failed.
bool shouldReplan(StepResult result) {
  if (result.blocked) return true;
  final calls = result.toolCalls;
  for (var i = 0; i < calls.length; i += 1) {
    final c = calls[i];
    if (!c.ok && !calls.skip(i + 1).any((later) => later.ok && later.name == c.name)) return true;
  }
  return false;
}

/// The configured `replanAfter` trigger for one step result. A predicate that throws or
/// outlives the watchdog falls back to 'failure'.
Future<bool> replanWanted(
  Object trigger,
  StepResult result, {
  AbortSignal? signal,
  int? timeoutMs,
  void Function(Object err)? onError,
}) async {
  if (trigger == 'always') return true;
  if (trigger is! ReplanPredicate) return shouldReplan(result);
  final decided = () async {
    try {
      return await trigger(result);
    } catch (err) {
      onError?.call(err);
      return shouldReplan(result);
    }
  }();
  final guard = scopedTimeout(signal, timeoutMs);
  final watched = guard.signal;
  if (watched == null) return decided;
  final c = Completer<bool>();
  unawaited(decided.then((v) => c.isCompleted ? null : c.complete(v)));
  final remove = watched.addListener(() {
    if (!c.isCompleted) c.complete(shouldReplan(result));
  });
  return c.future.whenComplete(() {
    remove();
    guard.done();
  });
}
