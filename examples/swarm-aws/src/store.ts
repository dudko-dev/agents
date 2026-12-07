// The session's items and every fenced write: what Postgres holds for a session in examples/swarm
// (swarm_runs, swarm_journal, swarm_events, swarm_parked), what a Durable Object holds in
// examples/swarm-cloudflare and Firestore in examples/swarm-gcp, on DynamoDB. There is no
// single-threaded object here and no row lock to take by hand: a TRANSACTION (dynamo.ts:
// optimistic - every item read is still the version that was read, or nothing is written and the
// function runs again) is the single writer. Every check below and the write it guards are one
// transaction, so nothing can come between them:
//
//   - a snapshot checkpoint may not go below the attempt on record, a resume must go above it, and
//     neither may go below the run's fence;
//   - a resume takes the run by raising its fence to the attempt it claims (`fenceRun`): from then
//     on an older attempt writes nothing - no snapshot, no journal entry, no event;
//   - a run that cannot be resumed (bound, but no plan on record) is SUPERSEDED before its turn
//     names the next run (`supersedeRun`): its fence goes to the top, so it writes nothing again;
//   - a journal append reads the run's attempt and fence in the transaction that writes the entry
//     (what `FOR SHARE` on the run's row is in Postgres): a fence raised meanwhile aborts it.
//
// DynamoDB has no clock a caller can read. The LEASE therefore compares no clocks at all: a run is
// taken from a holder only by a process that itself watched the lease stay unrenewed for a whole
// TTL, by its own stopwatch (`leaseAcquire`). The limiter counts by the clock of the process that
// takes (limiter.ts).
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import type {
  AnsweredBy,
  ICursor,
  IParkedRequest,
  IParkedRow,
  IStreamBatch,
  IStreamMarker,
  IStreamRow,
  ParkedState,
} from 'swarm-shared'
import {
  collectSoon,
  discardUnnamed,
  docIdOf,
  docOf,
  getItem,
  getItems,
  loadText,
  LostPartError,
  MAX_ACTIONS,
  pathOf,
  query,
  sessionOfStream,
  storeText,
  transact,
  type Data,
  type IPaths,
  type Stored,
  type Uow,
} from './dynamo.ts'
import { byteLength, toJsonText } from './json.ts'

// The turn markers' slot in a turn's order: turn.started before every attempt, turn.ended after.
export const TURN_START_ATTEMPT = 0
export const TURN_END_ATTEMPT = 2147483647
// A superseded run's fence: above every attempt the core gives a run.
export const SUPERSEDED_FENCE = 2147483647

// --- runs -------------------------------------------------------------------------------------

const pad = (n: number, width = 10): string => String(Math.trunc(n)).padStart(width, '0')

export interface IRunBinding {
  runId: string
  // The session - or a child's own stream (swarm-shared's session-ids.ts).
  stream: string
  turn: number
  runNo: number
  // Added to the core's attempt to order the turn's events across its runs.
  attemptBase: number
}

export interface IRunRow extends IRunBinding {
  attempt: number
  fence: number
  status: IRunSnapshot['status'] | null
  snapshot: IRunSnapshot | null
}

export type SnapshotWrite = 'checkpoint' | 'resume'

interface IRunDoc extends IRunBinding {
  attempt: number
  fence: number
  status: IRunSnapshot['status'] | null
  hasPlan: boolean
  leaseOwner: string | null
  snap: Stored | null
  // The snapshot write that left this document (a write run twice knows its own).
  w?: string
}

// A run's snapshot. Read outside a transaction: a part can be missing only for a reader slower
// than the parts' grace (dynamo.ts) - it reads the run's item again, once.
const snapshotOf = async (
  p: IPaths,
  sessionId: string,
  doc: IRunDoc,
): Promise<IRunSnapshot | null> => {
  const ref = p.run(sessionId, doc.runId)
  let snap = doc.snap
  for (let attempt = 0; ; attempt++) {
    try {
      const text = await loadText(p.db, ref, snap ?? undefined)
      return text === undefined ? null : (JSON.parse(text) as IRunSnapshot)
    } catch (err) {
      if (!(err instanceof LostPartError) || attempt >= 1) throw err
      snap = (await getItem<IRunDoc>(p.db, ref))?.snap ?? null
    }
  }
}

