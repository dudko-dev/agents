// The canvas's maths: viewport transforms, fitting, hit testing and the shape of an edge. A port of
// @dudko.dev/agent-web-ui's `src/canvas/geometry.ts`, function for function and with the same
// names: pure functions over plain numbers, held to the TypeScript's outputs on the same inputs
// (`test/canvas_geometry_test.dart` against `test/generated/canvas_cases.json`, which
// `tool/gen_canvas_fixtures.mjs` writes from agent-web-ui's `dist`). A change to one is made in
// the other.
//
// JavaScript's numbers are doubles, as Dart's are; where the two languages differ it is written out
// here: `Math.round` rounds a half up (`jsRound`), `Array.prototype.sort` is stable (`_stableSort`),
// and a number in a path string prints as JavaScript prints it (`jsNumber`).

import 'dart:math' as math;

/// A point (world or screen pixels).
class CanvasPoint {
  const CanvasPoint(this.x, this.y);
  final double x;
  final double y;

  Map<String, double> toJson() => {'x': x, 'y': y};

  @override
  bool operator ==(Object other) => other is CanvasPoint && other.x == x && other.y == y;
  @override
  int get hashCode => Object.hash(x, y);
  @override
  String toString() => '($x, $y)';
}

/// A width and a height.
class CanvasSize {
  const CanvasSize(this.width, this.height);
  final double width;
  final double height;

  Map<String, double> toJson() => {'width': width, 'height': height};

  @override
  bool operator ==(Object other) =>
      other is CanvasSize && other.width == width && other.height == height;
  @override
  int get hashCode => Object.hash(width, height);
}

/// A rectangle: its top-left corner and its size.
class CanvasRect {
  const CanvasRect(this.x, this.y, this.width, this.height);
  final double x;
  final double y;
  final double width;
  final double height;

  Map<String, double> toJson() => {'x': x, 'y': y, 'width': width, 'height': height};

  @override
  bool operator ==(Object other) =>
      other is CanvasRect &&
      other.x == x &&
      other.y == y &&
      other.width == width &&
      other.height == height;
  @override
  int get hashCode => Object.hash(x, y, width, height);
  @override
  String toString() => 'CanvasRect($x, $y, $width, $height)';
}

/// Where the world sits on the screen: a world point `p` is drawn at `p * zoom + (x, y)`, in
/// pixels from the canvas's top-left corner.
class CanvasViewport {
  const CanvasViewport({required this.x, required this.y, required this.zoom});
  final double x;
  final double y;
  final double zoom;

  Map<String, double> toJson() => {'x': x, 'y': y, 'zoom': zoom};

  @override
  bool operator ==(Object other) =>
      other is CanvasViewport && other.x == x && other.y == y && other.zoom == zoom;
  @override
  int get hashCode => Object.hash(x, y, zoom);
  @override
  String toString() => 'CanvasViewport($x, $y, ×$zoom)';
}

/// The four control points of a cubic Bezier curve.
class CanvasCurve {
  const CanvasCurve(this.p0, this.p1, this.p2, this.p3);
  final CanvasPoint p0;
  final CanvasPoint p1;
  final CanvasPoint p2;
  final CanvasPoint p3;

  Map<String, Object> toJson() => {
    'p0': p0.toJson(),
    'p1': p1.toJson(),
    'p2': p2.toJson(),
    'p3': p3.toJson(),
  };
}

const double defaultMinZoom = 0.25;
const double defaultMaxZoom = 2;
const CanvasViewport identityViewport = CanvasViewport(x: 0, y: 0, zoom: 1);

// ── What JavaScript does differently ─────────────────────────────────────────

/// `Math.round`: a half rounds up (towards +∞), never away from zero.
double jsRound(double n) {
  if (!n.isFinite) return n;
  final f = n.floorToDouble();
  return n - f >= 0.5 ? f + 1 : f;
}

/// A number as JavaScript's `String(n)` writes it (an integral double without `.0`, -0 as 0).
String jsNumber(double n) {
  if (n == 0) return '0';
  if (n.isFinite && n == n.truncateToDouble() && n.abs() < 1e21) return n.toInt().toString();
  return n.toString();
}

