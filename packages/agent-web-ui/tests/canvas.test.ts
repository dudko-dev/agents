import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  boundsOf,
  centerOn,
  curvePath,
  curvePoint,
  distanceToCurve,
  distanceToRoute,
  edgeCurve,
  estimateLabelSize,
  fitViewport,
  hitEdge,
  hitNode,
  inputAnchor,
  isRectVisible,
  outputAnchor,
  panBy,
  pinchViewport,
  readingOrder,
  roundedPath,
  routeEdges,
  routeHitsRect,
  screenToWorld,
  segmentHitsRect,
  snapPoint,
  snapTo,
  worldToScreen,
  zoomAt,
  type EdgeRoute,
  type RouteNode,
  type Viewport,
} from '../dist/canvas.js'

// The canvas's maths, as plain functions: viewport transforms, fitting, hit testing, edge shape.

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`)

test('screen and world coordinates convert both ways under pan and zoom', () => {
  const v: Viewport = { x: 30, y: -20, zoom: 2 }
  assert.deepEqual(worldToScreen({ x: 10, y: 10 }, v), { x: 50, y: 0 })
  assert.deepEqual(screenToWorld({ x: 50, y: 0 }, v), { x: 10, y: 10 })
  const back = screenToWorld(worldToScreen({ x: -7.5, y: 3.25 }, v), v)
  near(back.x, -7.5)
  near(back.y, 3.25)
  assert.deepEqual(panBy(v, 5, 6), { x: 35, y: -14, zoom: 2 })
})

test('zoomAt keeps the point under the cursor where it is, and respects the limits', () => {
  const v: Viewport = { x: 100, y: 50, zoom: 1 }
  const anchor = { x: 300, y: 200 }
  const before = screenToWorld(anchor, v)
  const zoomed = zoomAt(v, 1.6, anchor)
  assert.equal(zoomed.zoom, 1.6)
  const after = screenToWorld(anchor, zoomed)
  near(after.x, before.x)
  near(after.y, before.y)
  assert.equal(zoomAt(v, 100, anchor).zoom, 2, 'clamped to the largest zoom')
  assert.equal(zoomAt(v, 0.001, anchor).zoom, 0.25, 'clamped to the smallest zoom')
  assert.equal(zoomAt(v, 9, anchor, 0.5, 4).zoom, 4, 'limits can be given')
  assert.equal(zoomAt(v, 1, anchor), v, 'no change, the same object')
})

test('a pinch zooms by the spread of the fingers and pans with their middle', () => {
  const v: Viewport = { x: 0, y: 0, zoom: 1 }
  // The fingers go twice as far apart around the same middle: zoom doubles, the middle stays.
  const spread = pinchViewport(
    v,
    [
      { x: 90, y: 100 },
      { x: 110, y: 100 },
    ],
    [
      { x: 80, y: 100 },
      { x: 120, y: 100 },
    ],
  )
  assert.equal(spread.zoom, 2)
  assert.deepEqual(worldToScreen({ x: 100, y: 100 }, spread), { x: 100, y: 100 })
  // The fingers move together: a pan, no zoom.
  const moved = pinchViewport(
    v,
    [
      { x: 90, y: 100 },
      { x: 110, y: 100 },
    ],
    [
      { x: 120, y: 140 },
      { x: 140, y: 140 },
    ],
  )
  assert.deepEqual(moved, { zoom: 1, x: 30, y: 40 })
  // Fingers on one spot give no distance to divide by.
  const stuck = pinchViewport(
    v,
    [
      { x: 5, y: 5 },
      { x: 5, y: 5 },
    ],
    [
      { x: 5, y: 5 },
      { x: 9, y: 9 },
    ],
  )
  assert.equal(stuck.zoom, 1)
})

test('boundsOf surrounds every rectangle; fitViewport centres them in the canvas', () => {
  assert.equal(boundsOf([]), undefined)
  const rects = [
    { x: 0, y: 0, width: 200, height: 100 },
    { x: 600, y: 300, width: 200, height: 100 },
  ]
  assert.deepEqual(boundsOf(rects), { x: 0, y: 0, width: 800, height: 400 })

  // A canvas twice the size of the content: no zooming in past 1, the content centred.
  const roomy = fitViewport(rects, { width: 1600, height: 800 })
  assert.equal(roomy.zoom, 1)
  assert.deepEqual(worldToScreen({ x: 400, y: 200 }, roomy), { x: 800, y: 400 })

  // A canvas smaller than the content: zoomed out so that all of it shows, padding kept.
  const tight = fitViewport(rects, { width: 500, height: 400 }, { padding: 50 })
  near(tight.zoom, 0.5)
  const topLeft = worldToScreen({ x: 0, y: 0 }, tight)
  const bottomRight = worldToScreen({ x: 800, y: 400 }, tight)
  assert.ok(topLeft.x >= 50 - 1e-9 && bottomRight.x <= 450 + 1e-9)
  assert.ok(topLeft.y >= 0 && bottomRight.y <= 400)

  // A phone: the padding gives way before the content does.
  const phone = fitViewport(rects, { width: 360, height: 300 })
  assert.ok(phone.zoom >= 0.25 && phone.zoom < 0.5)
  assert.ok(worldToScreen({ x: 0, y: 0 }, phone).x >= 0)
  assert.ok(worldToScreen({ x: 800, y: 0 }, phone).x <= 360)

  // It cannot fit at the smallest zoom allowed: shown from its top-left corner, readable,
  // instead of centred with both ends cut off.
  const start = fitViewport(rects, { width: 360, height: 600 }, { minZoom: 0.7, padding: 24 })
  assert.equal(start.zoom, 0.7)
  assert.deepEqual(worldToScreen({ x: 0, y: 0 }, start), { x: 24, y: 160 })
  assert.ok(worldToScreen({ x: 800, y: 0 }, start).x > 360, 'the far end is off the canvas')

  // Nothing to fit, or nowhere to fit it.
  assert.deepEqual(fitViewport([], { width: 100, height: 100 }), { x: 0, y: 0, zoom: 1 })
  assert.deepEqual(fitViewport(rects, { width: 0, height: 0 }), { x: 0, y: 0, zoom: 1 })
})

test('centerOn and isRectVisible', () => {
  const rect = { x: 1000, y: 1000, width: 200, height: 100 }
  const size = { width: 800, height: 600 }
  assert.equal(isRectVisible(rect, size, { x: 0, y: 0, zoom: 1 }), false)
  const v = centerOn(rect, size, 1.5)
  assert.equal(v.zoom, 1.5)
  assert.deepEqual(worldToScreen({ x: 1100, y: 1050 }, v), { x: 400, y: 300 })
  assert.equal(isRectVisible(rect, size, v), true)
})

test('snapping to a grid, and not snapping without one', () => {
  assert.equal(snapTo(27, 20), 20)
  assert.equal(snapTo(31, 20), 40)
  assert.equal(snapTo(-9, 20), 0, 'never a negative zero')
  assert.equal(snapTo(27.3, 0), 27.3)
  assert.deepEqual(snapPoint({ x: 11, y: 49 }, 20), { x: 20, y: 40 })
})

test('hitNode finds the node under a point, the topmost one where two overlap', () => {
  const nodes = [
    { id: 'a', x: 0, y: 0, width: 100, height: 100 },
    { id: 'b', x: 50, y: 50, width: 100, height: 100 },
  ]
  assert.equal(hitNode(nodes, { x: 10, y: 10 }), 'a')
  assert.equal(hitNode(nodes, { x: 75, y: 75 }), 'b', 'later nodes are drawn on top')
  assert.equal(hitNode(nodes, { x: 140, y: 140 }), 'b')
  assert.equal(hitNode(nodes, { x: 100, y: 0 }), 'a', 'the border counts')
  assert.equal(hitNode(nodes, { x: 200, y: 10 }), undefined)
})

test('anchors: an edge enters on the left, and leaves by ports spread down the right', () => {
  const rect = { x: 100, y: 100, width: 200, height: 90 }
  assert.deepEqual(inputAnchor(rect), { x: 100, y: 145 })
  assert.deepEqual(outputAnchor(rect), { x: 300, y: 145 })
  assert.deepEqual(outputAnchor(rect, 0, 2), { x: 300, y: 130 })
  assert.deepEqual(outputAnchor(rect, 1, 2), { x: 300, y: 160 })
})

test('a forward edge is an S that leaves and arrives horizontally', () => {
  const curve = edgeCurve({ x: 0, y: 0 }, { x: 200, y: 100 })
  assert.deepEqual(curve.p0, { x: 0, y: 0 })
  assert.deepEqual(curve.p3, { x: 200, y: 100 })
  assert.equal(curve.p1.y, 0, 'leaves level')
  assert.equal(curve.p2.y, 100, 'arrives level: the arrowhead points right')
  assert.ok(curve.p1.x > 0 && curve.p2.x < 200)
  assert.equal(curvePath(curve), 'M 0 0 C 100 0, 100 100, 200 100')
  assert.deepEqual(curvePoint(curve, 0), { x: 0, y: 0 })
  assert.deepEqual(curvePoint(curve, 1), { x: 200, y: 100 })
  assert.deepEqual(curvePoint(curve, 0.5), { x: 100, y: 50 })
})

test('a backward edge (a loop) swings around below instead of crossing its nodes', () => {
  const from = { x: 500, y: 100 }
  const to = { x: 0, y: 100 }
  const curve = edgeCurve(from, to, { clearance: 80 })
  assert.ok(curve.p1.x > from.x, 'it leaves to the right')
  assert.ok(curve.p2.x < to.x, 'it arrives from the left')
  assert.ok(curvePoint(curve, 0.5).y > 100 + 50, 'its middle is well below the nodes')
  // With enough height between the ends there is no need to swing.
  const tall = edgeCurve({ x: 500, y: 0 }, { x: 0, y: 400 }, { clearance: 80 })
  assert.equal(tall.p1.y, 0)
  assert.equal(tall.p2.y, 400)
})

test('distanceToCurve and hitEdge: the nearest edge within reach of the point', () => {
  const straight = edgeCurve({ x: 0, y: 0 }, { x: 300, y: 0 })
  near(distanceToCurve(straight, { x: 150, y: 0 }), 0, 1e-6)
  near(distanceToCurve(straight, { x: 150, y: 12 }), 12, 1e-6)
  near(distanceToCurve(straight, { x: -30, y: 40 }), 50, 1e-6)
  const edges = [
    { id: 'top', curve: straight },
    { id: 'bottom', curve: edgeCurve({ x: 0, y: 100 }, { x: 300, y: 100 }) },
  ]
  assert.equal(hitEdge(edges, { x: 100, y: 3 }), 'top')
  assert.equal(hitEdge(edges, { x: 100, y: 96 }), 'bottom')
  assert.equal(hitEdge(edges, { x: 100, y: 50 }), undefined, 'between them, out of reach')
  assert.equal(hitEdge(edges, { x: 100, y: 50 }, 60), 'top', 'the first of two equally near')
  assert.equal(hitEdge(edges, { x: 100, y: 60 }, 60), 'bottom', 'the nearer one')
})

test('readingOrder walks columns left to right, each from the top', () => {
  const nodes = [
    { id: 'editor', x: 680, y: 180 },
    { id: 'skeptic', x: 340, y: 180 },
    { id: 'planner', x: 0, y: 180 },
    { id: 'practitioner', x: 345, y: 360 },
    { id: 'advocate', x: 338, y: 0 },
  ]
  assert.deepEqual(readingOrder(nodes), [
    'planner',
    'advocate',
    'skeptic',
    'practitioner',
    'editor',
  ])
  assert.deepEqual(readingOrder([]), [])
})

test('the canvas layer imports nothing from the rest of the package, nor from the core', () => {
  const dir = new URL('../src/canvas/', import.meta.url)
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    for (const [, target] of source.matchAll(/from\s+'([^']+)'/g)) {
      assert.ok(
        target.startsWith('./'),
        `src/canvas/${file} imports ${target}: the canvas's maths must stay liftable into its own package`,
      )
    }
  }
})

