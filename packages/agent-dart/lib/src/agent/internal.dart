// What the stages share (`agent/internal.ts`): the run's context, the per-stage call settings
// (system prompt with the host's prefix, thinking, caching, the output cap), the cap notices and
// the one repeat of a call a default cap cut off while the model reasoned (`withReasoningRoom`).
// Not public API.

import 'dart:async';

import '../sandbox/sandbox.dart' show SandboxNotes;
import '../abort.dart';
import '../caching.dart';
import '../config.dart';
import '../context_window.dart';
import '../images.dart';
import '../decision.dart';
import '../events.dart';
import '../llm/generate.dart';
import '../llm/model.dart';
import '../logger.dart';
import '../loop_types.dart';
import '../memory/store.dart';
import '../prompts.dart';
import '../skills.dart';
import '../thinking.dart';
import '../tiers.dart';
import '../tools/media_shared.dart' show GeneratedPictures;
import '../tools/tool.dart';
import '../wait_clock.dart';

/// One executor tier.
class ExecutorTier {
  const ExecutorTier({
    required this.model,
    required this.mode,
    required this.id,
    required this.windowTokens,
    required this.outputCap,
  });
  final LanguageModel model;
  final String mode;
  final String id;
  final int windowTokens;
  final int outputCap;
}

class ExecutorTiers {
  const ExecutorTiers({required this.byTier, required this.configured, required this.escalation});
  final Map<ModelTier, ExecutorTier> byTier;
  final Set<ModelTier> configured;
  final ResolvedEscalation escalation;
}

class AgentContext {
  AgentContext({
    required this.config,
    required this.raw,
    required this.plannerModel,
    required this.executorModel,
    this.tiers,
    this.executorWindowTokens,
    required this.synthesizerModel,
    required this.plannerMode,
    required this.executorMode,
    required this.tools,
    required this.toolCatalog,
    required this.prompts,
    required this.emit,
    required this.log,
    this.signal,
    this.clock,
    required this.state,
    this.history = const [],
    this.strategy = 'all',
    this.caching = ResolvedCaching.off,
    this.askUser = false,
    this.subagents = false,
    this.decisionModel,
    this.discovered,
    this.builtinTools = const {},
    this.toolHint,
    this.overBudget,
    this.setCurrentStep,
    this.userUpdates,
    this.updatesShared = false,
    this.takeRoundUpdates,
    this.pageContext,
    this.pictures,
    this.mcpInstructions,
    this.skills,
    this.activeSkills,
    this.learning,
    this.images,
    this.messageNote,
    this.sandbox,
  });

  ResolvedConfig config;
  final AgentConfig raw;
  final LanguageModel plannerModel;
  LanguageModel executorModel;
  final ExecutorTiers? tiers;
  int? executorWindowTokens;
  final LanguageModel synthesizerModel;
  final String plannerMode;
  String executorMode;
  final ToolSet tools;
  final String toolCatalog;
  final Prompts prompts;
  final void Function(AgentEvent event) emit;
  final AgentLogger log;
  final AbortSignal? signal;
  final WaitClock? clock;
  final Future<String?> Function() state;
  final List<StoredMessage> history;

  /// 'all' | 'plan-narrowed'
  final String strategy;
  final ResolvedCaching caching;
  final bool askUser;

  /// Set while `spawn_subagent` is among the tools (`config.subagents.dynamic`): the planner's
  /// and the executor's prompts say when a helper is worth it.
  final bool subagents;

  /// The sandbox's prompt sentences while `run_js` is the sandbox's own tool (or, for a helper,
  /// the caller's run_js it was given).
  final SandboxNotes? sandbox;

  /// `config.decisionModel`, resolved. Absent when the feature is off.
  final DecisionModel? decisionModel;

  /// Tool search: the tools `find_tools` found so far in the run, oldest first.
  final List<String> Function()? discovered;
  final Set<String> builtinTools;
  final String? Function(String name)? toolHint;
  final bool Function(Usage extra)? overBudget;
  final void Function(PlanStep? step)? setCurrentStep;
  final List<String> Function()? userUpdates;

