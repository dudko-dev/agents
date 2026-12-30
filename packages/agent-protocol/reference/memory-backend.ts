// The REFERENCE BACKEND: swarm-shared's gateway (`createGatewayHandler`, the exact handler every
// swarm platform serves) over a platform that keeps everything in this process's memory - the
// session's logic is swarm-shared's reducer (`session-state.ts`, the single writer), a turn is one
// `agent.run` of the Node core, a parked turn is resumed with its answers, steering goes through
// swarm-shared's `createSteering`. No Temporal, no database, one process: what the contract
// describes and nothing a platform adds. The tests drive it in process; `reference/serve.ts`
// serves it on a loopback port for the conformance runner.
//
// Not a production backend (no durability, no lease, no limits beyond the gateway's), and no
// static subagents or pipelines: their listings are always empty here.
import {
  createAgent,
  createRunControl,
  type AgentEvent,
  type IAgent,
  type IAgentConfig,
  type ParkAnswer,
  type ParkedItem,
} from '@dudko.dev/agent'
import {
  acceptAnswer,
  acceptMessage,
  acceptStop,
  compareCursors,
  createGatewayHandler,
  createSteering,
  finishTurn,
  formatCursor,
  initialState,
  SessionEndedError,
  SessionExistsError,
  SessionNotFoundError,
  silentLogger,
  steeringFor,
  takeTurn,
  view,
  type IApiConfig,
  type ICursor,
  type IEventFeed,
  type IGatewayHandler,
  type IParkedRequest,
  type IParkedRow,
  type ISessionBackend,
  type ISessionOptions,
  type ISessionState,
  type IStreamRow,
  type ISubscription,
  type ITurnInput,
  type TurnOutcome,
  type WaitResult,
  // By path, not by name: a private sibling must not be in this package's manifest.
} from '../../../examples/swarm-shared/dist/index.js'

// turn.started sorts before every attempt of its turn, turn.ended after all of them.
export const TURN_START_ATTEMPT = 0
export const TURN_END_ATTEMPT = 2147483647

export const REFERENCE_SESSION_OPTIONS: ISessionOptions = {
  idleTimeoutMs: 0,
  turnTimeoutMs: 120_000,
  heartbeatTimeoutMs: 30_000,
  maxTurnAttempts: 1,
  maxTurnsPerRun: 1000,
  historyMaxChars: 200_000,
  maxQueuedMessages: 10,
}

export const REFERENCE_API_CONFIG: IApiConfig = {
  auth: { mode: 'none' },
  corsOrigins: ['*'],
  maxBodyBytes: 65_536,
  messageMaxChars: 8000,
  sse: { maxConnections: 64, keepAliveMs: 15_000, batch: 100 },
}

// Errors as { name, message } (JSON.stringify makes an Error `{}`), as every platform stores them.
const replacer = (_key: string, value: unknown): unknown =>
  value instanceof Error ? { name: value.name, message: value.message } : value
const jsonOf = (value: unknown): string => JSON.stringify(value, replacer)

interface ISession {
  id: string
  owner?: string
  state: ISessionState
  rows: IStreamRow[]
  keys: Set<string>
  parked: Map<string, IParkedRow>
  // turn -> the run that serves it (a parked turn resumes it).
  runs: Map<number, string>
  ended: boolean
  turnAbort?: AbortController
  pumping: boolean
  subscribers: Set<{ notify: () => void }>
}

export interface IMemoryPlatformOptions {
  // The agent of every turn. Its persistence must keep snapshots and a journal (parking).
  agentConfig: IAgentConfig
  session?: Partial<ISessionOptions>
  // How often a running turn reads its steering list (default 50 ms).
  steerPollMs?: number
  now?: () => number
  // The session id the gateway would draw; the tests make them predictable.
}

export interface IMemoryPlatform {
  backend: ISessionBackend
  feed: IEventFeed
  // Every turn that runs now has ended (or parked).
  idle: () => Promise<void>
  close: () => Promise<void>
}

// The core's parked items as the session keeps them (swarm's `requestsOf`, with no children).
const requestsOf = (items: ParkedItem[]): IParkedRequest[] =>
  items.map((item) => {
    const { id, kind, ...question } = item
    return { requestId: id, kind, question }
  })

