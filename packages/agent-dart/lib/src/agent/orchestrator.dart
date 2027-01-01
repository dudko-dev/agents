// The Orchestrator mode (`config.mode: 'orchestrator'`, `RunOptions(mode:)`;
// `agent/orchestrator.ts`): the planner lays the work out as a graph of agents
// ([createGraphPlan]) and the pipeline ENGINE runs it ([runOrchestratedGraph]) - this file
// schedules nothing itself. The pure rules (normalize, check, the catalogue, the prompts) are
// `orchestrator_shared.dart`.
//
// A node is run like a helper of `spawn_subagent` (subagent/dynamic.dart): an agent built from the
// calling agent's own pieces - its resolved models (a tier picked by the graph's `worker`), its
// approval state, tool OBJECTS picked from its mounted tools by name, a share of what is left of
// the run's budgets. Nothing is resolved again from a spec: a node can only have less. A `worker`
// that names a subagent the host defined (createSubagentTool, a profile of it) runs the node
// through that tool's own call, gate included.

import 'dart:async';

import '../abort.dart';
import '../config.dart';
import '../events.dart';
import '../limits.dart';
import '../llm/generate.dart';
import '../json.dart';
import '../loop_types.dart';
import '../pipeline/engine.dart';
import '../pipeline/pipeline.dart';
import '../mcp/skills.dart' show McpSkillSource;
import '../skills.dart';
import '../subagent/dynamic.dart';
import '../subagent/dynamic_shared.dart';
import '../subagent/tool.dart';
import '../tools/approval.dart' show isReadOnlyCall;
import '../tools/ask_user.dart';
import '../tools/search.dart';
import '../tools/tool.dart';
import '../util.dart';
import 'control.dart';
import 'internal.dart';
import 'orchestrator_shared.dart';
import 'runner.dart';

// NOTE: no maxItems on any array - Anthropic's native structured output rejects it. The caps are
// in the prompt and enforced by normalizeGraph. The JSON Schemas the TypeScript cores' Zod
// schemas produce.
const _graphNodeProperties = <String, Object?>{
  'id': {'type': 'string', 'minLength': 1, 'description': 'Short slug, e.g. "research"'},
  'role': {'type': 'string', 'minLength': 1, 'description': 'One line: what this node is'},
  'instructions': {'type': 'string', 'minLength': 1, 'description': 'What it must do and hand on'},
  'worker': {'type': 'string', 'description': 'One of WORKERS; leave it out for the default'},
  'tools': {
    'type': 'array',
    'items': {'type': 'string'},
    'description': 'Names from TOOLS',
  },
  'mcpServers': {
    'type': 'array',
    'items': {'type': 'string'},
    'description': 'Names from MCP SERVERS',
  },
  'skills': {
    'type': 'array',
    'items': {'type': 'string'},
    'description': 'Names from SKILLS',
  },
  'routes': {
    'type': 'array',
    'items': {
      'type': 'object',
      'properties': {
        'label': {'type': 'string', 'minLength': 1},
        'description': {'type': 'string'},
      },
      'required': ['label'],
      'additionalProperties': false,
    },
    'description': 'The routes it picks one of after it answers',
  },
  'join': {
    'type': 'string',
    'enum': ['all', 'any'],
  },
  'kind': {
    'type': 'string',
    'enum': ['agent', 'review', 'human'],
  },
};

const _graphNode = <String, Object?>{
  'type': 'object',
  'properties': _graphNodeProperties,
  'required': ['id', 'role', 'instructions'],
  'additionalProperties': false,
};

const _whenEnum = <String, Object?>{
  'type': 'string',
  'enum': ['always', 'route', 'otherwise', 'contains'],
};

const _graphEdge = <String, Object?>{
  'type': 'object',
  'properties': {
    'from': {'type': 'string', 'minLength': 1},
    'to': {'type': 'string', 'minLength': 1},
    'when': _whenEnum,
    'label': {'type': 'string', 'description': 'The route label, for when = "route"'},
    'text': {'type': 'string', 'description': 'The text, for when = "contains"'},
  },
  'required': ['from', 'to'],
  'additionalProperties': false,
};

/// The planner's graph (`GraphPlanSchema`).
const graphPlanSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'thought': {
      'type': 'string',
      'minLength': 1,
      'description': 'One paragraph: how the work is laid out',
    },
    'nodes': {
      'type': 'array',
      'items': _graphNode,
      'description': 'Empty for a greeting or small talk',
    },
    'entry': {'type': 'string', 'description': 'The id of the node that receives the request'},
    'edges': {'type': 'array', 'items': _graphEdge},
    'maxNodeVisits': {'type': 'integer'},
  },
  'required': ['thought', 'nodes', 'entry', 'edges'],
  'additionalProperties': false,
};

/// The graph editor's answer (`GraphEditSchema`): flat operations (no union, no maxItems).
const graphEditSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'mode': {
      'type': 'string',
      'enum': ['keep', 'edit', 'finish'],
      'description': 'keep = go on as it is; edit = apply ops',
    },
    'reason': {'type': 'string', 'minLength': 1, 'description': 'One sentence'},
    'ops': {
      'type': 'array',
      'items': {
        'type': 'object',
        'properties': {
          'op': {
            'type': 'string',
            'enum': [
              'add_node',
              'update_node',
              'remove_node',
              'add_edge',
              'remove_edge',
              'add_review',
              'enqueue',
              'set_visits',
            ],
          },
          'node': {
            'type': 'object',
            'properties': _graphNodeProperties,
            'additionalProperties': false,
          },
          'id': {'type': 'string'},
          'from': {
            'type': 'array',
            'items': {'type': 'string'},
            'description': 'add_edge / remove_edge: one id; enqueue: ids',
          },
          'to': {'type': 'string'},
          'when': _whenEnum,
          'label': {'type': 'string'},
          'text': {'type': 'string'},
          'visits': {'type': 'integer'},
        },
        'required': ['op'],
        'additionalProperties': false,
      },
    },
  },
  'required': ['mode', 'reason'],
  'additionalProperties': false,
};

