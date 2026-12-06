// The executor's triggers, in ONE Durable Object (`TriggersDO`, `idFromName('triggers')`): what
// starts a run besides a person with the operator token.
//
//   - a SCHEDULE: a cron expression (UTC, cron.ts); the object's ALARM fires the due ones
//     (scheduler.ts). Not Workers Cron Triggers: those are fixed in wrangler.jsonc at deploy time,
//     while a schedule here is data an operator adds, pauses and removes through the API.
//   - a WEBHOOK: `POST /v1/hooks/<name>` with its own token (a Worker secret, hooks.ts); its body
//     is the run's input, as untrusted data.
//   - a FILE: the same URL, its body a file kept in the run's object (the run's workspace).
//
// Pure but for the storage and the clock it is given: the unit tests drive it over node:sqlite.
// Its single writer: every change one transaction. Never a token here - a hook's token is a Worker
// secret named after the trigger (`PIPELINE_HOOK_<NAME>`), never stored, never listed.
import { cronProblem, nextFire, parseCron } from './cron.ts'
import type { IStorage } from './sql.ts'

export type TriggerKind = 'schedule' | 'webhook' | 'file'
export type FireOutcome = 'started' | 'skipped' | 'refused' | 'failed'

export interface ITrigger {
  name: string
  kind: TriggerKind
  pipeline: string
  // A version number, or 'latest' (the newest version when it fires).
  version: number | 'latest'
  // A schedule's expression and the request its runs get.
  cron?: string
  input?: string
  paused: boolean
  createdAt: number
  updatedAt: number
  // A schedule's next fire (ms), unless paused.
  nextAt?: number
  lastRunId?: string
  lastFiredAt?: number
  lastOutcome?: FireOutcome
}

export interface IFire {
  at: number
  // The schedule's slot it fired for (ms).
  slot?: number
  outcome: FireOutcome
  runId?: string
  message?: string
}

export interface ITriggerInit {
  name: string
  kind: TriggerKind
  pipeline: string
  version: number | 'latest'
  cron?: string
  input?: string
}

export interface ITriggerLimits {
  maxTriggers: number
  maxSchedules: number
  scheduleMinIntervalMs: number
}

export type TriggerResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: 'not_found' | 'exists' | 'limit' | 'invalid'; message: string }

export const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,39}$/
export const SCHEDULE_INPUT_MAX_CHARS = 10_000
// The fires each trigger keeps (its history).
export const FIRES_KEPT = 20

