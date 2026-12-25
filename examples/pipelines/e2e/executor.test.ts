// The executor end to end, under `wrangler dev` with a scripted model: save versions, run one
// (a wave of two, a join, a route), its event stream, a node that fails and its retry (the nodes
// done before it do not run again; its tool call is not repeated), a cancel mid-node, and the
// operator token on the wire.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  nodeOf,
  nodeReply,
  stageOf,
  toolResults,
  type IChatRequest,
} from '../tests/helpers/script.ts'
import { api, readEvents, startExecutor, TOKEN, type IExecutor } from './harness.ts'

let ex: IExecutor
const asked: Record<string, number> = {}
let failWriter = true
let release: () => void = () => {}

// start -> left + right -> judge (routes) -> publish
const review = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'review',
  title: 'Review',
  entry: 'start',
  nodes: [
    { id: 'start', instructions: 'NODE=start', tools: ['word_count'] },
    { id: 'left', instructions: 'NODE=left' },
    { id: 'right', instructions: 'NODE=right' },
    {
      id: 'judge',
      instructions: 'NODE=judge',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'publish', instructions: 'NODE=publish' },
  ],
  edges: [
    { id: 'e1', from: 'start', to: 'left' },
    { id: 'e2', from: 'start', to: 'right' },
    { id: 'e3', from: 'left', to: 'judge' },
    { id: 'e4', from: 'right', to: 'judge' },
    { id: 'e5', from: 'judge', to: 'publish', when: { kind: 'route', label: 'approve' } },
  ],
}

// One node that uses a tool, then fails until the test lets it.
const flaky = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'flaky',
  entry: 'reader',
  nodes: [
    { id: 'reader', instructions: 'NODE=reader' },
    { id: 'writer', instructions: 'NODE=writer', tools: ['word_count'] },
  ],
  edges: [{ id: 'rw', from: 'reader', to: 'writer' }],
}

const slow = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'slow',
  entry: 'wait',
  nodes: [{ id: 'wait', instructions: 'NODE=wait' }],
  edges: [],
}

const script = (req: IChatRequest) => {
  const node = nodeOf(req) ?? '?'
  const stage = stageOf(req)
  const key = `${node}-${stage}`
  asked[key] = (asked[key] ?? 0) + 1
  if (node === 'writer' && stage === 'executor' && toolResults(req).length && failWriter) {
    return { status: 503 }
  }
  if (node === 'wait' && stage === 'executor') {
    return { text: 'late', after: new Promise<void>((r) => (release = r)) }
  }
  return nodeReply(req, {
    answer: `${node} says ok`,
    route: 'approve',
    ...(node === 'start' || node === 'writer'
      ? { tool: { name: 'word_count', args: { text: 'a b c' } } }
      : {}),
  })
}

before(async () => {
  ex = await startExecutor(script, { NODE_MAX_ATTEMPTS: '1' })
})
after(async () => {
  release()
  await ex?.stop()
})

test('the operator token is required on the wire', async () => {
  const res = await fetch(`${ex.base}/v1/pipelines`)
  assert.equal(res.status, 401)
  const bad = await fetch(`${ex.base}/v1/pipelines`, { headers: { authorization: 'Bearer nope' } })
  assert.equal(bad.status, 401)
  const ok = await fetch(`${ex.base}/v1/pipelines`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  })
  assert.equal(ok.status, 200)
})

