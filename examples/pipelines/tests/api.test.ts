// The HTTP API: every route behind the operator token, CORS for exact origins only, a definition
// checked three ways before it is stored (a secret VALUE refused), versions, a run refused while a
// name does not resolve, the run's lifecycle (start, view, events, cancel, retry), the listings.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  fake,
  fullDocument,
  minimalDocument,
} from '../../../packages/agent-web-ui/tests/fixtures/pipeline-documents.ts'
import { CatalogCore } from '../src/catalog.ts'
import { ORIGIN, TOKEN, testApi } from './helpers/api.ts'
import { memoryStorage } from './helpers/sqlite.ts'

// A runnable document: no secrets, known tools.
const doc = (o: Record<string, unknown> = {}) => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'review',
  title: 'Review',
  entry: 'a',
  nodes: [
    { id: 'a', instructions: 'NODE=a', tools: ['word_count'] },
    { id: 'b', instructions: 'NODE=b' },
  ],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
  ...o,
})

const ROUTES: [string, string, unknown?][] = [
  ['GET', '/v1/health'],
  ['GET', '/v1/schema'],
  ['GET', '/v1/capabilities'],
  ['GET', '/v1/pipelines'],
  ['POST', '/v1/pipelines', doc()],
  ['GET', '/v1/pipelines/review'],
  ['GET', '/v1/pipelines/review/versions/1'],
  ['POST', '/v1/pipelines/review/versions/1/runs', { input: 'x' }],
  ['GET', '/v1/runs'],
  ['GET', '/v1/runs/00000000-0000-4000-8000-000000000001'],
  ['GET', '/v1/runs/00000000-0000-4000-8000-000000000001/events'],
  ['POST', '/v1/runs/00000000-0000-4000-8000-000000000001/cancel'],
  ['POST', '/v1/runs/00000000-0000-4000-8000-000000000001/nodes/a/retry'],
  ['GET', '/v1/nope'],
]

test('guard: every route needs the operator token (none, a wrong one, a near miss: 401)', async () => {
  const api = testApi()
  for (const [method, path, body] of ROUTES) {
    for (const token of [null, 'wrong-token-0123456789abcdef', `${TOKEN}x`, TOKEN.slice(0, -1)]) {
      const r = await api.json(path, { method, token, ...(body ? { body } : {}) })
      assert.equal(r.status, 401, `${method} ${path} with ${token}`)
      assert.equal(r.body.error.code, 'unauthorized')
    }
  }
  // Nothing was stored or started by a refused request.
  assert.deepEqual(api.catalog.list(), [])
  assert.deepEqual(api.started, [])
})

test('the token works; a second token (rotation) too; the scheme is Bearer only', async () => {
  const api = testApi({ env: { OPERATOR_TOKENS: `${TOKEN},second-token-0123456789abcdef` } })
  assert.equal((await api.json('/v1/health')).status, 200)
  assert.equal(
    (await api.json('/v1/health', { token: 'second-token-0123456789abcdef' })).status,
    200,
  )
  const basic = await api.fetch('/v1/health', {
    token: null,
    headers: { authorization: `Basic ${TOKEN}` },
  })
  assert.equal(basic.status, 401)
})

test('guard: CORS answers exact origins only; another origin is refused outright', async () => {
  const api = testApi()
  const pre = await api.fetch('/v1/pipelines', { method: 'OPTIONS', token: null, origin: ORIGIN })
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN)
  assert.match(pre.headers.get('access-control-allow-headers')!, /authorization/)
  const ok = await api.fetch('/v1/health', { origin: ORIGIN })
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN)
  assert.equal(ok.headers.get('access-control-allow-credentials'), null)
  for (const origin of [
    'http://localhost:5176',
    'https://evil.example',
    'null',
    `${ORIGIN}.evil`,
  ]) {
    const r = await api.fetch('/v1/health', { origin })
    assert.equal(r.status, 403, origin)
    assert.equal(r.headers.get('access-control-allow-origin'), null)
    const p = await api.fetch('/v1/health', { method: 'OPTIONS', token: null, origin })
    assert.equal(p.status, 403)
  }
})

