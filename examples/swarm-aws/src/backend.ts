// The gateway's backend (swarm-shared's ISessionBackend) on this platform: every call is a
// transition of the session in DynamoDB (host.ts), whose answer is mapped here to swarm-shared's
// errors: a session never started here is a 404, an ended one a 409, a child that is over a 404;
// a call that fails on the way (DynamoDB cannot be reached, throttles, writers kept colliding) is
// an outage, 503 - with one fixed sentence for the client: what DynamoDB said (it may name the
// account, the table, a key, a role) goes to the log. An id that is not an id names no session:
// 404, never a 5xx.
//
// The handler checks the bearer token before it calls anything here: an unauthenticated request
// reads nothing from DynamoDB. `ready` (GET /readyz, unauthenticated) touches nothing at all.
import {
  ChildEndedError,
  errorMessage,
  HttpError,
  SessionEndedError,
  SessionNotFoundError,
  type ILogger,
  type ISessionBackend,
  type ISessionOptions,
} from 'swarm-shared'
import { InvalidIdError, TransactionTooLargeError } from './dynamo.ts'
import type { Swarm } from './host.ts'
import type { Result } from './session.ts'

// The bucket every session start of the deployment draws from (SESSION_CREATE_PER_MINUTE).
export const CREATE_BUCKET = 'sessions.create'

// All a client is told of a store failure.
export const STORE_UNAVAILABLE = 'dynamodb: the store cannot be reached'
// A change that does not fit one transaction: not an outage - asking again cannot help.
export const STORE_TOO_LARGE = 'dynamodb: the change does not fit one transaction'

export const createDynamoBackend = (o: {
  swarm: Swarm
  session: ISessionOptions
  retentionMs: number
  // Sessions the deployment may start in a minute (0: no limit): a bound on what a leaked token
  // can spend, not a per-user quota (the shared API has none).
  createPerMinute?: number
  log?: Pick<ILogger, 'error'>
}): ISessionBackend => {
  const { swarm } = o
  const reach = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof HttpError) throw err
      if (err instanceof InvalidIdError) {
        throw new HttpError(404, 'not_found', 'no such session')
      }
      if (err instanceof TransactionTooLargeError) {
        o.log?.error('a call of the API does not fit one transaction', { error: errorMessage(err) })
        throw new HttpError(500, 'too_large', STORE_TOO_LARGE)
      }
      o.log?.error('the store failed a call of the API', { error: errorMessage(err) })
      throw new HttpError(503, 'unavailable', STORE_UNAVAILABLE, { 'retry-after': '2' })
    }
  }
  const valueOf = <T>(sessionId: string, r: Result<T>, child?: string): T => {
    if (r.ok) return r.value
    if (r.error === 'ended') throw new SessionEndedError(sessionId)
    if (r.error === 'child_ended') throw new ChildEndedError(child ?? '')
    throw new SessionNotFoundError(sessionId)
  }
  const call = async <T>(sessionId: string, fn: () => Promise<Result<T>>, child?: string) =>
    valueOf(sessionId, await reach(fn), child)
  const perMinute = o.createPerMinute ?? 0
  return {
    create: async (sessionId, first) => {
      if (perMinute > 0) {
        const decision = await reach(() =>
          swarm.take(CREATE_BUCKET, 1, { capacity: perMinute, refillPerSecond: perMinute / 60 }),
        )
        if (!decision.take) {
          throw new HttpError(429, 'too_many_sessions', 'too many sessions are being started', {
            'retry-after': String(Math.max(1, Math.ceil(decision.waitMs / 1000))),
          })
        }
      }
      await call(sessionId, () => swarm.create(sessionId, o.session, o.retentionMs, first))
    },
    message: async (sessionId, message) => {
      await call(sessionId, () => swarm.message(sessionId, message))
    },
    answer: async (sessionId, answer) => {
      await call(sessionId, () => swarm.answer(sessionId, answer))
    },
    answerChild: async (sessionId, workflowId, answer) => {
      await call(sessionId, () => swarm.answerChild(sessionId, workflowId, answer), workflowId)
    },
    stop: async (sessionId, stop) => {
      await call(sessionId, () => swarm.stop(sessionId, stop))
    },
    state: (sessionId) => call(sessionId, () => swarm.view(sessionId)),
    exists: (sessionId) => reach(() => swarm.exists(sessionId)),
    parkedItem: (sessionId, itemId) => reach(() => swarm.parkedItem(sessionId, itemId)),
    subagents: (sessionId) => reach(() => swarm.calls(sessionId, 'subagent')),
    pipelines: (sessionId) => reach(() => swarm.calls(sessionId, 'pipeline')),
    // Unauthenticated: nothing billable. The process is up and its configuration was read.
    ready: async () => {},
  }
}
