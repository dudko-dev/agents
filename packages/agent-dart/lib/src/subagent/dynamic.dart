// `config.subagents.dynamic`: the `spawn_subagent` tool (`subagent/dynamic.ts`). The MODEL starts
// a helper agent for a sub-task - a task, an optional role, optionally a subset of its own tools
// by name - and the helper's final answer comes back as the tool result.
//
// A helper is an agent built HERE, from the calling agent's own pieces: its resolved models (the
// same objects), its approval state (the same object: the mode as it is now, the rules, what the
// user chose to always allow), and tool OBJECTS picked from its mounted tools by name. Nothing is
// resolved again from a spec. The only inputs the model has are in `spawnInputSchema`
// (dynamic_shared.dart, where the rules live).

import 'dart:async';

import '../sandbox/engine.dart' show runJsTool;
import '../sandbox/sandbox.dart' show SandboxNotes;
import '../mcp/skills.dart' show McpSkillSource;
import '../skills.dart';
import '../abort.dart';
import '../agent/control.dart';
import '../config.dart';
import '../events.dart';
import '../limits.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../tiers.dart';
import '../tools/approval.dart';
import '../tools/ask_user.dart';
import '../tools/run_caller.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import '../util.dart';
import '../wait_clock.dart';
import 'dynamic_shared.dart';

/// The per-run count of helpers, shared by the tree.
class SpawnRoot {
  SpawnRoot([this.spawned = 0]);
  int spawned;
}

/// What a helper's agent takes over from the run that started it instead of making its own
/// (`SpawnSeed`). Attached to the helper's config out of band ([spawnSeedOf]): a host cannot
/// write one into a config, so there is no public way to hand an agent somebody else's consent
/// state.
class SpawnSeed {
  SpawnSeed({
    required this.approval,
    required this.caller,
    required this.subagent,
    required this.root,
    required this.countParent,
    required this.maySpawn,
    this.control,
    this.elicitations,
    this.askUser,
    this.mcpSkills,
    this.mcpSkillSources,
    this.sandboxNotes,
    this.steer,
  });

  /// The calling run's approval state itself: one gate, in one mode, for its whole tree.
  final ApprovalState approval;

  /// What the helper's run takes from the calling one (its session, its clocks).
  final RunCaller caller;

  /// The helper's id (its `subagent.start` event) and depth: every consent request it makes
  /// says so.
  final ({String id, int depth}) subagent;
  final SpawnRoot root;

  /// Count one tool call on the caller's run (and every run above it); throws when it has none
  /// left.
  final void Function() countParent;

  /// Whether the helper may start helpers of its own (depth, and only if its parent can).
  final bool maySpawn;

  /// The control of the run the host started: helpers at any depth register there.
  final RunControl? control;

  /// The caller's count of questions asked of the user: one number for the tree.
  final AskedCount? elicitations;

  /// The caller's way to the person: the helper's `ask_user` asks through it. Without it the
  /// helper has no `ask_user`, whatever its config says.
  final AskUserChannel? askUser;

  /// The MCP servers' skills the caller acts on: the helper works for them too, so a tool of its
  /// that runs code is always asked while there is one.
  final List<String> Function()? mcpSkills;

  /// The skill sources of the MCP servers the RUN has (the root agent's, from its mounted tools):
  /// a helper's MCP skills are judged on the run's scope, not on the tools it was given - a node
  /// or a helper with none of a server's tools still loads that server's skill (the person asked
  /// in its own run, as any run is), and by URI only from these servers. It mounts nothing: the
  /// helper's tools stay the ones it was given.
  final List<McpSkillSource>? mcpSkillSources;

  /// The caller's sandbox sentences, when the helper was given the caller's own `run_js`.
  final SandboxNotes? sandboxNotes;

  /// A node of a graph (the Orchestrator mode): what the person sent the run since this node last
  /// asked, for the node's next tool-calling round. The run's own queue is not touched - the
  /// graph editor takes the messages at the wave's boundary as ever.
  final List<QueuedMessage> Function()? steer;
}

final _seeds = Expando<SpawnSeed>('spawnSeed');

/// The seed of a helper's config (null for every config a host wrote).
SpawnSeed? spawnSeedOf(AgentConfig config) => _seeds[config];

/// Internal - give a config the seed of a helper. Never exported from the package.
void seedHelperConfig(AgentConfig config, SpawnSeed seed) => _seeds[config] = seed;