test('guard: the config refuses a wildcard origin, a placeholder or short token (503, no detail)', async () => {
  for (const env of [
    { CORS_ORIGINS: '*' },
    { CORS_ORIGINS: 'http://example.com' },
    { CORS_ORIGINS: 'https://a.example/path' },
    { OPERATOR_TOKENS: 'short' },
    { OPERATOR_TOKENS: 'change-me-to-a-long-random-token' },
    { OPERATOR_TOKENS: '' },
  ]) {
    const api = testApi({ env })
    const r = await api.json('/v1/health')
    assert.equal(r.status, 503, JSON.stringify(env))
    assert.equal(r.body.error.code, 'misconfigured')
    assert.doesNotMatch(JSON.stringify(r.body), /OPERATOR|CORS/)
  }
})

test('save: versions of a name; the document back as it was saved', async () => {
  const api = testApi()
  const a = await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  assert.equal(a.status, 201)
  assert.deepEqual([a.body.name, a.body.version, a.body.warnings], ['review', 1, []])
  const b = await api.json('/v1/pipelines', { method: 'POST', body: doc({ title: 'Review 2' }) })
  assert.equal(b.body.version, 2)
  const p = await api.json('/v1/pipelines/review')
  assert.equal(p.body.latestVersion, 2)
  assert.deepEqual(
    p.body.versions.map((v: { version: number }) => v.version),
    [2, 1],
  )
  const v1 = await api.json('/v1/pipelines/review/versions/1')
  assert.deepEqual(v1.body.document, doc())
  const latest = await api.json('/v1/pipelines/review/versions/latest')
  assert.equal(latest.body.version, 2)
  assert.equal((await api.json('/v1/pipelines/review/versions/3')).status, 404)
  assert.equal((await api.json('/v1/pipelines/nope')).status, 404)
  const list = await api.json('/v1/pipelines')
  assert.equal(list.body.pipelines.length, 1)
})

test('guard: a definition holding a secret VALUE is refused, and the value is not echoed or logged', async () => {
  const api = testApi()
  const key = fake.openai()
  for (const bad of [
    doc({ description: `key ${key}` }),
    doc({ nodes: [{ id: 'a', instructions: `use ${fake.github()}` }, { id: 'b' }] }),
    doc({ nodes: [{ id: 'a', settings: { apiKey: 'hunter2-hunter2' } }, { id: 'b' }] }),
  ]) {
    const r = await api.json('/v1/pipelines', { method: 'POST', body: bad })
    assert.equal(r.status, 422)
    assert.equal(r.body.error.code, 'invalid_definition')
    assert.ok(r.body.error.issues.some((i: { code: string }) => i.code === 'secret_value'))
    assert.doesNotMatch(JSON.stringify(r.body), /FAKEFAKE|ghp_f|hunter2/)
  }
  assert.deepEqual(api.catalog.list(), [])
  assert.doesNotMatch(api.logs.join('\n'), /FAKEFAKE|ghp_f|hunter2/)
})

