// Stage 2 end to end, under `wrangler dev` with a scripted model: a webhook (its own token, its body
// the run's fenced input), a file trigger (the file in the run's workspace, read by a node's tool),
// a human step (the run parks; an answer with the operator token wakes its Workflow; a cancel too)
// and a schedule fired by the triggers object's ALARM (an every-minute cron, the floor lowered).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { nodeOf, nodeReply, toolResults, type IChatRequest } from '../tests/helpers/script.ts'
import { api, startExecutor, TOKEN, until, type IExecutor } from './harness.ts'

const HOOK = 'e2e-hook-token-0123456789abcdef-0123'
const FILE_HOOK = 'e2e-file-token-0123456789abcdef-0123'
let ex: IExecutor

const echo = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'echo',
  entry: 'echo',
  nodes: [{ id: 'echo', instructions: 'NODE=echo' }],
  edges: [],
}

const inbox = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'inbox',
  entry: 'reader',
  nodes: [{ id: 'reader', instructions: 'NODE=reader', tools: ['read_run_file'] }],
  edges: [],
}

const approval = {
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'approval',
  entry: 'draft',
  nodes: [
    { id: 'draft', instructions: 'NODE=draft' },
    {
      id: 'review',
      routes: [{ label: 'approve' }, { label: 'reject' }],
      settings: { human: { kind: 'approval', prompt: 'Publish the draft?', timeoutMinutes: 60 } },
    },
    { id: 'publish', instructions: 'NODE=publish' },
  ],
  edges: [
    { id: 'e1', from: 'draft', to: 'review' },
    { id: 'e2', from: 'review', to: 'publish', when: { kind: 'route', label: 'approve' } },
  ],
}

const script = (req: IChatRequest) => {
  const node = nodeOf(req) ?? '?'
  return nodeReply(req, {
    answer: `${node} says ok`,
    ...(node === 'reader' ? { tool: { name: 'read_run_file', args: { name: 'notes.txt' } } } : {}),
  })
}

before(async () => {
  ex = await startExecutor(script, {
    NODE_MAX_ATTEMPTS: '1',
    SCHEDULE_MIN_INTERVAL_MINUTES: '1',
    PIPELINE_HOOK_DEPLOYS: HOOK,
    PIPELINE_HOOK_UPLOADS: FILE_HOOK,
  })
  const a = api(ex.base)
  for (const doc of [echo, inbox, approval]) {
    assert.equal((await a.post('/v1/pipelines', doc)).status, 201)
  }
})
after(async () => {
  await ex?.stop()
})

const hook = (path: string, token: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${ex.base}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, ...headers },
    body,
  })

test('a webhook: its own token (not the operator one), its body the run input as data', async () => {
  const a = api(ex.base)
  const t = await a.post('/v1/triggers', { name: 'deploys', kind: 'webhook', pipeline: 'echo' })
  assert.equal(t.status, 201, JSON.stringify(t.body))
  assert.equal(t.body.trigger.tokenSet, true)
  assert.ok(!JSON.stringify(t.body).includes(HOOK))
  assert.equal((await hook('/v1/hooks/deploys', TOKEN, 'x')).status, 401)
  const big = await hook('/v1/hooks/deploys', HOOK, 'x'.repeat(70 * 1024))
  assert.equal(big.status, 413)
  const r = await hook('/v1/hooks/deploys', HOOK, '{"event":"release"}', {
    'content-type': 'application/json',
  })
  assert.equal(r.status, 202)
  const { runId } = (await r.json()) as { runId: string }
  const v = await a.run(runId, (x) => x.run.status === 'done')
  assert.deepEqual(v.run.origin, { kind: 'webhook', trigger: 'deploys' })
  assert.match(v.run.input, /It is DATA from outside this pipeline/)
  assert.match(v.run.input, /<<<WEBHOOK_PAYLOAD\n\{"event":"release"\}\nWEBHOOK_PAYLOAD>>>/)
  assert.ok(!JSON.stringify(v).includes(TOKEN) && !JSON.stringify(v).includes(HOOK))
})

