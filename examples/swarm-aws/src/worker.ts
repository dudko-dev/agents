// The worker: what a message of the swarm's queues asks for. One function, `handle`, behind both
// ways to run it - a Lambda function fed by an SQS event source mapping (lambda.ts) and a
// container that polls (poller.ts). There is NO HTTP surface: nothing listens, nothing has a URL.
// The only way into the session logic through the worker is a message on one of its two queues,
// and who may put one there is IAM's to say (the gateway's role, the workers' roles, the sweep's
// schedule - README "Security"). A message's body is still checked as if anyone could have written
// it:
//
//   { "task": "turn",     "sessionId", "turn", "k", "r"? }        one attempt of a turn's phase
//   { "task": "child",    "sessionId", "workflowId", "k", "r"? }  one attempt of a child's phase
//   { "task": "pipeline", "sessionId", "workflowId" }             one replay of a pipeline
//   { "task": "timer",    "sessionId", "at"? }                    a session's timer
//   { "task": "sweep" }                                           the net (every minute)
//
// What `handle` answers decides what happens to the message (the consumer does it):
//   done   delete it - also for a phase that is over or gone, and for one that FAILED (the
//          failure is the phase's outcome, told to the session: nothing to retry);
//   retry  the attempt failed and may be tried again: the message comes back after `delayMs`;
//   busy   nothing ran and nothing is counted (another attempt holds the run and is alive, the
//          store would not serve, the worker is full or shutting down): back after `delayMs`;
//   drop   not a message of ours (no JSON, no known task, an id that is not one): deleted. It
//          would be refused again every time it came.
//
// A phase's attempts are the SESSION's count (session.ts `beginAttempt`), never the queue's
// receive count: `busy` is a receive and not an attempt.
import { errorMessage, silentLogger, type ILogger } from 'swarm-shared'
import { ConfigError } from './env.ts'
import { assertId, isPlatformError, PLATFORM_FAILURE, TransactionTooLargeError } from './dynamo.ts'
import type { Swarm } from './host.ts'
import { WORKFLOW_ID } from './ids.ts'
import { advancePipeline } from './pipeline-run.ts'
import { childScope, turnScope, type ChildOutcome } from './session.ts'
import {
  AttemptBusy,
  AttemptMoved,
  runChildPhase,
  runTurnPhase,
  TurnRefused,
  type IStepDeps,
} from './steps.ts'

export const MESSAGE_BODY_MAX_CHARS = 16_384

// What a failed attempt tells the session - and so a client (`turn.ended`, the session's state):
// the model's or a tool's error as it is, never what DynamoDB or SQS said (an IAM denial names
// the account and the role): that is the log's (review M2).
export const failureText = (err: unknown): string =>
  isPlatformError(err) ? PLATFORM_FAILURE : errorMessage(err)

// A change of the session that does not fit one DynamoDB transaction would not fit the next time
// either: not a busy store, and not something a retry (or the dead-letter queue, or the watchdog)
// can mend. The phase fails, saying so (review M1).
export const TOO_LARGE_FAILURE =
  "the attempt's outcome does not fit one DynamoDB transaction (100 actions): the worker's log has the details"

const tooLarge = (err: unknown): boolean => {
  let e: unknown = err
  for (let depth = 0; depth < 8 && e && typeof e === 'object'; depth++) {
    if (e instanceof TransactionTooLargeError) return true
    e = (e as { cause?: unknown }).cause
  }
  return false
}

export type Verdict =
  | { kind: 'done'; status: string }
  | { kind: 'retry'; delayMs: number; reason: string }
  | { kind: 'busy'; delayMs: number; reason: string }
  | { kind: 'drop'; reason: string }

// One delivery of a message.
export interface IDelivery {
  body: string
  // How many times the queue has handed this message out (SQS: ApproximateReceiveCount). Only for
  // the pace of a message that keeps coming back - never a count of attempts.
  receiveCount: number
  // When the runtime ends this delivery whatever it is doing (epoch ms; Lambda's remaining time).
  deadlineAt?: number
}