test('save: shape, format and engine issues are 422 with JSON Pointers', async () => {
  const api = testApi()
  const bad = await api.json('/v1/pipelines', {
    method: 'POST',
    body: { ...doc(), entry: 'nobody' },
  })
  assert.equal(bad.status, 422)
  assert.deepEqual(bad.body.error.issues[0], {
    path: '/entry',
    code: 'unknown_node',
    message: 'there is no node "nobody"',
  })
  // The engine's own rule (two `otherwise` edges from one node), mapped to a path.
  const engine = await api.json('/v1/pipelines', {
    method: 'POST',
    body: doc({
      nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      edges: [
        { id: 'x', from: 'a', to: 'b', when: { kind: 'otherwise' } },
        { id: 'y', from: 'a', to: 'c', when: { kind: 'otherwise' } },
      ],
    }),
  })
  assert.equal(engine.status, 422)
  assert.match(engine.body.error.message, /engine/)
  assert.match(engine.body.error.issues[0].path, /^\/edges\/\d$/)
  assert.equal((await api.json('/v1/pipelines', { method: 'POST', body: [] })).status, 422)
  const notJson = await api.fetch('/v1/pipelines', {
    method: 'POST',
    body: '{',
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(notJson.status, 400)
  const big = await api.fetch('/v1/pipelines', {
    method: 'POST',
    body: JSON.stringify({ ...doc(), description: 'x'.repeat(600_000) }),
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(big.status, 413)
})

test('guard: a run is refused while a name does not resolve (no secrets store: any secret)', async () => {
  const api = testApi({ visit: () => ({ status: 'done', text: 'x' }) })
  // Saved with warnings: a definition is a design, it may name what this executor lacks.
  const withSecret = fullDocument()
  const saved = await api.json('/v1/pipelines', { method: 'POST', body: withSecret })
  assert.equal(saved.status, 201)
  assert.ok(saved.body.warnings.length >= 2)
  const run = await api.json('/v1/pipelines/review-loop/versions/1/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(run.status, 422)
  assert.equal(run.body.error.code, 'unresolved_reference')
  const paths = run.body.error.issues.map((i: { path: string }) => i.path)
  assert.ok(paths.includes('/nodes/1/secrets/0'))
  assert.ok(paths.includes('/nodes/1/settings/auth'))
  assert.deepEqual(api.started, [], 'nothing started')
  // An unknown tool and an unknown MCP server are refused the same way.
  await api.json('/v1/pipelines', {
    method: 'POST',
    body: doc({ nodes: [{ id: 'a', tools: ['nope'], mcpServers: ['other'] }, { id: 'b' }] }),
  })
  const r = await api.json('/v1/pipelines/review/versions/latest/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(r.status, 422)
  assert.deepEqual(
    r.body.error.issues.map((i: { path: string }) => i.path),
    ['/nodes/0/tools/0', '/nodes/0/mcpServers/0'],
  )
})

test('a run: started, viewed, its events, listed; the input is checked', async () => {
  const api = testApi({ visit: (n) => ({ status: 'done', text: `${n.id} ok` }) })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  for (const body of [{}, { input: '' }, { input: 5 }, { input: 'x'.repeat(100_001) }]) {
    assert.equal(
      (await api.json('/v1/pipelines/review/versions/1/runs', { method: 'POST', body })).status,
      400,
    )
  }
  const r = await api.json('/v1/pipelines/review/versions/1/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(r.status, 201)
  const runId = r.body.run.runId as string
  await Promise.all(api.attempts)
  const view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'done')
  assert.equal(view.body.run.text, 'b ok')
  assert.deepEqual(
    view.body.visits.map((v: { nodeId: string; status: string }) => `${v.nodeId}:${v.status}`),
    ['a:done', 'b:done'],
  )
  const listed = await api.json('/v1/runs?pipeline=review')
  assert.equal(listed.body.runs[0].runId, runId)
  assert.equal(listed.body.runs[0].status, 'done')
  assert.equal((await api.json('/v1/runs?pipeline=Bad Name')).status, 400)
  // The events, as SSE: every frame, then the stream ends (the run is over).
  const res = await api.fetch(`/v1/runs/${runId}/events`, { origin: ORIGIN })
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8')
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN)
  const text = await res.text()
  assert.match(text, /^id: 1\nevent: run.created\n/)
  assert.match(text, /event: pipeline.node.finished/)
  assert.match(text, /event: run.finished\ndata: \{[^\n]*"status":"done"/)
  // From a cursor: only what came after.
  const tail = await (
    await api.fetch(`/v1/runs/${runId}/events`, {
      headers: { 'last-event-id': String(view.body.lastSeq - 1) },
    })
  ).text()
  assert.equal(tail.match(/^id: /gm)?.length, 1)
  // An unknown run: 404, nothing made.
  assert.equal((await api.json('/v1/runs/00000000-0000-4000-8000-000000000099')).status, 404)
  assert.equal((await api.json('/v1/runs/not-a-uuid')).status, 404)
})

test('a failed run: retry the failed node (only it), the run ends done', async () => {
  let fail = true
  const api = testApi({
    visit: (n) => {
      if (n.id === 'b' && fail) throw new Error('down')
      return { status: 'done', text: `${n.id} ok` }
    },
  })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const runId = (
    await api.json('/v1/pipelines/review/versions/1/runs', {
      method: 'POST',
      body: { input: 'go' },
    })
  ).body.run.runId
  await Promise.all(api.attempts)
  let view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'failed')
  assert.deepEqual(view.body.run.failedNode, { nodeId: 'b', visit: 1 })
  const wrong = await api.json(`/v1/runs/${runId}/nodes/a/retry`, { method: 'POST' })
  assert.equal(wrong.status, 409)
  fail = false
  const retried = await api.json(`/v1/runs/${runId}/nodes/b/retry`, { method: 'POST' })
  assert.equal(retried.status, 202)
  assert.deepEqual(api.started, [`${runId}#1`, `${runId}#2`])
  await Promise.all(api.attempts)
  view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'done')
  assert.equal(
    view.body.visits.find((v: { nodeId: string }) => v.nodeId === 'a').attempts,
    1,
    'a ran once',
  )
  assert.equal((await api.json('/v1/runs')).body.runs[0].status, 'done')
})

test('cancel: a running run ends cancelled; an ended one answers 409', async () => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const api = testApi({
    visit: async (n) => {
      if (n.id === 'a') {
        await held
        return { status: 'stopped' }
      }
      return { status: 'done', text: 'x' }
    },
  })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const runId = (
    await api.json('/v1/pipelines/review/versions/1/runs', {
      method: 'POST',
      body: { input: 'go' },
    })
  ).body.run.runId
  for (let i = 0; i < 100 && (await api.json(`/v1/runs/${runId}`)).body.visits.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 5))
  }
  const c = await api.json(`/v1/runs/${runId}/cancel`, { method: 'POST' })
  assert.equal(c.status, 202)
  assert.equal(c.body.run.status, 'cancelling')
  release()
  await Promise.all(api.attempts)
  assert.equal((await api.json(`/v1/runs/${runId}`)).body.run.status, 'cancelled')
  assert.equal((await api.json(`/v1/runs/${runId}/cancel`, { method: 'POST' })).status, 409)
  assert.equal((await api.json(`/v1/runs/${runId}/nodes/a/retry`, { method: 'POST' })).status, 409)
})

const startRun = async (api: ReturnType<typeof testApi>) =>
  api.json('/v1/pipelines/review/versions/1/runs', { method: 'POST', body: { input: 'go' } })

test('guard: a run whose Workflow did not start ends failed, not queued (503, no detail)', async () => {
  const api = testApi({ failStart: () => true })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const res = await startRun(api)
  assert.equal(res.status, 503)
  assert.equal(res.body.error.code, 'start_failed')
  assert.doesNotMatch(JSON.stringify(res.body), /internal detail/)
  const runId = '00000000-0000-4000-8000-000000000001'
  const view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'failed')
  assert.equal(view.body.run.failedNode, undefined, 'nothing to retry: start a new run')
  assert.match(view.body.run.error, /could not be started/)
  assert.equal((await api.json('/v1/runs')).body.runs[0].status, 'failed')
  assert.ok(api.logs.some((l) => /ERROR run start failed .*internal detail/.test(l)))
  // A retry of it is refused (it did not fail at a node); a cancel ends it.
  assert.equal((await api.json(`/v1/runs/${runId}/nodes/a/retry`, { method: 'POST' })).status, 409)
})