// Bound once: a run id names one (stream, turn, run number). False: it is on record already.
export const bindRun = (p: IPaths, b: IRunBinding): Promise<boolean> => {
  const sessionId = sessionOfStream(b.stream)
  const ref = p.run(sessionId, b.runId)
  return transact(p.db, async (u) => {
    if (await u.get(ref)) {
      return false
    }
    const doc: IRunDoc = {
      ...b,
      attempt: 1,
      fence: 0,
      status: null,
      hasPlan: false,
      leaseOwner: null,
      snap: null,
    }
    u.set(ref, { ...doc })
    // The turn's runs, in order: an item per run under the turn (no index, no scan of the
    // session's runs).
    u.set(docOf(p.turnRuns(b.stream, b.turn), pad(b.runNo)), { runId: b.runId, runNo: b.runNo })
    return true
  })
}

const runIdsOfTurn = async (p: IPaths, stream: string, turn: number): Promise<string[]> =>
  (await query<{ runId: string }>(p.db, p.turnRuns(stream, turn))).map((f) => f.data.runId)

const runsOfTurn = async (p: IPaths, stream: string, turn: number): Promise<IRunDoc[]> => {
  const sessionId = sessionOfStream(stream)
  const ids = await runIdsOfTurn(p, stream, turn)
  const docs = await getItems<IRunDoc>(
    p.db,
    ids.map((id) => p.run(sessionId, id)),
  )
  return docs.filter((d): d is IRunDoc => d !== undefined).sort((a, b) => a.runNo - b.runNo)
}

// The turn's latest run, by id only (no snapshot is loaded): what the watchdog needs.
export const latestRunIdOfTurn = async (
  p: IPaths,
  stream: string,
  turn: number,
): Promise<string | undefined> => (await runIdsOfTurn(p, stream, turn)).at(-1)

export const latestRunOfTurn = async (
  p: IPaths,
  stream: string,
  turn: number,
): Promise<IRunRow | undefined> => {
  const doc = (await runsOfTurn(p, stream, turn)).at(-1)
  if (!doc) {
    return undefined
  }
  return {
    runId: doc.runId,
    stream: doc.stream,
    turn: doc.turn,
    runNo: doc.runNo,
    attemptBase: doc.attemptBase,
    attempt: doc.attempt,
    fence: doc.fence,
    status: doc.status,
    snapshot: await snapshotOf(p, sessionOfStream(stream), doc),
  }
}

// The attempt numbers a new run of the turn must start above: every attempt the turn's earlier
// runs have on record, in snapshots or in events (the turn markers excluded).
export const nextAttemptBase = async (p: IPaths, stream: string, turn: number): Promise<number> => {
  const runs = await runsOfTurn(p, stream, turn)
  const byRuns = runs.reduce((m, r) => Math.max(m, r.attemptBase + r.attempt), 0)
  const last = await query<IEventDoc>(p.db, p.events(stream), {
    from: eventKey({ turn, attempt: 1, seq: 0 }),
    before: eventKey({ turn, attempt: TURN_END_ATTEMPT, seq: 0 }),
    desc: true,
    limit: 1,
  })
  const byEvents = last[0]?.data.a ?? 0
  return Math.max(byRuns, byEvents)
}

// A checkpoint keeps or raises the attempt on record; a resume must raise it. Neither below the
// fence. False: refused (another attempt took the run, or it is not bound).
export const writeSnapshot = async (
  p: IPaths,
  sessionId: string,
  s: IRunSnapshot,
  mode: SnapshotWrite,
): Promise<boolean> => {
  const attempt = s.attempt ?? 1
  const ref = p.run(sessionId, s.runId)
  // The parts (a large snapshot) go in ahead; the transaction names them.
  const { stored, refs } = await storeText(p.db, ref, JSON.stringify(s))
  // This write's own mark: a write made again (its first commit went through and the answer was
  // lost) finds it on record and knows the write is done - a resume would otherwise read its own
  // attempt as "taken by another".
  const mark = crypto.randomUUID()
  const written = await transact(p.db, async (u) => {
    const row = await u.get<IRunDoc>(ref)
    if (row?.w === mark) {
      return true
    }
    if (!row || row.fence > attempt) {
      return false
    }
    if (mode === 'resume' ? row.attempt >= attempt : row.attempt > attempt) {
      return false
    }
    const hasPlan = s.plan !== null && typeof s.plan === 'object' && !Array.isArray(s.plan)
    const hadParts = Boolean(row.snap && 'v' in row.snap)
    u.set(ref, {
      ...row,
      status: s.status,
      attempt,
      leaseOwner: s.leaseOwner ?? null,
      hasPlan,
      snap: stored,
      w: mark,
    } satisfies IRunDoc as Data)
    if (hadParts || 'v' in stored) {
      // The parts of the snapshot before: by age, never at once (a reader may hold their pointer).
      u.afterCommit.push(() => collectSoon(p.db, ref))
    }
    return true
  })
  if (!written) {
    // Refused - by a transaction that is over. The parts go, unless the run's item names them
    // after all (read again, now). A write that THREW (no answer) never comes here: its parts
    // stay, for `collectParts` to judge by age.
    await discardUnnamed(p.db, ref, stored, refs).catch(() => {})
  }
  return written
}

