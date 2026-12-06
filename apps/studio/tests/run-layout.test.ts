// A run's graph on a phone: the drawing's columns stacked as rows (display only), and the box the
// canvas takes from it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_WIDTH, stackForNarrow } from '../src/run-layout.ts'

const node = (id: string, x: number, y: number, routes = 0) => ({
  id,
  position: { x, y },
  ...(routes ? { routes: Array.from({ length: routes }, (_, i) => ({ label: `r${i}` })) } : {}),
})

test('a chain drawn left to right is stacked top to bottom, one card wide', () => {
  const def = {
    entry: 'a',
    nodes: [node('c', 560, 0), node('a', 0, 0), node('b', 280, 0, 2)],
    edges: [],
  } as never
  const s = stackForNarrow(def)
  const at = Object.fromEntries(s.definition.nodes.map((n) => [n.id, n.position]))
  assert.equal(at.a!.x, 0)
  assert.equal(at.b!.x, 0)
  assert.equal(at.c!.x, 0)
  assert.ok(at.a!.y < at.b!.y && at.b!.y < at.c!.y)
  // The row of a card with routes is taller than a plain one.
  assert.ok(at.c!.y - at.b!.y > at.b!.y - at.a!.y)
  assert.equal(s.definition.nodes.map((n) => n.id).join(), 'c,a,b', 'order and ids kept')
  assert.ok(s.height > s.width, 'taller than wide')
  assert.ok(s.width < 2 * CARD_WIDTH)
})

test('a column of parallel nodes becomes one row, side by side in their order', () => {
  const def = {
    entry: 's',
    nodes: [node('s', 0, 100), node('lo', 300, 200), node('hi', 310, 0), node('j', 600, 100)],
    edges: [],
  } as never
  const s = stackForNarrow(def)
  const at = Object.fromEntries(s.definition.nodes.map((n) => [n.id, n.position]))
  assert.equal(at.hi!.y, at.lo!.y)
  assert.ok(at.hi!.x < at.lo!.x)
  assert.ok(at.s!.y < at.hi!.y && at.hi!.y < at.j!.y)
  assert.ok(s.width > 2 * CARD_WIDTH)
})

test('the stored definition is not changed', () => {
  const def = { entry: 'a', nodes: [node('a', 500, 70)], edges: [] } as never
  stackForNarrow(def)
  assert.deepEqual((def as { nodes: { position: unknown }[] }).nodes[0]!.position, {
    x: 500,
    y: 70,
  })
})
