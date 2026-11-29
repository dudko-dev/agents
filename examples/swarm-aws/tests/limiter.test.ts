// sharedLimits on this platform (src/limiter.ts): the math (examples/swarm's, unchanged) and the
// attempt's side - a wait, then a refusal beyond LIMITER_MAX_WAIT_MS. The bucket's document, its
// transaction and the database's clock are in tests/store.test.ts (the emulator).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bucketOf,
  createSharedLimits,
  RateLimitRefusal,
  refill,
  takeOrWait,
  type IBucketState,
} from '../src/limiter.ts'

const call = { stage: 'executor' as const, modelId: 'm', provider: 'p' }

test('the bucket: taken, refilled by the clock, never above capacity, never back in time', () => {
  const cfg = { capacity: 2, refillPerSecond: 1 }
  let s: IBucketState = { tokens: 2, updatedMs: 0 }
  for (const expected of [true, true, false]) {
    const d = takeOrWait(s, 0, 1, cfg)
    assert.equal(d.take, expected)
    s = d.state
  }
  const wait = takeOrWait(s, 0, 1, cfg)
  assert.ok(!wait.take && wait.waitMs === 1000)
  assert.equal(takeOrWait(s, 1000, 1, cfg).take, true)
  assert.equal(refill(s, 100_000, cfg).tokens, 2, 'capped at the capacity')
  assert.deepEqual(refill({ tokens: 1, updatedMs: 500 }, 100, cfg), { tokens: 1, updatedMs: 500 })
  assert.equal(bucketOf(call, 'global'), 'global')
  assert.equal(bucketOf(call, 'model'), 'p:m')
})

test('the attempt waits for a token, and refuses a wait beyond the limit', async () => {
  let now = 0
  const buckets = new Map<string, IBucketState>()
  const take = async (
    bucket: string,
    cost: number,
    cfg: { capacity: number; refillPerSecond: number },
  ) => {
    const d = takeOrWait(
      buckets.get(bucket) ?? { tokens: cfg.capacity, updatedMs: now },
      now,
      cost,
      cfg,
    )
    buckets.set(bucket, d.state)
    return d
  }
  const slept: number[] = []
  const limitsOf = (refillPerSecond: number) =>
    createSharedLimits(
      take,
      { capacity: 1, refillPerSecond, scope: 'model', maxWaitMs: 1500 },
      async (ms) => {
        slept.push(ms)
        now += ms
      },
    )
  const signal = new AbortController().signal
  const waits = limitsOf(1)
  await waits.beforeModelCall(call, { signal })
  await waits.beforeModelCall(call, { signal })
  assert.deepEqual(slept, [1000], 'the second call waited for the refill')
  const slow = limitsOf(0.001)
  await slow.beforeModelCall({ ...call, modelId: 'other' }, { signal })
  await assert.rejects(
    async () => slow.beforeModelCall({ ...call, modelId: 'other' }, { signal }),
    (err: unknown) => err instanceof RateLimitRefusal && /p:other/.test(err.message),
  )
  assert.deepEqual(slept, [1000], 'a refusal waits for nothing')
})
