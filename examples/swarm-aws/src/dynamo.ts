// DynamoDB as the swarm's store: where a session's items live, the transaction every write goes
// through, and the values that outgrow an item.
//
// THE KEYS. One table, a partition per session: everything of a session has the partition key
// `s#<sessionId>` and nothing else has (`sessionRef`), so a request for one session cannot name
// another's data - every key below is built from the session's id by the functions here (the id is
// checked against swarm-shared's ID_PATTERN first, `assertId`).
//
//   pk = s#<sid>   sk = meta                         the session: small, the hot item, its LOCK
//                       blob/<key>                   a value that may be large: the reducer's
//                       part/<owner sk>/<v>.<n>      state, a run's snapshot, a phase's input
//                       run/<runId>                  a run: its binding, attempt, fence, status
//                       turn/<stream>/<turn>/<no>    the runs of a stream's turn, in order
//                       jrn/<runId>/<entry>          its call journal
//                       lease/<runId>                runLease
//                       evt/<stream>/<cursor>        the event log, a range per stream
//                       parked/<item>  child/<wf>  settled/<wf>/<n>  phase/<scope>  outbox/<seq>
//   pk = l#<bucket>  sk = bucket                     sharedLimits
//
// THE LIMITS, and what is done about each:
//   - an item holds 400 KB: a value that may be larger is a BLOB - its JSON text in parts of
//     PART_CHARS characters (at most 3 bytes each: under 360 kB a part). A short one (INLINE_CHARS)
//     is stored in its owner's item; a longer one is written BEFORE the transaction that names it,
//     under a fresh version, and the transaction only writes the pointer (version + count) - so a
//     value of any size commits with a small transaction, and a reader never sees half of one.
//     Parts no item names any more (the value before, a write that was refused or never
//     committed) are deleted by AGE, never at once: a reader may still hold their pointer, and a
//     commit may have gone through without anybody here learning it (`collectParts`);
//   - a transaction holds 100 actions and 4 MB: big values go in by pointer (above), event batches
//     are cut by bytes and by count (store.ts), and a transaction beyond the limit is refused here
//     before it is sent;
//   - a partition serves about 1000 writes a second: a session is one partition - its event stream
//     is its own, and nothing of another session shares it.
//
// THE TRANSACTION. DynamoDB has no interactive transaction (no locks held between a read and a
// write): `transact` is optimistic. A `Uow` (unit of work) reads consistently and remembers each
// item's version (`_v`), buffers its writes (and reads them back from the buffer), and commits
// them in ONE TransactWriteItems where every item written - and every item only read - carries
// the condition "still the version I saw". If one moved, nothing is written and the function runs
// again on what is there now. A session's transitions name the session's own item as their LOCK:
// each of them writes it, so two of them never both commit on the same reading of the session.
import {
  BatchGetItemCommand,
  BatchWriteItemCommand,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  TransactWriteItemsCommand,
  type AttributeValue,
  type TransactWriteItem,
} from '@aws-sdk/client-dynamodb'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'

export { DynamoDBClient } from '@aws-sdk/client-dynamodb'

export type Data = Record<string, unknown>

// swarm-shared's ID_PATTERN (a session id, an item id): what may be a key segment as it is.
const ID = /^[A-Za-z0-9_-]{1,64}$/

export class InvalidIdError extends Error {
  constructor(what: string) {
    super(`invalid ${what}`)
    this.name = 'InvalidIdError'
  }
}

export const assertId = (id: string, what = 'id'): string => {
  if (typeof id !== 'string' || !ID.test(id)) {
    throw new InvalidIdError(what)
  }
  return id
}

// A key segment for a name that is not an id (a child's workflow id has dots, a stream slashes, a
// journal entry colons): the name itself when it is a safe segment, else a marked encoding of it.
// Never '/', (the separator of a sort key's segments), at most 600 bytes (a sort key holds 1024).
const SAFE_SEGMENT = /^[A-Za-z0-9_.:-]{1,200}$/

export const docIdOf = (name: string): string => {
  if (SAFE_SEGMENT.test(name)) {
    return name
  }
  const encoded = Buffer.from(name, 'utf8').toString('base64url')
  if (encoded.length > 600) {
    throw new InvalidIdError('name (too long)')
  }
  return `~${encoded}`
}

// One item's key.
export interface IRef {
  pk: string
  sk: string
}

// The items of a partition whose sort key starts with `prefix`.
export interface IColl {
  pk: string
  prefix: string
}

export const pathOf = (ref: IRef): string => `${ref.pk}|${ref.sk}`
export const docOf = (coll: IColl, id: string): IRef => ({ pk: coll.pk, sk: `${coll.prefix}${id}` })
export const idOf = (coll: IColl, ref: IRef): string => ref.sk.slice(coll.prefix.length)

export interface IDb {
  client: DynamoDBClient
  table: string
  // The index the sweep reads (the sessions with something due, by time).
  sweepIndex: string
}

export const DEFAULT_TABLE = 'swarm'
export const TABLE_PATTERN = /^[A-Za-z0-9_.-]{3,255}$/
export const SWEEP_INDEX = 'sweep'
// The sweep index's partitions: a session's is a function of its id (a hot index key otherwise).
export const SWEEP_SHARDS = 4

