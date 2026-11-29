// The Workflow classes (src/workflows.ts) and the object's RPC surface (src/durable.ts) in Node:
// `cloudflare:*` resolve to plain stubs (helpers/cloudflare.ts) and a small engine below plays the
// Workflows runtime - step results cached by name, events queued by type, an instance killed and
// started again (its run() replayed from the cache). What it pins: a PipelineWorkflow that restarts
// in the middle of its graph replays the same steps in the same order, makes none of them again,
// starts every node visit once and ends as the first run would have; a `settled` wait that timed
// out is taken again (no 30-day cliff); the object exposes exactly the allowlist.
import './helpers/cloudflare.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { START_CURSOR, type IParkedRequest } from 'swarm-shared'
import { RPC_METHODS } from '../src/host.ts'
import type { Effect, IChildParams } from '../src/session.ts'
import { eventsAfter } from '../src/store.ts'
import { message, OPTIONS, parkedResult, testHost, type ITestHost } from './helpers/host.ts'

const { PipelineWorkflow } = await import('../src/workflows.ts')
const { SessionDO } = await import('../src/durable.ts')

class Killed extends Error {}

// The Workflows runtime, as far as a run() sees it.
class Engine {
  readonly cache = new Map<string, { ok: unknown } | { err: unknown }>()
  private readonly queued = new Map<string, unknown[]>()
  private readonly waiters = new Map<string, (payload: unknown) => void>()
  private generation = 0
  // Per run: every name asked for, and the steps whose callback ran (not answered by the cache).
  readonly asked: string[][] = []
  readonly ran: string[][] = []
  // Kill the instance when a run asks for this name live (the isolate dies there).
  killAt?: string
  // Names whose first live wait times out (the engine's timeout of a waitForEvent).
  timeouts = new Set<string>()

  step() {
    const gen = ++this.generation
    const asked: string[] = []
    const ran: string[] = []
    this.asked.push(asked)
    this.ran.push(ran)
    const dead = () => gen !== this.generation
    const hang = () => new Promise<never>(() => {})
    const cached = (name: string) => {
      const hit = this.cache.get(name)
      if (!hit) return undefined
      if ('err' in hit) return Promise.reject(hit.err)
      return Promise.resolve(hit.ok)
    }
    const live = (name: string): boolean => {
      if (this.killAt === name) {
        this.killAt = undefined
        this.generation += 1
        this.waiters.clear()
        return false
      }
      return true
    }
    const remember = (name: string, r: { ok: unknown } | { err: unknown }) => {
      if (!dead()) this.cache.set(name, r)
    }
    return {
      do: async (name: string, a: unknown, b?: unknown) => {
        if (dead()) return hang()
        asked.push(name)
        const hit = cached(name)
        if (hit) return hit
        if (!live(name)) return hang()
        ran.push(name)
        const fn = (typeof a === 'function' ? a : b) as () => Promise<unknown>
        try {
          const ok = await fn()
          remember(name, { ok })
          return dead() ? hang() : ok
        } catch (err) {
          remember(name, { err })
          throw err
        }
      },
      waitForEvent: async (name: string, o: { type: string }) => {
        if (dead()) return hang()
        asked.push(name)
        const hit = cached(name)
        if (hit) return hit
        if (!live(name)) return hang()
        if (this.timeouts.delete(name)) {
          const err = new Error(`${name}: timed out`)
          remember(name, { err })
          throw err
        }
        const q = this.queued.get(o.type) ?? []
        const payload =
          q.length > 0
            ? q.shift()
            : await new Promise<unknown>((resolve) => this.waiters.set(o.type, resolve))
        if (dead()) return hang()
        const event = { payload, type: o.type, timestamp: new Date(0) }
        remember(name, { ok: event })
        return event
      },
      sleep: async () => {},
    }
  }

  send(type: string, payload: unknown): void {
    const w = this.waiters.get(type)
    if (w) {
      this.waiters.delete(type)
      w(payload)
    } else {
      this.queued.set(type, [...(this.queued.get(type) ?? []), payload])
    }
  }
}

// start -> left + right (a wave of two) -> end.
const PIPELINES = JSON.stringify({
  review: {
    description: 'Review a text',
    readOnly: true,
    definition: {
      version: 1,
      name: 'review',
      entry: 'start',
      nodes: [
        { id: 'start', instructions: 'NODE=start' },
        { id: 'left', instructions: 'NODE=left' },
        { id: 'right', instructions: 'NODE=right' },
        { id: 'end', instructions: 'NODE=end' },
      ],
      edges: [
        { from: 'start', to: 'left' },
        { from: 'start', to: 'right' },
        { from: 'left', to: 'end' },
        { from: 'right', to: 'end' },
      ],
    },
  },
})

const pipelineCall = (requestId: string, task: string): IParkedRequest => ({
  requestId,
  kind: 'tool',
  question: { toolName: 'review', input: { task } },
  pipeline: { name: 'review', task },
})

// The env a Workflow is given: the session's object (the test's host, its methods made async) and
// the agent's configuration.
const envOf = (t: ITestHost) => {
  const stub = new Proxy(t.host, {
    get: (target, name) => {
      const v = (target as unknown as Record<string | symbol, unknown>)[name]
      return typeof v === 'function' ? async (...args: unknown[]) => v.apply(target, args) : v
    },
  })
  return {
    SESSION: { idFromName: (n: string) => n, get: () => stub },
    AGENT_PROVIDER_TYPE: 'openai-compatible',
    AGENT_BASE_URL: 'http://127.0.0.1:1/v1',
    AGENT_API_KEY: 'not-a-real-key',
    AGENT_MODEL: 'scripted',
    PIPELINES,
  }
}