const _tierNames = ['light', 'standard', 'strong'];

// Tools that read what the run does not control.
const _untrustedTools = {'web_fetch', 'web_search'};

/// What a graph of this agent may name: workers, tools, MCP servers, skills
/// (`orchestratorResources`).
OrchestratorResources orchestratorResources({
  required ToolSet tools,
  required List<ToolCatalogEntryOf> catalog,
  required Iterable<String> hidden,
  required List<({String name, String description})> skills,
  Map<String, String>? tiers,
}) {
  final workers = <OrchestratorWorker>[];
  if (tiers != null) {
    for (final tier in _tierNames) {
      if (tier == 'standard' || tiers[tier] != null) {
        final id = tiers[tier];
        workers.add(
          OrchestratorWorker(
            name: tier,
            kind: 'tier',
            description:
                'the $tier model${id != null && id.isNotEmpty ? ' ($id)' : ''}: ${tier == 'light'
                    ? 'cheap and fast, for simple work'
                    : tier == 'strong'
                    ? 'the strongest, for hard work'
                    : 'the default'}',
          ),
        );
      }
    }
  }
  final hiddenSet = {spawnSubagentTool, saveSkillTool, forgetSkillTool, ...hidden};
  final list = <OrchestratorTool>[];
  final servers = <String, int>{};
  for (final entry in catalog) {
    final tool = tools[entry.name];
    if (tool == null || hiddenSet.contains(entry.name)) continue;
    final mark = subagentWorkerOf(tool);
    if (mark != null) {
      final kind = mark.remote ? 'remote' : 'subagent';
      workers.add(OrchestratorWorker(name: entry.name, kind: kind, description: entry.description));
      for (final p in mark.profiles.entries) {
        workers.add(
          OrchestratorWorker(name: '${entry.name}:${p.key}', kind: kind, description: p.value),
        );
      }
      continue;
    }
    final server = entry.server;
    if (server != null) servers[server] = (servers[server] ?? 0) + 1;
    list.add(
      OrchestratorTool(
        name: entry.name,
        description: entry.description,
        readOnly: tool.readOnly,
        server: server,
        untrusted: _untrustedTools.contains(entry.name),
      ),
    );
  }
  return OrchestratorResources(
    workers: workers,
    tools: list,
    mcpServers: [
      for (final e in servers.entries)
        (name: e.key, description: 'an MCP server with ${e.value} tool(s)'),
    ],
    skills: skills,
  );
}

/// What [createGraphPlan] came to (`GraphPlanOutcome`): 'graph' (with [graph] and [definition]),
/// 'empty' (the planner found nothing to do with tools: answered as an empty plan is), or
/// 'fallback' (no graph that can run: the run goes on in the plan mode, [reason], [issues]).
class GraphPlanOutcome {
  const GraphPlanOutcome._(
    this.kind, {
    this.graph,
    this.definition,
    this.thought,
    this.reason,
    this.issues,
    required this.usage,
  });
  final String kind;
  final GraphPlan? graph;
  final Map<String, Object?>? definition;
  final String? thought;
  final String? reason;
  final List<String>? issues;
  final Usage usage;
}

({List<GraphIssue> issues, Map<String, Object?> definition}) _issuesOf(
  GraphPlan graph,
  OrchestratorResources resources,
  ResolvedOrchestrator settings,
) {
  final definition = graphToPipeline(
    graph,
    maxNodeVisits: settings.maxNodeVisits,
    maxRuns: settings.maxRuns,
  );
  final issues = checkOrchestratorGraph(graph, human: resources.human);
  if (issues.isEmpty) {
    for (final e in validatePipeline(definition).errors) {
      issues.add(GraphIssue(e.code, e.message, nodeId: e.nodeId));
    }
  }
  return (issues: issues, definition: definition);
}

String _renderHistory(AgentContext ctx) {
  final turns = [
    for (final m in ctx.history)
      if (m.role != 'system') m,
  ];
  final recent = turns.length > 8 ? turns.sublist(turns.length - 8) : turns;
  return recent.map((m) => '${m.role}: ${clip(m.content, 1500)}').join('\n');
}