// The keys of one deployment. Everything of a session hangs from `session(id)`.
export interface IPaths {
  db: IDb
  session: (sessionId: string) => IRef
  // Every item of the session (retention deletes them).
  all: (sessionId: string) => IColl
  blob: (sessionId: string, key: string) => IRef
  run: (sessionId: string, runId: string) => IRef
  turnRuns: (stream: string, turn: number) => IColl
  journal: (sessionId: string, runId: string) => IColl
  lease: (sessionId: string, runId: string) => IRef
  events: (stream: string) => IColl
  parked: (sessionId: string) => IColl
  children: (sessionId: string) => IColl
  settled: (sessionId: string, workflowId: string) => IColl
  phase: (sessionId: string, scope: string, k: number) => IRef
  outbox: (sessionId: string) => IColl
  limiter: (bucket: string) => IRef
}

// The session a stream belongs to: its own (`<session>`) or a child's (`<session>/<item>...`).
export const sessionOfStream = (stream: string): string => {
  const at = stream.indexOf('/')
  return at < 0 ? stream : stream.slice(0, at)
}

// The key segment of a stream: ONE stream, one segment, and no two streams share one (review L6).
// The session's own stream is `_`. A child's (`<session>/<item>`, a node visit's
// `<session>/<item>/<node>/<visit>`) is `c:` and its parts joined by '.' when every part is an id
// - which has no '.' and no ':' (an item id, a node id, a visit's number: what the gateway's
// routes and the swarm make) - and its whole rest encoded otherwise (`~...`, docIdOf): an item
// named `_` is not the session's own stream, and `<s>/a/b` is not `<s>/a.b`.
export const streamDocOf = (stream: string): string => {
  const at = stream.indexOf('/')
  if (at < 0) return '_'
  const rest = stream.slice(at + 1)
  const parts = rest.split('/')
  if (parts.every((part) => ID.test(part))) return `c:${parts.join('.')}`
  const encoded = `~${Buffer.from(rest, 'utf8').toString('base64url')}`
  if (encoded.length > 600) throw new InvalidIdError('stream (too long)')
  return encoded
}

export const META_SK = 'meta'
const pad = (n: number, width = 10): string => String(Math.trunc(n)).padStart(width, '0')

export const pathsOf = (db: IDb): IPaths => {
  const pk = (sessionId: string): string => `s#${assertId(sessionId)}`
  const at = (sessionId: string, sk: string): IRef => ({ pk: pk(sessionId), sk })
  const under = (sessionId: string, prefix: string): IColl => ({ pk: pk(sessionId), prefix })
  return {
    db,
    session: (sessionId) => at(sessionId, META_SK),
    all: (sessionId) => under(sessionId, ''),
    blob: (sessionId, key) => at(sessionId, `blob/${docIdOf(key)}`),
    run: (sessionId, runId) => at(sessionId, `run/${docIdOf(runId)}`),
    turnRuns: (stream, turn) =>
      under(sessionOfStream(stream), `turn/${streamDocOf(stream)}/${pad(turn)}/`),
    journal: (sessionId, runId) => under(sessionId, `jrn/${docIdOf(runId)}/`),
    lease: (sessionId, runId) => at(sessionId, `lease/${docIdOf(runId)}`),
    events: (stream) => under(sessionOfStream(stream), `evt/${streamDocOf(stream)}/`),
    parked: (sessionId) => under(sessionId, 'parked/'),
    children: (sessionId) => under(sessionId, 'child/'),
    settled: (sessionId, workflowId) => under(sessionId, `settled/${docIdOf(workflowId)}/`),
    phase: (sessionId, scope, k) => at(sessionId, `phase/${docIdOf(`${scope}#${k}`)}`),
    outbox: (sessionId) => under(sessionId, 'outbox/'),
    limiter: (bucket) => ({ pk: `l#${docIdOf(bucket)}`, sk: 'bucket' }),
  }
}

// The parts of a value too large for its owner's item.
const partsOf = (owner: IRef): IColl => ({ pk: owner.pk, prefix: `part/${owner.sk}/` })

// --- items --------------------------------------------------------------------------------------

export type Item = Record<string, AttributeValue>

// What an item carries beside its data: its key and its version.
const RESERVED = new Set(['pk', 'sk', '_v'])

const keyOf = (ref: IRef): Item => ({ pk: { S: ref.pk }, sk: { S: ref.sk } })

const itemOf = (ref: IRef, data: Data, version: number): Item => {
  for (const name of Object.keys(data)) {
    if (RESERVED.has(name)) {
      throw new Error(`an item's data may not have a field "${name}"`)
    }
  }
  return {
    ...marshall(data, { removeUndefinedValues: true, convertClassInstanceToMap: false }),
    ...keyOf(ref),
    _v: { N: String(version) },
  }
}

interface IRead {
  data: Data
  v: number
}

const readOf = (item: Item | undefined): IRead | undefined => {
  if (!item) return undefined
  const { pk: _pk, sk: _sk, _v, ...data } = unmarshall(item)
  return { data, v: typeof _v === 'number' ? _v : 0 }
}

// --- errors -------------------------------------------------------------------------------------

// The store could not serve a call for now - not a verdict on what was asked: writers that kept
// getting in each other's way past the transaction's own retries, a request DynamoDB throttled, a
// call whose answer never came (the write may or may not be in: nobody here knows).
export class StoreBusyError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'StoreBusyError'
  }
}