  /// A node of a graph: its [userUpdates] went to the other nodes at work and the editor too.
  final bool updatesShared;
  final List<String> Function()? takeRoundUpdates;

  /// The run's page context as the user prompt shows it ('' without one): read at each stage
  /// call, so a context a message brought is the one shown from then on.
  final String Function()? pageContext;

  /// Set when `generate_image`'s pictures may be shown to the executor's model
  /// (`media.viewGenerated` not off): the run's pictures, the host's setting, and whether a model
  /// is known to read pictures (the same answer the attachments get).
  final ({GeneratedPictures desk, bool? setting, bool? Function(LanguageModel model) readsImages})?
  pictures;

  /// Images / PDFs / files the user sent with this run's goal.
  final List<RunFile>? images;

  /// What the stages that read the goal are told of the message itself: nothing is attached to it
  /// but was to an earlier one (`noAttachmentNote`), it was spoken (`spokenRequestNote`), where
  /// the reading of the last answer was stopped (`readAloudNote`).
  final String? messageNote;

  /// The rendered instructions of the MCP servers whose tools are mounted
  /// (`renderMcpInstructions`); null when none sent any or `config.mcpInstructions` is false.
  final String? mcpInstructions;

  /// All the skills (the host's and the agent's lessons): live.
  final List<Skill>? skills;

  /// The skills active in this run.
  final List<Skill> Function()? activeSkills;

  /// Set when `config.learning` is on: whether the executor is told to write lessons down, and
  /// the notebook's tools (a narrowed step still gets them).
  final ({bool nudge, List<String> tools})? learning;

  List<HistoryMessage> get historyMessages => [
    for (final m in history) (role: m.role, content: m.content),
  ];

  /// A copy for one attempt on a tier (`attemptContext`).
  AgentContext forTier(ExecutorTier t) => AgentContext(
    config: config.copyWith(budgets: config.budgets.withExecutor(t.outputCap)),
    raw: raw,
    plannerModel: plannerModel,
    executorModel: t.model,
    tiers: tiers,
    executorWindowTokens: t.windowTokens,
    synthesizerModel: synthesizerModel,
    sandbox: sandbox,
    plannerMode: plannerMode,
    executorMode: t.mode,
    tools: tools,
    toolCatalog: toolCatalog,
    prompts: prompts,
    emit: emit,
    log: log,
    signal: signal,
    clock: clock,
    state: state,
    history: history,
    strategy: strategy,
    caching: caching,
    askUser: askUser,
    subagents: subagents,
    decisionModel: decisionModel,
    discovered: discovered,
    builtinTools: builtinTools,
    toolHint: toolHint,
    overBudget: overBudget,
    setCurrentStep: setCurrentStep,
    userUpdates: userUpdates,
    updatesShared: updatesShared,
    takeRoundUpdates: takeRoundUpdates,
    mcpInstructions: mcpInstructions,
    skills: skills,
    activeSkills: activeSkills,
    learning: learning,
  );

  bool get aborted => signal?.aborted == true;
}

/// The per-stage call settings (`stageCall`).
class StageCallOptions {
  const StageCallOptions({
    required this.system,
    required this.cacheSystem,
    this.reasoning,
    this.providerOptions,
    this.maxOutputTokens,
  });
  final String system;
  final bool cacheSystem;
  final String? reasoning;
  final ProviderOptionsMap? providerOptions;
  final int? maxOutputTokens;

  GenerateOptions generateOptions({
    String? prompt,
    List<ModelMessage>? messages,
    double? temperature,
    AbortSignal? signal,
    int? timeoutMs,
  }) => GenerateOptions(
    system: system,
    cacheSystem: cacheSystem,
    prompt: prompt,
    messages: messages,
    maxOutputTokens: maxOutputTokens,
    temperature: temperature,
    reasoning: reasoning,
    providerOptions: providerOptions,
    abortSignal: signal,
    timeoutMs: timeoutMs,
  );
}

