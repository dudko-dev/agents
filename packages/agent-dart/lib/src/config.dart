// The agent's configuration (`config.ts`): the same field names as `BrowserAgentConfig`, the
// same defaults, and the same per-call output-cap rules (`stageOutputCap`: the host's value
// wins, 0 = no cap, else a share of the context window, none for a stage that thinks).

import 'dart:async';
import 'dart:math' as math;

import 'package:http/http.dart' as http;

import 'app_sampling.dart';
import 'context_window.dart';
import 'limits.dart';
import 'llm/model.dart';
import 'loop_types.dart';
import 'memory/compaction_shared.dart';
import 'memory/compress.dart';
import 'memory/store.dart';
import 'page_context.dart';
import 'tools/media.dart';
import 'decision.dart';
import 'agent/orchestrator_shared.dart';
import 'agent/persistence.dart';
import 'prompts.dart';
import 'subagent/dynamic_shared.dart';
import 'providers/registry.dart';
import 'skills.dart';
import 'thinking.dart';
import 'tools/approval.dart';
import 'tools/ask_user.dart';
import 'tools/tool.dart';
import 'tools/web_search.dart';

/// 'failure' | 'always' | a predicate on the step result.
typedef ReplanPredicate = FutureOr<bool> Function(StepResult result);

/// Per-phase generation budgets (max output tokens) - the legacy form of `limits.perCall`.
class PhaseBudgets {
  const PhaseBudgets({this.planner, this.executor, this.replanner, this.synthesizer});
  final int? planner;
  final int? executor;
  final int? replanner;
  final int? synthesizer;
  int? operator [](String stage) => switch (stage) {
    'planner' => planner,
    'executor' => executor,
    'replanner' => replanner,
    'synthesizer' => synthesizer,
    _ => null,
  };
}

/// Leveled log sink: 'silent' | 'error' | 'warn' | 'info' | 'debug'.
typedef AgentLoggerSink = void Function(String level, String message);

/// `config.mcpSkills`: the agent's consent for MCP servers' skills.
class McpSkillsAgentOptions {
  const McpSkillsAgentOptions({this.consent});

  /// `ask` | `once-per-skill` | `never`.
  final String? consent;
}

/// What a model takes besides text (`AgentConfig.inputs`).
class AgentInputs {
  const AgentInputs({this.images, this.pdf, this.files});
  final bool? images;
  final bool? pdf;
  final bool? files;
}

/// `sessionRelay`'s object form: whether another instance may write to or stop the run.
class SessionRelayConfig {
  const SessionRelayConfig({this.control = true});
  final bool control;
}

class AgentConfig {
  AgentConfig({
    required this.model,
    this.planner,
    this.synthesizer,
    this.executorTiers,
    this.escalation,
    this.credentials,
    this.clientName,
    this.tools,
    this.availableTools,
    this.excludedTools,
    this.toolMode,
    this.toolSelectionStrategy,
    this.toolApproval,
    this.askUser,
    this.systemPrompt,
    this.prompts,
    this.describeState,
    this.memory,
    this.sessionId,
    this.sessionLock,
    this.sessionRelay,
    this.maxIterations,
    this.maxStepsPerTask,
    this.maxRevisions,
    this.maxToolCalls,
    this.maxPlanSteps,
    this.chatTimeoutMs,
    this.budgets,
    this.limits,
    this.temperature,
    this.thinking,
    this.stageThinking,
    this.promptCaching,
    this.inputs,
    this.vision,
    this.compaction,
    this.planning,
    this.replan,
    this.replanAfter,
    this.synthesize,
    this.compressAfterChars,
    this.logLevel,
    this.logger,
    this.httpClient,
    this.subagents,
    this.decisionModel,
    this.decision,
    this.toolSearchThreshold,
    this.persistence,
    this.mode,
    this.orchestrator,
    this.mcpInstructions,
    this.mcpSkills,
    this.appSampling,
    this.skills,
    this.learning,
    this.egress,
    this.search,
    this.sandbox,
    this.pageContext,
    this.media,
  });

  /// The default (executor) model: a [LanguageModel], or a [ProviderModelSpec] to resolve.
  final StageInput model;
  final StageInput? planner;
  final StageInput? synthesizer;

  /// Executor models by tier. Off unless `light` or `strong` is set.
  final Map<ModelTier, StageInput>? executorTiers;

  /// null, a bool, or an [EscalationConfig]. Default: on when tiers are on.
  final Object? escalation;

