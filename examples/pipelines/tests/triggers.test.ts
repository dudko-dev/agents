// Triggers: the store (limits, the cron floor, pause, slots handed out once, no stacking), the
// alarm's fire (overlap skipped, a slot's run id, refusals recorded) and the API (list, add,
// remove, pause - names only, never a token).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scheduledRunId } from '../src/hooks.ts'
import { fireDue } from '../src/scheduler.ts'
import { createRunStarter } from '../src/start.ts'
import { TriggersCore, type ITriggerLimits } from '../src/triggers.ts'
import { TOKEN, testApi } from './helpers/api.ts'
import { memoryStorage } from './helpers/sqlite.ts'
import { silentLogger } from 'swarm-shared'

const HOUR = 3_600_000
const T0 = Date.UTC(2026, 0, 5, 10, 17)
const LIMITS: ITriggerLimits = { maxTriggers: 5, maxSchedules: 2, scheduleMinIntervalMs: HOUR }

const doc = (name = 'review') => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name,
  entry: 'a',
  nodes: [{ id: 'a', instructions: 'NODE=a' }],
  edges: [],
})

const schedule = (name: string, cron = '0 * * * *') => ({
  name,
  kind: 'schedule' as const,
  pipeline: 'review',
  version: 'latest' as const,
  cron,
  input: 'the nightly report',
})

test('the store: names, the cron floor, the limits (triggers and schedules)', () => {
  let now = T0
  const core = new TriggersCore(memoryStorage(), () => now)
  assert.equal(core.create(schedule('Bad'), LIMITS).ok, false)
  const fast = core.create(schedule('fast', '*/10 * * * *'), LIMITS)
  assert.ok(!fast.ok && fast.error === 'invalid' && /every 10 min/.test(fast.message))
  // Configured lower (SCHEDULE_MIN_INTERVAL_MINUTES): allowed.
  assert.ok(
    core.create(schedule('fast', '*/10 * * * *'), { ...LIMITS, scheduleMinIntervalMs: 600_000 }).ok,
  )
  const h = core.create(schedule('hourly'), LIMITS)
  assert.ok(h.ok)
  assert.equal(h.value.nextAt, Date.UTC(2026, 0, 5, 11))
  assert.equal(core.create(schedule('hourly'), LIMITS).ok, false) // exists
  const third = core.create(schedule('third', '0 3 * * *'), LIMITS)
  assert.ok(!third.ok && third.error === 'limit' && /MAX_SCHEDULES/.test(third.message))
  // A schedule needs its request; a hook has none and no cron.
  assert.equal(
    core.create({ ...schedule('noinput'), input: '' }, { ...LIMITS, maxSchedules: 9 }).ok,
    false,
  )
  assert.equal(
    core.create(
      { name: 'hk', kind: 'webhook', pipeline: 'review', version: 1, cron: '0 * * * *' },
      LIMITS,
    ).ok,
    false,
  )
  for (const n of ['h1', 'h2', 'h3']) {
    core.create({ name: n, kind: 'webhook', pipeline: 'review', version: 1 }, LIMITS)
  }
  const over = core.create({ name: 'h4', kind: 'file', pipeline: 'review', version: 1 }, LIMITS)
  assert.ok(!over.ok && /MAX_TRIGGERS/.test(over.message))
  void now
  now += 1
})

test('due: a slot is handed out once; missed slots are not stacked; pause and resume', () => {
  let now = T0
  const core = new TriggersCore(memoryStorage(), () => now)
  core.create(schedule('hourly'), LIMITS)
  assert.deepEqual(core.due(now), [])
  assert.equal(core.nextAlarm(), Date.UTC(2026, 0, 5, 11))
  now = Date.UTC(2026, 0, 5, 11, 0, 5)
  const due = core.due(now)
  assert.equal(due.length, 1)
  assert.equal(due[0]!.slot, Date.UTC(2026, 0, 5, 11))
  // The same alarm again: nothing.
  assert.deepEqual(core.due(now), [])
  // Asleep for five hours: ONE fire, for the latest slot.
  now = Date.UTC(2026, 0, 5, 16, 30)
  const late = core.due(now)
  assert.equal(late.length, 1)
  assert.equal(late[0]!.slot, Date.UTC(2026, 0, 5, 16))
  assert.equal(core.nextAlarm(), Date.UTC(2026, 0, 5, 17))
  // Paused: no alarm, nothing due; resumed: from now on.
  assert.ok(core.setPaused('hourly', true).ok)
  assert.equal(core.nextAlarm(), undefined)
  now = Date.UTC(2026, 0, 5, 20, 30)
  assert.deepEqual(core.due(now), [])
  const resumed = core.setPaused('hourly', false)
  assert.ok(resumed.ok && resumed.value.nextAt === Date.UTC(2026, 0, 5, 21))
  assert.ok(core.remove('hourly'))
  assert.equal(core.nextAlarm(), undefined)
  assert.equal(core.remove('hourly'), false)
})