// ── Routing ──────────────────────────────────────────────────────────────────

test('segmentHitsRect: through the inside only, not along or past an edge', () => {
  const r = { x: 0, y: 0, width: 100, height: 50 }
  assert.equal(segmentHitsRect({ x: -10, y: 25 }, { x: 110, y: 25 }, r), true)
  assert.equal(segmentHitsRect({ x: 50, y: -10 }, { x: 50, y: 10 }, r), true)
  assert.equal(segmentHitsRect({ x: -10, y: 60 }, { x: 110, y: 60 }, r), false)
  assert.equal(segmentHitsRect({ x: 0, y: -10 }, { x: 0, y: 60 }, r), false, 'along its side')
  assert.equal(segmentHitsRect({ x: 120, y: 0 }, { x: 200, y: 50 }, r), false)
})

test('roundedPath: straight runs, each corner a quarter curve', () => {
  assert.equal(
    roundedPath(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
      10,
    ),
    'M 0 0 L 90 0 Q 100 0, 100 10 L 100 100',
  )
  // A short run takes a smaller corner.
  assert.match(
    roundedPath(
      [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 8, y: 50 },
      ],
      10,
    ),
    /L 4 0 Q 8 0, 8 4/,
  )
})

// The cards as the pipeline editor draws them: 240 wide; 70 high with one output in the middle,
// or a row per port (each route, then "any") under the header.
interface Card {
  id: string
  x: number
  y: number
  routes?: string[]
}
interface Link {
  id: string
  from: string
  to: string
  route?: string
  label?: string
}
const cardRect = (c: Card): RouteNode => {
  const ports = c.routes ? c.routes.length + 1 : 1
  return { id: c.id, x: c.x, y: c.y, width: 240, height: ports > 1 ? 77 + 26 * ports : 70 }
}
const route = (cards: Card[], links: Link[]) => {
  const nodes = cards.map(cardRect)
  const byId = new Map(cards.map((c) => [c.id, c]))
  const rects = new Map(nodes.map((n) => [n.id, n]))
  const routes = routeEdges(
    nodes,
    links.map((l) => {
      const card = byId.get(l.from) as Card
      const r = rects.get(l.from) as RouteNode
      const ports = card.routes ? card.routes.length + 1 : 1
      const index = l.route ? (card.routes as string[]).indexOf(l.route) : ports - 1
      return {
        id: l.id,
        from: l.from,
        to: l.to,
        start: { x: r.x + r.width, y: r.y + (ports > 1 ? 85 + 26 * index : 35) },
        end: inputAnchor(rects.get(l.to) as RouteNode),
        label: estimateLabelSize(l.label ?? l.route),
      }
    }),
  )
  return { nodes, routes }
}

