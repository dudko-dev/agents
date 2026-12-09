// The part of @dudko.dev/agent-web-ui's `src/pipeline/edit.ts` a viewer needs: `autoLayout`, the
// columns of a graph by distance from its entry. The same name and the same numbers (held to the
// TypeScript by `test/canvas_geometry_test.dart`); the editor's other functions are not ported - a
// graph of agents is read-only here. A definition is the web's JSON (`Json`).

import 'dart:math' as math;

import '../canvas/geometry.dart' show jsRound;
import '../state/json.dart';

/// Give a position to the nodes that have none (a definition written by hand, or by a model):
/// columns by distance from the entry, left to right. Nodes the entry does not reach go last.
/// [all]: place every node, not only the ones without a position.
Json autoLayout(Json definition, {double columnGap = 320, double rowGap = 170, bool all = false}) {
  final nodes = objs(definition, 'nodes');
  bool placed(Json n) {
    final p = obj(n, 'position');
    return !all && p?['x'] is num && p?['y'] is num;
  }

  if (nodes.every(placed)) return definition;
  final edges = objs(definition, 'edges');
  final depth = <String, int>{};
  final ids = {for (final n in nodes) '${n['id']}'};
  void walk(String start, int from) {
    final queue = [start];
    depth[start] = from;
    while (queue.isNotEmpty) {
      final id = queue.removeAt(0);
      for (final edge in edges) {
        final to = '${edge['to']}';
        if (edge['from'] == id && ids.contains(to) && !depth.containsKey(to)) {
          depth[to] = depth[id]! + 1;
          queue.add(to);
        }
      }
    }
  }

  final entry = definition['entry'];
  if (entry is String && ids.contains(entry)) walk(entry, 0);
  for (final node in nodes) {
    final id = '${node['id']}';
    if (!depth.containsKey(id)) walk(id, depth.values.fold(-1, math.max) + 1);
  }
  final rows = <int, int>{};
  final columns = <int, int>{};
  for (final node in nodes) {
    final d = depth['${node['id']}']!;
    columns[d] = (columns[d] ?? 0) + 1;
  }
  final tallest = columns.values.fold(0, math.max);
  return {
    ...definition,
    'nodes': [
      for (final node in nodes)
        () {
          final d = depth['${node['id']}']!;
          final row = rows[d] ?? 0;
          rows[d] = row + 1;
          if (placed(node)) return node;
          // Each column is centred on the tallest one.
          final offset = ((tallest - columns[d]!) * rowGap) / 2;
          return <String, Object?>{
            ...node,
            'position': {'x': d * columnGap, 'y': jsRound(offset + row * rowGap)},
          };
        }(),
    ],
  };
}
