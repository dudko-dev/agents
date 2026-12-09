// The graph canvas's FIXTURES for Flutter, generated from @dudko.dev/agent-web-ui (never typed by
// hand):
//
// - test/generated/canvas_cases.json: the canvas's maths (`./canvas`: viewports, fitting, hit
//   testing, curves, the router `routeEdges`) and the graph sheet's layout (`./pipeline`:
//   `autoLayout`, `graphSheetLayout`) run on fixed and on seeded random inputs - each case the
//   function's name, its arguments and what the TypeScript answered. `test/canvas_geometry_test.dart`
//   runs the Dart port (lib/src/canvas/, lib/src/pipeline/) on the same arguments and compares.
// - test/generated/graph_owner_run.json: a run of the Orchestrator mode as the owner saw it -
//   Collect → (Pick top 3 ‖ Criteria) → Score → Review (revise → Score twice, then approve) →
//   Assemble: its events and the graph the web reducer (`agentStateReducer`) folded from them. The
//   graph tests, the goldens and the side-by-side renders draw it.
//
//   node tool/gen_canvas_fixtures.mjs           # write them (needs agent-web-ui built: dist/)
//   node tool/gen_canvas_fixtures.mjs --check   # fail when they are stale (the canvas test runs it)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = join(here, '..')
const dist = join(pkg, '..', 'agent-web-ui', 'dist')
const CHECK = process.argv.includes('--check')

if (!existsSync(join(dist, 'canvas.js')) || !existsSync(join(dist, 'pipeline.js'))) {
  console.error('agent-web-ui is not built: pnpm nx build @dudko.dev/agent-web-ui')
  process.exit(2)
}
const imp = (p) => import(pathToFileURL(join(dist, p)).href)
const C = await imp('canvas.js')
const P = await imp('pipeline.js')
const { agentStateReducer, createInitialAgentState } = await imp('index.js')

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0x5eed
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const num = (lo, hi) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100
const pick = (xs) => xs[int(0, xs.length - 1)]
const pt = () => ({ x: num(-400, 900), y: num(-300, 700) })
const rect = () => ({ x: num(-300, 800), y: num(-200, 600), width: num(20, 300), height: num(20, 200) })
const vp = () => ({ x: num(-300, 300), y: num(-300, 300), zoom: num(0.2, 2.2) })

const cases = []
const add = (fn, ...args) => {
  const f = C[fn] ?? P[fn]
  if (!f) throw new Error(`no function ${fn}`)
  cases.push({ fn, args, out: f(...args) })
}

// ── viewports and fitting ─────────────────────────────────────────────────────
for (const v of [-1, 0.1, 0.5, 2, 9]) add('clamp', v, 0.25, 2)
for (let i = 0; i < 12; i++) {
  add('screenToWorld', pt(), vp())
  add('worldToScreen', pt(), vp())
  add('panBy', vp(), num(-200, 200), num(-200, 200))
  add('zoomAt', vp(), num(0.05, 3), pt())
  add('pinchViewport', vp(), [pt(), pt()], [pt(), pt()])
  add('centerOn', rect(), { width: num(100, 1400), height: num(100, 900) }, num(0.2, 2))
  add('isRectVisible', rect(), { width: num(100, 1400), height: num(100, 900) }, vp())
  add('rectContains', rect(), pt())
  add('inputAnchor', rect())
  add('outputAnchor', rect(), int(0, 3), int(0, 4))
  add('snapTo', num(-90, 90), pick([0, 10, 20, 25]))
  add('snapPoint', pt(), pick([0, 20]))
}
add('zoomAt', { x: 0, y: 0, zoom: 2 }, 5, { x: 10, y: 10 })
add('zoomAt', { x: 3, y: 4, zoom: 1 }, 1.5, { x: 100, y: 50 }, 0.5, 1.2)
add('pinchViewport', { x: 0, y: 0, zoom: 1 }, [{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 0, y: 0 }, { x: 9, y: 9 }])
add('snapTo', -4, 20)
add('snapTo', 10, 20)
add('snapTo', -10, 20)
add('boundsOf', [])
for (let i = 0; i < 8; i++) add('boundsOf', Array.from({ length: int(1, 5) }, rect))
const sizes = [
  { width: 1280, height: 720 },
  { width: 390, height: 500 },
  { width: 320, height: 300 },
  { width: 0, height: 300 },
]
for (const size of sizes) {
  add('fitViewport', [], size)
  for (let i = 0; i < 4; i++) {
    const rects = Array.from({ length: int(1, 6) }, rect)
    add('fitViewport', rects, size)
    add('fitViewport', rects, size, { padding: 64, minZoom: 0.7, maxZoom: 1.5 })
    add('fitViewport', rects, size, { padding: 8, minZoom: 0.1 })
  }
}