/// The graph of a run: one structured call to the planner's model (its stage options, thinking,
/// cap), normalized and checked; on problems ONE repair call with the graph and the problems.
/// Still invalid, the call failed, or the planner's model has no structured output (a tiny local
/// model): `fallback` - the run goes on with the plan loop. A stop of the run throws.
Future<GraphPlanOutcome> createGraphPlan(
  AgentContext ctx,
  String goal,
  OrchestratorResources resources,
  ResolvedOrchestrator settings,
) async {
  var usage = Usage.empty;
  if (ctx.plannerMode != 'native') {
    return GraphPlanOutcome._(
      'fallback',
      reason: "the planner's model has no structured output: a graph needs it",
      usage: usage,
    );
  }
  final system = orchestratorSystemPrompt(
    renderOrchestratorCatalog(resources),
    maxNodes: settings.maxNodes,
    maxNodeVisits: settings.maxNodeVisits,
  );
  final base = renderGraphPlanPrompt(goal, _renderHistory(ctx), const []);
  Future<Object?> call(String prompt) async {
    try {
      final r = await withReasoningRoom<StructuredResult>(
        ctx,
        'planner',
        Phase.plan,
        () => generateStructured(
          ctx.plannerModel,
          graphPlanSchema,
          stageCall(ctx, 'planner', system).generateOptions(
            prompt: prompt,
            temperature: ctx.config.temperature,
            signal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          ),
        ),
        (r) => (finishReason: r.finishReason, usage: r.usage),
        (spent) => usage = usage + spent,
      );
      usage = usage + r.usage;
      return r.object;
    } catch (err) {
      usage = usage + usageOfError(err);
      rethrow;
    }
  }

  void warn(List<String> lines) {
    for (final line in lines) {
      ctx.log.warn('[orchestrator] $line');
    }
  }

  GraphPlanOutcome failed(Object err, String reason, [List<GraphIssue>? issues]) {
    if (ctx.aborted) throw err;
    return GraphPlanOutcome._(
      'fallback',
      reason: '$reason: ${errorMessage(err)}',
      issues: issues != null && issues.isNotEmpty ? [for (final i in issues) i.message] : null,
      usage: usage,
    );
  }

  Object? raw;
  try {
    raw = await call(base);
  } catch (err) {
    return failed(err, 'the planner could not lay out a graph');
  }
  var normalized = normalizeGraph(
    raw,
    resources,
    maxNodes: settings.maxNodes,
    maxNodeVisits: settings.maxNodeVisits,
  );
  warn(normalized.warnings);
  if ((normalized.graph['nodes']! as List).isEmpty) {
    return GraphPlanOutcome._(
      'empty',
      thought: normalized.graph['thought'] as String,
      usage: usage,
    );
  }
  var checked = _issuesOf(normalized.graph, resources, settings);
  if (checked.issues.isNotEmpty) {
    warn([for (final i in checked.issues) 'the graph could not run: ${i.message}']);
    try {
      raw = await call(renderGraphRepairPrompt(base, normalized.graph, checked.issues));
    } catch (err) {
      return failed(err, 'the graph could not run, and its repair failed', checked.issues);
    }
    normalized = normalizeGraph(
      raw,
      resources,
      maxNodes: settings.maxNodes,
      maxNodeVisits: settings.maxNodeVisits,
    );
    warn(normalized.warnings);
    if ((normalized.graph['nodes']! as List).isEmpty) {
      return GraphPlanOutcome._(
        'fallback',
        reason: 'the repaired graph has no nodes',
        issues: [for (final i in checked.issues) i.message],
        usage: usage,
      );
    }
    checked = _issuesOf(normalized.graph, resources, settings);
    if (checked.issues.isNotEmpty) {
      return GraphPlanOutcome._(
        'fallback',
        reason: 'the graph could not run, even after a repair',
        issues: [for (final i in checked.issues) i.message],
        usage: usage,
      );
    }
  }
  return GraphPlanOutcome._(
    'graph',
    graph: normalized.graph,
    definition: checked.definition,
    usage: usage,
  );
}

/// What createAgent hands the runner for the nodes: the agent's own pieces
/// (`OrchestratorNodeDeps`).
class OrchestratorNodeDeps {
  OrchestratorNodeDeps({
    required this.config,
    required this.limits,
    required this.maxToolCalls,
    required this.maxIterations,
    required this.tools,
    required this.implicit,
    required this.models,
    required this.skills,
    required this.createAgent,
    this.mcpSkillSources,
  });
  final AgentConfig config;
  final TokenLimits limits;
  final int maxToolCalls;
  final int maxIterations;
  final ToolSet Function() tools;
  final List<String> Function() implicit;
  final HelperModels models;

  /// The run's skills as they are now: the host's, the lessons it wrote and the MCP servers'
  /// (made at run time, never by a config). A node is given them all; its brief names the ones
  /// to load.
  final List<Skill> Function() skills;
  final Future<Agent> Function(AgentConfig config) createAgent;

  /// The skill sources of the MCP servers the run has: a node's MCP skills are judged on them
  /// (`SpawnSeed.mcpSkillSources`), never on the tools the node was given.
  final List<McpSkillSource> Function()? mcpSkillSources;
}

/// What a run hands the nodes: where it stands (the spawn scope) and its context.
class OrchestratorNodeRun {
  OrchestratorNodeRun({
    required this.scope,
    this.control,
    this.runId,
    this.elicitations,
    this.mcpSkills,
    this.askUser,
    this.steer = false,
    required this.addUsage,
  });
  final SpawnRun scope;
  final RunControl? control;
  final String? runId;
  final AskedCount? elicitations;

  /// The MCP servers' skills the run acts on (its own callers' included): a node works for them
  /// too, so a tool of its that runs code is always asked.
  final List<String> Function()? mcpSkills;
  final AskUserChannel? askUser;

  /// `orchestrator.steerNodes`: the person's messages reach the nodes at work.
  final bool steer;
  final void Function(Usage usage, [UsagePhase? phase]) addUsage;
}

/// What the person has sent and this node was not told yet, each message once.
/// ([take]); and a note on the messages it read of each tool it then called that changed something
/// ([acted]), for the graph editor.
class _Steer {
  _Steer(this._control, this._nodeId);
  final RunControl _control;
  final String _nodeId;
  final _told = <String, QueuedMessage>{};

  List<QueuedMessage> take() {
    final fresh = [
      for (final m in _control.peek())
        if (!_told.containsKey(m.id)) m,
    ];
    for (final m in fresh) {
      _told[m.id] = m..told.add(_nodeId);
    }
    return fresh;
  }

  void acted(String tool) {
    for (final m in _told.values) {
      (m.acted[_nodeId] ??= {}).add(tool);
    }
  }
}

// The editor must know who read it already: the nodes were told to leave new work to it.
// The names of the tools they called since, never the arguments: a node may have done the work anyway.
String _personWrote(QueuedMessage m) {
  if (m.told.isEmpty) return 'the person wrote: ${m.text}';
  final acted = [for (final e in m.acted.entries) '${e.key}: ${e.value.join(', ')}'];
  final since = acted.isEmpty
      ? ''
      : '. After reading it they called tools that change something - ${acted.join('; ')} - so look at what they did first: work of this message that is done already is not added again';
  return 'the person wrote: ${m.text}\n  (the nodes at work read this message already: ${m.told.join(', ')} - each was told to change only its own task and to start no new work. New work it asks for is yours to add, once$since)';
}