/// A stable sort (`Array.prototype.sort` is; Dart's `List.sort` is not).
List<T> _stableSort<T>(Iterable<T> items, int Function(T a, T b) compare) {
  final indexed = [for (final (i, v) in items.indexed) (i, v)];
  indexed.sort((a, b) {
    final c = compare(a.$2, b.$2);
    return c != 0 ? c : a.$1 - b.$1;
  });
  return [for (final (_, v) in indexed) v];
}

// JavaScript's `a - b` in a comparator, as an int sign (NaN is 0: "equal").
int _sign(double d) => d > 0
    ? 1
    : d < 0
    ? -1
    : 0;

double _min(double a, double b) => a < b ? a : b;
double _max(double a, double b) => a > b ? a : b;
double _hypot(double a, double b) => math.sqrt(a * a + b * b);

// ── CanvasViewport ─────────────────────────────────────────────────────────────────

double clamp(double value, double min, double max) => _min(max, _max(min, value));

CanvasPoint screenToWorld(CanvasPoint point, CanvasViewport viewport) =>
    CanvasPoint((point.x - viewport.x) / viewport.zoom, (point.y - viewport.y) / viewport.zoom);

CanvasPoint worldToScreen(CanvasPoint point, CanvasViewport viewport) =>
    CanvasPoint(point.x * viewport.zoom + viewport.x, point.y * viewport.zoom + viewport.y);

CanvasViewport panBy(CanvasViewport viewport, double dx, double dy) =>
    CanvasViewport(x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom);

/// Set the zoom, keeping the world point under [anchor] (a screen point) where it is.
CanvasViewport zoomAt(
  CanvasViewport viewport,
  double zoom,
  CanvasPoint anchor, [
  double minZoom = defaultMinZoom,
  double maxZoom = defaultMaxZoom,
]) {
  final next = clamp(zoom, minZoom, maxZoom);
  if (next == viewport.zoom) return viewport;
  final world = screenToWorld(anchor, viewport);
  return CanvasViewport(zoom: next, x: anchor.x - world.x * next, y: anchor.y - world.y * next);
}

/// Two fingers moved from [before] to [after] (screen points): zoom by how far apart they went,
/// and keep the world point that was between them under the point that is between them now.
CanvasViewport pinchViewport(
  CanvasViewport viewport,
  (CanvasPoint, CanvasPoint) before,
  (CanvasPoint, CanvasPoint) after, [
  double minZoom = defaultMinZoom,
  double maxZoom = defaultMaxZoom,
]) {
  double distance(CanvasPoint a, CanvasPoint b) => _hypot(a.x - b.x, a.y - b.y);
  CanvasPoint middle(CanvasPoint a, CanvasPoint b) => CanvasPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
  final was = distance(before.$1, before.$2);
  final is_ = distance(after.$1, after.$2);
  final zoom = clamp(was > 0 ? (viewport.zoom * is_) / was : viewport.zoom, minZoom, maxZoom);
  final world = screenToWorld(middle(before.$1, before.$2), viewport);
  final at = middle(after.$1, after.$2);
  return CanvasViewport(zoom: zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom);
}

/// The smallest rectangle around all of [rects]; null when there are none.
CanvasRect? boundsOf(List<CanvasRect> rects) {
  if (rects.isEmpty) return null;
  var left = double.infinity;
  var top = double.infinity;
  var right = double.negativeInfinity;
  var bottom = double.negativeInfinity;
  for (final r in rects) {
    left = _min(left, r.x);
    top = _min(top, r.y);
    right = _max(right, r.x + r.width);
    bottom = _max(bottom, r.y + r.height);
  }
  return CanvasRect(left, top, right - left, bottom - top);
}

class FitOptions {
  const FitOptions({this.padding, this.minZoom, this.maxZoom});

  /// Free space kept around the content, in screen pixels (default 48).
  final double? padding;
  final double? minZoom;

  /// Fitting never zooms in past this (default 1: a small graph is not blown up).
  final double? maxZoom;
}