// The test plays the node visits (their outcomes, in the order it likes) and delivers the events
// the object sends to the pipeline's instance.
const driver = (t: ITestHost, engine: Engine, order: (nodeId: string) => number) => {
  let seen = 0
  const visits: string[] = []
  const pump = async (): Promise<void> => {
    await t.drain()
    const fresh = t.effects.slice(seen)
    seen = t.effects.length
    const starts = fresh.filter(
      (e): e is Effect & { kind: 'create' } => e.kind === 'create' && e.workflow === 'node',
    )
    starts.sort((a, b) => order(nodeOf(a)) - order(nodeOf(b)))
    for (const e of starts) {
      visits.push(nodeOf(e))
      const phase = t.host.childPhase(e.id, 0)
      assert.ok('input' in phase)
      t.host.childOutcome(e.id, 0, {
        status: 'completed',
        runId: `r-${nodeOf(e)}`,
        attempt: 1,
        text: `${nodeOf(e)} done`,
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      })
      await t.drain()
    }
    for (const e of t.effects.slice(seen)) {
      if (e.kind === 'event' && e.workflow === 'pipeline') engine.send(e.type, e.payload)
    }
    seen = t.effects.length
  }
  const nodeOf = (e: Effect & { kind: 'create' }): string =>
    (t.host.childPhase(e.id, 0) as { input: { node: { id: string } } }).input.node.id
  return { pump, visits }
}

// Pump the engine until the instance got where the test waits for it. The bound is a hang guard
// (an instance that never gets there fails here, by name), never an expectation.
const settle = async (pump: () => Promise<void>, until: () => boolean): Promise<void> => {
  const end = Date.now() + 30_000
  while (!until()) {
    if (Date.now() > end) throw new Error('hang guard: the instance never got there')
    await pump()
    await new Promise((r) => setTimeout(r, 2))
  }
}

test('a PipelineWorkflow killed mid-graph replays the same steps, makes none again, ends the same', async () => {
  const t = testHost()
  t.host.create('s1', OPTIONS, message('review this'))
  await t.drain()
  t.host.turnOutcome(1, 0, parkedResult([pipelineCall('p1', 'the text')]))
  await t.drain()
  const start = t.effects.find((e) => e.kind === 'create' && e.workflow === 'pipeline')
  assert.ok(start && start.kind === 'create')
  const params = start.params as unknown as IChildParams
  const engine = new Engine()
  // The wave settles right before left; the first wait of `settled 1` times out (taken again);
  // the instance dies when it asks for `settled 2` - with left settled, end not started.
  engine.timeouts.add('settled 1.0')
  engine.killAt = 'settled 2.0'
  const { pump, visits } = driver(t, engine, (n) => (n === 'right' ? 0 : 1))
  const env = envOf(t)
  const runOnce = () =>
    new PipelineWorkflow({} as never, env as never).run(
      { payload: params, timestamp: new Date(0), instanceId: 'pipe-x' } as never,
      engine.step() as never,
    )
  void runOnce()
  await settle(pump, () => engine.asked[0]!.includes('settled 2.0'))
  const before = engine.asked[0]!.slice(0, -1)
  assert.ok(before.includes('settled 1.1'), 'the timed-out wait was taken again')
  // Started again: run() from the top, on the cache.
  let outcome: unknown
  const second = runOnce().then((o) => (outcome = o))
  await settle(pump, () => outcome !== undefined)
  await second
  assert.deepEqual(outcome, { status: 'completed' })
  // The same steps in the same order, answered by the cache; nothing of them made again.
  assert.deepEqual(engine.asked[1]!.slice(0, before.length), before)
  for (const name of engine.ran[1]!) {
    assert.ok(!engine.ran[0]!.includes(name), `${name} ran twice`)
  }
  // Every visit started once, in the graph's order.
  assert.deepEqual(visits, ['start', 'right', 'left', 'end'])
  assert.deepEqual(
    [...engine.ran[0]!, ...engine.ran[1]!].filter((n) => n.startsWith('start ')),
    ['start start.1', 'start left.1', 'start right.1', 'start end.1'],
  )
  // Its stream: every event once, in order, and its end.
  const stream = params.workflowId
    ? (t.host.childPhase(params.workflowId, 0) as { applied?: string }).applied
    : undefined
  assert.equal(stream, 'completed', 'the outcome reached the object once')
  const pipelineStream = 's1/p1'
  const rows = eventsAfter(t.storage.sql, pipelineStream, START_CURSOR, 1000)
  const seqs = rows.map((r) => `${r.cursor.attempt}:${r.cursor.seq}`)
  assert.equal(new Set(seqs).size, seqs.length, 'no event twice')
  assert.equal((JSON.parse(rows.at(-1)!.json) as { type: string }).type, 'turn.ended')
  // The turn goes on with the pipeline's answer.
  assert.ok(
    t.effects.some((e) => e.kind === 'event' && e.workflow === 'turn' && e.type === 'resume-1'),
  )
})

test('the session object exposes exactly the allowlist over RPC (and its own fetch / alarm)', () => {
  const own = Object.getOwnPropertyNames(SessionDO.prototype).filter((n) => n !== 'constructor')
  assert.deepEqual(own.sort(), [...RPC_METHODS, 'alarm', 'fetch'].sort())
})
