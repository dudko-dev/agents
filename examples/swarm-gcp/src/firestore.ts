// Firestore as the swarm's store: where a session's documents live, the transaction every write
// goes through, and the values that outgrow a document.
//
// THE PATHS. Everything of a session is under ONE document path, `<prefix>_sessions/<sessionId>`
// (`sessionRef`), and nothing else is: a request for one session cannot name another's data, since
// every reference below is built from the session's id by the functions here (the id is checked
// against swarm-shared's ID_PATTERN first, `assertId` - a '/' in it would name another path).
//
//   <prefix>_sessions/<sid>                     the session: its meta (small; the hot document)
//     blobs/<key>                               a value that may be large: the reducer's state, a
//       parts/<version>.<n>                     run's snapshot, a phase's input, a child's input
//     runs/<runId>                              a run: its binding, attempt, fence, status
//       journal/<entry>                         its call journal
//     leases/<runId>                            runLease
//     streams/<stream>/events/<cursor>          the event log, one collection per stream
//     parked/<itemId>  children/<child>  phases/<scope>  outbox/<seq>
//   <prefix>_limiter/<bucket>                   sharedLimits
//
// THE LIMITS, and what is done about each:
//   - a document holds 1 MiB: a value that may be larger is a BLOB - its JSON text in parts of
//     PART_CHARS characters (at most 3 bytes each: under 700 kB a part). One part is stored in the
//     blob's own document; several are written BEFORE the transaction that names them, under a
//     fresh version, and the transaction only writes the pointer (version + count) - so a value of
//     any size commits with a small transaction, and a reader never sees half of one. Parts no
//     document names any more (the value before, a write that was refused or never committed) are
//     deleted by AGE, never at once: a reader may still hold their pointer, and a commit may have
//     gone through without anybody here learning it (`collectParts`);
//   - a transaction's request holds 10 MiB (and, to stay under the old 500-writes limit too, at
//     most MAX_WRITES writes): big values go in by pointer (above), event batches are cut by bytes
//     and by count (store.ts);
//   - a document should not be written more than about once a second for long: the session's
//     document is written once per TRANSITION (a message, an answer, an outcome), never per event
//     or heartbeat; events are documents of their own; a lease is renewed every third of its TTL.
//
// A transaction here is a `Uow` (unit of work): Firestore wants every read of a transaction before
// its first write, and the session's logic reads what it wrote a moment ago - so writes are
// buffered (and read back from the buffer) and sent when the transaction's function returns.
import {
  FieldPath,
  Firestore,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
  type Query,
  type Transaction,
} from '@google-cloud/firestore'

export { FieldPath, FieldValue, Firestore, Timestamp } from '@google-cloud/firestore'

export type Data = DocumentData

// swarm-shared's ID_PATTERN (a session id, an item id): what may be a path segment as it is.
const ID = /^[A-Za-z0-9_-]{1,64}$/

export class InvalidIdError extends Error {
  constructor(what: string) {
    super(`invalid ${what}`)
    this.name = 'InvalidIdError'
  }
}

// Firestore keeps `__name__`-shaped ids for itself.
const RESERVED = /^__.*__$/

export const assertId = (id: string, what = 'id'): string => {
  if (typeof id !== 'string' || !ID.test(id) || RESERVED.test(id)) {
    throw new InvalidIdError(what)
  }
  return id
}

// A document id for a name that is not an id (a child's workflow id has dots, a stream slashes, a
// journal entry colons): the name itself when it is a safe segment, else a marked encoding of it.
// Never '/', never '.' or '..' alone, never `__x__` (reserved), at most 1500 bytes.
const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,200}$/

export const docIdOf = (name: string): string => {
  if (SAFE_SEGMENT.test(name) && !name.startsWith('__')) {
    return name
  }
  const encoded = Buffer.from(name, 'utf8').toString('base64url')
  if (encoded.length > 1200) {
    throw new InvalidIdError('name (too long)')
  }
  return `~${encoded}`
}

