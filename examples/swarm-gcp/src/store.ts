// The session's documents and every fenced write: what Postgres holds for a session in
// examples/swarm (swarm_runs, swarm_journal, swarm_events, swarm_parked) and what a Durable Object
// holds in examples/swarm-cloudflare, on Firestore. There is no single-threaded object here and no
// row lock to take by hand: a Firestore TRANSACTION is the single writer. Every check below and
// the write it guards are one transaction (serializable: if what it read changed before it
// commits, it runs again and decides again), so nothing can come between them:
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
// The lease and the limiter count time by the DATABASE's clock (a transaction's read time against
// a server timestamp), never a worker's - unless a test passes its own `now`.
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
  FieldValue,
  loadText,
  LostPartError,
  MAX_WRITES,
  PART_CHARS,
  sessionOfStream,
  storeText,
  Timestamp,
  transact,
  type Data,
  type IPaths,
  type Stored,
  type Uow,
} from './firestore.ts'
import { byteLength, toJsonText } from './json.ts'

// The turn markers' slot in a turn's order: turn.started before every attempt, turn.ended after.
export const TURN_START_ATTEMPT = 0
export const TURN_END_ATTEMPT = 2147483647
// A superseded run's fence: above every attempt the core gives a run.
export const SUPERSEDED_FENCE = 2147483647

// --- runs -------------------------------------------------------------------------------------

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
// than the parts' grace (firestore.ts) - it reads the run's document again, once.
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
      snap = ((await ref.get()).data() as IRunDoc | undefined)?.snap ?? null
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
    u.set(ref, doc)
    return true
  })
}

const runsOfTurn = async (p: IPaths, stream: string, turn: number): Promise<IRunDoc[]> => {
  // Two equalities: served by the single-field indexes, no composite one.
  const snap = await p
    .runs(sessionOfStream(stream))
    .where('stream', '==', stream)
    .where('turn', '==', turn)
    .get()
  return snap.docs.map((d) => d.data() as IRunDoc).sort((a, b) => a.runNo - b.runNo)
}

// The turn's latest run, by id only (no snapshot is loaded): what the watchdog needs.
export const latestRunIdOfTurn = async (
  p: IPaths,
  stream: string,
  turn: number,
): Promise<string | undefined> => (await runsOfTurn(p, stream, turn)).at(-1)?.runId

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
  const last = await p
    .events(stream)
    .where('k', '>=', eventKey({ turn, attempt: 1, seq: 0 }))
    .where('k', '<', eventKey({ turn, attempt: TURN_END_ATTEMPT, seq: 0 }))
    .orderBy('k', 'desc')
    .limit(1)
    .get()
  const byEvents = last.empty ? 0 : (last.docs[0]!.data() as IEventDoc).a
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
  // This write's own mark: a transaction run twice (the SDK could not learn whether its commit
  // went through) finds it on record and knows the write is done - a resume would otherwise read
  // its own attempt as "taken by another".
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
    } satisfies IRunDoc)
    if (hadParts || 'v' in stored) {
      // The parts of the snapshot before: by age, never at once (a reader may hold their pointer).
      u.afterCommit.push(() => collectSoon(p.db, ref))
    }
    return true
  })
  if (!written) {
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
  const snap = await p.run(sessionId, runId).get()
  return snap.exists ? snapshotOf(p, sessionId, snap.data() as IRunDoc) : null
}

// --- the call journal -------------------------------------------------------------------------

const pad = (n: number, width = 10): string => String(Math.trunc(n)).padStart(width, '0')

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
  const ref = p.journal(sessionId, runId).doc(docIdOf(entry.id))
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
  const snap = await p.journal(sessionId, runId).orderBy('ord').get()
  const out: IJournalEntry[] = []
  for (const doc of snap.docs) {
    const text = await loadText(p.db, doc.ref, doc.data())
    if (text !== undefined) {
      out.push(JSON.parse(text) as IJournalEntry)
    }
  }
  return out
}

// --- runLease ---------------------------------------------------------------------------------

interface ILeaseDoc {
  owner: string
  // When it was taken or renewed last: the database's clock (a number under a test's own clock).
  at: Timestamp | number
  ttlMs: number
  // When Firestore's TTL policy may delete a lease nobody released (its worker died): long after
  // it ran out. Housekeeping only - nothing reads it.
  gcAt: Timestamp
}