/// The tool a call of the node, or of a helper it started, came back from with success.
({String name, String id})? _succeeded(AgentEvent event) {
  if (event is SubagentEventEvent) return _succeeded(event.event);
  if (event is StepToolResultEvent) {
    return event.ok ? (name: event.name, id: event.callId ?? event.name) : null;
  }
  if (event is! JsonAgentEvent) return null;
  final e = _innermost(event.json);
  return e['type'] == 'step.tool-result' && e['ok'] == true
      ? (name: '${e['name']}', id: '${e['callId'] ?? e['name']}')
      : null;
}

Map<Object?, Object?> _innermost(Map<Object?, Object?> json) {
  var e = json;
  while (e['type'] == 'subagent.event' && e['event'] is Map) {
    e = e['event']! as Map;
  }
  return e;
}

// What each call was asked with, by its id: whether it changed something can depend on it.
void _keepInput(Map<String, Object?> inputs, AgentEvent event) {
  if (event is SubagentEventEvent) return _keepInput(inputs, event.event);
  if (event is StepToolCallEvent) {
    inputs[event.callId ?? event.name] = event.input;
  } else if (event is JsonAgentEvent) {
    final e = _innermost(event.json);
    if (e['type'] == 'step.tool-call') inputs['${e['callId'] ?? e['name']}'] = e['input'];
  }
}

/// One visit's answer (`NodeAnswer`).
class NodeAnswer {
  NodeAnswer({required this.text, this.toolCalls = const [], this.route, this.reason});
  final String text;
  final List<ToolCall> toolCalls;
  String? route;
  String? reason;
}

TokenLimits _mergeLimits(TokenLimits? base, TokenLimits over) => TokenLimits(
  maxInputTokens: over.maxInputTokens ?? base?.maxInputTokens,
  maxOutputTokens: over.maxOutputTokens ?? base?.maxOutputTokens,
  maxReasoningTokens: over.maxReasoningTokens ?? base?.maxReasoningTokens,
  maxTotalTokens: over.maxTotalTokens ?? base?.maxTotalTokens,
  perCall: base?.perCall,
  whenThinking: base?.whenThinking,
);

ModelTier? _tierOf(Object? worker) => switch (worker) {
  'light' => ModelTier.light,
  'standard' => ModelTier.standard,
  'strong' => ModelTier.strong,
  _ => null,
};

