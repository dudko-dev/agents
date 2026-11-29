// The live side of the event stream: swarm-shared's `IEventFeed` over Firestore. Replay is a
// query (the rows after a cursor, in the stream's order); live is a Firestore LISTENER on the
// stream's newest event - what LISTEN / NOTIFY is in examples/swarm.
//
// Why a listener and not polling: an open stream that says nothing costs nothing (a poll is a
// billed read every time, idle or not, and wakes a reader up to a poll interval late); a listener
// is told at once, and is billed one document read per commit that moved the stream's head -
// one per EVENT BATCH, not per event. ONE listener per stream per gateway instance, however many
// clients read that stream (they share it). What a listener holds is a slot of a gRPC channel of
// this instance: SSE_MAX_CONNECTIONS bounds the open streams, and with them the listeners.
//
// No gap: the handler subscribes BEFORE its first replay read, and a subscription starts
// "notified" - its first wait returns at once and the handler reads again - and stays so until
// the listener's first snapshot has come (whatever was stored before the listener was up is found
// by a read made after it). A listener that fails (the instance lost its connection) wakes its
// readers and is made again with backoff; while one is down the feed says so (`ready`), and a
// reader's keep-alive round reads the log anyway (the handler's loop reads after every wait).
// An instance that goes away (a scale-in, a deploy) just ends its streams: clients reconnect to
// another with `Last-Event-ID`.
import type { ICursor, IEventFeed, IStreamRow, ISubscription, WaitResult } from 'swarm-shared'
import type { IPaths } from './firestore.ts'
import { eventsAfter } from './store.ts'

// The timers of a feed (the process's own unless a test gives its own).
export interface ITimers {
  set: (fire: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const REAL_TIMERS: ITimers = {
  set: (fire, ms) => setTimeout(fire, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

interface IWaiter {
  pending: boolean
  wake?: (result: WaitResult) => void
  closed: boolean
}

interface IChannel {
  waiters: Set<IWaiter>
  // The listener's first snapshot came: from then on only a new event notifies.
  live: boolean
  stop?: () => void
  retry?: unknown
  failures: number
}

export interface IFirestoreFeed extends IEventFeed {
  // End every subscription and listener (shutdown).
  close: () => void
  // Listeners open now.
  listeners: () => number
}

// The newest event of a stream: what a listener watches. `onChange` is called for every snapshot
// (the first included), `onError` when the listener ended. Returns how to stop it.
export type Watch = (
  stream: string,
  onChange: () => void,
  onError: (err: unknown) => void,
) => () => void

export const firestoreWatch =
  (p: IPaths): Watch =>
  (stream, onChange, onError) =>
    p
      .events(stream)
      .orderBy('k', 'desc')
      .limit(1)
      .onSnapshot(
        () => onChange(),
        (err) => onError(err),
      )

export const createFirestoreFeed = (o: {
  after: (stream: string, after: ICursor, limit: number) => Promise<IStreamRow[]>
  watch: Watch
  log?: (message: string, fields?: Record<string, unknown>) => void
  // The longest wait between two tries of a failed listener.
  maxBackoffMs?: number
  timers?: ITimers
}): IFirestoreFeed => {
  const timers = o.timers ?? REAL_TIMERS
  const channels = new Map<string, IChannel>()
  const maxBackoff = o.maxBackoffMs ?? 15_000
  let open = 0
  let closed = false

  const notify = (ch: IChannel): void => {
    for (const w of ch.waiters) {
      if (w.wake) {
        w.wake('notified')
      } else {
        w.pending = true
      }
    }
  }

  const listen = (stream: string, ch: IChannel): void => {
    if (closed || ch.stop || !ch.waiters.size) return
    ch.live = false
    ch.stop = o.watch(
      stream,
      () => {
        ch.live = true
        ch.failures = 0
        notify(ch)
      },
      (err) => {
        ch.stop = undefined
        ch.live = false
        ch.failures += 1
        o.log?.('an event listener ended; it is made again', {
          stream,
          error: err instanceof Error ? err.message : String(err),
        })
        // Its readers read the log themselves until it is back.
        notify(ch)
        ch.retry = timers.set(
          () => {
            ch.retry = undefined
            listen(stream, ch)
          },
          Math.min(maxBackoff, 250 * 2 ** Math.min(ch.failures, 10)),
        )
      },
    )
  }

  const release = (stream: string, ch: IChannel): void => {
    if (ch.waiters.size) return
    ch.stop?.()
    ch.stop = undefined
    if (ch.retry !== undefined) timers.clear(ch.retry)
    channels.delete(stream)
  }

  const subscribe = (stream: string): ISubscription => {
    let ch = channels.get(stream)
    if (!ch) {
      ch = { waiters: new Set(), live: false, failures: 0 }
      channels.set(stream, ch)
    }
    const channel = ch
    // Notified from the start: the first wait returns at once (see "No gap" above).
    const w: IWaiter = { pending: true, closed: false }
    channel.waiters.add(w)
    open += 1
    listen(stream, channel)
    return {
      wait: (ms, signal) =>
        new Promise<WaitResult>((resolve) => {
          if (w.closed) return resolve('closed')
          if (signal?.aborted) return resolve('closed')
          if (w.pending && channel.live) {
            w.pending = false
            return resolve('notified')
          }
          // Until the listener is up (it is coming, or it failed and is being made again) a wait
          // does not block for long: the reader keeps reading the log, a little slower every time
          // the listener failed.
          const early = !channel.live
          const done = (result: WaitResult): void => {
            timers.clear(timer)
            signal?.removeEventListener('abort', onAbort)
            w.wake = undefined
            resolve(result)
          }
          const onAbort = (): void => done('closed')
          const timer = early
            ? timers.set(() => done('notified'), Math.min(2000, 100 * 2 ** channel.failures))
            : timers.set(() => done('timeout'), ms)
          signal?.addEventListener('abort', onAbort, { once: true })
          w.wake = done
        }),
      close: () => {
        if (w.closed) return
        w.closed = true
        open -= 1
        w.wake?.('closed')
        channel.waiters.delete(w)
        release(stream, channel)
      },
    }
  }

  return {
    after: o.after,
    subscribe,
    // Up unless a listener is failing right now.
    ready: () => ![...channels.values()].some((ch) => ch.failures > 0),
    open: () => open,
    listeners: () => [...channels.values()].filter((ch) => ch.stop).length,
    close: () => {
      closed = true
      for (const [stream, ch] of [...channels]) {
        for (const w of [...ch.waiters]) {
          w.closed = true
          w.wake?.('closed')
        }
        ch.waiters.clear()
        release(stream, ch)
      }
      open = 0
    },
  }
}

export const firestoreFeed = (
  p: IPaths,
  log?: (message: string, fields?: Record<string, unknown>) => void,
): IFirestoreFeed =>
  createFirestoreFeed({
    after: (stream, after, limit) => eventsAfter(p, stream, after, limit),
    watch: firestoreWatch(p),
    ...(log ? { log } : {}),
  })