export interface IStoreOptions {
  db: Firestore
  // The collections' prefix (FIRESTORE_PREFIX): `<prefix>_sessions`, `<prefix>_limiter`.
  prefix?: string
}

export const DEFAULT_PREFIX = 'swarm'
export const PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,31}$/

// The references of one deployment. Everything of a session hangs from `session(id)`.
export interface IPaths {
  db: Firestore
  sessions: CollectionReference
  limiter: CollectionReference
  session: (sessionId: string) => DocumentReference
  blob: (sessionId: string, key: string) => DocumentReference
  run: (sessionId: string, runId: string) => DocumentReference
  runs: (sessionId: string) => CollectionReference
  journal: (sessionId: string, runId: string) => CollectionReference
  lease: (sessionId: string, runId: string) => DocumentReference
  events: (stream: string) => CollectionReference
  parked: (sessionId: string) => CollectionReference
  children: (sessionId: string) => CollectionReference
  settled: (sessionId: string, workflowId: string) => CollectionReference
  phase: (sessionId: string, scope: string, k: number) => DocumentReference
  outbox: (sessionId: string) => CollectionReference
}

// The session a stream belongs to: its own (`<session>`) or a child's (`<session>/<item>...`).
export const sessionOfStream = (stream: string): string => {
  const at = stream.indexOf('/')
  return at < 0 ? stream : stream.slice(0, at)
}

// The session's own stream is `_`; a child's is named by the rest of its key.
export const streamDocOf = (stream: string): string => {
  const at = stream.indexOf('/')
  return at < 0 ? '_' : docIdOf(stream.slice(at + 1).replaceAll('/', '.'))
}

export const pathsOf = (o: IStoreOptions): IPaths => {
  const prefix = o.prefix ?? DEFAULT_PREFIX
  if (!PREFIX_PATTERN.test(prefix)) {
    throw new InvalidIdError('FIRESTORE_PREFIX')
  }
  const sessions = o.db.collection(`${prefix}_sessions`)
  const session = (sessionId: string): DocumentReference => sessions.doc(assertId(sessionId))
  return {
    db: o.db,
    sessions,
    limiter: o.db.collection(`${prefix}_limiter`),
    session,
    blob: (sessionId, key) => session(sessionId).collection('blobs').doc(docIdOf(key)),
    runs: (sessionId) => session(sessionId).collection('runs'),
    run: (sessionId, runId) => session(sessionId).collection('runs').doc(docIdOf(runId)),
    journal: (sessionId, runId) =>
      session(sessionId).collection('runs').doc(docIdOf(runId)).collection('journal'),
    lease: (sessionId, runId) => session(sessionId).collection('leases').doc(docIdOf(runId)),
    events: (stream) =>
      session(sessionOfStream(stream))
        .collection('streams')
        .doc(streamDocOf(stream))
        .collection('events'),
    parked: (sessionId) => session(sessionId).collection('parked'),
    children: (sessionId) => session(sessionId).collection('children'),
    settled: (sessionId, workflowId) =>
      session(sessionId).collection('children').doc(docIdOf(workflowId)).collection('settled'),
    phase: (sessionId, scope, k) =>
      session(sessionId)
        .collection('phases')
        .doc(docIdOf(`${scope}#${k}`)),
    outbox: (sessionId) => session(sessionId).collection('outbox'),
  }
}

// --- a transaction ------------------------------------------------------------------------------

export type Primitive = string | number | boolean | null

export interface IFound<T = Data> {
  ref: DocumentReference
  data: T
}

// Writes of one transaction (the old limit of 500, kept as a margin under the 10 MiB one).
export const MAX_WRITES = 400

export class Uow {
  readonly t: Transaction
  readonly db: Firestore
  // What the transaction read or wrote, by path (null: no such document).
  private readonly seen = new Map<string, Data | null>()
  private readonly writes = new Map<string, { ref: DocumentReference; data: Data | null }>()
  // Run once the transaction committed (housekeeping: parts nothing names any more), best effort.
  readonly afterCommit: (() => Promise<unknown>)[] = []
  private flushed = false
  // The database's clock, as the transaction's first read reported it.
  readTimeMs?: number