/// One visit of an agent node: a helper of the run, its events as a helper's (`runAgentNode`).
Future<NodeAnswer> runAgentNode(
  OrchestratorNodeDeps deps,
  OrchestratorNodeRun run,
  ResolvedOrchestrator settings,
  OrchestratorResources resources,
  List<SpawnReservation> running,
  Map<String, Object?> node,
  String request,
  PipelineNodeInput input,
  void Function(AgentEvent event) emit,
  AbortSignal signal,
) async {
  final scope = run.scope;
  final nodeId = node['id']! as String;
  // ── its tools: a subset of what this agent has ─────────────────────────
  final parentTools = deps.tools();
  final names = narrowSubagentTools(
    [for (final e in parentTools.entries) SpawnToolEntry(e.key, e.value.readOnly)],
    nodeToolNames(node, resources),
    defaultTools: settings.defaultTools,
    implicit: [spawnSubagentTool, ...deps.implicit()],
    withheld: const [saveSkillTool, forgetSkillTool],
  );
  final tools = <String, AgentTool>{for (final n in names) n: parentTools[n]!};
  final steer = run.steer && run.control != null ? _Steer(run.control!, nodeId) : null;
  // ── its budgets: a share of what is left of the run's ──────────────────
  final budget = shareSubagentBudget(
    SpawnParentBudget(
      limits: deps.limits,
      usage: scope.usage(),
      maxToolCalls: deps.maxToolCalls,
      toolCalls: scope.toolCalls(),
      maxIterations: deps.maxIterations,
    ),
    running,
    budgetShare: settings.nodeBudgetShare,
    minTokens: 1,
  );
  final skills = deps.skills();
  final tier = _tierOf(node['model']);
  final tierModel = tier == ModelTier.light || tier == ModelTier.strong
      ? (deps.models.tiers ?? const {})[tier]
      : null;
  final config = deps.config.copyWith(
    model: tierModel ?? deps.models.executor,
    planner: deps.models.planner,
    synthesizer: deps.models.synthesizer,
    // A tier the graph named runs the node; else the run's own tiers.
    executorTiers: deps.models.tiers != null && tier == null ? deps.models.tiers : const {},
    tools: tools,
    // The run's skills, read now (the lessons and the MCP servers' ones among them), in place of
    // the config's: what the node's brief names is there to load.
    skills: [...skills],
    maxIterations: budget.maxIterations,
    limits: _mergeLimits(deps.config.limits, budget.limits),
    maxToolCalls: budget.maxToolCalls,
    planning: settings.nodePlanning,
    synthesize: 'auto',
    // The run's thinking (`RunOptions.thinking`), when it set one, in place of the config's.
    thinking: scope.thinking,
    clear: const {
      'memory',
      'sessionId',
      'persistence',
      'askUser',
      'availableTools',
      'subagents',
      'mode',
      'orchestrator',
      // The notebook is the run's: a node does not write lessons of its own.
      'learning',
      // The network only through the run's own tool objects, picked by name.
      'egress',
      'search',
      'sandbox',
      'media',
    },
  );
  final id = randomUuid();
  var calls = 0;
  var spent = Usage.empty;
  seedHelperConfig(
    config,
    SpawnSeed(
      approval: scope.approval,
      caller: scope.caller,
      subagent: (id: id, depth: 1),
      root: scope.root,
      countParent: () {
        scope.countCall();
        calls += 1;
      },
      maySpawn: false,
      control: run.control,
      elicitations: run.elicitations,
      mcpSkills: run.mcpSkills,
      mcpSkillSources: deps.mcpSkillSources?.call(),
      askUser: run.askUser,
      steer: steer?.take,
    ),
  );
  final reservation = SpawnReservation(
    limits: budget.limits,
    maxToolCalls: budget.maxToolCalls,
    usage: () => spent,
    toolCalls: () => calls,
  );
  running.add(reservation);
  final controller = AbortController();
  final removeAbort = signal.addListener(controller.abort);
  if (signal.aborted) controller.abort();
  var stoppedByUser = false;
  final name = node['name'];
  final role = name is String && name.isNotEmpty ? name : nodeId;
  final unregister = run.control?.registerSubagent(
    SubagentInfo(
      id: id,
      name: nodeId,
      task: role,
      startedAt: DateTime.now().millisecondsSinceEpoch,
      depth: 1,
      dynamic: true,
      role: role,
    ),
    () {
      stoppedByUser = true;
      controller.abort();
    },
  );
  emit(
    SubagentStartEvent(
      id: id,
      name: nodeId,
      task: clip(request, 2000),
      parentId: run.runId,
      depth: 1,
      dynamic: true,
      role: role,
      tools: names,
    ),
  );
  try {
    final agent = await deps.createAgent(config);
    String? runError;
    final inputs = <String, Object?>{};
    final result = await agent.run(
      '${renderNodeRole(node)}\n\n---\n\n$request',
      RunOptions(
        signal: controller.signal,
        onEvent: (event) {
          if (event is ErrorEvent && event.phase == 'run') runError = event.error;
          if (event is UsageEvent) {
            // Charged to the run as it happens: its limits see a long-running node.
            spent = spent + event.usage;
            run.addUsage(event.usage);
          }
          if (steer != null) _keepInput(inputs, event);
          final called = steer == null ? null : _succeeded(event);
          final tool = parentTools[called?.name];
          if (tool != null &&
              called!.name != spawnSubagentTool &&
              !isReadOnlyCall(tool, inputs[called.id])) {
            steer!.acted(called.name);
          }
          emit(SubagentEventEvent(id: id, name: nodeId, event: adoptSubagentEvent(event, id)));
        },
      ),
    );
    if (result.stopped) {
      if (stoppedByUser && !signal.aborted) {
        emit(
          SubagentErrorEvent(
            id: id,
            name: nodeId,
            error: 'stopped by the user',
            stopped: true,
            usage: spent,
          ),
        );
        return NodeAnswer(text: '[the node was stopped by the user before it finished]');
      }
      throw AbortError('The node was aborted');
    }
    if (runError != null) throw StateError(runError!);
    // A node whose last step said it could not be done - and wrote nothing of substance - failed
    // (the editor is asked); one the output cap cut off, or that said so after an answer of
    // substance, hands its answer on with a note (`judgeNodeVisit`).
    final last = result.trace.isEmpty ? null : result.trace.last;
    final judged = judgeNodeVisit(
      last == null ? null : (blocked: last.blocked, summary: last.summary),
      result.finalText,
    );
    if (judged.error != null) throw StateError(judged.error!);
    final text = judged.text!;
    emit(SubagentCompleteEvent(id: id, name: nodeId, text: text, usage: spent));
    final answer = NodeAnswer(
      text: text,
      toolCalls: [for (final s in result.trace) ...s.toolCalls],
    );
    if (((node['routes'] as List?) ?? const []).isNotEmpty) {
      final picked = await pickPipelineRoute(
        node,
        text,
        agent: agent,
        config: config,
        signal: signal,
        onEvent: emit,
        input: input,
      );
      run.addUsage(picked.usage, 'replan');
      if (picked.route != null) answer.route = picked.route;
      if (picked.route != null && picked.reason != null) answer.reason = picked.reason;
    }
    return answer;
  } catch (err) {
    emit(SubagentErrorEvent(id: id, name: nodeId, error: errorMessage(err), usage: spent));
    rethrow;
  } finally {
    unregister?.call();
    removeAbort();
    running.remove(reservation);
  }
}

/// What [runOrchestratedGraph] came to: the engine's result, or the error a node failed with
/// (the visits done are in the trace all the same).
class OrchestratedRun {
  const OrchestratedRun({this.result, this.error});
  final PipelineResult? result;
  final Object? error;
}

/// A node's visit, run live: an agent node, or a subagent worker's call.
typedef OrchestratedNodeRunner =
    Future<NodeAnswer> Function(
      Map<String, Object?> node,
      String request,
      PipelineNodeInput input,
      void Function(AgentEvent event) emit,
      AbortSignal signal,
    );

/// A visit as a step of the run's trace (`<node>#<visit>`).
StepResult visitAsStep(
  Map<String, Object?> definition,
  Map<String, Object?> record,
  List<ToolCall> toolCalls, [
  Map<String, Object?>? node,
]) {
  final nodeId = record['nodeId']! as String;
  final n =
      ((definition['nodes'] as List?) ?? const [])
          .whereType<Map<Object?, Object?>>()
          .where((x) => x['id'] == nodeId)
          .firstOrNull ??
      node;
  final failed = record['failed'];
  return StepResult(
    step: PlanStep(
      id: visitStepId(nodeId, record['visit']! as int),
      description: n?['name'] is String ? n!['name']! as String : nodeId,
      expectedOutcome: n?['instructions'] is String ? n!['instructions']! as String : '',
    ),
    summary: failed != null
        ? '[failed] ${clipNodeOutput('$failed')}'
        : clipNodeOutput('${record['text'] ?? ''}'),
    toolCalls: toolCalls,
    blocked: failed != null,
  );
}