// One axis of a fit: centred when the content fits, from its start (the padding kept) when it
// does not - a graph too large for the canvas at the smallest zoom shows where it begins.
double _fitAxis(double start, double length, double room, double zoom, double padding) =>
    length * zoom <= room - padding * 2 + 0.5
    ? (room - length * zoom) / 2 - start * zoom
    : padding - start * zoom;

/// The viewport that shows all of [rects] centred in a canvas of [size]. When they do not fit at
/// `minZoom`, it shows them from their top-left corner at that zoom instead.
CanvasViewport fitViewport(
  List<CanvasRect> rects,
  CanvasSize size, [
  FitOptions options = const FitOptions(),
]) {
  final bounds = boundsOf(rects);
  if (bounds == null || size.width <= 0 || size.height <= 0) return identityViewport;
  final minZoom = options.minZoom ?? defaultMinZoom;
  final maxZoom = options.maxZoom ?? 1;
  // A narrow canvas cannot afford the padding a wide one has.
  final padding = _min(_min(options.padding ?? 48, size.width / 8), size.height / 8);
  final zoom = clamp(
    _min(
      (size.width - padding * 2) / _max(bounds.width, 1),
      (size.height - padding * 2) / _max(bounds.height, 1),
    ),
    minZoom,
    maxZoom,
  );
  return CanvasViewport(
    zoom: zoom,
    x: _fitAxis(bounds.x, bounds.width, size.width, zoom, padding),
    y: _fitAxis(bounds.y, bounds.height, size.height, zoom, padding),
  );
}

/// The viewport with [rect] in the middle of a canvas of [size], at the zoom given.
CanvasViewport centerOn(CanvasRect rect, CanvasSize size, double zoom) => CanvasViewport(
  zoom: zoom,
  x: size.width / 2 - (rect.x + rect.width / 2) * zoom,
  y: size.height / 2 - (rect.y + rect.height / 2) * zoom,
);

/// Is any part of [rect] (world) inside a canvas of [size] under [viewport]?
bool isRectVisible(CanvasRect rect, CanvasSize size, CanvasViewport viewport) {
  final a = worldToScreen(CanvasPoint(rect.x, rect.y), viewport);
  final b = worldToScreen(CanvasPoint(rect.x + rect.width, rect.y + rect.height), viewport);
  return b.x > 0 && b.y > 0 && a.x < size.width && a.y < size.height;
}

double snapTo(double value, double grid) =>
    // `+ 0`: a rounded-away negative is 0, not -0.
    grid > 0 ? jsRound(value / grid) * grid + 0.0 : value;

CanvasPoint snapPoint(CanvasPoint point, double grid) =>
    CanvasPoint(snapTo(point.x, grid), snapTo(point.y, grid));

bool rectContains(CanvasRect rect, CanvasPoint point) =>
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height;

/// The id of the node under [point] (world). Later nodes are drawn on top, so they win.
String? hitNode(List<RouteNode> nodes, CanvasPoint point) {
  for (var i = nodes.length - 1; i >= 0; i--) {
    if (rectContains(nodes[i].rect, point)) return nodes[i].id;
  }
  return null;
}

/// Where an edge enters a node: the middle of its left side.
CanvasPoint inputAnchor(CanvasRect rect) => CanvasPoint(rect.x, rect.y + rect.height / 2);

/// Where an edge leaves a node that has [count] output ports: spread down its right side.
CanvasPoint outputAnchor(CanvasRect rect, [int index = 0, int count = 1]) => CanvasPoint(
  rect.x + rect.width,
  rect.y + (rect.height * (index + 1)) / (math.max(count, 1) + 1),
);

/// The curve of an edge that leaves [from] to the right and enters [to] from the left. A forward
/// edge is a plain S; a backward one (a loop) swings out and around - below the two nodes by
/// [clearance] (default 90) when they are nearly level.
CanvasCurve edgeCurve(CanvasPoint from, CanvasPoint to, {double? clearance}) {
  final dx = to.x - from.x;
  final dy = to.y - from.y;
  if (dx >= 40) {
    final reach = _max(dx / 2, 40);
    return CanvasCurve(
      from,
      CanvasPoint(from.x + reach, from.y),
      CanvasPoint(to.x - reach, to.y),
      to,
    );
  }
  final reach = clamp(60 + dx.abs() / 4, 60, 220);
  final clear = clearance ?? 90;
  // Nearly level: go around below. Otherwise the height difference already keeps it clear.
  final swing = dy.abs() < clear ? clear + dy.abs() / 2 : 0.0;
  return CanvasCurve(
    from,
    CanvasPoint(from.x + reach, from.y + swing),
    CanvasPoint(to.x - reach, to.y + swing),
    to,
  );
}

