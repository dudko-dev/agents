// The run's lease as a step keeps it (src/steps.ts `createLeaseRenewer`, the event writer's
// batches, host.ts `appendEvents` / `heartbeat`), on a clock of the test's own: what the core's
// renew is answered must stay TRUE of the lease in the object. The lease runs out at its `until` -
// one TTL after its last WRITE, by the object's clock; the core renews every TTL / 3 and takes a
// renew that throws as a lost lease. So:
//   - a renew the object does not answer stands on the last write it CONFIRMED - while the next
//     renew still comes inside that write's TTL, and not a moment longer; a lease it said was not
//     held stays not held;
//   - every batch answer that says held is a write of the lease (unlike examples/swarm-gcp's, a
//     batch here cannot answer without writing), so a renew that stands on a batch for a third of
//     the TTL leaves a healthy holder writing at least every 2 * TTL / 3.
// The core's cadence is played by the test (a renew every TTL / 3), so the worst moments for a
// batch can be picked exactly; tests/steps.test.ts drives the same through the real core.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentEvent } from '@dudko.dev/agent'
import {
  createEventWriter,
  createLeaseRenewer,
  isStoreBusy,
  leaseSkipMs,
  type IEventWriter,
  type ISessionPort,
  type StopScope,
} from '../src/steps.ts'
import type { ISql } from '../src/sql.ts'
import { message, OPTIONS, testHost, type ITestHost } from './helpers/host.ts'

const SCOPE: StopScope = { turn: 1, k: 0 }
const TTL = 3000

// What a Durable Object stub throws for a call that got no answer.
const lost = (): Error => Object.assign(new Error('Network connection lost.'), { retryable: true })
const overloaded = (): Error =>
  Object.assign(new Error('Durable Object is overloaded. Too many requests queued.'), {
    overloaded: true,
  })
// What the object's own code threw (a bug, a storage error): an answer of sorts, not a silence.
const remote = (): Error =>
  Object.assign(new Error('SQLITE_ERROR: no such table'), { remote: true })

const noBatches: Pick<IEventWriter, 'renewedWithin' | 'lastRenew'> = {
  renewedWithin: () => undefined,
  lastRenew: () => undefined,
}

const event = (seq: number): AgentEvent =>
  ({ type: 'log', level: 'info', message: 'tick', runId: 'run-1', attempt: 1, seq }) as AgentEvent

test('what an unanswered call is: the stub errors that say nothing of the lease', () => {
  assert.equal(isStoreBusy(lost()), true)
  assert.equal(isStoreBusy(overloaded()), true)
  assert.equal(isStoreBusy(remote()), false)
  assert.equal(isStoreBusy(new Error('Network connection lost.')), false, 'by its flags only')
  assert.equal(isStoreBusy(Object.assign(new Error('x'), { retryable: 'yes' })), false)
  assert.equal(isStoreBusy(undefined), false)
  assert.equal(isStoreBusy(null), false)
})

test('a renew the object does not answer stands on the last confirmed write - only while the next renew comes inside its TTL', async () => {
  let now = 50_000
  let failing: (() => Error) | undefined
  let held = true
  const answered: number[] = []
  const logged: string[] = []
  let batch: { held: boolean; at: number } | undefined
  const renewer = createLeaseRenewer({
    port: {
      heartbeat: async () => {
        if (failing) throw failing()
        answered.push(now)
        return { held, stop: false }
      },
    },
    writer: () => ({ renewedWithin: () => undefined, lastRenew: () => batch }),
    bound: () => 'run-1',
    scope: SCOPE,
    owner: 'a',
    ttlMs: TTL,
    clock: () => now,
    onStop: () => {},
    log: (_level, msg, fields) => void logged.push(`${msg} ${JSON.stringify(fields)}`),
  })
  // The take wrote the lease at 50_000; it runs out at 53_000.
  renewer.confirmed(true, now)
  failing = lost
  now += 1000
  assert.equal(await renewer.renew('run-1'), true, 'the take stands: the next renew is at 52_000')
  now += 999
  assert.equal(await renewer.renew('run-1'), true, 'the next renew is at 52_999: still inside')
  now += 1
  // The next renew would come at 53_000, when the lease runs out: the core is told now, and gives
  // the run up before a newer attempt may take it.
  await assert.rejects(renewer.renew('run-1'), /connection lost/)
  // An answer is the new last write.
  failing = undefined
  assert.equal(await renewer.renew('run-1'), true)
  assert.deepEqual(answered, [52_000])
  failing = overloaded
  now += 1999
  assert.equal(await renewer.renew('run-1'), true)
  now += 1
  await assert.rejects(renewer.renew('run-1'), /overloaded/)
  // A batch's renew is a write too: the latest of the two counts.
  batch = { held: true, at: now }
  failing = lost
  now += 1999
  assert.equal(await renewer.renew('run-1'), true, "the batch's write stands")
  now += 1
  await assert.rejects(renewer.renew('run-1'), /connection lost/)
  // Not unanswered (the object's own error): to the core at once, whatever the time.
  failing = undefined
  batch = undefined
  assert.equal(await renewer.renew('run-1'), true)
  failing = remote
  now += 1
  await assert.rejects(renewer.renew('run-1'), /SQLITE_ERROR/)
  // A lease the object said was LOST is not made held by a renew it does not answer - nor by a
  // batch that said so.
  failing = undefined
  held = false
  assert.equal(await renewer.renew('run-1'), false)
  failing = lost
  now += 1
  await assert.rejects(renewer.renew('run-1'), /connection lost/)
  held = true
  failing = undefined
  assert.equal(await renewer.renew('run-1'), true)
  batch = { held: false, at: now + 1 }
  now += 2
  failing = lost
  await assert.rejects(renewer.renew('run-1'), /connection lost/, 'the refusal is the latest')
  assert.ok(logged.length >= 3 && logged.every((l) => l.includes('the last one stands')))
})

