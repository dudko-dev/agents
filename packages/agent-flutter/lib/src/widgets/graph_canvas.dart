// The graph sheet's canvas, drawn as the web draws it (agent-web-react's `Canvas` under the
// read-only `PipelineEditor` of `GraphSheet`, styled by agent-web-ui's `pipeline.css`): the dot
// grid, the node cards (status icon, the name cut with an ellipsis, the model line, the visit
// counter ×N, the ENTRY badge, a reviewer's route ports approve / revise / any), port circles,
// edges routed by the ported router (`routeEdges`: forward S curves, loops back through lanes of
// their own) with arrowheads along each edge's end tangent, the labels as pills, the edges' run
// tones (fired, live, decided not to fire - dashed), removed nodes as ghosts; pan, pinch and wheel
// zoom (read-only), fitted on open. One CustomPainter draws it; above it each node is a Semantics
// button (at least 44 px) that a tap or a screen reader opens.
//
// The geometry is the web's own (lib/src/canvas/geometry.dart, held to the TypeScript); a card's
// box is the stylesheet's (`.awr-pnode`: 240 wide, 11/13/12 padding, 6 px gaps, 26 px route rows),
// with each row's height fixed so that the canvas looks the same with any font.

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../canvas/geometry.dart';
import '../l10n/labels.dart';
import '../pipeline/edit.dart';
import '../pipeline/graph_layout.dart';
import '../state/json.dart';
import '../state/pipeline_state.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'parts.dart';
import 'svg_path.dart';

// ── the cards' box (pipeline.css `.awr-pnode`) ─────────────────────────────────

/// A card's width.
const double graphCardWidth = 240;
const double _border = 1;
const double _padTop = 11;
const double _padX = 13;
const double _padBottom = 12;
const double _gap = 6;
const double _headH = 20;
const double _lineH = 15;
const double _routesTop = 4;
const double _routesPad = 4;
const double _routeH = 26;

/// The id of the canvas port a route leaves by (`routePortId`).
String routePortId(String label) => 'route:$label';

/// The id of the port every other kind of edge leaves by (`OUTPUT_PORT`).
const String outputPort = 'out';

/// What a node's card holds and where its ports are, in the card's own pixels (its top-left
/// corner at 0, 0). Pure: a card's size does not depend on the font.
class GraphCardLayout {
  const GraphCardLayout({
    required this.size,
    required this.ports,
    required this.routes,
    required this.noteY,
    required this.routesY,
  });
  final CanvasSize size;

  /// Port id → its centre (on the card's right edge).
  final Map<String, CanvasPoint> ports;

  /// The route labels, in the order of their rows (the "any" row last, not in this list).
  final List<String> routes;

  /// The top of the note line, or null without one.
  final double? noteY;

  /// The top of the routes' list (its border), or null without routes.
  final double? routesY;
}

/// The box of [node]'s card: a head (status, name, visits, entry), the model line, a note when
/// [note] (what a running node does, why one failed), and a row per route plus "any" - each with
/// its port on the card's right edge. A card without routes has one port, in the middle.
GraphCardLayout graphCardLayout(Json node, {bool note = false}) {
  final routes = [
    for (final r in objs(node, 'routes'))
      if (str(r, 'label') != null) str(r, 'label')!,
  ];
  var y = _border + _padTop + _headH + _gap + _lineH;
  double? noteY;
  if (note) {
    noteY = y + _gap;
    y = noteY + _lineH;
  }
  if (routes.isEmpty) {
    final h = y + _padBottom + _border;
    return GraphCardLayout(
      size: CanvasSize(graphCardWidth, h),
      ports: {outputPort: CanvasPoint(graphCardWidth, h / 2)},
      routes: routes,
      noteY: noteY,
      routesY: null,
    );
  }
  final routesY = y + _gap + _routesTop;
  final first = routesY + 1 + _routesPad;
  final rows = routes.length + 1;
  final ports = <String, CanvasPoint>{
    for (final (i, label) in routes.indexed)
      routePortId(label): CanvasPoint(graphCardWidth, first + _routeH * i + _routeH / 2),
    outputPort: CanvasPoint(graphCardWidth, first + _routeH * routes.length + _routeH / 2),
  };
  return GraphCardLayout(
    size: CanvasSize(graphCardWidth, first + _routeH * rows + _routesPad + _border),
    ports: ports,
    routes: routes,
    noteY: noteY,
    routesY: routesY,
  );
}

/// What an edge's condition reads as on the canvas ("" for an edge that always fires):
/// `conditionSummary`.
String conditionSummary(Json? when, AgentLabels l) => switch (when?['kind']) {
  'route' => '${when!['label'] ?? ''}',
  'contains' => '${l.t('pipelineContains')} “${when!['text'] ?? ''}”',
  'matches' => '/${when!['pattern'] ?? ''}/${when['flags'] ?? ''}',
  'otherwise' => l.t('pipelineOtherwise'),
  _ => '',
};

/// An edge's look from its run (`CanvasEdgeTone`): 'active' - it fired and the target has not
/// taken it yet, 'done' - it fired, 'muted' - it was decided and did not fire, 'default' -
/// not decided.
String graphEdgeTone(Json? decision) {
  if (decision == null) return 'default';
  if (decision['live'] == true) return 'active';
  if (((decision['count'] as num?) ?? 0) > 0) return 'done';
  return 'muted';
}