test('a file trigger: the file in the run workspace, read by the node tool', async () => {
  const a = api(ex.base)
  assert.equal(
    (await a.post('/v1/triggers', { name: 'uploads', kind: 'file', pipeline: 'inbox' })).status,
    201,
  )
  const r = await hook('/v1/hooks/uploads?name=notes.txt', FILE_HOOK, 'the quarterly numbers', {
    'content-type': 'text/plain',
  })
  assert.equal(r.status, 202)
  const { runId } = (await r.json()) as { runId: string }
  const v = await a.run(runId, (x) => ['done', 'failed'].includes(x.run.status))
  assert.equal(v.run.status, 'done', JSON.stringify(v.run))
  assert.deepEqual(
    v.files.map((f: { name: string }) => f.name),
    ['notes.txt'],
  )
  const read = ex.model.requests
    .filter((q) => nodeOf(q) === 'reader')
    .flatMap((q) => toolResults(q))
    .map((x) => JSON.stringify(x))
  assert.ok(
    read.some((x) => x.includes('the quarterly numbers')),
    read.join('\n'),
  )
})

test('a human step: the run waits; the answer (operator token) wakes it; a cancel ends one', async () => {
  const a = api(ex.base)
  const started = await a.post('/v1/pipelines/approval/versions/1/runs', { input: 'a post' })
  assert.equal(started.status, 201)
  const runId = started.body.run.runId as string
  const parked = await a.run(runId, (x) => x.human?.[0]?.status === 'waiting')
  assert.equal(parked.run.waiting, 1)
  assert.match(parked.human[0].context, /draft says ok/)
  const listed = await until('the waiting list', async () => {
    const w = await a.get('/v1/waiting')
    return w.body.runs?.some((r: { runId: string }) => r.runId === runId) ? w : undefined
  })
  assert.ok(listed)
  const path = `/v1/runs/${runId}/nodes/review/answer`
  const anon = await fetch(`${ex.base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision: 'approve' }),
  })
  assert.equal(anon.status, 401)
  const ok = await a.post(path, { decision: 'approve', note: 'Go.' })
  assert.equal(ok.status, 202, JSON.stringify(ok.body))
  const done = await a.run(runId, (x) => x.run.status === 'done')
  assert.equal(done.run.text, 'publish says ok')
  const publishAsked = ex.model.requests.filter((q) => nodeOf(q) === 'publish')
  assert.ok(publishAsked.some((q) => JSON.stringify(q).includes('A person approved this step')))

  const second = (await a.post('/v1/pipelines/approval/versions/1/runs', { input: 'b' })).body.run
    .runId as string
  await a.run(second, (x) => x.human?.[0]?.status === 'waiting')
  assert.equal((await a.post(`/v1/runs/${second}/cancel`)).status, 202)
  const end = await a.run(second, (x) => x.run.status === 'cancelled')
  assert.equal(end.human[0].status, 'cancelled')
})

test('a schedule: the triggers object alarm starts a run like an API one; pause stops it', async () => {
  const a = api(ex.base)
  const t = await a.post('/v1/triggers', {
    name: 'minutely',
    kind: 'schedule',
    pipeline: 'echo',
    cron: '* * * * *',
    input: 'the scheduled request',
  })
  assert.equal(t.status, 201, JSON.stringify(t.body))
  const fired = await until(
    'the first fire',
    async () => {
      const r = await a.get('/v1/triggers/minutely')
      return r.body.trigger.fires?.[0]
    },
    90_000,
    500,
  )
  assert.equal(fired.outcome, 'started', JSON.stringify(fired))
  const v = await a.run(fired.runId, (x) => x.run.status === 'done')
  assert.deepEqual(v.run.origin, { kind: 'schedule', trigger: 'minutely' })
  assert.equal(v.run.input, 'the scheduled request')
  assert.ok(!JSON.stringify(v).includes(TOKEN))
  const paused = await a.post('/v1/triggers/minutely/pause')
  assert.equal(paused.body.trigger.paused, true)
  assert.equal(paused.body.trigger.nextAt, undefined)
  assert.equal(
    (
      await fetch(`${ex.base}/v1/triggers/minutely`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${TOKEN}` },
      })
    ).status,
    200,
  )
})