  constructor(t: Transaction, db: Firestore) {
    this.t = t
    this.db = db
  }

  async get<T = Data>(ref: DocumentReference): Promise<T | undefined> {
    if (this.seen.has(ref.path)) {
      return (this.seen.get(ref.path) ?? undefined) as T | undefined
    }
    if (this.flushed) {
      throw new Error('a transaction reads before it writes')
    }
    const snap = await this.t.get(ref)
    this.readTimeMs ??= snap.readTime.toMillis()
    const data = snap.exists ? (snap.data() as Data) : null
    this.seen.set(ref.path, data)
    return (data ?? undefined) as T | undefined
  }

  set(ref: DocumentReference, data: Data): void {
    this.seen.set(ref.path, data)
    this.writes.set(ref.path, { ref, data })
  }

  delete(ref: DocumentReference): void {
    this.seen.set(ref.path, null)
    this.writes.set(ref.path, { ref, data: null })
  }

  // The documents of a collection whose fields equal `where` - as this transaction sees them: what
  // it wrote itself counts (and what it deleted does not).
  async where<T = Data>(
    coll: CollectionReference,
    where: Record<string, Primitive> = {},
  ): Promise<IFound<T>[]> {
    if (this.flushed) {
      throw new Error('a transaction reads before it writes')
    }
    let query: Query = coll
    for (const [field, value] of Object.entries(where)) {
      query = query.where(field, '==', value)
    }
    const snap = await this.t.get(query)
    this.readTimeMs ??= snap.readTime.toMillis()
    const out = new Map<string, IFound<T>>()
    const matches = (data: Data): boolean =>
      Object.entries(where).every(([field, value]) => data[field] === value)
    for (const doc of snap.docs) {
      if (!this.seen.has(doc.ref.path)) {
        this.seen.set(doc.ref.path, doc.data())
      }
      out.set(doc.ref.path, { ref: doc.ref, data: doc.data() as T })
    }
    const under = `${coll.path}/`
    for (const [path, w] of this.writes) {
      if (!path.startsWith(under) || path.slice(under.length).includes('/')) {
        continue
      }
      if (w.data && matches(w.data)) {
        out.set(path, { ref: w.ref, data: w.data as T })
      } else {
        out.delete(path)
      }
    }
    return [...out.values()]
  }

  get size(): number {
    return this.writes.size
  }

  flush(): void {
    this.flushed = true
    if (this.writes.size > MAX_WRITES) {
      throw new Error(`a transaction of ${this.writes.size} writes (at most ${MAX_WRITES})`)
    }
    for (const w of this.writes.values()) {
      if (w.data === null) {
        this.t.delete(w.ref)
      } else {
        this.t.set(w.ref, w.data)
      }
    }
  }
}

// How often a transaction is run again when another writer got in its way, before it fails (the
// SDK waits a little longer every time).
export const TRANSACTION_ATTEMPTS = 10

// The store could not serve a call for now - not a verdict on what was asked: contention that
// outlived the transaction's own retries (ABORTED: a document locked by another transaction, among
// them one a process left open when it died - Firestore keeps its locks for up to a minute), the
// service unavailable, a deadline. gRPC status codes 10, 14, 4.
export const isStoreBusy = (err: unknown): boolean => {
  const code = (err as { code?: unknown } | null)?.code
  return code === 10 || code === 14 || code === 4
}