// ── curves and hit testing ────────────────────────────────────────────────────
const curveCases = [
  [{ x: 0, y: 0 }, { x: 200, y: 40 }],
  [{ x: 0, y: 0 }, { x: 39, y: 0 }],
  [{ x: 300, y: 100 }, { x: 0, y: 120 }],
  [{ x: 300, y: 100 }, { x: 0, y: 400 }],
  [{ x: 300, y: 100 }, { x: -900, y: 100 }],
]
for (const [a, b] of curveCases) {
  add('edgeCurve', a, b)
  add('edgeCurve', a, b, { clearance: 0 })
}
for (let i = 0; i < 16; i++) add('edgeCurve', pt(), pt())
for (let i = 0; i < 8; i++) {
  const curve = C.edgeCurve(pt(), pt())
  add('curvePath', curve)
  for (const t of [0, 0.25, 0.5, 0.9, 1]) add('curvePoint', curve, t)
  add('distanceToCurve', curve, pt())
  add('distanceToCurve', curve, curve.p3, 8)
}
for (let i = 0; i < 24; i++) add('segmentHitsRect', pt(), pt(), rect())
add('segmentHitsRect', { x: 0, y: 5 }, { x: 10, y: 5 }, { x: 0, y: 5, width: 10, height: 10 })
add('segmentHitsRect', { x: -5, y: 7 }, { x: 15, y: 7 }, { x: 0, y: 5, width: 10, height: 10 })
add('segmentHitsRect', { x: 5, y: 7 }, { x: 5, y: 7 }, { x: 0, y: 5, width: 10, height: 10 })
for (let i = 0; i < 6; i++) {
  const nodes = Array.from({ length: int(1, 6) }, (_, k) => ({ id: `n${k}`, ...rect() }))
  for (let j = 0; j < 4; j++) add('hitNode', nodes, pt())
}
for (const text of [undefined, '', 'revise', 'approve', 'a label that is far longer than a pill']) {
  add('estimateLabelSize', text)
}
add('roundedPath', [])
add('roundedPath', [{ x: 0, y: 0 }])
for (let i = 0; i < 8; i++) {
  const points = Array.from({ length: int(2, 7) }, pt)
  add('roundedPath', points)
  add('roundedPath', points, int(0, 24))
}
add('roundedPath', [{ x: 0, y: 0 }, { x: 0.001, y: 0 }, { x: 0.001, y: 50 }])
for (let i = 0; i < 6; i++) {
  const nodes = Array.from({ length: int(2, 8) }, (_, k) => ({
    id: `n${k}`,
    x: int(0, 8) * 40 + num(-15, 15),
    y: num(-100, 500),
  }))
  add('readingOrder', nodes)
  add('readingOrder', nodes, 100)
}

// The edges of the conditions: a fit that just fits, an edge exactly 40 px forward, a corner too
// tight to round, a node's edge to itself that runs forward.
add('fitViewport', [{ x: 0, y: 0, width: 904.3, height: 10 }], { width: 1000, height: 1000 }, { minZoom: 1, maxZoom: 1 })
add('fitViewport', [{ x: 0, y: 0, width: 10, height: 904.3 }], { width: 1000, height: 1000 }, { minZoom: 1, maxZoom: 1 })
add('edgeCurve', { x: 0, y: 0 }, { x: 40, y: 10 })
add('roundedPath', [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 50 }])
add(
  'routeEdges',
  [{ id: 'a', x: 0, y: 0, width: 100, height: 60 }, { id: 'b', x: 300, y: 0, width: 100, height: 60 }],
  [{ id: 's', from: 'a', to: 'a', start: { x: 0, y: 10 }, end: { x: 100, y: 50 } }],
)

// ── the router ────────────────────────────────────────────────────────────────
const CARD = 240
// Cards as the sheet draws them: a node with routes is taller, its ports down its right side.
const sceneOf = (definition, heights = {}) => {
  const nodes = definition.nodes.map((n) => ({
    id: n.id,
    x: n.position.x,
    y: n.position.y,
    width: CARD,
    height: heights[n.id] ?? (n.routes?.length ? 66 + 34 + 26 * (n.routes.length + 1) : 66),
  }))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const edges = definition.edges.map((e, i) => {
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    const routes = definition.nodes.find((n) => n.id === e.from)?.routes ?? []
    const route = e.when?.kind === 'route' ? routes.findIndex((r) => r.label === e.when.label) : -1
    const label = e.when?.kind === 'route' ? e.when.label : undefined
    const start = routes.length
      ? { x: from.x + CARD, y: from.y + 66 + 34 + 26 * (route >= 0 ? route : routes.length) + 13 }
      : { x: from.x + CARD, y: from.y + from.height / 2 }
    return {
      id: e.id ?? `e${i}`,
      from: e.from,
      to: e.to,
      start,
      end: C.inputAnchor(to),
      label: C.estimateLabelSize(label),
    }
  })
  return { nodes, edges }
}
const route = (definition, options) => {
  const { nodes, edges } = sceneOf(definition)
  if (options) add('routeEdges', nodes, edges, options)
  else add('routeEdges', nodes, edges)
  const out = cases[cases.length - 1].out
  for (const r of out) {
    add('distanceToRoute', r, pt())
    add('routeHitsRect', r, nodes[0], 2)
  }
  add(
    'hitEdge',
    out.map((r) => ({ id: r.id, route: r })),
    out[0]?.label ?? { x: 0, y: 0 },
  )
}

