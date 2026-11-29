// The live side of the event stream: swarm-shared's `IEventFeed` over DynamoDB. Replay is a query
// (the rows after a cursor, in the stream's order); live is a POLL of the stream's newest key -
// what LISTEN / NOTIFY is in examples/swarm and a Firestore listener in examples/swarm-gcp.
//
// Why a poll: DynamoDB pushes nothing to a process that serves HTTP. DynamoDB Streams would - to a
// Lambda function, which then needs a way to reach the gateway instance that holds the client's
// connection (a bus every instance subscribes to: one more service, one more thing to fail), or
// to the gateway itself reading the stream's shards (two readers per shard at most: two gateway
// instances). A poll needs nothing but the table: ONE poller per stream per gateway instance,
// however many clients read that stream (they share it), one cheap query each time (the newest
// key only, eventually consistent, no event read) - every SSE_POLL_MS while the stream moves,
// every SSE_POLL_IDLE_MS while it is quiet. The price is honest and small: a quiet open stream
// costs a query per idle interval, and an event reaches a client up to one interval late.
// SSE_MAX_CONNECTIONS bounds the open streams of an instance, and with them its pollers.
//
// No gap: the handler subscribes BEFORE its first replay read, and a subscription starts
// "notified" - its first wait returns at once and the handler reads again - and stays so until
// the poller's first answer has come. A poller that fails (DynamoDB could not be reached) wakes
// its readers and is made again with backoff; while one is down the feed says so (`ready`), and a
// reader's keep-alive round reads the log anyway (the handler's loop reads after every wait).
// An instance that goes away (a scale-in, a deploy, a Lambda invocation at its time limit) just
// ends its streams: clients reconnect to another with `Last-Event-ID` and miss nothing - the log
// is in the table, not in the instance.
//
// No hole either (`settledRead`): a Query is READ-COMMITTED per item, not per transaction - while
// a batch of events commits, a query may return some of its rows and not others (DynamoDB's
// "Isolation levels for DynamoDB transactions": "If a non-transactional read is made on multiple
// items that were part of the same transaction write request in-flight, it's possible that you'll
// be able to read the new state of some of the items and the old state of the other items", and
// Query is read-committed with TransactWriteItems). A reader that moved its cursor past rows it
// did not see would never be sent them, not even after a reconnect. So a read is taken only as
// far as it has no hole - and the stream's order says where one is (`follows`) - and read again a
// moment later until it has none (a commit takes milliseconds); a hole that stays for
// SETTLE_READS reads is one for good (a batch its writer gave up on), and is passed.
import type { ICursor, IEventFeed, IStreamRow, ISubscription, WaitResult } from 'swarm-shared'
import { SUBAGENT_MARKER_SEQ, SUBAGENT_MARKER_SPAN } from 'swarm-shared/workflow'
import type { IPaths } from './dynamo.ts'
import { eventsAfter, streamHead, TURN_END_ATTEMPT } from './store.ts'

// The timers of a feed and of a poll (the process's own unless a test gives its own).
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
  // The watch's first answer came: from then on only a new event notifies.
  live: boolean
  stop?: () => void
  retry?: unknown
  failures: number
}

export interface IPollingFeed extends IEventFeed {
  // End every subscription and poller (shutdown).
  close: () => void
  // Pollers running now.
  listeners: () => number
}

// A watch of a stream's newest event. `onChange` is called for its first answer and for every
// change after it, `onError` when the watch ended. Returns how to stop it.
export type Watch = (
  stream: string,
  onChange: () => void,
  onError: (err: unknown) => void,
) => () => void

// A watch by polling: `head` answers the stream's newest key (undefined: no event yet). The first
// answer and every change call `onChange`; a failure calls `onError` and ends the watch (the feed
// makes another, with backoff).
export const pollingWatch =
  (
    head: (stream: string) => Promise<string | undefined>,
    o: { pollMs: number; idleMs: number; now?: () => number; timers?: ITimers },
  ): Watch =>
  (stream, onChange, onError) => {
    const now = o.now ?? Date.now
    const timers = o.timers ?? REAL_TIMERS
    // How long after its last change a stream still counts as moving.
    const active = Math.max(5000, 10 * o.pollMs)
    let stopped = false
    let timer: unknown
    let last: string | undefined
    let first = true
    let movedAt = now()
    const tick = async (): Promise<void> => {
      timer = undefined
      let key: string | undefined
      try {
        key = await head(stream)
      } catch (err) {
        if (!stopped) {
          stopped = true
          onError(err)
        }
        return
      }
      if (stopped) return
      if (first || key !== last) {
        first = false
        last = key
        movedAt = now()
        onChange()
      }
      timer = timers.set(() => void tick(), now() - movedAt < active ? o.pollMs : o.idleMs)
    }
    void tick()
    return () => {
      stopped = true
      if (timer !== undefined) timers.clear(timer)
    }
  }

