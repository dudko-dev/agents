// Every example the Studio offers is drawn cleanly: the canvas's router (`routeEdges` of the ui
// package) takes each graph as the editor draws it - the cards at their sizes, the route ports
// where the card puts them - and no edge may cross a card it does not connect, every loop back
// and row wrap is orthogonal, and no label sits on a card.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  estimateLabelSize,
  inputAnchor,
  routeEdges,
  routeHitsRect,
  type EdgeRoute,
  type Point,
  type RouteNode,
} from '@dudko.dev/agent-web-ui/canvas'
import { EXAMPLES } from '../src/examples.ts'

// The pipeline card as the editor draws it (measured in the built Studio): 240 wide, 70 high
// with one output in the middle of its right side; with routes, a row per port (each route, then
// "any") under the header, the ports on the card's right side.
const WIDTH = 240
const cardHeight = (ports: number) => (ports > 1 ? 77 + 26 * ports : 70)
const portY = (index: number, ports: number) => (ports > 1 ? 85 + 26 * index : 35)

interface Drawn {
  nodes: RouteNode[]
  routes: EdgeRoute[]
  edges: { id: string; from: string; to: string; label?: string }[]
}

const draw = (definition: (typeof EXAMPLES)[number]['definition']): Drawn => {
  const nodes = definition.nodes.map((n) => {
    const ports = n.routes?.length ? n.routes.length + 1 : 1
    return {
      id: n.id,
      x: n.position?.x ?? 0,
      y: n.position?.y ?? 0,
      width: WIDTH,
      height: cardHeight(ports),
      routes: (n.routes ?? []).map((r) => r.label),
    }
  })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const edges = definition.edges.map((e, i) => {
    const label =
      e.when?.kind === 'route'
        ? e.when.label
        : e.when?.kind === 'otherwise'
          ? 'otherwise'
          : e.when
            ? 'when'
            : undefined
    return { id: e.id ?? `e${i}`, from: e.from, to: e.to, label }
  })
  const routes = routeEdges(
    nodes,
    edges.map((e, i) => {
      const from = byId.get(e.from) as (typeof nodes)[number]
      const to = byId.get(e.to) as (typeof nodes)[number]
      const when = definition.edges[i].when
      const ports = from.routes.length ? from.routes.length + 1 : 1
      // A route edge leaves by its route's port; any other by "any", the last one.
      const index =
        when?.kind === 'route' && from.routes.includes(when.label)
          ? from.routes.indexOf(when.label)
          : ports - 1
      const start: Point = { x: from.x + from.width, y: from.y + portY(index, ports) }
      return {
        id: e.id,
        from: e.from,
        to: e.to,
        start,
        end: inputAnchor(to),
        label: estimateLabelSize(e.label),
      }
    }),
  )
  return { nodes, routes, edges }
}

const isOrthogonal = (route: EdgeRoute) =>
  route.points.every(
    (p, i) => i === 0 || p.x === route.points[i - 1].x || p.y === route.points[i - 1].y,
  )

for (const example of EXAMPLES) {
  test(`${example.id}: no edge crosses a card it does not connect`, () => {
    const { nodes, routes, edges } = draw(example.definition)
    routes.forEach((route, i) => {
      const edge = edges[i]
      for (const node of nodes) {
        if (node.id === edge.from || node.id === edge.to) continue
        assert.ok(
          !routeHitsRect(route, node),
          `${example.id}: ${edge.from} -> ${edge.to} crosses ${node.id}`,
        )
      }
    })
  })

  test(`${example.id}: loops back and row wraps are orthogonal; labels sit clear of the cards`, () => {
    const { nodes, routes, edges } = draw(example.definition)
    const byId = new Map(nodes.map((n) => [n.id, n]))
    routes.forEach((route, i) => {
      const edge = edges[i]
      const from = byId.get(edge.from) as RouteNode
      const to = byId.get(edge.to) as RouteNode
      if (to.x < from.x + from.width || edge.from === edge.to) {
        assert.equal(route.kind, 'orthogonal', `${example.id}: ${edge.from} -> ${edge.to}`)
        assert.ok(isOrthogonal(route), `${example.id}: ${edge.from} -> ${edge.to} turns square`)
      }
      const size = estimateLabelSize(edge.label)
      const box = {
        x: route.label.x - size.width / 2,
        y: route.label.y - size.height / 2,
        ...size,
      }
      for (const node of nodes) {
        const overlaps =
          box.x < node.x + node.width &&
          node.x < box.x + box.width &&
          box.y < node.y + node.height &&
          node.y < box.y + box.height
        assert.ok(!overlaps, `${example.id}: the label of ${edge.from} -> ${edge.to} on ${node.id}`)
      }
    })
  })
}

test('the website generator: the review and testing loops run through lanes of their own', () => {
  const site = EXAMPLES.find((e) => e.id === 'website') as (typeof EXAMPLES)[number]
  const { routes, edges } = draw(site.definition)
  const back = routes.filter((_, i) => ['e7', 'e8', 'e9', 'e3', 'e6'].includes(edges[i].id))
  assert.equal(back.length, 5)
  for (const r of back) assert.equal(r.kind, 'orthogonal')
  // No two lanes on top of each other: every horizontal run of one is apart from the others'
  // (but the runs out of a port and into an input, which edges of one input share).
  const runs = back.flatMap((r, k) =>
    r.points.slice(1).flatMap((p, i) => {
      const a = r.points[i]
      const inner = i > 0 && i < r.points.length - 2
      return inner && a.y === p.y && a.x !== p.x
        ? [{ k, y: p.y, x1: Math.min(a.x, p.x), x2: Math.max(a.x, p.x) }]
        : []
    }),
  )
  for (const a of runs) {
    for (const b of runs) {
      if (a.k >= b.k) continue
      const overlap = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
      if (overlap > 1) assert.ok(Math.abs(a.y - b.y) >= 10, `lanes ${a.k} and ${b.k} overlap`)
    }
  }
})
