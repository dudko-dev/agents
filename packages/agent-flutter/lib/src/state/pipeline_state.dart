// A pipeline run as the chat's graph sheet folds it: a line-for-line port of
// @dudko.dev/agent-web-ui's `pipelineStateReducer` (`src/pipeline/state.ts`) and of its graph
// version diff (`src/pipeline/graph-diff.ts`). A pure function of (state, action): no clock (times
// come in on the action as `at`), no randomness, no I/O. The state is the web UI's
// `PipelineUiState` as JSON, so a graph's run is comparable with the web UI's field by field.

import 'json.dart';

/// What the pipeline reducer is told (`PipelineAction`).
sealed class PipelineAction {
  const PipelineAction();
}

class PipelineRunStart extends PipelineAction {
  const PipelineRunStart(this.input);
  final String input;
}

/// An event of the run; [at]: the host's clock (ms) when it arrived.
class PipelineEventAction extends PipelineAction {
  const PipelineEventAction(this.event, [this.at]);
  final Json event;
  final num? at;
}

/// `run` rejected, or could not start.
class PipelineRunError extends PipelineAction {
  const PipelineRunError(this.error, [this.nodeId]);
  final String error;
  final String? nodeId;
}

class PipelineReset extends PipelineAction {
  const PipelineReset();
}

/// How much of a visit the state keeps (`PIPELINE_VIEW_LIMITS`).
abstract final class PipelineViewLimits {
  static const toolText = 4000;
  static const toolCalls = 200;
  static const files = 500;
  static const steps = 50;
}

const Json _zero = {'inputTokens': 0, 'outputTokens': 0, 'totalTokens': 0};
const Json _idleNode = {'status': 'idle', 'visits': 0, 'from': <Object?>[], 'outputs': <Object?>[]};

/// The state before any run (`createInitialPipelineState`).
Json createInitialPipelineState() => {
  'status': 'idle',
  'nodes': <String, Object?>{},
  'edges': <String, Object?>{},
  'lastFired': <Object?>[],
  'visits': <Object?>[],
  'text': '',
  'usage': _zero,
  'runs': 0,
};

/// A node's view; an idle one for a node the run has not touched (`pipelineNodeView`).
Json pipelineNodeView(Json state, String nodeId) => obj(obj(state, 'nodes'), nodeId) ?? _idleNode;

Json _sum(Object? a, Object? b) {
  final out = Json.of(asJsonObject(a) ?? _zero);
  final bb = asJsonObject(b);
  if (bb != null) {
    for (final e in bb.entries) {
      final v = e.value;
      if (v is num && v.isFinite) out[e.key] = ((out[e.key] as num?) ?? 0) + v;
    }
  }
  return out;
}

Json _withNode(Json state, String nodeId, Json Function(Json node) patch) => spread(state, {
  'nodes': spread(obj(state, 'nodes') ?? const {}, {
    nodeId: patch(pipelineNodeView(state, nodeId)),
  }),
});

// The run is over: nothing waits or runs any more, and no edge carries anything.
Json _settle(Json state, String visitStatus) {
  final nodes = <String, Object?>{};
  (obj(state, 'nodes') ?? const {}).forEach((id, n) {
    final node = asJsonObject(n)!;
    if (node['status'] == 'running' || node['status'] == 'waiting') {
      nodes[id] = spread(without(node, const ['activity']), {
        'status': list(node, 'outputs').isNotEmpty ? 'done' : 'idle',
      });
    } else {
      nodes[id] = node;
    }
  });
  final edges = <String, Object?>{};
  (obj(state, 'edges') ?? const {}).forEach((id, e) {
    final edge = asJsonObject(e)!;
    edges[id] = edge['live'] == true ? spread(edge, {'live': false}) : edge;
  });
  return spread(state, {
    'nodes': nodes,
    'edges': edges,
    'visits': [
      for (final v in objs(state, 'visits'))
        v['status'] == 'running' ? spread(v, {'status': visitStatus}) : v,
    ],
  });
}

