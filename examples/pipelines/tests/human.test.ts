// The human step: a node that parks the run until a person answers (approve / reject with a note,
// or a short form) or its timeout comes to the node's outcome - over the API, the run's object and
// an attempt with a fake step (the Workflow's `waitForEvent` with buffered events and timeouts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkHumanAnswer, humanOutcomeOf, humanSpecOf } from '../src/human.ts'
import { TOKEN, testApi, type ITestApi } from './helpers/api.ts'

const RUN = '00000000-0000-4000-8000-000000000001'

const until = async <T>(
  what: string,
  fn: () => Promise<T | undefined | false> | T | undefined | false,
): Promise<T> => {
  for (let i = 0; i < 1000; i++) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 2))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const human = (h: Record<string, unknown> = {}) => ({
  kind: 'approval',
  prompt: 'Publish this draft?',
  timeoutMinutes: 60,
  onTimeout: 'reject',
  ...h,
})

const doc = (o: { human?: Record<string, unknown>; routes?: boolean; name?: string } = {}) => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: o.name ?? 'review',
  entry: 'write',
  nodes: [
    { id: 'write', instructions: 'NODE=write' },
    {
      id: 'review',
      ...(o.routes === false ? {} : { routes: [{ label: 'approve' }, { label: 'reject' }] }),
      settings: { human: human(o.human) },
    },
    { id: 'publish', instructions: 'NODE=publish' },
    { id: 'redo', instructions: 'NODE=redo' },
  ],
  edges:
    o.routes === false
      ? [
          { id: 'e1', from: 'write', to: 'review' },
          { id: 'e2', from: 'review', to: 'publish' },
        ]
      : [
          { id: 'e1', from: 'write', to: 'review' },
          { id: 'e2', from: 'review', to: 'publish', when: { kind: 'route', label: 'approve' } },
          { id: 'e3', from: 'review', to: 'redo', when: { kind: 'route', label: 'reject' } },
        ],
})

const inputs: Record<string, string> = {}
const setup = async (
  o: Parameters<typeof doc>[0] & { now?: () => number; failWake?: () => boolean } = {},
): Promise<ITestApi> => {
  const api = testApi({
    ...(o.now ? { now: o.now } : {}),
    ...(o.failWake ? { failWake: o.failWake } : {}),
    visit: (node, input) => {
      inputs[node.id] = input.from.map((f) => f.text).join('\n')
      return { status: 'done', text: `${node.id} done` }
    },
  })
  const saved = await api.json('/v1/pipelines', { method: 'POST', body: doc(o) })
  assert.equal(saved.status, 201, JSON.stringify(saved.body))
  const started = await api.json(`/v1/pipelines/${doc(o).name}/versions/1/runs`, {
    method: 'POST',
    body: { input: 'write a post' },
  })
  assert.equal(started.status, 201, JSON.stringify(started.body))
  await until('the step waits', async () => {
    const v = (await api.json(`/v1/runs/${RUN}`)).body
    return v.human?.[0]?.status === 'waiting'
  })
  return api
}

const view = async (api: ITestApi) => (await api.json(`/v1/runs/${RUN}`)).body
const answer = (api: ITestApi, body: unknown, token?: string | null) =>
  api.json(`/v1/runs/${RUN}/nodes/review/answer`, {
    method: 'POST',
    body,
    ...(token !== undefined ? { token } : {}),
  })

test('the run parks at the step: visit waiting, the record counts it, the listing shows it', async () => {
  const api = await setup()
  const v = await view(api)
  assert.equal(v.run.status, 'running')
  assert.equal(v.run.waiting, 1)
  const visit = v.visits.find((x: { nodeId: string }) => x.nodeId === 'review')
  assert.equal(visit.status, 'waiting')
  assert.equal(v.human[0].spec.prompt, 'Publish this draft?')
  // What the person is shown: what reached the step.
  assert.match(v.human[0].context, /write done/)
  assert.ok(v.human[0].deadline > v.human[0].askedAt)
  await until('the index', async () => (await api.json('/v1/waiting')).body.runs?.length === 1)
  // The Workflow waits on the visit's event, as long as the step's timeout.
  const step = api.steps.get(`${RUN}#1`)!
  assert.deepEqual([...step.waits.values()], [{ type: 'human-1-review', timeout: 60 * 60_000 }])
})

