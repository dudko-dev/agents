// CONFORMANCE: agent-protocol's reducer traces (packages/agent-protocol/conformance/reducer-traces):
// the events the browser core emitted for a core scenario in the Orchestrator mode, folded event by
// event into `agentStateReducer` here; at every checkpoint the state must be the web UI's reducer's
// (minus its raw event log), field by field - the graph's versions, its run (nodes, edges, per-visit
// steps and tool calls, the run settled at its end), the transcript. Event i is folded with
// `at` = TRACE_EPOCH + (i + 1) * 1000, as the trace was made.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

const traceEpoch = 1700000000000;
final tracesDir = Directory('../agent-protocol/conformance/reducer-traces');

void _dropDoing(Object? state) {
  if (state is! Map) return;
  for (final sub in (state['subagents'] as List? ?? const [])) {
    (sub as Map).remove('doing');
  }
  for (final message in (state['messages'] as List? ?? const [])) {
    _dropDoing(message);
  }
}

void main() {
  final files =
      tracesDir.listSync().whereType<File>().where((f) => f.path.endsWith('.json')).toList()
        ..sort((a, b) => a.path.compareTo(b.path));

  test('there are reducer traces to replay', () {
    expect(files, isNotEmpty);
  });

  for (final file in files) {
    final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    test('reducer trace ${trace['scenario']}: every checkpoint is the web UI\'s state', () {
      final events = (trace['events'] as List).cast<Map<String, Object?>>();
      final checkpoints = {
        for (final c in (trace['checkpoints'] as List).cast<Map<String, Object?>>())
          c['after'] as int: c['state'],
      };
      // `SubagentView.doing` is newer than traces written without it: left out of the comparison
      // with those, compared like every field once they hold it.
      final older = !file.readAsStringSync().contains('"doing"');
      var state = createInitialAgentState();
      for (var i = 0; i < events.length; i++) {
        state = agentStateReducer(state, EventAction(events[i], at: traceEpoch + (i + 1) * 1000));
        if (!checkpoints.containsKey(i)) continue;
        final mine = jsonClone(without(state, const ['events']));
        if (older) _dropDoing(mine);
        final diff = jsonDiff(mine, checkpoints[i]);
        expect(diff, isNull, reason: 'after event $i (${events[i]['type']}): $diff');
      }
      // The trace holds a graph that ran, settled at the end of its run.
      final graph = obj(state, 'graph');
      expect(graph, isNotNull);
      expect(obj(graph, 'run')?['status'], isNot('running'));
    });
  }
}