double _round(double n) => jsRound(n * 100) / 100;
String _n(double n) => jsNumber(_round(n));

/// The SVG path data of a curve.
String curvePath(CanvasCurve c) =>
    'M ${_n(c.p0.x)} ${_n(c.p0.y)} C ${_n(c.p1.x)} ${_n(c.p1.y)}, ${_n(c.p2.x)} ${_n(c.p2.y)}, '
    '${_n(c.p3.x)} ${_n(c.p3.y)}';

/// The point of a curve at [t] in 0..1.
CanvasPoint curvePoint(CanvasCurve c, double t) {
  final u = 1 - t;
  final a = u * u * u;
  final b = 3 * u * u * t;
  final cc = 3 * u * t * t;
  final d = t * t * t;
  return CanvasPoint(
    a * c.p0.x + b * c.p1.x + cc * c.p2.x + d * c.p3.x,
    a * c.p0.y + b * c.p1.y + cc * c.p2.y + d * c.p3.y,
  );
}

double _distanceToSegment(CanvasPoint p, CanvasPoint a, CanvasPoint b) {
  final dx = b.x - a.x;
  final dy = b.y - a.y;
  final length = dx * dx + dy * dy;
  final t = length == 0 ? 0.0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1);
  return _hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/// How far [point] is from a curve (the curve is walked in [samples] straight pieces).
double distanceToCurve(CanvasCurve curve, CanvasPoint point, [int samples = 24]) {
  var best = double.infinity;
  var previous = curve.p0;
  for (var i = 1; i <= samples; i++) {
    final next = curvePoint(curve, i / samples);
    best = _min(best, _distanceToSegment(point, previous, next));
    previous = next;
  }
  return best;
}

/// An edge for [hitEdge]: its curve, or its route (`routeEdges`).
class HitEdge {
  const HitEdge.curve(this.id, CanvasCurve this.curve) : route = null;
  const HitEdge.route(this.id, EdgeRoute this.route) : curve = null;
  final String id;
  final CanvasCurve? curve;
  final EdgeRoute? route;
}

/// The id of the edge within [tolerance] of [point], the nearest one when several are.
String? hitEdge(List<HitEdge> edges, CanvasPoint point, [double tolerance = 8]) {
  String? best;
  var bestDistance = double.infinity;
  for (final edge in edges) {
    final distance = edge.route != null
        ? distanceToRoute(edge.route!, point)
        : distanceToCurve(edge.curve!, point);
    if (distance <= tolerance && distance < bestDistance) {
      best = edge.id;
      bestDistance = distance;
    }
  }
  return best;
}

/// The order a keyboard walks the nodes in: left to right, then top to bottom - the direction a
/// graph that flows from its entry to its end is read in. Nodes in the same column (within
/// [column] pixels) count as level.
List<String> readingOrder(List<({String id, double x, double y})> nodes, [double column = 40]) {
  final sorted = _stableSort(nodes, (a, b) {
    final ax = jsRound(a.x / column);
    final bx = jsRound(b.x / column);
    final byX = _sign(ax - bx);
    return byX != 0 ? byX : _sign(a.y - b.y);
  });
  return [for (final n in sorted) n.id];
}

// ── Routing: every edge of a graph at once ───────────────────────────────────
//
// A forward edge (its target well to the right of its source) is the S curve above, as long as
// that curve crosses no other card. Every other edge - a loop back (target to the left or above,
// a node to itself), a wrap from the end of one row to the start of the next, a forward edge a
// curve would draw across a card - is a rounded orthogonal path: out of the source's port to the
// right, along a vertical channel beside the source, across on a horizontal LANE that no card
// stands on, down or up a channel beside the target, and into its input from the left. Lanes are
// chosen per graph, so parallel edges get lanes of their own and never lie on top of each other.