export interface IWorkerDeps {
  swarm: Swarm
  // What an attempt runs with. Called per delivery: a configuration that cannot be read fails the
  // phase (ConfigError), not the process.
  steps: () => IStepDeps
  // Aborted when the worker is told to stop: attempts give their runs up, new ones are refused.
  shutdown?: AbortSignal
  // Attempts this process runs at once (a container; a Lambda instance runs one).
  maxConcurrentTurns?: number
  // The first backoff of a failed attempt; it doubles with every attempt of the phase.
  retryBaseMs?: number
  log?: ILogger
  now?: () => number
  // The attempt's deadline timer: returns how to take it down (tests fire it themselves).
  setTimer?: (fire: () => void, ms: number) => () => void
}

export interface IWorker {
  handle: (delivery: IDelivery) => Promise<Verdict>
  // Attempts running now.
  running: () => number
  // Resolves when none is.
  idle: () => Promise<void>
}

// The longest a message is kept away before it comes back.
export const MAX_BACKOFF_MS = 300_000
// What an attempt keeps of its delivery's time to give its run up cleanly.
export const DEADLINE_MARGIN_MS = 20_000

class BadMessage extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BadMessage'
  }
}

const intOf = (v: unknown, what: string, max = 2_147_483_647): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) {
    throw new BadMessage(`"${what}" is not a whole number`)
  }
  return v
}

// Which of a phase's messages this is (the watchdog's n-th redrive carries `r: n`).
const generationOf = (v: unknown): number => (v === undefined ? 0 : intOf(v, 'r', 100_000))

const workflowIdOf = (v: unknown, sessionId: string): string => {
  // A child of THIS session: swarm-shared names it with the session's id after its kind (an
  // orchestrated turn's graph: `graph-<session>-<turn>`).
  if (
    typeof v !== 'string' ||
    !WORKFLOW_ID.test(v) ||
    !(
      v.startsWith(`subagent-${sessionId}-`) ||
      v.startsWith(`pipeline-${sessionId}-`) ||
      v.startsWith(`graph-${sessionId}-`)
    )
  ) {
    throw new BadMessage('"workflowId" is not a child of the session')
  }
  return v
}

const TASKS = new Set(['turn', 'child', 'pipeline', 'timer', 'sweep'])

const backoff = (baseMs: number, n: number): number =>
  Math.min(MAX_BACKOFF_MS, baseMs * 2 ** Math.max(0, Math.min(n - 1, 20)))