/// Where a run stands among the helpers the model starts (`SpawnRun`). Reaches the tool as
/// `agentRun.spawn`.
class SpawnRun {
  SpawnRun({
    this.id,
    required this.depth,
    required this.root,
    required this.acquire,
    required this.usage,
    required this.toolCalls,
    required this.countCall,
    required this.stepWrites,
    this.thinking,
    required this.approval,
    required this.caller,
  });

  /// The run's consent state (its own mode): its helpers are gated by it.
  final ApprovalState approval;

  /// What its helpers' runs take from it.
  final RunCaller caller;

  /// The helper's id; null for the run the host started.
  final String? id;

  /// 0 for the host's run, 1 for its helpers, ...
  final int depth;
  final SpawnRoot root;

  /// This run's helpers that are running: what each may still spend of this run's budgets.
  final List<SpawnReservation> running = [];

  /// At most `maxConcurrent` helpers of this run at once.
  final Future<void Function()> Function([AbortSignal? signal]) acquire;
  final Usage Function() usage;
  final int Function() toolCalls;

  /// Count one tool call on this run and every run above it; throws ToolBudgetError.
  final void Function() countCall;

  /// The writes of the step in flight, while it may be escalated (see `tiers.dart`).
  final StepWrites? Function() stepWrites;

  /// The run's own thinking (`RunOptions.thinking`): its helpers think as it does.
  final Object? thinking;
}

SpawnRun createSpawnRun(
  ResolvedDynamicSubagents? settings,
  SpawnSeed? seed, {
  int spawned = 0,
  required Usage Function() usage,
  required int Function() toolCalls,
  required void Function() countCall,
  required StepWrites? Function() stepWrites,
  Object? thinking,
  required ApprovalState approval,
  required RunCaller caller,
}) => SpawnRun(
  id: seed?.subagent.id,
  depth: seed?.subagent.depth ?? 0,
  root: seed?.root ?? SpawnRoot(spawned),
  acquire: createSpawnGate(settings?.maxConcurrent ?? 1),
  usage: usage,
  toolCalls: toolCalls,
  countCall: countCall,
  stepWrites: stepWrites,
  thinking: thinking,
  approval: approval,
  caller: caller,
);

/// The slice of an agent a helper runs through.
abstract interface class HelperAgent {
  Future<({String finalText, bool stopped})> runHelper(
    String goal, {
    AbortSignal? signal,
    void Function(AgentEvent event)? onEvent,
  });
}

/// The caller's resolved models.
class HelperModels {
  const HelperModels({
    required this.executor,
    required this.planner,
    required this.synthesizer,
    this.tiers,
  });
  final LanguageModel executor;
  final LanguageModel planner;
  final LanguageModel synthesizer;
  final Map<ModelTier, StageInput>? tiers;
}

class DynamicSubagentDeps {
  DynamicSubagentDeps({
    required this.settings,
    required this.config,
    required this.limits,
    required this.maxToolCalls,
    required this.maxIterations,
    required this.tools,
    required this.implicit,
    required this.models,
    required this.mayNest,
    required this.createAgent,
    this.skills,
    this.mcpSkillSources,
    this.sandboxNotes,
  });
  final ResolvedDynamicSubagents settings;

  /// The agent's config as it was given.
  final AgentConfig config;

  /// Its effective run limits.
  final TokenLimits limits;
  final int maxToolCalls;
  final int maxIterations;

  /// Its mounted tools (after the filters), read at each call.
  final ToolSet Function() tools;

  /// Names a helper has by rule, whatever is asked (the built-in meta-tools).
  final List<String> Function() implicit;
  final HelperModels models;

  /// Whether a helper of this agent may start helpers of its own, the depth aside.
  final bool Function() mayNest;
  final Future<HelperAgent> Function(AgentConfig config) createAgent;

  /// The caller's skills, its lessons included (read live): a helper is given them as they are.
  final List<Skill> Function()? skills;

  /// The skill sources of the MCP servers the caller's run has (`SpawnSeed.mcpSkillSources`).
  final List<McpSkillSource> Function()? mcpSkillSources;

  /// The caller's sandbox sentences while its `run_js` is the sandbox's own tool.
  final SandboxNotes? Function()? sandboxNotes;
}

/// The names of the notebook's tools (learning): never given to a helper.
const saveSkillTool = 'save_skill';
const forgetSkillTool = 'forget_skill';