export interface IDue {
  trigger: ITrigger
  slot: number
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS triggers (name TEXT PRIMARY KEY, kind TEXT NOT NULL,
     pipeline TEXT NOT NULL, version TEXT NOT NULL, cron TEXT, input TEXT,
     paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     next_at INTEGER, last_run_id TEXT, last_fired_at INTEGER, last_outcome TEXT,
     bucket_tokens REAL, bucket_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS fires (name TEXT NOT NULL, n INTEGER NOT NULL, json TEXT NOT NULL,
     PRIMARY KEY (name, n))`,
]

type Row = Record<string, string | number | null>

const triggerOf = (r: Row): ITrigger => ({
  name: String(r.name),
  kind: r.kind as TriggerKind,
  pipeline: String(r.pipeline),
  version: r.version === 'latest' ? 'latest' : Number(r.version),
  ...(r.cron !== null ? { cron: String(r.cron) } : {}),
  ...(r.input !== null ? { input: String(r.input) } : {}),
  paused: Number(r.paused) === 1,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  ...(r.next_at !== null ? { nextAt: Number(r.next_at) } : {}),
  ...(r.last_run_id !== null ? { lastRunId: String(r.last_run_id) } : {}),
  ...(r.last_fired_at !== null ? { lastFiredAt: Number(r.last_fired_at) } : {}),
  ...(r.last_outcome !== null ? { lastOutcome: r.last_outcome as FireOutcome } : {}),
})

export class TriggersCore {
  private readonly storage: IStorage
  private readonly now: () => number
  private ready = false

  constructor(storage: IStorage, now: () => number = Date.now) {
    this.storage = storage
    this.now = now
  }

  private get sql() {
    if (!this.ready) {
      for (const s of SCHEMA) this.storage.sql.exec(s)
      this.ready = true
    }
    return this.storage.sql
  }

  private row(name: string): Row | undefined {
    return this.sql.exec<Row>('SELECT * FROM triggers WHERE name = ?', name).toArray()[0]
  }

  create(init: ITriggerInit, limits: ITriggerLimits): TriggerResult<ITrigger> {
    return this.storage.transactionSync(() => {
      const at = this.now()
      if (!TRIGGER_NAME.test(init.name)) {
        return { ok: false, error: 'invalid', message: 'name: ^[a-z][a-z0-9-]{0,39}$' }
      }
      if (this.row(init.name)) {
        return { ok: false, error: 'exists', message: `a trigger "${init.name}" exists` }
      }
      const count = (kind?: TriggerKind): number =>
        Number(
          (kind
            ? this.sql.exec<{ n: number }>(
                'SELECT count(*) AS n FROM triggers WHERE kind = ?',
                kind,
              )
            : this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM triggers')
          ).one().n,
        )
      if (count() >= limits.maxTriggers) {
        return {
          ok: false,
          error: 'limit',
          message: `at most ${limits.maxTriggers} triggers (MAX_TRIGGERS)`,
        }
      }
      let nextAt: number | null = null
      if (init.kind === 'schedule') {
        if (count('schedule') >= limits.maxSchedules) {
          return {
            ok: false,
            error: 'limit',
            message: `at most ${limits.maxSchedules} schedules (MAX_SCHEDULES)`,
          }
        }
        const problem = cronProblem(init.cron ?? '', at, limits.scheduleMinIntervalMs)
        if (problem) return { ok: false, error: 'invalid', message: problem }
        if (
          typeof init.input !== 'string' ||
          !init.input.trim() ||
          init.input.length > SCHEDULE_INPUT_MAX_CHARS
        ) {
          return {
            ok: false,
            error: 'invalid',
            message: `input: the request each run gets, 1 to ${SCHEDULE_INPUT_MAX_CHARS} characters`,
          }
        }
        nextAt = nextFire(parseCron(init.cron!), at) ?? null
      } else if (init.cron !== undefined || init.input !== undefined) {
        return { ok: false, error: 'invalid', message: 'cron and input belong to a schedule' }
      }
      this.sql.exec(
        `INSERT INTO triggers (name, kind, pipeline, version, cron, input, paused, created_at, updated_at, next_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        init.name,
        init.kind,
        init.pipeline,
        String(init.version),
        init.kind === 'schedule' ? init.cron!.trim() : null,
        init.kind === 'schedule' ? init.input! : null,
        at,
        at,
        nextAt,
      )
      return { ok: true, value: triggerOf(this.row(init.name)!) }
    })
  }

  list(): ITrigger[] {
    return this.sql.exec<Row>('SELECT * FROM triggers ORDER BY name').toArray().map(triggerOf)
  }

  get(name: string): (ITrigger & { fires: IFire[] }) | undefined {
    const r = this.row(name)
    if (!r) return undefined
    const fires = this.sql
      .exec<{ json: string }>('SELECT json FROM fires WHERE name = ? ORDER BY n DESC', name)
      .toArray()
      .map((f) => JSON.parse(f.json) as IFire)
    return { ...triggerOf(r), fires }
  }

  remove(name: string): boolean {
    return this.storage.transactionSync(() => {
      const gone = this.sql.exec('DELETE FROM triggers WHERE name = ?', name).rowsWritten > 0
      this.sql.exec('DELETE FROM fires WHERE name = ?', name)
      return gone
    })
  }

  // Pause or resume. A resumed schedule fires next at its next slot from NOW - the slots it
  // missed while paused are not made up.
  setPaused(name: string, paused: boolean): TriggerResult<ITrigger> {
    return this.storage.transactionSync(() => {
      const r = this.row(name)
      if (!r) return { ok: false, error: 'not_found', message: 'no such trigger' }
      const at = this.now()
      const t = triggerOf(r)
      const nextAt =
        t.kind === 'schedule' && !paused && t.cron
          ? (nextFire(parseCron(t.cron), at) ?? null)
          : null
      this.sql.exec(
        'UPDATE triggers SET paused = ?, updated_at = ?, next_at = ? WHERE name = ?',
        paused ? 1 : 0,
        at,
        t.kind === 'schedule' ? (paused ? null : nextAt) : null,
        name,
      )
      return { ok: true, value: triggerOf(this.row(name)!) }
    })
  }

  // The schedules due at `now`, each moved on to its next slot after now in the same transaction:
  // a slot is handed out once (an alarm that runs again finds nothing), and slots missed while
  // the object slept are not stacked up - one fire, for the latest.
  due(now = this.now()): IDue[] {
    return this.storage.transactionSync(() => {
      const rows = this.sql
        .exec<Row>(
          `SELECT * FROM triggers WHERE kind = 'schedule' AND paused = 0 AND next_at IS NOT NULL AND next_at <= ? ORDER BY next_at, name`,
          now,
        )
        .toArray()
      const out: IDue[] = []
      for (const r of rows) {
        const t = triggerOf(r)
        const c = parseCron(t.cron!)
        // The latest slot at or before now (what fires), then the next one after now.
        let slot = t.nextAt!
        for (let n = 0; n < 100_000; n++) {
          const after = nextFire(c, slot)
          if (after === undefined || after > now) break
          slot = after
        }
        const next = nextFire(c, now)
        this.sql.exec('UPDATE triggers SET next_at = ? WHERE name = ?', next ?? null, t.name)
        out.push({ trigger: { ...t, ...(next !== undefined ? { nextAt: next } : {}) }, slot })
      }
      return out
    })
  }

  // When the alarm should run next: the earliest slot of a schedule that is not paused.
  nextAlarm(): number | undefined {
    const r = this.sql
      .exec<{ t: number | null }>(
        `SELECT min(next_at) AS t FROM triggers WHERE kind = 'schedule' AND paused = 0`,
      )
      .one()
    return r.t === null ? undefined : Number(r.t)
  }

  // A fire, in the trigger's history (the last FIRES_KEPT).
  recordFire(name: string, fire: IFire): void {
    this.storage.transactionSync(() => {
      if (!this.row(name)) return
      const last = this.sql
        .exec<{ n: number | null }>('SELECT max(n) AS n FROM fires WHERE name = ?', name)
        .one().n
      const n = Number(last ?? 0) + 1
      this.sql.exec(
        'INSERT INTO fires (name, n, json) VALUES (?, ?, ?)',
        name,
        n,
        JSON.stringify(fire),
      )
      this.sql.exec('DELETE FROM fires WHERE name = ? AND n <= ?', name, n - FIRES_KEPT)
      this.sql.exec(
        `UPDATE triggers SET last_fired_at = ?, last_outcome = ?,
           last_run_id = coalesce(?, last_run_id) WHERE name = ?`,
        fire.at,
        fire.outcome,
        fire.outcome === 'started' ? (fire.runId ?? null) : null,
        name,
      )
    })
  }

  // A hook call (its token already checked by the Worker): the trigger, if it is a hook that is not
  // paused and its rate allows one more run. A token bucket of `perMinute` runs a minute, full at
  // `perMinute`; a refused call takes nothing.
  hookTake(
    name: string,
    perMinute: number,
  ):
    | { ok: true; trigger: ITrigger }
    | { ok: false; error: 'not_found' | 'paused' | 'rate_limited'; retryAfterS?: number } {
    return this.storage.transactionSync(() => {
      const r = this.row(name)
      if (!r || r.kind === 'schedule') return { ok: false, error: 'not_found' }
      const t = triggerOf(r)
      if (t.paused) return { ok: false, error: 'paused' }
      const at = this.now()
      const rate = perMinute / 60_000
      const tokens =
        r.bucket_tokens === null
          ? perMinute
          : Math.min(perMinute, Number(r.bucket_tokens) + (at - Number(r.bucket_at)) * rate)
      if (tokens < 1) {
        return {
          ok: false,
          error: 'rate_limited',
          retryAfterS: Math.ceil((1 - tokens) / rate / 1000),
        }
      }
      this.sql.exec(
        'UPDATE triggers SET bucket_tokens = ?, bucket_at = ? WHERE name = ?',
        tokens - 1,
        at,
        name,
      )
      return { ok: true, trigger: t }
    })
  }
}