int _capWindow(AgentContext ctx, ThinkingStage stage) =>
    (stage == 'executor' ? ctx.executorWindowTokens : null) ??
    ctx.config.compaction.contextWindowTokens;

StageCallOptions stageCall(AgentContext ctx, ThinkingStage stage, String baseSystem) {
  // The MCP servers' instructions go to the stages that choose and call tools, after the stage's
  // own text and under their own preamble: third-party text.
  final mcp = ctx.mcpInstructions;
  final withMcp = mcp != null && mcp.isNotEmpty && (stage == 'planner' || stage == 'executor')
      ? '$baseSystem\n\n$mcp'
      : baseSystem;
  final system = withSystem(withMcp, ctx.raw.systemPrompt);
  final thinking = resolveThinking(thinkingFor(stage, ctx.raw.thinking, ctx.raw.stageThinking));
  final cap = stageReasons(ctx.raw, stage)
      ? (stageOutputCap(ctx.raw, stage, _capWindow(ctx, stage)).tokens ?? 0)
      : ctx.config.budgets[stage];
  return StageCallOptions(
    system: system,
    cacheSystem: ctx.caching.enabled,
    reasoning: thinking.reasoning,
    providerOptions: mergeProviderOptions([
      thinking.providerOptions,
      cachingProviderOptions(ctx.caching, ctx.config.clientName, stage),
    ]),
    maxOutputTokens: cap > 0 ? cap : null,
  );
}

/// The notice for a call of [stage] its output cap cut off, else null (`capNotice`).
String? capNotice(AgentContext ctx, ThinkingStage stage, String? finishReason) =>
    outputCapNotice(ctx.raw, stage, _capWindow(ctx, stage), finishReason);

/// True when a DEFAULT cap cut the call off while the model reasoned (`cutWhileReasoning`).
/// [reasoned] as in [observeReasoning].
bool cutWhileReasoning(
  AgentContext ctx,
  ThinkingStage stage,
  String? finishReason,
  Usage? usage, [
  bool reasoned = false,
]) => observeReasoning(
  ctx.raw,
  stage,
  _capWindow(ctx, stage),
  finishReason,
  usage?.reasoningTokens,
  reasoned,
);

/// The answer carried reasoning text, or came back empty.
bool _reasoned(Object? result) => switch (result) {
  GenerateResult(:final text, :final reasoning) ||
  StructuredResult(:final text, :final reasoning) => reasoning.isNotEmpty || text.trim().isEmpty,
  _ => false,
};

/// A structured stage whose JSON was cut by the cap: the reason added to the error's message.
Object withCapHint(AgentContext ctx, ThinkingStage stage, Object err) {
  if (err is NoObjectGeneratedError) {
    final notice = capNotice(ctx, stage, err.finishReason);
    if (notice != null && !err.message.contains(notice)) err.message = '${err.message} - $notice';
  }
  return err;
}

/// One model call of a stage, with room to reason (`withReasoningRoom`).
Future<T> withReasoningRoom<T>(
  AgentContext ctx,
  ThinkingStage stage,
  Phase phase,
  Future<T> Function() run,
  ({String? finishReason, Usage usage}) Function(T result) meta,
  void Function(Usage usage) onWasted,
) async {
  Future<T> again(String why, Usage spent) {
    onWasted(spent);
    final message =
        '$why - the model spent ${spent.reasoningTokens} of them reasoning: repeating the call without the default cap (this stage is not capped for this agent from now on)';
    ctx.log.warn(message);
    ctx.emit(RetryEvent(phase, 1, message));
    return run();
  }

  T first;
  try {
    first = await run();
  } on NoObjectGeneratedError catch (err) {
    if (ctx.aborted) rethrow;
    withCapHint(ctx, stage, err);
    // A cut call that produced no text reasoned, whatever its usage says (`observeReasoning`).
    final reasoned = err.reasoned || (err.text?.trim().isEmpty ?? true);
    if (!cutWhileReasoning(ctx, stage, err.finishReason, err.usage, reasoned)) rethrow;
    return again(err.message, err.usage);
  }
  final m = meta(first);
  final notice = capNotice(ctx, stage, m.finishReason);
  if (!cutWhileReasoning(ctx, stage, m.finishReason, m.usage, _reasoned(first))) return first;
  return again(notice ?? "[$stage] the model's output was cut off", m.usage);
}