test('an event batch stands for a renew for a third of the TTL; a refusal at once', async () => {
  let now = 10_000
  let answer: { stop: boolean; held?: boolean } = { stop: false, held: true }
  const port = { appendEvents: async () => answer } as unknown as ISessionPort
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
  assert.equal(leaseSkipMs(TTL), 1000)
  writer.push(event(1))
  await writer.flush()
  assert.equal(writer.renewedWithin(leaseSkipMs(TTL)), true)
  assert.deepEqual(writer.lastRenew(), { held: true, at: 10_000 })
  now += 999
  assert.equal(writer.renewedWithin(leaseSkipMs(TTL)), true)
  now += 1
  assert.equal(writer.renewedWithin(leaseSkipMs(TTL)), undefined, 'a third old: the renew asks')
  answer = { stop: false, held: false }
  writer.push(event(2))
  await writer.flush()
  assert.equal(writer.renewedWithin(leaseSkipMs(TTL)), false)
  assert.deepEqual(writer.lastRenew(), { held: false, at: 11_000 })
  // A batch sent before the run was bound renews nothing.
  answer = { stop: false }
  writer.push(event(3))
  await writer.flush()
  assert.deepEqual(writer.lastRenew(), { held: false, at: 11_000 })
})

// --- on the object ------------------------------------------------------------------------------

const RUN = 'run-1'

const hostWithTurn = async (): Promise<ITestHost> => {
  const t = testHost({ leaseTtlMs: TTL })
  t.host.create('s1', OPTIONS, message('hello'))
  await t.drain()
  return t
}

const untilOf = (t: ITestHost): number | undefined =>
  (t.storage.sql as ISql)
    .exec<{ until: number }>('SELECT until FROM lease WHERE run_id = ?', RUN)
    .toArray()[0]?.until

// The object's methods made async (an RPC stub's shape).
const portOf = (t: ITestHost): ISessionPort =>
  new Proxy(t.host, {
    get: (target, name) => {
      const v = (target as unknown as Record<string | symbol, unknown>)[name]
      return typeof v === 'function' ? async (...args: unknown[]) => v.apply(target, args) : v
    },
  }) as unknown as ISessionPort

// H3, part 2, on this platform: a batch answer that stood for a renew while it had written
// nothing would let the lease go unwritten for most of a TTL under a healthy holder (what
// examples/swarm-gcp's did). Here it cannot: the object renews the lease with every batch that
// carries it, however recent the last write.
test('every event batch answer that says held is a write of the lease: its until is the object clock + TTL', async () => {
  const t = await hostWithTurn()
  const lease = { runId: RUN, owner: 'holder', ttlMs: TTL }
  const T0 = t.clock.now
  assert.equal(t.host.leaseAcquire(RUN, 'holder', TTL), true)
  assert.equal(untilOf(t), T0 + TTL)
  // The same millisecond, one after, a moment before the skip window ends, long after.
  for (const at of [0, 0, 1, leaseSkipMs(TTL) - 1, leaseSkipMs(TTL), TTL - 1]) {
    t.clock.now = T0 + at
    const answer = t.host.appendEvents([], SCOPE, lease)
    assert.deepEqual(answer, { stop: false, held: true }, `at +${at}`)
    assert.equal(untilOf(t), t.clock.now + TTL, `the batch at +${at} wrote the lease`)
  }
  // A batch of another owner says not held, and writes nothing.
  const before = untilOf(t)
  t.clock.now += 1
  assert.deepEqual(t.host.appendEvents([], SCOPE, { ...lease, owner: 'another' }), {
    stop: false,
    held: false,
  })
  assert.equal(untilOf(t), before)
  // Revoked (a newer attempt asked for the run): the holder's batch says not held, writes nothing.
  assert.equal(t.host.leaseAcquire(RUN, 'newer', TTL), false)
  t.clock.now += 1
  assert.deepEqual(t.host.appendEvents([], SCOPE, lease), { stop: false, held: false })
  assert.equal(untilOf(t), before)
  // The heartbeat likewise: held only while it writes.
  assert.deepEqual(t.host.heartbeat(SCOPE, RUN, 'holder', TTL), { held: false, stop: false })
  assert.equal(untilOf(t), before)
})