/// One edge as the canvas draws it.
class GraphSceneEdge {
  const GraphSceneEdge({
    required this.id,
    required this.from,
    required this.to,
    required this.label,
    required this.tone,
    required this.route,
  });
  final String id;
  final String from;
  final String to;
  final String label;
  final String tone;
  final EdgeRoute route;
}

/// Everything the canvas draws, in world pixels: each node's card (its rectangle and box) and
/// each edge routed with the others - the editor's `canvasNodes` / `canvasEdges` and the
/// canvas's `drawn`.
class GraphScene {
  const GraphScene({required this.nodes, required this.cards, required this.edges});

  /// Node id → its card's rectangle, in the reading order (the order Tab walks them in).
  final Map<String, CanvasRect> nodes;
  final Map<String, GraphCardLayout> cards;
  final List<GraphSceneEdge> edges;

  List<CanvasRect> get rects => nodes.values.toList();
}

/// The scene of [definition] (its nodes with positions), the edges' tones from [runEdges] (the
/// run's decisions by edge id) and [notes] (the nodes whose cards carry a note line).
GraphScene graphScene(
  Json definition, {
  Json runEdges = const {},
  Set<String> notes = const {},
  required AgentLabels labels,
}) {
  final defs = objs(definition, 'nodes');
  final cards = <String, GraphCardLayout>{};
  final rects = <String, CanvasRect>{};
  for (final n in defs) {
    final id = '${n['id']}';
    final card = graphCardLayout(n, note: notes.contains(id));
    final p = obj(n, 'position');
    cards[id] = card;
    rects[id] = CanvasRect(
      ((p?['x'] as num?) ?? 0).toDouble(),
      ((p?['y'] as num?) ?? 0).toDouble(),
      card.size.width,
      card.size.height,
    );
  }
  final order = readingOrder([
    for (final MapEntry(:key, :value) in rects.entries) (id: key, x: value.x, y: value.y),
  ]);
  final ordered = {for (final id in order) id: rects[id]!};
  final routed = <(Json, String, String, String)>[];
  for (final (i, e) in objs(definition, 'edges').indexed) {
    final from = '${e['from']}';
    final to = '${e['to']}';
    if (!rects.containsKey(from) || !rects.containsKey(to)) continue;
    routed.add((e, str(e, 'id') ?? 'e$i', from, to));
  }
  CanvasPoint portOf(Json edge, String from) {
    final card = cards[from]!;
    final rect = rects[from]!;
    final when = obj(edge, 'when');
    final route = when?['kind'] == 'route' ? '${when!['label']}' : null;
    final port = route != null && card.routes.contains(route) ? routePortId(route) : outputPort;
    final at = card.ports[port] ?? card.ports[outputPort]!;
    return CanvasPoint(rect.x + at.x, rect.y + at.y);
  }

  final routes = routeEdges(
    [for (final MapEntry(:key, :value) in ordered.entries) RouteNode(key, value)],
    [
      for (final (e, id, from, to) in routed)
        RouteEdge(
          id: id,
          from: from,
          to: to,
          start: portOf(e, from),
          end: inputAnchor(rects[to]!),
          label: estimateLabelSize(conditionSummary(obj(e, 'when'), labels)),
        ),
    ],
  );
  return GraphScene(
    nodes: ordered,
    cards: cards,
    edges: [
      for (final (i, (e, id, from, to)) in routed.indexed)
        GraphSceneEdge(
          id: id,
          from: from,
          to: to,
          label: conditionSummary(obj(e, 'when'), labels),
          tone: graphEdgeTone(asJsonObject(runEdges[id])),
          route: routes[i],
        ),
    ],
  );
}

/// One line of what a running node's agent is doing (`activityText`).
String graphActivityText(Json? activity, AgentLabels l) {
  if (activity == null) return l.t('pipelineActivityPlanning');
  final tool = str(activity, 'tool');
  if (tool != null) return l.t('pipelineActivityTool', {'name': tool});
  final phase = activity['phase'];
  if (phase == 'synthesize') return l.t('pipelineActivityAnswering');
  if (phase == 'replan') return l.t('pipelineActivityReplanning');
  final step = str(activity, 'step');
  if (step != null) {
    final index = activity['stepIndex'];
    final total = activity['stepTotal'];
    bool whole(Object? n) => n is num && n == n.roundToDouble();
    if (whole(index) && whole(total) && (index as num) >= 1 && (total as num) >= index) {
      return l.t('pipelineActivityStep', {
        'index': '${index.toInt()}',
        'total': '${total.toInt()}',
        'step': step,
      });
    }
    if (whole(index) && (index as num) >= 0 && total == null) {
      return l.t('pipelineActivityStepAt', {'index': '${index.toInt() + 1}', 'step': step});
    }
    if (whole(index) && (index as num) >= 1) {
      return l.t('pipelineActivityStepAt', {'index': '${index.toInt()}', 'step': step});
    }
    return step;
  }
  return l.t('pipelineActivityPlanning');
}

// ── colours (pipeline.css's color-mix) ─────────────────────────────────────────

Color _alpha(Color c, double p) => c.withValues(alpha: c.a * p);
Color _mix(Color a, double p, Color b) => Color.lerp(b, a, p)!;

/// The colours and type the canvas draws with, from the chat's theme (the same tokens the web's
/// stylesheet reads).
class GraphCanvasStyle {
  GraphCanvasStyle(this.t) : font = t.text(), mono = t.text(mono: true);
  final AgentChatTheme t;
  final TextStyle font;
  final TextStyle mono;