  /// Fetches API keys for [ProviderModelSpec] models.
  final CredentialStore? credentials;

  /// The openai-compatible provider's name (default 'agent-dart').
  final String? clientName;

  /// Host tools the executor may call.
  final ToolSet? tools;

  /// Whitelist: only these tool names are mounted (default: all).
  final List<String>? availableTools;

  /// Blacklist, applied after the whitelist.
  final List<String>? excludedTools;

  /// 'auto' | 'native' | 'prompted' (default 'auto').
  final String? toolMode;

  /// 'all' | 'plan-narrowed' | 'auto' (default 'auto').
  final String? toolSelectionStrategy;
  final ToolApprovalConfig? toolApproval;

  /// null, a bool, or an [AskUserConfig].
  final Object? askUser;

  /// Prepended to every phase's system prompt.
  final String? systemPrompt;

  /// Override any phase prompt builder.
  final Prompts? prompts;

  /// Serialize the host's current world state into prompt context (grounding).
  final Future<String?> Function()? describeState;
  final ContextStore? memory;
  final String? sessionId;

  /// One session, one runner across the app's instances. With a `memory` the instances share (a
  /// store with a `SyncScope`: `SharedStore`), a run holds the session's lock for its whole
  /// duration, and the instance holding it relays the run to the others (`watchSession`). A
  /// second run of the same session - in another instance, or in this one:
  /// - `'wait'` (default): waits for the first to end - `session.busy` says so (and where it
  ///   runs), `session.acquired` when it may go; it reads the session's memory only then.
  ///   Stopping the run ends the wait.
  /// - `'fail'`: `run()` throws `SessionBusyError` at once; nothing of the run happens.
  /// - `'off'`: no lock and no relay - two instances may run one session at once.
  ///
  /// Without a shared `memory` (an in-memory store, or none) nothing is locked; a scope whose tab
  /// has no lock manager locks nothing either (one warning). A subagent of the run that uses the
  /// same session runs under the run's hold.
  final String? sessionLock;

  /// What the instance that holds a session's lock offers the others (`watchSession`). Default
  /// `SessionRelayConfig()` (control on): the run is relayed - its events, once an instance asks,
  /// and a replay for one that joins late - and another instance may send it a message (marked
  /// `origin: 'another-tab'` on `message.queued` / `message.delivered`) or stop it, through the
  /// run's `control`. `SessionRelayConfig(control: false)`: watched, never steered. `false`: the
  /// lock only, nothing relayed.
  final Object? sessionRelay;

  /// Hard cap on executed steps incl. replans (default 8).
  final int? maxIterations;

  /// Cap on tool-calling rounds inside one executor call (default 4).
  final int? maxStepsPerTask;

  /// Cap on replanner "revise" decisions per run (default 2).
  final int? maxRevisions;

  /// Cap on tool calls per run (default: unlimited).
  final int? maxToolCalls;

  /// Cap on the steps of one plan (default 8).
  final int? maxPlanSteps;

  /// Per-call timeout (default 120000); for the executor, of a whole step.
  final int? chatTimeoutMs;
  final PhaseBudgets? budgets;
  final TokenLimits? limits;
  final double? temperature;

  /// Thinking for every stage: true, a level, or a [ThinkingConfig].
  final Object? thinking;

  /// Per-stage thinking; a stage entry wins over [thinking].
  final Map<String, Object?>? stageThinking;

  /// Provider prompt caching (default true): a bool, or a `PromptCaching` with Anthropic's cache
  /// lifetime (`ttl`: '5m' | '1h') and / or OpenAI's routing key (`key`).
  final Object? promptCaching;

  /// What the executor model takes besides text (`inputs`): a `false` refuses that kind of
  /// attachment before a token is spent; absent = what is known about the model
  /// (`supportsImages` / `supportsPdf`), unknown = tried.
  final AgentInputs? inputs;

  /// The older switch for pictures (`inputs.images` wins).
  final bool? vision;
  final CompactionConfig? compaction;

  /// Make a plan with the planner (default true); false = one direct step; 'auto' = a short
  /// triage question first decides (`triage.decided`).
  final Object? planning;

  /// Master switch for the replan phase (default true).
  final bool? replan;

  /// 'failure' (default) | 'always' | a [ReplanPredicate].
  final Object? replanAfter;

  /// Write a final summary (default true); 'auto' skips it for one direct step.
  final Object? synthesize;

