// A pipeline (`pipeline/index.ts`): a graph of agents with conditions and loops, described in
// plain JSON. The graph engine is `engine.dart`; this file is the adapter that runs a node with
// this package's `createAgent`, the route call after it (`pickPipelineRoute`: the node's decision
// model first, then its planner model - structured output, then plain text), the host's check
// after a node answered (`checkNode`), the pause before a visit (`beforeNode`), messages to the
// node agents at work (`PipelineControl`) and `nodeResolver`. Events are JSON objects: the
// `pipeline.*` events and every node agent's own (`toJson()`) with `nodeId` and `visit` added.

import '../skills.dart';
import 'dart:async';

import '../abort.dart';
import '../agent/control.dart';
import '../agent/runner.dart';
import '../config.dart';
import '../decision.dart';
import '../events.dart';
import '../llm/generate.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../thinking.dart';
import '../tools/tool.dart';
import 'engine.dart';

typedef PipelineCheckNode =
    FutureOr<List<String>?> Function(
      Map<String, Object?> node,
      ({int visit, String text, int attempt}) answer,
      AbortSignal signal,
    );

typedef PipelineBeforeNode =
    FutureOr<String?> Function(({String nodeId, int visit}) visit, AbortSignal signal);

/// The default and the largest `checkRetries`.
const pipelineCheckRetriesDefault = 1;
const pipelineCheckRetriesMax = 5;

int _checkRetriesOf(int? value) => value != null && value >= 0
    ? (value > pipelineCheckRetriesMax ? pipelineCheckRetriesMax : value)
    : pipelineCheckRetriesDefault;

/// The longest note a visit is given (characters).
const pipelineNoteMaxChars = 4000;

/// A request with the person's note for one visit under it; no note: the request as it is.
String withPipelineNote(String request, Object? note) {
  var clean = note is String ? note.trim() : '';
  if (clean.length > pipelineNoteMaxChars) clean = clean.substring(0, pipelineNoteMaxChars);
  return clean.isNotEmpty
      ? '$request\n\nA note from the person running the pipeline, for this step:\n$clean'
      : request;
}

/// Messages to the node agents of a run while they work (`createPipelineControl`).
class PipelineControl {
  final _visits = <({String nodeId, RunControl control})>{};

  /// Whether a visit in flight took it (false: none at work, an empty text, another node).
  bool send(String text, {String? nodeId}) {
    var taken = false;
    for (final v in _visits) {
      if (nodeId != null && v.nodeId != nodeId) continue;
      if (v.control.send(text)) taken = true;
    }
    return taken;
  }

  /// The nodes at work right now.
  List<String> active() => {for (final v in _visits) v.nodeId}.toList();

  void Function() _attach(String nodeId, RunControl control) {
    final entry = (nodeId: nodeId, control: control);
    _visits.add(entry);
    return () => _visits.remove(entry);
  }
}

PipelineControl createPipelineControl() => PipelineControl();

class PipelineRouteResult {
  const PipelineRouteResult({this.route, this.reason, this.usage = Usage.empty});

  /// One of the node's labels, or null: no route.
  final String? route;
  final String? reason;
  final Usage usage;
}

Map<String, Object?> _routeSchema(List<String> labels) => {
  'type': 'object',
  'properties': {
    'route': {'type': 'string', 'enum': labels, 'description': 'The label of the chosen route'},
    'reason': {
      'type': 'string',
      'description': "One short sentence: what in the step's answer decided the route",
    },
  },
  'required': ['route'],
  'additionalProperties': false,
};

List<String> _labels(Map<String, Object?> node) => [
  for (final r in (node['routes'] as List?) ?? const [])
    if (r is Map && r['label'] is String) r['label'] as String,
];