test('approve with a note: the run goes on along the approve route, the note under the output', async () => {
  const api = await setup()
  const r = await answer(api, { decision: 'approve', note: 'Ship it, fix the title.' })
  assert.equal(r.status, 202, JSON.stringify(r.body))
  assert.equal(r.body.woken, true)
  await Promise.all(api.attempts)
  const v = await view(api)
  assert.equal(v.run.status, 'done')
  assert.equal(v.run.text, 'publish done')
  assert.equal(v.run.waiting, undefined)
  const review = v.visits.find((x: { nodeId: string }) => x.nodeId === 'review')
  assert.equal(review.status, 'done')
  assert.equal(review.route, 'approve')
  assert.match(inputs.publish!, /A person approved this step/)
  assert.match(
    inputs.publish!,
    /A note from the person running the pipeline, for this step:\nShip it, fix the title\./,
  )
  assert.match(inputs.publish!, /write done/)
  assert.equal(v.human[0].status, 'answered')
  assert.equal(v.human[0].decision, 'approve')
  // A second answer: the step is answered already.
  assert.equal((await answer(api, { decision: 'reject' })).status, 404)
})

test('guard: answering a human step needs the operator token', async () => {
  const api = await setup()
  for (const token of [null, 'wrong-token-0123456789abcdef', `${TOKEN}x`]) {
    const r = await answer(api, { decision: 'approve' }, token)
    assert.equal(r.status, 401, String(token))
  }
  assert.equal((await view(api)).human[0].status, 'waiting')
  assert.deepEqual(api.woken, [])
})

test('reject goes the reject route; with no reject route the run fails at the step, and a retry asks again', async () => {
  const api = await setup()
  await answer(api, { decision: 'reject', note: 'too long' })
  await Promise.all(api.attempts)
  const v = await view(api)
  assert.equal(v.run.status, 'done')
  assert.equal(v.run.text, 'redo done')
  assert.match(inputs.redo!, /A person rejected this step[\s\S]*too long/)

  const api2 = await setup({ routes: false, name: 'plain' })
  await answer(api2, { decision: 'reject', note: 'no' })
  await Promise.all(api2.attempts)
  const f = await view(api2)
  assert.equal(f.run.status, 'failed')
  assert.deepEqual(f.run.failedNode, { nodeId: 'review', visit: 1 })
  assert.match(f.run.error, /rejected by a person: no/)
  const retried = await api2.json(`/v1/runs/${RUN}/nodes/review/retry`, { method: 'POST' })
  assert.equal(retried.status, 202)
  await until('asked again', async () => (await view(api2)).human[0].status === 'waiting')
  await answer(api2, { decision: 'approve' })
  await Promise.all(api2.attempts)
  assert.equal((await view(api2)).run.text, 'publish done')
})

test('the timeout comes to the node outcome: reject (default), approve, fail', async () => {
  let now = 1_000_000_000
  const clock = () => now
  // reject -> the reject route
  const api = await setup({ now: clock })
  now += 61 * 60_000
  api.steps.get(`${RUN}#1`)!.expire()
  await Promise.all(api.attempts)
  let v = await view(api)
  assert.equal(v.run.text, 'redo done')
  assert.equal(v.human[0].status, 'timeout')
  assert.match(inputs.redo!, /No answer within 60 min: rejected/)
  // approve
  const api2 = await setup({ now: clock, human: { onTimeout: 'approve' }, name: 'approving' })
  now += 61 * 60_000
  api2.steps.get(`${RUN}#1`)!.expire()
  await Promise.all(api2.attempts)
  assert.equal((await view(api2)).run.text, 'publish done')
  // fail -> failed at the step
  const api3 = await setup({ now: clock, human: { onTimeout: 'fail' }, name: 'failing' })
  now += 61 * 60_000
  api3.steps.get(`${RUN}#1`)!.expire()
  await Promise.all(api3.attempts)
  v = await view(api3)
  assert.equal(v.run.status, 'failed')
  assert.match(v.run.error, /no answer within 60 min/)
})