/// A card the router must route around: its id and where it is (world).
class RouteNode {
  const RouteNode(this.id, this.rect);
  final String id;
  final CanvasRect rect;
  double get x => rect.x;
  double get y => rect.y;
  double get width => rect.width;
  double get height => rect.height;
}

/// One edge to route: the ids of its ends and the points it leaves and enters at.
class RouteEdge {
  const RouteEdge({
    required this.id,
    required this.from,
    required this.to,
    required this.start,
    required this.end,
    this.label,
  });
  final String id;
  final String from;
  final String to;

  /// Where it leaves (an output port, on the right side of `from`).
  final CanvasPoint start;

  /// Where it arrives (the input, on the left side of `to`).
  final CanvasPoint end;

  /// The size of its label, to place it clear of the cards (default: a small handle).
  final CanvasSize? label;
}

/// How an edge is drawn.
class EdgeRoute {
  const EdgeRoute({
    required this.id,
    required this.kind,
    required this.points,
    this.curve,
    required this.path,
    required this.label,
  });
  final String id;

  /// `curve`: the forward S. `orthogonal`: straight runs with rounded corners, through a lane.
  final String kind;

  /// The corners of an orthogonal route, start to end; for a curve, its two ends.
  final List<CanvasPoint> points;

  /// The curve, for `kind: 'curve'`.
  final CanvasCurve? curve;

  /// The SVG path data.
  final String path;

  /// Where its label (or handle) is centred.
  final CanvasPoint label;

  Map<String, Object> toJson() => {
    'id': id,
    'kind': kind,
    'points': [for (final p in points) p.toJson()],
    if (curve != null) 'curve': curve!.toJson(),
    'path': path,
    'label': label.toJson(),
  };
}

class RouteOptions {
  const RouteOptions({this.stub, this.spacing, this.clearance, this.radius});

  /// How far a route runs out of a port before it turns (default 16).
  final double? stub;

  /// The distance between two parallel runs: lanes and channels (default 12).
  final double? spacing;

  /// The room kept between a lane and a card (default 14).
  final double? clearance;

  /// The radius of the rounded corners (default 10).
  final double? radius;
}

/// The default size of an edge's handle when it has no label.
const CanvasSize edgeHandleSize = CanvasSize(14, 14);

/// A guess of the size of an edge's label pill (its text in a 22px-high pill), for placing it
/// before it is measured. Generous: a little wider than the stylesheet draws it. The length is
/// JavaScript's (UTF-16 code units).
CanvasSize estimateLabelSize(String? text) => text != null && text.isNotEmpty
    ? CanvasSize(math.min(text.length, 28) * 6.2 + 20, 22)
    : edgeHandleSize;

CanvasRect _inflate(CanvasRect r, double by) =>
    CanvasRect(r.x - by, r.y - by, r.width + by * 2, r.height + by * 2);