Future<PipelineRouteResult> _pickRoute(
  Agent agent,
  AgentConfig config,
  Map<String, Object?> node,
  String text,
  AbortSignal signal,
  PipelineNodeInput? input,
) async {
  final cfg = resolveConfig(config);
  final window = cfg.compaction.contextWindowTokens;
  // The node's thinking governs its route call too (the replanner stage, as the Node core's
  // `stageCallOptions` and the browser core's route call): a node set to `none` reasons here neither.
  final thinking = resolveThinking(thinkingFor('replanner', config.thinking, config.stageThinking));
  GenerateOptions call() {
    final cap = stageOutputCap(config, 'replanner', window).tokens;
    return GenerateOptions(
      system: pipelineRouterSystem,
      prompt: renderPipelineRoutePrompt(node, text, input),
      reasoning: thinking.reasoning,
      providerOptions: thinking.providerOptions,
      maxOutputTokens: cap != null && cap > 0 ? cap : null,
      temperature: cfg.temperature,
      abortSignal: signal,
      timeoutMs: cfg.chatTimeoutMs,
    );
  }

  var wasted = Usage.empty;
  final schema = _routeSchema(_labels(node));
  // A second structured attempt only when the default cap cut the first off while the model
  // reasoned (`observeReasoning`): it then runs without the cap.
  for (var attempt = 0; attempt < 2; attempt += 1) {
    try {
      final r = await generateStructured(agent.plannerModel, schema, call());
      final route = matchPipelineRoute(node, r.object);
      final reason = route != null ? pipelineRouteReason(r.object) : null;
      return PipelineRouteResult(route: route, reason: reason, usage: wasted + r.usage);
    } catch (err) {
      if (signal.aborted) throw AbortError('Aborted');
      final spent = usageOfError(err);
      wasted = wasted + spent;
      final finishReason = err is NoObjectGeneratedError ? err.finishReason : null;
      if (!observeReasoning(config, 'replanner', window, finishReason, spent.reasoningTokens)) {
        break;
      }
    }
  }
  try {
    final r = await generate(agent.plannerModel, call());
    return PipelineRouteResult(route: matchPipelineRoute(node, r.text), usage: wasted + r.usage);
  } catch (_) {
    if (signal.aborted) throw AbortError('Aborted');
    return PipelineRouteResult(usage: wasted);
  }
}

/// The node's decision model, asked before the route call (`pickRouteWithDecisionModel`).
Future<PipelineRouteResult?> _pickRouteWithDecisionModel(
  Agent agent,
  AgentConfig config,
  Map<String, Object?> node,
  String text,
  AbortSignal signal,
  void Function(AgentEvent event) emit,
  PipelineNodeInput? input,
) async {
  final model = agent.decisionModel;
  final routes = [
    for (final r in (node['routes'] as List?) ?? const [])
      if (r is Map && r['label'] is String)
        (label: r['label'] as String, description: r['description'] as String?),
  ];
  if (model == null || config.decision?.route == false || routes.length < 2) return null;
  final question = routeDecisionQuestion(routes, renderPipelineRoutePrompt(node, text, input));
  DecisionOutcome outcome;
  try {
    outcome = await askDecisionModel(model, question, config.decision, signal);
  } catch (err) {
    if (signal.aborted) throw AbortError('Aborted');
    rethrow;
  }
  final usage = decisionUsageOf(outcome);
  emit(UsageEvent('decision', usage));
  emit(decisionEventOf('route', outcome, model));
  return PipelineRouteResult(
    usage: usage,
    route: outcome.accepted && outcome.choice != null ? outcome.choice : null,
  );
}

/// The route call createPipeline makes after a node with routes answered (`pickPipelineRoute`).
Future<PipelineRouteResult> pickPipelineRoute(
  Map<String, Object?> node,
  String text, {
  required Agent agent,
  required AgentConfig config,
  AbortSignal? signal,
  void Function(AgentEvent event)? onEvent,
  PipelineNodeInput? input,
}) async {
  if (_labels(node).isEmpty) return const PipelineRouteResult();
  final s = signal ?? AbortController().signal;
  void emit(AgentEvent event) {
    try {
      onEvent?.call(event);
    } catch (_) {
      // A handler that throws must not change the route.
    }
  }

  final quick = await _pickRouteWithDecisionModel(agent, config, node, text, s, emit, input);
  if (quick?.route != null) return quick!;
  final slow = await _pickRoute(agent, config, node, text, s, input);
  return quick != null
      ? PipelineRouteResult(route: slow.route, reason: slow.reason, usage: quick.usage + slow.usage)
      : slow;
}

Map<String, Object?> _usageJson(Usage u) => u.toJson();