/// Raised when a prompt does not fit the model's context window.
class ContextWindowExceededError extends NamedError {
  ContextWindowExceededError(this.model, [this.promptTokens, this.contextWindowTokens]);
  final String model;
  final int? promptTokens;
  final int? contextWindowTokens;
  @override
  String get name => 'ContextWindowExceededError';
  @override
  String get message {
    final sizes = promptTokens != null && contextWindowTokens != null
        ? ' ($promptTokens tokens; the window is $contextWindowTokens)'
        : '';
    return 'The conversation no longer fits the context window of "$model"$sizes. Start a new chat or compact this one, connect fewer tools, or switch to a model with a larger window.';
  }
}

final _overflowRe = RegExp(
  r'prompt tokens exceed context window|context window size|context_length_exceeded|maximum context length|prompt is too long|input token count.*exceeds|exceeds the maximum number of tokens|exceeds the available context size|context length exceeded|too many tokens in (the )?(prompt|input)',
  caseSensitive: false,
);
final _sizesRe = RegExp(
  r'number of prompt tokens:\s*(\d+);\s*context window size:\s*(\d+)',
  caseSensitive: false,
);

/// The clear error to raise when a provider refused a prompt for its length (`contextOverflowOf`).
ContextWindowExceededError? contextOverflowOf(Object err, LanguageModel model) {
  if (err is ContextWindowExceededError) return err;
  final text = '${errorName(err) ?? ''} ${errorMessage(err)}';
  if (!_overflowRe.hasMatch(text)) return null;
  final sizes = _sizesRe.firstMatch(text);
  return ContextWindowExceededError(
    modelLabel(model),
    sizes != null ? int.parse(sizes.group(1)!) : null,
    sizes != null ? int.parse(sizes.group(2)!) : contextWindowOf(model),
  );
}

/// The prompt of a stage call: plain text, or - when the run carries attachments - a user message
/// with the text and the files, so the model can see them (`promptFor`).
({String? prompt, List<ModelMessage>? messages}) promptFor(AgentContext ctx, String prompt) {
  final images = ctx.images;
  if (images == null || images.isEmpty) return (prompt: prompt, messages: null);
  return (
    prompt: null,
    messages: [
      ModelMessage('user', [TextPart(prompt), for (final f in images) toFilePart(f)]),
    ],
  );
}

/// When a run carries attachments and a model call failed in a way that reads like a refusal of
/// them, the clear error to raise instead (else null) (`imageRefusal`).
AttachmentsNotSupportedError? imageRefusal(AgentContext ctx, Object err, LanguageModel model) {
  final images = ctx.images;
  if (images == null ||
      images.isEmpty ||
      err is AttachmentsNotSupportedError ||
      !isAttachmentRefusal(err)) {
    return null;
  }
  final kinds = {for (final f in images) attachmentKind(f)};
  final kind = kinds.length == 1 ? kinds.first : 'file';
  final text = '$err';
  final detail = text.length > 160 ? text.substring(0, 160) : text;
  return unsupportedAttachment(modelLabel(model), kind, 'the provider said: $detail');
}

/// The run's page context for a stage's user prompt, or null when there is none.
String? pageContextOf(AgentContext ctx) {
  final text = ctx.pageContext?.call();
  return text == null || text.isEmpty ? null : text;
}