test("woken early with no answer (or the timer before the object's deadline): it waits again", async () => {
  let now = 1_000_000_000
  const api = await setup({ now: () => now })
  const step = api.steps.get(`${RUN}#1`)!
  step.send('human-1-review', { stray: true })
  await until(
    'the second wait',
    () => step.waits.size === 1 && step.names.includes('answer review.1.1'),
  )
  assert.equal((await view(api)).human[0].status, 'waiting')
  // The timer runs out a minute early by the object's clock: still waiting.
  now += 59 * 60_000
  step.expire()
  await until('the third wait', () => step.names.includes('answer review.1.2'))
  assert.equal([...step.waits.values()][0]!.timeout, 60_000)
  await answer(api, { decision: 'approve' })
  await Promise.all(api.attempts)
  assert.equal((await view(api)).run.status, 'done')
})

test('an answer recorded while the wake failed is read when the wait runs out', async () => {
  const api = await setup({ failWake: () => true })
  const r = await answer(api, { decision: 'approve' })
  assert.equal(r.status, 202)
  assert.equal(r.body.woken, false)
  api.steps.get(`${RUN}#1`)!.expire()
  await Promise.all(api.attempts)
  assert.equal((await view(api)).run.text, 'publish done')
})

test('a cancel wakes the waiting step: the run ends cancelled, the step too', async () => {
  const api = await setup()
  const c = await api.json(`/v1/runs/${RUN}/cancel`, { method: 'POST' })
  assert.equal(c.status, 202)
  assert.deepEqual(api.woken, [`${RUN}#1 review.1`])
  await Promise.all(api.attempts)
  const v = await view(api)
  assert.equal(v.run.status, 'cancelled')
  assert.equal(v.human[0].status, 'cancelled')
  assert.equal(v.visits.find((x: { nodeId: string }) => x.nodeId === 'review').status, 'stopped')
  assert.equal((await answer(api, { decision: 'approve' })).status, 404)
})

test('a form: required fields, types and options checked; the values in the output', async () => {
  const api = await setup({
    human: {
      kind: 'form',
      prompt: 'Fill in the release',
      fields: [
        { id: 'title', label: 'Title', type: 'text', required: true, maxLength: 40 },
        { id: 'channel', label: 'Channel', type: 'select', options: ['blog', 'news'] },
        { id: 'urgent', label: 'Urgent', type: 'checkbox' },
      ],
    },
    name: 'form',
  })
  for (const [body, why] of [
    [{ decision: 'approve' }, /values.title is required/],
    [{ decision: 'approve', values: { title: 'x'.repeat(41) } }, /title/],
    [{ decision: 'approve', values: { title: 'ok', channel: 'tv' } }, /one of blog, news/],
    [{ decision: 'approve', values: { title: 'ok', urgent: 'yes' } }, /true or false/],
    [{ decision: 'approve', values: { title: 'ok', other: 1 } }, /not a field/],
    [{ decision: 'maybe' }, /decision/],
    [{ decision: 'approve', values: { title: 'ok' }, note: 'n'.repeat(4001) }, /note/],
    [{ decision: 'approve', values: { title: 'ok' }, extra: 1 }, /not a field of an answer/],
  ] as const) {
    const r = await answer(api, body)
    assert.equal(r.status, 400, JSON.stringify(body))
    assert.match(r.body.error.message, why)
  }
  const ok = await answer(api, {
    decision: 'approve',
    values: { title: 'Launch', channel: 'news', urgent: true },
  })
  assert.equal(ok.status, 202)
  await Promise.all(api.attempts)
  assert.match(inputs.publish!, /- Title: Launch\n- Channel: news\n- Urgent: true/)
})

