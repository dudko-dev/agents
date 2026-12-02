// The gateway's backend (swarm-shared's ISessionBackend) on this platform: every call goes to the
// session's Durable Object (`idFromName(sessionId)`), whose answer is a result, not an exception
// (an error's class does not cross an RPC boundary) - mapped here to swarm-shared's errors: a
// session never started here is a 404, an ended one a 409, a child that is over a 404; a call that
// fails on the way (the object cannot be reached) is an outage, 503.
import {
  BackendUnavailableError,
  ChildEndedError,
  errorMessage,
  SessionEndedError,
  SessionExistsError,
  SessionNotFoundError,
  type AcceptResult,
  type ISessionBackend,
  type ISessionOptions,
} from 'swarm-shared'
import type { Env } from './env-types.ts'
import type { Result } from './session.ts'

export interface IBackendPorts {
  // The session's object (its RPC methods, durable.ts).
  session: (sessionId: string) => {
    exists: () => Promise<boolean>
    owner: () => Promise<string | undefined>
    create: (
      sessionId: string,
      options: ISessionOptions,
      first?: unknown,
      owner?: string,
    ) => Promise<Result>
    message: (message: never) => Promise<Result<AcceptResult>>
    answer: (answer: never) => Promise<Result>
    answerChild: (workflowId: string, answer: never) => Promise<Result>
    stop: (stop: never) => Promise<Result>
    view: () => Promise<Result<unknown>>
    parkedItem: (itemId: string) => Promise<unknown>
    calls: (by: 'subagent' | 'pipeline') => Promise<unknown[]>
  }
  // What /readyz checks: the configuration the steps need (throws when it is wrong). Touches no
  // object - /readyz is unauthenticated, and a request to an object is billed (and, under
  // LIMITER_SCOPE=global, would queue ahead of the model throttling).
  ready: () => void
}

export const portsOf = (env: Env): IBackendPorts => ({
  session: (sessionId) =>
    env.SESSION.get(env.SESSION.idFromName(sessionId)) as unknown as ReturnType<
      IBackendPorts['session']
    >,
  ready: () => {},
})

// /readyz's answer when the configuration is wrong: a fixed word. What exactly is wrong goes to
// the log - a ConfigError's text can quote a value (`got: ...`), and the value can be a secret
// (a malformed MCP_SERVERS with its headers).
export const READY_MISCONFIGURED = 'misconfigured'

export const readinessOf =
  (check: () => void, log: { error: (m: string, f?: Record<string, unknown>) => void }) =>
  (): void => {
    try {
      check()
    } catch (err) {
      log.error('not ready: the configuration is wrong', { error: errorMessage(err) })
      throw new Error(READY_MISCONFIGURED)
    }
  }

export const createDurableBackend = (
  ports: IBackendPorts,
  session: ISessionOptions,
): ISessionBackend => {
  const reach = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (err) {
      throw new BackendUnavailableError(`durable object: ${errorMessage(err)}`)
    }
  }
  const valueOf = <T>(sessionId: string, r: Result<T>, child?: string): T => {
    if (r.ok) return r.value
    if (r.error === 'ended') throw new SessionEndedError(sessionId)
    if (r.error === 'child_ended') throw new ChildEndedError(child ?? '')
    if (r.error === 'exists') throw new SessionExistsError(sessionId)
    throw new SessionNotFoundError(sessionId)
  }
  const call = async <T>(sessionId: string, fn: () => Promise<Result<T>>, child?: string) =>
    valueOf(sessionId, await reach(fn), child)
  const s = ports.session
  return {
    create: async (sessionId, first, owner) => {
      await call(sessionId, () => s(sessionId).create(sessionId, session, first, owner))
    },
    ownerOf: (sessionId) => reach(() => s(sessionId).owner()),
    message: async (sessionId, message) =>
      call(sessionId, () => s(sessionId).message(message as never)),
    answer: async (sessionId, answer) => {
      await call(sessionId, () => s(sessionId).answer(answer as never))
    },
    answerChild: async (sessionId, workflowId, answer) => {
      await call(sessionId, () => s(sessionId).answerChild(workflowId, answer as never), workflowId)
    },
    stop: async (sessionId, stop) => {
      await call(sessionId, () => s(sessionId).stop(stop as never))
    },
    state: (sessionId) => call(sessionId, () => s(sessionId).view()) as never,
    exists: (sessionId) => reach(() => s(sessionId).exists()),
    parkedItem: (sessionId, itemId) => reach(() => s(sessionId).parkedItem(itemId)) as never,
    subagents: (sessionId) => reach(() => s(sessionId).calls('subagent')) as never,
    pipelines: (sessionId) => reach(() => s(sessionId).calls('pipeline')) as never,
    ready: async () => {
      ports.ready()
    },
  }
}
