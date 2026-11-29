// Why a turn did not end the way a test expected - for the failure message. A CI log shows the
// assertion and nothing of the workers (they are child processes) or of Temporal's side of the
// turn; this collects what answers "why": the `turn.ended` payload, the turn activity's attempts
// as Temporal recorded them (who started the last one, each timeout / failure), the session's run
// rows, its error events, and the tail of each worker's output.
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import type { TestWorkflowEnvironment } from '@temporalio/testing'
import type pg from 'pg'
import { workflowIdOf } from 'swarm-shared'

const TAIL_BYTES = 6000
const tails = new WeakMap<ChildProcess, { out: string }>()

// Keep the end of a child's stdout + stderr (the worker logs JSON lines on stdout, crashes on
// stderr). The streams are consumed either way, so a full pipe never blocks the child.
export const keepOutput = (child: ChildProcess): void => {
  const tail = { out: '' }
  tails.set(child, tail)
  const add = (d: Buffer): void => {
    tail.out = (tail.out + d.toString('utf8')).slice(-TAIL_BYTES)
  }
  child.stdout?.on('data', add)
  child.stderr?.on('data', add)
}

export const outputTail = (child: ChildProcess): string => tails.get(child)?.out ?? ''

const short = (value: unknown, max = 600): string => {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return s === undefined ? 'undefined' : s.length > max ? `${s.slice(0, max)}…` : s
}

const safely = async (what: string, fn: () => Promise<string[]>): Promise<string[]> => {
  try {
    return await fn()
  } catch (err) {
    return [`  (${what} could not be read: ${(err as Error)?.message ?? String(err)})`]
  }
}

interface IFailureLike {
  message?: string | null
  cause?: IFailureLike | null
  timeoutFailureInfo?: { timeoutType?: unknown } | null
  activityFailureInfo?: { identity?: string | null } | null
  applicationFailureInfo?: { type?: string | null } | null
}

const failureOf = (f: IFailureLike | null | undefined): string => {
  const parts: string[] = []
  for (let at = f, depth = 0; at && depth < 4; at = at.cause, depth += 1) {
    const kind = at.timeoutFailureInfo
      ? `timeout(${String(at.timeoutFailureInfo.timeoutType)})`
      : at.applicationFailureInfo?.type
        ? `application(${at.applicationFailureInfo.type})`
        : at.activityFailureInfo
          ? `activity(by ${at.activityFailureInfo.identity ?? '?'})`
          : 'failure'
    parts.push(`${kind}: ${short(at.message ?? '', 300)}`)
  }
  return parts.join(' <- ')
}

/**
 * Temporal's history keeps only the LAST attempt of an activity (who started it, and the failure
 * of the one before): which worker each earlier attempt went to is gone once it is retried. This
 * asks while the turn runs and keeps every change - attempt, state, the worker it was handed to,
 * its last failure. Start it before the wait, pass `lines` to `explainSession`, `stop()` after.
 */
export const watchActivities = (o: {
  temporal: TestWorkflowEnvironment
  sessionId: string
  everyMs?: number
}): { lines: string[]; stop: () => void } => {
  const lines: string[] = []
  const started = Date.now()
  let last = ''
  let busy = false
  const timer = setInterval(() => {
    if (busy) return
    busy = true
    void o.temporal.client.workflow
      .getHandle(workflowIdOf(o.sessionId))
      .describe()
      .then(
        (d) => {
          const now = (d.raw.pendingActivities ?? [])
            .map(
              (p) =>
                `${p.activityType?.name} attempt ${p.attempt}/${p.maximumAttempts} state ${String(p.state)} handed to ${p.lastWorkerIdentity || '(nobody yet)'}; last failure: ${failureOf(p.lastFailure) || 'none'}`,
            )
            .join(' | ')
          if (now !== last) {
            last = now
            lines.push(
              `  +${((Date.now() - started) / 1000).toFixed(1)}s ${now || '(no activity pending)'}`,
            )
          }
        },
        () => undefined,
      )
      .finally(() => (busy = false))
  }, o.everyMs ?? 250)
  timer.unref()
  return { lines, stop: () => clearInterval(timer) }
}

