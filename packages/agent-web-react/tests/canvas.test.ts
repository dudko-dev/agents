import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Canvas, CanvasPort } from '../dist/pipeline.js'

// ── The component, rendered to markup ────────────────────────────────────────

const render = (props: Partial<Parameters<typeof Canvas>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(Canvas, {
      nodes: [
        { id: 'a', x: 0, y: 0, label: 'Writer', description: 'running.' },
        { id: 'b', x: 300, y: 0, label: 'Reviewer' },
      ],
      edges: [{ id: 'e0', from: 'a', to: 'b', label: 'approved' }],
      renderNode: (node) => createElement('div', { className: 'card' }, node.label),
      ...props,
    }),
  )

test('a screen reader hears each node, its state, what it connects to, and each edge', () => {
  const out = render()
  assert.match(out, /role="application"[^>]*aria-label="Canvas"/)
  assert.match(out, /aria-roledescription="node"[^>]*aria-label="Writer"/)
  assert.match(out, /running\. Connects to: Reviewer \(approved\)\./)
  assert.match(out, /Receives from: Writer\./)
  assert.match(out, /aria-label="Connection from Writer to Reviewer: approved"/)
  assert.match(out, /aria-label="Connect Writer to another node"/)
  // Nodes and edges are in the tab order, a node before the edges that leave it.
  assert.ok(
    out.indexOf('data-awr-node="a"') <
      out.indexOf('<button type="button" class="awr-canvas__edge-handle'),
  )
  assert.ok(out.indexOf('awr-canvas__edge-handle') < out.indexOf('data-awr-node="b"'))
  assert.match(out, /Tab moves between nodes/)
})

test('the canvas takes its strings from `labels`, shows selection, and can hide its controls', () => {
  const out = render({
    labels: { canvas: 'Схема', zoomIn: 'Ближе', edge: (from, to) => `${from} → ${to}` },
    selection: { kind: 'edge', id: 'e0' },
  })
  assert.match(out, /aria-label="Схема"/)
  assert.match(out, /aria-label="Ближе"/)
  assert.match(out, /aria-label="Writer → Reviewer"/)
  assert.match(out, /awr-canvas__edge--selected/)
  assert.match(out, /aria-pressed="true"/)
  assert.match(out, /awr-canvas__controls/)
  assert.doesNotMatch(render({ showControls: false }), /awr-canvas__controls/)
  assert.match(render({ selection: { kind: 'node', id: 'b' } }), /awr-canvas__node--selected/)
})

test('a node with declared ports draws only the ports its renderer places', () => {
  const out = render({
    nodes: [
      {
        id: 'a',
        x: 0,
        y: 0,
        label: 'Reviewer',
        ports: [{ id: 'out' }, { id: 'route:approved', label: 'approved' }],
      },
      { id: 'b', x: 300, y: 0, label: 'Publisher' },
    ],
    edges: [{ id: 'e0', from: 'a', to: 'b', fromPort: 'route:approved' }],
    renderNode: (node) =>
      node.id === 'a'
        ? createElement(CanvasPort, { id: 'route:approved', label: 'approved' })
        : createElement('span', null, node.label),
  })
  assert.match(
    out,
    /data-awr-port="route:approved"[^>]*aria-label="Connect Reviewer \(approved\) to another node"/,
  )
  assert.equal(out.match(/data-awr-port=/g)?.length, 2, 'one placed port, one default on the other')
  const locked = render({ readOnly: true })
  assert.equal(
    locked.match(/data-awr-port="[^"]*"[^>]*disabled=""/g)?.length,
    locked.match(/data-awr-port=/g)?.length,
    'read-only: no port can start a connection',
  )
})

test('the React canvas imports React, its maths and strings (@dudko.dev/agent-web-ui/canvas) and its own files only', () => {
  const dir = new URL('../src/canvas/', import.meta.url)
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    for (const [, target] of source.matchAll(/from\s+'([^']+)'/g)) {
      assert.ok(
        target === 'react' ||
          target === '@dudko.dev/agent-web-ui/canvas' ||
          target.startsWith('./'),
        `src/canvas/${file} imports ${target}: the canvas must stay liftable into its own package`,
      )
    }
  }
})