TokenLimits _mergeLimits(TokenLimits? base, TokenLimits over) => TokenLimits(
  maxInputTokens: over.maxInputTokens ?? base?.maxInputTokens,
  maxOutputTokens: over.maxOutputTokens ?? base?.maxOutputTokens,
  maxReasoningTokens: over.maxReasoningTokens ?? base?.maxReasoningTokens,
  maxTotalTokens: over.maxTotalTokens ?? base?.maxTotalTokens,
  perCall: base?.perCall,
  whenThinking: base?.whenThinking,
);

/// The `spawn_subagent` tool (`createDynamicSubagentTool`).
AgentTool createDynamicSubagentTool(DynamicSubagentDeps deps) {
  final settings = deps.settings;
  final t = AgentTool(
    rawInput: true,
    description: spawnToolDescription(settings.defaultTools),
    inputSchema: spawnInputSchema,
    promptHint: spawnInputHint,
    // Starting a helper changes nothing by itself: every call the helper makes passes the same
    // gate as the parent's would. So 'ask-writes' and 'read-only' let the spawn through (and
    // still ask about / refuse the helper's writes); 'ask-all' and a rule on spawn_subagent apply.
    readOnly: true,
    execute: (raw, options) async {
      final runCtx = toolRunContextOf(options);
      final scope = runCtx?.spawn;
      if (runCtx == null || scope == null) {
        throw StateError('$spawnSubagentTool can only be called inside a run');
      }
      // A helper that FINISHED in an earlier attempt at this step did its work then.
      final earlier = replayedWrite(scope.stepWrites(), spawnSubagentTool, raw);
      if (earlier != null) return replayOutput(earlier.output);
      final input = cleanSpawnInput(raw);
      // ── may another helper start? ──
      assertSpawnAllowed(
        depth: scope.depth,
        spawned: scope.root.spawned,
        maxDepth: settings.maxDepth,
        maxChildren: settings.maxChildren,
      );
      // ── its tools: a subset of what THIS agent has ──
      final parentTools = deps.tools();
      final names = narrowSubagentTools(
        [for (final e in parentTools.entries) SpawnToolEntry(e.key, e.value.readOnly)],
        input.tools,
        defaultTools: settings.defaultTools,
        implicit: [spawnSubagentTool, ...deps.implicit()],
        // The notebook is the parent's.
        withheld: const [saveSkillTool, forgetSkillTool],
      );
      final tools = <String, AgentTool>{for (final n in names) n: parentTools[n]!};
      final depth = scope.depth + 1;
      // A helper may start helpers only below the depth limit, and only if its parent can.
      final maySpawn = depth < settings.maxDepth && deps.mayNest();

      scope.root.spawned += 1;
      final id = randomUuid();
      const name = spawnSubagentTool;
      void emit(AgentEvent e) => runCtx.emit(e);
      final parentSignal = options.abortSignal ?? runCtx.signal;
      void Function() release;
      try {
        release = await scope.acquire(parentSignal);
      } catch (_) {
        scope.root.spawned = scope.root.spawned > 0 ? scope.root.spawned - 1 : 0;
        rethrow;
      }

      final controller = AbortController();
      void Function()? removeParent;
      var timedOut = false;
      var stoppedByUser = false;
      WaitTimer? timer;
      // The helper's time limit is a deadline of THIS run's clock, stopped while the helper
      // waits for a person.
      final clock = runCtx.clock ?? WaitClock();
      final waits = followHumanWaits(clock);
      void Function()? unregister;
      SpawnReservation? reservation;
      var spent = Usage.empty;
      var calls = 0;
      var started = false;
      var settle = beginWrite(null, spawnSubagentTool, raw);
      try {
        // ── its budgets: a share of what is left of this run's ──
        final budget = shareSubagentBudget(
          SpawnParentBudget(
            limits: deps.limits,
            usage: scope.usage(),
            maxToolCalls: deps.maxToolCalls,
            toolCalls: scope.toolCalls(),
            maxIterations: deps.maxIterations,
          ),
          scope.running,
          budgetShare: settings.budgetShare,
          minTokens: settings.minTokens,
        );
        final config = deps.config.copyWith(
          // The caller's models as they are: nothing is resolved from a spec again.
          model: deps.models.executor,
          planner: deps.models.planner,
          synthesizer: deps.models.synthesizer,
          executorTiers: deps.models.tiers ?? const {},
          tools: tools,
          maxIterations: budget.maxIterations,
          limits: _mergeLimits(deps.config.limits, budget.limits),
          maxToolCalls: budget.maxToolCalls,
          // The run's thinking (`RunOptions.thinking`), when it set one, in place of the config's.
          thinking: scope.thinking,
          skills: deps.skills?.call(),
          // A helper starts from the task alone: no memory, no session; it asks the person
          // only through its caller's channel (the seed); the notebook is the caller's.
          clear: const {
            'memory',
            'sessionId',
            'persistence',
            'askUser',
            'availableTools',
            'learning',
            // A helper reaches the network only through the caller's own tool objects (picked
            // by name): it never mounts a web_fetch / web_search of its own.
            'egress',
            'search',
            'sandbox',
            'media',
          },
        );
        seedHelperConfig(
          config,
          SpawnSeed(
            approval: scope.approval,
            caller: scope.caller,
            subagent: (id: id, depth: depth),
            root: scope.root,
            countParent: () {
              scope.countCall();
              calls += 1;
            },
            maySpawn: maySpawn,
            control: runCtx.control,
            elicitations: runCtx.elicitations,
            askUser: runCtx.askUser,
            mcpSkills: runCtx.mcpSkills,
            mcpSkillSources: deps.mcpSkillSources?.call(),
            sandboxNotes: tools[runJsTool] != null ? deps.sandboxNotes?.call() : null,
          ),
        );

        removeParent = parentSignal?.addListener(controller.abort);
        if (settings.timeoutMs > 0) {
          timer = clock.timer(settings.timeoutMs, () {
            timedOut = true;
            controller.abort();
          });
        }
        reservation = SpawnReservation(
          limits: budget.limits,
          maxToolCalls: budget.maxToolCalls,
          usage: () => spent,
          toolCalls: () => calls,
        );
        scope.running.add(reservation);

        started = true;
        emit(
          SubagentStartEvent(
            id: id,
            name: name,
            task: input.task,
            parentId: runCtx.runId,
            depth: 1,
            dynamic: true,
            role: input.role,
            tools: names,
          ),
        );
        unregister = runCtx.control?.registerSubagent(
          SubagentInfo(
            id: id,
            name: name,
            task: input.task,
            startedAt: DateTime.now().millisecondsSinceEpoch,
            parentId: scope.id,
            depth: depth,
            dynamic: true,
            role: input.role,
          ),
          () {
            stoppedByUser = true;
            controller.abort();
          },
        );
        // The helper's work is a write of this step: one that is stopped under it has an
        // unknown outcome.
        settle = beginWrite(scope.stepWrites(), spawnSubagentTool, raw);
        final agent = await deps.createAgent(config);
        String? runError;
        final result = await agent.runHelper(
          renderSubagentTask(input),
          signal: controller.signal,
          onEvent: (event) {
            waits.see(event.toJson());
            if (event is ErrorEvent && event.phase == 'run') runError = event.error;
            if (event is UsageEvent) {
              // Charged to the parent as it happens: the parent's limits see a long helper.
              spent = spent + event.usage;
              runCtx.addUsage(event.usage);
            }
            emit(SubagentEventEvent(id: id, name: name, event: adoptSubagentEvent(event, id)));
          },
        );
        if (result.stopped) throw AbortError('The helper was aborted');
        if (runError != null) throw StateError(runError!);
        emit(SubagentCompleteEvent(id: id, name: name, text: result.finalText, usage: spent));
        settle((output: result.finalText));
        return result.finalText;
      } catch (err) {
        settle(null, parentSignal?.aborted ?? false);
        if (!started) {
          // Refused before it began (the budget): nothing was announced, nothing ran.
          scope.root.spawned = scope.root.spawned > 0 ? scope.root.spawned - 1 : 0;
          rethrow;
        }
        // The user's stop wins over a deadline that fired at the same moment.
        final message = stoppedByUser
            ? 'the helper was stopped by the user before it finished - carry on without its result, or take another approach'
            : timedOut
            ? 'the helper timed out after ${settings.timeoutMs}ms'
            : (err is StateError ? err.message : errorMessage(err));
        emit(
          SubagentErrorEvent(
            id: id,
            name: name,
            error: message,
            stopped: stoppedByUser,
            usage: spent,
          ),
        );
        if (stoppedByUser || timedOut) throw StateError('$spawnSubagentTool: $message');
        rethrow;
      } finally {
        unregister?.call();
        timer?.cancel();
        waits.end();
        removeParent?.call();
        if (reservation != null) scope.running.remove(reservation);
        release();
      }
    },
  );
  return t;
}