const BUSY_NAMES = new Set([
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'ThrottlingException',
  'TransactionConflictException',
  'TransactionInProgressException',
  'InternalServerError',
  'InternalFailure',
  'ServiceUnavailable',
  'RequestTimeout',
  'RequestTimeoutException',
  'TimeoutError',
  'NetworkingError',
  'AbortError',
])
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
])

// DynamoDB did not say no: it did not answer, or it said "not now". Told by what the error IS (a
// name, a network code, a 5xx) - never by what it is not: an error nobody here knows is a bug,
// not a busy store.
const isTransient = (err: unknown): boolean => {
  const e = err as {
    name?: unknown
    code?: unknown
    $metadata?: { httpStatusCode?: number }
  } | null
  if (!e || typeof e !== 'object') return false
  if (typeof e.name === 'string' && BUSY_NAMES.has(e.name)) return true
  if (typeof e.code === 'string' && NETWORK_CODES.has(e.code)) return true
  const status = e.$metadata?.httpStatusCode
  return typeof status === 'number' && status >= 500
}

export const isStoreBusy = (err: unknown): boolean =>
  err instanceof StoreBusyError || isTransient(err)

// What AWS said - DynamoDB's or SQS's answer, the SDK's own (credentials, a region), a store
// refusal of ours - anywhere in an error's chain of causes. Such a text goes to the log, never to
// a client: it may name the account, a role's ARN, a table, a queue (an IAM denial does). Told by
// what the error IS: the SDK's service errors carry `$metadata`, its client errors their names.
const SDK_NAMES = new Set([
  'StoreBusyError',
  'TransactionTooLargeError',
  'PlatformError',
  'CredentialsProviderError',
  'ProviderError',
  'TokenProviderError',
])
export const isPlatformError = (err: unknown): boolean => {
  let e: unknown = err
  for (let depth = 0; depth < 8 && e && typeof e === 'object'; depth++) {
    const o = e as { name?: unknown; $metadata?: unknown; message?: unknown; cause?: unknown }
    if (isStoreBusy(o)) return true
    if (o.$metadata !== undefined && typeof o.$metadata === 'object') return true
    if (typeof o.name === 'string' && SDK_NAMES.has(o.name)) return true
    if (typeof o.message === 'string' && /\barn:aws[a-z-]*:/.test(o.message)) return true
    e = o.cause
  }
  return false
}

// A hook the core calls (persistence, the journal, the lease, the limiter) that the platform
// failed: thrown in place of what AWS said, which is its `cause` (for the log). Its message is
// fixed - the core quotes it in its own errors and in the `log` events that reach the stream.
export class PlatformError extends Error {
  constructor(what: string, cause: unknown) {
    super(`${what}: the store could not serve it (the worker's log has why)`, { cause })
    this.name = 'PlatformError'
  }
}

// What a failed attempt tells the session (and so a client: `turn.ended`, the session's state)
// when the platform failed it.
export const PLATFORM_FAILURE =
  "the attempt failed: DynamoDB or SQS could not serve it (the worker's log has why)"

// --- plain reads and writes ---------------------------------------------------------------------

// One item, as it is now (a consistent read).
export const getItem = async <T = Data>(db: IDb, ref: IRef): Promise<T | undefined> => {
  const out = await db.client.send(
    new GetItemCommand({ TableName: db.table, Key: keyOf(ref), ConsistentRead: true }),
  )
  return readOf(out.Item)?.data as T | undefined
}

export interface IFound<T = Data> {
  ref: IRef
  data: T
}

export interface IQuery {
  // Ids (the sort key after the collection's prefix) strictly after / before these.
  after?: string
  before?: string
  // From this id on (inclusive).
  from?: string
  desc?: boolean
  limit?: number
  // Eventually consistent (half the price): only where a reader reads again anyway.
  eventual?: boolean
  // Only the keys (and these fields).
  fields?: string[]
}

// Sort keys are text: an id is a prefix of nothing that sorts between it and the next id of the
// same collection, so `<id> ` (0x20 sorts before every character an id is made of) is "after it".
const AFTER = ' '
const LAST = '￿'

const queryPage = async (
  db: IDb,
  coll: IColl,
  q: IQuery,
  start: Item | undefined,
): Promise<{ items: Item[]; next?: Item }> => {
  const lo =
    q.after !== undefined ? `${coll.prefix}${q.after}${AFTER}` : `${coll.prefix}${q.from ?? ''}`
  const hi = q.before !== undefined ? `${coll.prefix}${q.before}` : `${coll.prefix}${LAST}`
  const names: Record<string, string> = { '#pk': 'pk', '#sk': 'sk' }
  let projection: string | undefined
  if (q.fields) {
    const fields = ['pk', 'sk', '_v', ...q.fields]
    fields.forEach((f, i) => {
      names[`#f${i}`] = f
    })
    projection = fields.map((_, i) => `#f${i}`).join(', ')
  }
  const out = await db.client.send(
    new QueryCommand({
      TableName: db.table,
      // A key cannot be compared with the empty string: the whole partition has no lower bound.
      KeyConditionExpression: lo
        ? '#pk = :pk AND #sk BETWEEN :lo AND :hi'
        : '#pk = :pk AND #sk <= :hi',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: {
        ':pk': { S: coll.pk },
        ...(lo ? { ':lo': { S: lo } } : {}),
        ':hi': { S: hi },
      },
      ConsistentRead: !q.eventual,
      ScanIndexForward: !q.desc,
      ...(q.limit !== undefined ? { Limit: q.limit } : {}),
      ...(projection ? { ProjectionExpression: projection } : {}),
      ...(start ? { ExclusiveStartKey: start } : {}),
    }),
  )
  return {
    items: out.Items ?? [],
    ...(out.LastEvaluatedKey ? { next: out.LastEvaluatedKey } : {}),
  }
}