/// Run the graph on the pipeline engine. A stop of the run throws; a node that fails does not
/// (`runOrchestratedGraph`).
Future<OrchestratedRun> runOrchestratedGraph({
  required String input,
  required Map<String, Object?> definition,
  required int maxConcurrent,
  required OrchestratedNodeRunner runNode,
  required List<Map<String, Object?>> done,
  required Future<void> Function(Map<String, Object?> record, StepResult step) onVisit,
  required void Function(AgentEvent event) emit,
  AbortSignal? signal,
  Set<String> untrusted = const {},
  PipelineReviser? revise,
  Set<String>? untrustedSince,
}) async {
  final plan = preparePipeline(definition);
  final recorded = {
    for (final v in done) visitStepId(v['nodeId']! as String, v['visit']! as int): v,
  };
  var active = 0;
  final queue = <Completer<void>>[];
  Future<void> acquire() async {
    if (active < maxConcurrent) {
      active += 1;
      return;
    }
    final c = Completer<void>();
    queue.add(c);
    await c.future;
  }

  void release() {
    if (queue.isNotEmpty) {
      queue.removeAt(0).complete();
    } else {
      active -= 1;
    }
  }

  Future<PipelineNodeOutput> visit(
    Map<String, Object?> node,
    PipelineNodeInput nodeInput,
    PipelineNodeContext nctx,
  ) async {
    final key = visitStepId(node['id']! as String, nodeInput.visit);
    final rec = recorded.remove(key);
    if (rec != null) {
      for (final name in (rec['untrusted'] as List?) ?? const []) {
        untrustedSince?.add('$name');
      }
      return PipelineNodeOutput(
        text: rec['text'] ?? '',
        route: rec['route'],
        reason: rec['reason'],
        failed: rec['failed'],
      );
    }
    await acquire();
    try {
      final answer = await runNode(
        node,
        renderPipelineNodeInput(nodeInput),
        nodeInput,
        (event) => nctx.emit(event.toJson()),
        nctx.signal,
      );
      // A reviewer's last pass takes its way on: a review loop ends in the work it guards.
      final held = lastPassRoute(
        node,
        answer.route,
        (
          visit: nodeInput.visit,
          maxVisits: nodeInput.maxVisits,
          closedRoutes: nodeInput.closedRoutes,
        ),
        [
          for (final e in (nctx.pipeline['edges'] as List?) ?? const [])
            (e as Map).cast<String, Object?>(),
        ],
      );
      final route = held?.route ?? answer.route;
      final reason = held?.reason ?? answer.reason;
      final used = {
        for (final n in [...answer.toolCalls.map((c) => c.name), '${node['model'] ?? ''}'])
          if (untrusted.contains(n)) n,
      }.toList();
      for (final name in used) {
        untrustedSince?.add(name);
      }
      final record = <String, Object?>{
        'nodeId': node['id'],
        'visit': nodeInput.visit,
        'text': answer.text,
        'route': ?route,
        if (route != null && reason != null) 'reason': reason,
        if (used.isNotEmpty) 'untrusted': used,
      };
      await onVisit(record, visitAsStep(definition, record, answer.toolCalls, node));
      return PipelineNodeOutput(
        text: answer.text,
        route: route,
        reason: route != null ? reason : null,
      );
    } catch (err) {
      // With the editor, a visit that fails says so: the boundary asks the editor what now.
      if (revise == null || nctx.signal.aborted || signal?.aborted == true) rethrow;
      final record = <String, Object?>{
        'nodeId': node['id'],
        'visit': nodeInput.visit,
        'text': '',
        'failed': errorMessage(err),
      };
      await onVisit(record, visitAsStep(definition, record, const [], node));
      return PipelineNodeOutput(text: '', failed: record['failed']);
    } finally {
      release();
    }
  }

  try {
    final result = await runPipelineGraph(
      plan,
      visit,
      input: input,
      signal: signal,
      onEvent: (event) => emit(JsonAgentEvent(event)),
      onAbort: 'reject',
      revise: revise,
    );
    return OrchestratedRun(result: result);
  } catch (err) {
    if (signal?.aborted == true) rethrow;
    return OrchestratedRun(error: err);
  }
}

/// Whether the graph ended on exactly one terminal visit (`synthesize: 'auto'` skips the call).
bool singleTerminal(OrchestratedRun run, Map<String, Object?> definition) {
  final result = run.result;
  if (result == null || result.stoppedBy != null || result.text.isEmpty) return false;
  final edges = (definition['edges'] as List?) ?? const [];
  final terminals = {
    for (final n in (definition['nodes'] as List?) ?? const [])
      if (!edges.any((e) => (e as Map)['from'] == (n as Map)['id'])) (n as Map)['id'],
  };
  return result.trace.where((t) => t['type'] == 'node' && terminals.contains(t['nodeId'])).length ==
      1;
}

/// A subagent worker's call for a node: the (wrapped) tool's own `execute`, gate included.
Future<NodeAnswer> runSubagentNode(
  ToolSet tools,
  Map<String, Object?> node,
  String request,
  AbortSignal signal,
) async {
  final parts = '${node['model']}'.split(':');
  final tool = tools[parts.first];
  final execute = tool?.execute;
  if (execute == null) throw StateError('node "${node['id']}": no worker "${node['model']}"');
  final out = await execute(
    {
      'task': '${renderNodeRole(node)}\n\n---\n\n$request',
      if (parts.length > 1) 'profile': parts[1],
    },
    ToolCallOptions(toolCallId: 'orchestrator-${node['id']}-${randomUuid()}', abortSignal: signal),
  );
  return NodeAnswer(text: out is String ? out : jsonStringify(out));
}

bool isTierWorker(Object? worker) => worker == null || _tierNames.contains(worker);

const _maxEditorFailures = 2;

