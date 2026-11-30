// counter.ts: the exact counters (security boundary: the day's budget, the e-mail caps, a token's
// single use).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expire, seeOnce, takeCount } from '../src/counter.ts'
import { memoryCounter } from './helpers/counter.ts'

const NOW = 1_000_000

test('guard: take counts exactly up to the cap, then refuses without moving the count', async () => {
  const st = memoryCounter()
  for (let i = 1; i <= 3; i++) {
    assert.deepEqual(await takeCount(st, 'k', 3, NOW + 10_000, NOW), { ok: true, n: i })
  }
  assert.deepEqual(await takeCount(st, 'k', 3, NOW + 10_000, NOW), { ok: false, n: 3 })
  assert.deepEqual(await takeCount(st, 'k', 3, NOW + 10_000, NOW + 1), { ok: false, n: 3 })
  // Another key is its own count.
  assert.deepEqual(await takeCount(st, 'other', 3, NOW + 10_000, NOW), { ok: true, n: 1 })
})

test('guard: a count lives until its end, not past it; a cap of 0 refuses everything', async () => {
  const st = memoryCounter()
  assert.equal((await takeCount(st, 'k', 1, NOW + 100, NOW)).ok, true)
  assert.equal((await takeCount(st, 'k', 1, NOW + 100, NOW + 99)).ok, false)
  // A later take does not move the end: still refused until NOW + 100.
  assert.equal((await takeCount(st, 'k', 1, NOW + 5000, NOW + 50)).ok, false)
  assert.equal((await takeCount(st, 'k', 1, NOW + 5000, NOW + 100)).ok, true)
  assert.equal((await takeCount(st, 'zero', 0, NOW + 100, NOW)).ok, false)
})

test('guard: once is true the first time only, until its end', async () => {
  const st = memoryCounter()
  assert.equal(await seeOnce(st, 't', NOW + 300, NOW), true)
  assert.equal(await seeOnce(st, 't', NOW + 300, NOW + 299), false)
  assert.equal(await seeOnce(st, 't', NOW + 600, NOW + 300), true)
})

test('the alarm: ended keys go; an object with none left deletes its storage', async () => {
  const st = memoryCounter()
  await takeCount(st, 'a', 5, NOW + 100, NOW)
  assert.deepEqual(st.alarms, [NOW + 100])
  await takeCount(st, 'b', 5, NOW + 200, NOW)
  await expire(st, NOW + 100)
  assert.equal(st.cleared, 0)
  assert.equal(st.alarms.at(-1), NOW + 200)
  await expire(st, NOW + 200)
  assert.equal(st.cleared, 1)
})