const queryRaw = async (db: IDb, coll: IColl, q: IQuery): Promise<Item[]> => {
  const out: Item[] = []
  let start: Item | undefined
  for (;;) {
    const left = q.limit === undefined ? undefined : q.limit - out.length
    const page = await queryPage(
      db,
      coll,
      { ...q, ...(left !== undefined ? { limit: left } : {}) },
      start,
    )
    for (const item of page.items) {
      // BETWEEN is inclusive: `before` itself is not asked for.
      if (q.before !== undefined && item.sk?.S === `${coll.prefix}${q.before}`) continue
      out.push(item)
    }
    if (!page.next || (q.limit !== undefined && out.length >= q.limit)) return out
    start = page.next
  }
}

const foundOf = <T>(item: Item): IFound<T> => {
  const ref = { pk: item.pk!.S!, sk: item.sk!.S! }
  return { ref, data: readOf(item)!.data as T }
}

// The items of a collection, in the order of their ids.
export const query = async <T = Data>(db: IDb, coll: IColl, q: IQuery = {}): Promise<IFound<T>[]> =>
  (await queryRaw(db, coll, q)).map((item) => foundOf<T>(item))

// Several items by key (consistent), in the order asked; undefined where there is none.
export const getItems = async <T = Data>(db: IDb, refs: IRef[]): Promise<(T | undefined)[]> => {
  const found = new Map<string, T>()
  // A request returns at most 16 MB: what it leaves out is asked for again.
  for (let at = 0; at < refs.length; at += 100) {
    let keys = refs.slice(at, at + 100).map(keyOf)
    for (let round = 0; keys.length; round++) {
      const out = await db.client.send(
        new BatchGetItemCommand({
          RequestItems: { [db.table]: { Keys: keys, ConsistentRead: true } },
        }),
      )
      for (const item of out.Responses?.[db.table] ?? []) {
        found.set(pathOf({ pk: item.pk!.S!, sk: item.sk!.S! }), readOf(item)!.data as T)
      }
      keys = out.UnprocessedKeys?.[db.table]?.Keys ?? []
      if (keys.length && round >= 20) {
        throw new StoreBusyError('items could not be read (throttled)')
      }
      if (keys.length) await sleep(Math.min(1000, 25 * 2 ** round))
    }
  }
  return refs.map((ref) => found.get(pathOf(ref)))
}

// A write outside any transaction: no condition, no version check. For what nobody else writes
// (a part under a fresh version).
export const putItem = async (db: IDb, ref: IRef, data: object): Promise<void> => {
  await db.client.send(
    new PutItemCommand({ TableName: db.table, Item: itemOf(ref, data as Data, 1) }),
  )
}

export const deleteItem = async (db: IDb, ref: IRef): Promise<void> => {
  await db.client.send(new DeleteItemCommand({ TableName: db.table, Key: keyOf(ref) }))
}

