// The canvas's maths: viewport transforms, fitting, hit testing and the shape of an edge.
// Pure functions over plain numbers - no DOM, no React - so they are unit-tested as they are.

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect extends Point, Size {}

/**
 * Where the world sits on the screen: a world point `p` is drawn at
 * `p * zoom + (x, y)`, in pixels from the canvas's top-left corner.
 */
export interface Viewport {
  x: number
  y: number
  zoom: number
}

/** The four control points of a cubic Bezier curve. */
export interface Curve {
  p0: Point
  p1: Point
  p2: Point
  p3: Point
}

export const DEFAULT_MIN_ZOOM = 0.25
export const DEFAULT_MAX_ZOOM = 2
export const IDENTITY_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 }

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

export const screenToWorld = (point: Point, viewport: Viewport): Point => ({
  x: (point.x - viewport.x) / viewport.zoom,
  y: (point.y - viewport.y) / viewport.zoom,
})

export const worldToScreen = (point: Point, viewport: Viewport): Point => ({
  x: point.x * viewport.zoom + viewport.x,
  y: point.y * viewport.zoom + viewport.y,
})

export const panBy = (viewport: Viewport, dx: number, dy: number): Viewport => ({
  ...viewport,
  x: viewport.x + dx,
  y: viewport.y + dy,
})

/** Set the zoom, keeping the world point under `anchor` (a screen point) where it is. */
export const zoomAt = (
  viewport: Viewport,
  zoom: number,
  anchor: Point,
  minZoom = DEFAULT_MIN_ZOOM,
  maxZoom = DEFAULT_MAX_ZOOM,
): Viewport => {
  const next = clamp(zoom, minZoom, maxZoom)
  if (next === viewport.zoom) return viewport
  const world = screenToWorld(anchor, viewport)
  return { zoom: next, x: anchor.x - world.x * next, y: anchor.y - world.y * next }
}

/**
 * Two fingers moved from `before` to `after` (screen points): zoom by how far apart they went,
 * and keep the world point that was between them under the point that is between them now.
 */
export const pinchViewport = (
  viewport: Viewport,
  before: [Point, Point],
  after: [Point, Point],
  minZoom = DEFAULT_MIN_ZOOM,
  maxZoom = DEFAULT_MAX_ZOOM,
): Viewport => {
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const was = distance(before[0], before[1])
  const is = distance(after[0], after[1])
  const zoom = clamp(was > 0 ? (viewport.zoom * is) / was : viewport.zoom, minZoom, maxZoom)
  const world = screenToWorld(middle(before[0], before[1]), viewport)
  const at = middle(after[0], after[1])
  return { zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom }
}