// What Google Cloud said - Firestore's answer, Cloud Tasks', the auth library's, a store refusal
// of ours - anywhere in an error's chain of causes. Such a text goes to the log, never to a
// client: it may name the project, a service account, a database or a queue (an IAM denial does).
// Told by what the error IS: a gRPC status (Firestore's errors carry a numeric `code` with
// `details` or `metadata`), the names of Google's client errors, or a text that names a service
// account or a `projects/...` resource.
const PLATFORM_NAMES = new Set([
  'GoogleError',
  'GaxiosError',
  'ApiError',
  'PartialFailureError',
  'TaskQueueError',
  'PlatformError',
])
const PLATFORM_TEXT = /@[a-z0-9.-]*gserviceaccount\.com\b|\bprojects\/[a-z0-9][a-z0-9.:-]*\//i
export const isPlatformError = (err: unknown): boolean => {
  let e: unknown = err
  for (let depth = 0; depth < 8 && e && typeof e === 'object'; depth++) {
    const o = e as {
      name?: unknown
      code?: unknown
      details?: unknown
      metadata?: unknown
      message?: unknown
      cause?: unknown
    }
    if (isStoreBusy(o)) return true
    if (
      typeof o.code === 'number' &&
      (typeof o.details === 'string' || (o.metadata !== null && typeof o.metadata === 'object'))
    ) {
      return true
    }
    if (typeof o.name === 'string' && PLATFORM_NAMES.has(o.name)) return true
    if (typeof o.message === 'string' && PLATFORM_TEXT.test(o.message)) return true
    e = o.cause
  }
  return false
}

// A hook the core calls (persistence, the journal, the lease, the limiter) that the platform
// failed: thrown in place of what Google Cloud said, which is its `cause` (for the log). Its
// message is fixed - the core quotes a hook's error in its own errors and in the `log` events
// that reach the stream.
export class PlatformError extends Error {
  constructor(what: string, cause: unknown) {
    super(`${what}: the store could not serve it (the worker's log has why)`, { cause })
    this.name = 'PlatformError'
  }
}

// What a failed attempt tells the session (and so a client: `turn.ended`, the session's state)
// when the platform failed it.
export const PLATFORM_FAILURE =
  "the attempt failed: Firestore or Cloud Tasks could not serve it (the worker's log has why)"

// One transaction: everything `fn` writes commits together, or nothing does. Firestore runs `fn`
// again when another writer got in the way (serializable: what `fn` read is what it decided on) -
// AND when it could not learn whether a commit went through (the commit may have been applied: the
// next run then reads its own writes). So `fn` must decide from what it reads in THIS run, nothing
// kept from the run before - and nothing a run wrote ahead (blob parts) is ever deleted because
// "the run did not commit": nobody here can know that. Parts nothing names are collected by age
// (`collectParts`).
export const transact = async <T>(
  db: Firestore,
  fn: (u: Uow) => Promise<T>,
  o: { readOnly?: boolean } = {},
): Promise<T> => {
  let after: (() => Promise<unknown>)[] = []
  const out = await db.runTransaction(
    async (t) => {
      const u = new Uow(t, db)
      const value = await fn(u)
      u.flush()
      after = u.afterCommit
      return value
    },
    o.readOnly ? { readOnly: true } : { maxAttempts: TRANSACTION_ATTEMPTS },
  )
  for (const job of after) {
    await job().catch(() => {})
  }
  return out
}

export const deleteRefs = async (db: Firestore, refs: DocumentReference[]): Promise<void> => {
  for (let at = 0; at < refs.length; at += MAX_WRITES) {
    const batch = db.batch()
    for (const ref of refs.slice(at, at + MAX_WRITES)) {
      batch.delete(ref)
    }
    await batch.commit()
  }
}

// --- blobs: values that may outgrow a document ---------------------------------------------------

// Characters of a part. A character is at most 3 bytes in UTF-8 (a surrogate pair: 4 bytes for 2),
// so a part is under 700 kB - a document holds 1 MiB.
export const PART_CHARS = 230_000
// Parts written in one commit (under the 10 MiB request).
const PARTS_PER_COMMIT = 8

export const splitText = (text: string, size = PART_CHARS): string[] => {
  const parts: string[] = []
  let at = 0
  while (at < text.length) {
    let end = Math.min(text.length, at + size)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
      end -= 1
    }
    parts.push(text.slice(at, end))
    at = end
  }
  return parts.length ? parts : ['']
}