class Pipeline {
  Pipeline._(this._plan, this._runNode, this._resolveNode, this._checkNode, this._retries);
  final PipelinePlan _plan;
  final PipelineNodeRunner? _runNode;
  final FutureOr<AgentConfig> Function(Map<String, Object?> node)? _resolveNode;
  final PipelineCheckNode? _checkNode;
  final int _retries;
  final _agents = <String, Future<({Agent agent, AgentConfig config})>>{};

  /// A copy of the validated definition.
  Map<String, Object?> get definition => _plan.definition;

  Future<({Agent agent, AgentConfig config})> _build(Map<String, Object?> node) async {
    final resolved = await _resolveNode!(node);
    final instructions = node['instructions'];
    final systemPrompt = [
      resolved.systemPrompt,
      if (instructions is String) instructions,
    ].where((s) => s != null && s.isNotEmpty).join('\n\n');
    final config = systemPrompt.isNotEmpty
        ? resolved.copyWith(systemPrompt: systemPrompt)
        : resolved;
    return (agent: await createAgent(config), config: config);
  }

  Future<({Agent agent, AgentConfig config})> _agentOf(Map<String, Object?> node) async {
    final id = node['id']! as String;
    final f = _agents.putIfAbsent(id, () => _build(node));
    try {
      return await f;
    } catch (_) {
      // A node that could not be built is tried again on its next visit.
      if (identical(_agents[id], f)) _agents.remove(id)?.ignore();
      rethrow;
    }
  }

  PipelineNodeRunner _withAgent(RunControl? control) => (node, input, ctx) async {
    final entry = await _agentOf(node);
    Future<RunResult> ask(String request) async {
      String? failure;
      final result = await entry.agent.run(
        request,
        RunOptions(
          signal: ctx.signal,
          control: control,
          onEvent: (event) {
            if (event is ErrorEvent && event.phase == 'run') failure = event.error;
            ctx.emit(event.toJson());
          },
        ),
      );
      if (result.stopped || ctx.signal.aborted) throw AbortError('Aborted');
      if (failure != null) throw StateError(failure!);
      return result;
    }

    final request = renderPipelineNodeInput(input);
    final first = await ask(request);
    var text = first.finalText;
    var usage = first.usage;
    final check = _checkNode;
    if (check != null) {
      for (var attempt = 1; ; attempt += 1) {
        final problems = normalizePipelineProblems(
          await check(node, (visit: input.visit, text: text, attempt: attempt), ctx.signal),
        );
        if (ctx.signal.aborted) throw AbortError('Aborted');
        if (problems.isEmpty) break;
        final retrying = attempt <= _retries;
        ctx.emit({
          'type': 'pipeline.node.checked',
          'nodeId': node['id'],
          'visit': input.visit,
          'problems': problems,
          'attempt': attempt,
          'retrying': retrying,
        });
        if (!retrying) {
          text = withPipelineCheckNote(text, problems);
          break;
        }
        final again = await ask(renderPipelineCheckRequest(request, problems));
        text = again.finalText;
        usage = usage + again.usage;
      }
    }
    if (_labels(node).isEmpty) return PipelineNodeOutput(text: text, usage: _usageJson(usage));
    final picked = await pickPipelineRoute(
      node,
      text,
      agent: entry.agent,
      config: entry.config,
      signal: ctx.signal,
      onEvent: (e) => ctx.emit(e.toJson()),
      input: input,
    );
    return PipelineNodeOutput(
      text: text,
      usage: _usageJson(usage + picked.usage),
      route: picked.route,
      reason: picked.route != null ? picked.reason : null,
    );
  };

