// The executor mode's triggers and human steps: the words, the add form, the answer a form makes,
// and the client's calls (the operator token on each; the trigger's token never asked for).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createExecutorClient, type HumanView } from '../src/executor.ts'
import {
  answerOf,
  initialValues,
  onTimeoutText,
  originLabel,
  timeLeft,
  triggerDetail,
  triggerInitOf,
} from '../src/triggers-view.ts'

const step = (o: Partial<HumanView['spec']> = {}): HumanView => ({
  nodeId: 'review',
  visit: 1,
  status: 'waiting',
  spec: {
    kind: 'form',
    prompt: 'Fill it',
    fields: [],
    timeoutMinutes: 60,
    onTimeout: 'reject',
    ...o,
  },
  context: 'draft',
  askedAt: 0,
  deadline: 3_600_000,
})

test('who started a run, in words', () => {
  assert.equal(originLabel(undefined), 'by hand')
  assert.equal(originLabel({ kind: 'api' }), 'by hand')
  assert.equal(originLabel({ kind: 'schedule', trigger: 'nightly' }), 'schedule nightly')
  assert.equal(originLabel({ kind: 'webhook', trigger: 'deploys' }), 'webhook deploys')
  assert.equal(originLabel({ kind: 'file', trigger: 'uploads' }), 'file uploads')
})

test('a trigger line: a schedule its cron; a hook its path and its secret NAME', () => {
  const base = { pipeline: 'p', version: 'latest' as const, paused: false, createdAt: 0 }
  assert.match(
    triggerDetail({ ...base, name: 's', kind: 'schedule', cron: '0 6 * * *' }),
    /^0 6 \* \* \* \(UTC\) · no next slot/,
  )
  assert.match(
    triggerDetail({ ...base, name: 's', kind: 'schedule', cron: '0 6 * * *', paused: true }),
    /paused/,
  )
  assert.equal(
    triggerDetail({
      ...base,
      name: 'd',
      kind: 'webhook',
      path: '/v1/hooks/d',
      secret: 'PIPELINE_HOOK_D',
      tokenSet: false,
    }),
    'POST /v1/hooks/d · no token yet: set the Worker secret PIPELINE_HOOK_D',
  )
  assert.match(
    triggerDetail({
      ...base,
      name: 'd',
      kind: 'file',
      path: '/v1/hooks/d',
      secret: 'PIPELINE_HOOK_D',
      tokenSet: true,
    }),
    /token: secret PIPELINE_HOOK_D/,
  )
})

test('the add form: a name, a cron of five fields and a request for a schedule', () => {
  const f = {
    name: 'nightly',
    kind: 'schedule' as const,
    pipeline: 'p',
    cron: '0 6 * * *',
    input: 'go',
  }
  const ok = triggerInitOf(f)
  assert.ok(ok.ok)
  assert.deepEqual(ok.init, {
    name: 'nightly',
    kind: 'schedule',
    pipeline: 'p',
    version: 'latest',
    cron: '0 6 * * *',
    input: 'go',
  })
  assert.equal(triggerInitOf({ ...f, name: 'Night ly' }).ok, false)
  assert.equal(triggerInitOf({ ...f, cron: '0 6 * *' }).ok, false)
  assert.equal(triggerInitOf({ ...f, input: ' ' }).ok, false)
  const hook = triggerInitOf({ ...f, kind: 'webhook', cron: '', input: '' })
  assert.ok(hook.ok)
  assert.deepEqual(hook.init, {
    name: 'nightly',
    kind: 'webhook',
    pipeline: 'p',
    version: 'latest',
  })
})

test('a form: its first values, and the answer typed as the step asks', () => {
  const h = step({
    fields: [
      { id: 'title', label: 'Title', type: 'text', required: true },
      { id: 'n', label: 'N', type: 'number' },
      { id: 'ch', label: 'Channel', type: 'select', options: ['blog', 'news'] },
      { id: 'urgent', label: 'Urgent', type: 'checkbox', default: true },
    ],
  })
  const v = initialValues(h.spec.fields)
  assert.deepEqual(v, { title: '', n: '', ch: 'blog', urgent: true })
  assert.deepEqual(answerOf(h, 'approve', '', v), { ok: false, problem: 'Title is required.' })
  // Rejecting needs no required field.
  assert.deepEqual(answerOf(h, 'reject', ' no ', v), {
    ok: true,
    answer: { decision: 'reject', note: 'no', values: { ch: 'blog', urgent: true } },
  })
  assert.equal(answerOf(h, 'approve', '', { ...v, title: 'x', n: 'many' }).ok, false)
  assert.deepEqual(answerOf(h, 'approve', '', { ...v, title: ' Launch ', n: '3' }), {
    ok: true,
    answer: { decision: 'approve', values: { title: 'Launch', n: 3, ch: 'blog', urgent: true } },
  })
  assert.deepEqual(answerOf(step({ kind: 'approval' }), 'approve', '', {}), {
    ok: true,
    answer: { decision: 'approve' },
  })
})

test('time left and the timeout outcome, in words', () => {
  assert.equal(timeLeft(10 * 60_000, 0), '10 min left')
  assert.equal(timeLeft(5 * 3_600_000, 0), '5 h left')
  assert.equal(timeLeft(72 * 3_600_000, 0), '3 days left')
  assert.equal(timeLeft(0, 1), 'time is up')
  assert.equal(onTimeoutText(step()), 'it is rejected')
  assert.equal(onTimeoutText(step({ onTimeout: 'approve' })), 'it is approved')
  assert.equal(onTimeoutText(step({ onTimeout: 'fail' })), 'the run fails at this step')
})

test('the client: answers, triggers and waiting runs - each with the operator token, to its address', async () => {
  const seen: { method: string; url: string; auth: string | null; body: unknown }[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers)
    seen.push({
      method: init.method ?? 'GET',
      url,
      auth: h.get('authorization'),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    })
    return new Response(
      JSON.stringify({
        runs: [],
        triggers: [],
        trigger: {},
        warnings: [],
        removed: 'x',
        run: {},
        woken: true,
      }),
      { status: 200 },
    )
  }) as unknown as typeof fetch
  const c = createExecutorClient(
    { url: 'https://ex.example/', token: 'operator-token-0123456789' },
    fetchImpl,
  )
  await c.waiting()
  await c.answer('r1', 'review', 2, { decision: 'approve', note: 'ok' })
  await c.triggers()
  await c.addTrigger({ name: 'd', kind: 'webhook', pipeline: 'p' })
  await c.pauseTrigger('d', true)
  await c.pauseTrigger('d', false)
  await c.removeTrigger('d')
  assert.deepEqual(
    seen.map((s) => `${s.method} ${s.url}`),
    [
      'GET https://ex.example/v1/waiting',
      'POST https://ex.example/v1/runs/r1/nodes/review/answer',
      'GET https://ex.example/v1/triggers',
      'POST https://ex.example/v1/triggers',
      'POST https://ex.example/v1/triggers/d/pause',
      'POST https://ex.example/v1/triggers/d/resume',
      'DELETE https://ex.example/v1/triggers/d',
    ],
  )
  assert.ok(seen.every((s) => s.auth === 'Bearer operator-token-0123456789'))
  assert.deepEqual(seen[1]!.body, { visit: 2, decision: 'approve', note: 'ok' })
})