  /// Legacy: compress stored history past this many chars after each run (0 = off).
  final int? compressAfterChars;

  /// 'silent' | 'error' | 'warn' (default) | 'info' | 'debug'.
  final String? logLevel;
  final AgentLoggerSink? logger;

  /// The HTTP client the built-in providers use (a proxy, a test). Dart only.
  final http.Client? httpClient;

  /// Let the model start helper agents (`spawn_subagent`): `SubagentsConfig(dynamic: true)`.
  final SubagentsConfig? subagents;

  /// A decision model (`config.decisionModel`): a [DecisionModel] of yours or a
  /// `DecisionModelSpec` the agent resolves (its key from [credentials]). Off unless set.
  final Object? decisionModel;

  /// When and how the decision model is asked (threshold, timeout, which points).
  final DecisionConfig? decision;

  /// 'auto' tool selection searches (`find_tools`) above this many tools (default 40).
  final int? toolSearchThreshold;

  /// Checkpoints of a run, to resume it (`RunOptions.resumeFromRunId`) after the app was killed.
  final RunPersistence? persistence;

  /// How a run is carried out: 'plan' (default: the plan loop), 'orchestrator' (the planner lays
  /// the work out as a graph of agents the pipeline engine runs) or 'auto' (the triage picks).
  final String? mode;

  /// The Orchestrator mode's caps and switches (`mode: 'orchestrator' | 'auto'`).
  final OrchestratorConfig? orchestrator;

  /// Show the connected MCP servers' `instructions` to the planner and the executor, under a
  /// preamble that says they are third-party text (default true; `false` leaves them out).
  final bool? mcpInstructions;

  /// When a person is asked before an MCP server's skill enters the model's context, for the
  /// servers whose own `skills: McpSkillsOptions(consent: ...)` does not say: `once-per-skill`
  /// (default), `ask` or `never`. Asked through `toolApproval.onRequest`, whatever the mode.
  final McpSkillsAgentOptions? mcpSkills;

  /// MCP Apps asking this agent's model for a completion (`Agent.sampleForApp`): the caps, or
  /// `AppSamplingSettings.off()`. Nothing happens unless a host calls `sampleForApp`, and each
  /// request is put to the host's consent callback first.
  final AppSamplingSettings? appSampling;

  /// Packaged instructions the planner may pick and the executor loads (`load_skill`,
  /// `read_skill_file`): the host's own.
  final List<Skill>? skills;

  /// The agent's notebook: `true` (in memory, the defaults) or a [LearningConfig]. Off by default.
  final Object? learning;

  /// Let the model fetch from the network (the `web_fetch` tool): `true` (any public https host)
  /// or an `EgressPolicy` (allow / deny lists, ports, redirects, size and time bounds). Off
  /// unless set - with it off the model has no way to make a request of its own.
  final Object? egress;

  /// Let the model SEARCH the web (the `web_search` tool: a short list of title / url / snippet).
  /// Off unless set. The library ships no key: pass a function (`engine` - any search API) or
  /// name the built-in provider ('google': Google Search through Gemini grounding, its key by
  /// `credentialRef` from [credentials]). With [egress] set, results the model could not fetch
  /// are left out.
  final SearchConfig? search;

  /// Let the model RUN JavaScript it wrote (the `run_js` tool): `true` or a `SandboxConfig`
  /// (limits, the workspace binding, the worker its guest runs in). Off unless set.
  final Object? sandbox;

  /// How much of a page context (`RunOptions.context`, `RunControl.send(..., context:)`) the
  /// agent takes, and which keys. A context is untrusted DATA in the user prompt, fenced and
  /// quoted; it never decides a policy. Default: every key, 2000 characters.
  final PageContextConfig? pageContext;

  /// The media tools (`generate_image`, `generate_speech`, `transcribe_audio`) and the
  /// transcription of audio attachments - each mounted only when its model is set.
  final MediaConfig? media;