export const deleteItems = async (db: IDb, refs: IRef[]): Promise<void> => {
  for (let at = 0; at < refs.length; at += 25) {
    let requests = refs.slice(at, at + 25).map((ref) => ({ DeleteRequest: { Key: keyOf(ref) } }))
    for (let round = 0; requests.length; round++) {
      const out = await db.client.send(
        new BatchWriteItemCommand({ RequestItems: { [db.table]: requests } }),
      )
      requests = (out.UnprocessedItems?.[db.table] ?? []) as typeof requests
      if (requests.length && round >= 20) {
        throw new StoreBusyError('items could not be deleted (throttled)')
      }
      if (requests.length) await sleep(Math.min(1000, 25 * 2 ** round))
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// --- a transaction ------------------------------------------------------------------------------

export type Primitive = string | number | boolean | null

// Actions of one transaction (DynamoDB's limit), and its size (4 MB, with a margin).
export const MAX_ACTIONS = 100
export const MAX_TRANSACTION_BYTES = 3_500_000

// The transaction cannot be sent: it is larger than DynamoDB takes. Not a busy store - running it
// again would build the same one.
export class TransactionTooLargeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransactionTooLargeError'
  }
}

interface ISeen {
  // null: no such item.
  data: Data | null
  v: number | undefined
  // Read by key (its version is checked at the commit) - or only listed by `where`.
  got: boolean
}

export class Uow {
  readonly db: IDb
  // The item every transaction of this kind writes (a session's own): see `transact`.
  readonly lock: IRef | undefined
  private readonly seen = new Map<string, ISeen>()
  private readonly writes = new Map<string, { ref: IRef; data: Data | null }>()
  // Run once the transaction committed (housekeeping: parts nothing names any more), best effort.
  readonly afterCommit: (() => Promise<unknown>)[] = []

  constructor(db: IDb, lock?: IRef) {
    this.db = db
    this.lock = lock
  }

  async get<T = Data>(ref: IRef): Promise<T | undefined> {
    const path = pathOf(ref)
    const known = this.seen.get(path)
    // Read, written or listed (under the lock) by this transaction already.
    if (known) {
      return (known.data ?? undefined) as T | undefined
    }
    const out = await this.db.client.send(
      new GetItemCommand({ TableName: this.db.table, Key: keyOf(ref), ConsistentRead: true }),
    )
    const read = readOf(out.Item)
    this.seen.set(path, { data: read?.data ?? null, v: read?.v, got: true })
    return read?.data as T | undefined
  }

  set(ref: IRef, value: object): void {
    const data = value as Data
    const path = pathOf(ref)
    const known = this.seen.get(path)
    // Never read: a write that asks nothing of what is there (an id nobody else can have made).
    this.seen.set(path, { data, v: known?.v, got: known?.got ?? false })
    this.writes.set(path, { ref, data })
  }

  delete(ref: IRef): void {
    const path = pathOf(ref)
    const known = this.seen.get(path)
    this.seen.set(path, { data: null, v: known?.v, got: known?.got ?? false })
    this.writes.set(path, { ref, data: null })
  }

  // The items of a collection whose fields equal `where` - as this transaction sees them: what it
  // wrote itself counts (and what it deleted does not). What it only lists carries no condition of
  // its own at the commit: a collection is listed inside a transaction only under a LOCK (a
  // session's transition lists the session's parked items and children), and whoever adds to or
  // takes from that collection writes the lock too.
  async where<T = Data>(coll: IColl, where: Record<string, Primitive> = {}): Promise<IFound<T>[]> {
    if (!this.lock) {
      throw new Error('a transaction lists a collection only under a lock')
    }
    const out = new Map<string, IFound<T>>()
    const matches = (data: Data): boolean =>
      Object.entries(where).every(([field, value]) => data[field] === value)
    for (const item of await queryRaw(this.db, coll, {})) {
      const ref = { pk: item.pk!.S!, sk: item.sk!.S! }
      const path = pathOf(ref)
      const read = readOf(item)!
      if (!this.seen.has(path)) {
        this.seen.set(path, { data: read.data, v: read.v, got: false })
      }
      if (matches(read.data)) out.set(path, { ref, data: read.data as T })
    }
    for (const [path, w] of this.writes) {
      if (w.ref.pk !== coll.pk || !w.ref.sk.startsWith(coll.prefix)) continue
      if (w.data && matches(w.data)) {
        out.set(path, { ref: w.ref, data: w.data as T })
      } else {
        out.delete(path)
      }
    }
    return [...out.values()].sort((a, b) =>
      a.ref.sk < b.ref.sk ? -1 : a.ref.sk > b.ref.sk ? 1 : 0,
    )
  }

  get size(): number {
    return this.writes.size
  }

  wrote(ref: IRef): boolean {
    return this.writes.has(pathOf(ref))
  }

  // The version the transaction saw of an item it read by key (undefined: none, or not read).
  versionOf(ref: IRef): number | undefined {
    return this.seen.get(pathOf(ref))?.v
  }

  // The commit's actions: every write on the condition that its item is still the version this
  // transaction saw (or still absent), and - unless the lock is among the writes, which says the
  // same for everything under it - a check of every item it only read.
  actions(): TransactWriteItem[] {
    const table = this.db.table
    const out: TransactWriteItem[] = []
    type Condition = {
      ConditionExpression?: string
      ExpressionAttributeNames?: Record<string, string>
      ExpressionAttributeValues?: Item
    }
    const still = (s: ISeen | undefined): Condition => {
      if (s?.v !== undefined) {
        return {
          ConditionExpression: '#v = :v',
          ExpressionAttributeNames: { '#v': '_v' },
          ExpressionAttributeValues: { ':v': { N: String(s.v) } },
        }
      }
      if (s?.got) {
        return {
          ConditionExpression: 'attribute_not_exists(#pk)',
          ExpressionAttributeNames: { '#pk': 'pk' },
        }
      }
      // Written without a read (see `set`): no condition.
      return {}
    }
    for (const [path, w] of this.writes) {
      const s = this.seen.get(path)
      if (w.data === null) {
        // Nothing there to delete.
        if (s?.got && s.v === undefined) continue
        out.push({ Delete: { TableName: table, Key: keyOf(w.ref), ...still(s) } })
      } else {
        out.push({
          Put: { TableName: table, Item: itemOf(w.ref, w.data, (s?.v ?? 0) + 1), ...still(s) },
        })
      }
    }
    const locked = this.lock !== undefined && this.writes.has(pathOf(this.lock))
    if (!locked) {
      for (const [path, s] of this.seen) {
        if (!s.got || this.writes.has(path)) continue
        const [pk, sk] = [path.slice(0, path.indexOf('|')), path.slice(path.indexOf('|') + 1)]
        const cond = still(s)
        out.push({
          ConditionCheck: {
            TableName: table,
            Key: keyOf({ pk, sk }),
            ConditionExpression: cond.ConditionExpression!,
            ...(cond.ExpressionAttributeNames
              ? { ExpressionAttributeNames: cond.ExpressionAttributeNames }
              : {}),
            ...(cond.ExpressionAttributeValues
              ? { ExpressionAttributeValues: cond.ExpressionAttributeValues }
              : {}),
          },
        })
      }
    }
    return out
  }
}

// A rough size of an action (the item's attribute values; names and overhead rounded up).
const bytesOf = (action: TransactWriteItem): number =>
  Buffer.byteLength(JSON.stringify(action.Put?.Item ?? action.Delete?.Key ?? {}), 'utf8')

// How often a transaction is run again when another writer got in its way, before it fails.
export const TRANSACTION_ATTEMPTS = 10
// How often ONE commit is sent again when its answer never came. The same request under the same
// idempotency token: DynamoDB applies it once (the token is good for ten minutes) and answers the
// repeat as it answered - or would have answered - the first.
export const COMMIT_SENDS = 4

const CONFLICT_CODES = new Set(['ConditionalCheckFailed', 'TransactionConflict'])
const THROTTLE_CODES = new Set(['ThrottlingError', 'ProvisionedThroughputExceeded'])

type CommitResult = 'committed' | 'conflict'

const commit = async (db: IDb, actions: TransactWriteItem[]): Promise<CommitResult> => {
  if (actions.length > MAX_ACTIONS) {
    throw new TransactionTooLargeError(
      `a transaction of ${actions.length} actions (at most ${MAX_ACTIONS})`,
    )
  }
  const bytes = actions.reduce((n, a) => n + bytesOf(a), 0)
  if (bytes > MAX_TRANSACTION_BYTES) {
    throw new TransactionTooLargeError(
      `a transaction of ${bytes} bytes (at most ${MAX_TRANSACTION_BYTES})`,
    )
  }
  // One token for this commit, whatever is sent again: the SDK's own retries and ours below.
  const token = crypto.randomUUID()
  for (let send = 1; ; send++) {
    try {
      await db.client.send(
        new TransactWriteItemsCommand({ TransactItems: actions, ClientRequestToken: token }),
      )
      return 'committed'
    } catch (err) {
      const e = err as { name?: string; CancellationReasons?: { Code?: string }[] }
      if (e.name === 'TransactionCanceledException') {
        const codes = (e.CancellationReasons ?? []).map((r) => r.Code ?? 'None')
        if (codes.some((c) => CONFLICT_CODES.has(c))) return 'conflict'
        if (codes.some((c) => THROTTLE_CODES.has(c))) {
          throw new StoreBusyError('a transaction was throttled', err)
        }
        throw err
      }
      // Sent with this token a moment ago and still being applied: ask again.
      if (!isTransient(err)) throw err
      if (send >= COMMIT_SENDS) {
        // Nobody here knows whether it is in. The caller must not assume either.
        throw new StoreBusyError('a transaction got no answer: it may or may not be applied', err)
      }
      await sleep(50 * 2 ** send)
    }
  }
}

export interface ITransactOptions {
  // Nothing is written: the reads are one view of the lock's item and what hangs from it.
  readOnly?: boolean
  // The item every writing transaction of this kind writes (a session's own item, for its
  // transitions). With it: a transaction that writes anything writes the lock too (its version
  // moves), so of two that read the same state one commits and the other runs again - and what
  // they only read or listed under it needs no condition of its own.
  lock?: IRef
}

// One transaction: everything `fn` writes commits together, or nothing does. `fn` runs again when
// another writer got in the way (what it read is not what is there any more): it must decide from
// what it reads in THAT run, nothing kept from the run before - and nothing a run wrote ahead (blob
// parts) is ever deleted because "the run did not commit": parts nothing names are collected by
// age (`collectParts`). A commit whose answer never came is sent again as it was, under its
// token - `fn` is not run again for it; if the answer still does not come, StoreBusyError, and the
// write may be in: whoever tries the whole call again must recognise its own write (a snapshot's
// `w` mark, a journal entry that is "the same entry", an outcome applied once per phase).
export const transact = async <T>(
  db: IDb,
  fn: (u: Uow) => Promise<T>,
  o: ITransactOptions = {},
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    const u = new Uow(db, o.lock)
    const value = await fn(u)
    if (o.readOnly) {
      if (u.size) throw new Error('a read-only transaction wrote')
      // One view: the lock did not move while the rest was read.
      if (o.lock && u.versionOf(o.lock) !== (await versionOf(db, o.lock))) {
        if (attempt >= TRANSACTION_ATTEMPTS) {
          throw new StoreBusyError('the session kept changing under a read')
        }
        continue
      }
      return value
    }
    if (o.lock && u.size && !u.wrote(o.lock)) {
      // The lock's version moves with every transaction under it.
      const held = await u.get(o.lock)
      if (held) u.set(o.lock, held)
    }
    const actions = u.actions()
    if (!u.size) {
      // Nothing to write: what it read is its answer (one item, or a view under the lock).
      return value
    }
    if ((await commit(db, actions)) === 'committed') {
      for (const job of u.afterCommit) {
        await job().catch(() => {})
      }
      return value
    }
    if (attempt >= TRANSACTION_ATTEMPTS) {
      throw new StoreBusyError('writers kept getting in the way of a transaction')
    }
    // Another writer got there first: again, on what it left - after a wait that grows, with
    // jitter (two that collided do not collide again at the same instant).
    await sleep(Math.min(1000, 10 * 2 ** attempt) * (0.5 + Math.random()))
  }
}

