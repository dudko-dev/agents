// The run's lease as an attempt keeps it (src/steps.ts `createLeaseRenewer`, the event writer's
// batches, store.ts `leaseRenewal`), on a clock of the test's own: what the core's renew is
// answered must stay TRUE of the lease in Firestore. The lease runs out one TTL after its last
// WRITE (by the database's clock); the core renews every TTL / 3 and takes a renew that throws as
// a lost lease. So:
//   - a renew the store does not answer stands on the last write it CONFIRMED - while the next
//     renew still comes inside that write's TTL, and not a moment longer;
//   - a batch that only answered (it wrote nothing) does not count as a write: a healthy holder
//     writes its lease at least every TTL / 2, and so survives a stall of TTL / 2.
// The core's cadence is played by the test (a renew every TTL / 3), so the worst moments for a
// batch can be picked exactly; tests/steps.test.ts drives the same through the real core.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AgentEvent } from '@dudko.dev/agent'
import { PlatformError } from '../src/firestore.ts'
import {
  createEventWriter,
  createLeaseRenewer,
  type IEventWriter,
  type ISessionPort,
  type StopScope,
} from '../src/steps.ts'
import { closeStores, message, OPTIONS, SKIP, testSwarm } from './helpers/store.ts'

after(closeStores)

const SCOPE: StopScope = { turn: 1, k: 0 }
const TTL = 3000

// What Firestore says when a transaction's contention outlived its retries: busy, and it names
// the project (the log may have that; the core and a client may not).
const busy = (): Error =>
  Object.assign(
    new Error(
      '10 ABORTED: Too much contention on these documents. Please try again. projects/demo-secret-project/databases/swarm',
    ),
    { code: 10, details: 'Too much contention on these documents.', metadata: {} },
  )

const denied = (): Error =>
  Object.assign(
    new Error(
      '7 PERMISSION_DENIED: swarm-worker@demo-secret-project.iam.gserviceaccount.com lacks datastore.entities.update',
    ),
    { code: 7, details: 'Missing or insufficient permissions.', metadata: {} },
  )

const noBatches: Pick<IEventWriter, 'renewedWithin' | 'lastRenew'> = {
  renewedWithin: () => undefined,
  lastRenew: () => undefined,
}

const event = (seq: number): AgentEvent =>
  ({ type: 'log', level: 'info', message: 'tick', runId: 'run-1', attempt: 1, seq }) as AgentEvent

test('a renew the store does not answer stands on the last confirmed write - only while the next renew comes inside its TTL', async () => {
  let now = 50_000
  let failing: (() => Error) | undefined
  let held = true
  const answered: number[] = []
  const logged: string[] = []
  const renewer = createLeaseRenewer({
    port: {
      heartbeat: async () => {
        if (failing) throw failing()
        answered.push(now)
        return { held, stop: false }
      },
    },
    writer: () => noBatches,
    bound: () => 'run-1',
    scope: SCOPE,
    owner: 'a',
    ttlMs: TTL,
    clock: () => now,
    onStop: () => {},
    log: (_level, msg, fields) => void logged.push(`${msg} ${JSON.stringify(fields)}`),
  })
  const platform = (err: unknown): boolean =>
    err instanceof PlatformError && !/demo-secret-project|ABORTED|PERMISSION/.test(err.message)
  // The take wrote the lease at 50_000; it runs out at 53_000.
  renewer.confirmed(true, now)
  failing = busy
  now += 1000
  assert.equal(await renewer.renew('run-1'), true, 'the take stands: the next renew is at 52_000')
  now += 999
  assert.equal(await renewer.renew('run-1'), true, 'the next renew is at 52_999: still inside')
  now += 1
  // The next renew would come at 53_000, when the lease runs out: the core is told now, and gives
  // the run up before anybody may take it.
  await assert.rejects(renewer.renew('run-1'), platform)
  // An answer is the new last write.
  failing = undefined
  assert.equal(await renewer.renew('run-1'), true)
  assert.deepEqual(answered, [52_000])
  failing = busy
  now += 1999
  assert.equal(await renewer.renew('run-1'), true)
  now += 1
  await assert.rejects(renewer.renew('run-1'), platform)
  // Not busy (a refusal, a bug): to the core at once, whatever the time.
  failing = undefined
  assert.equal(await renewer.renew('run-1'), true)
  failing = denied
  now += 1
  await assert.rejects(renewer.renew('run-1'), platform)
  // A lease the store said was LOST is not made held by a renew it does not answer.
  failing = undefined
  held = false
  assert.equal(await renewer.renew('run-1'), false)
  failing = busy
  now += 1
  await assert.rejects(renewer.renew('run-1'), platform)
  // What Google said is the log's.
  assert.ok(logged.some((l) => l.includes('demo-secret-project')))
})

test('an event batch stands for a renew only when it WROTE the lease, and only for a sixth of the TTL', async () => {
  let now = 10_000
  let answer = { held: true, wrote: false }
  const port = {
    appendEvents: async () => ({ stop: false, ...answer }),
  } as unknown as ISessionPort
  const writer = createEventWriter(port, {
    stream: 's1',
    turn: 1,
    attemptBase: 0,
    maxEventBytes: 262_144,
    flushMs: 60_000,
    scope: SCOPE,
    onStop: () => {},
    lease: () => ({ runId: 'run-1', owner: 'a', ttlMs: TTL }),
    now: () => now,
  })
  writer.push(event(1))
  await writer.flush()
  assert.equal(writer.renewedWithin(500), undefined, 'it only answered: no write to count from')
  assert.equal(writer.lastRenew(), undefined)
  answer = { held: true, wrote: true }
  writer.push(event(2))
  await writer.flush()
  assert.equal(writer.renewedWithin(500), true)
  assert.deepEqual(writer.lastRenew(), { held: true, at: 10_000 })
  // Later batches that only answer leave the write where it was.
  answer = { held: true, wrote: false }
  now += 400
  writer.push(event(3))
  await writer.flush()
  assert.deepEqual(writer.lastRenew(), { held: true, at: 10_000 })
  now += 100
  assert.equal(writer.renewedWithin(500), undefined, 'the write is 500 ms old')
  // A refusal stands at once.
  answer = { held: false, wrote: false }
  writer.push(event(4))
  await writer.flush()
  assert.equal(writer.renewedWithin(500), false)
})