/** Everything on record about a session's turns, as text for an assertion message. */
export const explainSession = async (o: {
  sessionId: string
  pool: pg.Pool
  temporal?: TestWorkflowEnvironment
  /** The `turn.ended` event (or whatever the test got instead). */
  end?: unknown
  /** The workers by name: the tail of each one's output is included. */
  workers?: Record<string, ChildProcess>
  /** What `watchActivities` saw while the turn ran. */
  activities?: string[]
}): Promise<string> => {
  const lines: string[] = [`session ${o.sessionId}`]
  if (o.end !== undefined) lines.push(`turn.ended: ${short(o.end, 2000)}`)

  lines.push('runs (swarm_runs):')
  lines.push(
    ...(await safely('swarm_runs', async () => {
      const r = await o.pool.query(
        `SELECT run_id, turn, run_no, attempt_base, attempt, status, lease_owner, fence,
                snapshot IS NOT NULL AS has_snapshot, created_at, updated_at
           FROM swarm_runs WHERE session_id = $1 OR session_id LIKE $1 || '/%'
          ORDER BY session_id, turn, run_no`,
        [o.sessionId],
      )
      return r.rows.length ? r.rows.map((row) => `  ${short(row)}`) : ['  (none)']
    })),
  )

  lines.push('events by run and attempt (swarm_events), then every error event:')
  lines.push(
    ...(await safely('swarm_events', async () => {
      const counts = await o.pool.query(
        `SELECT run_id, attempt, count(*)::int AS events, max(seq) AS last_seq,
                (array_agg(type ORDER BY seq DESC))[1] AS last_type
           FROM swarm_events WHERE session_id = $1 GROUP BY run_id, attempt ORDER BY min(created_at)`,
        [o.sessionId],
      )
      const errors = await o.pool.query(
        `SELECT run_id, attempt, seq, type, event FROM swarm_events
          WHERE session_id = $1 AND type IN ('error', 'turn.ended') ORDER BY created_at, seq`,
        [o.sessionId],
      )
      return [...counts.rows, ...errors.rows].map((row) => `  ${short(row, 1200)}`)
    })),
  )

  if (o.temporal) {
    const temporal = o.temporal
    lines.push('the turn activities in the workflow history (Temporal):')
    lines.push(
      ...(await safely('the workflow history', async () => {
        const handle = temporal.client.workflow.getHandle(workflowIdOf(o.sessionId))
        const out: string[] = []
        const described = await handle.describe()
        out.push(`  workflow status: ${described.status.name}`)
        for (const p of described.raw.pendingActivities ?? []) {
          out.push(
            `  pending ${p.activityType?.name}: state ${String(p.state)}, attempt ${p.attempt}/${p.maximumAttempts}, last worker ${p.lastWorkerIdentity ?? '?'}, last failure: ${failureOf(p.lastFailure)}`,
          )
        }
        const history = await handle.fetchHistory()
        const names = new Map<string, string>()
        for (const e of history.events ?? []) {
          const id = String(e.eventId)
          const scheduled = e.activityTaskScheduledEventAttributes
          const started = e.activityTaskStartedEventAttributes
          const timedOut = e.activityTaskTimedOutEventAttributes
          const failed = e.activityTaskFailedEventAttributes
          const completed = e.activityTaskCompletedEventAttributes
          const nameOf = (scheduledId: unknown): string => names.get(String(scheduledId)) ?? '?'
          if (scheduled) {
            names.set(id, scheduled.activityType?.name ?? '?')
            out.push(
              `  #${id} scheduled ${scheduled.activityType?.name}: max attempts ${scheduled.retryPolicy?.maximumAttempts}, heartbeat timeout ${short(scheduled.heartbeatTimeout)}`,
            )
          } else if (started) {
            out.push(
              `  #${id} started ${nameOf(started.scheduledEventId)}: attempt ${started.attempt} by ${started.identity}; failure of the attempt before: ${failureOf(started.lastFailure) || 'none'}`,
            )
          } else if (timedOut) {
            out.push(
              `  #${id} TIMED OUT ${nameOf(timedOut.scheduledEventId)}: ${failureOf(timedOut.failure)}`,
            )
          } else if (failed) {
            out.push(
              `  #${id} FAILED ${nameOf(failed.scheduledEventId)} (by ${failed.identity}): ${failureOf(failed.failure)}`,
            )
          } else if (completed) {
            out.push(
              `  #${id} completed ${nameOf(completed.scheduledEventId)} (by ${completed.identity})`,
            )
          }
        }
        return out
      })),
    )
  }

  if (o.activities) {
    lines.push('the pending activities as they changed while the turn ran:')
    lines.push(...(o.activities.length ? o.activities : ['  (nothing seen)']))
  }

  for (const [name, child] of Object.entries(o.workers ?? {})) {
    const state =
      child.exitCode !== null
        ? `exited ${child.exitCode}`
        : child.signalCode
          ? `killed by ${child.signalCode}`
          : 'running'
    lines.push(`${name} (pid ${child.pid}, ${state}), the end of its output:`)
    const tail = outputTail(child).trimEnd()
    lines.push(tail ? tail.replace(/^/gm, '  ') : '  (nothing)')
  }
  return lines.join('\n')
}

/**
 * Assert how a turn ended; on anything else the failure says why (`explainSession`), not only
 * "expected 'completed'".
 */
export const assertTurnEnded = async (
  end: { type?: unknown; status?: unknown } | undefined,
  status: string,
  o: Omit<Parameters<typeof explainSession>[0], 'end'>,
): Promise<void> => {
  if (end?.type === 'turn.ended' && end.status === status) return
  assert.fail(
    `the turn ended ${JSON.stringify(end?.status)} (event ${JSON.stringify(end?.type)}), expected ${JSON.stringify(status)}\n${await explainSession({ ...o, end })}`,
  )
}