const versionOf = async (db: IDb, ref: IRef): Promise<number | undefined> => {
  const out = await db.client.send(
    new GetItemCommand({
      TableName: db.table,
      Key: keyOf(ref),
      ConsistentRead: true,
      ProjectionExpression: '#v',
      ExpressionAttributeNames: { '#v': '_v' },
    }),
  )
  return out.Item ? Number(out.Item._v?.N ?? 0) : undefined
}

// --- blobs: values that may outgrow an item ------------------------------------------------------

// Characters of a part. A character is at most 3 bytes in UTF-8 (a surrogate pair: 4 bytes for 2),
// so a part is under 360 kB - an item holds 400 KB.
export const PART_CHARS = 120_000
// A text this short lives in its owner's item (under 180 kB beside the owner's own fields); a
// longer one goes to parts, however many - one included - so that no item and no transaction
// carries it.
export const INLINE_CHARS = 60_000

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

// A stored text: in its item, or - longer - in parts beside it, named by version.
export type Stored = { text: string } | { v: string; n: number }

const partRefs = (owner: IRef, v: string, n: number): IRef[] =>
  Array.from({ length: n }, (_, i) => docOf(partsOf(owner), `${v}.${i}`))

export interface ISizes {
  inline?: number
  part?: number
}

// Store `text` for `owner`: the fields to put in the owner's item. Parts (if any) are written NOW,
// outside any transaction, under a fresh version nobody reads until the owner's item names it.
export const storeText = async (
  db: IDb,
  owner: IRef,
  text: string,
  sizes: ISizes = {},
): Promise<{ stored: Stored; refs: IRef[] }> => {
  if (text.length <= (sizes.inline ?? INLINE_CHARS)) {
    return { stored: { text }, refs: [] }
  }
  const parts = splitText(text, sizes.part ?? PART_CHARS)
  const v = crypto.randomUUID()
  const refs = partRefs(owner, v, parts.length)
  const at = Date.now()
  // A few at a time: each is a write of its own (an item of up to 360 kB).
  for (let i = 0; i < parts.length; i += 4) {
    await Promise.all(
      parts.slice(i, i + 4).map((text, j) => putItem(db, refs[i + j]!, { text, at })),
    )
  }
  return { stored: { v, n: parts.length }, refs }
}