/** The smallest rectangle around all of `rects`; undefined when there are none. */
export const boundsOf = (rects: Rect[]): Rect | undefined => {
  if (rects.length === 0) return undefined
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const r of rects) {
    left = Math.min(left, r.x)
    top = Math.min(top, r.y)
    right = Math.max(right, r.x + r.width)
    bottom = Math.max(bottom, r.y + r.height)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export interface FitOptions {
  /** Free space kept around the content, in screen pixels (default 48). */
  padding?: number
  minZoom?: number
  /** Fitting never zooms in past this (default 1: a small graph is not blown up). */
  maxZoom?: number
}

// One axis of a fit: centred when the content fits, from its start (the padding kept) when it
// does not - a graph too large for the canvas at the smallest zoom shows where it begins.
const fitAxis = (start: number, length: number, room: number, zoom: number, padding: number) =>
  length * zoom <= room - padding * 2 + 0.5
    ? (room - length * zoom) / 2 - start * zoom
    : padding - start * zoom

/**
 * The viewport that shows all of `rects` centred in a canvas of `size`. When they do not fit at
 * `minZoom`, it shows them from their top-left corner at that zoom instead.
 */
export const fitViewport = (rects: Rect[], size: Size, options: FitOptions = {}): Viewport => {
  const bounds = boundsOf(rects)
  if (!bounds || size.width <= 0 || size.height <= 0) return IDENTITY_VIEWPORT
  const { minZoom = DEFAULT_MIN_ZOOM, maxZoom = 1 } = options
  // A narrow canvas cannot afford the padding a wide one has.
  const padding = Math.min(options.padding ?? 48, size.width / 8, size.height / 8)
  const zoom = clamp(
    Math.min(
      (size.width - padding * 2) / Math.max(bounds.width, 1),
      (size.height - padding * 2) / Math.max(bounds.height, 1),
    ),
    minZoom,
    maxZoom,
  )
  return {
    zoom,
    x: fitAxis(bounds.x, bounds.width, size.width, zoom, padding),
    y: fitAxis(bounds.y, bounds.height, size.height, zoom, padding),
  }
}

/** The viewport with `rect` in the middle of a canvas of `size`, at the zoom given. */
export const centerOn = (rect: Rect, size: Size, zoom: number): Viewport => ({
  zoom,
  x: size.width / 2 - (rect.x + rect.width / 2) * zoom,
  y: size.height / 2 - (rect.y + rect.height / 2) * zoom,
})

/** Is any part of `rect` (world) inside a canvas of `size` under `viewport`? */
export const isRectVisible = (rect: Rect, size: Size, viewport: Viewport): boolean => {
  const a = worldToScreen(rect, viewport)
  const b = worldToScreen({ x: rect.x + rect.width, y: rect.y + rect.height }, viewport)
  return b.x > 0 && b.y > 0 && a.x < size.width && a.y < size.height
}

export const snapTo = (value: number, grid: number): number =>
  // `+ 0`: a rounded-away negative is 0, not -0.
  grid > 0 ? Math.round(value / grid) * grid + 0 : value

export const snapPoint = (point: Point, grid: number): Point => ({
  x: snapTo(point.x, grid),
  y: snapTo(point.y, grid),
})

export const rectContains = (rect: Rect, point: Point): boolean =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height

/** The id of the node under `point` (world). Later nodes are drawn on top, so they win. */
export const hitNode = <T extends Rect & { id: string }>(
  nodes: T[],
  point: Point,
): string | undefined => {
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (rectContains(nodes[i], point)) return nodes[i].id
  }
  return undefined
}

/** Where an edge enters a node: the middle of its left side. */
export const inputAnchor = (rect: Rect): Point => ({ x: rect.x, y: rect.y + rect.height / 2 })

/** Where an edge leaves a node that has `count` output ports: spread down its right side. */
export const outputAnchor = (rect: Rect, index = 0, count = 1): Point => ({
  x: rect.x + rect.width,
  y: rect.y + (rect.height * (index + 1)) / (Math.max(count, 1) + 1),
})

export interface EdgeCurveOptions {
  /**
   * How far an edge that runs backwards (its target is to the left of its source) swings below
   * the two nodes so that it does not cross them (default 90).
   */
  clearance?: number
}

/**
 * The curve of an edge that leaves `from` to the right and enters `to` from the left. A forward
 * edge is a plain S; a backward one (a loop) swings out and around.
 */
export const edgeCurve = (from: Point, to: Point, options: EdgeCurveOptions = {}): Curve => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (dx >= 40) {
    const reach = Math.max(dx / 2, 40)
    return {
      p0: from,
      p1: { x: from.x + reach, y: from.y },
      p2: { x: to.x - reach, y: to.y },
      p3: to,
    }
  }
  const reach = clamp(60 + Math.abs(dx) / 4, 60, 220)
  const clearance = options.clearance ?? 90
  // Nearly level: go around below. Otherwise the height difference already keeps it clear.
  const swing = Math.abs(dy) < clearance ? clearance + Math.abs(dy) / 2 : 0
  return {
    p0: from,
    p1: { x: from.x + reach, y: from.y + swing },
    p2: { x: to.x - reach, y: to.y + swing },
    p3: to,
  }
}

const round = (n: number): number => Math.round(n * 100) / 100

/** The SVG path data of a curve. */
export const curvePath = ({ p0, p1, p2, p3 }: Curve): string =>
  `M ${round(p0.x)} ${round(p0.y)} C ${round(p1.x)} ${round(p1.y)}, ${round(p2.x)} ${round(p2.y)}, ${round(p3.x)} ${round(p3.y)}`