// The worst moments for a batch: one that renews just after a write (so the next renew stands on
// it), one just inside the window before a renew, a stream of them.
const SCRIPTS: Record<string, [kind: 'renew' | 'batch', at: number][]> = {
  'a batch just after a renew wrote': [
    ['renew', 1000],
    ['batch', 1001],
    ['renew', 2000],
    ['renew', 3000],
    ['renew', 4000],
  ],
  'a batch just inside the window before a renew': [
    ['renew', 1000],
    ['batch', 1001],
    ['batch', 1999],
    ['renew', 2000],
    ['renew', 3000],
    ['renew', 4000],
  ],
  'batches that keep every renew standing on them': [
    ['renew', 1000],
    ['batch', 1001],
    ['renew', 2000],
    ['batch', 2001],
    ['renew', 3000],
    ['batch', 3001],
    ['renew', 4000],
    ['renew', 5000],
  ],
}

test('a healthy holder writes its lease at least every 2 * TTL / 3, whatever the batches do: it always has a third of the TTL to spare', async () => {
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const t = await hostWithTurn()
    const port = portOf(t)
    const T0 = t.clock.now
    const at = (ms: number): void => {
      t.clock.now = T0 + ms
    }
    const clock = (): number => t.clock.now
    const writer = createEventWriter(port, {
      stream: 's1',
      turn: 1,
      attemptBase: 0,
      maxEventBytes: 262_144,
      flushMs: 60_000,
      scope: SCOPE,
      onStop: () => {},
      lease: () => ({ runId: RUN, owner: 'holder', ttlMs: TTL }),
      now: clock,
    })
    const renewer = createLeaseRenewer({
      port,
      writer: () => writer,
      bound: () => RUN,
      scope: SCOPE,
      owner: 'holder',
      ttlMs: TTL,
      clock,
      onStop: () => {},
      log: () => {},
    })
    at(0)
    assert.equal(await port.leaseAcquire(RUN, 'holder', TTL), true)
    renewer.confirmed(true, clock())
    const writtenAt = (): number => untilOf(t)! - TTL
    let worst = 0
    let seq = 0
    for (const [kind, ms] of script) {
      at(ms)
      worst = Math.max(worst, clock() - writtenAt())
      if (kind === 'batch') {
        writer.push(event((seq += 1)))
        await writer.flush()
        continue
      }
      // The core's renew - and a stall of just under a third of the TTL after it: the lease has
      // not run out by its end.
      assert.equal(await renewer.renew(RUN), true, `${name}: the renew at ${ms}`)
      const end = ms + Math.floor(TTL / 3) - 1
      assert.ok(
        untilOf(t)! > T0 + end,
        `${name}: the lease ran out (${untilOf(t)! - T0}) during a stall to ${end}`,
      )
    }
    assert.ok(worst < (2 * TTL) / 3, `${name}: the lease went ${worst} ms unwritten`)
  }
})

// What a stop costs: the core's renew that stands on a batch's answer from just before the stop
// learns nothing of it; the renew after it asks the object. So a stop reaches a step that streams
// nothing at the latest two thirds of a TTL after it was made (one that streams: with its next
// batch).
test('a stop reaches a quiet step within 2 * TTL / 3: the renew that stood on an older batch, then the one that asked', async () => {
  let now = 0
  let stopping = false
  let stopped: number | undefined
  const asked: number[] = []
  const port = {
    appendEvents: async () => ({ stop: stopping, held: true }),
    heartbeat: async () => {
      asked.push(now)
      return { held: true, stop: stopping }
    },
  } as unknown as ISessionPort
  const writer = createEventWriter(port, {
    stream: 's1',
    turn: 1,
    attemptBase: 0,
    maxEventBytes: 262_144,
    flushMs: 60_000,
    scope: SCOPE,
    onStop: () => (stopped ??= now),
    lease: () => ({ runId: RUN, owner: 'a', ttlMs: TTL }),
    now: () => now,
  })
  const renewer = createLeaseRenewer({
    port,
    writer: () => writer,
    bound: () => RUN,
    scope: SCOPE,
    owner: 'a',
    ttlMs: TTL,
    clock: () => now,
    onStop: () => (stopped ??= now),
    log: () => {},
  })
  // The core renews at 1000, 2000, 3000; the run's last batch went at 1001, the stop came at 1002.
  now = 1000
  assert.equal(await renewer.renew(RUN), true)
  now = 1001
  writer.push(event(1))
  await writer.flush()
  now = 1002
  stopping = true
  now = 2000
  assert.equal(await renewer.renew(RUN), true, 'stands on the batch: the object is not asked')
  assert.equal(stopped, undefined, 'the stop is not heard yet')
  now = 3000
  assert.equal(await renewer.renew(RUN), true)
  assert.equal(stopped, 3000)
  assert.deepEqual(asked, [1000, 3000])
  assert.ok(stopped - 1002 < (2 * TTL) / 3, 'within two thirds of the TTL')
})