export const createPollingFeed = (o: {
  after: (stream: string, after: ICursor, limit: number) => Promise<IStreamRow[]>
  watch: Watch
  log?: (message: string, fields?: Record<string, unknown>) => void
  // The longest wait between two tries of a failed poller.
  maxBackoffMs?: number
  timers?: ITimers
}): IPollingFeed => {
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
        o.log?.('an event poller failed; it is made again', {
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
          // Until the poller has answered (it is coming, or it failed and is being made again) a
          // wait does not block for long: the reader keeps reading the log, a little slower every
          // time the poller failed.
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
    // Up unless a poller is failing right now.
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

// --- reading without a hole ------------------------------------------------------------------

// The lanes of a turn's attempt slot, each numbered from its own base by one: the attempt's own
// events (from 1, in batches of up to 90 rows per transaction), the child markers of its park
// (`*.started` from SUBAGENT_MARKER_SEQ, all in one transaction; then `*.ended` / `*.waiting` /
// `*.resumed` from SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN). Seq 0 is a turn's marker (its
// own transaction, or the outcome's: below).
const laneOf = (c: ICursor): number =>
  c.seq === 0
    ? 0
    : c.seq < SUBAGENT_MARKER_SEQ
      ? 1
      : c.seq < SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN
        ? SUBAGENT_MARKER_SEQ
        : SUBAGENT_MARKER_SEQ + SUBAGENT_MARKER_SPAN

// Can `next` be the row right after `prev` (or after the reader's cursor) with nothing between
// them still being committed? Within a lane: the next number. Into a lane: its first one.
// A turn's marker (seq 0) is its own: turn.started is written alone, before its turn's events;
// turn.ended is confirmed by a second read (`settledPrefix`).
export const follows = (prev: ICursor, next: ICursor): boolean => {
  if (next.seq === 0) return true
  const lane = laneOf(next)
  if (prev.turn === next.turn && prev.attempt === next.attempt && laneOf(prev) === lane) {
    return next.seq === prev.seq + 1
  }
  return next.seq === lane
}

const sameKeys = (a: IStreamRow[], b: IStreamRow[], n: number): boolean => {
  if (a.length < n || b.length < n) return false
  for (let i = 0; i < n; i++) {
    const x = a[i]!.cursor
    const y = b[i]!.cursor
    if (x.turn !== y.turn || x.attempt !== y.attempt || x.seq !== y.seq) return false
  }
  return true
}

// How much of `rows` (read after `after`) has no hole: all of it, or up to the first row that
// does not follow the one before. A turn.ended that is the LAST row read is taken only once a
// read before this one saw the same rows up to it: it is committed in the transition that ended
// the turn, which may also write that turn's last child markers (`*.ended`, a stop) - rows
// BELOW it in the stream, which a read during that commit may not see yet. (One that rows of a
// later turn follow is long in: the next turn starts only after that commit.)
export const settledPrefix = (
  after: ICursor,
  rows: IStreamRow[],
  before?: IStreamRow[],
): { rows: IStreamRow[]; whole: boolean } => {
  let prev = after
  for (let i = 0; i < rows.length; i++) {
    const c = rows[i]!.cursor
    if (!follows(prev, c)) return { rows: rows.slice(0, i), whole: false }
    if (
      c.attempt === TURN_END_ATTEMPT &&
      c.seq === 0 &&
      i === rows.length - 1 &&
      !(before && sameKeys(before, rows, i + 1))
    ) {
      return { rows: rows.slice(0, i), whole: false }
    }
    prev = c
  }
  return { rows, whole: true }
}

// Reads a stream's rows after a cursor again until they have no hole (`settledPrefix`), and
// returns them whole. A hole still there after SETTLE_READS reads is one for good (a batch the
// writer gave up on, retried and dropped: steps.ts): passed, with a log line.
export const SETTLE_READS = 20
export const SETTLE_PAUSE_MS = 100

export const settledRead =
  (
    read: (stream: string, after: ICursor, limit: number) => Promise<IStreamRow[]>,
    o: {
      sleep?: (ms: number) => Promise<void>
      log?: (message: string, fields?: Record<string, unknown>) => void
      reads?: number
      pauseMs?: number
    } = {},
  ) =>
  async (stream: string, after: ICursor, limit: number): Promise<IStreamRow[]> => {
    const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    const reads = o.reads ?? SETTLE_READS
    let before: IStreamRow[] | undefined
    for (let n = 1; ; n++) {
      const rows = await read(stream, after, limit)
      const settled = settledPrefix(after, rows, before)
      if (settled.whole) return rows
      if (n >= reads) {
        const at = rows[settled.rows.length]?.cursor
        o.log?.('a hole in an event stream stayed: passed', {
          stream,
          at: at ? `${at.turn}:${at.attempt}:${at.seq}` : undefined,
        })
        return rows
      }
      before = rows
      await sleep(o.pauseMs ?? SETTLE_PAUSE_MS)
    }
  }

export const dynamoFeed = (
  p: IPaths,
  o: { pollMs: number; idleMs: number },
  log?: (message: string, fields?: Record<string, unknown>) => void,
): IPollingFeed =>
  createPollingFeed({
    after: settledRead((stream, after, limit) => eventsAfter(p, stream, after, limit), {
      ...(log ? { log } : {}),
    }),
    watch: pollingWatch((stream) => streamHead(p, stream), o),
    ...(log ? { log } : {}),
  })