/** The point of a curve at `t` in 0..1. */
export const curvePoint = ({ p0, p1, p2, p3 }: Curve, t: number): Point => {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  }
}

const distanceToSegment = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1)
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** How far `point` is from a curve (the curve is walked in `samples` straight pieces). */
export const distanceToCurve = (curve: Curve, point: Point, samples = 24): number => {
  let best = Infinity
  let previous = curve.p0
  for (let i = 1; i <= samples; i++) {
    const next = curvePoint(curve, i / samples)
    best = Math.min(best, distanceToSegment(point, previous, next))
    previous = next
  }
  return best
}

/**
 * The id of the edge within `tolerance` of `point`, the nearest one when several are. An edge is
 * given by its curve, or by its route (`routeEdges`).
 */
export const hitEdge = (
  edges: ({ id: string; curve: Curve } | { id: string; route: EdgeRoute })[],
  point: Point,
  tolerance = 8,
): string | undefined => {
  let best: string | undefined
  let bestDistance = Infinity
  for (const edge of edges) {
    const distance =
      'route' in edge ? distanceToRoute(edge.route, point) : distanceToCurve(edge.curve, point)
    if (distance <= tolerance && distance < bestDistance) {
      best = edge.id
      bestDistance = distance
    }
  }
  return best
}

/**
 * The order a keyboard walks the nodes in: left to right, then top to bottom - the direction a
 * graph that flows from its entry to its end is read in. Nodes in the same column (within
 * `column` pixels) count as level.
 */
export const readingOrder = <T extends Point & { id: string }>(nodes: T[], column = 40): string[] =>
  nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => {
      const ax = Math.round(a.node.x / column)
      const bx = Math.round(b.node.x / column)
      return ax - bx || a.node.y - b.node.y || a.index - b.index
    })
    .map(({ node }) => node.id)

// ── Routing: every edge of a graph at once ───────────────────────────────────
//
// A forward edge (its target well to the right of its source) is the S curve above, as long as
// that curve crosses no other card. Every other edge - a loop back (target to the left or above,
// a node to itself), a wrap from the end of one row to the start of the next, a forward edge a
// curve would draw across a card - is a rounded orthogonal path: out of the source's port to the
// right, along a vertical channel beside the source, across on a horizontal LANE that no card
// stands on, down or up a channel beside the target, and into its input from the left. Lanes are
// chosen per graph, so parallel edges get lanes of their own and never lie on top of each other.

/** A card the router must route around: its id and where it is (world). */
export interface RouteNode extends Rect {
  id: string
}

/** One edge to route: the ids of its ends and the points it leaves and enters at. */
export interface RouteEdge {
  id: string
  from: string
  to: string
  /** Where it leaves (an output port, on the right side of `from`). */
  start: Point
  /** Where it arrives (the input, on the left side of `to`). */
  end: Point
  /** The size of its label, to place it clear of the cards (default: a small handle). */
  label?: Size
}

/** How an edge is drawn. */
export interface EdgeRoute {
  id: string
  /** `curve`: the forward S. `orthogonal`: straight runs with rounded corners, through a lane. */
  kind: 'curve' | 'orthogonal'
  /** The corners of an orthogonal route, start to end; for a curve, points along it. */
  points: Point[]
  /** The curve, for `kind: 'curve'`. */
  curve?: Curve
  /** The SVG path data. */
  path: string
  /** Where its label (or handle) is centred. */
  label: Point
}

export interface RouteOptions {
  /** How far a route runs out of a port before it turns (default 16). */
  stub?: number
  /** The distance between two parallel runs: lanes and channels (default 12). */
  spacing?: number
  /** The room kept between a lane and a card (default 14). */
  clearance?: number
  /** The radius of the rounded corners (default 10). */
  radius?: number
}

/** The default size of an edge's handle when it has no label. */
export const EDGE_HANDLE_SIZE: Size = { width: 14, height: 14 }

/**
 * A guess of the size of an edge's label pill (its text in a 22px-high pill), for placing it
 * before it is measured. Generous: a little wider than the stylesheet draws it.
 */
export const estimateLabelSize = (text: string | undefined): Size =>
  text ? { width: Math.min(text.length, 28) * 6.2 + 20, height: 22 } : EDGE_HANDLE_SIZE