const LEASE_GC_MS = 86_400_000
const gcAt = (ttlMs: number): Timestamp => Timestamp.fromMillis(Date.now() + ttlMs + LEASE_GC_MS)

export type Clock = (() => number) | undefined

const millisOf = (at: Timestamp | number): number => (typeof at === 'number' ? at : at.toMillis())
const stamp = (now: Clock): Timestamp | number | FieldValue =>
  now ? now() : FieldValue.serverTimestamp()

// Take the run for `owner`. Held by another owner whose lease has not run out: refused - and the
// holder is left alone. A task is delivered at least once, and now and then twice (Cloud Tasks'
// own duplicates, a task the watchdog enqueued again while the first was only slow): a second
// delivery must never stop an attempt that works. An attempt that is gone (its worker died, was
// paused, was cut off) renews no more, and its lease runs out by itself: THEN the run can be
// taken, its fence raised (a resume) or the run superseded (no plan yet) - and whatever of the old
// attempt is still in flight is refused at its next write. What a fence cannot undo is a tool call
// the old attempt had already started: the journal's one open window, as on every platform.
export const leaseAcquire = (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
  ttlMs: number,
  now?: Clock,
): Promise<boolean> =>
  transact(p.db, async (u) => {
    const ref = p.lease(sessionId, runId)
    const held = await u.get<ILeaseDoc>(ref)
    const at = now ? now() : (u.readTimeMs ?? Date.now())
    if (held && held.owner !== owner && millisOf(held.at) + held.ttlMs > at) {
      return false
    }
    u.set(ref, { owner, at: stamp(now), ttlMs, gcAt: gcAt(ttlMs) })
    return true
  })

// How long a write of the lease may stand for the renews after it - what a healthy holder keeps to
// spare. The lease runs out one TTL after its last WRITE (`leaseAcquire`: the database's clock),
// and the core renews every TTL / 3. An event batch writes the lease only when its last write is
// older than this (the document is not written more often than it needs to be), and the core's
// own renew is skipped (an attempt's answer stands) only while a batch WROTE it less than this ago
// (steps.ts). With a window of w the lease goes unwritten for at most TTL / 3 + w while the holder
// is healthy, so it survives a stall of TTL - (TTL / 3 + w): LEASE_SKIP_SHARE keeps w at TTL / 6,
// half a TTL to spare - and an answer that only repeats the last write is never older than TTL / 6.
export const LEASE_SKIP_SHARE = 6
export const leaseSkipMs = (ttlMs: number): number => Math.floor(ttlMs / LEASE_SKIP_SHARE)

// A renew: still held, and whether it WROTE the lease (the time a holder counts its spare from).
export interface ILeaseRenewal {
  held: boolean
  wrote: boolean
}

// Still the holder (not replaced by an attempt that took the run after this one's lease ran
// out, and its lease has not run out): extend. `held: false`: the lease is lost. `everyMs`: a renew that comes sooner after the
// last write than this only answers (`wrote: false`) - the document is not written.
export const leaseRenewal = (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
  ttlMs: number,
  now?: Clock,
  everyMs = 0,
): Promise<ILeaseRenewal> =>
  transact(p.db, async (u) => {
    const ref = p.lease(sessionId, runId)
    const held = await u.get<ILeaseDoc>(ref)
    if (!held || held.owner !== owner) {
      return { held: false, wrote: false }
    }
    const at = now ? now() : (u.readTimeMs ?? Date.now())
    // Ran out (by the database's clock): not brought back by its old holder - another delivery
    // may take the run from then on, and a holder that gave up (its last event batch, one still
    // in flight when it did) must not hold it a TTL longer.
    if (millisOf(held.at) + held.ttlMs <= at) {
      return { held: false, wrote: false }
    }
    if (everyMs > 0 && at - millisOf(held.at) < everyMs) {
      return { held: true, wrote: false }
    }
    u.set(ref, { owner, at: stamp(now), ttlMs, gcAt: gcAt(ttlMs) })
    return { held: true, wrote: true }
  })