// A stored text: in its document, or - larger than a part - in parts beside it, named by version.
export type Stored = { text: string } | { v: string; n: number }

const partRefs = (owner: DocumentReference, v: string, n: number): DocumentReference[] =>
  Array.from({ length: n }, (_, i) => owner.collection('parts').doc(`${v}.${i}`))

// Store `text` for `owner`: the fields to put in the owner's document. Parts (if any) are written
// NOW, outside any transaction, under a fresh version nobody reads until the owner's document
// names it.
export const storeText = async (
  db: Firestore,
  owner: DocumentReference,
  text: string,
  size = PART_CHARS,
): Promise<{ stored: Stored; refs: DocumentReference[] }> => {
  const parts = splitText(text, size)
  if (parts.length === 1) {
    return { stored: { text }, refs: [] }
  }
  const v = crypto.randomUUID()
  const refs = partRefs(owner, v, parts.length)
  for (let at = 0; at < parts.length; at += PARTS_PER_COMMIT) {
    const batch = db.batch()
    for (let i = at; i < Math.min(parts.length, at + PARTS_PER_COMMIT); i++) {
      batch.set(refs[i]!, { text: parts[i]! })
    }
    await batch.commit()
  }
  return { stored: { v, n: parts.length }, refs }
}

export const loadText = async (
  db: Firestore,
  owner: DocumentReference,
  stored: Partial<{ text: string; v: string; n: number }> | undefined,
): Promise<string | undefined> => {
  if (!stored) {
    return undefined
  }
  if (typeof stored.text === 'string') {
    return stored.text
  }
  if (typeof stored.v !== 'string' || typeof stored.n !== 'number') {
    return undefined
  }
  // Immutable under their version: read outside the transaction.
  const snaps = await db.getAll(...partRefs(owner, stored.v, stored.n))
  if (snaps.some((s) => !s.exists)) {
    throw new LostPartError(owner.path)
  }
  return snaps.map((s) => (s.data() as { text: string }).text).join('')
}

// The version of parts a document names: its own (`v`: a blob, a journal entry) or its
// snapshot's (`snap.v`: a run).
const namedVersion = (data: Data | undefined): string | undefined => {
  const d = data as { v?: unknown; snap?: { v?: unknown } | null } | undefined
  if (typeof d?.v === 'string') return d.v
  return typeof d?.snap?.v === 'string' ? d.snap.v : undefined
}

// How long parts nothing names are kept. A reader may hold the pointer of the value BEFORE the one
// stored now (it read the owner's document a moment ago, outside a transaction), and a writer may
// have written parts its transaction has not named yet: both are over long before this (a
// transaction lives 270 s at most).
export const PARTS_GRACE_MS = 600_000

// Delete the parts of `owner` that its document does not name and that are older than the grace.
// The only place parts are deleted while their session lives (retention deletes the rest). Safe at
// any time, from any process: a version is random, so parts no document names now and that no
// transaction can still be about to name are never named again.
export const collectParts = async (
  db: Firestore,
  owner: DocumentReference,
  graceMs = PARTS_GRACE_MS,
  now: () => number = Date.now,
): Promise<number> => {
  const [doc, parts] = await Promise.all([owner.get(), owner.collection('parts').select().get()])
  const named = namedVersion(doc.data())
  const before = now() - graceMs
  const stale = parts.docs
    .filter((d) => {
      const version = d.id.slice(0, d.id.lastIndexOf('.'))
      return version !== named && d.createTime.toMillis() <= before
    })
    .map((d) => d.ref)
  await deleteRefs(db, stale)
  return stale.length
}

// After a commit: collect the owner's parts, at most once a while per owner in this process (each
// collection lists the owner's parts; a run that writes a large snapshot per step would list them
// at every step). What is left when the writes stop - at most the parts of the grace's last
// minutes - goes with the session (retention).
export const PARTS_COLLECT_EVERY_MS = 60_000
const collectedAt = new Map<string, number>()

