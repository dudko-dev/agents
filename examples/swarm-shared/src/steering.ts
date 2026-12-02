// A turn's worker side of steering (session-state.ts, "steering a running turn"): while the
// turn's `agent.run` lasts, read the turn's steering list from the session's single writer and
// send what the run does not have yet to the run's control (the core's `createRunControl()`), in
// list order, each id at most once; tag the core's `message.queued` / `message.delivered` events
// with the swarm's message id; count what the run delivered (`TurnResult.steered`).
//
// Platform-free: the read (`fetch`) is the platform's - a Temporal query, a Durable Object's RPC,
// a read of the session's document or item - and the control is any object with `send` (the
// core's, which this package never imports at run time).
import type { IUserMessage } from './session-types.ts'

// How often a worker reads the turn's steering list while its run lasts. A message reaches the
// run at its next boundary anyway (a tool round, a step's end): a second is well within that.
export const STEER_POLL_MS = 1000
// The longest a read may take: one that has not answered by then is given up (an error: the next
// read tries again) - a hung read never holds the run's start or the turn's end.
export const STEER_READ_TIMEOUT_MS = 5000

// What of the core's RunControl the worker uses.
export interface ISteerControl {
  send: (text: string, options?: { context?: Record<string, string | number | boolean> }) => boolean
}

export interface ISteeringOptions {
  control: ISteerControl
  // The running turn's steering list from `from` on (session-state.ts `steeringFor`); undefined
  // when the turn no longer runs (it is over, stopped, or this worker's phase is not the current
  // one): the worker stops reading.
  // `signal` aborts when the steering stops (a read may pass it on, or ignore it: a read that
  // answers after the stop is not used).
  fetch: (from: number, signal: AbortSignal) => Promise<IUserMessage[] | undefined>
  // How many of the list the run has already: a resumed run's snapshot `userUpdates` (the run
  // delivered the first n before), 0 for a fresh run.
  base: number
  intervalMs?: number
  // How long a read may take (default STEER_READ_TIMEOUT_MS).
  readTimeoutMs?: number
  // Back off while nothing new comes: each read that brought nothing doubles the wait, up to this
  // (a read that brought something goes back to `intervalMs`). Absent: a fixed interval. For a
  // read that is dear (a Temporal query may replay the workflow's history when it is not cached).
  maxIntervalMs?: number
  // The wait between two reads (tests move their own time). Resolves early on `signal`.
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  // A read that failed (the next one tries again).
  onError?: (err: unknown) => void
}

export interface ISteering {
  // The first read, BEFORE the run starts: what the run is owed is sent now (the control holds
  // it until the run starts reading - then the core announces it), and the reads every
  // `intervalMs` begin. Never throws: a failed read is retried by the next one.
  start: () => Promise<void>
  // Every event of the run, before it is written: `message.queued` / `message.delivered` of a
  // message sent here get its `messageId` (the swarm's), and the delivered ones are counted.
  event: <E extends { type: string }>(event: E) => E
  // The run is over: no more reads and no more sends - at once (a read in flight is not waited
  // for: what it answers is not used).
  stop: () => Promise<void>
  // How many of the turn's steering list the run has delivered: `base` + what it delivered now.
  delivered: () => number
  // Their ids, in order (`TurnResult.steeredIds`: what the reducer keeps with the turn), or
  // undefined when the run resumed with some and the list was never read (the worker cannot name
  // them: it reports the count, `delivered`).
  deliveredIds: () => string[] | undefined
}

// `p`, unless `ms` pass or `signal` aborts first (then an error).
const bounded = <T>(p: Promise<T>, ms: number, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('steering: stopped'))
    const timer = setTimeout(() => finish(new Error(`steering: the read took over ${ms} ms`)), ms)
    const onAbort = (): void => finish(new Error('steering: stopped'))
    signal.addEventListener('abort', onAbort, { once: true })
    function finish(err: Error | undefined, value?: T): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve(value as T)
    }
    p.then(
      (value) => finish(undefined, value),
      (err: unknown) => finish(err instanceof Error ? err : new Error(String(err))),
    )
  })

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })

