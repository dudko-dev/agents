// The agent (`agent/runner.ts`): plan -> execute -> replan -> synthesize. `createAgent` resolves
// the models once; every `run` streams typed events (numbered: `seq` from 1, `attempt` 1) and
// returns a [RunResult]. The same order of events, the same decisions and the same texts as the
// browser core; what is not ported yet is listed in the README.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import '../abort.dart';
import '../app_sampling.dart';
import '../caching.dart';
import '../config.dart';
import '../context_window.dart';
import '../decision.dart';
import '../decision_provider.dart';
import '../events.dart';
import '../files/tools.dart' show fileToolBindingOf;
import '../images.dart';
import '../json.dart';
import '../limits.dart';
import '../llm/generate.dart';
import '../llm/model.dart';
import '../logger.dart';
import '../loop_types.dart';
import '../mcp/shared.dart' show renderMcpInstructions, collectMcpInstructions, mcpToolOriginOf;
import '../mcp/skills.dart';
import '../page_context.dart';
import '../tools/media.dart';
import '../tools/media_shared.dart' show GeneratedPictures, generateImageTool;
import '../skills.dart';
import '../learning.dart';
import '../memory/action_record.dart';
import '../memory/compaction_shared.dart' show reachableThreshold;
import '../memory/compress.dart';
import '../memory/store.dart';
import '../pipeline/engine.dart';
import '../prompts.dart';
import '../providers/capabilities.dart';
import '../providers/registry.dart';
import '../sandbox/engine.dart' show runJsTool;
import '../sandbox/sandbox.dart';
import '../subagent/dynamic.dart';
import '../subagent/dynamic_shared.dart';
import '../subagent/tool.dart';
import '../sync/session.dart';
import '../sync/tab.dart';
import '../tiers.dart';
import '../tools/approval.dart';
import '../tools/consent_mark.dart';
import '../tools/run_approval.dart';
import '../tools/run_caller.dart';
import '../tools/site_consent.dart' show SiteRun;
import '../tools/ask_user.dart';
import '../tools/mode.dart';
import '../tools/egress.dart';
import '../tools/search.dart';
import '../tools/web_search.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import '../util.dart';
import '../wait_clock.dart';
import 'control.dart';
import 'decide.dart';
import 'executor.dart';
import 'internal.dart';
import 'orchestrator.dart';
import 'orchestrator_shared.dart';
import 'persistence.dart';
import 'planner.dart';
import 'replanner.dart';
import 'synthesizer.dart';
import 'tasks.dart' show TaskAgent;
import 'triage.dart';

const _directDescriptionChars = 160;

/// The plan of a run without a planner: one step that is the whole goal (`directPlan`).
Plan directPlan(String goal) {
  final line = goal.replaceAll(RegExp(r'\s+'), ' ').trim();
  return Plan(
    thought: 'Planning is off: one step carries out the request.',
    steps: [
      PlanStep(
        id: 'direct',
        description: line.length > _directDescriptionChars
            ? '${line.substring(0, _directDescriptionChars)}…'
            : (line.isEmpty ? "Carry out the user's request." : line),
        expectedOutcome: "The complete answer to the user's request.",
        requiresTools: true,
        direct: true,
      ),
    ],
  );
}

class RunOptions {
  const RunOptions({
    this.onEvent,
    this.signal,
    this.sessionId,
    this.control,
    this.planning,
    this.runId,
    this.resumeFromRunId,
    this.mode,
    this.images,
    this.files,
    this.thinking,
    this.context,
    this.toolApprovalMode,
    this.byVoice,
    this.readAloudUpTo,
  });

  /// This run's consent mode, its own: in place of the agent's, and without changing the agent's.
  /// A STRICTER [Agent.setToolApprovalMode] chosen while the run waits or goes applies to it too;
  /// a looser one only when it names this run, or is made without `forRun` while this is the one
  /// run there is. Without it, the run begins with the agent's mode ([Agent.toolApprovalMode]) as
  /// it was when the run was asked for, under the same rule; a host that answers several chats
  /// passes its chat's mode on every run. Its helpers are gated as it is; a subagent the host
  /// defined keeps its own config (the host tools given to it go through this run's gate). Applies
  /// on resume too (it is not part of the checkpoint).
  final ToolApprovalMode? toolApprovalMode;

  /// What the user is looking at (`RunOptions.context`): a flat map of strings, numbers and
  /// bools (`{'route': '/orders/42', 'title': 'Order 42'}`). Cleaned and capped
  /// (`config.pageContext`), shown to the stages as DATA in the user prompt, fenced and quoted,
  /// never a system prompt and never an input of a policy. Ignored on resume (the checkpoint's
  /// is used).
  final Map<String, Object?>? context;

  /// This run's thinking (reasoning effort), in place of `config.thinking`: a level (`'none'`,
  /// `'low'`, `'medium'`, `'high'`, ...), `true`, a [ThinkingConfig], or `false` for the
  /// provider's own default. A stage with its own `config.stageThinking` entry keeps it; the
  /// other stages follow this value. The helpers the run starts (`subagents.dynamic`, the
  /// Orchestrator mode's nodes) think as the run does; a subagent the host defined keeps its own
  /// config. Null (the default): the config decides. Applies on resume too (it is not part of the
  /// checkpoint).
  final Object? thinking;

  /// Images sent with the goal (pasted screenshots, photos). They reach the planner, the executor
  /// and the synthesizer of a vision-capable model; a model known not to take images ends the run
  /// at once with ImagesNotSupportedError's message (see [Agent.capabilities]).
  final List<RunFile>? images;

  /// Other attachments: PDFs and files the provider reads natively, as data or as an http(s) URL.
  /// Same rules as [images], per kind.
  final List<RunFile>? files;

  /// This run in another mode than `config.mode` ('plan' | 'orchestrator' | 'auto'). Ignored on
  /// resume: a run resumes in the mode it started in.
  final String? mode;

  /// Names this fresh run for `persistence` (1-128 letters, digits, `_`, `-`). Refused when a
  /// snapshot of that id exists, and together with [resumeFromRunId].
  final String? runId;

  /// Continue a checkpointed run instead of starting one (needs `persistence.loadRun`): its
  /// goal, session and id come from the checkpoint, the steps it finished are not run again.
  final String? resumeFromRunId;
  final AgentEventHandler? onEvent;
  final AbortSignal? signal;

  /// Override the config's sessionId for this run.
  final String? sessionId;

  /// Steer the run while it goes (`createRunControl()`).
  final RunControl? control;

  /// This run with or without the planner (true | false | 'auto'), whatever `config.planning`
  /// says.
  final Object? planning;

  /// The goal is what the person SAID, turned into text by speech recognition, not what they
  /// typed: the stages are told so (the words may be misheard). Not kept for a resume.
  final bool? byVoice;

  /// The previous answer was being read aloud and the person stopped it: the last words they
  /// heard ('' for none of it). The stages are told, so "what was next" means that place. Null:
  /// it was not cut. Not kept for a resume.
  final String? readAloudUpTo;
}

/// What [Agent.compact] did.
class CompactResult {
  const CompactResult({
    this.compacted = false,
    this.beforeTokens = 0,
    this.afterTokens = 0,
    this.usage = Usage.empty,
  });
  final bool compacted;
  final int beforeTokens;
  final int afterTokens;
  final Usage usage;
  Map<String, Object?> toJson() => {
    'compacted': compacted,
    'beforeTokens': beforeTokens,
    'afterTokens': afterTokens,
    'usage': usage.toJson(),
  };
}

class RunResult {
  RunResult({
    required this.runId,
    required this.goal,
    this.finalText = '',
    required this.plan,
    required this.trace,
    this.steps = 0,
    this.applied = 0,
    this.stopped = false,
    this.usage = Usage.empty,
    this.skills = const [],
    this.budgetExceeded,
    this.undelivered,
    this.actionRecord,
    this.pageNote,
  });
  final String runId;

  /// The line the session memory keeps of the run's page context (`(page: <title or path>)`);
  /// null without one.
  String? pageNote;
  final String goal;

  /// What the run did, as the session memory keeps it on the assistant's message
  /// ("[done: ...]", see `withActionRecord`). Null when no tool ran. A stopped or failed run
  /// carries it too. A host that keeps its own conversation stores it with the answer.
  String? actionRecord;

  /// The answer (`final` in TypeScript, a reserved word in Dart).
  String finalText;
  Plan plan;
  final List<StepResult> trace;
  int steps;

  /// Total successful tool calls across the run.
  int applied;
  bool stopped;
  Usage usage;
  List<String> skills;
  LimitBreach? budgetExceeded;
  List<String>? undelivered;

  Map<String, Object?> toJson() => compact({
    'runId': runId,
    'goal': goal,
    'final': finalText,
    'plan': plan.toJson(),
    'trace': [for (final r in trace) r.toJson()],
    'steps': steps,
    'applied': applied,
    'stopped': stopped,
    'usage': usage.toJson(),
    'skills': skills,
    'budgetExceeded': budgetExceeded?.toJson(),
    'undelivered': undelivered,
    'actionRecord': actionRecord,
    'pageNote': pageNote,
  });
}

/// A tool as listed (`ToolCatalogEntry`).
class ToolCatalogEntry {
  const ToolCatalogEntry({required this.name, this.description, required this.readOnly});
  final String name;
  final String? description;
  final bool readOnly;
}

const _actionNoTools =
    'No tool ran for this message, and no file was written: do not say that anything was created, saved, written, sent or changed.';
const _actionNothingDone =
    'NOTHING WAS DONE IN THIS RUN: no tool call succeeded, and no file was written, saved or changed. Do not say or imply that anything was created, saved, written, sent or changed - say plainly what was not done.';
const _quietTools = {'find_tools', 'load_skill', 'read_skill_file'};

String? _actionEffectsNote(List<ToolCall> calls, [ActionFileOp? fileOp]) {
  final done = calls.where(
    (c) =>
        c.ok &&
        !_quietTools.contains(c.name) &&
        c.name != askUserTool &&
        !isReplayedToolOutput(c.output),
  );
  if (done.isEmpty) return _actionNothingDone;
  if (fileOp == null) return null;
  return done.any((c) => actionMakesFile(c.name, fileOp)) ? null : actionNoFile;
}

const _findingChars = 600;
const _findingsBudget = 6000;
final _stockStep = RegExp(r'^(Executed \d+ tool call\(s\)\.|Step produced no output\.)$');

/// A tool call an MCP App asks for (see `Agent.approveAppToolCall`).
class AppToolCallRequest {
  const AppToolCallRequest({
    required this.tool,
    required this.toolName,
    required this.server,
    required this.resourceUri,
    required this.input,
    required this.readOnly,
    this.serverId,
  });

  /// The name the consent rules match: the tool's key, `server__tool` (`McpAppTool.key`).
  final String tool;

  /// The tool's own name on its server.
  final String toolName;
  final String server;
  final String resourceUri;
  final Object? input;
  final bool readOnly;

  /// The server's identity on its connection (`McpAppTool.serverId`): "always allow" is kept
  /// under it, so a server removed and another added under the same name inherits nothing.
  final String? serverId;
}

/// What an app's "always allow" is kept under: the server's identity on its connection (else its
/// name), the tool and the app's resource - that app's alone.
String appGrantKey(AppToolCallRequest call) => jsonEncode([
  call.serverId != null && call.serverId!.isNotEmpty ? call.serverId : 'name:${call.server}',
  call.tool,
  call.resourceUri,
]);

ToolSet _filterTools(ToolSet all, List<String>? available, List<String>? excluded) => {
  for (final e in all.entries)
    if ((available == null || available.isEmpty || available.contains(e.key)) &&
        (excluded == null || !excluded.contains(e.key)))
      e.key: e.value,
};

class Agent implements HelperAgent, TaskAgent {
  Agent._({
    required this.config,
    required ResolvedConfig cfg,
    required this.plannerModel,
    required this.executorModel,
    required this.synthesizerModel,
    required this.tiers,
    required this.summaryModel,
    required this.baseTools,
    required this.approval,
    required this.askUserSettings,
    required this.log,
    required this.seed,
    required this.dynamicSubagents,
    required this.askUserRoute,
    required this.spawnBuiltIn,
    required this.sandboxNotes,
    required this.builtinNames,
    required this.decisionModel,
    required this.strategy,
    required this.catalog,
    required this.toolDefTokens,
    required this.orchestratorSettings,
    required this.orchestratorDeps,
    required this.mcpInstructions,
    required List<Skill> skills,
    required this.learning,
    this.mcpSkillSources = const [],
    this.mcpSkillMemory,
    this.mcpSkillConsent,
    this.pageContextConfig = const PageContextConfig(maxChars: pageContextDefaultMaxChars),
    this.media,
  }) : _cfg = cfg,
       _skills = skills;

  /// `config.pageContext`, checked at creation.
  final PageContextConfig pageContextConfig;

  /// What `config.media` switched on (null without a media model).
  final Media? media;

  /// The skills: the host's and the agent's lessons, LIVE (a lesson written mid-run joins).
  final List<Skill> _skills;

  /// The notebook (`config.learning`), when on.
  final Learning? learning;

  /// The skills of the MCP servers with `skills` on, read from the mounted tools once.
  final List<McpSkillSource> mcpSkillSources;

  /// What this agent's snapshots of generated MCP skills hold in memory, together.
  final McpSkillSnapshotMemory? mcpSkillMemory;

  /// `config.mcpSkills.consent`, checked.
  final String? mcpSkillConsent;

  // "Always allow" an MCP App was given (`approveAppToolCall`): apart from the model's.
  final Set<String> _appRemembered = {};
  // MCP Apps asking the model (`sampleForApp`): the caps, and each app's rate.
  late final ResolvedAppSampling _appSampling = resolveAppSampling(config.appSampling);
  late final AppSamplingLimiter _samplingLimiter = AppSamplingLimiter(
    _appSampling.maxRequestsPerMinute,
    _appSampling.maxRequests,
  );
  bool _samplingThinks = false;