test('save, run: a wave, a join, a route; the events stream; the run index', async () => {
  const a = api(ex.base)
  assert.equal((await a.post('/v1/pipelines', review)).body.version, 1)
  assert.equal((await a.post('/v1/pipelines', { ...review, title: 'Review v2' })).body.version, 2)
  // The versions' listing: read by the database itself (the catalog's JSON functions, on the
  // object's own SQLite).
  const summary = await fetch(`${ex.base}/v1/pipelines/review`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  }).then((r) => r.json() as Promise<{ versions: { title: string; nodes: number }[] }>)
  assert.deepEqual(
    summary.versions.map((v) => [v.title, v.nodes]),
    [
      ['Review v2', 5],
      ['Review', 5],
    ],
  )
  assert.equal(
    (
      await fetch(`${ex.base}/v1/pipelines/review/versions/latest`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      })
    ).status,
    200,
  )
  const started = await a.post('/v1/pipelines/review/versions/2/runs', { input: 'check this text' })
  assert.equal(started.status, 201, JSON.stringify(started.body))
  const runId = started.body.run.runId as string
  const view = await a.run(runId, (v) => ['done', 'failed'].includes(v.run.status))
  assert.equal(view.run.status, 'done', JSON.stringify(view.run))
  assert.equal(view.run.text, 'publish says ok')
  assert.deepEqual(view.visits.map((v: { nodeId: string }) => v.nodeId).sort(), [
    'judge',
    'left',
    'publish',
    'right',
    'start',
  ])
  assert.equal(view.visits.find((v: { nodeId: string }) => v.nodeId === 'judge').route, 'approve')
  const events = await readEvents(ex.base, runId)
  const types = events.map((e) => e.type)
  assert.equal(types[0], 'run.created')
  assert.equal(types.at(-1), 'run.finished')
  assert.equal(types.filter((t) => t === 'pipeline.node.finished').length, 5)
  assert.ok(events.some((e) => e.nodeId === 'start' && e.type === 'step.tool-call'))
  // Frames are numbered: a reader resumes from its last id.
  const seqs = events.map((e) => e.seq as number)
  assert.deepEqual(
    seqs,
    [...seqs].sort((x, y) => x - y),
  )
  const tail = await readEvents(ex.base, runId, seqs.at(-3))
  assert.equal(tail.length, 2)
  const listed = await a.get('/v1/runs?pipeline=review')
  assert.equal(listed.body.runs[0].runId, runId)
})

test('a node fails; the retry runs only it, resumed from its journal', async () => {
  const a = api(ex.base)
  await a.post('/v1/pipelines', flaky)
  const runId = (await a.post('/v1/pipelines/flaky/versions/1/runs', { input: 'go' })).body.run
    .runId as string
  const failed = await a.run(runId, (v) => v.run.status === 'failed')
  assert.deepEqual(failed.run.failedNode, { nodeId: 'writer', visit: 1 })
  const readerPlans = asked['reader-planner']
  const writerPlans = asked['writer-planner']
  const toolsBefore = ex.model.requests.filter(
    (q) => nodeOf(q) === 'writer' && toolResults(q).length,
  ).length
  failWriter = false
  const retried = await a.post(`/v1/runs/${runId}/nodes/writer/retry`)
  assert.equal(retried.status, 202)
  const done = await a.run(runId, (v) => v.run.status === 'done')
  assert.equal(done.run.attempt, 2)
  assert.equal(asked['reader-planner'], readerPlans, 'the reader is not run again')
  assert.equal(asked['writer-planner'], writerPlans, 'the writer resumes: its plan is journaled')
  assert.ok(
    ex.model.requests.filter((q) => nodeOf(q) === 'writer' && toolResults(q).length).length >
      toolsBefore,
  )
  const events = await readEvents(ex.base, runId)
  assert.ok(events.some((e) => e.type === 'run.retried' && e.nodeId === 'writer'))
  assert.equal(events.filter((e) => e.type === 'pipeline.started').length, 1)
})

test('cancel while a node runs: the run ends cancelled', async () => {
  const a = api(ex.base)
  await a.post('/v1/pipelines', slow)
  const runId = (await a.post('/v1/pipelines/slow/versions/1/runs', { input: 'go' })).body.run
    .runId as string
  await a.run(runId, (v) => v.visits.some((x: { status: string }) => x.status === 'running'))
  const c = await a.post(`/v1/runs/${runId}/cancel`)
  assert.equal(c.status, 202)
  const end = await a.run(runId, (v) => v.run.status === 'cancelled')
  assert.equal(end.visits[0].status, 'stopped')
  release()
})

test('a run refused while a secret it names cannot resolve', async () => {
  const a = api(ex.base)
  await a.post('/v1/pipelines', {
    ...slow,
    name: 'secretive',
    nodes: [{ id: 'wait', secrets: ['GITHUB_TOKEN'] }],
  })
  const r = await a.post('/v1/pipelines/secretive/versions/1/runs', { input: 'go' })
  assert.equal(r.status, 422)
  assert.equal(r.body.error.code, 'unresolved_reference')
})