// A resume takes the run: the attempt it will run as (the one on record + 1) becomes the fence.
// Never lowered; undefined when the run is not bound (the resume is refused).
export const fenceRun = (
  p: IPaths,
  sessionId: string,
  runId: string,
): Promise<number | undefined> =>
  transact(p.db, async (u) => {
    const ref = p.run(sessionId, runId)
    const row = await u.get<IRunDoc>(ref)
    if (!row) {
      return undefined
    }
    const fence = Math.max(row.fence, row.attempt + 1)
    if (fence !== row.fence) {
      u.set(ref, { ...row, fence })
    }
    return fence
  })

// Supersede a run its turn cannot resume - only while it still has no plan on record (checked in
// the same transaction: a plan that landed first is resumed instead).
export const supersedeRun = (p: IPaths, sessionId: string, runId: string): Promise<boolean> =>
  transact(p.db, async (u) => {
    const ref = p.run(sessionId, runId)
    const row = await u.get<IRunDoc>(ref)
    if (!row || row.hasPlan) {
      return false
    }
    u.set(ref, { ...row, fence: SUPERSEDED_FENCE })
    return true
  })

export const loadRun = async (
  p: IPaths,
  sessionId: string,
  runId: string,
): Promise<IRunSnapshot | null> => {
  const doc = await getItem<IRunDoc>(p.db, p.run(sessionId, runId))
  return doc ? snapshotOf(p, sessionId, doc) : null
}

// --- the call journal -------------------------------------------------------------------------

interface IJournalDoc {
  id: string
  attempt: number
  // The order it was appended in: the attempt, then the appender's own count.
  ord: string
}

// An entry is kept only while its attempt is not below the attempt on record for the run nor below
// its fence (the one a resume raised, or the top: superseded). A repeat of an entry already on
// record (a retried append whose answer was lost) is taken as written; another entry under the
// same id is refused. False: refused - the core then stops the run (an append is fail-closed).
// `order`: the appender's count of its appends (one process appends for an attempt, so the attempt
// and its count order the journal); the entry's own time when it has none.
export const appendJournal = async (
  p: IPaths,
  sessionId: string,
  runId: string,
  entry: IJournalEntry,
  order?: number,
): Promise<boolean> => {
  const runRef = p.run(sessionId, runId)
  const ref = docOf(p.journal(sessionId, runId), docIdOf(entry.id))
  const text = JSON.stringify(entry)
  const { stored, refs } = await storeText(p.db, ref, text)
  const outcome = await transact(p.db, async (u) => {
    const row = await u.get<IRunDoc>(runRef)
    const existing = await u.get<IJournalDoc & Partial<Stored>>(ref)
    if (existing) {
      // On record already (a retried append; this very transaction, run twice): taken as written
      // when it is the same entry, whatever the fence says by now.
      return (await loadText(p.db, ref, existing)) === text ? ('same' as const) : 'refused'
    }
    if (!row || row.attempt > entry.attempt || row.fence > entry.attempt) {
      return 'refused' as const
    }
    u.set(ref, {
      id: entry.id,
      attempt: entry.attempt,
      ord: `${pad(entry.attempt)}:${pad(order ?? entry.at, 16)}`,
      ...stored,
    })
    return 'written' as const
  })
  // The parts written ahead, unless the entry's document names them (it may: see `transact`).
  await discardUnnamed(p.db, ref, stored, refs).catch(() => {})
  return outcome !== 'refused'
}

export const loadJournal = async (
  p: IPaths,
  sessionId: string,
  runId: string,
): Promise<IJournalEntry[]> => {
  // By id in the store; in the order they were appended here (a run's journal is hundreds of
  // entries, not more).
  const docs = (await query<IJournalDoc & Partial<Stored>>(p.db, p.journal(sessionId, runId))).sort(
    (a, b) => (a.data.ord < b.data.ord ? -1 : a.data.ord > b.data.ord ? 1 : 0),
  )
  const out: IJournalEntry[] = []
  for (const doc of docs) {
    const text = await loadText(p.db, doc.ref, doc.data)
    if (text !== undefined) {
      out.push(JSON.parse(text) as IJournalEntry)
    }
  }
  return out
}