  /// A copy with the given fields replaced. Pass [clear] to drop optional fields by name
  /// (a helper's config leaves out the caller's memory, session, ...).
  AgentConfig copyWith({
    StageInput? model,
    StageInput? planner,
    StageInput? synthesizer,
    Map<ModelTier, StageInput>? executorTiers,
    Object? escalation,
    CredentialStore? credentials,
    String? clientName,
    ToolSet? tools,
    List<String>? availableTools,
    List<String>? excludedTools,
    String? toolMode,
    String? toolSelectionStrategy,
    ToolApprovalConfig? toolApproval,
    Object? askUser,
    String? systemPrompt,
    Prompts? prompts,
    Future<String?> Function()? describeState,
    ContextStore? memory,
    String? sessionId,
    String? sessionLock,
    Object? sessionRelay,
    int? maxIterations,
    int? maxStepsPerTask,
    int? maxRevisions,
    int? maxToolCalls,
    int? maxPlanSteps,
    int? chatTimeoutMs,
    PhaseBudgets? budgets,
    TokenLimits? limits,
    double? temperature,
    Object? thinking,
    Map<String, Object?>? stageThinking,
    Object? promptCaching,
    AgentInputs? inputs,
    bool? vision,
    CompactionConfig? compaction,
    Object? planning,
    bool? replan,
    Object? replanAfter,
    Object? synthesize,
    int? compressAfterChars,
    String? logLevel,
    AgentLoggerSink? logger,
    http.Client? httpClient,
    SubagentsConfig? subagents,
    Object? decisionModel,
    DecisionConfig? decision,
    int? toolSearchThreshold,
    RunPersistence? persistence,
    String? mode,
    OrchestratorConfig? orchestrator,
    bool? mcpInstructions,
    McpSkillsAgentOptions? mcpSkills,
    AppSamplingSettings? appSampling,
    List<Skill>? skills,
    Object? learning,
    Object? egress,
    SearchConfig? search,
    Object? sandbox,
    PageContextConfig? pageContext,
    MediaConfig? media,
    Set<String> clear = const {},
  }) => AgentConfig(
    model: model ?? this.model,
    planner: clear.contains('planner') ? null : (planner ?? this.planner),
    synthesizer: clear.contains('synthesizer') ? null : (synthesizer ?? this.synthesizer),
    executorTiers: clear.contains('executorTiers') ? null : (executorTiers ?? this.executorTiers),
    escalation: clear.contains('escalation') ? null : (escalation ?? this.escalation),
    credentials: clear.contains('credentials') ? null : (credentials ?? this.credentials),
    clientName: clear.contains('clientName') ? null : (clientName ?? this.clientName),
    tools: clear.contains('tools') ? null : (tools ?? this.tools),
    availableTools: clear.contains('availableTools')
        ? null
        : (availableTools ?? this.availableTools),
    excludedTools: clear.contains('excludedTools') ? null : (excludedTools ?? this.excludedTools),
    toolMode: clear.contains('toolMode') ? null : (toolMode ?? this.toolMode),
    toolSelectionStrategy: clear.contains('toolSelectionStrategy')
        ? null
        : (toolSelectionStrategy ?? this.toolSelectionStrategy),
    toolApproval: clear.contains('toolApproval') ? null : (toolApproval ?? this.toolApproval),
    askUser: clear.contains('askUser') ? null : (askUser ?? this.askUser),
    systemPrompt: clear.contains('systemPrompt') ? null : (systemPrompt ?? this.systemPrompt),
    prompts: clear.contains('prompts') ? null : (prompts ?? this.prompts),
    describeState: clear.contains('describeState') ? null : (describeState ?? this.describeState),
    memory: clear.contains('memory') ? null : (memory ?? this.memory),
    sessionId: clear.contains('sessionId') ? null : (sessionId ?? this.sessionId),
    sessionLock: clear.contains('sessionLock') ? null : (sessionLock ?? this.sessionLock),
    sessionRelay: clear.contains('sessionRelay') ? null : (sessionRelay ?? this.sessionRelay),
    maxIterations: clear.contains('maxIterations') ? null : (maxIterations ?? this.maxIterations),
    maxStepsPerTask: clear.contains('maxStepsPerTask')
        ? null
        : (maxStepsPerTask ?? this.maxStepsPerTask),
    maxRevisions: clear.contains('maxRevisions') ? null : (maxRevisions ?? this.maxRevisions),
    maxToolCalls: clear.contains('maxToolCalls') ? null : (maxToolCalls ?? this.maxToolCalls),
    maxPlanSteps: clear.contains('maxPlanSteps') ? null : (maxPlanSteps ?? this.maxPlanSteps),
    chatTimeoutMs: clear.contains('chatTimeoutMs') ? null : (chatTimeoutMs ?? this.chatTimeoutMs),
    budgets: clear.contains('budgets') ? null : (budgets ?? this.budgets),
    limits: clear.contains('limits') ? null : (limits ?? this.limits),
    temperature: clear.contains('temperature') ? null : (temperature ?? this.temperature),
    thinking: clear.contains('thinking') ? null : (thinking ?? this.thinking),
    stageThinking: clear.contains('stageThinking') ? null : (stageThinking ?? this.stageThinking),
    promptCaching: clear.contains('promptCaching') ? null : (promptCaching ?? this.promptCaching),
    inputs: clear.contains('inputs') ? null : (inputs ?? this.inputs),
    vision: clear.contains('vision') ? null : (vision ?? this.vision),
    compaction: clear.contains('compaction') ? null : (compaction ?? this.compaction),
    planning: clear.contains('planning') ? null : (planning ?? this.planning),
    replan: clear.contains('replan') ? null : (replan ?? this.replan),
    replanAfter: clear.contains('replanAfter') ? null : (replanAfter ?? this.replanAfter),
    synthesize: clear.contains('synthesize') ? null : (synthesize ?? this.synthesize),
    compressAfterChars: clear.contains('compressAfterChars')
        ? null
        : (compressAfterChars ?? this.compressAfterChars),
    logLevel: clear.contains('logLevel') ? null : (logLevel ?? this.logLevel),
    logger: clear.contains('logger') ? null : (logger ?? this.logger),
    httpClient: clear.contains('httpClient') ? null : (httpClient ?? this.httpClient),
    subagents: clear.contains('subagents') ? null : (subagents ?? this.subagents),
    decisionModel: clear.contains('decisionModel') ? null : (decisionModel ?? this.decisionModel),
    decision: clear.contains('decision') ? null : (decision ?? this.decision),
    toolSearchThreshold: clear.contains('toolSearchThreshold')
        ? null
        : (toolSearchThreshold ?? this.toolSearchThreshold),
    persistence: clear.contains('persistence') ? null : (persistence ?? this.persistence),
    mode: clear.contains('mode') ? null : (mode ?? this.mode),
    orchestrator: clear.contains('orchestrator') ? null : (orchestrator ?? this.orchestrator),
    mcpInstructions: clear.contains('mcpInstructions')
        ? null
        : (mcpInstructions ?? this.mcpInstructions),
    mcpSkills: clear.contains('mcpSkills') ? null : (mcpSkills ?? this.mcpSkills),
    appSampling: clear.contains('appSampling') ? null : (appSampling ?? this.appSampling),
    skills: clear.contains('skills') ? null : (skills ?? this.skills),
    learning: clear.contains('learning') ? null : (learning ?? this.learning),
    egress: clear.contains('egress') ? null : (egress ?? this.egress),
    search: clear.contains('search') ? null : (search ?? this.search),
    sandbox: clear.contains('sandbox') ? null : (sandbox ?? this.sandbox),
    pageContext: clear.contains('pageContext') ? null : (pageContext ?? this.pageContext),
    media: clear.contains('media') ? null : (media ?? this.media),
  );
}