Json _quiet(Json state, String to) {
  final all = obj(state, 'edges') ?? const <String, Object?>{};
  Json? edges;
  all.forEach((id, e) {
    final edge = asJsonObject(e)!;
    if (edge['live'] == true && edge['to'] == to) {
      edges ??= Json.of(all);
      edges![id] = spread(edge, {'live': false});
    }
  });
  return edges ?? all;
}

List<Json> _patchVisit(List<Json> visits, Object? nodeId, Object? visit, Json patch) => [
  for (final v in visits) v['nodeId'] == nodeId && v['visit'] == visit ? spread(v, patch) : v,
];

// An event of a node's own agent: keep one line of it.
Json? _activityOf(Json? current, Json event) {
  final base = current ?? const {'toolCalls': 0};
  final calls = (base['toolCalls'] as num?) ?? 0;
  switch (event['type']) {
    case 'run.start':
      return {'phase': 'plan', 'toolCalls': 0};
    case 'step.start':
      final step = obj(event, 'step');
      return {
        'phase': 'execute',
        'step': step?['description'],
        'stepIndex': event['index'],
        'stepTotal': event['total'],
        'toolCalls': calls,
      };
    case 'step.tool-call':
      return spread(base, {'phase': 'execute', 'tool': event['name'], 'toolCalls': calls + 1});
    case 'step.tool-result':
    case 'step.complete':
      if (!base.containsKey('tool')) return current;
      return without(base, const ['tool']);
    case 'replan.decision':
      return base['phase'] == 'replan' && !base.containsKey('tool')
          ? current
          : {'toolCalls': calls, 'phase': 'replan'};
    case 'final.text-delta':
    case 'final.reasoning-delta':
      return base['phase'] == 'synthesize' ? current : {'toolCalls': calls, 'phase': 'synthesize'};
    default:
      return current;
  }
}

String _clipJson(Object? value) {
  String text;
  if (value is String) {
    text = value;
  } else {
    try {
      text = identical(value, undef) ? 'undefined' : jsStringify(value);
    } catch (_) {
      text = '$value';
    }
  }
  const max = PipelineViewLimits.toolText;
  return text.length > max ? '${text.substring(0, max)}…' : text;
}

/// What a node agent's event adds to its running visit: a tool call, a file, tokens.
Json _recordInVisit(Json state, Json event) {
  final nodeId = event['nodeId'];
  final visits = objs(state, 'visits');
  final index = visits.indexWhere(
    (v) =>
        v['nodeId'] == nodeId &&
        v['status'] == 'running' &&
        (!event.containsKey('visit') || v['visit'] == event['visit']),
  );
  if (index < 0) return state;
  final v = visits[index];
  Json? next;
  Json withFile(String path, String change) {
    final files = [
      for (final f in objs(v, 'files'))
        if (f['path'] != path) f,
    ];
    if (files.length >= PipelineViewLimits.files) return v;
    return spread(v, {
      'files': [
        ...files,
        {'path': path, 'change': change},
      ],
    });
  }

  switch (event['type']) {
    case 'step.tool-call':
      final tools = objs(v, 'tools');
      if (tools.length >= PipelineViewLimits.toolCalls) return state;
      next = spread(v, {
        'tools': [
          ...tools,
          {'name': event['name'], 'input': _clipJson(val(event, 'input'))},
        ],
      });
    case 'step.tool-result':
      final tools = List<Json>.of(objs(v, 'tools'));
      // Results pair with calls by name, first in first out - as the executor pairs them.
      final at = tools.indexWhere((t) => t['name'] == event['name'] && !t.containsKey('ok'));
      if (at >= 0) {
        tools[at] = spread(tools[at], {
          'output': _clipJson(val(event, 'output')),
          'ok': event['ok'],
        });
        next = spread(v, {'tools': tools});
      }
      // A picture generate_image made is a file of the visit too (it emits no file.written).
      final made = str(event['output'], 'path');
      if (event['ok'] == true && event['name'] == 'generate_image' && made != null) {
        final withTools = next;
        next = spread(withFile(made, 'written'), {
          if (withTools != null && withTools.containsKey('tools')) 'tools': withTools['tools'],
        });
      }
    case 'step.start':
      final steps = objs(v, 'steps');
      if (steps.length >= PipelineViewLimits.steps) return state;
      next = spread(v, {
        'steps': [
          ...steps,
          {'description': obj(event, 'step')?['description']},
        ],
      });
    case 'step.complete':
      final steps = List<Json>.of(objs(v, 'steps'));
      final description = obj(event, 'step')?['description'];
      // The step that finished: the last one of its description still without a summary.
      var at = -1;
      for (var i = steps.length - 1; i >= 0; i -= 1) {
        if (!steps[i].containsKey('summary') && steps[i]['description'] == description) {
          at = i;
          break;
        }
      }
      if (at < 0) return state;
      final result = obj(event, 'result');
      final summary = '${result?['summary'] ?? ''}';
      const max = PipelineViewLimits.toolText;
      steps[at] = spread(steps[at], {
        'summary': summary.length > max ? '${summary.substring(0, max)}…' : summary,
        if (isTruthy(result?['blocked'])) 'blocked': true,
      });
      next = spread(v, {'steps': steps});
    case 'file.written':
      next = withFile('${event['path']}', 'written');
    case 'file.deleted':
      next = withFile('${event['path']}', 'deleted');
    case 'usage':
      next = spread(v, {'usage': _sum(v['usage'], event['usage'])});
    default:
      return state;
  }
  if (next == null || identical(next, v)) return state;
  final out = List<Json>.of(visits);
  out[index] = next;
  return spread(state, {'visits': out});
}