export const createMemoryPlatform = async (o: IMemoryPlatformOptions): Promise<IMemoryPlatform> => {
  const now = o.now ?? Date.now
  const options: ISessionOptions = { ...REFERENCE_SESSION_OPTIONS, ...o.session }
  const agent: IAgent = await createAgent(o.agentConfig)
  const sessions = new Map<string, ISession>()
  const running = new Set<Promise<unknown>>()
  let open = 0

  const sessionOf = (id: string): ISession => {
    const s = sessions.get(id)
    if (!s) throw new SessionNotFoundError(id)
    return s
  }
  const live = (id: string): ISession => {
    const s = sessionOf(id)
    if (s.ended) throw new SessionEndedError(id)
    return s
  }

  const append = (s: ISession, cursor: ICursor, json: string): void => {
    const key = formatCursor(cursor)
    // Written once: a repeat is a no-op (a resumed turn's turn.started, a replayed event).
    if (s.keys.has(key)) return
    s.keys.add(key)
    const row: IStreamRow = { cursor, json }
    let i = s.rows.length
    while (i > 0 && compareCursors(s.rows[i - 1]!.cursor, cursor) > 0) i -= 1
    s.rows.splice(i, 0, row)
    for (const sub of s.subscribers) sub.notify()
  }
  const marker = (s: ISession, turn: number, attempt: number, body: Record<string, unknown>) =>
    append(s, { turn, attempt, seq: 0 }, jsonOf({ ...body, turn }))

  const runTurn = async (s: ISession, input: ITurnInput): Promise<TurnOutcome> => {
    const turn = input.turn
    const resume = input.answers !== undefined
    marker(s, turn, TURN_START_ATTEMPT, {
      messageIds: input.messageIds,
      input: input.input,
      type: 'turn.started',
    })
    const runId = resume ? s.runs.get(turn)! : `run-${s.id}-${turn}`
    s.runs.set(turn, runId)
    if (resume) {
      for (const id of Object.keys(input.answers!)) {
        const row = s.parked.get(id)
        if (row && row.state === 'pending') row.state = 'answered'
      }
    }
    const stop = new AbortController()
    s.turnAbort = stop
    const control = createRunControl()
    const had = resume
      ? ((await o.agentConfig.persistence?.loadRun?.(runId))?.userUpdates?.length ?? 0)
      : 0
    const steering = createSteering({
      control,
      fetch: async (from) => steeringFor(s.state, turn, from),
      base: had,
      intervalMs: o.steerPollMs ?? 50,
    })
    let lastAttempt = 1
    const onEvent = (raw: AgentEvent): void => {
      const event = steering.event(raw)
      if (!event.runId || !event.seq || !event.attempt) return
      lastAttempt = event.attempt
      append(s, { turn, attempt: event.attempt, seq: event.seq }, jsonOf(event))
    }
    const steered = (): { steered?: number; steeredIds?: string[] } => {
      const n = steering.delivered()
      const ids = steering.deliveredIds()
      return { ...(n > 0 ? { steered: n } : {}), ...(ids?.length ? { steeredIds: ids } : {}) }
    }
    await steering.start()
    try {
      const answers: Record<string, ParkAnswer> = Object.fromEntries(
        Object.entries(input.answers ?? {}).map(([id, a]) => [id, a.value as ParkAnswer]),
      )
      const result = await agent.run(
        resume
          ? {
              input: '',
              resumeFromRunId: runId,
              answers,
              ...(input.thinking ? { thinking: input.thinking } : {}),
              signal: stop.signal,
              onEvent,
              control,
            }
          : {
              runId,
              input: input.input,
              history: input.history,
              ...(input.context ? { context: input.context } : {}),
              ...(input.thinking ? { thinking: input.thinking } : {}),
              signal: stop.signal,
              onEvent,
              control,
            },
      )
      await steering.stop()
      if (result.parked) {
        const requests = requestsOf(result.parked.items)
        for (const r of requests) {
          s.parked.set(r.requestId, {
            sessionId: s.id,
            itemId: r.requestId,
            turn,
            runId,
            kind: r.kind,
            answeredBy: 'client',
            item: { kind: r.kind, ...(r.question as object) },
            state: 'pending',
          })
        }
        return {
          status: 'parked',
          runId,
          attempt: lastAttempt,
          turnAttempt: lastAttempt,
          requests,
          ...steered(),
        }
      }
      return {
        status: 'completed',
        runId,
        attempt: lastAttempt,
        text: result.text,
        usage: result.usage,
        ...(result.compactedHistory ? { compactedHistory: result.compactedHistory } : {}),
        ...steered(),
      }
    } catch (err) {
      await steering.stop()
      if (stop.signal.aborted) {
        return { status: 'stopped', runId, attempt: lastAttempt, ...steered() }
      }
      return { status: 'failed', error: err instanceof Error ? err.message : String(err) }
    }
  }

  // The session's single writer: write the markers the reducer queued, start the next turn.
  const pump = (s: ISession): void => {
    if (s.pumping) return
    s.pumping = true
    try {
      for (const end of s.state.endings.splice(0)) {
        const { sessionId: _sid, turn, closes: _closes, ...body } = end
        void [_sid, _closes]
        marker(s, turn, TURN_END_ATTEMPT, { ...body, type: 'turn.ended' })
        // Whatever the turn still waited for is over with it.
        for (const row of s.parked.values()) {
          if (row.turn === turn && row.state === 'pending') row.state = 'cancelled'
        }
      }
      // No children here: no child markers to write.
      s.state.markers.splice(0)
      if (s.state.running) return
      const input = takeTurn(s.state, now())
      if (!input) {
        if (s.state.ending && !s.state.parked) s.ended = true
        return
      }
      const p = runTurn(s, input).then(
        (outcome) => outcome,
        (err: unknown): TurnOutcome => ({ status: 'failed', error: String(err) }),
      )
      running.add(p)
      void p.then((outcome) => {
        running.delete(p)
        s.turnAbort = undefined
        finishTurn(s.state, input, outcome, now())
        pump(s)
      })
    } finally {
      s.pumping = false
    }
  }

  const backend: ISessionBackend = {
    create: async (sessionId, first, owner) => {
      const had = sessions.get(sessionId)
      if (had) {
        if (had.owner !== owner) throw new SessionExistsError(sessionId)
        return
      }
      const s: ISession = {
        id: sessionId,
        ...(owner !== undefined ? { owner } : {}),
        state: initialState(sessionId, options),
        rows: [],
        keys: new Set(),
        parked: new Map(),
        runs: new Map(),
        ended: false,
        pumping: false,
        subscribers: new Set(),
      }
      sessions.set(sessionId, s)
      if (first) acceptMessage(s.state, first)
      pump(s)
    },
    message: async (sessionId, message) => {
      const s = live(sessionId)
      const decided = acceptMessage(s.state, message)
      if (decided === 'ended') throw new SessionEndedError(sessionId)
      pump(s)
      return decided
    },
    answer: async (sessionId, answer) => {
      const s = live(sessionId)
      acceptAnswer(s.state, { ...answer, by: 'client' })
      pump(s)
    },
    answerChild: async (sessionId) => {
      // No children on this platform: nothing ever waits there.
      throw new SessionNotFoundError(sessionId)
    },
    stop: async (sessionId, stopRequest) => {
      const s = live(sessionId)
      acceptStop(s.state, stopRequest, now())
      if (s.state.running && s.state.stopping) s.turnAbort?.abort(new Error('stopped by the user'))
      pump(s)
    },
    state: async (sessionId) => view(live(sessionId).state),
    exists: async (sessionId) => sessions.has(sessionId),
    parkedItem: async (sessionId, itemId) => {
      const row = sessions.get(sessionId)?.parked.get(itemId)
      return row ? { ...row } : undefined
    },
    subagents: async () => [],
    pipelines: async () => [],
    ownerOf: async (sessionId) => sessions.get(sessionId)?.owner,
    ready: async () => {},
  }

  const feed: IEventFeed = {
    after: async (sessionId, after, limit) => {
      const s = sessions.get(sessionId)
      if (!s) return []
      return s.rows.filter((r) => compareCursors(r.cursor, after) > 0).slice(0, limit)
    },
    subscribe: (sessionId): ISubscription => {
      let pending = false
      let wake: ((r: WaitResult) => void) | undefined
      const sub = {
        notify: () => {
          if (wake) {
            const w = wake
            wake = undefined
            w('notified')
          } else {
            pending = true
          }
        },
      }
      const s = sessions.get(sessionId)
      s?.subscribers.add(sub)
      open += 1
      let closed = false
      return {
        wait: (ms, signal) =>
          new Promise<WaitResult>((resolve) => {
            if (closed || signal?.aborted) return resolve('closed')
            if (pending) {
              pending = false
              return resolve('notified')
            }
            const timer = setTimeout(() => finish('timeout'), ms)
            const onAbort = (): void => finish('closed')
            signal?.addEventListener('abort', onAbort, { once: true })
            function finish(r: WaitResult): void {
              clearTimeout(timer)
              signal?.removeEventListener('abort', onAbort)
              wake = undefined
              resolve(r)
            }
            wake = finish
          }),
        close: () => {
          if (closed) return
          closed = true
          s?.subscribers.delete(sub)
          open -= 1
          wake?.('closed')
        },
      }
    },
    ready: () => true,
    open: () => open,
  }

  return {
    backend,
    feed,
    idle: async () => {
      while (running.size > 0) await Promise.all([...running])
    },
    close: async () => {
      for (const s of sessions.values()) s.turnAbort?.abort(new Error('the platform closes'))
      while (running.size > 0) await Promise.allSettled([...running])
      await agent.close().catch(() => {})
    },
  }
}

export interface IReferenceGateway {
  handler: IGatewayHandler
  platform: IMemoryPlatform
  close: () => Promise<void>
}

// swarm-shared's handler on the memory platform: the whole gateway, in process.
export const createReferenceGateway = async (o: {
  agentConfig: IAgentConfig
  api?: Partial<IApiConfig>
  session?: Partial<ISessionOptions>
  steerPollMs?: number
}): Promise<IReferenceGateway> => {
  const platform = await createMemoryPlatform({
    agentConfig: o.agentConfig,
    ...(o.session ? { session: o.session } : {}),
    ...(o.steerPollMs !== undefined ? { steerPollMs: o.steerPollMs } : {}),
  })
  const handler = createGatewayHandler({
    config: { ...REFERENCE_API_CONFIG, ...o.api },
    backend: platform.backend,
    feed: platform.feed,
    log: silentLogger,
    storeName: 'memory',
  })
  return {
    handler,
    platform,
    close: async () => {
      handler.closeStreams()
      await platform.close()
    },
  }
}