// --- runLease ---------------------------------------------------------------------------------

interface ILeaseDoc {
  owner: string
  // Raised by every acquire and renew: what a watcher watches.
  n: number
  // When it was taken or renewed last, by the HOLDER's clock: for the watchdog's "heard of" and
  // the renew's own pace. Never what decides whether the lease may be taken.
  at: number
  ttlMs: number
  // When DynamoDB's TTL may delete a lease nobody released (its worker died): long after it ran
  // out (epoch seconds). Housekeeping only - nothing reads it.
  ttl: number
}

const LEASE_GC_MS = 86_400_000
const gcAt = (ttlMs: number): number => Math.ceil((Date.now() + ttlMs + LEASE_GC_MS) / 1000)

// A stopwatch: only differences of its readings are used, and only readings of ONE process.
export type Clock = (() => number) | undefined
const stopwatch = (): number => performance.now()
// The stopwatch a watch of a lease reads: the caller's, or this process's own monotonic one.
export const stopwatchOf = (now: Clock): (() => number) => now ?? stopwatch

// What this process saw of a lease another owner holds: its counter, and since when (this
// process's stopwatch) it has not moved. Per (lease, would-be owner).
interface IWatched {
  owner: string
  n: number
  since: number
}
const watched = new Map<string, IWatched>()
const watchKey = (path: string, owner: string): string => `${path}|${owner}`

// Take the run for `owner`. Held by another owner: refused - unless THIS process has watched the
// lease for the holder's whole TTL and seen it renewed not once. DynamoDB has no clock to ask, and
// two machines' clocks are not one: so nothing here compares a stored time with the local one. A
// holder that is alive renews every third of its TTL and its counter moves; a watcher that sees it
// move starts its watch again and never takes the run. An attempt that is gone (its worker died,
// was paused, was cut off) renews no more: after a full TTL of that, the run is taken - on the
// condition that the lease is still exactly the item watched (a renew that lands first wins) -
// its fence raised (a resume) or the run superseded (no plan yet), and whatever of the old
// attempt is still in flight is refused at its next write.
//
// So a message delivered twice (SQS delivers at least once; the watchdog sent a phase's message
// again while the first was only slow) never stops an attempt that works: the second delivery
// watches, sees the renews, and is answered `busy`. What a fence cannot undo is a tool call the
// old attempt had already started: the journal's one open window, as on every platform.
export const leaseAcquire = (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
  ttlMs: number,
  now?: Clock,
  // The wall clock `at` is stamped with (the watchdog's guess; tests give their own).
  wall: () => number = Date.now,
): Promise<boolean> => {
  const ref = p.lease(sessionId, runId)
  const key = watchKey(pathOf(ref), owner)
  const clock = stopwatchOf(now)
  return transact(p.db, async (u) => {
    const held = await u.get<ILeaseDoc>(ref)
    if (held && held.owner !== owner) {
      const at = clock()
      const seen = watched.get(key)
      if (!seen || seen.owner !== held.owner || seen.n !== held.n) {
        // First sight of it, or it moved: the holder is alive (or new). The watch starts again.
        if (watched.size >= 5000) watched.clear()
        watched.set(key, { owner: held.owner, n: held.n, since: at })
        return false
      }
      if (at - seen.since < held.ttlMs) {
        return false
      }
    }
    watched.delete(key)
    u.set(ref, {
      owner,
      n: (held?.n ?? 0) + 1,
      at: wall(),
      ttlMs,
      ttl: gcAt(ttlMs),
    } satisfies ILeaseDoc as Data)
    return true
  })
}

// Still the holder (not replaced by an attempt that took the run after this one went silent):
// extend. `held: false`: the lease is lost. `everyMs`: a renew that comes sooner after the last
// WRITE than this only answers (the item is not written more often than it needs to be); `at` is
// when the lease was written last, by this holder's own clock.
//
// How much may be skipped is what a healthy holder has to spare. A watcher takes the run once the
// counter stood still for one TTL from its FIRST sight of it, and the core renews every TTL / 3:
// with a skip window of w the counter may stand still for TTL / 3 + w between two writes, so a
// holder survives a stall of TTL - (TTL / 3 + w). LEASE_SKIP_SHARE keeps w at TTL / 6: half a
// TTL to spare, and an answer that only repeats the last write is never older than TTL / 6.
export const LEASE_SKIP_SHARE = 6
export const leaseSkipMs = (ttlMs: number): number => Math.floor(ttlMs / LEASE_SKIP_SHARE)