Json _reduceEvent(Json state, Json event, num? at) {
  final visits = objs(state, 'visits');
  final ended = at != null ? {'endedAt': at} : const <String, Object?>{};
  switch (event['type']) {
    case 'pipeline.started':
      return event['pipeline'] == state['name']
          ? state
          : spread(state, {'name': event['pipeline']});

    case 'pipeline.node.started':
      final nodeId = '${event['nodeId']}';
      final from = list(event, 'from');
      final next = _withNode(
        state,
        nodeId,
        (node) => spread(without(node, const ['error', 'skipped', 'activity']), {
          'status': 'running',
          'visits': event['visit'],
          'from': from,
        }),
      );
      final inputs = [
        for (final id in from)
          () {
            final last = visits.reversed
                .where((v) => v['nodeId'] == id && v['status'] == 'done')
                .firstOrNull;
            return last != null ? {'nodeId': id, 'visit': last['visit']} : {'nodeId': id};
          }(),
      ];
      return spread(next, {
        'runs': ((state['runs'] as num?) ?? 0) + 1,
        'visits': [
          ...visits,
          {
            'nodeId': nodeId,
            'visit': event['visit'],
            'from': from,
            if (inputs.isNotEmpty) 'inputs': inputs,
            'status': 'running',
            'startedAt': ?at,
          },
        ],
      });

    case 'pipeline.node.finished':
      final nodeId = '${event['nodeId']}';
      // A visit that said it failed (the Orchestrator mode's editor is asked): the run goes on.
      if (event.containsKey('failed') && event['failed'] != null) {
        final failedNext = _withNode(
          state,
          nodeId,
          (node) => spread(without(node, const ['activity']), {
            'status': 'failed',
            'error': event['failed'],
          }),
        );
        return spread(failedNext, {
          'edges': _quiet(state, nodeId),
          'lastFired': const <Object?>[],
          'visits': _patchVisit(visits, nodeId, event['visit'], {
            'status': 'failed',
            'error': event['failed'],
            ...ended,
          }),
        });
      }
      final output = {
        'visit': event['visit'],
        'text': event['text'],
        if (event.containsKey('route')) 'route': event['route'],
        if (event.containsKey('reason')) 'reason': event['reason'],
      };
      final usage = event['usage'];
      final next = _withNode(
        state,
        nodeId,
        (node) => spread(without(node, const ['activity']), {
          'status': 'done',
          'outputs': [...list(node, 'outputs'), output],
          if (isTruthy(usage)) 'usage': _sum(node['usage'], usage),
        }),
      );
      return spread(next, {
        'edges': _quiet(state, nodeId),
        'lastFired': const <Object?>[],
        'usage': _sum(state['usage'], usage),
        'visits': _patchVisit(visits, nodeId, event['visit'], {
          'status': 'done',
          'text': event['text'],
          if (event.containsKey('route')) 'route': event['route'],
          if (event.containsKey('reason')) 'reason': event['reason'],
          if (isTruthy(usage)) 'usage': usage,
          ...ended,
        }),
      });

    case 'pipeline.node.failed':
      final nodeId = '${event['nodeId']}';
      final settled = _settle(
        spread(state, {
          'visits': _patchVisit(visits, nodeId, event['visit'], {
            'status': 'failed',
            'error': event['error'],
            ...ended,
          }),
        }),
        'stopped',
      );
      final next = _withNode(
        settled,
        nodeId,
        (node) => spread(without(node, const ['activity']), {
          'status': 'failed',
          'error': event['error'],
        }),
      );
      return spread(next, {'status': 'failed', 'error': event['error'], 'failedNode': nodeId});

    case 'pipeline.node.skipped':
      final nodeId = '${event['nodeId']}';
      // Removed by a revision of the graph (the Orchestrator mode's edits): not a cap.
      if (event['reason'] == 'removed') {
        return spread(
          _withNode(
            state,
            nodeId,
            (node) => spread(node, {'status': 'skipped', 'from': event['from']}),
          ),
          {'edges': _quiet(state, nodeId)},
        );
      }
      final cap = event['reason'];
      final next = _withNode(
        state,
        nodeId,
        (node) => spread(node, {'status': 'skipped', 'skipped': cap, 'from': event['from']}),
      );
      return spread(next, {
        'edges': _quiet(state, nodeId),
        if (obj(state, 'capped') == null) 'capped': {'nodeId': nodeId, 'reason': cap},
      });

    case 'pipeline.edge':
      final edgeId = '${event['edgeId']}';
      final before = obj(obj(state, 'edges'), edgeId);
      final fired = event['fired'] == true;
      final edge = {
        'from': event['from'],
        'to': event['to'],
        'fired': fired,
        'visit': event['visit'],
        'count': ((before?['count'] as num?) ?? 0) + (fired ? 1 : 0),
        'live': fired,
      };
      final next = spread(state, {
        'edges': spread(obj(state, 'edges') ?? const {}, {edgeId: edge}),
        'lastFired': fired ? [...list(state, 'lastFired'), edgeId] : state['lastFired'],
      });
      if (!fired) return next;
      final to = '${event['to']}';
      final target = pipelineNodeView(next, to);
      // A node that is running takes this output in a later visit; its status stays.
      if (target['status'] == 'running' || target['status'] == 'waiting') return next;
      return _withNode(next, to, (node) => spread(node, {'status': 'waiting'}));

    case 'pipeline.finished':
      final aborted = event['stoppedBy'] == 'aborted';
      final settled = _settle(state, aborted ? 'stopped' : 'done');
      return spread(without(settled, const ['stoppedBy']), {
        'status': aborted ? 'stopped' : 'done',
        'runs': event['runs'],
        if (isTruthy(event['stoppedBy'])) 'stoppedBy': event['stoppedBy'],
      });

    default:
      // Everything else is an event of one node's own agent.
      final nodeId = event['nodeId'];
      if (nodeId is! String) return state;
      final node = obj(obj(state, 'nodes'), nodeId);
      if (node == null || node['status'] != 'running') return state;
      final recorded = _recordInVisit(state, event);
      final current = obj(node, 'activity');
      final activity = _activityOf(current, event);
      if (identical(activity, current)) return recorded;
      return _withNode(recorded, nodeId, (n) => spread(n, {'activity': activity ?? undef}));
  }
}