export const collectSoon = async (db: Firestore, owner: DocumentReference): Promise<void> => {
  const now = Date.now()
  const last = collectedAt.get(owner.path)
  if (last !== undefined && now - last < PARTS_COLLECT_EVERY_MS) return
  if (collectedAt.size >= 2000) collectedAt.clear()
  collectedAt.set(owner.path, now)
  await collectParts(db, owner)
}

// Parts written ahead for a write that was REFUSED (its transaction is over and said no): deleted -
// unless the owner's document names them after all (a commit the SDK could not confirm went
// through, and the run after it saw the write as somebody else's).
export const discardUnnamed = async (
  db: Firestore,
  owner: DocumentReference,
  stored: Stored,
  refs: DocumentReference[],
): Promise<boolean> => {
  if (!refs.length || !('v' in stored)) return false
  if (namedVersion((await owner.get()).data()) === stored.v) return false
  await deleteRefs(db, refs)
  return true
}

// A blob in a transaction. The parts of the value before stay for a while (`collectParts`): a
// reader that took the pointer a moment ago still finds them.
export const putBlob = async (
  u: Uow,
  ref: DocumentReference,
  value: unknown,
  size = PART_CHARS,
): Promise<void> => {
  const old = await u.get<Partial<{ v: string; n: number }>>(ref)
  const { stored } = await storeText(u.db, ref, JSON.stringify(value), size)
  u.set(ref, stored)
  if (typeof old?.v === 'string' || 'v' in stored) {
    u.afterCommit.push(() => collectSoon(u.db, ref))
  }
}

export const getBlob = async <T>(u: Uow, ref: DocumentReference): Promise<T | undefined> => {
  const text = await loadText(u.db, ref, await u.get(ref))
  return text === undefined ? undefined : (JSON.parse(text) as T)
}

export class LostPartError extends Error {
  constructor(path: string) {
    super(`a stored value of ${path} lost a part`)
    this.name = 'LostPartError'
  }
}

// A stored text read outside a transaction: the owner's pointer, then its parts. Parts outlive
// their pointer by PARTS_GRACE_MS, so a part can be missing only for a reader that slow: it reads
// the pointer again, once.
export const readStored = async (
  db: Firestore,
  owner: DocumentReference,
  pick: (data: Data) => Partial<{ text: string; v: string; n: number }> | undefined = (d) => d,
): Promise<string | undefined> => {
  for (let attempt = 0; ; attempt++) {
    const snap = await owner.get()
    if (!snap.exists) return undefined
    try {
      return await loadText(db, owner, pick(snap.data() as Data))
    } catch (err) {
      if (!(err instanceof LostPartError) || attempt >= 1) throw err
    }
  }
}

// A blob outside a transaction.
export const readBlob = async <T>(
  db: Firestore,
  ref: DocumentReference,
): Promise<T | undefined> => {
  const text = await readStored(db, ref)
  return text === undefined ? undefined : (JSON.parse(text) as T)
}

export const dropBlob = async (u: Uow, ref: DocumentReference): Promise<void> => {
  const old = await u.get<Partial<{ v: string; n: number }>>(ref)
  if (!old) {
    return
  }
  u.delete(ref)
  if (typeof old.v === 'string') {
    u.afterCommit.push(() => collectSoon(u.db, ref))
  }
}

export const documentId = (): FieldPath => FieldPath.documentId()

// A Firestore for this process. Under FIRESTORE_EMULATOR_HOST the SDK talks to the emulator (no
// credentials); otherwise Application Default Credentials - on Cloud Run, the service account.
export const createFirestore = (o: { projectId?: string; databaseId?: string }): Firestore =>
  new Firestore({
    ...(o.projectId ? { projectId: o.projectId } : {}),
    ...(o.databaseId ? { databaseId: o.databaseId } : {}),
    ignoreUndefinedProperties: true,
  })