export class LostPartError extends Error {
  constructor(path: string) {
    super(`a stored value of ${path} lost a part`)
    this.name = 'LostPartError'
  }
}

export const loadText = async (
  db: IDb,
  owner: IRef,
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
  const parts = await getItems<{ text: string }>(db, partRefs(owner, stored.v, stored.n))
  if (parts.some((p) => !p)) {
    throw new LostPartError(pathOf(owner))
  }
  return parts.map((p) => p!.text).join('')
}

// The version of parts an item names: its own (`v`: a blob, a journal entry) or its snapshot's
// (`snap.v`: a run).
const namedVersion = (data: Data | undefined): string | undefined => {
  const d = data as { v?: unknown; snap?: { v?: unknown } | null } | undefined
  if (typeof d?.v === 'string') return d.v
  return typeof d?.snap?.v === 'string' ? d.snap.v : undefined
}

// How long parts nothing names are kept. A reader may hold the pointer of the value BEFORE the one
// stored now (it read the owner's item a moment ago, outside a transaction), and a writer may have
// written parts its transaction has not named yet: both are over long before this (a transaction
// with all its retries lives seconds; a commit's token ten minutes). By the clocks of the
// processes that write and collect - which differ by far less.
export const PARTS_GRACE_MS = 900_000

// Delete the parts of `owner` that its item does not name and that are older than the grace. The
// only place parts are deleted while their session lives (retention deletes the rest). Safe at any
// time, from any process: a version is random, so parts no item names now and that no transaction
// can still be about to name are never named again.
export const collectParts = async (
  db: IDb,
  owner: IRef,
  graceMs = PARTS_GRACE_MS,
  now: () => number = Date.now,
): Promise<number> => {
  const coll = partsOf(owner)
  const [doc, parts] = await Promise.all([
    getItem(db, owner),
    query<{ at?: number }>(db, coll, { fields: ['at'] }),
  ])
  const named = namedVersion(doc)
  const before = now() - graceMs
  const stale = parts
    .filter((p) => {
      const id = idOf(coll, p.ref)
      const version = id.slice(0, id.lastIndexOf('.'))
      return version !== named && (p.data.at ?? 0) <= before
    })
    .map((p) => p.ref)
  await deleteItems(db, stale)
  return stale.length
}

// After a commit: collect the owner's parts, at most once a while per owner in this process (each
// collection lists the owner's parts; a run that writes a large snapshot per step would list them
// at every step). What is left when the writes stop - at most the parts of the grace's last
// minutes - goes with the session (retention).
export const PARTS_COLLECT_EVERY_MS = 60_000
const collectedAt = new Map<string, number>()

export const collectSoon = async (db: IDb, owner: IRef): Promise<void> => {
  const now = Date.now()
  const path = pathOf(owner)
  const last = collectedAt.get(path)
  if (last !== undefined && now - last < PARTS_COLLECT_EVERY_MS) return
  if (collectedAt.size >= 2000) collectedAt.clear()
  collectedAt.set(path, now)
  await collectParts(db, owner)
}

