// The worker: what Cloud Tasks calls. A fetch-style handler (`(request) => Response`, like the
// gateway's) with a small, fixed surface:
//
//   POST /tasks/turn       one attempt of a turn's phase          { sessionId, turn, k }
//   POST /tasks/child      one attempt of a child's phase         { sessionId, workflowId, k }
//   POST /tasks/pipeline   one replay of a pipeline               { sessionId, workflowId }
//   POST /tasks/timer      a session's timer                      { sessionId, at }
//   POST /tasks/sweep      the net (Cloud Scheduler, every minute)
//   GET  /healthz /readyz  no auth, touch nothing
//
// Everything under /tasks/ is refused unless it is Cloud Tasks' (task-auth.ts), BEFORE its body is
// read. Nothing else is routed: there is no way to reach the session logic through this service
// but these five.
//
// What an attempt's request answers decides what Cloud Tasks does next:
//   2xx  done - also for a task of a phase that is over or gone, and for one whose phase FAILED
//        (the failure is the phase's outcome, told to the session: nothing to retry);
//   500  the attempt failed and may be tried again (the queue's backoff);
//   503 / 429  the worker cannot take it now (shutting down, full): Cloud Tasks slows the queue
//        down and delivers it again - not counted as an attempt.
import {
  errorMessage,
  errorResponse,
  HttpError,
  jsonResponse,
  readJson,
  silentLogger,
  type ILogger,
} from 'swarm-shared'
import { ConfigError } from './env.ts'
import { InvalidIdError, assertId, isPlatformError, PLATFORM_FAILURE } from './firestore.ts'
import type { Swarm } from './host.ts'
import { WORKFLOW_ID } from './ids.ts'
import { advancePipeline } from './pipeline-run.ts'
import { childScope, childTaskOf, turnScope, turnTaskOf, type ChildOutcome } from './session.ts'
import {
  AttemptBusy,
  AttemptMoved,
  runChildPhase,
  runTurnPhase,
  TurnRefused,
  type IStepDeps,
} from './steps.ts'
import type { TokenRefusal } from './task-auth.ts'

export const TASK_BODY_MAX_BYTES = 16_384

// What a failed attempt tells the session - and so a client (`turn.ended`, the session's state):
// the model's or a tool's error as it is, never what Google Cloud said (an IAM denial names the
// project and the service account; a Firestore or Cloud Tasks error, the database or the queue):
// that is the log's.
export const failureText = (err: unknown): string =>
  isPlatformError(err) ? PLATFORM_FAILURE : errorMessage(err)
// /readyz's answer when the configuration is wrong: one word (the detail - which may quote a
// value, a secret's included - goes to the log).
export const READY_MISCONFIGURED = 'misconfigured'

export interface IWorkerDeps {
  swarm: Swarm
  // The check of a task's request: why it is refused, or undefined.
  verify: (request: Request) => Promise<TokenRefusal | undefined>
  // What an attempt runs with. Called per request: a configuration that cannot be read fails the
  // phase (ConfigError), not the process.
  steps: () => IStepDeps
  // Throws when the worker's configuration is wrong (/readyz). Must touch nothing billable.
  ready?: () => void
  // Aborted when the worker is told to stop: attempts give their runs up, new ones are refused.
  shutdown?: AbortSignal
  maxConcurrentTurns?: number
  log?: ILogger
  now?: () => number
  // The attempt's deadline timer: returns how to take it down (tests fire it themselves).
  setTimer?: (fire: () => void, ms: number) => () => void
}

export interface IWorkerHandler {
  fetch: (request: Request) => Promise<Response>
  // Attempts running now.
  running: () => number
  // Resolves when none is.
  idle: () => Promise<void>
}

const ROUTES = new Set(['turn', 'child', 'pipeline', 'timer', 'sweep'])

const intOf = (v: unknown, what: string, max = 2_147_483_647): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) {
    throw new HttpError(400, 'bad_request', `"${what}" must be a whole number`)
  }
  return v
}

// Which of a phase's tasks this is (the watchdog's n-th redrive carries `r: n`).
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
    throw new HttpError(400, 'bad_request', '"workflowId" is not a child of the session')
  }
  return v
}

