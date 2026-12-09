// Studio's addresses (src/routes.ts): what a path names, and the path of what is shown. A path
// comes from anyone (a link, a bookmark, a hand-typed address): only a lower-case UUID is an id,
// only a whole number from 1 a version - everything else is `unknown`, nothing read. Each guard
// here was mutation-checked (the PR lists them).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_PATH_CHARS,
  MAX_VERSION,
  isPipelineId,
  parseStudioPath,
  pipelineUrl,
  studioPath,
  type StudioRoute,
} from '../src/routes.ts'

const ID = '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098'

test('the shapes: the Studio, a pipeline, a version, an import', () => {
  assert.deepEqual(parseStudioPath('/studio/'), { kind: 'home' })
  assert.deepEqual(parseStudioPath('/studio'), { kind: 'home' })
  assert.deepEqual(parseStudioPath('/studio/index.html'), { kind: 'home' })
  assert.deepEqual(parseStudioPath(`/studio/pipeline/${ID}`), { kind: 'pipeline', id: ID })
  assert.deepEqual(parseStudioPath(`/studio/pipeline/${ID}/v/1`), {
    kind: 'pipeline',
    id: ID,
    version: 1,
  })
  assert.deepEqual(parseStudioPath(`/studio/pipeline/${ID}/v/42`), {
    kind: 'pipeline',
    id: ID,
    version: 42,
  })
  assert.deepEqual(parseStudioPath(`/studio/import/${ID}`), { kind: 'import', id: ID })
})

test('built and read back: each route is its own path', () => {
  const routes: StudioRoute[] = [
    { kind: 'home' },
    { kind: 'pipeline', id: ID },
    { kind: 'pipeline', id: ID, version: 7 },
    { kind: 'import', id: ID },
  ]
  for (const r of routes) assert.deepEqual(parseStudioPath(studioPath(r)), r)
  assert.equal(studioPath({ kind: 'pipeline', id: ID, version: 3 }), `/studio/pipeline/${ID}/v/3`)
  assert.equal(studioPath({ kind: 'unknown' }), '/studio/')
  assert.equal(
    pipelineUrl('https://agent.dudko.dev', ID, 2),
    `https://agent.dudko.dev/studio/pipeline/${ID}/v/2`,
  )
  // Another base (a preview under another path).
  assert.equal(studioPath({ kind: 'import', id: ID }, '/x/'), `/x/import/${ID}`)
  assert.deepEqual(parseStudioPath(`/x/pipeline/${ID}`, '/x/'), { kind: 'pipeline', id: ID })
  assert.deepEqual(parseStudioPath(`/studio/pipeline/${ID}`, '/x/'), { kind: 'unknown' })
})

test('guard: an id is a lower-case UUID - anything else names nothing', () => {
  assert.equal(isPipelineId(ID), true)
  for (const bad of [
    ID.toUpperCase(),
    ID.replaceAll('-', ''),
    `${ID}0`,
    ID.slice(1),
    'graph-v1',
    '..',
    '.',
    '%2e%2e',
    '<script>alert(1)</script>',
    "'onload=alert(1)",
    '',
    undefined,
    null,
    1,
  ] as unknown[])
    assert.equal(isPipelineId(bad), false, String(bad))
})

test('guard: hostile paths are unknown - traversal, encoded slashes, scripts, extra parts', () => {
  for (const path of [
    '/studio/pipeline/',
    '/studio/pipeline',
    `/studio/pipeline/${ID}/`,
    `/studio/pipeline/${ID}/v/`,
    `/studio/pipeline/${ID}/v`,
    `/studio/pipeline/${ID}/v/0`,
    `/studio/pipeline/${ID}/v/-1`,
    `/studio/pipeline/${ID}/v/01`,
    `/studio/pipeline/${ID}/v/1.5`,
    `/studio/pipeline/${ID}/v/1e3`,
    `/studio/pipeline/${ID}/v/${'9'.repeat(10)}`,
    `/studio/pipeline/${ID}/v/1/x`,
    `/studio/pipeline/${ID}/x/1`,
    `/studio/pipeline/${ID}%2Fv%2F1`,
    `/studio/pipeline/${ID.toUpperCase()}`,
    `/studio/pipeline/..%2F${ID}`,
    `/studio/pipeline/../${ID}`,
    `/studio/pipeline/%3Cscript%3E`,
    '/studio/pipeline/<script>alert(1)</script>',
    `/studio/import/${ID}/v/1`,
    `/studio/import/${ID}/`,
    '/studio/import/graph-v1',
    `/studio/Pipeline/${ID}`,
    `/studio/pipelines/${ID}`,
    `/studio//pipeline/${ID}`,
    `/studio/assets/${ID}`,
    `/studio/foo`,
    `/app/chat/${ID}`,
    `/studioX/pipeline/${ID}`,
    `//evil.example/studio/pipeline/${ID}`,
  ])
    assert.deepEqual(parseStudioPath(path), { kind: 'unknown' }, path)
})

test('guard: an overlong path is not parsed at all', () => {
  const long = `/studio/pipeline/${ID}/v/1${'/'.repeat(MAX_PATH_CHARS)}`
  assert.deepEqual(parseStudioPath(long), { kind: 'unknown' })
  assert.deepEqual(parseStudioPath(`/studio/${'a'.repeat(MAX_PATH_CHARS)}`), { kind: 'unknown' })
})

test('guard: a path is only ever built from an id and a version that pass', () => {
  assert.equal(studioPath({ kind: 'pipeline', id: '../x' }), '/studio/')
  assert.equal(studioPath({ kind: 'import', id: '<b>' }), '/studio/')
  assert.equal(studioPath({ kind: 'pipeline', id: ID, version: 0 }), `/studio/pipeline/${ID}`)
  assert.equal(studioPath({ kind: 'pipeline', id: ID, version: 1.5 }), `/studio/pipeline/${ID}`)
  assert.equal(
    studioPath({ kind: 'pipeline', id: ID, version: MAX_VERSION + 1 }),
    `/studio/pipeline/${ID}`,
  )
  assert.equal(
    studioPath({ kind: 'pipeline', id: ID, version: MAX_VERSION }),
    `/studio/pipeline/${ID}/v/${MAX_VERSION}`,
  )
})