class ResolvedBudgets {
  const ResolvedBudgets({
    required this.planner,
    required this.executor,
    required this.replanner,
    required this.synthesizer,
    required this.compaction,
  });
  final int planner;
  final int executor;
  final int replanner;
  final int synthesizer;
  final int compaction;

  int operator [](String stage) => switch (stage) {
    'planner' => planner,
    'executor' => executor,
    'replanner' => replanner,
    'synthesizer' => synthesizer,
    _ => compaction,
  };

  ResolvedBudgets withExecutor(int cap) => ResolvedBudgets(
    planner: planner,
    executor: cap,
    replanner: replanner,
    synthesizer: synthesizer,
    compaction: compaction,
  );
}

class ResolvedConfig {
  ResolvedConfig({
    required this.clientName,
    required this.sessionId,
    required this.toolMode,
    required this.toolSelectionStrategy,
    this.toolSearchThreshold = 40,
    required this.maxIterations,
    required this.maxStepsPerTask,
    required this.maxRevisions,
    required this.maxToolCalls,
    required this.maxPlanSteps,
    required this.chatTimeoutMs,
    required this.budgets,
    required this.limits,
    required this.temperature,
    required this.planning,
    required this.replan,
    required this.replanAfter,
    required this.synthesize,
    required this.compressAfterChars,
    required this.compaction,
    required this.logLevel,
  });
  final String clientName;
  final String sessionId;
  final String toolMode;
  final String toolSelectionStrategy;
  final int toolSearchThreshold;
  final int maxIterations;
  final int maxStepsPerTask;
  final int maxRevisions;
  final int maxToolCalls;
  final int maxPlanSteps;
  final int chatTimeoutMs;