const inflate = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + by * 2,
  height: r.height + by * 2,
})

const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Does the straight segment from `a` to `b` pass through the inside of `rect`? */
export const segmentHitsRect = (a: Point, b: Point, rect: Rect): boolean => {
  // Liang-Barsky clipping against the open rectangle.
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const sides: [number, number][] = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.width - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.height - a.y],
  ]
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q <= 0) return false
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
  }
  return t1 - t0 > 1e-9
}

/** The points a route runs through: its corners, or (a curve) points along it. */
const routePolyline = (route: Pick<EdgeRoute, 'kind' | 'points' | 'curve'>): Point[] =>
  route.kind === 'curve' && route.curve
    ? Array.from({ length: 33 }, (_, i) => curvePoint(route.curve as Curve, i / 32))
    : route.points

/** Does a route pass through `rect` (grown by `margin`)? */
export const routeHitsRect = (
  route: Pick<EdgeRoute, 'kind' | 'points' | 'curve'>,
  rect: Rect,
  margin = 0,
): boolean => {
  const box = inflate(rect, margin)
  const line = routePolyline(route)
  for (let i = 1; i < line.length; i++) if (segmentHitsRect(line[i - 1], line[i], box)) return true
  return false
}

/** How far `point` is from a route. */
export const distanceToRoute = (
  route: Pick<EdgeRoute, 'kind' | 'points' | 'curve'>,
  point: Point,
): number => {
  if (route.kind === 'curve' && route.curve) return distanceToCurve(route.curve, point)
  let best = Infinity
  for (let i = 1; i < route.points.length; i++) {
    best = Math.min(best, distanceToSegment(point, route.points[i - 1], route.points[i]))
  }
  return best
}

/** The SVG path data of a polyline whose corners are rounded with `radius`. */
export const roundedPath = (points: Point[], radius = 10): string => {
  if (points.length === 0) return ''
  const p = (pt: Point) => `${round(pt.x)} ${round(pt.y)}`
  let d = `M ${p(points[0])}`
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]
    const c = points[i]
    const b = points[i + 1]
    const inLength = Math.hypot(c.x - a.x, c.y - a.y)
    const outLength = Math.hypot(b.x - c.x, b.y - c.y)
    const r = Math.min(radius, inLength / 2, outLength / 2)
    if (r <= 0.01) {
      d += ` L ${p(c)}`
      continue
    }
    const before = { x: c.x - ((c.x - a.x) / inLength) * r, y: c.y - ((c.y - a.y) / inLength) * r }
    const after = { x: c.x + ((b.x - c.x) / outLength) * r, y: c.y + ((b.y - c.y) / outLength) * r }
    d += ` L ${p(before)} Q ${p(c)}, ${p(after)}`
  }
  return `${d} L ${p(points[points.length - 1])}`
}

// Drop corners that do not turn (and points that repeat): a straight run is one segment.
const simplify = (points: Point[]): Point[] => {
  const out: Point[] = []
  for (const pt of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - pt.x) < 0.01 && Math.abs(last.y - pt.y) < 0.01) continue
    const before = out[out.length - 2]
    if (
      before &&
      last &&
      ((Math.abs(before.x - last.x) < 0.01 && Math.abs(last.x - pt.x) < 0.01) ||
        (Math.abs(before.y - last.y) < 0.01 && Math.abs(last.y - pt.y) < 0.01))
    ) {
      out[out.length - 1] = pt
      continue
    }
    out.push(pt)
  }
  return out
}

interface Run {
  y: number
  x1: number
  x2: number
}

/**
 * Route every edge of a graph. Forward edges stay curves; loops back, row wraps and edges a curve
 * would draw across a card become orthogonal routes through lanes that no card stands on and no
 * other route already uses. Labels are placed on the route, clear of the cards and of each other
 * where there is room: an orthogonal route's on its lane.
 */