  /// An MCP App asks to call a tool of its server: run the agent's consent gate for it - the
  /// policy as it is (a rule, a refusal of the mode, then an "always allow"), the request saying
  /// it is the app's (`app`), the grant kept under the app's own key ([appGrantKey]: the server's
  /// identity on its connection, the tool, the app's resource), apart from the model's. [onEvent]
  /// receives `tool.approval-requested` (with `app`) and `tool.approval-resolved`. Resolves when
  /// the call may go; throws [ToolDeniedError].
  ///
  /// The mode it is judged by: that of the run [runId] names while it goes or waits (the run of
  /// the chat the app is shown in), else [mode] (that chat's), else the agent's own - what was
  /// last chosen without `forRun`, tightened by whatever stricter was chosen since and never
  /// loosened by a choice made for one chat. Make the call afterwards with
  /// `ConnectedMcp.apps.callAppTool`.
  Future<void> approveAppToolCall(
    AppToolCallRequest call, {
    void Function(AgentEvent event)? onEvent,
    AbortSignal? signal,
    Set<String>? remembered,
    String? runId,
    ToolApprovalMode? mode,
  }) async {
    final grants = remembered ?? _appRemembered;
    final key = appGrantKey(call);
    final state = ApprovalState(
      ToolApprovalConfig(
        // The mode of the run the app is shown beside, else the one named, else the agent's own.
        mode:
            (runId == null ? null : _runApprovals.modeOf(runId, call.readOnly)) ??
            mode ??
            _runApprovals.ownMode(call.readOnly),
        rules: approval.config.rules,
        onRequest: approval.config.onRequest,
        timeoutMs: approval.config.timeoutMs,
      ),
    );
    if (grants.contains(key)) state.remembered.add(call.tool);
    await gateToolCall(
      state,
      toolName: call.tool,
      input: call.input,
      readOnly: call.readOnly,
      app: (server: call.server, tool: call.toolName, resourceUri: call.resourceUri),
      events: ApprovalEvents(
        requested: (req) => onEvent?.call(
          ToolApprovalRequestedEvent(
            id: req.id,
            name: req.toolName,
            input: req.input,
            readOnly: req.readOnly,
            app: req.app,
            rule: req.rule,
          ),
        ),
        resolved:
            ({
              required String id,
              required String name,
              required bool approved,
              String? reason,
              required bool automatic,
            }) => onEvent?.call(
              ToolApprovalResolvedEvent(
                id: id,
                name: name,
                approved: approved,
                reason: reason,
                automatic: automatic,
              ),
            ),
      ),
      signal: signal,
    );
    // "Always allow" chosen now: kept under the app's key.
    if (state.remembered.contains(call.tool)) grants.add(key);
  }

  /// Answer a completion an MCP App asks for (its `sampling/createMessage`) with this agent's
  /// synthesizer model - outside any run, with no tools and none of the agent's context. The
  /// request is checked ([appSamplingRequestOf]), counted against the app's rate limit
  /// (`config.appSampling`), and put to [approve] with what the model will get; only on `true` is
  /// it sent. Its tokens are charged and reported to [onEvent] as a `usage` event of phase `app` -
  /// the ONLY event: the answer goes to the caller, never into memory, an event or a run. Throws
  /// [AppSamplingError] (`rpcCode` is what the app is told), or the model's error.
  Future<Map<String, Object?>> sampleForApp({
    required String server,
    required String resourceUri,
    required Object? params,
    required FutureOr<bool> Function(AppSamplingView view, AbortSignal? signal) approve,
    AbortSignal? signal,
    void Function(AgentEvent event)? onEvent,
    String? sessionId,
  }) async {
    if (!_appSampling.enabled) {
      throw AppSamplingError('disabled', 'This host does not answer sampling requests');
    }
    if (server.isEmpty || resourceUri.isEmpty) throw AppSamplingError('invalid', 'no app named');
    final checked = appSamplingRequestOf(
      params,
      maxTokens: _appSampling.maxTokens,
      maxInputChars: _appSampling.maxInputChars,
      images: true,
    );
    final view = AppSamplingView(
      server: server,
      resourceUri: resourceUri,
      messages: checked.messages,
      systemPrompt: checked.systemPrompt,
      maxTokens: checked.maxTokens,
      requestedMaxTokens: checked.requestedMaxTokens,
      temperature: checked.temperature,
    );
    // Counted before the user is asked: an app cannot put more prompts in front of them.
    final limited = _samplingLimiter.take(
      '$server\u0000$resourceUri',
      DateTime.now().millisecondsSinceEpoch,
    );
    if (limited != null) {
      throw AppSamplingError(
        'rate-limited',
        limited == 'minute'
            ? 'Too many sampling requests: at most ${_appSampling.maxRequestsPerMinute} a minute'
            : 'Too many sampling requests: at most ${_appSampling.maxRequests} for this app',
      );
    }
    log.info(
      'app $resourceUri of $server: a sampling request (${view.messages.length} message(s), up to ${view.maxTokens} tokens)',
    );
    var approved = false;
    try {
      approved =
          await withDeadline(
            Future.sync(() => approve(view, signal)),
            approval.timeoutMs,
            signal,
          ) ==
          true;
    } catch (_) {
      approved = false;
    }
    if (!approved) throw AppSamplingError('denied', 'User rejected sampling request');
    final sid = sessionId ?? _cfg.sessionId;
    void spend(Usage u) {
      _charge(sid, u);
      try {
        onEvent?.call(UsageEvent('app', u));
      } catch (_) {
        // A bad handler must not lose the answer.
      }
    }

    Future<GenerateResult> ask(int maxOutputTokens) async {
      final r = await generate(
        synthesizerModel,
        GenerateOptions(
          system: view.systemPrompt,
          messages: [
            for (final m in view.messages)
              m.role == 'assistant'
                  ? ModelMessage.assistant(m.text)
                  : ModelMessage('user', [
                      if (m.text.isNotEmpty) TextPart(m.text),
                      for (final i in m.images)
                        FilePart(data: base64.decode(i.data), mediaType: i.mimeType),
                    ]),
          ],
          maxOutputTokens: maxOutputTokens,
          temperature: view.temperature,
          abortSignal: signal,
          timeoutMs: _cfg.chatTimeoutMs,
        ),
      );
      spend(r.usage);
      return r;
    }

    final room = _appSampling.reasoningTokens;
    var result = await ask(view.maxTokens + (_samplingThinks ? room : 0));
    if (!_samplingThinks &&
        room > 0 &&
        result.finishReason == 'length' &&
        result.usage.reasoningTokens > 0) {
      _samplingThinks = true;
      log.info(
        'app $resourceUri of $server: the model reasoned its way through the cap - asked again with $room tokens for reasoning',
      );
      result = await ask(view.maxTokens + room);
    }
    return {
      'role': 'assistant',
      'content': {'type': 'text', 'text': result.text},
      'model': synthesizerModel.modelId,
      'stopReason': appSamplingStopReason(result.finishReason),
    };
  }

  /// Skills (name + description) - the host's, and the agent's own lessons, marked `learned`.
  List<Map<String, Object?>> get skills => [
    for (final s in _skills)
      {
        'name': s.name,
        'description': s.description,
        if (s.learned) 'learned': true,
        if (s.mcp != null) 'server': s.mcp!.server,
      },
  ];

  /// The agent's own lessons (`config.learning`), with where each came from. Empty without it.
  List<Skill> listLearnedSkills() => learning?.learned() ?? const [];

  /// Forget one of the agent's lessons (never a host's skill). [onEvent] receives
  /// `skill.forgotten`.
  Future<bool> forgetSkill(String name, [void Function(AgentEvent event)? onEvent]) async =>
      learning == null ? false : learning!.forget(name, onEvent);

  /// Read the lessons' store again (another window wrote to it); a host's skill is never touched.
  Future<List<Skill>> reloadLearnedSkills() async =>
      learning == null ? const [] : learning!.reload();

  /// What the connected MCP servers said about using their tools (`renderMcpInstructions` of the
  /// mounted tools, once): '' when none sent any or `config.mcpInstructions` is false.
  final String mcpInstructions;

  /// `config.orchestrator`, resolved.
  final ResolvedOrchestrator orchestratorSettings;

  /// What the Orchestrator mode's nodes are built from: this agent's own pieces.
  final OrchestratorNodeDeps orchestratorDeps;

  /// `config.decisionModel`, resolved (a spec built into a model). Absent when the feature is off.
  final DecisionModel? decisionModel;

  /// The effective tool selection: 'all' | 'plan-narrowed' | 'search' ('auto' resolved).
  final String strategy;
  final List<ToolCatalogEntryOf> catalog;
  final int toolDefTokens;

  /// Set when this agent IS a helper the model started: what it takes over from its caller.
  final SpawnSeed? seed;
  final ResolvedDynamicSubagents? dynamicSubagents;

  /// Set when this agent is a subagent the host defined: its caller's way to the person.
  final AskUserChannel? askUserRoute;

  /// Whether `spawn_subagent` is this agent's own built-in tool (the prompts name it).
  final bool spawnBuiltIn;

  /// The sandbox's prompt sentences, while `run_js` is mounted (see createAgent).
  final SandboxNotes? sandboxNotes;

  /// The built-in meta-tools' names (`ask_user`).
  final Set<String> builtinNames;

  final AgentConfig config;
  final ResolvedConfig _cfg;
  final LanguageModel plannerModel;
  final LanguageModel executorModel;
  final LanguageModel synthesizerModel;
  final ExecutorTiers? tiers;
  final LanguageModel summaryModel;
  final ToolSet baseTools;

  // The tools that write or delete a workspace file, by their binding (any prefix): the action
  // record keeps the paths they wrote.
  String? _fileOp(String name) {
    final op = fileToolBindingOf(baseTools[name])?.op;
    return op == 'write' || op == 'delete' ? op : null;
  }

  final ApprovalState approval;
  final ({AskUserSettings settings, AskUserHandler? onQuestion})? askUserSettings;
  final AgentLogger log;
  Usage _usage = Usage.empty;
  final Map<String, Usage> _sessionUsage = {};

  /// Tokens this agent has spent since it was built or [resetUsage] was called.
  Usage get usage => _usage;
  Usage sessionUsage([String? sessionId]) =>
      _sessionUsage[sessionId ?? _cfg.sessionId] ?? Usage.empty;
  void resetUsage() {
    _usage = Usage.empty;
    _sessionUsage.clear();
  }

  /// Each run judges its calls in a mode of its own (a helper: in its caller's, [approval]).
  late final RunApprovals _runApprovals = RunApprovals(approval);

  /// Switch the consent policy (the "autopilot" toggle). It applies to the next tool call of the
  /// runs that are going:
  ///
  /// - the run `forRun.runId` names (none, when it names no run that is going or waiting) takes
  ///   it as it is; without `forRun`, the one run there is, when there is just one;
  /// - every other run takes only what is STRICTER (more is asked or refused) than both the
  ///   agent's mode was and the named run's was. A looser or repeated mode changes nothing for
  ///   them: with several runs, choosing autopilot in one chat never runs another's next call
  ///   unseen.
  ///
  /// The agent's own mode is what a run with no `toolApprovalMode` of its own begins with, a
  /// resumed one too, and what [approveAppToolCall] asks by when told neither a run nor a mode.
  /// Only a choice made without `forRun` sets it. One made with it - a `runId`, or
  /// `(runId: null)` from a chat with no run - only ever tightens it: a looser one reaches no
  /// further than the run it names. A stricter one stays in it when that chat goes back to a
  /// looser one the same way: a choice without `forRun`, or a mode per run, undoes it.
  ///
  /// A host that answers several chats at once passes `forRun: (runId: ...)` of the chat the mode
  /// was chosen in, also when that is null (the chat has no run), and passes each chat's mode on
  /// its runs (`RunOptions.toolApprovalMode`) and its app's calls. `forRun: null` is the same as
  /// leaving it out.
  void setToolApprovalMode(ToolApprovalMode mode, {({String? runId})? forRun}) =>
      _runApprovals.choose(mode, forRun);

  /// The agent's own mode, as it judges a write.
  ToolApprovalMode get toolApprovalMode => approval.mode;

  /// The mode a write of that run is judged by now ([readOnly]: a read - they can differ once
  /// both `askAll` and `readOnly` were chosen). Null: no run of the agent's, going or waiting,
  /// has this id.
  ToolApprovalMode? toolApprovalModeOf(String runId, {bool readOnly = false}) =>
      _runApprovals.modeOf(runId, readOnly);

  /// What the executor model takes (`capabilities`): `inputs`, then `vision`, then what is known
  /// about the model; the prompted (text-only) path takes no PDF or file, and a picture only when
  /// the model is known to read it.
  Map<String, bool?> get _accepts {
    final textOnly = selectToolMode(executorModel, _cfg.toolMode) == 'prompted';
    final inputs = config.inputs;
    return {
      'image':
          inputs?.images ??
          config.vision ??
          (textOnly ? supportsImages(executorModel) == true : supportsImages(executorModel)),
      'pdf': inputs?.pdf ?? (textOnly ? false : supportsPdf(executorModel)),
      'file': inputs?.files ?? (textOnly ? false : null),
    };
  }

  /// What the agent's model takes besides text: true / false / null (unknown: tried) per kind.
  ({bool? images, bool? pdf, bool? files}) get capabilities {
    final a = _accepts;
    return (images: a['image'], pdf: a['pdf'], files: a['file']);
  }

  /// Summarise the stored transcript (needs `memory`) now, whatever its size (`force`, default
  /// true): the before / after size and what the summary cost. A manual call (`/compact`).
  ///
  /// With a session lock (`sessionLock`, a shared `memory`) it waits for a run of the session
  /// that is going ([wait], default true; [signal] ends the wait), or - [wait] false - throws
  /// [SessionBusyError] at once: a summary written over a running turn would lose it.
  Future<CompactResult> compact({
    String? sessionId,
    AbortSignal? signal,
    bool force = true,
    bool wait = true,
  }) async {
    final memory = config.memory;
    if (memory == null) return const CompactResult();
    final id = sessionId ?? _cfg.sessionId;
    final hold = await _lockSession(
      RunOptions(sessionId: id, signal: signal),
      mode: !wait || _lockMode == 'fail' ? 'fail' : 'wait',
    );
    try {
      return await _compactSession(id, signal, force);
    } finally {
      await hold?.release();
    }
  }

  Future<CompactResult> _compactSession(String id, AbortSignal? signal, bool force) async {
    final memory = config.memory!;
    final transcript = await memory.load(id);
    final beforeTokens = estimateMessagesTokens(transcript);
    var spent = Usage.empty;
    var fallback = false;
    final summary = summaryCallOptions(config, _cfg.compaction.contextWindowTokens);
    final compacted = await compressHistory(
      transcript,
      summaryModel,
      CompressOptions(
        thresholdTokens: _historyThreshold(
          automaticThreshold(config, _cfg.compaction),
          transcript,
          0,
        ),
        keepRecent: _cfg.compaction.keepRecentTurns,
        summaryMaxTokens: summary.summaryMaxTokens,
        defaultMaxTokens: summary.defaultMaxTokens,
        thinkingMaxTokens: summary.thinkingMaxTokens,
        reasons: summary.reasons,
        onReasoned: summary.onReasoned,
        onFallback: () => fallback = true,
        maxInputTokens: (_cfg.compaction.contextWindowTokens * 0.6).floor(),
        force: force,
        timeoutMs: _cfg.chatTimeoutMs,
        abortSignal: signal,
        onUsage: (u) {
          spent = spent + u;
          _charge(id, u);
        },
      ),
    );
    // Never a fallback in the store: without a summary nothing was compacted.
    if (identical(compacted, transcript) || fallback) {
      return CompactResult(beforeTokens: beforeTokens, afterTokens: beforeTokens, usage: spent);
    }
    await memory.replace(id, compacted);
    return CompactResult(
      compacted: true,
      beforeTokens: beforeTokens,
      afterTokens: estimateMessagesTokens(compacted),
      usage: spent,
    );
  }