// The owner's run's graph (below), laid out as the sheet lays it out at both widths.
const ownerGraph = {
  thought: 'Collect the candidates, pick and weigh them, score, review, then assemble.',
  nodes: [
    { id: 'collect', role: 'Collect', instructions: 'Collect the candidate products from the sources.', worker: 'fast', tools: ['web_search', 'web_fetch'] },
    { id: 'pick', role: 'Pick top 3', instructions: 'Pick the three most promising candidates.' },
    { id: 'criteria', role: 'Criteria', instructions: 'Write the criteria the candidates are scored by.' },
    { id: 'score', role: 'Score', instructions: 'Score each picked candidate against the criteria.', worker: 'strong' },
    { id: 'review', role: 'Review', instructions: 'Review the scores: approve, or send them back.', kind: 'review', routes: [{ label: 'approve' }, { label: 'revise' }] },
    { id: 'assemble', role: 'Assemble', instructions: 'Assemble the final comparison from the approved scores.' },
  ],
  entry: 'collect',
  edges: [
    { from: 'collect', to: 'pick' },
    { from: 'collect', to: 'criteria' },
    { from: 'pick', to: 'score' },
    { from: 'criteria', to: 'score' },
    { from: 'score', to: 'review' },
    { from: 'review', to: 'score', when: 'route', label: 'revise' },
    { from: 'review', to: 'assemble', when: 'route', label: 'approve' },
  ],
  maxNodeVisits: 3,
}
// The graph as a pipeline definition - what the core's `graphToPipeline` makes of it.
const ownerDefinition = {
  version: 1,
  name: 'orchestrator',
  entry: ownerGraph.entry,
  nodes: ownerGraph.nodes.map((n) => ({
    id: n.id,
    name: n.role,
    instructions: n.instructions,
    ...(n.worker ? { model: n.worker } : {}),
    ...(n.tools ? { tools: n.tools } : {}),
    ...(n.routes ? { routes: n.routes } : {}),
    settings: { orchestrator: { kind: n.kind ?? 'agent' } },
  })),
  edges: ownerGraph.edges.map((e, i) => ({
    id: `e${i + 1}`,
    from: e.from,
    to: e.to,
    when: e.when === 'route' ? { kind: 'route', label: e.label } : { kind: 'always' },
  })),
  limits: { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' },
}

const definitions = [
  ownerDefinition,
  {
    version: 1,
    entry: 'a',
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'ghost' }],
    edges: [
      { id: 'x', from: 'a', to: 'b' },
      { id: 'y', from: 'a', to: 'c' },
      { id: 'z', from: 'b', to: 'a' },
    ],
  },
  {
    version: 1,
    entry: 'missing',
    nodes: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}` })),
    edges: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, from: `s${i}`, to: `s${i + 1}` })),
  },
  {
    version: 1,
    entry: 'a',
    nodes: [{ id: 'a', position: { x: 5, y: 7 } }, { id: 'b' }, { id: 'c' }],
    edges: [
      { id: 'p', from: 'a', to: 'b' },
      { id: 'q', from: 'a', to: 'c' },
      { id: 'r', from: 'c', to: 'c' },
    ],
  },
]
for (const d of definitions) {
  add('autoLayout', d)
  add('autoLayout', d, { columnGap: 290, rowGap: 140 })
  add('autoLayout', d, { columnGap: 1, rowGap: 1, all: true })
  for (const size of [
    { width: 1280, height: 720 },
    { width: 900, height: 700 },
    { width: 700, height: 900 },
  ]) {
    add('graphSheetLayout', d, { ...size, columnGap: 290, rowGap: 140, maxZoom: 1.5 })
  }
  add('graphSheetLayout', d, { width: 600, height: 300 })
  // A box so large that every band count hits the largest zoom: the first (one band) is kept.
  add('graphSheetLayout', d, { width: 5000, height: 5000 })
  // The router on each layout.
  route(P.autoLayout(d, { columnGap: 290, rowGap: 140, all: true }))
  route(P.graphSheetLayout(d, { width: 900, height: 700, columnGap: 290, rowGap: 140 }))
  route(P.graphSheetLayout(d, { width: 600, height: 900 }), { stub: 20, spacing: 9, clearance: 10, radius: 6 })
}
// Random graphs: loops, self loops, wraps, parallel edges, cards in each other's way.
for (let g = 0; g < 40; g++) {
  const count = int(2, 8)
  const nodes = Array.from({ length: count }, (_, k) => ({
    id: `n${k}`,
    position: { x: int(0, 4) * pick([260, 290, 320]), y: int(0, 3) * pick([100, 140, 170]) + int(-20, 20) },
    ...(rnd() < 0.3 ? { routes: [{ label: 'approve' }, { label: 'revise' }] } : {}),
  }))
  const edges = Array.from({ length: int(1, count * 2) }, (_, i) => {
    const from = pick(nodes)
    const to = pick(nodes)
    const routed = from.routes && rnd() < 0.7
    return {
      id: `e${i}`,
      from: from.id,
      to: to.id,
      ...(routed ? { when: { kind: 'route', label: pick(from.routes).label } } : {}),
    }
  })
  route({ version: 1, entry: 'n0', nodes, edges })
}

// ── the owner's run, folded by the web reducer ───────────────────────────────
const usage = (n) => ({
  inputTokens: 120 * n,
  outputTokens: 40 * n,
  totalTokens: 160 * n,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
})
const goal = 'Compare the best three note-taking apps for a small team.'
const events = [{ type: 'run.start', goal, runId: 'run-owner' }]
events.push({
  type: 'orchestrator.graph',
  version: 1,
  graph: ownerGraph,
  definition: ownerDefinition,
  thought: ownerGraph.thought,
  maxEdits: 8,
})
events.push({ type: 'pipeline.started', pipeline: 'orchestrator' })
const edgeId = (from, to) => ownerDefinition.edges.find((e) => e.from === from && e.to === to).id
const visit = (nodeId, n, from, text, extra = {}) => {
  events.push({ type: 'pipeline.node.started', nodeId, visit: n, from })
  events.push({ type: 'pipeline.node.finished', nodeId, visit: n, text, usage: usage(n), ...extra })
}
const edge = (from, to, n, fired) =>
  events.push({ type: 'pipeline.edge', from, to, edgeId: edgeId(from, to), visit: n, fired })
visit('collect', 1, [], 'Found 9 candidate apps with their prices and plans.')
edge('collect', 'pick', 1, true)
edge('collect', 'criteria', 1, true)
visit('pick', 1, ['collect'], 'Picked Notion, Obsidian and Bear.')
visit('criteria', 1, ['collect'], 'Criteria: sharing, offline use, price per seat, search.')
edge('pick', 'score', 1, true)
edge('criteria', 'score', 1, true)
const scores = [
  'Notion 8, Obsidian 7, Bear 6.',
  'Notion 8, Obsidian 8, Bear 6 - offline use weighed again.',
  'Notion 8, Obsidian 8, Bear 7 - with the price per seat.',
]
const reviews = [
  ['revise', 'Offline use is scored from one source only.'],
  ['revise', 'The price per seat is missing for Bear.'],
  ['approve', 'The scores are sourced and complete.'],
]
for (let n = 1; n <= 3; n++) {
  visit('score', n, n === 1 ? ['pick', 'criteria'] : ['review'], scores[n - 1])
  edge('score', 'review', n, true)
  const [routeTaken, reason] = reviews[n - 1]
  visit('review', n, ['score'], `REVIEW ${n}: ${reason}`, { route: routeTaken, reason })
  edge('review', 'score', n, routeTaken === 'revise')
  edge('review', 'assemble', n, routeTaken === 'approve')
}
const answer = 'Notion and Obsidian tie at 8; Bear follows at 7.'
visit('assemble', 1, ['review'], answer)
events.push({ type: 'pipeline.finished', runs: 10 })
events.push({ type: 'final', text: answer })
let state = createInitialAgentState()
events.forEach((event, i) => {
  state = agentStateReducer(state, { type: 'event', event, at: 1_700_000_000_000 + (i + 1) * 1000 })
})
const owner = { goal, events, graph: state.graph }

// ── write or check ────────────────────────────────────────────────────────────
// The TypeScript's answers as JSON (undefined → absent, as JSON.stringify writes it).
const files = new Map([
  ['test/generated/canvas_cases.json', JSON.stringify({ cases }) + '\n'],
  ['test/generated/graph_owner_run.json', JSON.stringify(owner, null, 1) + '\n'],
])
let stale = false
for (const [rel, text] of files) {
  const path = join(pkg, rel)
  if (CHECK) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
      console.error(`stale: ${rel} (run node tool/gen_canvas_fixtures.mjs)`)
      stale = true
    }
  } else {
    writeFileSync(path, text)
    console.log(`wrote ${rel}`)
  }
}
if (stale) process.exit(1)