export const createWorkerHandler = (deps: IWorkerDeps): IWorkerHandler => {
  const log = deps.log ?? silentLogger
  const setTimer =
    deps.setTimer ??
    ((fire: () => void, ms: number) => {
      const timer = setTimeout(fire, ms)
      return () => clearTimeout(timer)
    })
  const { swarm } = deps
  const max = deps.maxConcurrentTurns ?? 10
  let running = 0
  const waiters: (() => void)[] = []
  const done = (): void => {
    running -= 1
    if (running === 0) {
      for (const w of waiters.splice(0)) w()
    }
  }

  // One attempt: counted, bounded in time, and its end told to Cloud Tasks.
  const attempt = async (
    sessionId: string,
    scope: string,
    k: number,
    generation: number,
    // The phase's first task (its redrives are named after it).
    task: { kind: 'turn' | 'child'; base: string },
    run: (
      steps: IStepDeps,
      moved: AbortSignal,
      recordedOnly?: boolean,
    ) => Promise<{ status: string }>,
    fail: (error: string) => Promise<unknown>,
    fields: Record<string, unknown>,
  ): Promise<Response> => {
    // Its attempts ran out: the phase fails - unless its run is over on record. The last attempt
    // may have completed (or parked, or been stopped) and died before it could report: that is the
    // phase's outcome, not a failure. Throws when the record cannot be read (the task is retried).
    // A delivery that ran nothing and says nothing of the turn: not counted, and back later.
    const busy = async (why: string, reason?: string): Promise<Response> => {
      await swarm.core.uncountAttempt(sessionId, scope, k).catch(() => {})
      log.info(why, reason ? { ...fields, reason } : fields)
      return jsonResponse(503, { status: 'busy' }, { 'retry-after': '5' })
    }
    // The phase's OTHER attempts that are under way (their tasks are held by a worker): counted
    // when they began, and not over - they are not attempts that failed.
    const othersUnderWay = async (): Promise<number> => {
      const running = await swarm
        .tasksRunning(sessionId, task.kind, task.base, scope, k)
        .catch(() => 1)
      return Math.max(0, running - 1)
    }
    const failUnlessRecorded = async (error: string): Promise<Response> => {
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
        return jsonResponse(200, { status })
      }
      await fail(error)
      return jsonResponse(200, { status: 'failed' })
    }
    if (deps.shutdown?.aborted) {
      return jsonResponse(503, { status: 'shutting down' }, { 'retry-after': '1' })
    }
    if (running >= max) {
      return jsonResponse(429, { status: 'busy' }, { 'retry-after': '5' })
    }
    running += 1
    try {
      const begin = await swarm.core.beginAttempt(sessionId, scope, k, generation)
      if ('applied' in begin) {
        return jsonResponse(200, { status: begin.applied })
      }
      if (
        begin.attempts > begin.max &&
        begin.attempts - 1 - (await othersUnderWay()) >= begin.max
      ) {
        return await failUnlessRecorded(`its ${begin.max} attempts ran out`)
      }
      // The attempt gives its run up at its deadline, and when the worker is told to stop.
      const moved = new AbortController()
      const give = (reason: string) => (): void => {
        if (!moved.signal.aborted) moved.abort(new Error(reason))
      }
      const onShutdown = give('the worker is shutting down')
      const clearTimer = setTimer(give('the attempt timed out (TURN_TIMEOUT_MS)'), begin.timeoutMs)
      deps.shutdown?.addEventListener('abort', onShutdown, { once: true })
      try {
        const { status } = await run(deps.steps(), moved.signal)
        return jsonResponse(200, { status })
      } catch (err) {
        if (err instanceof TurnRefused || err instanceof ConfigError) {
          // It would fail again: the phase fails now.
          log.warn('an attempt was refused', { ...fields, error: errorMessage(err) })
          await fail(failureText(err))
          return jsonResponse(200, { status: 'failed' })
        }
        if (err instanceof AttemptBusy) {
          // A second delivery of a task whose attempt is alive (or a store that would not let
          // this one take the run): nothing ran, nothing is counted, and the task comes back -
          // by then the attempt has reported (done) or died (resumed).
          return await busy('a delivery that could not take the run: busy', errorMessage(err))
        }
        if (err instanceof AttemptMoved && deps.shutdown?.aborted) {
          await swarm.core.uncountAttempt(sessionId, scope, k).catch(() => {})
          return jsonResponse(503, { status: 'shutting down' }, { 'retry-after': '1' })
        }
        log.warn('an attempt failed', {
          ...fields,
          attempt: begin.attempts,
          error: errorMessage(err),
        })
        if (begin.attempts - (await othersUnderWay()) >= begin.max) {
          return await failUnlessRecorded(failureText(err))
        }
        return jsonResponse(500, { status: 'retry' })
      } finally {
        clearTimer()
        deps.shutdown?.removeEventListener('abort', onShutdown)
      }
    } finally {
      done()
    }
  }

  const route = async (request: Request, name: string): Promise<Response> => {
    const body = (name === 'sweep' ? {} : await readJson(request, TASK_BODY_MAX_BYTES)) as Record<
      string,
      unknown
    >
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'bad_request', 'the body must be a JSON object')
    }
    if (name === 'sweep') {
      return jsonResponse(200, await swarm.sweep())
    }
    let sessionId: string
    try {
      sessionId = assertId(body.sessionId as string, 'sessionId')
    } catch {
      throw new HttpError(400, 'bad_request', '"sessionId" is not an id')
    }
    switch (name) {
      case 'turn': {
        const turn = intOf(body.turn, 'turn')
        const k = intOf(body.k, 'k', 100_000)
        return attempt(
          sessionId,
          turnScope(turn),
          k,
          generationOf(body.r),
          { kind: 'turn', base: turnTaskOf(sessionId, turn, k) },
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
          sessionId,
          childScope(workflowId),
          k,
          generationOf(body.r),
          { kind: 'child', base: childTaskOf(workflowId, k) },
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
        return jsonResponse(200, { status })
      }
      default: {
        const at = body.at === undefined ? undefined : intOf(body.at, 'at', Number.MAX_SAFE_INTEGER)
        await swarm.timer(sessionId, at)
        return jsonResponse(200, { status: 'ok' })
      }
    }
  }

  return {
    running: () => running,
    idle: () =>
      running === 0 ? Promise.resolve() : new Promise<void>((resolve) => waiters.push(resolve)),
    fetch: async (request) => {
      const url = new URL(request.url)
      try {
        if (request.method === 'GET' && url.pathname === '/healthz') {
          return jsonResponse(200, { status: 'ok' })
        }
        if (request.method === 'GET' && url.pathname === '/readyz') {
          // Unauthenticated: it reads the configuration and nothing else - no Firestore, no
          // queue, no model.
          try {
            deps.ready?.()
            return jsonResponse(200, { status: 'ready' })
          } catch (err) {
            log.error('not ready: the configuration is wrong', { error: errorMessage(err) })
            return jsonResponse(503, { status: 'not ready', reason: READY_MISCONFIGURED })
          }
        }
        const match = /^\/tasks\/([a-z]+)$/.exec(url.pathname)
        if (!match || !ROUTES.has(match[1]!)) {
          throw new HttpError(404, 'not_found', 'no such route')
        }
        if (request.method !== 'POST') {
          throw new HttpError(405, 'method_not_allowed', 'method not allowed', { allow: 'POST' })
        }
        // Before the body, before Firestore: only Cloud Tasks gets further.
        const refusal = await deps.verify(request)
        if (refusal) {
          log.warn('a task request was refused', { path: url.pathname, reason: refusal })
          throw new HttpError(401, 'unauthorized', 'not a task of this deployment')
        }
        return await route(request, match[1]!)
      } catch (err) {
        if (err instanceof HttpError) {
          return errorResponse(err)
        }
        if (err instanceof InvalidIdError) {
          return errorResponse(new HttpError(400, 'bad_request', err.message))
        }
        // Anything else is retried by Cloud Tasks. The answer says nothing; the log has the rest.
        log.error('a task failed', { path: url.pathname, error: errorMessage(err) })
        return jsonResponse(500, { status: 'retry' })
      }
    },
  }
}
