import { AsyncLocalStorage } from 'node:async_hooks'

// Two "tabs" in one Node process. Node's BroadcastChannel delivers between the channel objects
// of one process, so all the library needs to treat two agents as two tabs is to know which tab
// a caller is in: the test seam `Symbol.for('@dudko.dev/agent-web:tab-test')` (a function, read
// whenever the library asks "which tab is this?"). AsyncLocalStorage carries the answer through
// every await of whatever runs inside `inTab(...)`.
//
// `navigator.locks` is not in Node 22: `installFakeLocks()` puts a LockManager under the seam
// `Symbol.for('@dudko.dev/agent-web:locks-test')` - exclusive / shared, `ifAvailable`, `signal`,
// one FIFO queue per name, the callback's promise held until it settles: the parts of the Web
// Locks API the library uses. The real API is tested in a real browser (the React package's e2e).

const TAB_TEST = Symbol.for('@dudko.dev/agent-web:tab-test')
const LOCKS_TEST = Symbol.for('@dudko.dev/agent-web:locks-test')

const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[TAB_TEST] = () => als.getStore()

/** Run `fn` as tab `name` (every await inside it too). */
export const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)

type Mode = 'exclusive' | 'shared'
interface Waiting {
  mode: Mode
  callback: (lock: unknown) => unknown
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

const abortError = () => Object.assign(new Error('The request was aborted'), { name: 'AbortError' })

export interface FakeLocks {
  request(
    name: string,
    options: { mode?: Mode; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => unknown,
  ): Promise<unknown>
  /** `navigator.locks.query()`: who holds what (pending requests are not listed). */
  query(): Promise<{ held: { name: string; mode: Mode }[] }>
  /** Called after every `query()` answered (a test waits for the watcher's poll). */
  onQuery: (() => void)[]
  /** Names held right now. */
  held(): string[]
  /** Requests waiting, per name. */
  waiting(name: string): number
}

export const createFakeLocks = (): FakeLocks => {
  const onQuery: (() => void)[] = []
  const held = new Map<string, { mode: Mode; count: number }>()
  const queues = new Map<string, Waiting[]>()
  const queue = (name: string) => {
    let q = queues.get(name)
    if (!q) queues.set(name, (q = []))
    return q
  }
  const grantable = (name: string, mode: Mode) => {
    const h = held.get(name)
    return !h || (mode === 'shared' && h.mode === 'shared')
  }
  const release = (name: string) => {
    const h = held.get(name) as { mode: Mode; count: number }
    h.count -= 1
    if (h.count === 0) held.delete(name)
    pump(name)
  }
  const grant = (name: string, w: Waiting) => {
    const h = held.get(name)
    if (h) h.count += 1
    else held.set(name, { mode: w.mode, count: 1 })
    // Asynchronously, as the real API calls back.
    void Promise.resolve()
      .then(() => w.callback({ name, mode: w.mode }))
      .then(
        (v) => {
          release(name)
          w.resolve(v)
        },
        (e) => {
          release(name)
          w.reject(e)
        },
      )
  }
  const pump = (name: string) => {
    const q = queue(name)
    while (q.length && grantable(name, q[0].mode)) {
      const w = q.shift() as Waiting
      if (w.onAbort) w.signal?.removeEventListener('abort', w.onAbort)
      grant(name, w)
    }
  }
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const mode = options.mode ?? 'exclusive'
        if (options.signal?.aborted) return reject(abortError())
        const q = queue(name)
        if (options.ifAvailable) {
          if (q.length === 0 && grantable(name, mode))
            grant(name, { mode, callback, resolve, reject })
          else
            void Promise.resolve()
              .then(() => callback(null))
              .then(resolve, reject)
          return
        }
        const w: Waiting = { mode, callback, resolve, reject, signal: options.signal }
        if (options.signal) {
          w.onAbort = () => {
            const i = q.indexOf(w)
            if (i >= 0) {
              q.splice(i, 1)
              reject(abortError())
            }
          }
          options.signal.addEventListener('abort', w.onAbort, { once: true })
        }
        q.push(w)
        pump(name)
      })
    },
    onQuery,
    query: async () => {
      const answer = {
        held: [...held.entries()].flatMap(([name, h]) =>
          Array.from({ length: h.count }, () => ({ name, mode: h.mode })),
        ),
      }
      queueMicrotask(() => onQuery.forEach((f) => f()))
      return answer
    },
    held: () => [...held.keys()],
    waiting: (name) => queue(name).length,
  }
}