  Color get bg => t.bg;
  Color get canvasBg => t.bg;
  Color get grid => _alpha(t.muted, 0.34);
  Color edge(String tone, {bool selected = false}) => selected
      ? t.accent
      : switch (tone) {
          'done' => _alpha(t.ok, 0.7),
          'muted' => _alpha(t.muted, 0.3),
          'danger' => t.danger,
          'active' => t.accent,
          _ => _alpha(t.muted, 0.62),
        };
  Color arrow(String tone, {bool selected = false}) => selected
      ? t.accent
      : switch (tone) {
          'done' => t.ok,
          'muted' => _alpha(t.muted, 0.4),
          'danger' => t.danger,
          'active' => t.accent,
          _ => _alpha(t.muted, 0.8),
        };
  Color handleBorder(String tone) => switch (tone) {
    'done' => _alpha(t.ok, 0.7),
    'danger' => t.danger,
    'active' => t.accent,
    _ => _alpha(t.muted, 0.62),
  };
  Color handleText(String tone) => switch (tone) {
    'done' => t.ok,
    'danger' => t.danger,
    'active' => t.accent,
    _ => t.muted,
  };
  Color cardBorder(String status) => switch (status) {
    'running' => t.accent,
    'done' => _mix(t.ok, 0.5, t.border),
    'failed' => t.danger,
    'skipped' => _mix(t.warn, 0.45, t.border),
    'waiting' => _mix(t.accent, 0.45, t.border),
    _ => t.border,
  };
  Color statusBg(String status) => switch (status) {
    'running' => _alpha(t.accent, 0.18),
    'done' => _alpha(t.ok, 0.16),
    'failed' => _alpha(t.danger, 0.16),
    _ => t.subtle,
  };
  Color statusFg(String status) => switch (status) {
    'running' || 'waiting' => t.accent,
    'done' => t.ok,
    'failed' => t.danger,
    'skipped' => t.warn,
    _ => t.muted,
  };
}

// ── the painter ────────────────────────────────────────────────────────────────

/// A node as the painter draws it: its status and what the sheet marks on it.
class GraphCanvasNode {
  const GraphCanvasNode({
    required this.id,
    required this.name,
    required this.status,
    required this.visits,
    this.model,
    this.entry = false,
    this.note,
    this.skills = 0,
    this.tools = 0,
    this.mcp = 0,
    this.mark,
    this.notRun = false,
  });
  final String id;
  final String name;

  /// 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped'
  final String status;
  final int visits;

  /// The model line (null: the default model's words).
  final String? model;
  final bool entry;
  final String? note;
  final int skills;
  final int tools;
  final int mcp;

  /// What changed in the version shown: 'added' | 'changed' | 'removed' (a ghost).
  final String? mark;

  /// The run is over and never reached it.
  final bool notRun;

  @override
  bool operator ==(Object other) =>
      other is GraphCanvasNode &&
      other.id == id &&
      other.name == name &&
      other.status == status &&
      other.visits == visits &&
      other.model == model &&
      other.entry == entry &&
      other.note == note &&
      other.skills == skills &&
      other.tools == tools &&
      other.mcp == mcp &&
      other.mark == mark &&
      other.notRun == notRun;
  @override
  int get hashCode => Object.hash(id, name, status, visits, model, entry, note, mark, notRun);
}

/// The words a card shows that come from the labels.
class GraphCanvasWords {
  const GraphCanvasWords({
    required this.entry,
    required this.defaultModel,
    required this.any,
    required this.notRun,
    required this.visits,
  });
  final String entry;
  final String defaultModel;
  final String any;
  final String notRun;
  final String Function(int n) visits;
}