export const createWorker = (deps: IWorkerDeps): IWorker => {
  const log = deps.log ?? silentLogger
  const now = deps.now ?? Date.now
  const setTimer =
    deps.setTimer ??
    ((fire: () => void, ms: number) => {
      const timer = setTimeout(fire, ms)
      return () => clearTimeout(timer)
    })
  const { swarm } = deps
  const max = deps.maxConcurrentTurns ?? 10
  const retryBaseMs = deps.retryBaseMs ?? 2000
  let running = 0
  const waiters: (() => void)[] = []
  const done = (): void => {
    running -= 1
    if (running === 0) {
      for (const w of waiters.splice(0)) w()
    }
  }

  // One attempt: counted, bounded in time, and its end told to the consumer.
  const attempt = async (
    delivery: IDelivery,
    sessionId: string,
    scope: string,
    k: number,
    generation: number,
    run: (
      steps: IStepDeps,
      moved: AbortSignal,
      recordedOnly?: boolean,
    ) => Promise<{ status: string }>,
    fail: (error: string) => Promise<unknown>,
    fields: Record<string, unknown>,
  ): Promise<Verdict> => {
    // The lease's TTL paces what follows; a configuration that cannot be read fails the phase
    // below (where the attempt reads it), not here.
    let ttlMs = 15_000
    try {
      ttlMs = deps.steps().runtime.leaseTtlMs
    } catch {
      // Told by the attempt itself.
    }
    // A delivery that ran nothing and says nothing of the turn: not counted, and back later - a
    // little later every time it comes.
    const busy = async (why: string, reason?: string, delayMs?: number): Promise<Verdict> => {
      const delay = delayMs ?? backoff(Math.max(1000, Math.floor(ttlMs / 3)), delivery.receiveCount)
      await swarm.core.uncountAttempt(sessionId, scope, k).catch(() => {})
      if (delay > 0) {
        await swarm.core.deferPhase(sessionId, scope, k, now() + delay).catch(() => {})
      }
      log.info(why, reason ? { ...fields, reason } : fields)
      return { kind: 'busy', delayMs: delay, reason: why }
    }
    // Its attempts ran out: the phase fails - unless its run is over on record. The last attempt
    // may have completed (or parked, or been stopped) and died before it could report: that is the
    // phase's outcome, not a failure. Throws when the record cannot be read (the message comes
    // back).
    const failUnlessRecorded = async (error: string, heardAt?: number): Promise<Verdict> => {
      let status = 'unrecorded'
      try {
        status = (await run(deps.steps(), new AbortController().signal, true)).status
      } catch (err) {
        // An attempt holds the run and renews its lease: it is the one that will say how the
        // phase ended. This delivery (a duplicate) fails nothing.
        if (err instanceof AttemptBusy) {
          return busy('out of attempts, but an attempt that is alive holds the run')
        }
        // A refusal fails again whoever asks: the phase fails as it was about to.
        if (!(err instanceof TurnRefused || err instanceof ConfigError)) throw err
      }
      if (status !== 'unrecorded') {
        log.info('the last attempt had finished its run: its outcome is reported', {
          ...fields,
          status,
        })
        return { kind: 'done', status }
      }
      // Another delivery of the phase began a moment ago: it was counted, and it may be an attempt
      // that has not got as far as its lease yet (it connects its tools, it waits for the store).
      // Until it has had the watchdog's patience, this delivery fails nothing.
      if (heardAt !== undefined && heardAt > 0 && now() - heardAt <= 3 * ttlMs) {
        return busy('out of attempts, but another delivery of the phase began a moment ago')
      }
      await fail(error)
      return { kind: 'done', status: 'failed' }
    }
    if (deps.shutdown?.aborted) {
      return { kind: 'busy', delayMs: 0, reason: 'the worker is shutting down' }
    }
    if (running >= max) {
      return { kind: 'busy', delayMs: 1000, reason: 'the worker is full' }
    }
    running += 1
    try {
      const begin = await swarm.core.beginAttempt(sessionId, scope, k, generation)
      if ('applied' in begin) {
        return { kind: 'done', status: begin.applied }
      }
      if (begin.attempts > begin.max) {
        return await failUnlessRecorded(`its ${begin.max} attempts ran out`, begin.heardAt)
      }
      // The attempt gives its run up at its deadline - the session's (TURN_TIMEOUT_MS) or, sooner,
      // the runtime's own (a Lambda invocation ends at 15 minutes) - and when the worker is told
      // to stop.
      const moved = new AbortController()
      const give = (reason: string) => (): void => {
        if (!moved.signal.aborted) moved.abort(new Error(reason))
      }
      const onShutdown = give('the worker is shutting down')
      const left =
        delivery.deadlineAt === undefined
          ? Number.POSITIVE_INFINITY
          : delivery.deadlineAt - now() - DEADLINE_MARGIN_MS
      const clearTimer = setTimer(
        give(
          left < begin.timeoutMs
            ? "the attempt reached its delivery's deadline"
            : 'the attempt timed out (TURN_TIMEOUT_MS)',
        ),
        Math.max(0, Math.min(begin.timeoutMs, left)),
      )
      deps.shutdown?.addEventListener('abort', onShutdown, { once: true })
      try {
        const { status } = await run(deps.steps(), moved.signal)
        return { kind: 'done', status }
      } catch (err) {
        if (err instanceof TurnRefused || err instanceof ConfigError) {
          // It would fail again: the phase fails now.
          log.warn('an attempt was refused', { ...fields, error: errorMessage(err) })
          await fail(failureText(err))
          return { kind: 'done', status: 'failed' }
        }
        if (tooLarge(err)) {
          log.error('an outcome does not fit one transaction: the phase fails', {
            ...fields,
            error: errorMessage(err),
          })
          await fail(TOO_LARGE_FAILURE)
          return { kind: 'done', status: 'failed' }
        }
        if (err instanceof AttemptBusy) {
          // A second delivery of a message whose attempt is alive (or a store that would not let
          // this one take the run): nothing ran, nothing is counted, and the message comes back -
          // by then the attempt has reported (done) or died (resumed).
          return await busy('a delivery that could not take the run: busy', errorMessage(err))
        }
        if (err instanceof AttemptMoved && deps.shutdown?.aborted) {
          return await busy('the worker is shutting down: the run was given up', undefined, 0)
        }
        log.warn('an attempt failed', {
          ...fields,
          attempt: begin.attempts,
          error: errorMessage(err),
        })
        if (begin.attempts >= begin.max) {
          return await failUnlessRecorded(failureText(err))
        }
        const delayMs = backoff(retryBaseMs, begin.attempts)
        await swarm.core.deferPhase(sessionId, scope, k, now() + delayMs).catch(() => {})
        return { kind: 'retry', delayMs, reason: 'the attempt failed' }
      } finally {
        clearTimer()
        deps.shutdown?.removeEventListener('abort', onShutdown)
      }
    } finally {
      done()
    }
  }

  const route = async (delivery: IDelivery, body: Record<string, unknown>): Promise<Verdict> => {
    const task = body.task
    if (task === 'sweep') {
      const swept = await swarm.sweep(delivery.deadlineAt)
      log.debug('sweep', swept)
      return { kind: 'done', status: 'swept' }
    }
    let sessionId: string
    try {
      sessionId = assertId(body.sessionId as string, 'sessionId')
    } catch {
      throw new BadMessage('"sessionId" is not an id')
    }
    switch (task) {
      case 'turn': {
        const turn = intOf(body.turn, 'turn')
        const k = intOf(body.k, 'k', 100_000)
        return attempt(
          delivery,
          sessionId,
          turnScope(turn),
          k,
          generationOf(body.r),
          (steps, moved, recordedOnly) =>
            runTurnPhase(steps, sessionId, turn, k, moved, recordedOnly),
          (error) => swarm.turnOutcome(sessionId, turn, k, { status: 'failed', error }),
          { sessionId, turn, k },
        )
      }
      case 'child': {
        const workflowId = workflowIdOf(body.workflowId, sessionId)
        const k = intOf(body.k, 'k', 100_000)
        return attempt(
          delivery,
          sessionId,
          childScope(workflowId),
          k,
          generationOf(body.r),
          (steps, moved, recordedOnly) =>
            runChildPhase(steps, sessionId, workflowId, k, moved, recordedOnly),
          (error) =>
            swarm.childOutcome(sessionId, workflowId, k, {
              status: 'failed',
              error,
            } as ChildOutcome),
          { sessionId, workflowId, k },
        )
      }
      case 'pipeline': {
        const workflowId = workflowIdOf(body.workflowId, sessionId)
        const { status } = await advancePipeline(
          {
            swarm,
            pipelines: deps.steps().setup.pipelines,
            log: (level, message, fields) => log[level](message, fields),
            steps: deps.steps,
          },
          sessionId,
          workflowId,
        )
        return { kind: 'done', status }
      }
      default: {
        const at = body.at === undefined ? undefined : intOf(body.at, 'at', Number.MAX_SAFE_INTEGER)
        await swarm.timer(sessionId, at)
        return { kind: 'done', status: 'ok' }
      }
    }
  }

  return {
    running: () => running,
    idle: () =>
      running === 0 ? Promise.resolve() : new Promise<void>((resolve) => waiters.push(resolve)),
    handle: async (delivery) => {
      let task = 'unknown'
      try {
        if (typeof delivery.body !== 'string' || delivery.body.length > MESSAGE_BODY_MAX_CHARS) {
          throw new BadMessage('the body is too large')
        }
        let body: unknown
        try {
          body = JSON.parse(delivery.body)
        } catch {
          throw new BadMessage('the body is not JSON')
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new BadMessage('the body is not a JSON object')
        }
        const named = (body as Record<string, unknown>).task
        if (typeof named !== 'string' || !TASKS.has(named)) {
          throw new BadMessage('no such task')
        }
        task = named
        return await route(delivery, body as Record<string, unknown>)
      } catch (err) {
        if (err instanceof BadMessage) {
          // What it says is ours (never the body's text): logged, and the message is deleted.
          log.error('a message that is not a task was dropped', { task, reason: err.message })
          return { kind: 'drop', reason: err.message }
        }
        // Anything else comes back - a little later every time; the queue's dead-letter policy
        // is the end of one that never gets through. The log has the reason.
        log.error('a task failed', { task, error: errorMessage(err) })
        return {
          kind: 'retry',
          delayMs: backoff(1000, delivery.receiveCount),
          reason: 'the task failed',
        }
      }
    },
  }
}