/** Put a fake LockManager where the library looks; returns it and the way to take it away. */
export const installFakeLocks = (): FakeLocks & { hide: () => void; restore: () => void } => {
  const locks = createFakeLocks()
  ;(globalThis as Record<symbol, unknown>)[LOCKS_TEST] = locks
  return {
    ...locks,
    // "This runtime has no Web Locks" - explicitly: Node 24+ has a native `navigator.locks`, so
    // removing the fake would hand the library the real one, shared by every "tab" of the process.
    hide: () => {
      ;(globalThis as Record<symbol, unknown>)[LOCKS_TEST] = null
    },
    restore: () => {
      ;(globalThis as Record<symbol, unknown>)[LOCKS_TEST] = locks
    },
  }
}

/**
 * Everything posted on a channel, as another page of the origin would see it - and the way to
 * post as one (an untrusted page: whatever it likes).
 *
 * `drained()` resolves once everything posted on the channel BEFORE the call has reached this spy:
 * it posts a marker from a channel of its own and waits for it. A BroadcastChannel hands a message
 * to every other channel of the name when it is posted, and each receiver takes its messages in
 * that order - so the marker arrives after all of them. It is how a test says "and nothing else
 * was posted" without sleeping: wait for what must be there, then `drained()`, then look.
 * (The marker is not a message of the library's - no version, no type: every listener of the
 * library drops it unread, and the spy keeps it out of `messages`.)
 */
const DRAIN = '@dudko.dev/agent-web:test-drain'
let drains = 0
export const spyChannel = (name: string) => {
  const channel = new BroadcastChannel(name)
  ;(channel as unknown as { unref?: () => void }).unref?.()
  const messages: unknown[] = []
  const markers = new Set<number>()
  channel.onmessage = (e: MessageEvent) => {
    const marker = (e.data as { [DRAIN]?: number } | null)?.[DRAIN]
    if (typeof marker === 'number') return void markers.add(marker)
    messages.push(e.data)
    for (const hear of [...heard]) hear(e.data)
  }
  const heard: ((message: unknown) => void)[] = []
  return {
    messages,
    /** Called with every message as it arrives (after it is in `messages`). */
    heard,
    post: (m: unknown) => channel.postMessage(m),
    drained: async (): Promise<void> => {
      const marker = (drains += 1)
      const other = new BroadcastChannel(name)
      other.postMessage({ [DRAIN]: marker })
      try {
        await until(() => markers.has(marker), 'the channel to drain')
      } finally {
        other.close()
      }
    },
    close: () => channel.close(),
  }
}

/**
 * How long `until` waits before it gives up. Generous on purpose: it only costs time when the
 * test fails, and a loaded machine delivers late, never never.
 */
export const UNTIL_MS = 30_000

/** Wait until `check()` holds (or fail after `ms`). */
export const until = async (
  check: () => boolean | Promise<boolean>,
  what = 'condition',
  ms = UNTIL_MS,
): Promise<void> => {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 2))
  }
}

/**
 * One turn of the event loop: the promise jobs already queued run, and so does a message that
 * has already arrived. Not a wait for anything to ARRIVE - `until` is.
 */
export const turn = (): Promise<void> => new Promise((r) => setImmediate(r))

/**
 * Real time passing, for the two things a test cannot wait on a signal for: the library's own
 * real-time bound (a rate limit that must have run out) and a quiet period after a positive
 * signal ("the timer that would have fired by now did not"). Never to let a message arrive.
 */
export const elapse = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A promise with its resolver: a tool that blocks until the test lets it go. */
export const gate = () => {
  let open!: () => void
  const opened = new Promise<void>((r) => (open = r))
  return { opened, open }
}
