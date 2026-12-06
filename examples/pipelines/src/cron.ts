// A schedule's cron expression: the five standard fields (minute hour day-of-month month
// day-of-week), in UTC. Numbers, `*`, ranges (`1-5`), steps (`*/15`, `0-30/10`) and lists
// (`1,15,30`); a day-of-week of 7 is Sunday, as 0. Both day fields restricted: a day matching
// EITHER fires (the classic cron rule). No names (`MON`, `JAN`), no seconds, no `@hourly`: a
// short grammar, refused when it is anything else. Pure: no clock, the caller passes the time.

export interface ICron {
  minutes: number[]
  hours: number[]
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  domRestricted: boolean
  dowRestricted: boolean
}

export const CRON_MAX_CHARS = 100
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
// How far `nextFire` looks (a 29 February schedule fires within four years and a day).
const LOOKAHEAD_DAYS = 4 * 366 + 1

const FIELDS: [string, number, number][] = [
  ['minute', 0, 59],
  ['hour', 0, 23],
  ['day of month', 1, 31],
  ['month', 1, 12],
  ['day of week', 0, 7],
]

const fieldOf = (text: string, name: string, min: number, max: number): number[] => {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part)
    if (!m) throw new Error(`${name}: "${part}" is not a number, a range, a step or *`)
    const star = m[1] === '*'
    const lo = star ? min : Number(m[2])
    // `n/step` runs from n to the field's end, as cron reads it.
    const hi = star ? max : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? max : lo
    const step = m[4] !== undefined ? Number(m[4]) : 1
    if (lo < min || hi > max || lo > hi) throw new Error(`${name}: ${part} is out of ${min}-${max}`)
    if (step < 1) throw new Error(`${name}: a step is at least 1`)
    for (let v = lo; v <= hi; v += step) out.add(v)
  }
  return [...out].sort((a, b) => a - b)
}

/** The expression parsed, or an Error saying what is wrong with it. */
export const parseCron = (expr: string): ICron => {
  if (typeof expr !== 'string' || expr.length > CRON_MAX_CHARS) {
    throw new Error(`a cron expression is a string of at most ${CRON_MAX_CHARS} characters`)
  }
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) {
    throw new Error('five fields: minute hour day-of-month month day-of-week (UTC)')
  }
  const [mi, h, dom, mo, dow] = parts.map((p, i) => fieldOf(p, ...FIELDS[i]!)) as [
    number[],
    number[],
    number[],
    number[],
    number[],
  ]
  return {
    minutes: mi,
    hours: h,
    days: new Set(dom),
    months: new Set(mo),
    weekdays: new Set(dow.map((d) => d % 7)),
    domRestricted: !parts[2]!.startsWith('*'),
    dowRestricted: !parts[4]!.startsWith('*'),
  }
}

const dayMatches = (c: ICron, d: Date): boolean => {
  if (!c.months.has(d.getUTCMonth() + 1)) return false
  const dom = c.days.has(d.getUTCDate())
  const dow = c.weekdays.has(d.getUTCDay())
  if (c.domRestricted && c.dowRestricted) return dom || dow
  if (c.domRestricted) return dom
  if (c.dowRestricted) return dow
  return true
}

/** The first time (ms, a whole minute) strictly after `after` the expression fires; none: undefined. */
export const nextFire = (c: ICron, after: number): number | undefined => {
  const start = Math.floor(after / MINUTE) * MINUTE + MINUTE
  const startDay = Math.floor(start / DAY) * DAY
  for (let i = 0; i <= LOOKAHEAD_DAYS; i++) {
    const day = startDay + i * DAY
    if (!dayMatches(c, new Date(day))) continue
    for (const h of c.hours) {
      for (const m of c.minutes) {
        const t = day + h * 60 * MINUTE + m * MINUTE
        if (t >= start) return t
      }
    }
  }
  return undefined
}

/**
 * The shortest gap between two fires of the expression, looked at over the next `fires` fires or
 * two years from `from` (whichever comes first) - or undefined when it fires at most once there.
 * Stops early at the first gap under `floorMs`.
 */
export const shortestGap = (
  c: ICron,
  from: number,
  floorMs = 0,
  fires = 1000,
): number | undefined => {
  const horizon = from + 2 * 366 * DAY
  let prev = nextFire(c, from)
  let shortest: number | undefined
  for (let n = 0; prev !== undefined && n < fires; n++) {
    const next = nextFire(c, prev)
    if (next === undefined || next > horizon) break
    const gap = next - prev
    if (shortest === undefined || gap < shortest) shortest = gap
    if (shortest < floorMs) break
    prev = next
  }
  return shortest
}

/** Why a schedule's expression is refused (never fires; fires more often than `minIntervalMs`). */
export const cronProblem = (
  expr: string,
  now: number,
  minIntervalMs: number,
): string | undefined => {
  let c: ICron
  try {
    c = parseCron(expr)
  } catch (err) {
    return `cron: ${(err as Error).message}`
  }
  if (nextFire(c, now) === undefined) return 'cron: it never fires'
  const gap = shortestGap(c, now, minIntervalMs)
  if (gap !== undefined && gap < minIntervalMs) {
    return `cron: it fires every ${Math.round(gap / MINUTE)} min; the shortest interval here is ${Math.round(minIntervalMs / MINUTE)} min (SCHEDULE_MIN_INTERVAL_MINUTES)`
  }
  return undefined
}