const square = (r: EdgeRoute) =>
  r.points.every((p, i) => i === 0 || p.x === r.points[i - 1].x || p.y === r.points[i - 1].y)

// The examples the demo's pipeline page had (now in the Studio's history), and the Studio's
// flagship, the website generator: a 3x3 grid with the review and testing loops.
const GRAPHS: Record<string, { cards: Card[]; links: Link[] }> = {
  'review-loop': {
    cards: [
      { id: 'writer', x: 0, y: 40 },
      { id: 'reviewer', x: 380, y: 0, routes: ['approved', 'revise'] },
      { id: 'publisher', x: 760, y: 40 },
    ],
    links: [
      { id: 'e0', from: 'writer', to: 'reviewer' },
      { id: 'e1', from: 'reviewer', to: 'publisher', route: 'approved' },
      { id: 'e2', from: 'reviewer', to: 'writer', label: 'otherwise' },
    ],
  },
  research: {
    cards: [
      { id: 'planner', x: 0, y: 180 },
      { id: 'advocate', x: 380, y: 0 },
      { id: 'skeptic', x: 380, y: 180 },
      { id: 'practitioner', x: 380, y: 360 },
      { id: 'editor', x: 760, y: 180 },
    ],
    links: [
      { id: 'e0', from: 'planner', to: 'advocate' },
      { id: 'e1', from: 'planner', to: 'skeptic' },
      { id: 'e2', from: 'planner', to: 'practitioner' },
      { id: 'e3', from: 'advocate', to: 'editor' },
      { id: 'e4', from: 'skeptic', to: 'editor' },
      { id: 'e5', from: 'practitioner', to: 'editor' },
    ],
  },
  router: {
    cards: [
      { id: 'triage', x: 0, y: 130, routes: ['billing', 'technical', 'other'] },
      { id: 'billing', x: 400, y: 0 },
      { id: 'technical', x: 400, y: 170 },
      { id: 'general', x: 400, y: 340 },
    ],
    links: [
      { id: 'e0', from: 'triage', to: 'billing', route: 'billing' },
      { id: 'e1', from: 'triage', to: 'technical', route: 'technical' },
      { id: 'e2', from: 'triage', to: 'general', label: 'otherwise' },
    ],
  },
  website: {
    cards: [
      { id: 'idea', x: 0, y: 0 },
      { id: 'elaboration', x: 300, y: 0 },
      { id: 'design', x: 600, y: 0 },
      { id: 'interfaces', x: 0, y: 230 },
      { id: 'product', x: 300, y: 230 },
      {
        id: 'review',
        x: 600,
        y: 200,
        routes: ['approved', 'fix-product', 'fix-design', 'fix-interfaces'],
      },
      { id: 'testing', x: 0, y: 580, routes: ['pass', 'fail'] },
      { id: 'deploy', x: 300, y: 580 },
      { id: 'verify', x: 600, y: 580 },
    ],
    links: [
      { id: 'e1', from: 'idea', to: 'elaboration' },
      { id: 'e2', from: 'elaboration', to: 'design' },
      { id: 'e3', from: 'design', to: 'interfaces' },
      { id: 'e4', from: 'interfaces', to: 'product' },
      { id: 'e5', from: 'product', to: 'review' },
      { id: 'e6', from: 'review', to: 'testing', route: 'approved' },
      { id: 'e7', from: 'review', to: 'product', route: 'fix-product' },
      { id: 'e8', from: 'review', to: 'design', route: 'fix-design' },
      { id: 'e9', from: 'review', to: 'interfaces', route: 'fix-interfaces' },
      { id: 'e10', from: 'testing', to: 'deploy', route: 'pass' },
      { id: 'e11', from: 'testing', to: 'product', route: 'fail' },
      { id: 'e12', from: 'deploy', to: 'verify' },
    ],
  },
  'self-loop': {
    cards: [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 300, y: 0, routes: ['again', 'done'] },
      { id: 'c', x: 600, y: 0 },
    ],
    links: [
      { id: 'e0', from: 'a', to: 'b' },
      { id: 'e1', from: 'b', to: 'b', route: 'again' },
      { id: 'e2', from: 'b', to: 'c', route: 'done' },
      { id: 'e3', from: 'b', to: 'a' },
    ],
  },
}