  // The threshold for a compaction of the transcript (`reachableThreshold`): the recent messages
  // stay as they are, the rest is folded into one summary.
  int _historyThreshold(int threshold, List<StoredMessage> messages, int fixed) {
    final from = math.max(0, messages.length - _cfg.compaction.keepRecentTurns);
    final kept = estimateMessagesTokens(messages.sublist(from));
    return reachableThreshold(
      threshold,
      _cfg.compaction.thresholdTokens,
      fixed + kept,
      estimateMessagesTokens(messages) - kept,
      summaryTokens(config, _cfg.compaction.contextWindowTokens),
    );
  }

  /// The window the agent fits its runs into.
  int get contextWindowTokens => _cfg.compaction.contextWindowTokens;

  /// The estimated size of a prompt past which a run compacts it (`compactionThresholdTokens`):
  /// it can come down once a model is seen to reason.
  int get compactionThresholdTokens => automaticThreshold(config, _cfg.compaction);

  /// The effective tool selection ('auto' resolved).
  String get toolStrategy => strategy;

  @override
  List<ToolCatalogEntry> listTools() => [
    for (final e in baseTools.entries)
      ToolCatalogEntry(name: e.key, description: e.value.description, readOnly: e.value.readOnly),
  ];

  /// Which mode a request would be carried out in under `mode: 'auto'` (`agent.chooseMode`): the
  /// triage with the graph as a third answer, asked on its own - no run, no tool, nothing
  /// remembered. The decision model first (when there is one and `decision.triage` is not off),
  /// else the language model, else - whatever fails - the plan mode. What the question cost is
  /// counted in the agent's and the session's usage. [history] defaults to the memory's
  /// transcript of [sessionId], when there is one.
  Future<ModeChoice> chooseMode({
    required String input,
    List<StoredMessage>? history,
    String? sessionId,
    AbortSignal? signal,
  }) async {
    signal?.throwIfAborted();
    final sid = sessionId ?? _cfg.sessionId;
    var past = history;
    final memory = config.memory;
    if (past == null && memory != null) {
      try {
        past = await memory.load(sid);
      } catch (_) {
        // persistence is best-effort
      }
    }
    final events = <AgentEvent>[];
    final ctx = AgentContext(
      config: _cfg,
      raw: config,
      plannerModel: plannerModel,
      executorModel: executorModel,
      tiers: tiers,
      synthesizerModel: synthesizerModel,
      sandbox: sandboxNotes,
      plannerMode: selectToolMode(plannerModel, _cfg.toolMode),
      executorMode: selectToolMode(executorModel, _cfg.toolMode),
      tools: baseTools,
      toolCatalog: '',
      prompts: (config.prompts ?? const Prompts()).over(defaultPrompts),
      emit: (event) {
        if (event is! UsageEvent) events.add(event);
      },
      log: log,
      signal: signal,
      state: () async => null,
      history: past ?? const [],
      caching: resolveCaching(config.promptCaching),
      decisionModel: decisionModel,
      mcpInstructions: mcpInstructions.isNotEmpty ? mcpInstructions : null,
    );
    final triage = await triageRun(ctx, input, graph: true);
    var usage = Usage.empty;
    for (final u in [triage.decisionUsage, triage.usage]) {
      if (u != null && (u.totalTokens > 0 || (u.decisionCalls ?? 0) > 0)) {
        usage = usage + u;
        _charge(sid, u);
      }
    }
    // A stop during the question: what it cost is counted, the answer is not given.
    signal?.throwIfAborted();
    events.add(
      TriageDecidedEvent(
        planning: triage.planning,
        reason: triage.reason,
        by: triage.by,
        mode: triage.mode,
      ),
    );
    return ModeChoice(
      mode: triage.mode == 'orchestrator' ? 'orchestrator' : 'plan',
      planning: triage.planning,
      reason: triage.reason,
      by: triage.by,
      usage: usage,
      events: events,
    );
  }

  /// A closed question about a text, outside any run, for a host's own judgement:
  /// `config.decisionModel` first, else the light tier's model (`executorTiers`), else the
  /// planner's; no tools, no memory, nothing of the agent's context. Its tokens count in [usage] /
  /// [sessionUsage] - of [sessionId], by default `config.sessionId` - and reach [onEvent] as
  /// `usage` events of phase `'app'`. [timeoutMs] is for the whole of it (default `chatTimeoutMs`;
  /// 0 = no limit). Answers the id of the chosen option, or null: an answer that is none, a
  /// failure, a stop or the time up. It never throws.
  Future<String?> decide(
    ClosedQuestion question, {
    AbortSignal? signal,
    int? timeoutMs,
    String? sessionId,
    void Function(AgentEvent event)? onEvent,
  }) async {
    final sid = sessionId ?? _cfg.sessionId;
    final bounded = timeoutSignal(signal, timeoutMs ?? _cfg.chatTimeoutMs);
    try {
      return await decideClosed(
        model: tiers?.byTier[ModelTier.light]?.model ?? plannerModel,
        decisionModel: decisionModel,
        decision: config.decision,
        temperature: _cfg.temperature,
        question: question,
        spend: (usage) {
          _charge(sid, usage);
          try {
            onEvent?.call(UsageEvent('app', usage));
          } catch (_) {
            // A bad handler must not lose the answer.
          }
        },
        signal: bounded,
      );
    } finally {
      if (!identical(bounded, signal)) bounded?.dispose();
    }
  }

  void _charge(String sessionId, Usage u) {
    _usage = _usage + u;
    _sessionUsage[sessionId] = (_sessionUsage[sessionId] ?? Usage.empty) + u;
  }

  /// What every call carries whatever the transcript (`promptOverheadTokens`): the stage
  /// instructions, the host's system prompt, the tool definitions.
  int _fixedPromptTokens([List<Skill> active = const []]) {
    // Under tool search only a few definitions are sent at a time (SEARCH_TOOLS_ALLOWANCE).
    final tools = strategy == 'search' && toolDefTokens > 3000 ? 3000 : toolDefTokens;
    // 1500: the base allowance of the TypeScript cores; the skills' index and active ones.
    return 1500 +
        estimateTokens(mcpInstructions) +
        estimateTokens(config.systemPrompt ?? '') +
        tools +
        estimateTokens('${renderSkillIndex(_skills)}\n${renderActiveSkills(active)}');
  }

  String _plannerCatalog() => strategy == 'search'
      ? renderSearchCatalog(catalog)
      : renderCatalog(baseTools, (n) => baseTools[n] != null ? schemaHintOf(baseTools[n]!) : null);

  @override
  Future<({String finalText, bool stopped})> runHelper(
    String goal, {
    AbortSignal? signal,
    void Function(AgentEvent event)? onEvent,
  }) async {
    final r = await run(goal, RunOptions(signal: signal, onEvent: onEvent));
    return (finalText: r.finalText, stopped: r.stopped);
  }

  /// Run one goal to its answer.
  @override
  Future<RunResult> run(String goal, [RunOptions opts = const RunOptions()]) async {
    // Taken first: what another run's handler starts while this one waits is not its child.
    final caller = seed?.caller ?? takeCaller();
    final port = opts.control;
    final track = _RunTrack();
    // Its consent mode, from now: a mode chosen while it waits for its session counts. A helper
    // has its caller's.
    final consent = seed == null
        ? _runApprovals.open(opts.toolApprovalMode, opts.runId ?? opts.resumeFromRunId, opts.signal)
        : null;
    SessionHold? hold;
    try {
      hold = await _lockSession(opts, held: caller?.sessionLocks);
    } catch (err) {
      consent?.end();
      if (opts.signal?.aborted != true) rethrow;
      // Stopped while it waited: the run never started.
      _announce(opts.onEvent, StoppedEvent());
      return RunResult(
        runId: opts.resumeFromRunId ?? opts.runId ?? randomUuid(),
        goal: goal.trim(),
        plan: const Plan(thought: '', steps: []),
        trace: [],
        stopped: true,
      );
    }
    if (hold != null) {
      final held = hold;
      track.hold = held;
      track.end = (stopped) {
        track.relay?.end(stopped);
        return held.release();
      };
    }
    var stopped = false;
    try {
      RunResult result;
      try {
        result = await _runCore(goal, opts, port, track, consent, caller);
      } catch (err) {
        // Unreachable by design (the core reports its own failures), but a run with a checkpoint
        // must still be closed out, not left looking as if it is executing.
        (track.port ?? port)?.detach();
        track.error ??= errorMessage(err);
        await track.complete?.call(null);
        rethrow;
      }
      final read = track.port ?? port;
      if (read != null) result.undelivered = read.detach();
      await track.complete?.call(result);
      stopped = result.stopped;
      return result;
    } finally {
      consent?.end();
      track.settle?.call();
      // Its last write is done: the other instances hear it is over, and the session is free -
      // before run() completes, so the next run of the session finds it free.
      await track.end?.call(stopped);
    }
  }

  // ── `sessionLock` ──

  /// The scope a shared `memory` lives in (null: nothing is shared, nothing is locked).
  SyncScope? get _sharedScope {
    final memory = config.memory;
    return memory is SharedStore ? (memory as SharedStore).sync : null;
  }

  String get _lockMode => config.sessionLock ?? 'wait';
  bool _warnedNoLocks = false;
  bool _warnedBusy = false;

  void _announce(AgentEventHandler? onEvent, AgentEvent event) {
    try {
      onEvent?.call(event);
    } catch (_) {
      // A bad handler must not break the run.
    }
  }

  SessionHold? _noLocks(String why) {
    if (!_warnedNoLocks) {
      _warnedNoLocks = true;
      log.warn('sessionLock: $why - runs of one session in two instances are not kept apart');
    }
    return null;
  }

  /// `sessionLock`: take the session's lock before the run reads or writes anything of it, so
  /// that what the lookups see is what the run before it left. Null when nothing is locked (no
  /// shared memory, `'off'`, no lock manager, or the caller already holds it - a subagent).
  /// Throws [SessionBusyError] (`'fail'`) and an [AbortError] (stopped while it waited).
  Future<SessionHold?> _lockSession(RunOptions given, {String? mode, List<String>? held}) async {
    final scope = _sharedScope;
    if (scope == null || _lockMode == 'off') return null;
    // A malformed id is refused before any wait, as without the lock.
    if (given.runId != null) assertSafeRunId(given.runId, 'runId');
    final sessionId = given.resumeFromRunId != null
        ? (await resolveResume(config.persistence, given.resumeFromRunId))!.sessionId
        : (given.sessionId ?? _cfg.sessionId);
    final name = sessionLockName(scope.dbName, sessionId);
    if (held?.contains(name) ?? false) return null;
    final locks = scope.tab.locks;
    if (locks == null) return _noLocks('this platform has no lock manager');
    final taken = await acquireSessionLock(
      locks: locks,
      tab: scope.tab,
      name: name,
      sessionId: sessionId,
      mode: mode ?? (_lockMode == 'fail' ? 'fail' : 'wait'),
      signal: given.signal,
      onBusy: (heldBy) {
        // Said once per agent where a host may not listen for `session.busy`: a run that waits
        // with nothing on screen looks hung.
        final where = heldBy == 'this-tab' ? 'in this tab' : 'in another tab';
        if (!_warnedBusy) {
          _warnedBusy = true;
          log.warn(
            'session "$sessionId" is already running $where: this run waits for it (sessionLock \'wait\'; \'fail\' refuses, \'off\' runs both)',
          );
        } else {
          log.info('session "$sessionId" is running $heldBy; waiting for it');
        }
        _announce(given.onEvent, SessionBusyEvent(sessionId, heldBy));
      },
    );
    // The platform refused the lock: as if there were none.
    final hold = taken.hold;
    if (taken.unavailable != null || hold == null) {
      return _noLocks('the lock manager refused (${errorMessage(taken.unavailable)})');
    }
    if (taken.waitedMs != null) {
      _announce(given.onEvent, SessionAcquiredEvent(sessionId, taken.waitedMs!));
    }
    return hold;
  }