/// Fold one action into the state (`pipelineStateReducer`). Returns the same object when nothing
/// changed.
Json pipelineStateReducer(Json state, PipelineAction action) => switch (action) {
  PipelineReset() => createInitialPipelineState(),
  PipelineRunStart(:final input) => spread(createInitialPipelineState(), {
    'status': 'running',
    'input': input,
  }),
  PipelineEventAction(:final event, :final at) => _reduceEvent(state, event, at),
  PipelineRunError(:final error, :final nodeId) => spread(_settle(state, 'stopped'), {
    'status': 'failed',
    // The node's own words (from `pipeline.node.failed`) say more than the wrapper's.
    'error': state['error'] ?? error,
    if (nodeId != null && nodeId.isNotEmpty && state['failedNode'] == null) 'failedNode': nodeId,
  }),
};

// ── the versions of a graph ───────────────────────────────────────────────

/// What changed between two versions of a graph (`GraphVersionDiff`).
class GraphVersionDiff {
  const GraphVersionDiff({
    required this.addedNodes,
    required this.removedNodes,
    required this.changedNodes,
    required this.addedEdges,
    required this.removedEdges,
  });
  final List<String> addedNodes;
  final List<String> removedNodes;
  final List<String> changedNodes;
  final List<String> addedEdges;
  final List<String> removedEdges;
}