for (const [name, { cards, links }] of Object.entries(GRAPHS)) {
  test(`routeEdges, ${name}: no edge crosses a card it does not connect; loops are square; labels clear`, () => {
    const { nodes, routes } = route(cards, links)
    const rects = new Map(nodes.map((n) => [n.id, n]))
    routes.forEach((r, i) => {
      const link = links[i]
      assert.equal(r.id, link.id)
      for (const n of nodes) {
        if (n.id === link.from || n.id === link.to) continue
        assert.ok(!routeHitsRect(r, n), `${name}: ${link.from} -> ${link.to} crosses ${n.id}`)
      }
      const from = rects.get(link.from) as RouteNode
      const to = rects.get(link.to) as RouteNode
      if (to.x < from.x + from.width) {
        assert.equal(r.kind, 'orthogonal', `${name}: ${link.from} -> ${link.to} is a loop back`)
        assert.ok(square(r), `${name}: ${link.from} -> ${link.to} turns square`)
        // It leaves its port to the right and enters its input from the left.
        assert.ok(r.points[1].x > r.points[0].x)
        const last = r.points[r.points.length - 1]
        const before = r.points[r.points.length - 2]
        assert.ok(before.x < last.x && before.y === last.y, 'into the input, level')
        assert.match(r.path, /^M .* Q .* L [\d.-]+ [\d.-]+$/)
      }
      const size = estimateLabelSize(link.label ?? link.route)
      const box = { x: r.label.x - size.width / 2, y: r.label.y - size.height / 2, ...size }
      for (const n of nodes) {
        const overlap =
          box.x < n.x + n.width &&
          n.x < box.x + box.width &&
          box.y < n.y + n.height &&
          n.y < box.y + box.height
        assert.ok(!overlap, `${name}: the label of ${link.from} -> ${link.to} sits on ${n.id}`)
      }
    })
  })
}