  Future<RunResult> _runCore(
    String goal,
    RunOptions opts,
    RunControl? hostControl,
    _RunTrack track,
    RunApproval? consent,
    RunCaller? caller,
  ) async {
    final cfg = _cfg;
    final persistence = config.persistence;
    // Validated BEFORE anything is emitted or spent: a bad id throws to the caller.
    final ownRunId = await resolveRunId(persistence, opts.runId, opts.resumeFromRunId);
    final resumed = await resolveResume(persistence, opts.resumeFromRunId);
    // Messages the checkpoint of a graph still had queued (the last of its `userUpdates`): back in
    // the queue - of a control of the run's own when the host gave none.
    final saved = resumed?.userUpdates ?? const [];
    final queued = resumed?.orchestrator?['queued'];
    final queuedThen = queued is List ? queued.take(saved.length).toList() : const <Object?>[];
    final waiting = [
      for (final (i, m) in queuedThen.indexed)
        (
          text: saved[saved.length - queuedThen.length + i].text,
          origin: m is Map && m['origin'] == 'another-tab' ? 'another-tab' : null,
          context: m is Map && m['context'] is Map
              ? (m['context'] as Map).cast<String, Object?>()
              : null,
        ),
    ];
    final port = hostControl ?? (waiting.isEmpty ? null : createRunControl());
    track.port = port;
    // A resumed run is the SAME run: its goal, session and id come from the checkpoint.
    final sessionId = resumed?.sessionId ?? opts.sessionId ?? cfg.sessionId;
    final runId = resumed?.runId ?? ownRunId ?? randomUuid();
    final hold = track.hold;
    final scope = _sharedScope;
    if (hold != null && scope != null && sessionLockName(scope.dbName, sessionId) != hold.name) {
      throw StateError(
        'persistence changed the session of run "$runId" while it waited for it; refusing to run it',
      );
    }
    // The session's runner relays the run to the other instances and answers them (a message, a
    // stop).
    final relayConfig = config.sessionRelay;
    if (hold != null && scope != null && relayConfig != false) {
      track.relay = startSessionRelay(
        tab: scope.tab,
        dbName: scope.dbName,
        sessionId: sessionId,
        runId: runId,
        remoteControl: relayConfig is SessionRelayConfig ? relayConfig.control : true,
        control: opts.control,
        signal: opts.signal,
      );
    }
    final relay = track.relay;
    if (relay != null) opts = _withSignal(opts, relay.signal);
    // From here the run is one of those going: what a mode chosen now does to it is its own.
    consent?.start(runId, opts.signal);
    final runApproval = consent?.state ?? approval;
    // A run another one started (a helper, a subagent's) tells its tools the session of the run
    // the HOST started, not its own.
    final toolSessionId = caller?.sessionId ?? sessionId;
    final runKey = caller?.runKey ?? Object();
    // One count of the questions MCP servers ask the user per run the HOST started: a helper's
    // and a subagent's calls count on it too.
    final elicitations = this.seed?.elicitations ?? caller?.elicitations ?? AskedCount(0);
    // One set of answers about sites per run the HOST started, too.
    final sites = caller?.sites ?? SiteRun();
    // What the run's subagents run under: its callers' locks and its own.
    final sessionLocks = <String>[...?caller?.sessionLocks, ?hold?.name];
    // `attempt` is 1 for a fresh run and one more for every resume; `seq` counts the events of
    // one attempt from 1 - (attempt, seq) is their total order across crashes.
    final attempt = resumed != null ? resumeAttemptOf(resumed) : 1;
    var seq = 0;
    var personAnswers = 0;
    // What the turn DID, read from its own events as they are emitted (and, resuming, from the
    // calls of the steps already done): the session memory keeps it with the answer.
    final actions = createActionRecorder(fileOp: _fileOp);
    for (final done in resumed?.trace ?? const <StepResult>[]) {
      done.toolCalls.forEach(actions.add);
    }
    void emit(AgentEvent event) {
      actions.observe(event);
      if (event is UserQuestionAnsweredEvent &&
          !event.automatic &&
          (event.action == 'choice' || event.action == 'other')) {
        personAnswers += 1;
      }
      seq += 1;
      event.seq = seq;
      event.attempt = attempt;
      try {
        opts.onEvent?.call(event);
      } catch (_) {
        // A bad handler must not break the run.
      }
      relay?.event(event);
    }

    // The resumed attempt goes on record before it says anything: a crash before its first
    // checkpoint must not let the next resume reuse the number.
    if (resumed != null) {
      await recordResume(persistence, resumed, attempt, (m) => log.warn(m));
    }
    var text = (resumed?.goal ?? goal).trim();
    final startedAt = resumed?.startedAt ?? DateTime.now().millisecondsSinceEpoch;
    var usage = resumed?.usage ?? Usage.empty;
    final result = RunResult(
      runId: runId,
      goal: text,
      plan: resumed?.plan ?? const Plan(thought: '', steps: []),
      trace: [...?resumed?.trace],
      steps: resumed?.trace.length ?? 0,
      applied: resumed?.applied ?? 0,
      usage: usage,
    );
    if (text.isEmpty) return result;
    // The page context: the checkpoint's on resume, else this run's, cleaned against the config.
    var pageContext = resumed != null
        ? resumed.pageContext
        : cleanPageContext(opts.context, pageContextConfig);
    final pageNote = pageContextNote(pageContext);
    if (pageNote.isNotEmpty) result.pageNote = pageNote;
    // The skills active in this run (read live: a lesson written mid-run may be picked).
    bool hasSkill(String name) => _skills.any((s) => s.name == name);
    final activeSkillNames = <String>{...?resumed?.skills.where(hasSkill)};
    // The MCP skills this run let into its context, and refused (the person's consent).
    final skillRun = McpSkillRunConsent();
    result.skills = [...activeSkillNames];
    List<Skill> activeSkills() => [
      for (final s in _skills)
        if (activeSkillNames.contains(s.name)) s,
    ];
    void activateSkill(String name, String by) {
      if (activeSkillNames.contains(name) || !hasSkill(name)) return;
      final skill = _skills.firstWhere((s) => s.name == name);
      // An MCP skill is active only once its instructions were read, verified and let into THIS
      // run's context (the person's consent).
      if (isMcpSkill(skill) && !isMcpSkillAllowed(skill, skillRun)) return;
      activeSkillNames.add(name);
      result.skills = [...activeSkillNames];
      emit(
        JsonAgentEvent({
          'type': 'skill.activated',
          'name': name,
          'by': by,
          if (skill.mcp != null) 'server': skill.mcp!.server,
        }),
      );
    }

    Future<String?> state() async => config.describeState?.call();
    bool isAborted() => opts.signal?.aborted == true;
    // The budget this run shares with others (a task board's): a helper's is its caller's.
    final sharedBudget = (port ?? this.seed?.control)?.budget;
    if (sharedBudget != null) track.settle = () => sharedBudget.settle(track);
    void bumpUsage(Usage u, UsagePhase phase) {
      // What the step had in flight is charged from here on, not counted twice.
      if (phase == 'execute') track.settle?.call();
      usage = usage + u;
      _charge(sessionId, u);
      result.usage = usage;
      emit(UsageEvent(phase, u));
    }

    Future<void> remember(StoredMessage msg) async {
      final memory = config.memory;
      if (memory == null) return;
      try {
        await memory.append(sessionId, msg);
      } catch (_) {
        // Persistence is best-effort.
      }
    }

    // The assistant's turn as memory keeps it: the answer and, on its last line, the runner's
    // record of what the turn did. A turn that ended without an answer (stopped, failed) keeps
    // its record too - when a tool ran; with none there is nothing to keep. Once a run.
    var turnKept = false;
    Future<void> rememberTurn(String answer, [String? ended]) async {
      if (turnKept) return;
      turnKept = true;
      final record = actions.record();
      if (record != null) result.actionRecord = record;
      if (answer.isEmpty && record == null) return;
      await remember(
        StoredMessage(role: 'assistant', content: withActionRecord(answer, record, ended)),
      );
    }

    final userUpdates = <({String text, bool reconciled})>[
      ...saved.take(saved.length - waiting.length),
    ];
    final reconciled = <int>{
      for (var i = 0; i < userUpdates.length; i += 1)
        if (userUpdates[i].reconciled) i,
    };
    PlanStep? currentStep;
    var escalationCount = resumed?.escalations ?? 0;
    StepWrites? stepWrites;
    final clock = WaitClock();
    // A call waiting behind ANOTHER run's (`ToolRunContext.holdForTurn`) stops this run's clock
    // and the clock of every run above it: those are waiting for this call.
    void Function() holdForTurn() {
      final own = clock.pause();
      final above = caller?.holdForTurn?.call();
      return () {
        own();
        above?.call();
      };
    }

    final counter = CallCounter(cfg.maxToolCalls, resumed?.toolCalls ?? 0);
    final seed = this.seed;
    // The MCP skills this run acts on, and those of the run that started it (a helper works for
    // its caller's skill too): while there is one, a tool that runs code is always asked.
    List<String> mcpSkillsActing() => [
      ...{...activeSkillNames.where(isMcpSkillName), ...?seed?.mcpSkills?.call()},
    ];
    // A helper's call also counts on the run that started it, all the way up: it cannot make a
    // call its parent has no budget left for.
    final void Function() countCall = seed != null
        ? () {
            if (counter.exhausted) counter.count();
            seed.countParent();
            counter.count();
          }
        : counter.count;
    // The mode of this run: a helper never orchestrates (its config has no mode), a resume keeps
    // the mode it started in.
    final runMode = seed != null
        ? 'plan'
        : resumed != null
        ? (resumed.orchestrator != null ? 'orchestrator' : 'plan')
        : resolveAgentMode(opts.mode ?? config.mode);
    final spawnRun = dynamicSubagents != null || seed != null || runMode != 'plan'
        ? createSpawnRun(
            dynamicSubagents,
            seed,
            spawned: resumed?.subagentsSpawned ?? 0,
            usage: () => usage,
            toolCalls: () => counter.calls,
            countCall: countCall,
            stepWrites: () => stepWrites,
            thinking: opts.thinking,
            approval: runApproval,
            caller: RunCaller(
              sessionId: toolSessionId,
              holdForTurn: holdForTurn,
              runKey: runKey,
              elicitations: elicitations,
              sites: sites,
            ),
          )
        : null;
    // The run's way to the person: a helper's is its caller's (one count for the whole tree), a
    // subagent's the calling run's (`routeAskUser`, marked), the host's run makes its own.
    final askSettings = askUserSettings;
    final AskUserChannel? askChannel = !builtinNames.contains(askUserTool)
        ? null
        : seed != null
        ? seed.askUser
        : (askUserRoute ??
              AskUserChannel(
                handler: askSettings!.onQuestion!,
                settings: askSettings.settings,
                asked: resumed?.questionsAsked ?? 0,
              ));
    // Tool search: what `find_tools` found in this run, most recent last.
    final discovered = <String>[...?resumed?.discovered];
    // How an MCP skill's text gets in: the agent's consent, the session's grants (a helper shares
    // its caller's approval state, and so the grants), this run's record, and the question - the
    // same gate as a tool call's, the run's clock stopped while a person decides.
    final skillScope = McpSkillConsentScope(
      agentConsent: mcpSkillConsent,
      grants: approval.mcpSkillGrants,
      run: skillRun,
      ask: (input, skill, signal) async {
        final a = await askMcpSkillConsent(
          approval,
          input: input,
          skill: skill,
          step: currentStep,
          subagent: seed?.subagent,
          events: ApprovalEvents(
            requested: (req) => emit(
              ToolApprovalRequestedEvent(
                id: req.id,
                name: req.toolName,
                input: req.input,
                readOnly: req.readOnly,
                step: req.step,
                subagent: req.subagent,
                skill: req.skill,
                rule: req.rule,
              ),
            ),
            resolved:
                ({
                  required String id,
                  required String name,
                  required bool approved,
                  String? reason,
                  required bool automatic,
                }) => emit(
                  ToolApprovalResolvedEvent(
                    id: id,
                    name: name,
                    approved: approved,
                    reason: reason,
                    automatic: automatic,
                  ),
                ),
            wait: clock.pause,
          ),
          signal: signal ?? opts.signal,
        );
        return McpSkillAnswer(
          approved: a.approved,
          remember: a.remember,
          reason: a.reason,
          by: a.by,
        );
      },
    );
    // A resumed run's MCP skills are read again (and verified, and let in) before they are
    // active again; one that cannot be is left out.
    if (activeSkillNames.any(isMcpSkillName)) {
      await prepareMcpSkills(_skills, activeSkillNames, log.warn, skillScope, opts.signal);
      activeSkillNames.removeWhere((name) {
        final i = _skills.indexWhere((s) => s.name == name);
        return i >= 0 && isMcpSkill(_skills[i]) && !isMcpSkillAllowed(_skills[i], skillRun);
      });
      result.skills = [...activeSkillNames];
    }
    // Pages web_fetch reads in this run: provenance for any lesson the run writes.
    final fetched = <String>[];
    final builtins = <String, AgentTool>{
      if (_skills.isNotEmpty || learning != null)
        ...createSkillTools(
          _skills,
          (s) => activateSkill(s.name, 'tool'),
          mcpSkillSources.isEmpty
              ? null
              : SkillToolsMcp(sources: mcpSkillSources, scope: skillScope, memory: mcpSkillMemory),
        ),
      if (askChannel != null)
        askUserTool: createAskUserTool(askChannel.settings.maxPerRun, (m) => log.warn(m)),
      if (strategy == 'search')
        findToolsName: createFindToolsTool(() => catalog, (query, names) {
          for (final n in names) {
            discovered
              ..remove(n)
              ..add(n);
          }
          emit(ToolsDiscoveredEvent(step: currentStep, query: query, names: names));
        }, (n) => baseTools[n] != null ? schemaHintOf(baseTools[n]!) : null),
    };
    // media.viewGenerated: the pictures generate_image makes in this run, for its model.
    final pictureDesk = media?.pictures != null && baseTools[generateImageTool] != null
        ? GeneratedPictures()
        : null;
    final tools = wrapToolsForRun(
      {...baseTools, ...builtins},
      WrapToolsOptions(
        sessionLocks: () => sessionLocks,
        pictures: pictureDesk,
        mcpSkills: mcpSkillsActing,
        fetched: fetched,
        approval: runApproval,
        builtins: builtinNames,
        emit: emit,
        step: () => currentStep,
        signal: opts.signal,
        addUsage: (u, [phase]) => bumpUsage(u, phase ?? 'subagent'),
        usage: () => usage,
        countCall: countCall,
        maxToolOutputChars: cfg.compaction.maxToolOutputChars,
        runId: runId,
        sessionId: toolSessionId,
        stepWrites: () => stepWrites,
        clock: clock,
        holdForTurn: holdForTurn,
        runKey: runKey,
        askUser: askChannel,
        control: port ?? seed?.control,
        spawn: spawnRun,
        subagent: seed?.subagent,
        delegated: caller?.delegated,
        elicitations: elicitations,
        sites: sites,
      ),
    );

    // A message of the user goes into the run's record (a resume keeps it); returns what says so.
    void Function() record(QueuedMessage m, String at, {bool weighed = false}) {
      if (weighed) reconciled.add(userUpdates.length);
      userUpdates.add((text: m.text, reconciled: weighed));
      // A context sent with the message replaces the run's: only the latest one is shown.
      final sent = m.context != null ? cleanPageContext(m.context, pageContextConfig) : null;
      if (sent != null) pageContext = sent;
      return () {
        emit(MessageDeliveredEvent(m.id, m.text, at, origin: m.origin));
        log.info('message from the user (delivered at $at):', m.text);
        if (sent != null) {
          emit(PageContextEvent(keys: pageContextKeys(sent), at: 'message', dropped: sent.dropped));
        }
        unawaited(
          remember(
            StoredMessage(
              role: 'user',
              content: withPageContextNote(neutralizeActionRecords(m.text), sent),
            ),
          ),
        );
      };
    }

    // One still queued, as a checkpoint keeps it beside its text (its context cleaned, as the run's).
    Map<String, Object?> queuedRecord(QueuedMessage m) {
      final context = m.context != null ? cleanPageContext(m.context, pageContextConfig) : null;
      return {
        'origin': ?m.origin,
        if (context != null) 'context': {for (final (k, v) in context.entries) k: v},
      };
    }

    List<QueuedMessage> deliver(String at) {
      if (port == null) return const [];
      final taken = port.drain();
      for (final m in taken) {
        record(m, at)();
      }
      return taken;
    }

    // A node of a graph at work is told what the person sent the run, at its own next round. It
    // needs no weighing here: the graph editor of the run weighs it at the wave's boundary.
    final steer = port == null ? seed?.steer : null;
    List<String> steered() {
      final fresh = steer?.call() ?? const [];
      for (final m in fresh) {
        reconciled.add(userUpdates.length);
        userUpdates.add((text: m.text, reconciled: true));
        emit(MessageDeliveredEvent(m.id, m.text, 'round', origin: m.origin));
      }
      return [for (final m in fresh) m.text];
    }

    LimitBreach? breach([Usage? extra]) {
      final b = checkLimits(extra != null ? usage + extra : usage, cfg.limits);
      if (b != null) return b;
      if (counter.exhausted) {
        return LimitBreach(kind: 'tool-calls', tokens: counter.calls, cap: cfg.maxToolCalls);
      }
      return sharedBudget?.breach(track, extra);
    }

    emit(
      RunStartEvent(
        goal: text,
        runId: runId,
        resumed: resumed == null
            ? null
            : (completedSteps: resumed.trace.length, remainingSteps: resumed.remaining.length),
      ),
    );
    final startContext = pageContext;
    if (resumed == null && startContext != null) {
      emit(
        PageContextEvent(
          keys: pageContextKeys(startContext),
          at: 'run',
          dropped: startContext.dropped,
        ),
      );
    }
    port?.attach(emit, waiting);
    var images = [...?opts.images, ...?opts.files];
    // Audio the user attached is transcribed once, here, and travels as text from now on (a
    // resumed run's saved goal already carries it); the other attachments go on as before.
    final heardBy = media;
    if (heardBy != null && heardBy.transcribes && resumed == null && images.isNotEmpty) {
      try {
        final heard = await heardBy.attach(
          text,
          images,
          MediaRun(
            emit: emit,
            signal: opts.signal,
            addUsage: (u, [_]) => bumpUsage(u, 'media'),
            usage: () => usage,
            runId: runId,
          ),
        );
        text = heard.goal;
        images = heard.rest;
      } catch (err) {
        if (isAborted()) {
          emit(StoppedEvent());
          result.stopped = true;
          return result;
        }
        // A file that cannot be transcribed ends the run with a message a user can act on.
        final message = errorMessage(err);
        log.warn(message);
        emit(ErrorEvent(phase: 'run', error: message));
        result.finalText = message;
        return result;
      }
    }
    final accepts = _accepts;
    final refusedKind = images.map(attachmentKind).where((k) => accepts[k] == false).firstOrNull;
    if (refusedKind != null) {
      // Fail before spending a single token, with a message a user can act on.
      final err = unsupportedAttachment(
        modelLabel(executorModel),
        refusedKind,
        selectToolMode(executorModel, _cfg.toolMode) == 'prompted'
            ? 'it runs in the text-only prompted tool mode'
            : null,
      );
      log.warn(err.message);
      emit(ErrorEvent(phase: 'run', error: err.message));
      result.finalText = err.message;
      return result;
    }

    var history = <StoredMessage>[];
    final memory = config.memory;
    if (memory != null && resumed == null) {
      try {
        history = await memory.load(sessionId);
      } catch (_) {
        // Persistence is best-effort.
      }
    }
    final byTokens = config.compaction != null;
    // The window holds the fixed prompt (stage instructions, tool definitions) as well as the
    // transcript and the step log: compaction is judged on all of it.
    final fixed = _fixedPromptTokens(activeSkills());
    int minus(int a, int b) => a - b < 1 ? 1 : a - b;
    final summaryInputTokens = (cfg.compaction.contextWindowTokens * 0.6).floor();
    // One attempt a run: once the summariser has written none, the rest of the run compacts
    // without asking it (and without paying for it again).
    var summaryFailed = false;
    if (memory != null && byTokens && cfg.compaction.auto && history.isNotEmpty) {
      final before = estimateMessagesTokens(history);
      final threshold = _historyThreshold(
        automaticThreshold(withRunThinking(config, opts.thinking), cfg.compaction),
        history,
        fixed,
      );
      if (before + fixed > threshold) {
        var fallback = false;
        final summary = summaryCallOptions(config, cfg.compaction.contextWindowTokens);
        final compacted = await compressHistory(
          history,
          summaryModel,
          CompressOptions(
            thresholdTokens: minus(threshold, fixed),
            keepRecent: cfg.compaction.keepRecentTurns,
            summaryMaxTokens: summary.summaryMaxTokens,
            defaultMaxTokens: summary.defaultMaxTokens,
            thinkingMaxTokens: summary.thinkingMaxTokens,
            reasons: summary.reasons,
            onReasoned: summary.onReasoned,
            onSummaryFailed: () => summaryFailed = true,
            onFallback: () => fallback = true,
            maxInputTokens: summaryInputTokens,
            timeoutMs: cfg.chatTimeoutMs,
            abortSignal: opts.signal,
            onUsage: (u) => bumpUsage(u, 'compact'),
          ),
        );
        if (!identical(compacted, history)) {
          history = compacted;
          // A fallback is for what this run sends: the stored transcript stays whole, so that a
          // later run summarises it.
          if (!fallback) {
            try {
              await memory.replace(sessionId, compacted);
            } catch (_) {}
          }
          emit(
            ContextCompactedEvent(
              scope: 'history',
              beforeTokens: before,
              afterTokens: estimateMessagesTokens(compacted),
              fallback: fallback,
            ),
          );
        }
      }
    }

    final ctx = AgentContext(
      config: cfg,
      // The run's thinking (`RunOptions.thinking`) in place of the config's.
      raw: withRunThinking(config, opts.thinking),
      plannerModel: plannerModel,
      executorModel: executorModel,
      tiers: tiers,
      synthesizerModel: synthesizerModel,
      sandbox: sandboxNotes,
      plannerMode: selectToolMode(plannerModel, cfg.toolMode),
      executorMode: selectToolMode(executorModel, cfg.toolMode),
      tools: tools,
      toolCatalog: _plannerCatalog(),
      prompts: (config.prompts ?? const Prompts()).over(defaultPrompts),
      emit: emit,
      log: log,
      signal: opts.signal,
      clock: clock,
      state: state,
      history: history,
      strategy: toolStrategy,
      caching: resolveCaching(config.promptCaching),
      askUser: askChannel != null,
      subagents: spawnBuiltIn,
      decisionModel: decisionModel,
      discovered: () => discovered,
      builtinTools: builtinNames,
      toolHint: (n) => tools[n] != null ? schemaHintOf(tools[n]!) : null,
      overBudget: (extra) => breach(extra) != null,
      setCurrentStep: (s) => currentStep = s,
      userUpdates: () => [for (final u in userUpdates) u.text],
      takeRoundUpdates: port != null
          ? () => [for (final m in deliver('round')) m.text]
          : steer != null
          ? steered
          : null,
      updatesShared: steer != null,
      pageContext: () => renderPageContext(pageContext),
      pictures: pictureDesk == null
          ? null
          : (
              desk: pictureDesk,
              setting: media?.pictures?.setting,
              // The executor's answer is the attachments' (the host's `inputs` / `vision`
              // included); a tier's model is judged the same way.
              readsImages: (LanguageModel model) => identical(model, executorModel)
                  ? accepts['image']
                  : (config.inputs?.images ?? config.vision ?? supportsImages(model)),
            ),
      mcpInstructions: mcpInstructions.isNotEmpty ? mcpInstructions : null,
      skills: _skills,
      activeSkills: activeSkills,
      learning: learning == null
          ? null
          : (
              nudge: config.learning is LearningConfig
                  ? (config.learning as LearningConfig).nudge
                  : true,
              tools: learning!.tools.keys.toList(),
            ),
      images: images.isNotEmpty ? images : null,
      messageNote: _messageNoteOf([
        // No file now, but one in an earlier turn: the model is told, or it answers about a
        // picture it only read the name of.
        images.isEmpty && history.any((m) => m.role == 'user' && hasAttachedMark(m.content))
            ? noAttachmentNote
            : '',
        opts.byVoice == true ? spokenRequestNote : '',
        switch (opts.readAloudUpTo) {
          final heard? => readAloudNote(heard),
          null => '',
        },
      ]),
    );
    // Memory is text: an image is remembered by its name, not its pixels.
    if (resumed == null) {
      await remember(
        StoredMessage(
          role: 'user',
          content: images.isNotEmpty
              ? '${withPageContextNote(neutralizeActionRecords(text), pageContext)}\n[attached: ${[for (var i = 0; i < images.length; i++) images[i].name ?? '${attachmentKind(images[i])} ${i + 1}'].join(', ')}]'
              : withPageContextNote(neutralizeActionRecords(text), pageContext),
        ),
      );
    }
    log.info('run: $text', images.isNotEmpty ? '(+${images.length} image(s))' : '');

    Future<RunResult> stop() async {
      emit(StoppedEvent());
      result.stopped = true;
      // A stop keeps what the turn did before it (when a tool ran) in the session memory.
      await rememberTurn('', 'stopped');
      return result;
    }

    try {
      Map<String, Object?>? orchestrator;
      var planning = runMode != 'plan' || (opts.planning ?? cfg.planning) != false;
      var graphFirst = runMode == 'orchestrator' && resumed == null;
      // 'auto': one short question first - does this request need a plan at all (triage.dart)?
      // `mode: 'auto'`: or a graph of agents (the third answer).
      if (resumed == null &&
          (runMode == 'auto' || (runMode == 'plan' && (opts.planning ?? cfg.planning) == 'auto'))) {
        final triage = await triageRun(ctx, text, graph: runMode == 'auto');
        if (triage.decisionUsage != null) bumpUsage(triage.decisionUsage!, 'decision');
        if (triage.usage.totalTokens > 0) bumpUsage(triage.usage, 'plan');
        if (isAborted()) return await stop();
        emit(
          TriageDecidedEvent(
            planning: triage.planning,
            reason: triage.reason,
            by: triage.by,
            mode: triage.mode,
          ),
        );
        planning = triage.planning;
        graphFirst = triage.mode == 'orchestrator';
      }
      // The Orchestrator mode: the graph this run runs (laid out here, or the checkpoint's).
      orchestrator = resumed?.orchestrator == null
          ? null
          : (jsonCopy(resumed!.orchestrator) as Map).cast<String, Object?>();
      OrchestratorResources resources() => orchestratorResources(
        // Never the tools that change the app: they are the main run's alone.
        tools: withoutMainRunTools(baseTools),
        catalog: catalog,
        hidden: builtinNames,
        skills: [for (final s in _skills) (name: s.name, description: s.description)],
        tiers: tiers == null
            ? null
            : {
                if (tiers!.byTier[ModelTier.light] != null)
                  'light': tiers!.byTier[ModelTier.light]!.id,
                'standard': tiers!.byTier[ModelTier.standard]?.id ?? '',
                if (tiers!.byTier[ModelTier.strong] != null)
                  'strong': tiers!.byTier[ModelTier.strong]!.id,
              },
      );
      PlanOutcome? laidOut;
      if (graphFirst) {
        final outcome = await createGraphPlan(ctx, text, resources(), orchestratorSettings);
        bumpUsage(outcome.usage, 'plan');
        if (isAborted()) return await stop();
        if (outcome.kind == 'graph') {
          orchestrator = {'graph': outcome.graph, 'definition': outcome.definition, 'visits': []};
          laidOut = PlanOutcome(plan: graphAsPlan(outcome.graph!), usage: Usage.empty);
        } else if (outcome.kind == 'empty') {
          laidOut = PlanOutcome(
            plan: Plan(thought: outcome.thought ?? '', steps: const []),
            usage: Usage.empty,
          );
        } else {
          log.warn('orchestrator: falling back to the plan mode -', outcome.reason);
          emit(OrchestratorFallbackEvent(reason: outcome.reason ?? '', issues: outcome.issues));
        }
      }
      // Resuming: the plan already made - the planner does not run again.
      var planned = resumed != null
          ? PlanOutcome(plan: resumed.plan, usage: Usage.empty)
          : laidOut ??
                (planning
                    ? await createPlan(ctx, text)
                    : PlanOutcome(plan: directPlan(text), usage: Usage.empty));
      if (resumed == null && planning && laidOut == null) bumpUsage(planned.usage, 'plan');
      if (isAborted()) return await stop();

      if (planned.failed != null) {
        log.warn('planner failed:', planned.failed);
        emit(ErrorEvent(phase: 'run', error: planned.failed!, code: 'no-plan'));
        result.finalText = planned.failed!;
        track.error = planned.failed;
        return result;
      }

      if (resumed == null &&
          planned.plan.steps.isEmpty &&
          ctx.plannerMode == 'prompted' &&
          baseTools.isNotEmpty &&
          text.split(RegExp(r'\s+')).length > 2) {
        log.warn(
          'planner returned no steps for a multi-word goal — retrying with a nudge. thought:',
          planned.plan.thought,
        );
        final retried = await createPlan(
          ctx,
          text,
          'NOTE: If the message above asks to build, add, change, clear, delete, find, check or look up ANYTHING the tools can do, you MUST output 1-6 concrete steps. Output an empty plan ONLY for a pure greeting or small talk.',
        );
        bumpUsage(retried.usage, 'plan');
        if (retried.plan.steps.isNotEmpty) planned = retried;
      }
      result.plan = planned.plan;
      if (isAborted()) return await stop();

      if (resumed == null && planned.plan.steps.isEmpty) {
        log.info('no plan — answering directly (no tools will run)');
        deliver('final');
        SynthesizedAnswer direct;
        try {
          direct = await synthesizeAnswer(
            ctx,
            text,
            const [],
            direct: true,
            effects: _actionNoTools,
          );
        } catch (err) {
          if (isAborted()) return await stop();
          rethrow;
        }
        bumpUsage(direct.usage, 'synthesize');
        if (isAborted()) return await stop();
        if (direct.text.isEmpty) {
          final message = direct.empty ?? '[synthesizer] the model returned no answer';
          log.warn(message);
          emit(ErrorEvent(phase: 'run', error: message, code: 'no-answer'));
          result.finalText = message;
          track.error = message;
          return result;
        }
        emit(FinalEvent(direct.text));
        await rememberTurn(direct.text);
        result.finalText = direct.text;
        return result;
      }
      log.info('plan (${planned.plan.steps.length} steps)');
      // A consumer attaching mid-resume sees the plan as it stands: what is done, then what is left.
      final announced = resumed != null
          ? Plan(
              thought: planned.plan.thought,
              steps: [for (final r in resumed.trace) r.step, ...resumed.remaining],
            )
          : planned.plan;
      final graphNow = orchestrator;
      if (graphNow != null) {
        final graph = (graphNow['graph']! as Map).cast<String, Object?>();
        emit(
          OrchestratorGraphEvent(
            version: 1,
            graph: graph,
            definition: (graphNow['definition']! as Map).cast<String, Object?>(),
            thought: '${graph['thought'] ?? ''}',
            maxEdits: orchestratorSettings.maxEdits,
          ),
        );
      }
      emit(PlanCreatedEvent(announced));
      for (var i = 0; i < announced.steps.length; i += 1) {
        emit(PlanStepAddedEvent(announced.steps[i], i));
      }
      // An MCP server's skill is read (and verified) before it is activated.
      await prepareMcpSkills(_skills, planned.skills, log.warn, skillScope, opts.signal);
      for (final name in planned.skills) {
        activateSkill(name, 'plan');
      }

      var done = <String>[...?resumed?.done];
      // Without a summary the older entries are shortened for this run's calls alone: `done`, and
      // the checkpoint with it, keeps them whole.
      ({String entry, int from})? shortened;
      List<String> sentLog() {
        final s = shortened;
        return s == null ? done : [s.entry, ...done.sublist(s.from)];
      }

      final findings = <String>[...?resumed?.findings];
      var remaining = List.of(resumed?.remaining ?? planned.plan.steps);
      var iter = resumed?.iterations ?? 0;
      var revisions = resumed?.revisions ?? 0;
      var revised = false;
      // The steps whose model call itself failed (their "words" are the error), and the last error.
      var erred = 0;
      Object? stepError;
      // The step being executed, until its result is in the trace. A run stopped (or failed)
      // there is recorded as it stood at the step's start - the step still to run, not counted.
      PlanStep? inFlight;

      // ── persistence: checkpoints at iteration boundaries, closed out in one place
      RunSnapshot buildSnapshot(
        RunStatus status, {
        String? finalText,
        String? error,
        int? completedAt,
      }) {
        // What the person said that waits for the graph editor or the answer: a crash must not lose
        // it. Not with `steerNodes`, where nodes may have acted on it already, and not once the run
        // is over: it goes back to the host then (`undelivered`).
        final queued =
            orchestrator != null &&
                status == 'executing' &&
                !(config.orchestrator?.steerNodes ?? false)
            ? port?.peek() ?? const <QueuedMessage>[]
            : const <QueuedMessage>[];
        return RunSnapshot(
          runId: runId,
          startedAt: startedAt,
          status: status,
          goal: text,
          sessionId: sessionId,
          plan: planned.plan,
          skills: [...activeSkillNames],
          // Copies: a store that keeps the object must not watch the loop change it.
          remaining: [?inFlight, ...remaining],
          trace: List.of(result.trace),
          // A copy: a store that keeps the object must not watch the graph run change it.
          orchestrator: orchestrator == null
              ? null
              : {
                  ...(jsonCopy(orchestrator) as Map).cast<String, Object?>()..remove('queued'),
                  if (queued.isNotEmpty) 'queued': [for (final m in queued) queuedRecord(m)],
                },
          done: List.of(done),
          findings: List.of(findings),
          usage: usage,
          iterations: inFlight != null ? iter - 1 : iter,
          revisions: revisions,
          toolCalls: counter.calls,
          applied: result.applied,
          discovered: List.of(discovered),
          userUpdates: userUpdates.isEmpty && queued.isEmpty
              ? null
              : [
                  for (var i = 0; i < userUpdates.length; i += 1)
                    (text: userUpdates[i].text, reconciled: reconciled.contains(i)),
                  for (final m in queued) (text: m.text, reconciled: false),
                ],
          escalations: escalationCount > 0 ? escalationCount : null,
          subagentsSpawned: spawnRun != null && seed == null && spawnRun.root.spawned > 0
              ? spawnRun.root.spawned
              : null,
          // The run's own count only: a helper's and a routed subagent's are their caller's.
          questionsAsked:
              askChannel != null &&
                  seed == null &&
                  askUserRoute == null &&
                  askChannel.asked.count > 0
              ? askChannel.asked.count
              : null,
          attempt: attempt,
          text: finalText,
          error: error,
          completedAt: completedAt,
          pageContext: pageContext,
        );
      }

      Future<void> persist(SnapshotHook? hook, String name, RunSnapshot snapshot) async {
        if (hook == null) return;
        try {
          await hook(snapshot);
        } catch (err) {
          // Observability, not a correctness boundary: a broken store must not end the run.
          log.warn('persistence.$name threw — the run carries on', err);
        }
      }

      if (persistence != null) {
        track.complete = (res) async {
          final error = track.error;
          final status = error != null
              ? 'failed'
              : res?.stopped == true
              ? 'cancelled'
              : 'complete';
          await persist(
            persistence.onRunComplete,
            'onRunComplete',
            buildSnapshot(
              status,
              finalText: res?.finalText,
              error: error,
              completedAt: DateTime.now().millisecondsSinceEpoch,
            ),
          );
        };
        // The plan is in hand. A resumed run already announced its start.
        if (resumed == null) {
          await persist(persistence.onRunStart, 'onRunStart', buildSnapshot('executing'));
        }
      }
      // The Orchestrator mode: the graph runs on the pipeline engine instead of the step loop.
      // Each finished visit is a step of the trace and a checkpoint; a resume answers those from
      // the checkpoint and runs the rest. A node that fails ends the graph, not the run: the
      // answer is written from what was done.
      OrchestratedRun? graphRun;
      final graph = orchestrator;
      if (graph != null) {
        remaining = [];
        final definition = (graph['definition']! as Map).cast<String, Object?>();
        final visits = (graph['visits'] as List).cast<Map<String, Object?>>();
        final graphResources = resources();
        final running = <SpawnReservation>[];
        // Edits while it runs (orchestrator.reviseOn): the editor weighs the person's messages at
        // each pause between waves - decided first, then delivered; a risky edit passes the run's
        // consent gate as `orchestrator.edit`.
        final untrusted = {
          for (final t in graphResources.tools)
            if (t.untrusted) t.name,
          for (final w in graphResources.workers)
            if (w.kind == 'remote') w.name,
        };
        final untrustedSince = <String>{};
        final steerNodes = config.orchestrator?.steerNodes ?? false;
        // A stop does not wait for the snapshot's write (the store may hang, or be what stopped the
        // run): the decision is made, and the closing snapshot has it, so the messages are said to
        // be delivered at once.
        Future<void> onDecision(List<QueuedMessage> weighed) async {
          final unsaid = [
            for (final m in port?.drain(weighed) ?? const <QueuedMessage>[])
              record(m, 'step', weighed: true),
          ];
          void say() {
            final now = List.of(unsaid);
            unsaid.clear();
            for (final one in now) {
              one();
            }
          }

          final release = opts.signal?.addListener(say);
          if (persistence != null) {
            await persist(persistence.onStepComplete, 'onStepComplete', buildSnapshot('executing'));
          }
          release?.call();
          say();
        }

        final revise = createGraphReviser(
          ctx,
          snapshot: graph,
          waitingMessages: () => port?.peek() ?? const [],
          takeMessages: steerNodes ? () => deliver('step') : null,
          onDecision: onDecision,
          request: text,
          resources: graphResources,
          settings: orchestratorSettings,
          untrustedSince: untrustedSince,
          approve: (input) => gateToolCall(
            runApproval,
            toolName: 'orchestrator.edit',
            input: input,
            readOnly: false,
            events: ApprovalEvents(
              requested: (req) => emit(
                ToolApprovalRequestedEvent(
                  id: req.id,
                  name: req.toolName,
                  input: req.input,
                  readOnly: req.readOnly,
                  step: req.step,
                  rule: req.rule,
                ),
              ),
              resolved:
                  ({
                    required String id,
                    required String name,
                    required bool approved,
                    String? reason,
                    required bool automatic,
                  }) => emit(
                    ToolApprovalResolvedEvent(
                      id: id,
                      name: name,
                      approved: approved,
                      reason: reason,
                      automatic: automatic,
                    ),
                  ),
              wait: clock.pause,
            ),
            signal: opts.signal,
          ),
          addUsage: (u) => bumpUsage(u, 'replan'),
        );
        final nodeRun = OrchestratorNodeRun(
          scope: spawnRun!,
          control: port ?? seed?.control,
          runId: runId,
          elicitations: elicitations,
          mcpSkills: mcpSkillsActing,
          askUser: askChannel,
          steer: steerNodes,
          addUsage: (u, [phase]) => bumpUsage(u, phase ?? 'subagent'),
        );
        try {
          graphRun = await runOrchestratedGraph(
            input: text,
            definition: definition,
            maxConcurrent: orchestratorSettings.maxConcurrent,
            done: List.of(visits),
            runNode: (node, request, input, nodeEmit, signal) => isTierWorker(node['model'])
                ? runAgentNode(
                    orchestratorDeps,
                    nodeRun,
                    orchestratorSettings,
                    graphResources,
                    running,
                    node,
                    request,
                    input,
                    nodeEmit,
                    signal,
                  )
                : runSubagentNode(tools, node, request, signal),
            onVisit: (record, step) async {
              visits.add(record);
              result.trace.add(step);
              iter += 1;
              result.steps = result.trace.length;
              result.applied += step.toolCalls.where((c) => c.ok).length;
              done.add('${step.step.description} — ${clipForLog(step.summary, _findingChars)}');
              for (final c in step.toolCalls) {
                if (!c.ok || builtinNames.contains(c.name)) continue;
                findings.add('- ${c.name}: ${clipForLog(asJson(c.output), _findingChars)}');
              }
              while (findings.join('\n').length > _findingsBudget && findings.length > 1) {
                findings.removeAt(0);
              }
              if (persistence != null) {
                await persist(
                  persistence.onStepComplete,
                  'onStepComplete',
                  buildSnapshot('executing'),
                );
              }
            },
            emit: emit,
            signal: opts.signal,
            revise: revise,
            untrusted: untrusted,
            untrustedSince: untrustedSince,
          );
        } catch (err) {
          if (isAborted()) return await stop();
          rethrow;
        }
        final failure = graphRun.error;
        if (failure != null) {
          final message = errorMessage(failure);
          log.warn('orchestrator: the graph failed -', message);
          emit(ErrorEvent(phase: 'execute', error: message));
          // The answer says plainly which node failed, why, and what was never made.
          done.add(
            renderGraphFailure(
              definition,
              [for (final v in visits) v['nodeId']! as String],
              message: message,
              nodeId: failure is PipelineNodeError ? failure.nodeId : null,
              visit: failure is PipelineNodeError ? failure.visit : null,
              cause: failure is PipelineNodeError && failure.cause != null
                  ? errorMessage(failure.cause)
                  : null,
            ),
          );
        }
      }

      // The writes of a step that failed, for the step a revised plan puts in its place.
      StepWrites? replaced;
      while (remaining.isNotEmpty && iter < cfg.maxIterations) {
        if (isAborted()) return await stop();
        final hit = breach();
        if (hit != null) {
          result.budgetExceeded = hit;
          log.warn('${hit.kind} limit reached (${hit.tokens}/${hit.cap}) — writing the answer now');
          emit(BudgetExceededEvent(hit));
          break;
        }
        iter += 1;
        final answersBefore = personAnswers;
        final step = remaining.removeAt(0);
        inFlight = step;
        final stepNo = result.trace.length + 1;
        final total = stepNo + remaining.length;
        final t = tiers;
        final routed = t != null ? pickTier(step.complexity, t.configured) : null;
        emit(
          StepStartEvent(
            step: step,
            index: stepNo,
            total: total,
            tier: routed?.tier,
            model: routed != null ? t!.byTier[routed.tier]?.id : null,
            tierReason: routed?.reason,
          ),
        );

        StepResult stepResult;
        ({ModelTier? tier, String? model, List<StepEscalation>? escalations}) reached = (
          tier: null,
          model: null,
          escalations: null,
        );
        List<ToolCall> Function() made = () => const [];
        // The step's writes (tiers.dart): what another attempt at it must not make again. A step
        // that takes the place of a failed one is such an attempt.
        final writes = replaced ?? StepWrites();
        replaced = null;
        stepWrites = writes;
        // Set when the step fails: what its summary says of the writes it had made.
        StepWrites? failedWrites;
        var lost = '';
        try {
          if (t == null || routed == null) {
            final calls = <ToolCall>[];
            made = () => calls;
            final out = await executeStep(
              ctx,
              text,
              step,
              stepNo,
              total,
              sentLog(),
              StepAttempt(calls: calls),
            );
            bumpUsage(out.usage, 'execute');
            stepResult = out.result;
          } else {
            var tier = routed.tier;
            final earlier = <EarlierAttempt>[];
            final escalations = <StepEscalation>[];
            bool mayEscalate() =>
                t.escalation.enabled &&
                escalations.length < t.escalation.maxPerStep &&
                escalationCount < t.escalation.maxPerRun &&
                !isAborted() &&
                breach() == null;
            for (;;) {
              final calls = <ToolCall>[];
              reached = (
                tier: tier,
                model: t.byTier[tier]?.id,
                escalations: escalations.isEmpty ? null : List.of(escalations),
              );
              made = () => [...earlier.expand((a) => a.toolCalls), ...calls];
              StepOutcome? out;
              Object? failure;
              try {
                out = await executeStep(
                  ctx,
                  text,
                  step,
                  stepNo,
                  total,
                  sentLog(),
                  StepAttempt(tier: tier, calls: calls, earlier: earlier.isEmpty ? null : earlier),
                );
                bumpUsage(out.usage, 'execute');
              } catch (err) {
                failure = err;
              }
              final next = mayEscalate() ? nextStrongerTier(tier, t.configured) : null;
              final EscalationReason? reason = next == null
                  ? null
                  : failure != null
                  ? (failure is! AttachmentsNotSupportedError && isEscalatableError(failure)
                        ? EscalationReason.error
                        : null)
                  : escalationReasonOf(out!.outcome);
              if (next == null || reason == null) {
                if (failure != null) throw failure;
                final last = out!.result;
                stepResult = last.copyWith(
                  toolCalls: [...earlier.expand((a) => a.toolCalls), ...last.toolCalls],
                  tier: reached.tier,
                  model: reached.model,
                  escalations: reached.escalations,
                );
                break;
              }
              if (failure != null) {
                log.warn(
                  'the ${tier.name} model failed on step $stepNo, retrying on ${next.name}:',
                  errorMessage(failure),
                );
              }
              earlier.add(
                EarlierAttempt(
                  tier: tier,
                  reason: reason,
                  summary: failure != null ? errorMessage(failure) : out!.result.summary,
                  toolCalls: failure != null ? calls : out!.result.toolCalls,
                ),
              );
              escalations.add(StepEscalation(from: tier, to: next, reason: reason));
              escalationCount += 1;
              writes.attempt += 1;
              log.info('step $stepNo escalated ${tier.name} → ${next.name} (${reason.wire})');
              emit(
                StepEscalatedEvent(
                  step: step,
                  from: tier,
                  to: next,
                  model: t.byTier[next]?.id ?? '',
                  reason: reason,
                ),
              );
              tier = next;
            }
          }
        } catch (err) {
          if (isAborted()) return await stop();
          // A model that refuses the attachments can't do any step: end the run.
          if (err is AttachmentsNotSupportedError) rethrow;
          emit(ErrorEvent(phase: 'execute', error: errorMessage(err)));
          erred += 1;
          stepError = err;
          final toolCalls = made();
          // The replanner and the answer are told what the step had already changed.
          lost = failedStepNote([
            for (final c in toolCalls)
              if (c.ok &&
                  !isReplayedToolOutput(c.output) &&
                  (c.name == spawnSubagentTool ||
                      (!builtinNames.contains(c.name) &&
                          !isReadOnlyCall(baseTools[c.name], c.input))))
                WriteCall(c.name, c.input),
          ], List.of(writes.open));
          stepResult = StepResult(
            step: step,
            // A step its time limit ended may have lost a write it was streaming: say so.
            summary: [
              lost.isNotEmpty
                  ? clipForLog(errorMessage(err), _findingChars ~/ 2)
                  : errorMessage(err),
              lost,
              if (isStepTimeout(err)) timedOutStepNote,
            ].where((s) => s.isNotEmpty).join('\n'),
            toolCalls: toolCalls,
            blocked: true,
            tier: reached.tier,
            model: reached.model,
            escalations: reached.escalations,
          );
          failedWrites = writes;
        } finally {
          currentStep = null;
          stepWrites = null;
        }

        result.trace.add(stepResult);
        inFlight = null;
        final applied = stepResult.toolCalls
            .where((c) => c.ok && !isReplayedToolOutput(c.output))
            .length;
        final failed = stepResult.toolCalls.length - applied;
        result.applied += applied;
        result.steps = stepNo;
        log.info(
          'step $stepNo/$total "${step.description}" — ${stepResult.toolCalls.length} tool call(s), $applied ok${failed > 0 ? ', $failed FAILED' : ''}${stepResult.blocked ? ', BLOCKED' : ''}',
        );
        emit(StepCompleteEvent(step, stepResult));
        final counts = stepResult.toolCalls.isNotEmpty
            ? ' [$applied tool call(s) ok${failed > 0 ? ', $failed failed' : ''}]'
            : '';
        // The note of a failed step's writes is never what the clip takes out.
        done.add(
          '${step.description} — ${clipForLog(stepResult.summary, _findingChars + lost.length)}$counts${stepResult.blocked ? ' [blocked]' : ''}',
        );
        for (final c in stepResult.toolCalls) {
          if (!c.ok || builtinNames.contains(c.name)) continue;
          findings.add('- ${c.name}: ${clipForLog(asJson(c.output), _findingChars)}');
        }
        while (findings.join('\n').length > _findingsBudget && findings.length > 1) {
          findings.removeAt(0);
        }

        if (cfg.compaction.auto) {
          final before = estimateTokens(sentLog().join('\n'));
          // What the log may take: the threshold minus the fixed prompt and the transcript.
          final around = fixed + estimateMessagesTokens(history);
          final from = math.max(0, done.length - cfg.compaction.keepRecentSteps);
          final kept = estimateTokens(done.sublist(from).join('\n'));
          final most = summaryTokens(config, cfg.compaction.contextWindowTokens);
          final threshold = minus(
            reachableThreshold(
              automaticThreshold(ctx.raw, cfg.compaction),
              cfg.compaction.thresholdTokens,
              // The log is folded after any step: room for the summary, and for as many new steps
              // before the next one is due.
              around + kept + 2 * most,
              estimateTokens(done.join('\n')) - kept,
              most,
            ),
            around,
          );
          if (before > threshold) {
            var fallback = false;
            final summary = summaryCallOptions(config, cfg.compaction.contextWindowTokens);
            final compacted = await compactSteps(
              done,
              summaryModel,
              threshold,
              CompressOptions(
                keepRecent: cfg.compaction.keepRecentSteps,
                summaryMaxTokens: summary.summaryMaxTokens,
                defaultMaxTokens: summary.defaultMaxTokens,
                thinkingMaxTokens: summary.thinkingMaxTokens,
                reasons: summary.reasons,
                onReasoned: summary.onReasoned,
                skipModel: summaryFailed,
                onSummaryFailed: () => summaryFailed = true,
                onFallback: () => fallback = true,
                maxInputTokens: summaryInputTokens,
                timeoutMs: cfg.chatTimeoutMs,
                abortSignal: opts.signal,
                onUsage: (u) => bumpUsage(u, 'compact'),
              ),
            );
            if (!identical(compacted, done)) {
              if (fallback) {
                shortened = (entry: compacted.first, from: done.length - (compacted.length - 1));
              } else {
                done = compacted;
              }
              emit(
                ContextCompactedEvent(
                  scope: 'trace',
                  beforeTokens: before,
                  afterTokens: estimateTokens(sentLog().join('\n')),
                  fallback: fallback,
                ),
              );
            }
          }
        }

        deliver('step');
        final fresh = [
          for (var i = 0; i < userUpdates.length; i += 1)
            if (!reconciled.contains(i)) i,
        ].length;
        final byUser = fresh > 0 && iter < cfg.maxIterations && !isAborted() && breach() == null;
        final byAnswer =
            !byUser &&
            personAnswers > answersBefore &&
            iter < cfg.maxIterations &&
            !isAborted() &&
            breach() == null;
        final wantReplan =
            byUser ||
            byAnswer ||
            (cfg.replan &&
                iter < cfg.maxIterations &&
                revisions < cfg.maxRevisions &&
                !isAborted() &&
                breach() == null &&
                await replanWanted(
                  cfg.replanAfter,
                  stepResult,
                  signal: opts.signal,
                  timeoutMs: cfg.chatTimeoutMs,
                  onError: (err) =>
                      log.warn('replanAfter predicate threw — using the failure rule', err),
                ));
        if (wantReplan && !isAborted()) {
          // A message from the user is weighed by the replanner itself: what the user wants now
          // is not a closed question.
          final quick = byUser || byAnswer
              ? null
              : await decideReplanWithDecisionModel(ctx, text, sentLog(), [
                  for (final s in remaining) s.description,
                ], (u) => bumpUsage(u, 'decision'));
          final decision =
              quick ??
              await decideReplan(
                ctx,
                text,
                sentLog(),
                [for (final s in remaining) s.description],
                newUpdates: fresh,
                answered: byAnswer,
              );
          if (quick == null) bumpUsage(decision.usage, 'replan');
          if (decision.failed) {
            log.warn('replanner failed — continuing with the existing plan:', decision.error);
            emit(ErrorEvent(phase: 'replan', error: decision.error ?? decision.reason));
          }
          emit(
            ReplanDecisionEvent(
              mode: decision.decision,
              reason: decision.reason,
              byUser: byUser,
              cause: byUser
                  ? ReplanCause.userMessage
                  : byAnswer
                  ? ReplanCause.userAnswer
                  : quick != null
                  ? ReplanCause.decisionModel
                  : ReplanCause.llmDecision,
              failed: decision.failed,
              confidence: decision.confidence,
            ),
          );
          if (!decision.failed) {
            for (var i = 0; i < userUpdates.length; i += 1) {
              reconciled.add(i);
            }
          }
          if (decision.decision == 'finish') break;
          if (decision.decision == 'revise' && decision.plan.isNotEmpty) {
            if (!byUser && !byAnswer) revisions += 1;
            final room = cfg.maxIterations - iter;
            final take = cfg.maxPlanSteps < room ? cfg.maxPlanSteps : room;
            final kept = decision.plan.take(take < 0 ? 0 : take).toList();
            remaining = [
              for (var i = 0; i < kept.length; i += 1)
                () {
                  final tag = tiers != null
                      ? splitComplexityTagOf(kept[i])
                      : (description: kept[i], complexity: null);
                  return PlanStep(
                    id: 'r$iter-${i + 1}',
                    description: tag.description,
                    complexity: StepComplexity.parse(tag.complexity),
                  );
                }(),
            ];
            revised = true;
            emit(
              PlanRevisedEvent(
                Plan(thought: planned.plan.thought, steps: List.of(remaining)),
                decision.reason,
              ),
            );
            // The first step of the revised plan stands in for the one that failed: an identical
            // write there is answered from what that one did.
            if (failedWrites != null) {
              failedWrites.attempt += 1;
              replaced = failedWrites;
            }
          }
        }
        // The checkpoint: a boundary a resume can pick up from. Not reached after a `finish`
        // (the run is over) - the closing snapshot covers that.
        if (persistence != null) {
          await persist(persistence.onStepComplete, 'onStepComplete', buildSnapshot('executing'));
        }
      }
      if (result.budgetExceeded == null && remaining.isNotEmpty) {
        final hit = breach();
        if (hit != null) {
          result.budgetExceeded = hit;
          emit(BudgetExceededEvent(hit));
        }
      }
      if (isAborted()) return await stop();

      // A note the core adds for the model (a step cut off, or out of time) is not a word of it.
      String saidOf(String summary) =>
          summary.replaceFirst(cutStepNote, '').replaceFirst(timedOutStepNote, '').trim();
      final stepWords = [
        for (final r in result.trace)
          if (saidOf(r.summary) case final said when said.isNotEmpty && !_stockStep.hasMatch(said))
            said,
      ];
      // Every step was cut off before it wrote a word or called a tool: the run has no answer,
      // and says why - never the note as if the assistant had said it.
      if (graphRun == null &&
          result.trace.isNotEmpty &&
          result.trace.every(
            (r) => r.toolCalls.isEmpty && r.summary == 'Step produced no output.\n$cutStepNote',
          )) {
        throw Exception(
          capNotice(ctx, 'executor', 'length') ?? "[executor] the model's output was cut off",
        );
      }
      final graphText = graphRun?.result?.text;
      var summary = graphText != null && graphText.isNotEmpty
          ? graphText
          : stepWords.isNotEmpty
          ? stepWords.join('\n\n')
          : 'Done — the changes have been applied.';
      final directOnly =
          result.trace.length == 1 &&
          !revised &&
          planned.plan.steps.length == 1 &&
          planned.plan.steps.first.direct;
      final ownWordsOnly = graph != null && graphRun != null
          ? cfg.synthesize == false ||
                (cfg.synthesize == 'auto' &&
                    singleTerminal(graphRun, (graph['definition']! as Map).cast<String, Object?>()))
          : cfg.synthesize == false ||
                (cfg.synthesize == 'auto' && directOnly && stepWords.isNotEmpty);
      // Every step ended in its model's error and called nothing: the run has no answer. Its error
      // is the run's, never a `final` that quotes it as if the assistant had said it.
      final runError =
          graphRun == null &&
              erred > 0 &&
              erred == result.trace.length &&
              result.trace.every((r) => r.toolCalls.isEmpty)
          ? stepError
          : null;
      if (runError != null && ownWordsOnly) throw runError;
      if (!ownWordsOnly) {
        deliver('final');
        try {
          final synth = await synthesizeAnswer(
            ctx,
            text,
            sentLog(),
            findings: findings,
            // What the run changed, from its own calls: an answer never claims a file nobody
            // wrote (a graph's nodes say what they did themselves).
            effects: graphRun != null
                ? null
                : _actionEffectsNote(
                    [for (final r in result.trace) ...r.toolCalls],
                    // "No file was written" only where a tool could have written one.
                    baseTools.keys.any((n) => _fileOp(n) == 'write') ? _fileOp : null,
                  ),
          );
          bumpUsage(synth.usage, 'synthesize');
          if (synth.text.isNotEmpty) {
            summary = synth.text;
          } else if (runError != null) {
            throw runError;
          }
        } catch (err) {
          if (isAborted()) return await stop();
          if (err is AttachmentsNotSupportedError) rethrow;
          if (runError != null) throw runError;
          // Keep the default.
        }
      }
      log.info('done — ${result.applied} tool call(s) applied over ${result.steps} step(s)');
      emit(FinalEvent(summary));
      await rememberTurn(summary);
      result.finalText = summary;

      // A run whose summariser wrote none has nothing to store: the next run tries again.
      final store = byTokens ? cfg.compaction.auto : cfg.compressAfterChars > 0;
      if (memory != null && store && !summaryFailed) {
        try {
          final transcript = await memory.load(sessionId);
          final before = estimateMessagesTokens(transcript);
          var fallback = false;
          final summary = summaryCallOptions(config, cfg.compaction.contextWindowTokens);
          final compacted = await compressHistory(
            transcript,
            summaryModel,
            CompressOptions(
              // The share of the window, as it stands: nothing is sent now, and the next run
              // judges what it sends at its start, with its own thinking.
              thresholdTokens: byTokens ? minus(cfg.compaction.thresholdTokens, fixed) : null,
              keepRecent: byTokens ? cfg.compaction.keepRecentTurns : null,
              maxInputTokens: byTokens ? summaryInputTokens : null,
              maxChars: byTokens ? null : cfg.compressAfterChars,
              summaryMaxTokens: summary.summaryMaxTokens,
              defaultMaxTokens: summary.defaultMaxTokens,
              thinkingMaxTokens: summary.thinkingMaxTokens,
              reasons: summary.reasons,
              onReasoned: summary.onReasoned,
              onFallback: () => fallback = true,
              timeoutMs: cfg.chatTimeoutMs,
              abortSignal: opts.signal,
              onUsage: (u) => bumpUsage(u, 'compact'),
            ),
          );
          // The run is over: a fallback has nothing left to shorten.
          if (!identical(compacted, transcript) && !fallback) {
            await memory.replace(sessionId, compacted);
            emit(
              ContextCompactedEvent(
                scope: 'history',
                beforeTokens: before,
                afterTokens: estimateMessagesTokens(compacted),
              ),
            );
          }
        } catch (_) {
          // Best-effort.
        }
      }
      return result;
    } catch (err) {
      if (isAborted()) return await stop();
      emit(ErrorEvent(phase: 'run', error: errorMessage(err)));
      result.finalText = errorMessage(err);
      track.error = errorMessage(err);
      await rememberTurn('', 'failed');
      return result;
    }
  }
}