test('a human step that is not valid refuses the run at its start, by name', async () => {
  const api = testApi()
  for (const [h, why] of [
    [{ kind: 'vote' }, /kind/],
    [{ prompt: '' }, /prompt/],
    [{ timeoutMinutes: 0 }, /timeoutMinutes/],
    [{ timeoutMinutes: 43_201 }, /timeoutMinutes/],
    [{ onTimeout: 'retry' }, /onTimeout/],
    [{ kind: 'form' }, /at least one field/],
    [{ fields: [{ id: 'a', label: 'A' }] }, /no fields/],
    [{ kind: 'form', fields: [{ id: 'A', label: 'A' }] }, /id/],
    [{ kind: 'form', fields: [{ id: 'a', label: 'A', type: 'select' }] }, /options/],
    [{ extra: true }, /not a field of a human step/],
  ] as const) {
    const name = `bad-${Math.random().toString(36).slice(2, 8)}`
    await api.json('/v1/pipelines', {
      method: 'POST',
      body: doc({ human: h as Record<string, unknown>, name }),
    })
    const r = await api.json(`/v1/pipelines/${name}/versions/1/runs`, {
      method: 'POST',
      body: { input: 'x' },
    })
    assert.equal(r.status, 422, JSON.stringify(h))
    assert.equal(r.body.error.code, 'unsupported')
    assert.match(r.body.error.message, why)
  }
  // A human step runs no agent; its routes are approve / reject only.
  assert.match(
    (
      humanSpecOf({ id: 'h', settings: { human: human() }, tools: ['word_count'] }) as {
        problem: string
      }
    ).problem,
    /runs no agent/,
  )
  assert.match(
    (
      humanSpecOf({ id: 'h', settings: { human: human() }, routes: [{ label: 'maybe' }] }) as {
        problem: string
      }
    ).problem,
    /approve.*reject/,
  )
})

test('the outcome text: control characters out of a note, the note capped, defaults on a timeout', () => {
  const spec = (
    humanSpecOf({
      id: 'h',
      settings: {
        human: human({
          kind: 'form',
          onTimeout: 'approve',
          fields: [{ id: 'n', label: 'N', type: 'number', default: 3 }],
        }),
      },
    }) as { spec: never }
  ).spec
  const a = checkHumanAnswer(spec, { decision: 'approve', values: { n: 1 }, note: 'ok\u0007 then' })
  assert.ok(a.ok)
  assert.equal(a.answer.note, 'ok then')
  const out = humanOutcomeOf(spec, ['approve', 'reject'], 'ctx', undefined)
  assert.ok(out.kind === 'done')
  assert.equal(out.route, 'approve')
  assert.match(out.text, /- N: 3/)
})

test('a replay of the attempt (an eviction) answers the human step from its cached steps', async () => {
  const api = await setup()
  await answer(api, { decision: 'approve' })
  await Promise.all(api.attempts)
  const first = api.steps.get(`${RUN}#1`)!
  const { runAttempt } = await import('../src/attempt.ts')
  const { fakeStep } = await import('./helpers/fake-step.ts')
  const replay = fakeStep(new Map(first.cache))
  const out = await runAttempt({
    runId: RUN,
    attempt: 1,
    port: api.runs.get(RUN)!,
    step: replay,
    runVisit: async () => {
      throw new Error('nothing runs again')
    },
    nodeMaxAttempts: 1,
    nodeTimeoutMs: 1000,
  })
  assert.equal(out.status, 'done')
  assert.deepEqual(replay.names, first.names)
  assert.deepEqual(replay.ran, [])
})