test('routeEdges: forward edges stay curves; a loop back gets a lane of its own, its label on it', () => {
  const { routes } = route(GRAPHS['review-loop'].cards, GRAPHS['review-loop'].links)
  assert.equal(routes[0].kind, 'curve')
  assert.equal(routes[1].kind, 'curve')
  assert.match(routes[0].path, /^M [\d. ]+ C /)
  const loop = routes[2]
  assert.equal(loop.kind, 'orthogonal')
  // The lane: the longest level run, below both cards (the writer reaches 110, the reviewer 155).
  const lane = loop.points.slice(1).reduce(
    (best, p, i) => {
      const a = loop.points[i]
      return a.y === p.y && Math.abs(a.x - p.x) > best.length
        ? { y: p.y, length: Math.abs(a.x - p.x) }
        : best
    },
    { y: NaN, length: -1 },
  )
  assert.ok(lane.y > 155, `the lane runs below the cards (${lane.y})`)
  assert.equal(loop.label.y, lane.y, 'the label sits on the lane')
})

test('routeEdges: parallel loops back never share a lane; a row wrap runs through the gap', () => {
  const { routes } = route(GRAPHS.website.cards, GRAPHS.website.links)
  const byId = new Map(routes.map((r) => [r.id, r]))
  // The wrap from the end of the first row to the start of the second runs down between them.
  const wrap = byId.get('e3') as EdgeRoute
  assert.equal(wrap.kind, 'orthogonal')
  const level = wrap.points.filter((p, i) => i > 0 && wrap.points[i - 1].y === p.y)
  assert.ok(
    level.some((p) => p.y > 70 && p.y < 200),
    'its lane is between the rows (70 .. 200)',
  )
  // The inner level runs of the loops back (not the runs out of a port or into an input).
  const lanes = ['e3', 'e6', 'e7', 'e8', 'e9'].flatMap((id) => {
    const r = byId.get(id) as EdgeRoute
    return r.points.slice(1).flatMap((p, i) => {
      const a = r.points[i]
      return i > 0 && i < r.points.length - 2 && a.y === p.y && a.x !== p.x
        ? [{ id, y: p.y, x1: Math.min(a.x, p.x), x2: Math.max(a.x, p.x) }]
        : []
    })
  })
  assert.ok(lanes.length >= 5)
  for (const a of lanes) {
    for (const b of lanes) {
      if (a.id >= b.id) continue
      if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 1) {
        assert.ok(Math.abs(a.y - b.y) >= 10, `${a.id} and ${b.id} share a lane`)
      }
    }
  }
  // Their vertical runs beside the review card are apart too.
  const exits = ['e6', 'e7', 'e8', 'e9'].map((id) => (byId.get(id) as EdgeRoute).points[1].x)
  assert.equal(new Set(exits).size, 4)
})

test('distanceToRoute and hitEdge find an orthogonal route by any of its runs', () => {
  const { routes } = route(GRAPHS['review-loop'].cards, GRAPHS['review-loop'].links)
  const loop = routes[2]
  const corner = loop.points[2]
  near(distanceToRoute(loop, corner), 0, 1e-9)
  near(distanceToRoute(loop, { x: corner.x, y: corner.y + 5 }), 5, 1e-9)
  assert.equal(
    hitEdge(
      routes.map((r) => ({ id: r.id, route: r })),
      { x: loop.label.x, y: loop.label.y + 3 },
    ),
    'e2',
  )
  assert.equal(
    hitEdge([{ id: 'curve', curve: routes[0].curve as never }], routes[0].label),
    'curve',
  )
})

test('estimateLabelSize: a pill a little wider than its text; a bare handle without one', () => {
  assert.deepEqual(estimateLabelSize(undefined), { width: 14, height: 14 })
  const pill = estimateLabelSize('approved')
  assert.equal(pill.height, 22)
  assert.ok(pill.width > 60 && pill.width < 80)
})
