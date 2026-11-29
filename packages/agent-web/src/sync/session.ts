import { portOf, type RunControl } from '../agent/control.js'
import type { AgentEvent } from '../events.js'
import {
  currentTab,
  heldExclusively,
  hubOf,
  isRecord,
  lockManager,
  newSyncId,
  scopeOf,
  SYNC_ID_RE,
  SYNC_VERSION,
  type LockManagerLike,
  type Tab,
} from './tab.js'

/**
 * One session, one runner - and a run that other tabs can watch and steer.
 *
 * A run of a session whose memory the origin's tabs share (`IndexedDBStore`) holds a Web Lock
 * named after the database and the session for its whole duration: a second run of the same
 * session - in another tab, or in this one - waits for it (`sessionLock: 'wait'`), or fails at
 * once (`'fail'`). The browser releases a lock when its tab closes or crashes.
 *
 * The tab that holds the lock RELAYS the run on a channel named the same way: its events
 * (clipped, see `slimEvent`), its state (running / idle), and a replay of what happened so far for
 * a tab that joins late. It answers two requests from the other tabs: a message for the run
 * (through the run's `RunControl`) and stop. Nothing else crosses: a tool approval is answered
 * only in the tab that runs the tool (docs/security.md says why). `watchSession` is the other
 * tabs' end.
 *
 * Every message is untrusted input - any page of the origin can post on the channel: the shape is
 * checked, sizes are capped, an unknown type is ignored.
 */

export type SessionLockMode = 'wait' | 'fail' | 'off'
export const SESSION_LOCK_MODES: readonly SessionLockMode[] = ['wait', 'fail', 'off']

/** Who holds a session's lock: another tab of the origin, or another run in this tab. */
export type SessionHolder = 'another-tab' | 'this-tab'

/** `sessionLock: 'fail'`: the session is already running. Nothing of the run happened. */
export class SessionBusyError extends Error {
  readonly sessionId: string
  readonly heldBy: SessionHolder
  constructor(sessionId: string, heldBy: SessionHolder) {
    super(
      `session "${sessionId}" is already running ${heldBy === 'this-tab' ? 'in this tab' : 'in another tab'}; with sessionLock 'fail' a run does not wait for it`,
    )
    this.name = 'SessionBusyError'
    this.sessionId = sessionId
    this.heldBy = heldBy
  }
}

/** The lock (and the relay's channel) of one session of one database. */
export const sessionLockName = (dbName: string, sessionId: string): string =>
  `@dudko.dev/agent-web/session:${scopeOf(dbName)}:${encodeURIComponent(sessionId)}`

// ── limits on what crosses ──────────────────────────────────────────────────────────────────────
/** A string of a relayed event longer than this is clipped. */
export const RELAY_MAX_STRING = 8_000
/** An array of a relayed event keeps this many items. */
export const RELAY_MAX_ARRAY = 200
/** An object of a relayed event keeps this many keys. */
export const RELAY_MAX_KEYS = 100
/** Deeper than this a relayed event is cut. */
export const RELAY_MAX_DEPTH = 8
/** A replay holds at most this many events (deltas are joined first)... */
export const RELAY_MAX_REPLAY_EVENTS = 2_000
/** ...and about this many characters; the oldest go first (never `run.start`). */
export const RELAY_MAX_REPLAY_CHARS = 2_000_000
/** A message sent from another tab is refused above this length. */
export const RELAY_MAX_SEND_CHARS = 32_000
/** At most this many messages from other tabs per run. */
export const RELAY_MAX_SENDS = 50
/**
 * Full replays answered per second; past that a watcher gets an empty one and follows from now
 * (a flood of `hello`s cannot make the running tab copy its buffer over and over).
 */
export const RELAY_MAX_REPLAYS_PER_SECOND = 8
/** A watcher re-asks (`hello`) at most this often when its events have a gap. */
const WATCH_RESYNC_MS = 1_000
/**
 * How often a watcher asks the lock manager whether the run's tab still holds the session (while
 * it follows a run, or a message it sent waits for its answer).
 */