/// Draws a [GraphScene] under a [CanvasViewport]: the grid, the edges, then each node's card and the
/// handles of the edges that leave it (the web's document order).
class GraphCanvasPainter extends CustomPainter {
  GraphCanvasPainter({
    required this.scene,
    required this.nodes,
    required this.viewport,
    required this.style,
    required this.words,
    required this.textDirection,
    this.selected,
    this.showGrid = true,
  });
  final GraphScene scene;
  final Map<String, GraphCanvasNode> nodes;
  final CanvasViewport viewport;
  final GraphCanvasStyle style;
  final GraphCanvasWords words;
  final TextDirection textDirection;
  final String? selected;
  final bool showGrid;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = style.canvasBg);
    if (showGrid) _grid(canvas, size);
    canvas.save();
    canvas.translate(viewport.x, viewport.y);
    canvas.scale(viewport.zoom);
    for (final e in scene.edges) {
      _edge(canvas, e);
    }
    final outgoing = <String, List<GraphSceneEdge>>{};
    for (final e in scene.edges) {
      (outgoing[e.from] ??= []).add(e);
    }
    // The selected card on top (`z-index: 2`), the rest in the reading order.
    final ids = [
      for (final id in scene.nodes.keys)
        if (id != selected) id,
      if (selected != null && scene.nodes.containsKey(selected)) selected!,
    ];
    for (final id in ids) {
      final node = nodes[id];
      if (node != null) _card(canvas, node, scene.nodes[id]!, scene.cards[id]!);
      for (final e in outgoing[id] ?? const <GraphSceneEdge>[]) {
        _handle(canvas, e);
      }
    }
    canvas.restore();
  }

  // The dots: `radial-gradient(circle, muted 34% 1px, transparent 1.5px)`, one per tile of the
  // grid's step (20 world px, doubled while it is under 14 screen px), the tiles from the world's
  // origin.
  void _grid(Canvas canvas, Size size) {
    var step = 20 * viewport.zoom;
    while (step < 14) {
      step *= 2;
    }
    final paint = Paint()
      ..color = style.grid
      ..isAntiAlias = true;
    final ox = viewport.x % step;
    final oy = viewport.y % step;
    final points = <Offset>[];
    for (var x = ox - step + step / 2; x < size.width + step; x += step) {
      for (var y = oy - step + step / 2; y < size.height + step; y += step) {
        points.add(Offset(x, y));
      }
    }
    paint
      ..strokeWidth = 2.4
      ..strokeCap = StrokeCap.round;
    canvas.drawPoints(ui.PointMode.points, points, paint);
  }

  void _edge(Canvas canvas, GraphSceneEdge e) {
    final path = svgPath(e.route.path);
    final width = e.tone == 'active' ? 2.25 : 1.75;
    final paint = Paint()
      ..color = style.edge(e.tone)
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..isAntiAlias = true;
    final dash = switch (e.tone) {
      'muted' => const [2.0, 6.0],
      'active' => const [7.0, 6.0],
      _ => null,
    };
    canvas.drawPath(dash == null ? path : _dashed(path, dash), paint);
    // The arrowhead (`<marker>` "M1 1.5 9 5 1 8.5z", refX 9, refY 5, orient auto, in world
    // units): its tip on the edge's end, along the edge's tangent there.
    final metrics = path.computeMetrics().toList();
    if (metrics.isEmpty) return;
    final last = metrics.last;
    final tangent = last.getTangentForOffset(last.length);
    if (tangent == null) return;
    final head = Path()
      ..moveTo(1, 1.5)
      ..lineTo(9, 5)
      ..lineTo(1, 8.5)
      ..close();
    canvas.save();
    canvas.translate(tangent.position.dx, tangent.position.dy);
    canvas.rotate(-tangent.angle);
    canvas.translate(-9, -5);
    canvas.drawPath(
      head,
      Paint()
        ..color = style.arrow(e.tone)
        ..isAntiAlias = true,
    );
    canvas.restore();
  }

  // `stroke-dasharray`: the dashes along the path, each drawn with the line's round caps.
  static Path _dashed(Path path, List<double> pattern) {
    final out = Path();
    for (final m in path.computeMetrics()) {
      var d = 0.0;
      var i = 0;
      while (d < m.length) {
        final len = pattern[i % pattern.length];
        if (i.isEven) out.addPath(m.extractPath(d, math.min(d + len, m.length)), Offset.zero);
        d += len;
        i++;
      }
    }
    return out;
  }

  // The middle of an edge: a 14 px ring, or a pill with its label (`.awr-canvas__edge-handle`).
  void _handle(Canvas canvas, GraphSceneEdge e) {
    final c = Offset(e.route.label.x, e.route.label.y);
    final border = Paint()
      ..color = style.handleBorder(e.tone)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..isAntiAlias = true;
    final muted = e.tone == 'muted';
    if (muted) canvas.saveLayer(null, Paint()..color = const Color(0x8C000000));
    if (e.label.isEmpty) {
      canvas.drawCircle(c, 7, Paint()..color = style.canvasBg);
      canvas.drawCircle(c, 6.25, border);
    } else {
      final text = _text(
        e.label,
        style.font.copyWith(
          fontSize: 11,
          fontWeight: FontWeight.w500,
          height: 1,
          color: style.handleText(e.tone),
        ),
        160,
      );
      final w = text.width + 18 + 3;
      final rect = RRect.fromRectAndRadius(
        Rect.fromCenter(center: c, width: w, height: 22),
        const Radius.circular(11),
      );
      canvas.drawRRect(rect, Paint()..color = style.bg);
      canvas.drawRRect(rect.deflate(0.75), border);
      text.paint(canvas, Offset(c.dx - text.width / 2, c.dy - text.height / 2));
    }
    if (muted) canvas.restore();
  }

  TextPainter _text(String s, TextStyle st, double max) => TextPainter(
    text: TextSpan(text: s, style: st),
    textDirection: textDirection,
    maxLines: 1,
    ellipsis: '…',
  )..layout(maxWidth: math.max(0, max));

  void _card(Canvas canvas, GraphCanvasNode n, CanvasRect r, GraphCardLayout card) {
    final t = style.t;
    final radius = t.radius;
    final box = Rect.fromLTWH(r.x, r.y, r.width, r.height);
    final rrect = RRect.fromRectAndRadius(box, Radius.circular(radius));
    final ghost = n.mark == 'removed';
    final faded = ghost ? 0.45 : (n.notRun ? 0.6 : 1.0);
    if (faded < 1) {
      canvas.saveLayer(box.inflate(40), Paint()..color = Color.fromRGBO(0, 0, 0, faded));
    }
    final isSelected = n.id == selected;
    // The marks of the version shown (`.awr-graph__node.is-added / is-changed`): a ring.
    if (n.mark == 'added' || n.mark == 'changed') {
      final spread = n.mark == 'added' ? 3.0 : 2.0;
      canvas.drawRRect(
        rrect.inflate(spread),
        Paint()..color = n.mark == 'added' ? t.accent : t.warn,
      );
    }
    // The shadows: the card's own, the running pulse's ring, the selection's ring.
    final shadows = <BoxShadow>[
      if (n.status == 'running' || isSelected)
        const BoxShadow(color: Color(0x47000000), offset: Offset(0, 10), blurRadius: 28)
      else
        const BoxShadow(color: Color(0x2E000000), offset: Offset(0, 6), blurRadius: 18),
    ];
    for (final s in shadows) {
      canvas.drawRRect(rrect.shift(s.offset).inflate(s.spreadRadius), s.toPaint());
    }
    if (isSelected) {
      canvas.drawRRect(rrect.inflate(1), Paint()..color = t.accent);
    } else if (n.status == 'running') {
      canvas.drawRRect(rrect.inflate(3), Paint()..color = _alpha(t.accent, 0.22));
    }
    canvas.drawRRect(rrect, Paint()..color = style.bg);
    final borderPaint = Paint()
      ..color = isSelected ? t.accent : style.cardBorder(n.status)
      ..style = PaintingStyle.stroke
      ..strokeWidth = _border
      ..isAntiAlias = true;
    final edge = rrect.deflate(_border / 2);
    if (n.status == 'waiting' && !isSelected) {
      canvas.drawPath(_dashed(Path()..addRRect(edge), const [3, 3]), borderPaint);
    } else {
      canvas.drawRRect(edge, borderPaint);
    }

    // The head: status, name, ×N, ENTRY.
    final left = r.x + _border + _padX;
    final right = r.x + r.width - _border - _padX;
    final headY = r.y + _border + _padTop;
    final mid = headY + _headH / 2;
    canvas.drawCircle(Offset(left + 10, mid), 10, Paint()..color = style.statusBg(n.status));
    final fg = style.statusFg(n.status);
    final iconAt = Offset(left + 3, mid - 7);
    switch (n.status) {
      case 'running':
        paintSvgIcon(canvas, WebIcons.spinner, iconAt, 14, fg);
      case 'done':
        paintSvgIcon(canvas, WebIcons.check, iconAt, 14, fg);
      case 'failed':
        paintSvgIcon(canvas, WebIcons.alert, iconAt, 14, fg);
      case 'skipped':
        paintSvgIcon(canvas, WebIcons.skip, iconAt, 14, fg, circles: WebIcons.skipCircle);
      default:
        canvas.drawCircle(Offset(left + 10, mid), 3, Paint()..color = fg);
    }
    var tail = right;
    if (n.entry) {
      final text = _text(
        words.entry.toUpperCase(),
        style.font.copyWith(
          fontSize: 10,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.6,
          height: 1.3,
          color: t.accent,
        ),
        100,
      );
      final w = text.width + 14 + 2;
      final badge = RRect.fromRectAndRadius(
        Rect.fromLTWH(tail - w, mid - (text.height + 6) / 2, w, text.height + 6),
        const Radius.circular(999),
      );
      canvas.drawRRect(
        badge.deflate(0.5),
        Paint()
          ..color = _alpha(t.accent, 0.55)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1,
      );
      text.paint(canvas, Offset(tail - w + 8, mid - text.height / 2));
      tail -= w + 8;
    }
    if (n.visits > 1) {
      final text = _text(
        words.visits(n.visits),
        style.font.copyWith(
          fontSize: 12,
          color: t.muted,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
        80,
      );
      text.paint(canvas, Offset(tail - text.width, mid - text.height / 2));
      tail -= text.width + 8;
    }
    final nameLeft = left + 20 + 8;
    final name = _text(
      n.name,
      style.font.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: t.fg),
      tail - nameLeft,
    );
    name.paint(canvas, Offset(nameLeft, mid - name.height / 2));
    if (ghost) {
      // A removed node's name is struck through (the chat's mark of a removed thing).
      canvas.drawLine(
        Offset(nameLeft, mid),
        Offset(nameLeft + name.width, mid),
        Paint()
          ..color = t.fg
          ..strokeWidth = 1,
      );
    }

    // The model line and the badges.
    final metaMid = headY + _headH + _gap + _lineH / 2;
    var metaRight = right;
    for (final (count, icon) in [
      (n.mcp, WebIcons.plug),
      (n.tools, WebIcons.tool),
      (n.skills, WebIcons.book),
    ]) {
      if (count <= 0) continue;
      final text = _text(
        '$count',
        style.font.copyWith(
          fontSize: 12,
          color: t.muted,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
        40,
      );
      text.paint(canvas, Offset(metaRight - text.width, metaMid - text.height / 2));
      paintSvgIcon(canvas, icon, Offset(metaRight - text.width - 3 - 12, metaMid - 6), 12, t.muted);
      metaRight -= text.width + 3 + 12 + 8;
    }
    final model = _text(
      n.model ?? words.defaultModel,
      n.model != null
          ? style.mono.copyWith(fontSize: 11.5, color: t.muted)
          : style.font.copyWith(fontSize: 12, color: t.muted),
      metaRight - left,
    );
    model.paint(canvas, Offset(left, metaMid - model.height / 2));

    if (n.note != null && card.noteY != null) {
      final note = _text(
        n.note!,
        style.font.copyWith(
          fontSize: 12,
          color: switch (n.status) {
            'running' => t.fg,
            'failed' => t.danger,
            'skipped' => t.warn,
            _ => t.muted,
          },
        ),
        right - left,
      );
      note.paint(canvas, Offset(left, r.y + card.noteY! + _lineH / 2 - note.height / 2));
    }

    // The routes: a row each and "any", the port on the card's right edge.
    if (card.routesY != null) {
      final top = r.y + card.routesY!;
      canvas.drawLine(
        Offset(r.x + _border, top + 0.5),
        Offset(r.x + r.width - _border, top + 0.5),
        Paint()
          ..color = t.border
          ..strokeWidth = 1,
      );
      final rows = [...card.routes, words.any];
      for (final (i, label) in rows.indexed) {
        final rowMid = top + 1 + _routesPad + _routeH * i + _routeH / 2;
        final text = _text(
          label,
          style.font.copyWith(fontSize: 12, color: i == rows.length - 1 ? t.muted : t.fg),
          r.width - 2 * _border - 16 - 13,
        );
        text.paint(
          canvas,
          Offset(r.x + r.width - _border - 16 - text.width, rowMid - text.height / 2),
        );
      }
    }
    // The ports: a ring on the card's right edge (read-only: the muted colour of a disabled one).
    for (final p in card.ports.values) {
      final c = Offset(r.x + p.x, r.y + p.y);
      canvas.drawCircle(c, 7, Paint()..color = style.bg);
      canvas.drawCircle(
        c,
        6,
        Paint()
          ..color = t.muted
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..isAntiAlias = true,
      );
    }

    if (ghost) {
      // `outline: 2px dashed muted; outline-offset: 2px`.
      final outline = RRect.fromRectAndRadius(box.inflate(3), Radius.circular(radius + 3));
      canvas.drawPath(
        _dashed(Path()..addRRect(outline), const [6, 4]),
        Paint()
          ..color = t.muted
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    }
    if (n.notRun) {
      // The "Not run" tag on the card's top edge, 8 px from its right.
      final text = _text(
        words.notRun,
        style.font.copyWith(fontSize: 11, fontWeight: FontWeight.w600, color: t.muted),
        200,
      );
      final w = text.width + 18;
      final h = text.height + 4;
      final tag = RRect.fromRectAndRadius(
        Rect.fromLTWH(r.x + r.width - 8 - w, r.y - 10, w, h),
        const Radius.circular(999),
      );
      canvas.drawRRect(tag, Paint()..color = style.bg);
      canvas.drawRRect(
        tag.deflate(0.5),
        Paint()
          ..color = t.border
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1,
      );
      text.paint(canvas, Offset(tag.left + 9, tag.top + 2));
    }
    if (faded < 1) canvas.restore();
  }

  @override
  bool shouldRepaint(GraphCanvasPainter old) =>
      old.scene != scene ||
      !mapEquals(old.nodes, nodes) ||
      old.viewport != viewport ||
      old.selected != selected ||
      old.style.t != style.t ||
      old.showGrid != showGrid;
}

// ── the widget ─────────────────────────────────────────────────────────────────

/// A run's graph drawn read-only, as the web's graph sheet draws it: laid out by
/// [graphSheetLayout], fitted to its box when it opens (on a [narrow] one never under a readable
/// zoom) and when the version shown changes, panned by a drag or the wheel, zoomed by a pinch,
/// ctrl + wheel or the + / − / 0 keys. A tap on a node selects it ([onSelect]).
class GraphCanvas extends StatefulWidget {
  const GraphCanvas({
    super.key,
    required this.definition,
    required this.run,
    this.diff,
    this.selected,
    this.onSelect,
    this.narrow = false,
    this.fitKey,
    this.showGrid = true,
  });
  final Json definition;
  final PipelineRunView run;
  final GraphVersionDiff? diff;
  final String? selected;
  final void Function(String nodeId)? onSelect;

  /// A phone's layout: as few bands as keep the cards readable in its width, one under the
  /// other, opened at the entry; what is past the box is a finger's pan away.
  final bool narrow;

  /// Change it to fit again (another version shown).
  final Object? fitKey;
  final bool showGrid;

  /// The sheet's fit: a small graph drawn up to this zoom.
  static const double fitMaxZoom = 1.5;

  /// The zoom a card is still read at: a phone never opens a graph smaller.
  static const double narrowMinZoom = 0.7;

  @Deprecated('A phone no longer draws a graph whole under narrowMinZoom')
  static const double narrowWholeZoom = 0.35;

  @override
  State<GraphCanvas> createState() => _GraphCanvasState();
}

class _GraphCanvasState extends State<GraphCanvas> {
  CanvasViewport _viewport = identityViewport;
  CanvasSize _size = const CanvasSize(0, 0);
  // The fit the view was last fitted for (null: never), and whether the person moved it since.
  Object? _fitted = const _Never();
  bool _touched = false;
  CanvasViewport? _gestureStart;
  Offset? _focalStart;
  final _focus = FocusNode(debugLabel: 'graph canvas');

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  // A phone's margin around the graph, and the room between two rows of cards.
  static const double _narrowPad = 24;
  static const double _cardGap = 64;

  Json _laidOut(CanvasSize box) {
    if (box.width <= 0) return autoLayout(widget.definition, columnGap: 290, rowGap: 140);
    if (!widget.narrow) {
      return graphSheetLayout(
        widget.definition,
        width: box.width,
        height: box.height,
        maxZoom: GraphCanvas.fitMaxZoom,
      );
    }
    // Only the width counts: a finger pans down. No zoom past the readable one counts for more,
    // so these are the fewest bands whose cards are read.
    return _stacked(
      graphSheetLayout(
        widget.definition,
        width: box.width,
        height: double.infinity,
        padding: _narrowPad,
        maxZoom: GraphCanvas.narrowMinZoom,
      ),
    );
  }

  /// The rows of a phone's bands one under another at even gaps: by the cards' own heights, so
  /// that a card with several routes covers nothing and a short band leaves no hole. A card's
  /// room is the one it has with a note line: none moves when a run writes one.
  Json _stacked(Json definition) {
    final nodes = objs(definition, 'nodes');
    num at(Json n, String k) => (obj(n, 'position')?[k] as num?) ?? 0;
    final rows = [
      ...{for (final n in nodes) at(n, 'y')},
    ]..sort();
    final free = <num, double>{};
    final ys = <Object?, double>{};
    for (final row in rows) {
      final inRow = [
        for (final n in nodes)
          if (at(n, 'y') == row) n,
      ];
      final y = inRow.fold(0.0, (y, n) => math.max(y, free[at(n, 'x')] ?? 0));
      for (final n in inRow) {
        ys[n['id']] = y;
        free[at(n, 'x')] = y + graphCardLayout(n, note: true).size.height + _cardGap;
      }
    }
    return {
      ...definition,
      'nodes': [
        for (final n in nodes)
          <String, Object?>{
            ...n,
            'position': {'x': at(n, 'x'), 'y': ys[n['id']]},
          },
      ],
    };
  }

  void _set(CanvasViewport v, {bool byPerson = true}) {
    if (v == _viewport) return;
    setState(() {
      _viewport = v;
      if (byPerson) _touched = true;
    });
  }

  CanvasViewport _fitTo(List<CanvasRect> rects, double smallest) => fitViewport(
    rects,
    _size,
    FitOptions(padding: 64, minZoom: smallest, maxZoom: math.min(GraphCanvas.fitMaxZoom, 2)),
  );

  CanvasViewport _autoFit(List<CanvasRect> rects, CanvasRect? entry) {
    final bounds = boundsOf(rects);
    if (!widget.narrow || bounds == null) return _fitTo(rects, defaultMinZoom);
    // A phone: as large as the width takes it, never unreadable; what does not fit starts at its
    // top, and the entry is wholly in view.
    final zoom = clamp(
      (_size.width - _narrowPad * 2) / math.max(bounds.width, 1),
      GraphCanvas.narrowMinZoom,
      1,
    );
    double axis(double from, double length, double room, double? first, double firstLength) {
      final fits = length * zoom <= room - _narrowPad * 2 + 0.5;
      var v = fits ? (room - length * zoom) / 2 - from * zoom : _narrowPad - from * zoom;
      if (first == null) return v;
      final end = room - _narrowPad - firstLength * zoom - first * zoom;
      v = math.min(v, end);
      return math.max(v, _narrowPad - first * zoom);
    }

    return CanvasViewport(
      zoom: zoom,
      x: axis(bounds.x, bounds.width, _size.width, entry?.x, entry?.width ?? 0),
      y: axis(bounds.y, bounds.height, _size.height, entry?.y, entry?.height ?? 0),
    );
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent e, List<CanvasRect> rects) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) return KeyEventResult.ignored;
    final k = e.logicalKey;
    final mid = CanvasPoint(_size.width / 2, _size.height / 2);
    CanvasViewport? next;
    if (k == LogicalKeyboardKey.arrowLeft) next = panBy(_viewport, 48, 0);
    if (k == LogicalKeyboardKey.arrowRight) next = panBy(_viewport, -48, 0);
    if (k == LogicalKeyboardKey.arrowUp) next = panBy(_viewport, 0, 48);
    if (k == LogicalKeyboardKey.arrowDown) next = panBy(_viewport, 0, -48);
    if (k == LogicalKeyboardKey.equal || k == LogicalKeyboardKey.add) {
      next = zoomAt(_viewport, _viewport.zoom * 1.25, mid);
    }
    if (k == LogicalKeyboardKey.minus || k == LogicalKeyboardKey.numpadSubtract) {
      next = zoomAt(_viewport, _viewport.zoom * 0.8, mid);
    }
    if (k == LogicalKeyboardKey.digit0 || k == LogicalKeyboardKey.numpad0) {
      next = _fitTo(rects, defaultMinZoom);
    }
    if (next == null) return KeyEventResult.ignored;
    _set(next);
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return LayoutBuilder(
      builder: (context, box) {
        final size = CanvasSize(
          box.maxWidth.isFinite ? box.maxWidth : 0,
          box.maxHeight.isFinite ? box.maxHeight : 0,
        );
        final run = widget.run;
        final ended = run.status != 'running' && run.status != 'idle';
        final visited = {for (final v in run.visits) v.nodeId};
        final runNodes = obj(run.json, 'nodes') ?? const {};
        final diff = widget.diff;
        final definition = _laidOut(size);
        final nodes = <String, GraphCanvasNode>{};
        final notes = <String>{};
        for (final n in objs(definition, 'nodes')) {
          final id = '${n['id']}';
          final view = obj(runNodes, id);
          final status = str(view, 'status') ?? 'idle';
          final note = switch (status) {
            'running' => graphActivityText(obj(view, 'activity'), l),
            'failed' => str(view, 'error'),
            'skipped' when str(view, 'skipped') != null => l.t(
              'pipelineSkippedBy.${str(view, 'skipped')}',
            ),
            _ => null,
          };
          if (note != null) notes.add(id);
          final removed = diff?.removedNodes.contains(id) ?? false;
          final name = str(n, 'name');
          nodes[id] = GraphCanvasNode(
            id: id,
            name: name != null && name.isNotEmpty ? name : id,
            status: status,
            visits: numOf(view, 'visits')?.toInt() ?? 0,
            model: str(n, 'model'),
            entry: definition['entry'] == id,
            note: note,
            skills: list(n, 'skills').length,
            tools: list(n, 'tools').length,
            mcp: list(n, 'mcpServers').length,
            mark: removed
                ? 'removed'
                : (diff?.addedNodes.contains(id) ?? false)
                ? 'added'
                : (diff?.changedNodes.contains(id) ?? false)
                ? 'changed'
                : null,
            notRun: ended && !visited.contains(id) && !removed,
          );
        }
        final scene = graphScene(definition, runEdges: run.edges, notes: notes, labels: l);
        final rects = scene.rects;
        // Fit: when it first has a size, when the version shown changes, and when its box
        // changes while the person has not moved the view.
        final key = (widget.fitKey, [for (final r in rects) '${r.x},${r.y}'].join(';'));
        if (size.width > 0 && size.height > 0) {
          final sized = size != _size;
          _size = size;
          if (_fitted is _Never || _fitted != key || (sized && !_touched)) {
            _fitted = key;
            _touched = false;
            _viewport = _autoFit(rects, scene.nodes[definition['entry']]);
          }
        }
        final words = GraphCanvasWords(
          entry: l.t('pipelineEntry'),
          defaultModel: l.t('pipelineDefaultModel'),
          any: l.t('pipelineAnyOutput'),
          notRun: l.t('graphNotRun'),
          visits: (n) => l.t('pipelineVisits', {'count': n}),
        );
        String nameOf(String id) => nodes[id]?.name ?? id;
        final overlays = <Widget>[];
        for (final MapEntry(key: id, value: rect) in scene.nodes.entries) {
          final n = nodes[id]!;
          final a = worldToScreen(CanvasPoint(rect.x, rect.y), _viewport);
          var w = rect.width * _viewport.zoom;
          var h = rect.height * _viewport.zoom;
          var x = a.x;
          var y = a.y;
          // A finger needs 44 px, however far the graph is zoomed out.
          if (w < minTarget) {
            x -= (minTarget - w) / 2;
            w = minTarget;
          }
          if (h < minTarget) {
            y -= (minTarget - h) / 2;
            h = minTarget;
          }
          final status = n.notRun
              ? l.t('graphNotRun')
              : switch (n.status) {
                  'running' || 'done' || 'failed' => l.t('graphRunStatus.${n.status}'),
                  _ => '',
                };
          final mark = switch (n.mark) {
            'removed' => '− ',
            'added' => '+ ',
            'changed' => '~ ',
            _ => '',
          };
          final out = [
            for (final e in scene.edges)
              if (e.from == id) e.label.isEmpty ? nameOf(e.to) : '${nameOf(e.to)} (${e.label})',
          ];
          final removed = n.mark == 'removed';
          final tap = widget.onSelect == null || removed ? null : () => widget.onSelect!(id);
          overlays.add(
            Positioned(
              left: x,
              top: y,
              width: w,
              height: h,
              child: Semantics(
                button: tap != null,
                selected: widget.selected == id,
                label: [
                  '$mark${n.name}',
                  if (n.entry) l.t('pipelineEntry'),
                  if (status.isNotEmpty) status,
                  if (n.visits > 0) l.n('graphVisits', n.visits),
                  if (out.isNotEmpty) l.t('pipelineConnectsTo', {'names': out.join(', ')}),
                ].join(', '),
                excludeSemantics: true,
                onTap: tap,
                child: GestureDetector(
                  key: ValueKey('graph-node-$id'),
                  behavior: HitTestBehavior.opaque,
                  onTap: tap,
                  child: MouseRegion(
                    cursor: tap != null ? SystemMouseCursors.click : MouseCursor.defer,
                    child: const SizedBox.expand(),
                  ),
                ),
              ),
            ),
          );
        }
        final painter = GraphCanvasPainter(
          scene: scene,
          nodes: nodes,
          viewport: _viewport,
          style: GraphCanvasStyle(t),
          words: words,
          textDirection: Directionality.of(context),
          selected: widget.selected,
          showGrid: widget.showGrid,
        );
        return Focus(
          focusNode: _focus,
          onKeyEvent: (node, e) => _onKey(node, e, rects),
          child: Listener(
            onPointerDown: (_) => _focus.requestFocus(),
            onPointerSignal: (e) {
              if (e is! PointerScrollEvent) return;
              final keys = HardwareKeyboard.instance;
              if (keys.isControlPressed || keys.isMetaPressed) {
                final factor = math.exp(-e.scrollDelta.dy / 240);
                _set(
                  zoomAt(
                    _viewport,
                    _viewport.zoom * factor,
                    CanvasPoint(e.localPosition.dx, e.localPosition.dy),
                  ),
                );
              } else {
                _set(panBy(_viewport, -e.scrollDelta.dx, -e.scrollDelta.dy));
              }
            },
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,

              onScaleStart: (d) {
                _gestureStart = _viewport;
                _focalStart = d.localFocalPoint;
              },
              onScaleUpdate: (d) {
                final start = _gestureStart;
                final focal = _focalStart;
                if (start == null || focal == null) return;
                // Two points a fixed distance apart around the focal point, as far apart now as
                // the fingers' scale says: the ported pinch keeps the world under them.
                const r = 50.0;
                final now = d.localFocalPoint;
                _set(
                  pinchViewport(
                    start,
                    (CanvasPoint(focal.dx - r, focal.dy), CanvasPoint(focal.dx + r, focal.dy)),
                    (
                      CanvasPoint(now.dx - r * d.scale, now.dy),
                      CanvasPoint(now.dx + r * d.scale, now.dy),
                    ),
                  ),
                );
              },
              onScaleEnd: (_) => _gestureStart = _focalStart = null,
              child: ClipRect(
                child: Stack(
                  children: [
                    Positioned.fill(
                      child: CustomPaint(key: const ValueKey('graph-canvas'), painter: painter),
                    ),
                    ...overlays,
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _Never {
  const _Never();
}
