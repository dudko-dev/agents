// A schedule's cron expression: the grammar, the next fire, the shortest interval.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cronProblem, nextFire, parseCron, shortestGap } from '../src/cron.ts'

const T = Date.UTC(2026, 0, 5, 10, 17, 30) // a Monday, 10:17:30 UTC
const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString())
const HOUR = 3_600_000

test('the next fire: minutes, hours, steps, lists, ranges (UTC)', () => {
  assert.equal(iso(nextFire(parseCron('0 * * * *'), T)), '2026-01-05T11:00:00.000Z')
  assert.equal(iso(nextFire(parseCron('30 10 * * *'), T)), '2026-01-05T10:30:00.000Z')
  assert.equal(iso(nextFire(parseCron('15 10 * * *'), T)), '2026-01-06T10:15:00.000Z')
  assert.equal(iso(nextFire(parseCron('0 9-17/4 * * *'), T)), '2026-01-05T13:00:00.000Z')
  assert.equal(iso(nextFire(parseCron('0 0 1,15 * *'), T)), '2026-01-15T00:00:00.000Z')
  assert.equal(iso(nextFire(parseCron('0 6 * 3 *'), T)), '2026-03-01T06:00:00.000Z')
  // Strictly after: a fire exactly now is the next one's.
  assert.equal(
    iso(nextFire(parseCron('0 11 * * *'), Date.UTC(2026, 0, 5, 11))),
    '2026-01-06T11:00:00.000Z',
  )
})

test('days: day of week (7 = Sunday), and both day fields restricted = either', () => {
  assert.equal(iso(nextFire(parseCron('0 8 * * 0'), T)), '2026-01-11T08:00:00.000Z')
  assert.equal(iso(nextFire(parseCron('0 8 * * 7'), T)), '2026-01-11T08:00:00.000Z')
  assert.equal(iso(nextFire(parseCron('0 8 * * 1-5'), T)), '2026-01-06T08:00:00.000Z')
  // The 20th or a Wednesday: Wednesday the 7th comes first.
  assert.equal(iso(nextFire(parseCron('0 8 20 * 3'), T)), '2026-01-07T08:00:00.000Z')
  // 29 February: the next leap year.
  assert.equal(iso(nextFire(parseCron('0 0 29 2 *'), T)), '2028-02-29T00:00:00.000Z')
  assert.equal(nextFire(parseCron('0 0 31 2 *'), T), undefined)
})

test('the grammar refuses what it does not read', () => {
  for (const bad of [
    '',
    '* * * *',
    '* * * * * *',
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    'MON * * * *',
    '*/0 * * * *',
    '5-1 * * * *',
    '@hourly',
    'x'.repeat(101),
  ]) {
    assert.throws(() => parseCron(bad), Error, bad)
  }
})

test('the shortest interval; a schedule more frequent than the floor, or one that never fires, is refused', () => {
  assert.equal(shortestGap(parseCron('0 * * * *'), T), HOUR)
  assert.equal(shortestGap(parseCron('*/30 * * * *'), T), HOUR / 2)
  // Only in January: the gap of 1 h is found though it is far from a summer's now.
  assert.equal(shortestGap(parseCron('0 0,1 1 1 *'), Date.UTC(2026, 6, 1)), HOUR)
  assert.equal(cronProblem('0 * * * *', T, HOUR), undefined)
  assert.equal(cronProblem('0 3 * * *', T, HOUR), undefined)
  assert.match(cronProblem('*/30 * * * *', T, HOUR)!, /every 30 min.*60 min/)
  assert.match(cronProblem('* * * * *', T, HOUR)!, /every 1 min/)
  assert.equal(cronProblem('* * * * *', T, 60_000), undefined)
  assert.match(cronProblem('0 0 31 2 *', T, HOUR)!, /never fires/)
  assert.match(cronProblem('nope', T, HOUR)!, /^cron:/)
})