  /// Effective per-call output caps; 0 = no cap for that stage.
  ResolvedBudgets budgets;
  final TokenLimits limits;
  final double? temperature;

  /// true | false | 'auto'
  final Object planning;
  final bool replan;
  final Object replanAfter;
  final Object synthesize;
  final int compressAfterChars;
  ResolvedCompaction compaction;
  final String logLevel;

  ResolvedConfig copyWith({ResolvedBudgets? budgets}) => ResolvedConfig(
    clientName: clientName,
    sessionId: sessionId,
    toolMode: toolMode,
    toolSelectionStrategy: toolSelectionStrategy,
    toolSearchThreshold: toolSearchThreshold,
    maxIterations: maxIterations,
    maxStepsPerTask: maxStepsPerTask,
    maxRevisions: maxRevisions,
    maxToolCalls: maxToolCalls,
    maxPlanSteps: maxPlanSteps,
    chatTimeoutMs: chatTimeoutMs,
    budgets: budgets ?? this.budgets,
    limits: limits,
    temperature: temperature,
    planning: planning,
    replan: replan,
    replanAfter: replanAfter,
    synthesize: synthesize,
    compressAfterChars: compressAfterChars,
    compaction: compaction,
    logLevel: logLevel,
  );
}

// The default output cap of one call per phase is a share of the context window. These give the
// long-standing numbers at the default 128k window: planner 800, executor 1200, replanner 400,
// synthesizer 3000, compaction 1024.
const _budgetShares = {
  'planner': (num: 1, den: 160, min: 256, max: 2000),
  'executor': (num: 3, den: 320, min: 384, max: 8192),
  'replanner': (num: 1, den: 320, min: 192, max: 1500),
  'synthesizer': (num: 3, den: 128, min: 512, max: 8192),
  'compaction': (num: 1, den: 125, min: 256, max: 4096),
};

/// `Math.round` of JavaScript: halves round up.
int _jsRound(double x) => (x + 0.5).floor();

int _share(int window, String stage) {
  final s = _budgetShares[stage]!;
  final v = _jsRound(window * s.num / s.den);
  return v < s.min ? s.min : (v > s.max ? s.max : v);
}

/// The output cap of one call of a stage, and where it came from.
class OutputCap {
  const OutputCap({this.tokens, required this.derived, this.thinking = false});

  /// The cap in force; null = none.
  final int? tokens;

  /// true when it came from the window, false when the host set it.
  final bool derived;

  /// true when it is the cap of a stage that thinks (`limits.whenThinking: 'ceiling'`).
  final bool thinking;
}

// The stages of an agent (keyed by its config object) that think with no `thinking` in the config.
// A run's view of its agent's config (`withRunThinking`) shares what the agent learnt about its
// stages: keyed by the config the host gave, never by the view.
final _reasoningStages = Expando<Set<String>>();
final _runViews = Expando<AgentConfig>();
AgentConfig _stagesKey(AgentConfig c) => _runViews[c] ?? c;

/// The config a run sees when `RunOptions.thinking` overrides the config's (`withRunThinking`):
/// the run's value in place of the top-level `thinking` (`false` = the provider's default),
/// `stageThinking`'s own entries kept - a stage with its own entry is the host's decision, the
/// run changes the rest. Returns [c] itself when the run sets nothing. Internal.
AgentConfig withRunThinking(AgentConfig c, Object? thinking) {
  if (thinking == null) return c;
  final view = thinking == false
      ? c.copyWith(clear: const {'thinking'})
      : c.copyWith(thinking: thinking);
  _runViews[view] = _runViews[c] ?? c;
  return view;
}

/// True once a call of [stage] reported reasoning tokens (or its model reasons by default).
bool stageReasons(AgentConfig c, ThinkingStage stage) =>
    _reasoningStages[_stagesKey(c)]?.contains(stage) ?? false;

/// Tell the caps which models the agent's stages run on (`noteStageModels`).
void noteStageModels(AgentConfig c, Map<ThinkingStage, List<Object?>> models) {
  for (final e in models.entries) {
    if (resolveThinking(thinkingFor(e.key, c.thinking, c.stageThinking)).reasoning != null) {
      continue;
    }
    if (e.value.any(reasonsByDefault)) (_reasoningStages[_stagesKey(c)] ??= {}).add(e.key);
  }
}