// The same, answering only whether it is still held.
export const leaseRenew = async (
  p: IPaths,
  sessionId: string,
  runId: string,
  owner: string,
  ttlMs: number,
  now?: Clock,
  everyMs = 0,
): Promise<boolean> => (await leaseRenewal(p, sessionId, runId, owner, ttlMs, now, everyMs)).held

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

// When the run's lease was renewed last (the watchdog's "heard of").
export const leaseSeenAt = async (
  p: IPaths,
  sessionId: string,
  runId: string,
): Promise<number | undefined> => {
  const snap = await p.lease(sessionId, runId).get()
  return snap.exists ? millisOf((snap.data() as ILeaseDoc).at) : undefined
}

// Is the run held by an attempt whose lease has not run out (by the database's clock)? What the
// worker asks before it fails a phase for its count of attempts: one that still works is not over.
export const leaseLive = async (
  p: IPaths,
  sessionId: string,
  runId: string,
  now?: Clock,
): Promise<boolean> => {
  const snap = await p.lease(sessionId, runId).get()
  if (!snap.exists) return false
  const held = snap.data() as ILeaseDoc
  return millisOf(held.at) + held.ttlMs > (now ? now() : snap.readTime.toMillis())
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
  p.events(r.stream).doc(eventKey({ turn: r.turn, attempt: r.turnAttempt, seq: r.seq }))

// A marker's hard cap: a document holds 1 MiB.
export const MARKER_MAX_BYTES = 900_000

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
      u.set(ref, eventDocOf({ ...r, json: capMarker(r.json, maxBytes) }))
    }
  }
}

export const insertEventsOnce = (
  p: IPaths,
  rows: IEventRow[],
  maxBytes = MARKER_MAX_BYTES,
): Promise<void> => transact(p.db, (u) => insertEvents(u, p, rows, maxBytes))

// A commit of events: by count and by bytes (a request holds 10 MiB).
const BATCH_BYTES = 4_000_000

const batchesOf = (rows: IEventRow[]): IEventRow[][] => {
  const out: IEventRow[][] = []
  let batch: IEventRow[] = []
  let bytes = 0
  for (const r of rows) {
    const size = byteLength(r.json) + 400
    if (batch.length && (batch.length >= MAX_WRITES - 10 || bytes + size > BATCH_BYTES)) {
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
// Cloud Tasks gave up on, still running, whose run a newer attempt resumed - or a superseded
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
          u.set(eventRef(p, r), eventDocOf(r))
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
  const snap = await p.events(stream).orderBy('k').startAfter(eventKey(after)).limit(limit).get()
  return snap.docs.map((d) => {
    const e = d.data() as IEventDoc
    return { cursor: { turn: e.t, attempt: e.a, seq: e.s }, json: e.json }
  })
}

export const streamExists = async (p: IPaths, stream: string): Promise<boolean> =>
  !(await p.events(stream).limit(1).get()).empty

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
  // The item, as JSON text (one document: a question beyond a part's size is cut to a stub).
  item: string
  state: ParkedState
  ownerId: string | null
  ownerItem: string | null
  ownerNode: string | null
  ownerVisit: number | null
  ord: number
}

const itemText = (item: unknown): string => {
  const text = toJsonText(item)
  if (text.length <= PART_CHARS) {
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
    const ref = p.parked(r.sessionId).doc(docIdOf(r.itemId))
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
    u.set(ref, doc)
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
    const ref = p.parked(sessionId).doc(docIdOf(id))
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
  const snap = await p.parked(sessionId).doc(docIdOf(itemId)).get()
  if (!snap.exists) {
    return undefined
  }
  const doc = snap.data() as IParkedDoc
  return doc.sessionId === sessionId ? parkedRowOf(doc) : undefined
}

// A session's calls answered by children of one kind, oldest first. (The one composite index:
// answeredBy + ord.)
export const parkedAnsweredBy = async (
  p: IPaths,
  sessionId: string,
  by: Exclude<AnsweredBy, 'client'>,
): Promise<IParkedRow[]> => {
  const snap = await p.parked(sessionId).where('answeredBy', '==', by).orderBy('ord').get()
  return snap.docs.map((d) => parkedRowOf(d.data() as IParkedDoc))
}

export type { Data }