/// The reviser the engine asks at every wave's boundary (`createGraphReviser`). Up to the
/// boundary a resumed run had passed it REPLAYS: the recorded revision of that wave, or nothing -
/// the editor is never asked again. Live, it asks the graph editor ("You are the Graph Editor")
/// only on a trigger of `reviseOn` and while edits are left; an edit is applied only if
/// [applyGraphEdit] finds no issue, and one that widens what the run does or follows untrusted
/// input passes the run's consent gate first (`orchestrator.edit`: 'autopilot' never asks,
/// 'read-only' refuses, the others ask).
///
/// Decide, then deliver: a message stays queued, and the boundary not passed, until the editor's
/// decision (keep, edit, finish, a refused edit) is on record. Stopped before that, the message is
/// `undelivered` and a resume asks the editor at this boundary; an editor that fails decided
/// nothing about the message, so the next boundary asks again - until it failed
/// [_maxEditorFailures] times in a row: from then on a message alone does not ask it (it goes with
/// a call made for another reason, which may succeed and start the count again).
///
/// [waitingMessages]: the person's messages still queued, left in the queue. [takeMessages]
/// (`steerNodes`: the nodes at work read them already): they are taken - delivered, recorded - as
/// the boundary comes, before the editor is asked. [onDecision]: the decision is in the snapshot's
/// state - what it weighed leaves the queue, the snapshot is written, then the messages are said to
/// be delivered.
PipelineReviser createGraphReviser(
  AgentContext ctx, {
  required Map<String, Object?> snapshot,
  required List<QueuedMessage> Function() waitingMessages,
  List<QueuedMessage> Function()? takeMessages,
  required Future<void> Function(List<QueuedMessage> weighed) onDecision,
  required String request,
  required OrchestratorResources resources,
  required ResolvedOrchestrator settings,
  required Set<String> untrustedSince,
  required Future<void> Function(Map<String, Object?> input) approve,
  required void Function(Usage usage) addUsage,
}) {
  final snap = snapshot;
  final versions = (snap['versions'] as List?)?.cast<Map<String, Object?>>() ?? [];
  snap['versions'] = versions;
  final revisions = (snap['revisions'] as List?)?.cast<Map<String, Object?>>() ?? [];
  snap['revisions'] = revisions;
  final replayUntil = (snap['wave'] as num?)?.toInt() ?? -1;
  final recorded = {for (final r in revisions) (r['atWave']! as num).toInt(): r};
  var current = (snap['graph']! as Map).cast<String, Object?>();
  List<String>? refused;
  var failures = 0;
  var saidNoEdits = false;
  final system = graphEditorSystemPrompt(
    renderOrchestratorCatalog(resources),
    maxTotalNodes: settings.maxTotalNodes,
    maxNodeVisits: settings.maxNodeVisits,
  );
  int versionNow() => versions.isEmpty ? 1 : (versions.last['version']! as num).toInt();
  void announce(
    String mode,
    String reason,
    List<Object?> ops,
    GraphEditTrigger trigger,
    String status, {
    Map<String, Object?>? graph,
    Map<String, Object?>? definition,
    List<String>? diff,
    List<String>? issues,
    List<String>? widens,
    bool? tainted,
  }) => ctx.emit(
    OrchestratorEditEvent(
      version: versionNow(),
      mode: mode == 'finish' ? 'finish' : 'edit',
      ops: ops,
      reason: reason,
      trigger: trigger,
      status: status,
      graph: graph,
      definition: definition,
      diff: diff,
      issues: issues,
      widens: widens,
      tainted: tainted,
    ),
  );

  return (view) async {
    if (view.wave <= replayUntil) {
      final rec = recorded[view.wave];
      if (rec == null) return null;
      final version = versions.where((v) => v['version'] == rec['version']).firstOrNull;
      if (version != null) {
        current = (version['graph']! as Map).cast<String, Object?>();
        untrustedSince.clear();
        announce(
          rec['finish'] == true ? 'finish' : 'edit',
          '${version['reason'] ?? ''}',
          (version['ops'] as List?) ?? const [],
          (version['trigger'] as String?) ?? 'failure',
          'applied',
          graph: current,
          definition: (rec['definition'] as Map?)?.cast<String, Object?>(),
        );
      }
      return PipelineRevision(
        definition: (rec['definition'] as Map?)?.cast<String, Object?>(),
        enqueue: (rec['enqueue'] as List?)?.cast<Map<String, Object?>>(),
        finish: rec['finish'] == true,
        reason: rec['reason'] as String?,
      );
    }
    void passed() => snap['wave'] = view.wave;
    if (takeMessages != null) passed();
    final on = settings.reviseOn.toSet();
    final events = <String>[];
    GraphEditTrigger? trigger;
    // Nobody to ask about them (`message` not in `reviseOn`, no edits left): they stay queued, for
    // the answer.
    final messages = takeMessages?.call() ?? waitingMessages();
    // The ones that leave the queue with the editor's decision; one sent while it thinks does not.
    var weighed = const <QueuedMessage>[];
    Future<void> decided({bool revision = false}) async {
      passed();
      if (revision || weighed.isNotEmpty) await onDecision(weighed);
    }

    if (on.contains('failure') && view.failed.isNotEmpty) {
      trigger = 'failure';
      for (final f in view.failed) {
        events.add('node "${f['nodeId']}" (visit ${f['visit']}) failed: ${f['error']}');
      }
    }
    final defNodes = ((view.definition['nodes'] as List?) ?? const []).cast<Map<String, Object?>>();
    final reviewed = [
      for (final t in view.trace)
        if (t['type'] == 'node' &&
            t['wave'] == view.wave - 1 &&
            t['route'] == 'revise' &&
            pipelineNodeKind(
                  defNodes.where((n) => n['id'] == t['nodeId']).firstOrNull ?? const {},
                ) ==
                'review')
          t,
    ];
    if (on.contains('review') && reviewed.isNotEmpty) {
      trigger ??= 'review';
      for (final t in reviewed) {
        events.add(
          'review node "${t['nodeId']}" sent the work back${t['reason'] != null && t['reason'] != '' ? ': ${t['reason']}' : ''}',
        );
      }
    }
    final said = on.contains('message') && messages.isNotEmpty;
    if (said && (takeMessages != null || failures < _maxEditorFailures)) trigger ??= 'message';
    if (trigger == null && on.contains('wave')) {
      trigger = 'wave';
      events.add('wave ${view.wave - 1} finished');
    }
    if (said && trigger != null) {
      for (final m in messages) {
        events.add(_personWrote(m));
      }
      if (takeMessages == null) weighed = List.of(messages);
    }
    if (trigger == null) {
      passed();
      return null;
    }
    if (versions.length >= settings.maxEdits) {
      if (!saidNoEdits) {
        ctx.log.warn(
          '[orchestrator] no edits left (orchestrator.maxEdits = ${settings.maxEdits}): the graph goes on as it is',
        );
      }
      saidNoEdits = true;
      passed();
      return null;
    }
    final last = <String, String>{};
    for (final t in view.trace) {
      if (t['type'] != 'node') continue;
      last['${t['nodeId']}'] = t['failed'] != null ? '[failed] ${t['failed']}' : '${t['text']}';
    }
    final answers = [for (final e in last.entries) (nodeId: e.key, text: e.value)];
    Map<String, Object?> edit;
    try {
      final r = await withReasoningRoom<StructuredResult>(
        ctx,
        'replanner',
        Phase.replan,
        () => generateStructured(
          ctx.plannerModel,
          graphEditSchema,
          stageCall(ctx, 'replanner', system).generateOptions(
            prompt: renderGraphEditPrompt(
              request: request,
              graph: current,
              visited: view.visits,
              trigger: trigger!,
              events: events,
              answers: answers,
              refused: refused,
            ),
            temperature: ctx.config.temperature,
            signal: ctx.signal,
            timeoutMs: ctx.config.chatTimeoutMs,
          ),
        ),
        (r) => (finishReason: r.finishReason, usage: r.usage),
        addUsage,
      );
      addUsage(r.usage);
      edit = r.object;
    } catch (err) {
      if (ctx.aborted) rethrow;
      addUsage(usageOfError(err));
      // An editor that fails is "keep": the run goes on, and says so. It weighed no message: they
      // stay queued for the next boundary, or for the answer.
      failures += 1;
      passed();
      final message = errorMessage(err);
      ctx.log.warn('[orchestrator] the graph editor failed, the graph goes on as it is:', message);
      ctx.emit(ErrorEvent(phase: 'replan', error: message));
      return null;
    }
    // The run ended while a model that does not hear the signal went on: nothing is decided.
    ctx.signal?.throwIfAborted();
    failures = 0;
    final mode = edit['mode'];
    final reason = '${edit['reason'] ?? ''}';
    final ops = (edit['ops'] as List?) ?? const [];
    if (mode == 'keep') {
      await decided();
      return null;
    }
    if (mode == 'finish') {
      revisions.add({
        'atWave': view.wave,
        'version': versionNow(),
        'finish': true,
        'reason': reason,
      });
      announce('finish', reason, const [], trigger, 'applied');
      await decided(revision: true);
      return PipelineRevision(finish: true, reason: reason);
    }
    final applied = applyGraphEdit(
      current,
      ops,
      visited: view.visits,
      resources: resources,
      maxTotalNodes: settings.maxTotalNodes,
      maxNodeVisits: settings.maxNodeVisits,
    );
    for (final message in applied.warnings) {
      ctx.log.warn('[orchestrator] $message');
    }
    final issues = [for (final i in applied.issues) i.message];
    if (graphSecretKind(reason) != null) {
      issues.add('the reason of the edit looks like it holds a secret');
    }
    if (ops.isEmpty) issues.add('an edit with no operations');
    if (issues.isNotEmpty) {
      refused = issues;
      announce('edit', reason, ops, trigger, 'refused', issues: issues);
      await decided();
      return null;
    }
    final widens = graphEditWidens(
      current,
      applied.graph,
      applied.enqueue,
      resources,
      maxNodeVisits: settings.maxNodeVisits,
      defaultTools: settings.defaultTools,
    );
    final tainted = untrustedSince.isNotEmpty;
    final diff = renderGraphDiff(graphDiff(current, applied.graph));
    if (widens.isNotEmpty || tainted) {
      announce(
        'edit',
        reason,
        ops,
        trigger,
        'pending-approval',
        diff: diff,
        widens: widens.isNotEmpty ? widens : null,
        tainted: tainted ? true : null,
      );
      try {
        await approve({
          'reason': reason,
          'diff': diff,
          if (widens.isNotEmpty) 'widens': widens,
          if (tainted) 'tainted': true,
          if (tainted) 'after': [...untrustedSince],
        });
      } catch (err) {
        if (ctx.aborted) rethrow;
        refused = ['the edit was not allowed: ${errorMessage(err)}'];
        announce('edit', reason, ops, trigger, 'refused', issues: refused, diff: diff);
        await decided();
        return null;
      }
      ctx.signal?.throwIfAborted();
    }
    final definition = graphToPipeline(
      applied.graph,
      maxNodeVisits: settings.maxNodeVisits,
      maxRuns: settings.maxRuns,
    );
    final version = versionNow() + 1;
    versions.add({
      'version': version,
      'graph': applied.graph,
      'ops': ops,
      'reason': reason,
      'trigger': trigger,
      'atWave': view.wave,
      'by': 'editor',
    });
    revisions.add({
      'atWave': view.wave,
      'version': version,
      'definition': definition,
      if (applied.enqueue.isNotEmpty) 'enqueue': applied.enqueue,
      'reason': reason,
    });
    current = applied.graph;
    refused = null;
    untrustedSince.clear();
    announce(
      'edit',
      reason,
      ops,
      trigger,
      'applied',
      graph: applied.graph,
      definition: definition,
      diff: diff,
    );
    await decided(revision: true);
    return PipelineRevision(
      definition: definition,
      enqueue: applied.enqueue.isNotEmpty ? applied.enqueue : null,
      reason: reason,
    );
  };
}