test('the fire history keeps the last 20; the rate bucket of a hook', () => {
  let now = T0
  const core = new TriggersCore(memoryStorage(), () => now)
  core.create({ name: 'hook', kind: 'webhook', pipeline: 'review', version: 'latest' }, LIMITS)
  for (let i = 0; i < 25; i++)
    core.recordFire('hook', { at: i, outcome: 'started', runId: `r${i}` })
  const t = core.get('hook')!
  assert.equal(t.fires.length, 20)
  assert.equal(t.fires[0]!.runId, 'r24')
  assert.equal(t.lastRunId, 'r24')
  // 3 a minute: three, then refused, then one more a third of a minute later.
  for (let i = 0; i < 3; i++) assert.equal(core.hookTake('hook', 3).ok, true)
  const refused = core.hookTake('hook', 3)
  assert.ok(!refused.ok && refused.error === 'rate_limited' && refused.retryAfterS! > 0)
  now += 20_000
  assert.equal(core.hookTake('hook', 3).ok, true)
  assert.equal(core.hookTake('hook', 3).ok, false)
  // A schedule is no hook; a paused hook takes nothing.
  core.create(schedule('sched'), LIMITS)
  assert.deepEqual(core.hookTake('sched', 3), { ok: false, error: 'not_found' })
  core.setPaused('hook', true)
  assert.deepEqual(core.hookTake('hook', 3), { ok: false, error: 'paused' })
})

// The alarm over the API's ports: a schedule's run is recorded like an API-started one.
const alarm = async (api: ReturnType<typeof testApi>, now: number) => {
  const starter = createRunStarter(api.deps)
  return fireDue(
    {
      due: async (t) => api.triggers.due(t),
      recordFire: async (n, f) => api.triggers.recordFire(n, f),
      runActive: async (id) => {
        const v = await api.deps.run(id).view()
        return Boolean(v && !['done', 'failed', 'cancelled'].includes(v.run.status))
      },
      start: (req) => starter.start(req),
      log: silentLogger,
    },
    now,
  )
}

test('a schedule fires a run like an API run (its origin, no token); an overlapping slot is skipped, never stacked', async () => {
  let now = T0
  let release: () => void = () => {}
  const api = testApi({
    now: () => now,
    visit: async () => {
      await new Promise<void>((r) => (release = r))
      return { status: 'done', text: 'report' }
    },
  })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const add = await api.json('/v1/triggers', { method: 'POST', body: schedule('nightly') })
  assert.equal(add.status, 201, JSON.stringify(add.body))
  now = Date.UTC(2026, 0, 5, 11, 0, 1)
  const [first] = await alarm(api, now)
  assert.equal(first!.outcome, 'started')
  const runId = await scheduledRunId('nightly', Date.UTC(2026, 0, 5, 11))
  assert.equal(first!.runId, runId)
  const v = (await api.json(`/v1/runs/${runId}`)).body
  assert.deepEqual(v.run.origin, { kind: 'schedule', trigger: 'nightly' })
  assert.equal(v.run.input, 'the nightly report')
  assert.ok(!JSON.stringify(v).includes(TOKEN), 'no operator token on the run')
  const listed = (await api.json('/v1/runs')).body.runs
  assert.deepEqual(listed[0].origin, { kind: 'schedule', trigger: 'nightly' })
  // The next slot while that run still goes: skipped.
  now = Date.UTC(2026, 0, 5, 12, 0, 1)
  const [second] = await alarm(api, now)
  assert.equal(second!.outcome, 'skipped')
  assert.equal(api.started.length, 1)
  release()
  await Promise.all(api.attempts)
  now = Date.UTC(2026, 0, 5, 13, 0, 1)
  const [third] = await alarm(api, now)
  assert.equal(third!.outcome, 'started')
  assert.equal(api.started.length, 2)
  release()
  await Promise.all(api.attempts)
  const fires = (await api.json('/v1/triggers/nightly')).body.trigger.fires
  assert.deepEqual(
    fires.map((f: { outcome: string }) => f.outcome),
    ['started', 'skipped', 'started'],
  )
})