bool _rectsOverlap(CanvasRect a, CanvasRect b) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/// Does the straight segment from [a] to [b] pass through the inside of [rect]?
bool segmentHitsRect(CanvasPoint a, CanvasPoint b, CanvasRect rect) {
  // Liang-Barsky clipping against the open rectangle.
  final dx = b.x - a.x;
  final dy = b.y - a.y;
  var t0 = 0.0;
  var t1 = 1.0;
  final sides = [
    (-dx, a.x - rect.x),
    (dx, rect.x + rect.width - a.x),
    (-dy, a.y - rect.y),
    (dy, rect.y + rect.height - a.y),
  ];
  for (final (p, q) in sides) {
    if (p == 0) {
      if (q <= 0) return false;
      continue;
    }
    final t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t1 - t0 > 1e-9;
}

/// The points a route runs through: its corners, or (a curve) points along it.
List<CanvasPoint> _routePolyline(String kind, List<CanvasPoint> points, CanvasCurve? curve) =>
    kind == 'curve' && curve != null
    ? [for (var i = 0; i < 33; i++) curvePoint(curve, i / 32)]
    : points;

/// Does a route pass through [rect] (grown by [margin])?
bool routeHitsRect(EdgeRoute route, CanvasRect rect, [double margin = 0]) =>
    _polylineHitsRect(_routePolyline(route.kind, route.points, route.curve), rect, margin);

bool _polylineHitsRect(List<CanvasPoint> line, CanvasRect rect, double margin) {
  final box = _inflate(rect, margin);
  for (var i = 1; i < line.length; i++) {
    if (segmentHitsRect(line[i - 1], line[i], box)) return true;
  }
  return false;
}

/// How far [point] is from a route.
double distanceToRoute(EdgeRoute route, CanvasPoint point) {
  if (route.kind == 'curve' && route.curve != null) return distanceToCurve(route.curve!, point);
  var best = double.infinity;
  for (var i = 1; i < route.points.length; i++) {
    best = _min(best, _distanceToSegment(point, route.points[i - 1], route.points[i]));
  }
  return best;
}

/// The SVG path data of a polyline whose corners are rounded with [radius].
String roundedPath(List<CanvasPoint> points, [double radius = 10]) {
  if (points.isEmpty) return '';
  String p(CanvasPoint pt) => '${_n(pt.x)} ${_n(pt.y)}';
  final d = StringBuffer('M ${p(points[0])}');
  for (var i = 1; i < points.length - 1; i++) {
    final a = points[i - 1];
    final c = points[i];
    final b = points[i + 1];
    final inLength = _hypot(c.x - a.x, c.y - a.y);
    final outLength = _hypot(b.x - c.x, b.y - c.y);
    final r = _min(_min(radius, inLength / 2), outLength / 2);
    if (r <= 0.01) {
      d.write(' L ${p(c)}');
      continue;
    }
    final before = CanvasPoint(
      c.x - ((c.x - a.x) / inLength) * r,
      c.y - ((c.y - a.y) / inLength) * r,
    );
    final after = CanvasPoint(
      c.x + ((b.x - c.x) / outLength) * r,
      c.y + ((b.y - c.y) / outLength) * r,
    );
    d.write(' L ${p(before)} Q ${p(c)}, ${p(after)}');
  }
  d.write(' L ${p(points[points.length - 1])}');
  return d.toString();
}

// Drop corners that do not turn (and points that repeat): a straight run is one segment.
List<CanvasPoint> _simplify(List<CanvasPoint> points) {
  final out = <CanvasPoint>[];
  for (final pt in points) {
    final last = out.isNotEmpty ? out[out.length - 1] : null;
    if (last != null && (last.x - pt.x).abs() < 0.01 && (last.y - pt.y).abs() < 0.01) continue;
    final before = out.length >= 2 ? out[out.length - 2] : null;
    if (before != null &&
        last != null &&
        (((before.x - last.x).abs() < 0.01 && (last.x - pt.x).abs() < 0.01) ||
            ((before.y - last.y).abs() < 0.01 && (last.y - pt.y).abs() < 0.01))) {
      out[out.length - 1] = pt;
      continue;
    }
    out.add(pt);
  }
  return out;
}

typedef _Run = ({double y, double x1, double x2});

/// Route every edge of a graph. Forward edges stay curves; loops back, row wraps and edges a curve
/// would draw across a card become orthogonal routes through lanes that no card stands on and no
/// other route already uses. Labels are placed on the route, clear of the cards and of each other
/// where there is room: an orthogonal route's on its lane.
List<EdgeRoute> routeEdges(
  List<RouteNode> nodes,
  List<RouteEdge> edges, [
  RouteOptions options = const RouteOptions(),
]) {
  final stub = options.stub ?? 16;
  final spacing = options.spacing ?? 12;
  final clearance = options.clearance ?? 14;
  final radius = options.radius ?? 10;
  final byId = {for (final n in nodes) n.id: n};
  List<RouteNode> others(RouteEdge edge) => [
    for (final n in nodes)
      if (n.id != edge.from && n.id != edge.to) n,
  ];

  // 1. Which edges stay curves.
  final curves = <String, CanvasCurve>{};
  final orthogonal = <RouteEdge>[];
  for (final edge in edges) {
    if (edge.end.x - edge.start.x >= 40 && edge.from != edge.to) {
      final curve = edgeCurve(edge.start, edge.end);
      final line = _routePolyline('curve', const [], curve);
      if (!others(edge).any((n) => _polylineHitsRect(line, n.rect, 2))) {
        curves[edge.id] = curve;
        continue;
      }
    }
    orthogonal.add(edge);
  }

  // 2. The vertical channels: beside each source (to its right) and each target (to its left),
  // one per edge, the first nearest the card.
  final exitX = <String, double>{};
  final entryX = <String, double>{};
  void assignChannels(
    String Function(RouteEdge e) key,
    double Function(RouteEdge e) at,
    int side,
    Map<String, double> into,
  ) {
    final groups = <String, List<RouteEdge>>{};
    for (final e in orthogonal) {
      (groups[key(e)] ??= []).add(e);
    }
    for (final group in groups.values) {
      // The edge whose port is lowest goes outermost when they turn up, so channels do not cross
      // the runs out of the ports above them; most loops turn up, the order suits both.
      final sorted = _stableSort(
        group,
        (a, b) => _sign(side == 1 ? a.start.y - b.start.y : a.end.y - b.end.y),
      );
      for (final (i, e) in sorted.indexed) {
        into[e.id] = at(e) + side * (stub + i * spacing);
      }
    }
  }

  assignChannels(
    (e) => e.from,
    (e) => _max(e.start.x, (byId[e.from]?.x ?? 0) + (byId[e.from]?.width ?? 0)),
    1,
    exitX,
  );
  assignChannels((e) => e.to, (e) => _min(e.end.x, byId[e.to]?.x ?? e.end.x), -1, entryX);

  // 3. A lane for each, shortest spans first: the free height nearest the two ends.
  final runs = <_Run>[];
  final lanes = <String, List<CanvasPoint>>{};
  final order = _stableSort(
    orthogonal,
    (a, b) => _sign(
      ((exitX[a.id] ?? 0) - (entryX[a.id] ?? 0)).abs() -
          ((exitX[b.id] ?? 0) - (entryX[b.id] ?? 0)).abs(),
    ),
  );
  for (final edge in order) {
    final xa = exitX[edge.id]!;
    final xb = entryX[edge.id]!;
    final left = _min(xa, xb);
    final right = _max(xa, xb);
    final solid = [for (final n in nodes) _inflate(n.rect, clearance - 1)];
    final inSpan = _stableSort([
      for (final n in nodes)
        if (n.x < right + clearance && n.x + n.width > left - clearance)
          _inflate(n.rect, clearance),
    ], (p, q) => _sign(p.y - q.y));
    // The heights no card in the span stands on: above them all, the gaps, below them all.
    final corridors = <({double from, double to})>[];
    var reach = double.negativeInfinity;
    for (final r in inSpan) {
      if (r.y > reach) corridors.add((from: reach, to: r.y));
      reach = _max(reach, r.y + r.height);
    }
    corridors.add((from: reach, to: double.infinity));
    // The vertical distance a lane in each costs, at its best height in it; nearest first.
    double travelAt(double y) => (edge.start.y - y).abs() + (edge.end.y - y).abs();
    final ranked = _stableSort([
      for (final c in corridors)
        (
          from: c.from,
          to: c.to,
          cost: travelAt(clamp((edge.start.y + edge.end.y) / 2, c.from, c.to)),
        ),
    ], (p, q) => _sign(p.cost - q.cost));
    double? best;
    for (final c in ranked) {
      // The heights to try in it: from its middle out in a gap, from its side out at an end.
      final slots = <double>[];
      if (c.from.isFinite && c.to.isFinite) {
        final middle = (c.from + c.to) / 2;
        for (var k = 0; k * spacing <= (c.to - c.from) / 2; k++) {
          slots.add(middle + k * spacing);
          if (k > 0) slots.add(middle - k * spacing);
        }
      } else if (c.from.isFinite) {
        for (var k = 0; k < 24; k++) {
          slots.add(c.from + 4 + k * spacing);
        }
      } else {
        for (var k = 0; k < 24; k++) {
          slots.add(c.to - 4 - k * spacing);
        }
      }
      for (final y in slots) {
        if (!(y > c.from && y < c.to)) continue;
        final path = [
          CanvasPoint(xa, edge.start.y),
          CanvasPoint(xa, y),
          CanvasPoint(xb, y),
          CanvasPoint(xb, edge.end.y),
        ];
        var blocked = false;
        for (var i = 1; i < path.length && !blocked; i++) {
          blocked = solid.any((r) => segmentHitsRect(path[i - 1], path[i], r));
        }
        // The runs out of the port and into the input may pass only their own cards.
        if (!blocked) {
          final rest = others(edge);
          blocked =
              rest.any((r) => segmentHitsRect(edge.start, path[0], r.rect)) ||
              rest.any((r) => segmentHitsRect(path[3], edge.end, r.rect));
        }
        if (blocked) continue;
        if (runs.any((r) => (r.y - y).abs() < spacing - 0.5 && r.x1 < right && left < r.x2)) {
          continue;
        }
        best = y;
        break;
      }
      if (best != null) break;
    }
    var bottom = _max(edge.start.y, edge.end.y);
    for (final n in inSpan) {
      bottom = _max(bottom, n.y + n.height);
    }
    // Nowhere free (a graph packed tight): the first lane below everything.
    final y = best ?? bottom + spacing;
    runs.add((y: y, x1: left, x2: right));
    lanes[edge.id] = [
      edge.start,
      CanvasPoint(xa, edge.start.y),
      CanvasPoint(xa, y),
      CanvasPoint(xb, y),
      CanvasPoint(xb, edge.end.y),
      edge.end,
    ];
  }

  // 4. Labels: on the lane of an orthogonal route, along a curve otherwise; the first place,
  // from the middle out, whose box is clear of every card and of the labels already placed.
  final placed = <CanvasRect>[];
  CanvasPoint placeLabel(List<CanvasPoint> candidates, CanvasSize size) {
    CanvasRect boxAt(CanvasPoint c) =>
        CanvasRect(c.x - size.width / 2, c.y - size.height / 2, size.width, size.height);
    for (final c in candidates) {
      final box = boxAt(c);
      if (nodes.any((n) => _rectsOverlap(box, _inflate(n.rect, 2)))) continue;
      if (placed.any((p) => _rectsOverlap(box, p))) continue;
      placed.add(box);
      return c;
    }
    // Clear of the cards at least, when the labels must share.
    final fallback = candidates.firstWhere(
      (c) => !nodes.any((n) => _rectsOverlap(boxAt(c), n.rect)),
      orElse: () => candidates[0],
    );
    placed.add(boxAt(fallback));
    return fallback;
  }

  List<double> fromMiddle(int steps) {
    final ts = [0.5];
    for (var i = 1; i < steps; i++) {
      ts
        ..add(0.5 - i / (steps * 2))
        ..add(0.5 + i / (steps * 2));
    }
    return ts;
  }

  return [
    for (final edge in edges)
      () {
        final size = edge.label ?? edgeHandleSize;
        final curve = curves[edge.id];
        if (curve != null) {
          final label = placeLabel([for (final t in fromMiddle(10)) curvePoint(curve, t)], size);
          return EdgeRoute(
            id: edge.id,
            kind: 'curve',
            points: [curve.p0, curve.p3],
            curve: curve,
            path: curvePath(curve),
            label: label,
          );
        }
        final points = _simplify(lanes[edge.id]!);
        // The lane: the longest horizontal run.
        var lane = (points[0], points[points.length - 1]);
        var longest = -1.0;
        for (var i = 1; i < points.length; i++) {
          final a = points[i - 1];
          final b = points[i];
          if ((a.y - b.y).abs() < 0.01 && (a.x - b.x).abs() > longest) {
            longest = (a.x - b.x).abs();
            lane = (a, b);
          }
        }
        final label = placeLabel([
          for (final t in fromMiddle(12))
            CanvasPoint(lane.$1.x + (lane.$2.x - lane.$1.x) * t, lane.$1.y),
        ], size);
        return EdgeRoute(
          id: edge.id,
          kind: 'orthogonal',
          points: points,
          path: roundedPath(points, radius),
          label: label,
        );
      }(),
  ];
}