test('guard: a retry whose Workflow did not start is failed again at its node, and retried later', async () => {
  let fail = true
  let failStart = false
  const api = testApi({
    failStart: (_, attempt) => failStart && attempt === 2,
    visit: (n) => {
      if (n.id === 'b' && fail) throw new Error('down')
      return { status: 'done', text: `${n.id} ok` }
    },
  })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const runId = (await startRun(api)).body.run.runId
  await Promise.all(api.attempts)
  fail = false
  failStart = true
  const r = await api.json(`/v1/runs/${runId}/nodes/b/retry`, { method: 'POST' })
  assert.equal(r.status, 503)
  let view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'failed')
  assert.deepEqual(view.body.run.failedNode, { nodeId: 'b', visit: 1 })
  assert.equal(view.body.visits.find((v: { nodeId: string }) => v.nodeId === 'b').status, 'failed')
  assert.equal((await api.json('/v1/runs')).body.runs[0].status, 'failed')
  failStart = false
  const again = await api.json(`/v1/runs/${runId}/nodes/b/retry`, { method: 'POST' })
  assert.equal(again.status, 202)
  assert.deepEqual(api.started, [`${runId}#1`, `${runId}#3`])
  await Promise.all(api.attempts)
  view = await api.json(`/v1/runs/${runId}`)
  assert.equal(view.body.run.status, 'done')
})