test('a slot started twice (an alarm retried after a crash) is one run', async () => {
  const api = testApi()
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  const starter = createRunStarter(api.deps)
  const id = await scheduledRunId('nightly', 42)
  const req = {
    pipeline: 'review',
    version: 'latest' as const,
    input: 'x',
    origin: { kind: 'schedule' as const, trigger: 'nightly' },
    runId: id,
  }
  assert.equal((await starter.start(req)).ok, true)
  assert.equal((await starter.start(req)).ok, true)
  assert.equal(api.runs.size, 1)
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('a fire the executor refuses is recorded, not retried', async () => {
  let now = T0
  const api = testApi({ now: () => now })
  await api.json('/v1/pipelines', {
    method: 'POST',
    body: { ...doc(), nodes: [{ id: 'a', secrets: ['MISSING'] }] },
  })
  const add = await api.json('/v1/triggers', { method: 'POST', body: schedule('nightly') })
  assert.equal(add.status, 201)
  assert.equal(add.body.warnings.length, 1)
  now = Date.UTC(2026, 0, 5, 11, 0, 1)
  const [f] = await alarm(api, now)
  assert.equal(f!.outcome, 'refused')
  assert.equal(api.started.length, 0)
  assert.equal((await api.json('/v1/triggers/nightly')).body.trigger.lastOutcome, 'refused')
})

test('the API: list, add, pause, resume, remove; every route behind the operator token', async () => {
  const api = testApi({ env: { PIPELINE_HOOK_DEPLOYS: 'h'.repeat(40) } })
  await api.json('/v1/pipelines', { method: 'POST', body: doc() })
  for (const [method, path, body] of [
    ['GET', '/v1/triggers'],
    ['POST', '/v1/triggers', schedule('x')],
    ['GET', '/v1/triggers/x'],
    ['DELETE', '/v1/triggers/x'],
    ['POST', '/v1/triggers/x/pause'],
    ['POST', '/v1/triggers/x/resume'],
    ['GET', '/v1/waiting'],
  ] as const) {
    const r = await api.json(path, { method, token: null, ...(body ? { body } : {}) })
    assert.equal(r.status, 401, `${method} ${path}`)
  }
  assert.deepEqual(api.triggers.list(), [])
  // Refused: no such pipeline, a bad kind, an unknown field, a bad cron.
  assert.equal(
    (
      await api.json('/v1/triggers', {
        method: 'POST',
        body: { ...schedule('x'), pipeline: 'nope' },
      })
    ).status,
    404,
  )
  assert.equal(
    (await api.json('/v1/triggers', { method: 'POST', body: { ...schedule('x'), kind: 'email' } }))
      .status,
    400,
  )
  assert.equal(
    (await api.json('/v1/triggers', { method: 'POST', body: { ...schedule('x'), token: 'x' } }))
      .status,
    400,
  )
  const fast = await api.json('/v1/triggers', { method: 'POST', body: schedule('x', '* * * * *') })
  assert.equal(fast.status, 400)
  assert.match(fast.body.error.message, /every 1 min/)
  assert.equal(
    (await api.json('/v1/triggers', { method: 'POST', body: schedule('nightly') })).status,
    201,
  )
  const hook = await api.json('/v1/triggers', {
    method: 'POST',
    body: { name: 'deploys', kind: 'webhook', pipeline: 'review' },
  })
  assert.equal(hook.status, 201)
  assert.equal(hook.body.trigger.path, '/v1/hooks/deploys')
  assert.equal(hook.body.trigger.secret, 'PIPELINE_HOOK_DEPLOYS')
  assert.equal(hook.body.trigger.tokenSet, true)
  const nofile = await api.json('/v1/triggers', {
    method: 'POST',
    body: { name: 'inbox', kind: 'file', pipeline: 'review', version: 1 },
  })
  assert.equal(nofile.body.trigger.tokenSet, false)
  const list = await api.json('/v1/triggers')
  assert.deepEqual(
    list.body.triggers.map((t: { name: string }) => t.name),
    ['deploys', 'inbox', 'nightly'],
  )
  // guard: never a token's value through the API.
  assert.ok(!JSON.stringify(list.body).includes('h'.repeat(40)))
  assert.ok(!JSON.stringify((await api.json('/v1/triggers/deploys')).body).includes('h'.repeat(40)))
  assert.equal(
    (await api.json('/v1/triggers/nightly/pause', { method: 'POST' })).body.trigger.paused,
    true,
  )
  assert.equal(
    (await api.json('/v1/triggers/nightly/resume', { method: 'POST' })).body.trigger.paused,
    false,
  )
  assert.equal((await api.json('/v1/triggers/nightly', { method: 'DELETE' })).status, 200)
  assert.equal((await api.json('/v1/triggers/nightly', { method: 'DELETE' })).status, 404)
  // A preflight allows DELETE (Studio removes a trigger from the page).
  const pre = await api.fetch('/v1/triggers/x', {
    method: 'OPTIONS',
    token: null,
    origin: 'http://localhost:5175',
  })
  assert.match(pre.headers.get('access-control-allow-methods')!, /DELETE/)
})
