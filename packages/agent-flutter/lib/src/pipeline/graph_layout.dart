// The graph sheet's layout: a port of @dudko.dev/agent-web-ui's `src/pipeline/graph-layout.ts`
// (`graphSheetLayout`), the same name and the same numbers (held to the TypeScript by
// `test/canvas_geometry_test.dart`). A definition is the web's JSON (`Json`).

import 'dart:math' as math;

import '../canvas/geometry.dart' show jsRound;
import '../state/json.dart';
import 'edit.dart';

// A node card's size on the canvas, roughly (its width is fixed; its height grows with routes).
const double _cardWidth = 240;
const double _cardHeight = 100;
// At this zoom a card is still read: no band is added for a larger one.
const double _readableZoom = 0.7;

/// A viewer's layout of a graph in a wide canvas: the columns of [autoLayout] (distance from the
/// entry, left to right), in as few bands as keep the cards readable in [width] × [height] - a
/// chain of seven nodes in a wide, short canvas is two or three bands of readable cards, not one
/// row of tiny ones, and a graph that reads in one row is not wrapped to leave one node alone
/// under it. Where no number of bands is readable, the one that draws it largest. Positions only;
/// nothing else changes. [padding] and [maxZoom] are the fit's (the canvas's: 64, 1.5).
Json graphSheetLayout(
  Json definition, {
  required double width,
  required double height,
  double columnGap = 290,
  double rowGap = 140,
  double padding = 64,
  double maxZoom = 1.5,
}) {
  if (objs(definition, 'nodes').isEmpty) return definition;
  // Unit steps: x is the node's column, y its place in the column.
  final unit = objs(autoLayout(definition, columnGap: 1, rowGap: 1, all: true), 'nodes');
  num at(Json n, String k) => (obj(n, 'position')?[k] as num?) ?? 0;
  final columns = unit.map((n) => at(n, 'x')).fold<num>(0, math.max).toInt() + 1;
  final tallest = unit.map((n) => at(n, 'y')).fold<num>(0, math.max).toInt() + 1;
  final band = (tallest - 1) * rowGap + _cardHeight + 60;
  var bestPerBand = columns;
  var bestZoom = -1.0;
  // Fewest bands first, their columns shared evenly between them.
  for (var count = 1; count <= columns; count++) {
    final perBand = (columns / count).ceil();
    final bands = (columns / perBand).ceil();
    final w = (perBand - 1) * columnGap + _cardWidth;
    final h = (bands - 1) * band + (tallest - 1) * rowGap + _cardHeight;
    final zoom = math.min(math.min((width - 2 * padding) / w, (height - 2 * padding) / h), maxZoom);
    if (zoom > bestZoom + 1e-9) {
      bestPerBand = perBand;
      bestZoom = zoom;
    }
    if (bestZoom >= _readableZoom) break;
  }
  return {
    ...definition,
    'nodes': [
      for (final node in unit)
        <String, Object?>{
          ...node,
          'position': {
            'x': (at(node, 'x').toInt() % bestPerBand) * columnGap,
            'y': jsRound((at(node, 'x').toInt() ~/ bestPerBand) * band + at(node, 'y') * rowGap),
          },
        },
    ],
  };
}