/// An edge as one line: `a→b`, `a→b (route: revise)` (`graphEdgeKey`).
String graphEdgeKey(Json edge) {
  final when = obj(edge, 'when');
  final kind = when?['kind'];
  final cond = when == null || kind == 'always'
      ? ''
      : kind == 'route'
      ? ' (route: ${when['label']})'
      : kind == 'contains'
      ? ' (contains: "${when['text']}")'
      : kind == 'matches'
      ? ' (matches: ${when['pattern']})'
      : ' ($kind)';
  return '${edge['from']}→${edge['to']}$cond';
}

String _nodeKey(Json node) => jsStringify(without(node, const ['position']));

/// What changed between two definitions (`graphVersionDiff`).
GraphVersionDiff graphVersionDiff(Json before, Json after) {
  final a = {for (final n in objs(before, 'nodes')) '${n['id']}': _nodeKey(n)};
  final b = {for (final n in objs(after, 'nodes')) '${n['id']}': _nodeKey(n)};
  final ae = {for (final e in objs(before, 'edges')) graphEdgeKey(e)};
  final be = {for (final e in objs(after, 'edges')) graphEdgeKey(e)};
  return GraphVersionDiff(
    addedNodes: [
      for (final id in b.keys)
        if (!a.containsKey(id)) id,
    ],
    removedNodes: [
      for (final id in a.keys)
        if (!b.containsKey(id)) id,
    ],
    changedNodes: [
      for (final id in b.keys)
        if (a.containsKey(id) && a[id] != b[id]) id,
    ],
    addedEdges: [
      for (final k in be)
        if (!ae.contains(k)) k,
    ],
    removedEdges: [
      for (final k in ae)
        if (!be.contains(k)) k,
    ],
  );
}

/// A diff as lines: `+ node x`, `~ node y`, `- node z`, `+ edge a→b`, `- edge a→c`.
List<String> renderGraphVersionDiff(GraphVersionDiff diff) => [
  for (final id in diff.addedNodes) '+ node $id',
  for (final id in diff.changedNodes) '~ node $id',
  for (final id in diff.removedNodes) '- node $id',
  for (final k in diff.addedEdges) '+ edge $k',
  for (final k in diff.removedEdges) '- edge $k',
];

/// The definition a graph sheet draws for one version (`graphVersionCanvas`): the version's own,
/// with the nodes the version before had and this one removed put back - for a ghost.
({Json definition, GraphVersionDiff? diff}) graphVersionCanvas(Json? before, Json after) {
  if (before == null) return (definition: after, diff: null);
  final diff = graphVersionDiff(before, after);
  final ghosts = [
    for (final n in objs(before, 'nodes'))
      if (diff.removedNodes.contains(n['id'])) n,
  ];
  return (
    definition: ghosts.isEmpty
        ? after
        : spread(after, {
            'nodes': [...objs(after, 'nodes'), ...ghosts],
          }),
    diff: diff,
  );
}