/// Tell the caps what a call of [stage] showed (`observeReasoning`). True when a DEFAULT cap cut
/// that very call off while it reasoned (the caller repeats it once, uncapped).
///
/// [reasoned]: the answer carried reasoning text, or the call was cut off before it wrote a word.
/// Servers that return the reasoning as text (`reasoning_content`) often report no reasoning
/// tokens, and the cap is spent on it all the same.
bool observeReasoning(
  AgentConfig c,
  ThinkingStage stage,
  int contextWindowTokens,
  String? finishReason,
  int? reasoningTokens, [
  bool reasoned = false,
]) {
  if (!(reasoningTokens != null && reasoningTokens > 0) && !reasoned) return false;
  final cap = stageOutputCap(c, stage, contextWindowTokens);
  (_reasoningStages[_stagesKey(c)] ??= {}).add(stage);
  return finishReason == 'length' && cap.derived && cap.tokens != null;
}

/// The output cap of one call of [stage] (`stageOutputCap`).
OutputCap stageOutputCap(AgentConfig c, ThinkingStage stage, int contextWindowTokens) {
  final set = c.limits?.perCall?[stage] ?? c.budgets?[stage];
  if (set != null) return OutputCap(tokens: set > 0 ? set : null, derived: false);
  final thinking = resolveThinking(thinkingFor(stage, c.thinking, c.stageThinking));
  if ((thinking.reasoning != null && thinking.reasoning != 'none') || stageReasons(c, stage)) {
    if (c.limits?.whenThinking != 'ceiling') return const OutputCap(derived: false);
    // Never more than half the window: a server refuses a request that cannot fit. (With no
    // window known the 128k default stands here: every ceiling is under half of a modest one.)
    return OutputCap(
      tokens: math.min(_budgetShares[stage]!.max, contextWindowTokens ~/ 2),
      derived: false,
      thinking: true,
    );
  }
  return OutputCap(tokens: _share(contextWindowTokens, stage), derived: true);
}

/// The notice for a call the output cap cut off (`outputCapNotice`), else null.
String? outputCapNotice(
  AgentConfig c,
  ThinkingStage stage,
  int contextWindowTokens,
  String? finishReason,
) {
  if (finishReason != 'length') return null;
  final cap = stageOutputCap(c, stage, contextWindowTokens);
  if (cap.tokens == null || cap.tokens == 0) return null;
  if (cap.thinking) {
    return "[$stage] the model's output was cut off at ${cap.tokens} tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.$stage to raise it";
  }
  return cap.derived
      ? "[$stage] the model's output was cut off at ${cap.tokens} tokens, the default cap for this stage (a share of the $contextWindowTokens-token window); raise limits.perCall.$stage, or set it to 0 for no cap"
      : "[$stage] the model's output was cut off at limits.perCall.$stage (${cap.tokens} tokens); raise it";
}

/// The effective per-call output caps (`resolveBudgets`).
ResolvedBudgets resolveBudgets(AgentConfig c, int contextWindowTokens) => ResolvedBudgets(
  planner: stageOutputCap(c, 'planner', contextWindowTokens).tokens ?? 0,
  executor: stageOutputCap(c, 'executor', contextWindowTokens).tokens ?? 0,
  replanner: stageOutputCap(c, 'replanner', contextWindowTokens).tokens ?? 0,
  synthesizer: stageOutputCap(c, 'synthesizer', contextWindowTokens).tokens ?? 0,
  compaction:
      c.limits?.perCall?.compaction ??
      c.compaction?.summaryMaxTokens ??
      _share(contextWindowTokens, 'compaction'),
);

const _stages = ['planner', 'executor', 'replanner', 'synthesizer'];

// What the next call of a run may produce: a stage's cap (its default share where it has none) plus
// the thoughts of one that thinks - a cap for a stage that thinks (limits.whenThinking) holds them.
int _replyReserve(AgentConfig c, int contextWindowTokens) => _stages
    .map((stage) {
      final cap = stageOutputCap(c, stage, contextWindowTokens);
      final setting = thinkingFor(stage, c.thinking, c.stageThinking);
      final level = resolveThinking(setting).reasoning;
      final thinks = level != null ? level != 'none' : stageReasons(c, stage);
      final budget = setting is ThinkingConfig ? setting.budgetTokens : null;
      return (cap.tokens ?? _share(contextWindowTokens, stage)) +
          (thinks && !cap.thinking ? thinkingTokens(level, budget) : 0);
    })
    .reduce(math.max);