// The worst moments for a batch: one that comes just before the core's renew and only answers
// (the lease was written a moment before it) - under the old rule its answer stood for the renew,
// the renew after it came a third of the TTL later, and the lease went most of a TTL unwritten
// while its holder was healthy: a second delivery could take the run with no stall at all.
const SCRIPTS: Record<string, [kind: 'renew' | 'batch', at: number][]> = {
  'a batch that only answered, just after a write': [
    ['renew', 1000],
    ['batch', 1999],
    ['renew', 2000],
    ['batch', 2002],
    ['renew', 3000],
    ['batch', 3001],
    ['renew', 4000],
    ['renew', 5000],
    ['renew', 6000],
  ],
  'a batch that only answered, just before a renew': [
    ['renew', 1000],
    ['batch', 1600],
    ['renew', 2000],
    ['batch', 2101],
    ['batch', 2600],
    ['renew', 3000],
    ['renew', 4000],
    ['renew', 5000],
  ],
  // The worst a healthy holder sees under the rule: a batch that WROTE just inside the window
  // before a renew - that renew stands on it, the next one writes TTL / 3 + TTL / 6 - 1 later.
  'a batch that wrote just inside the window before a renew': [
    ['renew', 1000],
    ['batch', 1501],
    ['renew', 2000],
    ['renew', 3000],
    ['renew', 4000],
  ],
}

test(
  'a healthy holder writes its lease at least every TTL / 2, whatever the batches do: a second delivery during a stall of under TTL / 2 never takes its run',
  { skip: SKIP },
  async () => {
    for (const [name, script] of Object.entries(SCRIPTS)) {
      const t = testSwarm({ leaseTtlMs: TTL })
      await t.swarm.create('s1', OPTIONS, 0, message('hello'))
      const port = t.swarm.port('s1')
      const T0 = t.clock.now
      const at = (ms: number): void => {
        t.clock.now = T0 + ms
      }
      const clock = (): number => t.clock.now
      const runId = 'run-1'
      const writer = createEventWriter(port, {
        stream: 's1',
        turn: 1,
        attemptBase: 0,
        maxEventBytes: 262_144,
        flushMs: 60_000,
        scope: SCOPE,
        onStop: () => {},
        lease: () => ({ runId, owner: 'holder', ttlMs: TTL }),
        now: clock,
      })
      const renewer = createLeaseRenewer({
        port,
        writer: () => writer,
        bound: () => runId,
        scope: SCOPE,
        owner: 'holder',
        ttlMs: TTL,
        clock,
        onStop: () => {},
        log: () => {},
      })
      const writtenAt = async (): Promise<number> =>
        ((await t.paths.lease('s1', runId).get()).data() as { at: number }).at
      at(0)
      assert.equal(await port.leaseAcquire(runId, 'holder', TTL), true)
      renewer.confirmed(true, clock())
      let worst = 0
      let seq = 0
      for (const [kind, ms] of script) {
        at(ms)
        worst = Math.max(worst, clock() - (await writtenAt()))
        if (kind === 'batch') {
          writer.push(event((seq += 1)))
          await writer.flush()
          continue
        }
        // The core's renew - stalled for just under half a TTL: a second delivery asks for the
        // run meanwhile, and is refused (its holder is healthy).
        const written = (await writtenAt()) - T0
        at(ms + TTL / 2 - 1)
        assert.equal(
          await port.leaseAcquire(runId, 'second-delivery', TTL),
          false,
          `${name}: a second delivery took the run at ${ms + TTL / 2 - 1} (its lease written at ${written})`,
        )
        at(ms)
        assert.equal(await renewer.renew(runId), true, `${name}: the renew at ${ms}`)
      }
      assert.ok(worst <= TTL / 2, `${name}: the lease went ${worst} ms unwritten`)
    }
  },
)

test(
  "an attempt's event batch writes its lease at most every sixth of the TTL, and says when it did",
  { skip: SKIP },
  async () => {
    const t = testSwarm({ leaseTtlMs: TTL })
    await t.swarm.create('s1', OPTIONS, 0, message('hello'))
    const port = t.swarm.port('s1')
    const lease = { runId: 'run-1', owner: 'holder', ttlMs: TTL }
    const T0 = t.clock.now
    assert.equal(await port.leaseAcquire('run-1', 'holder', TTL), true)
    t.clock.now = T0 + TTL / 6 - 1
    assert.deepEqual(await port.appendEvents([], SCOPE, lease), {
      stop: false,
      held: true,
      wrote: false,
    })
    t.clock.now = T0 + TTL / 6
    assert.deepEqual(await port.appendEvents([], SCOPE, lease), {
      stop: false,
      held: true,
      wrote: true,
    })
    assert.deepEqual(await port.appendEvents([], SCOPE, { ...lease, owner: 'another' }), {
      stop: false,
      held: false,
      wrote: false,
    })
  },
)