export const leaseRenew = (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
  ttlMs: number,
  everyMs = 0,
  wall: () => number = Date.now,
): Promise<{ held: boolean; at?: number }> =>
  transact(p.db, async (u) => {
    const ref = p.lease(sessionId, runId)
    const held = await u.get<ILeaseDoc>(ref)
    if (!held || held.owner !== owner) {
      return { held: false }
    }
    const at = wall()
    if (everyMs > 0 && at - held.at >= 0 && at - held.at < everyMs) {
      return { held: true, at: held.at }
    }
    u.set(ref, { owner, n: held.n + 1, at, ttlMs, ttl: gcAt(ttlMs) } satisfies ILeaseDoc as Data)
    return { held: true, at }
  })

export const leaseRelease = (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
): Promise<void> =>
  transact(p.db, async (u) => {
    const ref = p.lease(sessionId, runId)
    const held = await u.get<ILeaseDoc>(ref)
    if (held?.owner === owner) {
      u.delete(ref)
    }
  })

// When the run's lease was renewed last, by its holder's clock (the watchdog's "heard of": a
// guess that only ever sends a message again - the delivery it causes watches the lease itself).
export const leaseSeenAt = async (
  p: IPaths,
  sessionId: string,
  runId: string,
): Promise<number | undefined> => (await getItem<ILeaseDoc>(p.db, p.lease(sessionId, runId)))?.at

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// Is the run held by an attempt that is alive? Watched, not computed: the lease is read until its
// counter moves (alive: at once true) or a whole TTL passed without it (gone). What the worker
// asks before it fails a phase for its count of attempts: one that still works is not over. Up to
// one TTL long - and asked only on that rare path.
export const leaseLive = async (
  p: IPaths,
  sessionId: string,
  runId: string,
  now?: Clock,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<boolean> => {
  const ref = p.lease(sessionId, runId)
  const clock = stopwatchOf(now)
  const first = await getItem<ILeaseDoc>(p.db, ref)
  if (!first) return false
  const since = clock()
  for (;;) {
    await sleep(Math.max(20, Math.floor(first.ttlMs / 8)))
    const held = await getItem<ILeaseDoc>(p.db, ref)
    if (!held) return false
    if (held.owner !== first.owner || held.n !== first.n) return true
    if (clock() - since >= first.ttlMs) return false
  }
}

// --- the event log ----------------------------------------------------------------------------

export interface IEventRow {
  stream: string
  turn: number
  runId: string
  attempt: number
  seq: number
  turnAttempt: number
  type: string
  json: string
}

interface IEventDoc {
  // The stream order as one sortable string (also the document's id).
  k: string
  t: number
  a: number
  s: number
  runId: string
  attempt: number
  type: string
  json: string
}

// `<turn>:<attempt>:<seq>`, each part ten digits: text order is stream order.
export const eventKey = (c: ICursor): string => `${pad(c.turn)}:${pad(c.attempt)}:${pad(c.seq)}`

const eventDocOf = (r: IEventRow): IEventDoc => ({
  k: eventKey({ turn: r.turn, attempt: r.turnAttempt, seq: r.seq }),
  t: r.turn,
  a: r.turnAttempt,
  s: r.seq,
  runId: r.runId,
  attempt: r.attempt,
  type: r.type,
  json: r.json,
})

const eventRef = (p: IPaths, r: IEventRow) =>
  docOf(p.events(r.stream), eventKey({ turn: r.turn, attempt: r.turnAttempt, seq: r.seq }))

// A stored event's hard cap: an item holds 400 KB (its key and the event's other fields included).
export const EVENT_HARD_MAX_BYTES = 350_000
export const MARKER_MAX_BYTES = EVENT_HARD_MAX_BYTES

// A marker (turn.started with the input, turn.ended with the answer) as it is stored: under the
// cap. One over it keeps what says how the turn went, with its long texts cut (`truncated`) - the
// whole answer is in the session's state and in the run's snapshot.
export const capMarker = (json: string, maxBytes: number): string => {
  const cap = Math.min(maxBytes, MARKER_MAX_BYTES)
  const bytes = byteLength(json)
  if (bytes <= cap) {
    return json
  }
  const body = JSON.parse(json) as Record<string, unknown>
  // What is left for the long texts, in characters (at most 3 bytes each), shared between them.
  const long = Object.keys(body).filter(
    (k) => typeof body[k] === 'string' && (body[k] as string).length > 200,
  )
  const each = Math.max(0, Math.floor((cap - 2000) / 3 / Math.max(1, long.length)))
  for (const k of long) {
    const text = body[k] as string
    if (text.length > each) body[k] = `${text.slice(0, Math.max(0, each - 1))}…`
  }
  const cut = toJsonText({ ...body, truncated: true, bytes })
  if (byteLength(cut) <= cap) {
    return cut
  }
  return toJsonText({
    type: body.type,
    turn: body.turn,
    status: body.status,
    truncated: true,
    bytes,
  })
}

// Markers (turn.started, turn.ended, a child's): written ONCE - a retry's is a no-op, whatever it
// says. In the transaction of the transition that decided them.
export const insertEvents = async (
  u: Uow,
  p: IPaths,
  rows: IEventRow[],
  maxBytes = MARKER_MAX_BYTES,
): Promise<void> => {
  for (const r of rows) {
    const ref = eventRef(p, r)
    if (!(await u.get(ref))) {
      u.set(ref, eventDocOf({ ...r, json: capMarker(r.json, maxBytes) }) as unknown as Data)
    }
  }
}

export const insertEventsOnce = (
  p: IPaths,
  rows: IEventRow[],
  maxBytes = MARKER_MAX_BYTES,
): Promise<void> => transact(p.db, (u) => insertEvents(u, p, rows, maxBytes))

// A commit of events: by count (a transaction holds 100 actions: the events, and a check of each
// run they belong to) and by bytes (4 MB).
const BATCH_BYTES = 3_000_000
const BATCH_EVENTS = MAX_ACTIONS - 10

const batchesOf = (rows: IEventRow[]): IEventRow[][] => {
  const out: IEventRow[][] = []
  let batch: IEventRow[] = []
  let bytes = 0
  for (const r of rows) {
    const size = byteLength(r.json) + 400
    if (batch.length && (batch.length >= BATCH_EVENTS || bytes + size > BATCH_BYTES)) {
      out.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(r)
    bytes += size
  }
  if (batch.length) {
    out.push(batch)
  }
  return out
}

// A step's events, without the ones of an attempt the run's fence is above (a zombie: an attempt
// the queue gave up on, still running, whose run a newer attempt resumed - or a superseded
// run): what it says must not land in the stream, as nothing it writes lands in the run. The fence
// is read in the transaction that writes the rows. A row of no run on record (a pipeline's own
// stream) is not a step's: kept. A row is keyed by its place in the stream, and an attempt writes
// a place once - a retried batch writes the same rows again.
export const appendEvents = async (p: IPaths, rows: IEventRow[]): Promise<number> => {
  let written = 0
  for (const batch of batchesOf(rows)) {
    written += await transact(p.db, async (u) => {
      const fences = new Map<string, number | undefined>()
      for (const r of batch) {
        const key = `${sessionOfStream(r.stream)}\n${r.runId}`
        if (!fences.has(key)) {
          const run = await u.get<IRunDoc>(p.run(sessionOfStream(r.stream), r.runId))
          fences.set(key, run?.fence)
        }
      }
      let n = 0
      for (const r of batch) {
        const fence = fences.get(`${sessionOfStream(r.stream)}\n${r.runId}`)
        if (fence === undefined || r.attempt >= fence) {
          u.set(eventRef(p, r), eventDocOf(r) as unknown as Data)
          n += 1
        }
      }
      return n
    })
  }
  return written
}

export const eventsAfter = async (
  p: IPaths,
  stream: string,
  after: ICursor,
  limit: number,
): Promise<IStreamRow[]> => {
  const found = await query<IEventDoc>(p.db, p.events(stream), { after: eventKey(after), limit })
  return found.map(({ data: e }) => ({
    cursor: { turn: e.t, attempt: e.a, seq: e.s },
    json: e.json,
  }))
}

// The key of the stream's newest event (undefined: none yet): what the gateway's feed polls. An
// eventually consistent read (half the price): a stale answer only delays a reader by one poll.
export const streamHead = async (p: IPaths, stream: string): Promise<string | undefined> =>
  (await query(p.db, p.events(stream), { desc: true, limit: 1, eventual: true, fields: [] }))[0]
    ?.ref.sk

export const streamExists = async (p: IPaths, stream: string): Promise<boolean> =>
  (await query(p.db, p.events(stream), { limit: 1, fields: [] })).length > 0

// An event as stored: capped. One a tool made huge is replaced by a stub that says so; the full
// result is still in the run's snapshot.
export const eventJson = (
  event: { type: string; runId?: string; seq?: number; attempt?: number },
  maxBytes: number,
): string => {
  const json = toJsonText(event)
  const bytes = byteLength(json)
  if (bytes <= maxBytes) {
    return json
  }
  return toJsonText({
    type: event.type,
    runId: event.runId,
    seq: event.seq,
    attempt: event.attempt,
    truncated: true,
    bytes,
  })
}

// The row of one run event; undefined for an event outside a run (no run id / numbers).
export const eventRowOf = (
  event: { type: string; runId?: string; seq?: number; attempt?: number },
  where: { stream: string; turn: number; attemptBase: number },
  maxBytes: number,
): IEventRow | undefined => {
  if (!event.runId || !event.seq || !event.attempt) {
    return undefined
  }
  return {
    stream: where.stream,
    turn: where.turn,
    runId: event.runId,
    attempt: event.attempt,
    seq: event.seq,
    turnAttempt: where.attemptBase + event.attempt,
    type: event.type,
    json: eventJson(event, maxBytes),
  }
}

export type TurnMarker = {
  kind: 'started' | 'ended'
  stream: string
  turn: number
  body: Record<string, unknown>
}

// turn.started sorts before every attempt of its turn, turn.ended after all of them.
export const markerRow = (m: TurnMarker): IEventRow => {
  const slot = m.kind === 'started' ? TURN_START_ATTEMPT : TURN_END_ATTEMPT
  const type = m.kind === 'started' ? 'turn.started' : 'turn.ended'
  return {
    stream: m.stream,
    turn: m.turn,
    runId: `turn-${m.turn}`,
    attempt: slot,
    seq: 0,
    turnAttempt: slot,
    type,
    json: toJsonText({ ...m.body, type, turn: m.turn }),
  }
}

// A child marker in the parent turn's stream (swarm-shared's session-state.ts chose its slot).
export const streamMarkerRow = (m: IStreamMarker): IEventRow => ({
  stream: m.sessionId,
  turn: m.turn,
  runId: `subagents-${m.turn}`,
  attempt: m.turnAttempt,
  seq: m.seq,
  turnAttempt: m.turnAttempt,
  type: m.type,
  json: toJsonText({ ...m.body, type: m.type, turn: m.turn }),
})

// A pipeline's own stream is one "run": turn 1, attempt 1, the engine's events numbered by the
// pipeline's replay.
export const PIPELINE_STREAM_RUN = 'pipeline'

// A batch that names its turn goes to that turn of the stream (an orchestrated turn's graph, in
// the session's stream), keyed by a run id of that turn (`graph-<turn>`).
export const streamBatchRows = (batch: IStreamBatch, maxBytes: number): IEventRow[] => {
  const turn = batch.turn ?? 1
  const attempt = batch.turnAttempt ?? 1
  const runId = batch.turn === undefined ? PIPELINE_STREAM_RUN : `graph-${turn}`
  return [
    ...(batch.started
      ? [markerRow({ kind: 'started', stream: batch.stream, turn, body: batch.started })]
      : []),
    ...batch.events.map((e) => ({
      stream: batch.stream,
      turn,
      runId,
      attempt,
      seq: e.seq,
      turnAttempt: attempt,
      type: e.event.type,
      json: eventJson(e.event, maxBytes),
    })),
  ]
}

// --- the parked items -------------------------------------------------------------------------

interface IParkedDoc {
  sessionId: string
  itemId: string
  turn: number
  runId: string
  kind: IParkedRequest['kind']
  answeredBy: AnsweredBy
  childId: string | null
  // The item, as JSON text (in the parked item itself: a question beyond ITEM_MAX_CHARS is cut to
  // a stub).
  item: string
  state: ParkedState
  ownerId: string | null
  ownerItem: string | null
  ownerNode: string | null
  ownerVisit: number | null
  ord: number
}

// At most 3 bytes a character: under 300 kB of an item's 400.
export const ITEM_MAX_CHARS = 100_000

const itemText = (item: unknown): string => {
  const text = toJsonText(item)
  if (text.length <= ITEM_MAX_CHARS) {
    return text
  }
  const i = (item ?? {}) as { kind?: unknown; toolName?: unknown }
  return toJsonText({ kind: i.kind, toolName: i.toolName, truncated: true, chars: text.length })
}

// One upsert per item of a park: a turn that parks again (a partial resume) puts its remaining
// items back to pending (their first position in the listing kept). `ord`: the next position
// (the session's counter); returns the one after the last it used.
export const recordParked = async (
  u: Uow,
  p: IPaths,
  rows: Omit<IParkedRow, 'state'>[],
  ord: number,
): Promise<number> => {
  let next = ord
  for (const r of rows) {
    const ref = docOf(p.parked(r.sessionId), docIdOf(r.itemId))
    const old = await u.get<IParkedDoc>(ref)
    const doc: IParkedDoc = {
      sessionId: r.sessionId,
      itemId: r.itemId,
      turn: r.turn,
      runId: r.runId,
      kind: r.kind,
      answeredBy: r.answeredBy,
      childId: r.childId ?? null,
      item: itemText(r.item),
      state: 'pending',
      ownerId: r.owner?.workflowId ?? null,
      ownerItem: r.owner?.itemId ?? null,
      ownerNode: r.owner?.nodeId ?? null,
      ownerVisit: r.owner?.visit ?? null,
      ord: old ? old.ord : next++,
    }
    u.set(ref, { ...doc })
  }
  return next
}

export const markAnswered = async (
  u: Uow,
  p: IPaths,
  sessionId: string,
  itemIds: string[],
): Promise<void> => {
  for (const id of itemIds) {
    const ref = docOf(p.parked(sessionId), docIdOf(id))
    const doc = await u.get<IParkedDoc>(ref)
    if (doc?.state === 'pending') {
      u.set(ref, { ...doc, state: 'answered' })
    }
  }
}

export const cancelTurn = async (
  u: Uow,
  p: IPaths,
  sessionId: string,
  turn: number,
): Promise<void> => {
  for (const { ref, data } of await u.where<IParkedDoc>(p.parked(sessionId), {
    turn,
    state: 'pending',
  })) {
    u.set(ref, { ...data, state: 'cancelled' })
  }
}

// A child's end: whatever it still waits for is closed with it (a later answer is a 404).
export const cancelOwned = async (
  u: Uow,
  p: IPaths,
  sessionId: string,
  owner: string,
): Promise<void> => {
  for (const { ref, data } of await u.where<IParkedDoc>(p.parked(sessionId), {
    ownerId: owner,
    state: 'pending',
  })) {
    u.set(ref, { ...data, state: 'cancelled' })
  }
}

const parkedRowOf = (r: IParkedDoc): IParkedRow => ({
  sessionId: r.sessionId,
  itemId: r.itemId,
  turn: r.turn,
  runId: r.runId,
  kind: r.kind,
  answeredBy: r.answeredBy,
  ...(r.childId ? { childId: r.childId } : {}),
  ...(r.ownerId && r.ownerItem
    ? {
        owner: {
          workflowId: r.ownerId,
          itemId: r.ownerItem,
          ...(r.ownerNode !== null ? { nodeId: r.ownerNode } : {}),
          ...(r.ownerVisit !== null ? { visit: Number(r.ownerVisit) } : {}),
        },
      }
    : {}),
  item: JSON.parse(r.item) as unknown,
  state: r.state,
})

// One item of ONE session: the session is part of the path - and checked in the document too.
export const parkedItem = async (
  p: IPaths,
  sessionId: string,
  itemId: string,
): Promise<IParkedRow | undefined> => {
  const doc = await getItem<IParkedDoc>(p.db, docOf(p.parked(sessionId), docIdOf(itemId)))
  return doc && doc.sessionId === sessionId ? parkedRowOf(doc) : undefined
}

// A session's calls answered by children of one kind, oldest first. The session's parked items
// are read and sorted here: tens of them, a hundred or two in a long session - no index.
export const parkedAnsweredBy = async (
  p: IPaths,
  sessionId: string,
  by: Exclude<AnsweredBy, 'client'>,
): Promise<IParkedRow[]> => {
  const found = await query<IParkedDoc>(p.db, p.parked(sessionId))
  return found
    .map((f) => f.data)
    .filter((d) => d.answeredBy === by)
    .sort((a, b) => a.ord - b.ord)
    .map(parkedRowOf)
}

export type { Data }