/// The automatic threshold of resolved compaction settings: `thresholdTokens` as the host set it,
/// else the share of the window, lower where the next answer would not fit after it (at most half
/// the window is kept for it). Internal: hosts read `compactionThresholdTokens`.
int automaticThreshold(AgentConfig c, ResolvedCompaction r) => c.compaction?.thresholdTokens != null
    ? r.thresholdTokens
    : thresholdWithReserve(
        r.thresholdTokens,
        r.contextWindowTokens,
        _replyReserve(c, r.contextWindowTokens),
      );

/// The estimated size of a prompt past which a run of this config compacts it, in tokens.
/// [contextWindowTokens]: the model's own window, when the host knows it.
int compactionThresholdTokens(AgentConfig c, [int? contextWindowTokens]) => automaticThreshold(
  c,
  fitCompactionToWindow(resolveCompaction(c.compaction), c.compaction, contextWindowTokens),
);

// Agents whose summary calls were seen to reason (their ids did not say so).
final _summaryReasoners = Expando<bool>();

/// What a summary call of this agent is capped by and knows about its model: the host's cap, else
/// the window's share - and none for a model that thinks (under `limits.whenThinking: 'ceiling'`,
/// the largest default one). Internal.
({
  int? summaryMaxTokens,
  int defaultMaxTokens,
  int thinkingMaxTokens,
  bool reasons,
  void Function() onReasoned,
})
summaryCallOptions(AgentConfig c, int contextWindowTokens) {
  final host = c.limits?.perCall?.compaction ?? c.compaction?.summaryMaxTokens;
  return (
    summaryMaxTokens: host,
    defaultMaxTokens: host == null ? _share(contextWindowTokens, 'compaction') : 0,
    thinkingMaxTokens: c.limits?.whenThinking == 'ceiling'
        ? math.min(_budgetShares['compaction']!.max, contextWindowTokens ~/ 2)
        : 0,
    // The summaries are the synthesizer's model unless the host names another.
    reasons:
        (_summaryReasoners[_stagesKey(c)] ?? false) ||
        (c.compaction?.model == null && stageReasons(c, 'synthesizer')),
    onReasoned: () => _summaryReasoners[_stagesKey(c)] = true,
  );
}

/// What a summary may take: its cap, else (none, or 0) the window's default share. Internal.
int summaryTokens(AgentConfig c, int contextWindowTokens) {
  final host = c.limits?.perCall?.compaction ?? c.compaction?.summaryMaxTokens;
  return host == null || host == 0 ? _share(contextWindowTokens, 'compaction') : host;
}

ResolvedConfig resolveConfig(AgentConfig c) {
  final compaction = resolveCompaction(c.compaction);
  final synthesize = c.synthesize ?? true;
  if (synthesize != true && synthesize != false && synthesize != 'auto') {
    throw ArgumentError('synthesize must be true, false or "auto"');
  }
  final planning = c.planning ?? true;
  final replanAfter = c.replanAfter ?? 'failure';
  if (replanAfter != 'failure' && replanAfter != 'always' && replanAfter is! ReplanPredicate) {
    throw ArgumentError('replanAfter must be "failure", "always" or a predicate');
  }
  return ResolvedConfig(
    clientName: c.clientName ?? 'agent-dart',
    sessionId: c.sessionId ?? 'default',
    toolMode: c.toolMode ?? 'auto',
    toolSelectionStrategy: c.toolSelectionStrategy ?? 'auto',
    toolSearchThreshold: c.toolSearchThreshold ?? 40,
    maxIterations: c.maxIterations ?? 8,
    maxStepsPerTask: c.maxStepsPerTask ?? 4,
    maxRevisions: c.maxRevisions ?? 2,
    maxToolCalls: c.maxToolCalls ?? 0,
    maxPlanSteps: c.maxPlanSteps ?? 8,
    chatTimeoutMs: c.chatTimeoutMs ?? 120000,
    budgets: resolveBudgets(c, compaction.contextWindowTokens),
    limits: c.limits ?? const TokenLimits(),
    temperature: c.temperature,
    planning: planning,
    replan: c.replan ?? true,
    replanAfter: replanAfter,
    synthesize: synthesize,
    compressAfterChars: c.compressAfterChars ?? 12000,
    compaction: compaction,
    logLevel: c.logLevel ?? 'warn',
  );
}