export const routeEdges = (
  nodes: RouteNode[],
  edges: RouteEdge[],
  options: RouteOptions = {},
): EdgeRoute[] => {
  const stub = options.stub ?? 16
  const spacing = options.spacing ?? 12
  const clearance = options.clearance ?? 14
  const radius = options.radius ?? 10
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const others = (edge: RouteEdge) => nodes.filter((n) => n.id !== edge.from && n.id !== edge.to)

  // 1. Which edges stay curves.
  const curves = new Map<string, Curve>()
  const orthogonal: RouteEdge[] = []
  for (const edge of edges) {
    if (edge.end.x - edge.start.x >= 40 && edge.from !== edge.to) {
      const curve = edgeCurve(edge.start, edge.end)
      const route = { kind: 'curve' as const, points: [], curve }
      if (!others(edge).some((n) => routeHitsRect(route, n, 2))) {
        curves.set(edge.id, curve)
        continue
      }
    }
    orthogonal.push(edge)
  }

  // 2. The vertical channels: beside each source (to its right) and each target (to its left),
  // one per edge, the first nearest the card.
  const exitX = new Map<string, number>()
  const entryX = new Map<string, number>()
  const assignChannels = (
    key: (e: RouteEdge) => string,
    at: (e: RouteEdge) => number,
    side: 1 | -1,
    into: Map<string, number>,
  ) => {
    const groups = new Map<string, RouteEdge[]>()
    for (const e of orthogonal) groups.set(key(e), [...(groups.get(key(e)) ?? []), e])
    for (const group of groups.values()) {
      // The edge whose port is lowest goes outermost when they turn up, so channels do not cross
      // the runs out of the ports above them; most loops turn up, the order suits both.
      const sorted = [...group].sort(
        (a, b) => (side === 1 ? a.start.y - b.start.y : a.end.y - b.end.y) || 0,
      )
      sorted.forEach((e, i) => into.set(e.id, at(e) + side * (stub + i * spacing)))
    }
  }
  assignChannels(
    (e) => e.from,
    (e) => Math.max(e.start.x, (byId.get(e.from)?.x ?? 0) + (byId.get(e.from)?.width ?? 0)),
    1,
    exitX,
  )
  assignChannels(
    (e) => e.to,
    (e) => Math.min(e.end.x, byId.get(e.to)?.x ?? e.end.x),
    -1,
    entryX,
  )

  // 3. A lane for each, shortest spans first: the free height nearest the two ends.
  const runs: Run[] = []
  const lanes = new Map<string, Point[]>()
  const order = [...orthogonal].sort(
    (a, b) =>
      Math.abs((exitX.get(a.id) ?? 0) - (entryX.get(a.id) ?? 0)) -
      Math.abs((exitX.get(b.id) ?? 0) - (entryX.get(b.id) ?? 0)),
  )
  for (const edge of order) {
    const xa = exitX.get(edge.id) as number
    const xb = entryX.get(edge.id) as number
    const left = Math.min(xa, xb)
    const right = Math.max(xa, xb)
    const solid = nodes.map((n) => inflate(n, clearance - 1))
    const inSpan = nodes
      .filter((n) => n.x < right + clearance && n.x + n.width > left - clearance)
      .map((n) => inflate(n, clearance))
      .sort((p, q) => p.y - q.y)
    // The heights no card in the span stands on: above them all, the gaps, below them all.
    const corridors: { from: number; to: number }[] = []
    let reach = -Infinity
    for (const r of inSpan) {
      if (r.y > reach) corridors.push({ from: reach, to: r.y })
      reach = Math.max(reach, r.y + r.height)
    }
    corridors.push({ from: reach, to: Infinity })
    // The vertical distance a lane in each costs, at its best height in it; nearest first.
    const travelAt = (y: number) => Math.abs(edge.start.y - y) + Math.abs(edge.end.y - y)
    const ranked = corridors
      .map((c) => {
        const ideal = clamp((edge.start.y + edge.end.y) / 2, c.from, c.to)
        return { ...c, cost: travelAt(ideal) }
      })
      .sort((p, q) => p.cost - q.cost)
    let best: number | undefined
    for (const c of ranked) {
      // The heights to try in it: from its middle out in a gap, from its side out at an end.
      const slots: number[] = []
      if (Number.isFinite(c.from) && Number.isFinite(c.to)) {
        const middle = (c.from + c.to) / 2
        for (let k = 0; k * spacing <= (c.to - c.from) / 2; k++) {
          slots.push(middle + k * spacing)
          if (k > 0) slots.push(middle - k * spacing)
        }
      } else if (Number.isFinite(c.from)) {
        for (let k = 0; k < 24; k++) slots.push(c.from + 4 + k * spacing)
      } else {
        for (let k = 0; k < 24; k++) slots.push(c.to - 4 - k * spacing)
      }
      for (const y of slots) {
        if (!(y > c.from && y < c.to)) continue
        const path = [
          { x: xa, y: edge.start.y },
          { x: xa, y },
          { x: xb, y },
          { x: xb, y: edge.end.y },
        ]
        let blocked = false
        for (let i = 1; i < path.length && !blocked; i++) {
          blocked = solid.some((r) => segmentHitsRect(path[i - 1], path[i], r))
        }
        // The runs out of the port and into the input may pass only their own cards.
        if (!blocked) {
          const rest = others(edge)
          blocked =
            rest.some((r) => segmentHitsRect(edge.start, path[0], r)) ||
            rest.some((r) => segmentHitsRect(path[3], edge.end, r))
        }
        if (blocked) continue
        if (runs.some((r) => Math.abs(r.y - y) < spacing - 0.5 && r.x1 < right && left < r.x2)) {
          continue
        }
        best = y
        break
      }
      if (best !== undefined) break
    }
    const bottom = Math.max(edge.start.y, edge.end.y, ...inSpan.map((n) => n.y + n.height))
    // Nowhere free (a graph packed tight): the first lane below everything.
    const y = best ?? bottom + spacing
    runs.push({ y, x1: left, x2: right })
    lanes.set(edge.id, [
      edge.start,
      { x: xa, y: edge.start.y },
      { x: xa, y },
      { x: xb, y },
      { x: xb, y: edge.end.y },
      edge.end,
    ])
  }

  // 4. Labels: on the lane of an orthogonal route, along a curve otherwise; the first place,
  // from the middle out, whose box is clear of every card and of the labels already placed.
  const placed: Rect[] = []
  const placeLabel = (candidates: Point[], size: Size): Point => {
    const boxAt = (c: Point): Rect => ({
      x: c.x - size.width / 2,
      y: c.y - size.height / 2,
      width: size.width,
      height: size.height,
    })
    for (const c of candidates) {
      const box = boxAt(c)
      if (nodes.some((n) => rectsOverlap(box, inflate(n, 2)))) continue
      if (placed.some((p) => rectsOverlap(box, p))) continue
      placed.push(box)
      return c
    }
    // Clear of the cards at least, when the labels must share.
    const fallback =
      candidates.find((c) => !nodes.some((n) => rectsOverlap(boxAt(c), n))) ?? candidates[0]
    placed.push(boxAt(fallback))
    return fallback
  }
  const fromMiddle = (steps: number): number[] => {
    const ts = [0.5]
    for (let i = 1; i < steps; i++) ts.push(0.5 - i / (steps * 2), 0.5 + i / (steps * 2))
    return ts
  }

  return edges.map((edge): EdgeRoute => {
    const size = edge.label ?? EDGE_HANDLE_SIZE
    const curve = curves.get(edge.id)
    if (curve) {
      const label = placeLabel(
        fromMiddle(10).map((t) => curvePoint(curve, t)),
        size,
      )
      return {
        id: edge.id,
        kind: 'curve',
        points: [curve.p0, curve.p3],
        curve,
        path: curvePath(curve),
        label,
      }
    }
    const points = simplify(lanes.get(edge.id) as Point[])
    // The lane: the longest horizontal run.
    let lane: [Point, Point] = [points[0], points[points.length - 1]]
    let longest = -1
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      if (Math.abs(a.y - b.y) < 0.01 && Math.abs(a.x - b.x) > longest) {
        longest = Math.abs(a.x - b.x)
        lane = [a, b]
      }
    }
    const label = placeLabel(
      fromMiddle(12).map((t) => ({ x: lane[0].x + (lane[1].x - lane[0].x) * t, y: lane[0].y })),
      size,
    )
    return {
      id: edge.id,
      kind: 'orthogonal',
      points,
      path: roundedPath(points, radius),
      label,
    }
  })
}