test('guard: a failing run index does not leave a run without its worker', async () => {
  const api = testApi({ failIndex: () => true })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const res = await startRun(api)
  assert.equal(res.status, 201)
  assert.deepEqual(api.started, [`${res.body.run.runId}#1`])
  assert.ok(api.logs.some((l) => l.startsWith('WARN run index failed')))
})

test('guard: a cancel of a run no worker took (queued, or a retry not yet loaded) ends it at once', async () => {
  // No visit script: the Workflow is "started" but never loads the run.
  const api = testApi()
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const runId = (await startRun(api)).body.run.runId
  const c = await api.json(`/v1/runs/${runId}/cancel`, { method: 'POST' })
  assert.equal(c.status, 202)
  assert.equal(c.body.run.status, 'cancelled')
  assert.equal((await api.json('/v1/runs')).body.runs[0].status, 'cancelled')
})

test('schema and capabilities: what an editor needs to know of this executor', async () => {
  const api = testApi()
  const s = await api.json('/v1/schema')
  assert.equal(s.body.$id, 'urn:dudko-dev:agent-pipeline:1')
  const c = await api.json('/v1/capabilities')
  assert.deepEqual(c.body.tools, ['word_count', 'utc_now', 'list_run_files', 'read_run_file'])
  assert.deepEqual(c.body.triggers, ['schedule', 'webhook', 'file'])
  assert.equal(c.body.humanStep, true)
  assert.deepEqual(c.body.mcpServers, ['docs'])
  assert.equal(c.body.secretsStore, true)
  assert.deepEqual(c.body.secrets, [])
  // The minimal fixture document is accepted as it is.
  assert.equal(
    (await api.json('/v1/pipelines', { method: 'POST', body: minimalDocument() })).status,
    201,
  )
})

test('catalog: a lookup by name reads its own rows only, and no document leaves the database', () => {
  const storage = memoryStorage()
  const read: object[] = []
  const exec = storage.sql.exec
  storage.sql.exec = <T>(query: string, ...bindings: Parameters<typeof exec>[1][]) => {
    const cursor = exec<T>(query, ...bindings)
    read.push(...(cursor.toArray() as object[]))
    return cursor
  }
  const catalog = new CatalogCore(storage, () => 7)
  const save = (o: Record<string, unknown>) => catalog.save(doc(o) as never)
  save({ title: undefined, nodes: [{ id: 'a' }] })
  save({ title: 'Second' })
  save({ name: 'other' })
  save({ name: 'third' })

  read.length = 0
  assert.equal(catalog.latestVersion('review'), 2)
  assert.equal(read.length, 1)
  read.length = 0
  const p = catalog.pipeline('review')!
  // Its own row and its two versions.
  assert.equal(read.length, 3)
  assert.ok(read.every((row) => !('document' in row)))
  assert.deepEqual(p.versions, [
    { version: 2, createdAt: 7, title: 'Second', nodes: 2 },
    { version: 1, createdAt: 7, nodes: 1 },
  ])
  assert.deepEqual([p.name, p.latestVersion, p.title], ['review', 2, 'Second'])
  assert.equal(catalog.pipeline('nope'), undefined)
  assert.equal(catalog.latestVersion('nope'), undefined)
})