/// What one run's closing needs (`RunTrack`): its error, and the closing write.
class _RunTrack {
  /// What the run reads its messages from: the host's control, or its own (a resume's).
  RunControl? port;
  String? error;
  Future<void> Function(RunResult? result)? complete;

  /// The session's lock this run holds, and its relay (`sessionLock`, `sessionRelay`).
  SessionHold? hold;
  SessionRelay? relay;

  /// Say the run is over to the other instances and give the lock back.
  Future<void> Function(bool stopped)? end;

  /// Set while the run shares a budget (`RunControl.budget`): nothing of it is in flight now.
  void Function()? settle;
}

/// [opts] with another signal (the relay's: the host's and another instance's stop).
RunOptions _withSignal(RunOptions o, AbortSignal signal) => RunOptions(
  onEvent: o.onEvent,
  signal: signal,
  sessionId: o.sessionId,
  control: o.control,
  planning: o.planning,
  runId: o.runId,
  resumeFromRunId: o.resumeFromRunId,
  mode: o.mode,
  images: o.images,
  files: o.files,
  thinking: o.thinking,
  toolApprovalMode: o.toolApprovalMode,
  context: o.context,
  byVoice: o.byVoice,
  readAloudUpTo: o.readAloudUpTo,
);

/// What the stages are told of the message, a line each; null when there is nothing to tell.
String? _messageNoteOf(List<String> notes) {
  final note = notes.where((n) => n.isNotEmpty).join('\n');
  return note.isEmpty ? null : note;
}