const WATCH_HOLDER_POLL_MS = 1_000
/** A watcher keeps at most this many events while it waits for its replay. */
const WATCH_MAX_PENDING = 500
/**
 * How long a watcher waits for the running tab to confirm a STOP. A message has no such bound
 * (see `SessionWatch.send`): its answer is the running tab's, and a tab the browser froze in the
 * background answers late, not never.
 */
const STOP_ACK_TIMEOUT_MS = 3_000
/**
 * The lock coming free and the holder's last messages travel separately: once it is free, the
 * messages get this long before a run that never said it ended is reported `gone`.
 */
const GONE_GRACE_MS = 300

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const EVENT_TYPE_RE = /^[a-z][a-z0-9.-]{0,63}$/

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const clipText = (s: string): string =>
  s.length > RELAY_MAX_STRING ? `${s.slice(0, RELAY_MAX_STRING - 1)}…` : s

/**
 * A copy of a value that may cross a channel: strings clipped, arrays and objects capped, depth
 * bounded, bytes and functions left out, an Error by its message. Idempotent.
 */
export const slimEvent = (value: unknown, depth = 0): unknown => {
  if (typeof value === 'string') return clipText(value)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object') return undefined
  if (value instanceof Error) return clipText(value.message)
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[${(value as ArrayBuffer).byteLength} bytes]`
  }
  if (depth >= RELAY_MAX_DEPTH) return '[…]'
  if (Array.isArray(value)) {
    const out = value.slice(0, RELAY_MAX_ARRAY).map((v) => slimEvent(v, depth + 1) ?? null)
    if (value.length > RELAY_MAX_ARRAY) out.push(`[… ${value.length - RELAY_MAX_ARRAY} more]`)
    return out
  }
  const out: Record<string, unknown> = {}
  let keys = 0
  for (const [k, v] of Object.entries(value)) {
    // A key that would reach the object's prototype (`out.__proto__ = …` sets it) never crosses.
    if (UNSAFE_KEYS.has(k)) continue
    if (keys >= RELAY_MAX_KEYS) break
    keys += 1
    const s = slimEvent(v, depth + 1)
    if (s !== undefined) out[k] = s
  }
  return out
}

/** About how many characters a slimmed value holds (for the replay's budget). */
const charsOf = (value: unknown): number => {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce((n: number, v) => n + charsOf(v), 2)
  if (isRecord(value)) {
    let n = 2
    for (const [k, v] of Object.entries(value)) n += k.length + charsOf(v)
    return n
  }
  return 4
}

/** A relayed event as a watcher accepts it: an object with a plausible `type`, slimmed. */
export const relayedEventOf = (value: unknown): AgentEvent | undefined => {
  if (!isRecord(value) || typeof value.type !== 'string' || !EVENT_TYPE_RE.test(value.type)) {
    return undefined
  }
  return slimEvent(value) as AgentEvent
}

const idOk = (value: unknown): value is string =>
  typeof value === 'string' && SYNC_ID_RE.test(value)

/** What another tab asks the running tab. Anything else is not a request. */
type WatcherMessage =
  { t: 'hello'; id: string } | { t: 'send'; id: string; text: string } | { t: 'stop'; id: string }

export const watcherMessageOf = (data: unknown): WatcherMessage | undefined => {
  if (!isRecord(data) || data.v !== SYNC_VERSION || !idOk(data.from) || !idOk(data.id)) {
    return undefined
  }
  if (data.t === 'hello' || data.t === 'stop') return { t: data.t, id: data.id }
  if (data.t === 'send' && typeof data.text === 'string') {
    return { t: 'send', id: data.id, text: data.text }
  }
  return undefined
}

/** What the running tab tells the others; `from` is the tab id it says it posts under. */
type HolderMessage = { from: string } & (
  | { t: 'run'; runId: string; state: 'running' | 'idle'; stopped: boolean }
  | { t: 'event'; runId: string; n: number; event: AgentEvent }
  | {
      t: 'replay'
      to: string
      runId: string
      n: number
      ns: number[]
      events: AgentEvent[]
      truncated: boolean
    }
  | { t: 'ack'; id: string; ok: boolean }
)

const countOk = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min

export const holderMessageOf = (data: unknown): HolderMessage | undefined => {
  if (!isRecord(data) || data.v !== SYNC_VERSION || !idOk(data.from)) return undefined
  const from = data.from
  if (data.t === 'ack') {
    return idOk(data.id) && typeof data.ok === 'boolean'
      ? { from, t: 'ack', id: data.id, ok: data.ok }
      : undefined
  }
  if (typeof data.runId !== 'string' || !RUN_ID_RE.test(data.runId)) return undefined
  const runId = data.runId
  switch (data.t) {
    case 'run':
      return data.state === 'running' || data.state === 'idle'
        ? { from, t: 'run', runId, state: data.state, stopped: data.stopped === true }
        : undefined
    case 'event': {
      const event = relayedEventOf(data.event)
      return countOk(data.n, 1) && event ? { from, t: 'event', runId, n: data.n, event } : undefined
    }
    case 'replay': {
      if (!idOk(data.to) || !countOk(data.n, 0) || !Array.isArray(data.events)) return undefined
      if (data.events.length > RELAY_MAX_REPLAY_EVENTS) return undefined
      // Each entry's place in the run: rising, none past the replay's own `n`.
      const ns = data.ns
      const top = data.n
      if (!Array.isArray(ns) || ns.length !== data.events.length) return undefined
      if (!ns.every((x, i) => countOk(x, 1) && x <= top && (i === 0 || x > ns[i - 1]))) {
        return undefined
      }
      const events: AgentEvent[] = []
      for (const raw of data.events) {
        const event = relayedEventOf(raw)
        if (!event) return undefined
        events.push(event)
      }
      return {
        from,
        t: 'replay',
        to: data.to,
        runId,
        n: data.n,
        ns: ns as number[],
        events,
        truncated: data.truncated === true,
      }
    }
    default:
      return undefined
  }
}

// ── the lock ────────────────────────────────────────────────────────────────────────────────────

// The locks a run's caller holds, handed to a subagent's run with its options (never a field of
// them: not API). A run never waits for a lock its own caller holds - that caller waits for it.
const inheritedLocks = new WeakMap<object, readonly string[]>()

/** Internal: run `options` under the session locks `names` (a subagent of a run holding them). */
export const withSessionLocks = <T extends object>(options: T, names: readonly string[]): T => {
  if (names.length) inheritedLocks.set(options, [...names])
  return options
}

/** Internal: the session locks a run was handed by its caller. */
export const sessionLocksOf = (options: object): readonly string[] =>
  inheritedLocks.get(options) ?? []

export interface SessionHold {
  readonly name: string
  /**
   * Give the lock back; resolves once the lock manager has freed it (it does so asynchronously:
   * a run that resolved before would let the next run of the session find it still taken).
   * Idempotent.
   */
  release(): Promise<void>
}

const abortError = (): Error => {
  const err = new Error('The run was stopped while it waited for the session')
  err.name = 'AbortError'
  return err
}

/**
 * Take a session's lock: at once when it is free; otherwise `'fail'` throws `SessionBusyError`,
 * `'wait'` calls `onBusy` and waits until it is free or `signal` aborts (an AbortError).
 */
export const acquireSessionLock = async (o: {
  locks: LockManagerLike
  tab: Tab
  name: string
  sessionId: string
  mode: 'wait' | 'fail'
  signal?: AbortSignal
  onBusy: (heldBy: SessionHolder) => void
}): Promise<{ hold?: SessionHold; waitedMs?: number; unavailable?: unknown }> => {
  const take = (options: { ifAvailable?: boolean; signal?: AbortSignal }) =>
    new Promise<SessionHold | null>((resolve, reject) => {
      let granted = false
      // Settles once the lock manager has given the lock back.
      let request: Promise<unknown> | undefined = undefined
      request = o.locks
        .request(o.name, options, (lock) => {
          granted = true
          if (!lock) {
            resolve(null)
            return undefined
          }
          // Held until `release`: the lock goes back when this promise settles.
          return new Promise<void>((free) => {
            o.tab.held.add(o.name)
            let released: Promise<void> | undefined
            resolve({
              name: o.name,
              release: () => {
                if (!released) {
                  o.tab.held.delete(o.name)
                  free()
                  released = (request as Promise<unknown>).then(
                    () => undefined,
                    () => undefined,
                  )
                }
                return released
              },
            })
          })
        })
        .catch((err: unknown) => {
          if (!granted) reject(err)
        })
    })
  if (o.signal?.aborted) throw abortError()
  let now: SessionHold | null
  try {
    now = await take({ ifAvailable: true })
  } catch (err) {
    // The lock manager refuses this page altogether (an opaque origin: SecurityError): as if
    // there were no Web Locks - the caller runs unlocked and says so once.
    return { unavailable: err }
  }
  if (now) return { hold: now }
  // Not free this instant. Only an EXCLUSIVE holder is a run of the session; a request ahead of us
  // in the queue or a shared hold (someone looking) is not a reason to say busy - or to fail.
  const exclusive = await heldExclusively(o.locks, o.name)
  const busy = exclusive !== false
  if (busy) {
    const heldBy: SessionHolder = o.tab.held.has(o.name) ? 'this-tab' : 'another-tab'
    if (o.mode === 'fail') throw new SessionBusyError(o.sessionId, heldBy)
    o.onBusy(heldBy)
  }
  const started = Date.now()
  try {
    const hold = (await take(o.signal ? { signal: o.signal } : {})) as SessionHold
    return { hold, ...(busy ? { waitedMs: Date.now() - started } : {}) }
  } catch (err) {
    if (o.signal?.aborted) throw abortError()
    return { unavailable: err }
  }
}

// ── the running tab's side ──────────────────────────────────────────────────────────────────────

export interface SessionRelay {
  /** The run's signal: the host's, and a stop asked by another tab. */
  readonly signal: AbortSignal
  /** Relay one event of the run (it is slimmed here). */
  event(event: AgentEvent): void
  /** The run is over: say so, stop answering. */
  end(stopped: boolean): void
}

const DELTAS = new Set([
  'plan.thought-delta',
  'step.text-delta',
  'step.reasoning-delta',
  'final.text-delta',
  'final.reasoning-delta',
])

const deltaKey = (e: Record<string, unknown>): string =>
  `${String(e.type)}\u0000${String((e.step as { id?: unknown } | undefined)?.id ?? '')}\u0000${String(e.nodeId ?? '')}\u0000${String(e.visit ?? '')}`

const anySignal = (host: AbortSignal | undefined, own: AbortSignal): AbortSignal => {
  if (!host) return own
  const any = (AbortSignal as { any?: (signals: AbortSignal[]) => AbortSignal }).any
  if (typeof any === 'function') return any([host, own])
  const both = new AbortController()
  for (const s of [host, own]) {
    if (s.aborted) both.abort(s.reason)
    else s.addEventListener('abort', () => both.abort(s.reason), { once: true })
  }
  return both.signal
}

/**
 * Start relaying a run whose session lock this tab holds. Undefined without BroadcastChannel.
 * Nothing of the run is posted until a watcher asks (`hello`): the run says only that it runs
 * and when it ends. `control` (a message, a stop from another tab) is answered only when given.
 */
export const startSessionRelay = (o: {
  tab: Tab
  dbName: string
  sessionId: string
  runId: string
  /** The run's control; with `remoteControl` false another tab can neither write to nor stop it. */
  control?: RunControl
  remoteControl: boolean
  signal?: AbortSignal
}): SessionRelay | undefined => {
  const hub = hubOf(o.tab, sessionLockName(o.dbName, o.sessionId))
  if (!hub) return undefined
  const stopper = new AbortController()
  const signal = anySignal(o.signal, stopper.signal)
  const from = o.tab.id
  const buffer: { n: number; event: Record<string, unknown>; key?: string }[] = []
  let chars = 0
  let truncated = false
  let n = 0
  let sends = 0
  let ended = false
  // Someone asked: from then on the run's events are posted as they happen.
  let watched = false
  // Each watcher's ask is answered once (bounded: a flood of new ids empties it, nothing more).
  const replayed = new Set<string>()
  const recentReplays: number[] = []
  const port = o.remoteControl ? portOf(o.control) : undefined
  const post = (message: Record<string, unknown>) =>
    hub.post({ v: SYNC_VERSION, from, runId: o.runId, ...message })
  const ack = (id: string, ok: boolean) => hub.post({ v: SYNC_VERSION, from, t: 'ack', id, ok })

  const keep = (event: Record<string, unknown>) => {
    const last = buffer[buffer.length - 1]
    const key = DELTAS.has(String(event.type)) ? deltaKey(event) : undefined
    if (key && last?.key === key) {
      const joined = `${String(last.event.delta ?? '')}${String(event.delta ?? '')}`
      // Joined while the result still crosses whole; past that, a new entry.
      if (joined.length <= RELAY_MAX_STRING) {
        chars += String(event.delta ?? '').length
        last.event = { ...last.event, delta: joined, ...(event.seq ? { seq: event.seq } : {}) }
        last.n = n
        return
      }
    }
    buffer.push({ n, event, ...(key ? { key } : {}) })
    chars += charsOf(event)
    // The oldest go first, never the run's start: a late tab still opens the run.
    while (
      buffer.length > 1 &&
      (buffer.length > RELAY_MAX_REPLAY_EVENTS || chars > RELAY_MAX_REPLAY_CHARS)
    ) {
      const [dropped] = buffer.splice(1, 1)
      chars -= charsOf(dropped.event)
      truncated = true
    }
  }

  const unlisten = hub.listen((data) => {
    if (ended) return
    const m = watcherMessageOf(data)
    if (!m) return
    if (m.t === 'hello') {
      if (replayed.has(m.id)) return
      if (replayed.size >= 4096) replayed.clear()
      replayed.add(m.id)
      watched = true
      const now = Date.now()
      while (recentReplays.length && now - recentReplays[0] >= 1000) recentReplays.shift()
      // Over the rate: the watcher still follows the run - from now, without what came before.
      const full = recentReplays.length < RELAY_MAX_REPLAYS_PER_SECOND
      if (full) recentReplays.push(now)
      post({
        t: 'replay',
        to: m.id,
        n,
        events: full ? buffer.map((b) => b.event) : [],
        ns: full ? buffer.map((b) => b.n) : [],
        ...(truncated || !full ? { truncated: true } : {}),
      })
      return
    }
    // No control for other tabs (`sessionRelay: { control: false }`): watched, never steered.
    if (!o.remoteControl) {
      ack(m.id, false)
      return
    }
    if (m.t === 'stop') {
      stopper.abort()
      ack(m.id, true)
      return
    }
    // A message needs the run's control (a run without one never planned for messages).
    const text = m.text.trim()
    if (!port || !text || text.length > RELAY_MAX_SEND_CHARS || sends >= RELAY_MAX_SENDS) {
      ack(m.id, false)
      return
    }
    sends += 1
    ack(m.id, port.sendFrom(text, 'another-tab'))
  })
  post({ t: 'run', state: 'running' })

  return {
    signal,
    event(event) {
      if (ended) return
      const slim = slimEvent(event) as Record<string, unknown>
      n += 1
      if (watched) post({ t: 'event', n, event: slim })
      keep(slim)
    },
    end(stopped) {
      if (ended) return
      ended = true
      post({ t: 'run', state: 'idle', ...(stopped ? { stopped: true } : {}) })
      unlisten()
    },
  }
}

// ── the other tabs' side ────────────────────────────────────────────────────────────────────────

/** A session as another tab sees it. */
export interface SessionRunState {
  /** A run of the session is going in another tab. */
  running: boolean
  /** The run being watched (or the last one seen). */
  runId?: string
  /**
   * How the last run seen ended: `done`, `stopped`, or `gone` - its tab closed or crashed before
   * it said it was over (the browser freed the session's lock).
   */
  ended?: 'done' | 'stopped' | 'gone'
  /** The replay this tab joined with left out older events (a long run). */
  truncated?: boolean
}

export interface WatchSessionOptions {
  /** The session to watch: the agent's `sessionId` (a chat id). */
  sessionId: string
  /** The database of the session's memory (`IndexedDBStore`'s `dbName`; default `'agent-web'`). */
  dbName?: string
  /**
   * The run's events as they happen in the other tab, from its `run.start` (a tab that joins
   * late gets what happened so far first). Clipped: strings to `RELAY_MAX_STRING` characters.
   */
  onEvent?: (event: AgentEvent) => void
  /** Called whenever `state` changes. */
  onState?: (state: SessionRunState) => void
}

export interface SessionWatch {
  readonly state: SessionRunState
  /**
   * Say something to the run in the other tab: it reaches the model at the run's next boundary,
   * as `RunControl.send` does there. The answer is THAT tab's, and nothing else decides it while
   * the run goes:
   *
   * - `true` when that tab took the message (its acknowledgement);
   * - `false` when it refused it (the run has no `control`, already took `RELAY_MAX_SENDS`, or is
   *   finishing), or when the run ENDED without taking it - its tab said so (`done`, `stopped`), or
   *   nobody holds the session any more (`gone`: the tab closed or crashed). One tab's messages
   *   keep their order and it answers a message before it says its run is over, so an end with no
   *   answer before it means that run never took it.
   *
   * There is no time limit while the run's tab holds the session: a tab the browser froze in the
   * background (a phone does that to every tab out of sight) takes the message when it wakes, so
   * "no answer yet" is not a refusal - the promise stays pending, and a host that showed the text
   * as refused would hand it to a second run. Only the tab that announced the run decides: an
   * answer, or an end, posted under another tab's id is ignored (any page of the origin can post).
   *
   * Resolves `false` at once when nothing runs or the text is empty or over
   * `RELAY_MAX_SEND_CHARS`, and on `close()` - then the other tab may still take it: this watch no
   * longer knows. Where the browser cannot be asked who holds the session (no
   * `navigator.locks.query()`), a run whose tab closed is never seen to end, and a message to it
   * waits until `close()`.
   */
  send(text: string): Promise<boolean>
  /**
   * Stop the run in the other tab. Resolves true when that tab took the request, false when it
   * refused or no answer came in 3 s. A stop may keep that bound where a message may not: it is
   * idempotent - a stop a frozen tab takes late stops the run it was meant for, and asking again
   * stops it once.
   */
  stop(): Promise<boolean>
  /** Stop watching. A message still waiting for its answer resolves `false`. */
  close(): void
}

/** A request this watcher posted, waiting for the answer of the run's tab. */
interface Ask {
  kind: 'send' | 'stop'
  /** The run it was sent to, and the tab id that run's messages carry: only they decide it. */
  runId: string
  from: string
  settle: (ok: boolean) => void
}

/**
 * Watch a session that may be running in ANOTHER tab of the origin: its run's events and state,
 * and a way to send it a message or stop it. A run in this tab is not seen here - its own
 * `onEvent` has it. Needs BroadcastChannel (without it the state stays idle and `send` / `stop`
 * resolve false); a tab that closes mid-run is noticed through the session's lock (Web Locks).
 */
export const watchSession = (options: WatchSessionOptions): SessionWatch => {
  const dbName = options.dbName ?? 'agent-web'
  const name = sessionLockName(dbName, String(options.sessionId ?? ''))
  const tab = currentTab()
  const hub = options.sessionId ? hubOf(tab, name) : undefined
  let state: SessionRunState = { running: false }
  const inert: SessionWatch = {
    get state() {
      return state
    },
    send: async () => false,
    stop: async () => false,
    close: () => undefined,
  }
  if (!hub) return inert

  // The id of this watcher's latest `hello`: a replay is for it, and only for it.
  let id = newSyncId()
  let closed = false
  // The run this watcher follows event by event (its `n` is `lastN`), once a replay came.
  let following: string | undefined
  let lastN = 0
  let pending: { runId: string; n: number; event: AgentEvent }[] = []
  let lastHello = 0
  // One more for every run seen start: the `gone` check belongs to the run it was armed for, even
  // when a resume of it keeps the run id.
  let epoch = 0
  // The tab id the run in view was announced under (by its first message of this epoch): its
  // answers and its end decide what was sent to it.
  let runFrom: string | undefined
  const asks = new Map<string, Ask>()
  let holderPoll: ReturnType<typeof setInterval> | undefined

  const setState = (next: SessionRunState) => {
    state = next
    try {
      options.onState?.(next)
    } catch {
      /* a bad handler must not stop the watch */
    }
  }
  const deliver = (event: AgentEvent) => {
    try {
      options.onEvent?.(event)
    } catch {
      /* a bad handler must not stop the watch */
    }
  }
  const sendsWaiting = (): string[] =>
    [...asks].filter(([, ask]) => ask.kind === 'send').map(([requestId]) => requestId)
  // Node (no browser tab to keep open): a message waiting for its answer keeps the process up, a
  // watch that only follows does not. Browsers have no such methods.
  const keepAlive = () => {
    const poll = holderPoll as { ref?: () => void; unref?: () => void } | undefined
    if (sendsWaiting().length > 0) poll?.ref?.()
    else poll?.unref?.()
  }
  const settle = (requestId: string, ok: boolean) => {
    const ask = asks.get(requestId)
    if (!ask) return
    asks.delete(requestId)
    keepAlive()
    ask.settle(ok)
  }
  const hello = () => {
    id = newSyncId()
    lastHello = Date.now()
    hub.post({ v: SYNC_VERSION, from: tab.id, t: 'hello', id })
  }
  // Ask again - for a gap, or something that only looks like one (a forged `n`) - not too often.
  const resync = () => {
    if (Date.now() - lastHello >= WATCH_RESYNC_MS) hello()
  }
  const stopPolling = () => {
    if (holderPoll !== undefined) clearInterval(holderPoll)
    holderPoll = undefined
  }
  const endRun = (ended: SessionRunState['ended']) => {
    stopPolling()
    setState({ running: false, ...(state.runId ? { runId: state.runId } : {}), ended })
    following = undefined
    pending = []
    // A message sent to an earlier run whose end was never seen still waits for the session.
    pollHolder()
  }
  const seeRun = (runId: string, from: string, truncated = false) => {
    if (!(state.running && state.runId === runId)) {
      epoch += 1
      runFrom = from
    }
    setState({ running: true, runId, ...(truncated ? { truncated: true } : {}) })
    pollHolder()
  }
  // Whether anyone still holds the session: asked of the lock manager (`query`), never by taking
  // the lock - a watcher holding it, even shared, would make the next run look busy. Asked while a
  // run is in view (to see its tab go) or a message waits for its answer. A tab the browser froze
  // still holds its lock: it is never taken for gone, however long it sleeps.
  const pollHolder = () => {
    const locks = lockManager()
    if (!locks || typeof locks.query !== 'function' || holderPoll !== undefined || closed) return
    if (!state.running && sendsWaiting().length === 0) return
    let checking = false
    holderPoll = setInterval(() => {
      if (checking) return
      if (!state.running && sendsWaiting().length === 0) return stopPolling()
      checking = true
      void heldExclusively(locks, name).then((held) => {
        checking = false
        if (held !== false || closed || holderPoll === undefined) return
        // Nobody holds the session: no run of it is going. Its last messages travel apart from the
        // lock - they get a moment. Then the run in view is gone, and every message that waited
        // when the session was seen free has its answer: no run will take it.
        const armed = state.running ? epoch : undefined
        const waited = sendsWaiting()
        stopPolling()
        setTimeout(() => {
          if (closed) return
          if (armed !== undefined && state.running && epoch === armed) endRun('gone')
          for (const requestId of waited) settle(requestId, false)
          pollHolder()
        }, GONE_GRACE_MS)
      })
    }, WATCH_HOLDER_POLL_MS)
    keepAlive()
  }

  const unlisten = hub.listen((data) => {
    if (closed) return
    const m = holderMessageOf(data)
    if (!m) return
    switch (m.t) {
      case 'ack': {
        // Only the tab of the run it went to answers a request.
        const ask = asks.get(m.id)
        if (ask && ask.from === m.from) settle(m.id, m.ok)
        return
      }
      case 'run':
        if (m.state === 'running') {
          if (following === m.runId) return
          seeRun(m.runId, m.from)
          // Nothing of it is posted until someone asks.
          hello()
          return
        }
        // The run's end, said by its own tab. A message to it with no answer by now was not taken:
        // that tab answers a message when it takes it, before it says the run is over, and one
        // tab's messages arrive in the order it posted them. Said by anyone else, it is not that
        // run's end (another page of the origin cannot speak for it).
        for (const [requestId, ask] of [...asks]) {
          if (ask.kind === 'send' && ask.runId === m.runId && ask.from === m.from) {
            settle(requestId, false)
          }
        }
        if (state.running && state.runId === m.runId && runFrom === m.from) {
          endRun(m.stopped ? 'stopped' : 'done')
        }
        return
      case 'event':
        if (following === m.runId) {
          if (m.n <= lastN) return
          // The next one, or a gap (missed, or forged far ahead): never skipped to - asked again.
          if (m.n !== lastN + 1) {
            resync()
            return
          }
          lastN = m.n
          deliver(m.event)
        } else if (pending.length < WATCH_MAX_PENDING) {
          pending.push({ runId: m.runId, n: m.n, event: m.event })
        }
        return
      case 'replay': {
        if (m.to !== id) return
        // A resync of the run it already follows passes on only what came after `lastN`.
        const known = following === m.runId ? lastN : 0
        const later = pending
          .filter((p) => p.runId === m.runId && p.n > m.n)
          .sort((a, b) => a.n - b.n)
        pending = []
        following = m.runId
        if (!(state.running && state.runId === m.runId)) seeRun(m.runId, m.from, m.truncated)
        else if (m.truncated && !state.truncated) setState({ ...state, truncated: true })
        m.events.forEach((event, i) => {
          if (m.ns[i] > known) deliver(event)
        })
        lastN = Math.max(known, m.n)
        for (const p of later) {
          if (p.n !== lastN + 1) break
          lastN = p.n
          deliver(p.event)
        }
        return
      }
    }
  })

  const ask = (kind: Ask['kind'], message: Record<string, unknown>): Promise<boolean> => {
    const runId = state.runId
    const from = runFrom
    if (closed || !state.running || runId === undefined || from === undefined) {
      return Promise.resolve(false)
    }
    const requestId = newSyncId()
    return new Promise<boolean>((resolve) => {
      // A stop is idempotent, so it may give up after a while (see `stop`). A message may not:
      // its answer is the run's (see `send`), however late that tab is.
      const timer =
        kind === 'stop'
          ? setTimeout(() => settle(requestId, false), STOP_ACK_TIMEOUT_MS)
          : undefined
      asks.set(requestId, {
        kind,
        runId,
        from,
        settle: (ok) => {
          if (timer !== undefined) clearTimeout(timer)
          resolve(ok)
        },
      })
      hub.post({ v: SYNC_VERSION, from: tab.id, id: requestId, ...message })
      pollHolder()
      keepAlive()
    })
  }

  // Who runs this session? The running tab answers with what happened so far.
  hello()

  return {
    get state() {
      return state
    },
    send: (text) => {
      const clean = typeof text === 'string' ? text.trim() : ''
      if (!clean || clean.length > RELAY_MAX_SEND_CHARS) return Promise.resolve(false)
      return ask('send', { t: 'send', text: clean })
    },
    stop: () => ask('stop', { t: 'stop' }),
    close: () => {
      if (closed) return
      closed = true
      unlisten()
      stopPolling()
      for (const requestId of [...asks.keys()]) settle(requestId, false)
    },
  }
}