// Parts written ahead for a write that was REFUSED (its transaction is over and said no): deleted -
// unless the owner's item names them after all (a commit whose answer was lost went through, and
// the call made again saw the write as somebody else's). The item is read AGAIN for this, now:
// never decided from what the refused transaction saw.
export const discardUnnamed = async (
  db: IDb,
  owner: IRef,
  stored: Stored,
  refs: IRef[],
): Promise<boolean> => {
  if (!refs.length || !('v' in stored)) return false
  if (namedVersion(await getItem(db, owner)) === stored.v) return false
  await deleteItems(db, refs)
  return true
}

// A blob in a transaction. The parts of the value before stay for a while (`collectParts`): a
// reader that took the pointer a moment ago still finds them.
export const putBlob = async (
  u: Uow,
  ref: IRef,
  value: unknown,
  sizes: ISizes = {},
): Promise<void> => {
  const old = await u.get<Partial<{ v: string; n: number }>>(ref)
  const { stored } = await storeText(u.db, ref, JSON.stringify(value), sizes)
  u.set(ref, stored)
  if (typeof old?.v === 'string' || 'v' in stored) {
    u.afterCommit.push(() => collectSoon(u.db, ref))
  }
}

export const getBlob = async <T>(u: Uow, ref: IRef): Promise<T | undefined> => {
  const text = await loadText(u.db, ref, await u.get(ref))
  return text === undefined ? undefined : (JSON.parse(text) as T)
}

// A stored text read outside a transaction: the owner's pointer, then its parts. Parts outlive
// their pointer by PARTS_GRACE_MS, so a part can be missing only for a reader that slow: it reads
// the pointer again, once.
export const readStored = async (
  db: IDb,
  owner: IRef,
  pick: (data: Data) => Partial<{ text: string; v: string; n: number }> | undefined = (d) => d,
): Promise<string | undefined> => {
  for (let attempt = 0; ; attempt++) {
    const data = await getItem(db, owner)
    if (!data) return undefined
    try {
      return await loadText(db, owner, pick(data))
    } catch (err) {
      if (!(err instanceof LostPartError) || attempt >= 1) throw err
    }
  }
}

// A blob outside a transaction.
export const readBlob = async <T>(db: IDb, ref: IRef): Promise<T | undefined> => {
  const text = await readStored(db, ref)
  return text === undefined ? undefined : (JSON.parse(text) as T)
}

// --- the sweep's index ----------------------------------------------------------------------------

// The index partition of a session: a function of its id.
export const sweepShardOf = (sessionId: string): string => {
  let h = 0
  for (let i = 0; i < sessionId.length; i++) h = (h * 31 + sessionId.charCodeAt(i)) >>> 0
  return `sweep#${h % SWEEP_SHARDS}`
}

// The sessions whose `due` (the earliest time something of theirs is due) is not after `before`.
// Eventually consistent, as every read of a global index is: a session that became due a moment
// ago is found by the next sweep.
//
// One page of the sessions of one index partition that have something due by `before`, oldest
// first, and where the next page starts (undefined: none). The sweep reads on past a page whose
// sessions it could not serve (`Swarm.sweep`): a session that keeps failing never hides the
// ones after it.
export const dueSessionsPage = async (
  db: IDb,
  before: number,
  shard: number,
  limit: number,
  start?: Item,
): Promise<{ ids: string[]; next?: Item }> => {
  const res = await db.client.send(
    new QueryCommand({
      TableName: db.table,
      IndexName: db.sweepIndex,
      KeyConditionExpression: '#s = :s AND #d <= :d',
      ExpressionAttributeNames: { '#s': 'sweep', '#d': 'due' },
      ExpressionAttributeValues: { ':s': { S: `sweep#${shard}` }, ':d': { N: String(before) } },
      Limit: limit,
      ...(start ? { ExclusiveStartKey: start } : {}),
    }),
  )
  const ids: string[] = []
  for (const item of res.Items ?? []) {
    const pk = item.pk?.S
    if (pk?.startsWith('s#')) ids.push(pk.slice(2))
  }
  return { ids, ...(res.LastEvaluatedKey ? { next: res.LastEvaluatedKey } : {}) }
}

// The first page of every partition.
export const dueSessions = async (db: IDb, before: number, limit: number): Promise<string[]> => {
  const out: string[] = []
  for (let shard = 0; shard < SWEEP_SHARDS; shard++) {
    out.push(...(await dueSessionsPage(db, before, shard, limit)).ids)
  }
  return out
}

// --- the client -----------------------------------------------------------------------------------

export interface IDynamoConfig {
  region: string
  table: string
  // LOCAL ONLY: DynamoDB Local's address. Then the credentials are fixed fakes - never the
  // machine's own (config.ts refuses an endpoint outside SWARM_LOCAL).
  endpoint?: string
}

// A client for this process. On AWS the credentials are the role's (Lambda's execution role, the
// ECS task role), found by the SDK; nothing here names a key.
export const createDynamo = (cfg: IDynamoConfig): IDb => ({
  client: new DynamoDBClient({
    region: cfg.region,
    ...(cfg.endpoint
      ? {
          endpoint: cfg.endpoint,
          credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
        }
      : {}),
    // The SDK retries a throttled or unanswered request itself (a transaction under its token).
    maxAttempts: 4,
  }),
  table: cfg.table,
  sweepIndex: SWEEP_INDEX,
})
