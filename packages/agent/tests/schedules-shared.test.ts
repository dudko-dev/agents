import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  dateTimeOf,
  dueTimes,
  instantOf,
  isTimeZone,
  localTime,
  nextDue,
  timeOfDay,
  type ScheduleWhen,
} from '../src/schedule-time-shared.ts'

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

test('copy: schedule-time-shared.ts is the browser sibling’s, byte for byte', () => {
  assert.equal(
    readFileSync(here('../src/schedule-time-shared.ts'), 'utf8'),
    readFileSync(here('../../agent-web/src/agent/schedule-time-shared.ts'), 'utf8'),
  )
})

for (const name of ['schedules-shared', 'schedules']) {
  test(`copy: ${name}.ts is the browser sibling’s but for the paths of its imports`, () => {
    const imports = (text: string): string =>
      text.replace(/ from '\.\.?\/([\w-]+)\.[jt]s'/g, " from '$1'")
    assert.equal(
      imports(readFileSync(here(`../src/${name}.ts`), 'utf8')),
      imports(readFileSync(here(`../../agent-web/src/agent/${name}.ts`), 'utf8')),
    )
  })
}

const at = (iso: string): number => Date.parse(iso)
const daily = (time: string, zone: string, days?: number[]): ScheduleWhen => ({
  kind: 'daily',
  time,
  zone,
  ...(days ? { days } : {}),
})

test('time: a daily time keeps to the wall clock when the clocks change', () => {
  const berlin = daily('09:00', 'Europe/Berlin')
  // Winter: UTC+1; summer time begins on 2026-03-29.
  assert.equal(nextDue(berlin, at('2026-03-27T12:00:00Z')), at('2026-03-28T08:00:00Z'))
  assert.equal(nextDue(berlin, at('2026-03-28T08:00:00Z')), at('2026-03-29T07:00:00Z'))
  // And ends on 2026-10-25.
  assert.equal(nextDue(berlin, at('2026-10-24T07:00:00Z')), at('2026-10-25T08:00:00Z'))
})

test('time: a skipped time is later by what was skipped, a repeated one is the first', () => {
  const newYork = 'America/New_York'
  assert.equal(dateTimeOf('2026-03-08T02:30', newYork), at('2026-03-08T07:30:00Z'))
  assert.equal(localTime(at('2026-03-08T07:30:00Z'), newYork), '2026-03-08 03:30')
  assert.equal(dateTimeOf('2026-11-01T01:30', newYork), at('2026-11-01T05:30:00Z'))
  // Each day once, through both changes.
  const { count } = dueTimes(
    daily('02:30', newYork),
    dateTimeOf('2026-01-01T02:30', newYork) as number,
    dateTimeOf('2026-12-31T02:30', newYork) as number,
  )
  assert.equal(count, 365)
})

test('time: zones with odd offsets, and across the date line', () => {
  assert.equal(dateTimeOf('2026-06-01T09:00', 'Asia/Kathmandu'), at('2026-06-01T03:15:00Z'))
  assert.equal(dateTimeOf('2026-06-01T09:00', 'Pacific/Kiritimati'), at('2026-05-31T19:00:00Z'))
  assert.equal(
    nextDue(daily('00:10', 'Pacific/Kiritimati'), at('2026-05-31T10:05:00Z')),
    at('2026-05-31T10:10:00Z'),
  )
  const wall = { year: 2026, month: 6, day: 1, hour: 0, minute: 0, second: 0 }
  assert.equal(instantOf(wall, 'UTC'), at('2026-06-01T00:00:00Z'))
})

test('time: weekdays', () => {
  const weekdays = daily('09:00', 'UTC', [1, 2, 3, 4, 5])
  // 2026-06-05 is a Friday.
  assert.equal(nextDue(weekdays, at('2026-06-05T09:00:00Z')), at('2026-06-08T09:00:00Z'))
  const sunday = daily('09:00', 'UTC', [7])
  assert.equal(nextDue(sunday, at('2026-06-07T09:00:00Z')), at('2026-06-14T09:00:00Z'))
})

test('time: a repeating one is counted from its start, however late a firing is', () => {
  const every: ScheduleWhen = { kind: 'every', step: 300_000, from: 1_000 }
  assert.equal(nextDue(every, 1_000), 301_000)
  assert.equal(nextDue(every, 301_000), 601_000)
  assert.equal(nextDue(every, 350_000), 601_000)
  assert.deepEqual(dueTimes(every, 301_000, 1_300_000), { count: 4, last: 1_201_000 })
  assert.deepEqual(dueTimes(every, 301_000, 300_999), { count: 0, last: 301_000 })
  assert.equal(nextDue({ kind: 'once', at: 5 }, 5), undefined)
  assert.equal(nextDue({ kind: 'finished', tasks: [] }, 5), undefined)
})

test('time: what is no time is refused', () => {
  assert.equal(timeOfDay('9:05'), '09:05')
  for (const bad of ['24:00', '9:5', '18', '18:60', '']) assert.equal(timeOfDay(bad), undefined)
  for (const bad of ['2026-02-30T10:00', '2026-13-01T10:00', '2026-06-01', 'tomorrow'])
    assert.equal(dateTimeOf(bad, 'UTC'), undefined)
  assert.equal(isTimeZone('Europe/Belgrade'), true)
  for (const bad of ['Mars/Base', '', undefined]) assert.equal(isTimeZone(bad), false)
})