export const createSteering = (o: ISteeringOptions): ISteering => {
  const intervalMs = o.intervalMs ?? STEER_POLL_MS
  const readTimeoutMs = o.readTimeoutMs ?? STEER_READ_TIMEOUT_MS
  const sleep = o.sleep ?? wait
  const base = Math.max(0, Math.floor(o.base))
  // The list as read so far (a prefix of the turn's list: it only grows while the turn runs).
  const known: IUserMessage[] = []
  const ids = new Set<string>()
  let primed = false
  // Sent to the control from this index of the list on (the run has the ones before).
  let sendFrom = 0
  // Sent, in order, waiting for the core's `message.queued` (which names its own id).
  const awaitingQueued: string[] = []
  const byControlId = new Map<string, string>()
  const deliveredIds = new Set<string>()
  let closed = false
  const halt = new AbortController()
  let inFlight: Promise<boolean> | undefined

  // Whether the read brought a message not seen before.
  const read = async (): Promise<boolean> => {
    let got: IUserMessage[] | undefined
    try {
      got = await bounded(
        o.fetch(primed ? known.length : 0, halt.signal),
        readTimeoutMs,
        halt.signal,
      )
    } catch (err) {
      if (!halt.signal.aborted) o.onError?.(err)
      return false
    }
    if (got === undefined) {
      // The turn no longer runs here: nothing more is sent.
      closed = true
      return false
    }
    const had = known.length
    if (!primed) {
      primed = true
      sendFrom = Math.min(base, got.length)
    }
    for (const m of got) {
      if (closed) return known.length > had
      // A repeat (the list read twice over a lost answer) is never sent again.
      if (ids.has(m.id)) continue
      ids.add(m.id)
      known.push(m)
      if (known.length <= sendFrom) continue
      // Before `send`: a run that is reading announces it (`message.queued`) inside the call.
      awaitingQueued.push(m.id)
      const sent = o.control.send(m.text, m.context ? { context: m.context } : undefined)
      if (!sent) {
        awaitingQueued.pop()
        // The run is over: this one and the rest go back to the queue (finishTurn).
        closed = true
        return true
      }
    }
    return known.length > had
  }

  const once = (): Promise<boolean> => {
    if (!inFlight) {
      inFlight = read().finally(() => {
        inFlight = undefined
      })
    }
    return inFlight
  }

  return {
    start: async () => {
      await once()
      const maxMs = Math.max(intervalMs, o.maxIntervalMs ?? intervalMs)
      let waitMs = intervalMs
      // Never rejects (a read's failure is an error to `onError`); ends at the stop.
      void (async () => {
        while (!closed && !halt.signal.aborted) {
          await sleep(waitMs, halt.signal)
          if (closed || halt.signal.aborted) break
          waitMs = (await once()) ? intervalMs : Math.min(waitMs * 2, maxMs)
        }
      })()
    },
    event: (event) => {
      const e = event as unknown as { type: string; id?: unknown }
      if (e.type === 'message.queued' && typeof e.id === 'string') {
        const messageId = awaitingQueued.shift()
        if (messageId !== undefined) {
          byControlId.set(e.id, messageId)
          return { ...event, messageId }
        }
      } else if (e.type === 'message.delivered' && typeof e.id === 'string') {
        const messageId = byControlId.get(e.id)
        if (messageId !== undefined) {
          deliveredIds.add(messageId)
          return { ...event, messageId }
        }
      }
      return event
    },
    stop: async () => {
      closed = true
      halt.abort()
    },
    delivered: () =>
      (primed ? sendFrom : base) +
      known.slice(sendFrom).filter((m) => deliveredIds.has(m.id)).length,
    deliveredIds: () => {
      if (!primed && base > 0) return undefined
      return known
        .slice(0, primed ? sendFrom : 0)
        .concat(known.slice(sendFrom).filter((m) => deliveredIds.has(m.id)))
        .map((m) => m.id)
    },
  }
}