  /// Run the pipeline once. Throws [PipelineNodeError] when a node fails; an aborted [signal]
  /// resolves with what the run has and `stoppedBy: 'aborted'`.
  Future<PipelineResult> run({
    required String input,
    AbortSignal? signal,
    Map<String, Object?>? start,
    void Function(Map<String, Object?> event)? onEvent,
    PipelineBeforeNode? beforeNode,
    PipelineControl? control,
  }) {
    Future<PipelineNodeOutput> visit(
      Map<String, Object?> node,
      PipelineNodeInput input,
      PipelineNodeContext ctx,
    ) async {
      String? note;
      if (beforeNode != null) {
        ctx.signal.throwIfAborted();
        note = await raceAbort(
          Future.sync(
            () => beforeNode((nodeId: node['id']! as String, visit: input.visit), ctx.signal),
          ),
          ctx.signal,
        );
      }
      final given = note != null && note.trim().isNotEmpty
          ? PipelineNodeInput(
              request: withPipelineNote(input.request, note),
              from: input.from,
              visit: input.visit,
              maxVisits: input.maxVisits,
              closedRoutes: input.closedRoutes,
            )
          : input;
      final own = _runNode;
      if (own != null) return own(node, given, ctx);
      final runControl = control != null ? createRunControl() : null;
      final detach = runControl != null
          ? control!._attach(node['id']! as String, runControl)
          : null;
      try {
        return await _withAgent(runControl)(node, given, ctx);
      } finally {
        detach?.call();
      }
    }

    return runPipelineGraph(
      _plan,
      beforeNode != null || control != null ? visit : (_runNode ?? _withAgent(null)),
      input: input,
      signal: signal,
      onEvent: onEvent,
      onAbort: 'resolve',
      start: start,
    );
  }

  /// Drop the node agents. The pipeline can run again: agents are created anew.
  Future<void> close() async => _agents.clear();
}

/// A pipeline (`createPipeline`): [runNode] runs a node yourself; otherwise [resolveNode] gives a
/// node's agent config (one agent per node, made on its first visit and kept until `close()`).
Pipeline createPipeline(
  Map<String, Object?> definition, {
  PipelineNodeRunner? runNode,
  FutureOr<AgentConfig> Function(Map<String, Object?> node)? resolveNode,
  PipelineCheckNode? checkNode,
  int? checkRetries,
}) {
  final plan = preparePipeline(definition);
  if (runNode == null && resolveNode == null) {
    throw ArgumentError('createPipeline needs `resolveNode` (or `runNode`)');
  }
  return Pipeline._(plan, runNode, resolveNode, checkNode, _checkRetriesOf(checkRetries));
}

T _lookup<T>(Map<String, Object?> node, String kind, Map<String, T>? registry, String key) {
  if (registry == null || !registry.containsKey(key)) {
    final known = registry?.keys.toList() ?? const [];
    throw StateError(
      'Pipeline node "${node['id']}": unknown $kind "$key" (registered: ${known.isNotEmpty ? known.join(', ') : 'none'})',
    );
  }
  return registry[key] as T;
}

/// Build a `resolveNode` from registries (`nodeResolver`): a node's `model`, `tools`,
/// `mcpServers` and `skills` names are looked up and added to [base] (a named skill replaces a
/// base skill of the same name); a name that is not registered fails the node. `node.settings`
/// is never applied by itself - [configure] reads it.
FutureOr<AgentConfig> Function(Map<String, Object?> node) nodeResolver({
  required AgentConfig base,
  Map<String, StageInput>? models,
  Map<String, ToolSet>? tools,
  Map<String, ToolSet>? mcpServers,
  Map<String, Skill>? skills,
  FutureOr<AgentConfig> Function(AgentConfig config, Map<String, Object?> node)? configure,
}) => (node) {
  var config = base;
  final model = node['model'];
  if (model is String) {
    // Another model: the base's per-stage overrides and tiers were written for the base model.
    config = config.copyWith(
      model: _lookup(node, 'model', models, model),
      clear: const {'planner', 'synthesizer', 'executorTiers'},
    );
  }
  final groups = [
    for (final key in (node['tools'] as List?) ?? const [])
      _lookup(node, 'tool group', tools, '$key'),
    for (final key in (node['mcpServers'] as List?) ?? const [])
      _lookup(node, 'MCP server', mcpServers, '$key'),
  ];
  if (groups.isNotEmpty) {
    config = config.copyWith(tools: {...?config.tools, for (final g in groups) ...g});
  }
  final skillKeys = (node['skills'] as List?) ?? const [];
  if (skillKeys.isNotEmpty) {
    final named = [for (final key in skillKeys) _lookup(node, 'skill', skills, '$key')];
    final names = {for (final s in named) s.name};
    config = config.copyWith(
      skills: [...?config.skills?.where((s) => !names.contains(s.name)), ...named],
    );
  }
  // A node keeps its own conversation across visits; two nodes must not share one by accident.
  if (config.memory != null) {
    config = config.copyWith(sessionId: '${config.sessionId ?? 'default'}:${node['id']}');
  }
  return configure != null ? configure(config, node) : config;
};