/// `splitComplexityTag` with the parse module's shape.
({String description, String? complexity}) splitComplexityTagOf(String step) {
  final m = RegExp(
    r'^\s*\[\s*(low|medium|high)\s*\]\s*[:\-–—]?\s*([\s\S]*\S)\s*$',
    caseSensitive: false,
  ).firstMatch(step);
  if (m == null) return (description: step, complexity: null);
  return (description: m.group(2)!, complexity: m.group(1)!.toLowerCase());
}

/// Create a headless plan -> execute -> replan -> synthesize agent (`createAgent`). Models are
/// resolved once (provider + key from the credential store), so this is async.
Future<Agent> createAgent(AgentConfig config) async {
  if (config.model is StageOverride) {
    throw ArgumentError('model must be a LanguageModel or a ProviderModelSpec');
  }
  final cfg = resolveConfig(config);
  // A bad mode or orchestrator setting is a configuration error, here and not mid-run.
  resolveAgentMode(config.mode);
  final orchestratorSettings = resolveOrchestrator(config.orchestrator);
  // One session, one runner (`sessionLock`): a bad mode is a configuration error.
  final lockMode = config.sessionLock ?? 'wait';
  if (!sessionLockModes.contains(lockMode)) {
    throw ArgumentError('unknown sessionLock "$lockMode" (${sessionLockModes.join(' | ')})');
  }
  final relay = config.sessionRelay;
  if (relay != null && relay != false && relay is! SessionRelayConfig) {
    throw ArgumentError('sessionRelay must be false or SessionRelayConfig');
  }
  final log = AgentLogger(cfg.logLevel, config.logger);
  Future<LanguageModel> build(StageInput? override, String stage) => buildModelFromStage(
    resolveStage(config.model, override, stage),
    credentials: config.credentials,
    clientName: cfg.clientName,
    httpClient: config.httpClient,
    warn: log.warn,
  );
  final executorModel = await build(null, 'model');
  final plannerModel = config.planner == null
      ? executorModel
      : await build(config.planner, 'planner');
  final synthesizerModel = config.synthesizer == null
      ? executorModel
      : await build(config.synthesizer, 'synthesizer');

  final tierInputs = config.executorTiers;
  Map<ModelTier, LanguageModel>? tierModels;
  if (tierInputs != null &&
      (tierInputs[ModelTier.light] != null || tierInputs[ModelTier.strong] != null)) {
    tierModels = {};
    for (final tier in modelTiers) {
      final input = tierInputs[tier];
      if (input == null && tier != ModelTier.standard) continue;
      tierModels[tier] = input == null
          ? executorModel
          : await build(input, 'executorTiers.${tier.name}');
    }
  }
  // The window every run must fit: the configured one, capped by the smallest window of the
  // models in play (a model on the device has a few thousand tokens), with the compaction sizes
  // derived from it. Every executor tier is a model in play: a step may land on any of them, and
  // the step log and transcript it is handed were compacted before anyone knew which - so the
  // SMALLEST tier's window governs.
  final modelWindows = [
    executorModel,
    plannerModel,
    synthesizerModel,
    ...?tierModels?.values,
  ].map(contextWindowOf).whereType<int>().toList();
  final modelWindow = modelWindows.isEmpty ? null : modelWindows.reduce(math.min);
  cfg.compaction = fitCompactionToWindow(cfg.compaction, config.compaction, modelWindow);
  // Each tier's own tool mode and output cap. The PROMPT of a step is fitted to the smallest
  // window (above); how much the step may WRITE follows the model that writes it: its own window
  // when that is known (a model on the device), else the window the host stated, else the run's.
  // Never less than the run's window - the prompt was sized for that one, so the room is there.
  ExecutorTiers? tiers;
  if (tierModels != null) {
    final byTier = <ModelTier, ExecutorTier>{};
    for (final MapEntry(key: tier, value: model) in tierModels.entries) {
      final own = contextWindowOf(model);
      final stated = config.compaction?.contextWindowTokens;
      final window = math.max(
        cfg.compaction.contextWindowTokens,
        own != null
            ? (stated == null ? own : math.min(own, stated))
            : (stated ?? cfg.compaction.contextWindowTokens),
      );
      byTier[tier] = ExecutorTier(
        model: model,
        mode: selectToolMode(model, cfg.toolMode),
        id: model.modelId,
        windowTokens: window,
        outputCap: stageOutputCap(config, 'executor', window).tokens ?? 0,
      );
    }
    tiers = ExecutorTiers(
      byTier: byTier,
      configured: byTier.keys.toSet(),
      escalation: resolveEscalation(config.escalation, true),
    );
  }
  noteStageModels(config, {
    'planner': [plannerModel],
    'replanner': [plannerModel],
    'executor': [executorModel, ...?tiers?.byTier.values.map((t) => t.model)],
    'synthesizer': [synthesizerModel],
  });
  // The caps were resolved before the models were known: read them again.
  cfg.budgets = resolveBudgets(config, cfg.compaction.contextWindowTokens);

  if (!const ['all', 'plan-narrowed', 'auto', 'search'].contains(cfg.toolSelectionStrategy)) {
    throw ArgumentError('unknown toolSelectionStrategy "${cfg.toolSelectionStrategy}"');
  }
  final ask = resolveAskUser(config.askUser);
  // What `subagents.dynamic` switches on (spawn_subagent), and - when this agent IS a helper the
  // model started - what it takes over from the run that started it.
  final dynamicSubagents = resolveDynamicSubagents(config.subagents);
  final seed = spawnSeedOf(config);
  final askUserRoute = askUserRouteOf(config);
  // ask_user only when somebody can answer: the host's handler, the run that called this
  // subagent, or (a helper the model started) its caller.
  final askUserOn = seed != null
      ? seed.askUser != null
      : ask != null && (askUserRoute != null || ask.onQuestion != null);
  final builtinNames = <String>{if (askUserOn) askUserTool};
  // A helper the model started shares the caller's consent state itself: one gate for the tree.
  final approval = seed?.approval ?? ApprovalState(config.toolApproval);
  late final ToolSet baseTools;
  late final SandboxNotes? sandboxNotes;
  late final bool spawnBuiltIn;
  late final List<McpSkillSource> mcpSkillSources;
  // The skills: the host's (checked, no two of one name), then the notebook's lessons, which join
  // this list in place (every prompt sees a new one at once).
  // A helper's config carries its caller's skills, MCP servers' ones among them (made by
  // `createMcpSkills` only, never by a config): those are taken as they are.
  final skills = <Skill>[
    for (final s in config.skills ?? const <Skill>[]) isMcpSkill(s) ? s : defineSkill(s),
  ];
  final seenSkills = <String>{};
  for (final s in skills) {
    if (!seenSkills.add(s.name)) throw ArgumentError('duplicate skill name "${s.name}"');
  }
  final learningConfig = config.learning;
  if (learningConfig != null &&
      learningConfig != false &&
      learningConfig != true &&
      learningConfig is! LearningConfig) {
    throw ArgumentError('learning must be true or a LearningConfig');
  }
  final learning = learningConfig == null || learningConfig == false
      ? null
      : await createLearning(
          learningConfig is LearningConfig ? learningConfig : const LearningConfig(),
          skills,
          (m) => log.warn(m),
        );
  if (skills.isNotEmpty || learning != null) builtinNames.addAll(skillToolNames);
  final media = createMedia(
    media: config.media,
    base: config.model,
    credentials: config.credentials,
    tools: config.tools,
  );
  final hostTools = <String, AgentTool>{
    // What `egress` switches on (web_fetch); a tool of the same name in `tools` wins.
    ...?createEgressTools(config.egress),
    // What `search` switches on (web_search): its own request is pinned to the search API.
    ...?createSearchTools(config.search, config.egress, config.credentials),
    // What `media` switches on (generate_image / generate_speech / transcribe_audio): only the
    // tools whose model is configured, nothing at all without one.
    ...?media?.tools,
    // What `subagents.dynamic` switches on. A helper has it only below the depth limit.
    if (dynamicSubagents != null && (seed == null || seed.maySpawn))
      spawnSubagentTool: createDynamicSubagentTool(
        DynamicSubagentDeps(
          settings: dynamicSubagents,
          config: config,
          limits: cfg.limits,
          maxToolCalls: cfg.maxToolCalls,
          maxIterations: cfg.maxIterations,
          tools: () => withoutMainRunTools(baseTools),
          implicit: () => [...builtinNames],
          models: HelperModels(
            executor: executorModel,
            planner: plannerModel,
            synthesizer: synthesizerModel,
            tiers: tiers == null
                ? null
                : {for (final e in tiers.byTier.entries) e.key: e.value.model},
          ),
          // Only if this agent's own spawn_subagent is the built-in one: a helper cannot have
          // what it lacks.
          mayNest: () => spawnBuiltIn,
          createAgent: createAgent,
          skills: () => skills,
          mcpSkillSources: () => mcpSkillSources,
          sandboxNotes: () => sandboxNotes,
        ),
      ),
    // The notebook's tools are tools like any other: gated, counted.
    ...?learning?.tools,
    ...?config.tools,
  };
  // What `sandbox` switches on (run_js). The file tools that are really mounted are what binds
  // the guest to the workspace.
  final sandboxConfig = config.sandbox;
  final Sandbox? sandbox;
  if (sandboxConfig == null || sandboxConfig == false) {
    sandbox = null;
  } else if (sandboxConfig == true || sandboxConfig is SandboxConfig) {
    sandbox = createSandbox(
      sandboxConfig is SandboxConfig ? sandboxConfig : const SandboxConfig(),
      hostTools,
      (m) => log.warn(m),
    );
  } else {
    throw ArgumentError('sandbox must be true or a SandboxConfig');
  }
  baseTools = {
    if (sandbox != null)
      ..._filterTools(sandbox.tools, config.availableTools, config.excludedTools),
    ..._filterTools(hostTools, config.availableTools, config.excludedTools),
  };
  // The prompts mention run_js only while it is the sandbox's own tool (not filtered out, not
  // replaced by a host tool of the same name); a helper given the caller's run_js carries the
  // caller's sentences about it.
  sandboxNotes = sandbox != null && identical(baseTools[runJsTool], sandbox.tools[runJsTool])
      ? sandbox.notes
      : seed?.sandboxNotes != null && baseTools[runJsTool] != null
      ? seed!.sandboxNotes
      : null;
  spawnBuiltIn =
      dynamicSubagents != null &&
      config.tools?[spawnSubagentTool] == null &&
      baseTools[spawnSubagentTool] != null;
  // The skills of the MCP servers with `skills` on (experimental), read from the mounted tools:
  // named `<server>/<skill>`, capped, loaded on demand. A helper has its caller's, not a copy -
  // and the RUN's sources with them: its MCP skills are judged on the servers the run has, not on
  // the tools it was given (a node with none of a server's tools loads that server's skill, asked
  // in its own run; it mounts nothing).
  mcpSkillSources =
      seed?.mcpSkillSources ??
      collectMcpSkillSources([for (final t in baseTools.values) mcpToolOriginOf(t)?.skills]);
  final mcpSkillMemory = McpSkillSnapshotMemory();
  if (seed == null) {
    skills.addAll(
      createMcpSkills(mcpSkillSources, [for (final s in skills) s.name], log.warn, mcpSkillMemory),
    );
  }
  if (skills.isNotEmpty) builtinNames.addAll(skillToolNames);
  // When a person is asked before an MCP skill's text enters the context (checked here: a wrong
  // value is a configuration error).
  final mcpSkillConsent = mcpSkillConsentOf(config.mcpSkills?.consent, 'mcpSkills.consent');
  // Asked through toolApproval.onRequest: without one, nobody can say yes - said once, here.
  if (seed == null && config.toolApproval?.onRequest == null) {
    for (final source in mcpSkillSources) {
      final consent = resolveMcpSkillConsent(source.consent, mcpSkillConsent);
      if (consent != 'never') {
        log.warn(
          "[mcp] ${source.server}: its skills are loaded only with a person's consent (consent '$consent'), and there is no toolApproval.onRequest - every load of one will be refused; skills: { consent: 'never' } is for a server you vetted",
        );
      }
    }
  }
  final catalog = toolCatalogOf(baseTools);
  // 'auto' searches instead of listing once the catalogue is long, or once its definitions would
  // take a large share of the window (TOOL_SEARCH_WINDOW_SHARE).
  final toolDefTokens = toolDefinitionTokens(baseTools);
  final strategy = cfg.toolSelectionStrategy == 'auto'
      ? (catalog.length > cfg.toolSearchThreshold ||
                toolDefTokens > cfg.compaction.contextWindowTokens * toolSearchWindowShare
            ? 'search'
            : 'all')
      : cfg.toolSelectionStrategy;
  if (strategy == 'search') builtinNames.add(findToolsName);
  // Off unless set. A spec is resolved here: the key from `credentials`, the request pinned to
  // the API's host.
  // A setting that is not one is refused here, not at the first call.
  resolveCaching(config.promptCaching);
  final decisionModel = await resolveDecisionModel(config.decisionModel, config.credentials);
  // config.pageContext checked here: a wrong value is a configuration error, said at once.
  final pageContextConfig = resolvePageContextConfig(config.pageContext);
  for (final name in builtinNames) {
    if (baseTools.containsKey(name)) {
      throw ArgumentError(
        'tool name "$name" is reserved by the agent\'s built-in tools; rename your tool',
      );
    }
  }
  return Agent._(
    config: config,
    cfg: cfg,
    plannerModel: plannerModel,
    executorModel: executorModel,
    synthesizerModel: synthesizerModel,
    tiers: tiers,
    summaryModel: config.compaction?.model ?? synthesizerModel,
    baseTools: baseTools,
    approval: approval,
    askUserSettings: ask,
    log: log,
    seed: seed,
    dynamicSubagents: dynamicSubagents,
    askUserRoute: askUserRoute,
    spawnBuiltIn: spawnBuiltIn,
    sandboxNotes: sandboxNotes,
    builtinNames: builtinNames,
    decisionModel: decisionModel,
    strategy: strategy,
    catalog: catalog,
    toolDefTokens: toolDefTokens,
    skills: skills,
    learning: learning,
    mcpSkillSources: mcpSkillSources,
    mcpSkillMemory: mcpSkillMemory,
    mcpSkillConsent: mcpSkillConsent,
    pageContextConfig: pageContextConfig,
    media: media,
    orchestratorSettings: orchestratorSettings,
    // The Orchestrator mode's nodes run as helpers built from this agent's own pieces.
    // Read from the mounted tools (each MCP tool carries its server), once: a host that
    // reconnects mid-run cannot change a prompt under a run.
    mcpInstructions: config.mcpInstructions == false
        ? ''
        : renderMcpInstructions(collectMcpInstructions(baseTools)),
    orchestratorDeps: OrchestratorNodeDeps(
      config: config,
      limits: cfg.limits,
      maxToolCalls: cfg.maxToolCalls,
      maxIterations: cfg.maxIterations,
      tools: () => withoutMainRunTools(baseTools),
      implicit: () => [...builtinNames],
      models: HelperModels(
        executor: executorModel,
        planner: plannerModel,
        synthesizer: synthesizerModel,
        tiers: tiers == null ? null : {for (final e in tiers.byTier.entries) e.key: e.value.model},
      ),
      skills: () => skills,
      createAgent: createAgent,
      mcpSkillSources: () => mcpSkillSources,
    ),
  );
}

/// 'auto' switches to tool search once the definitions would take this share of the window.
const toolSearchWindowShare = 0.25;

/// Estimated tokens of the tool definitions a model is sent (`toolDefinitionTokens`).
int toolDefinitionTokens(ToolSet tools) {
  var n = 0;
  for (final e in tools.entries) {
    n += estimateTokens(
      jsonStringify({
        'name': e.key,
        'description': e.value.description ?? '',
        'parameters': e.value.inputSchema,
      }),
    );
  }
  return n;
}
