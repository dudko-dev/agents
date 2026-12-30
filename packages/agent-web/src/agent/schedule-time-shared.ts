/**
 * When a schedule comes due (`createSchedules`): the kinds of it, and the times of day of a person's
 * own time zone, daylight saving time included. Pure, no imports; the zone and "now" are the host's.
 *
 * This file is a COPY, byte for byte, in `@dudko.dev/agent` (`src/schedule-time-shared.ts`) and
 * `@dudko.dev/agent-web` (`src/agent/schedule-time-shared.ts`): change both. The Node package's
 * `tests/schedules-shared.test.ts` compares the two files and tests the rules here.
 */

/** What makes a schedule fire. Times are epoch milliseconds, `time` is "HH:mm" in `zone`. */
export type ScheduleWhen =
  | { kind: 'once'; at: number }
  /** Every `step` ms, counted from `from`: a late firing does not move the later ones. */
  | { kind: 'every'; step: number; from: number }
  /** At a time of day; `days` are ISO weekdays (1 = Monday ... 7 = Sunday), every day without it. */
  | { kind: 'daily'; time: string; days?: number[]; zone: string }
  /** Once, when all of these tasks are over. */
  | { kind: 'finished'; tasks: string[] }
  /** Each time one of these tasks (none named: any of the chat's) has waited `after` ms for the person. */
  | { kind: 'waiting'; tasks: string[]; after: number }

export interface WallTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const DAY_MS = 86_400_000

const formats = new Map<string, Intl.DateTimeFormat>()
const formatOf = (zone: string): Intl.DateTimeFormat => {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formats.set(zone, format)
  }
  return format
}

export const isTimeZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone) return false
  try {
    formatOf(zone)
    return true
  } catch {
    return false
  }
}

/** What the clock on the wall shows in `zone`. */
export const wallTimeOf = (ms: number, zone: string): WallTime => {
  const parts: Record<string, number> = {}
  for (const { type, value } of formatOf(zone).formatToParts(ms)) parts[type] = Number(value)
  const { year, month, day, hour, minute, second } = parts
  return { year, month, day, hour, minute, second }
}

const utcOf = (w: WallTime): number =>
  Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)

/** How far the wall clock of `zone` is ahead of UTC at `ms`. */
const offsetAt = (ms: number, zone: string): number =>
  utcOf(wallTimeOf(ms, zone)) - Math.floor(ms / 1000) * 1000

/**
 * The moment the wall clock of `zone` shows `wall`. A time the clocks skip (spring) is as much
 * later as they skip: 02:30 is 03:30. Of a time they show twice (autumn) it is the first.
 */
export const instantOf = (wall: WallTime, zone: string): number => {
  const utc = utcOf(wall)
  const before = offsetAt(utc - DAY_MS, zone)
  const real = [before, offsetAt(utc + DAY_MS, zone)]
    .map((offset) => utc - offset)
    .filter((ms) => utcOf(wallTimeOf(ms, zone)) === utc)
  return real.length ? Math.min(...real) : utc - before
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ]([01]?\d|2[0-3]):([0-5]\d)$/

/** "HH:mm", or undefined when it is no time of day. */
export const timeOfDay = (text: string): string | undefined => {
  const found = TIME.exec(text.trim())
  return found ? `${found[1].padStart(2, '0')}:${found[2]}` : undefined
}

/** "YYYY-MM-DDTHH:mm" on the wall clock of `zone`; undefined when it is none (30 February). */
export const dateTimeOf = (text: string, zone: string): number | undefined => {
  const found = DATE_TIME.exec(text.trim())
  if (!found) return undefined
  const [year, month, day, hour, minute] = found.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined
  return instantOf({ year, month, day, hour, minute, second: 0 }, zone)
}

const two = (n: number): string => String(n).padStart(2, '0')

/** "YYYY-MM-DD HH:mm" on the wall clock of `zone`. */
export const localTime = (ms: number, zone: string): string => {
  const w = wallTimeOf(ms, zone)
  return `${w.year}-${two(w.month)}-${two(w.day)} ${two(w.hour)}:${two(w.minute)}`
}

/** When it comes due next, strictly after `after`; undefined: never, or an event decides. */
export const nextDue = (when: ScheduleWhen, after: number): number | undefined => {
  if (when.kind === 'once') return when.at > after ? when.at : undefined
  if (when.kind === 'every') {
    const steps = Math.max(1, Math.floor((after - when.from) / when.step) + 1)
    return when.from + steps * when.step
  }
  if (when.kind !== 'daily') return undefined
  const [hour, minute] = when.time.split(':').map(Number)
  const today = wallTimeOf(after, when.zone)
  // From yesterday: a time the clocks skipped may lie on the next day.
  for (let i = -1; i <= 8; i += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i))
    if (when.days && !when.days.includes(date.getUTCDay() || 7)) continue
    const ms = instantOf(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
        second: 0,
      },
      when.zone,
    )
    if (ms > after) return ms
  }
  return undefined
}

/** How often it came due from `first` (which is one of its times) to `until`, and the last time. */
export const dueTimes = (
  when: ScheduleWhen,
  first: number,
  until: number,
): { count: number; last: number } => {
  if (first > until) return { count: 0, last: first }
  if (when.kind === 'every') {
    const more = Math.floor((until - first) / when.step)
    return { count: more + 1, last: first + more * when.step }
  }
  let count = 1
  let last = first
  for (let next = nextDue(when, last); next !== undefined && next <= until;) {
    count += 1
    last = next
    next = nextDue(when, last)
  }
  return { count, last }
}
