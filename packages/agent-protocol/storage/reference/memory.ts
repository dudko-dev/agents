// The reference implementation of the storage ports: everything in memory, a transaction a copy of
// the state that replaces it on commit. Not a product - the definition the shared scenarios are
// written against, and the thing a real backend's adapter is compared with. It keeps the model's
// rows in the shape `conformance.dump` shows them, so a dump is a read of the state.
//
// `faults` makes a deliberately WRONG variant (a mutant): each flag breaks one rule of the
// contract, and tests/mutants.test.ts requires some scenario to catch every one. A scenario that
// no mutant can fail checks nothing.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  BLOB_GRACE_MS,
  DEFAULT_OWNER,
  INLINE_MAX_BYTES,
  PAGE_DEFAULT,
  PAGE_MAX,
  SCHEMA_VERSION,
  StorageError,
  compareCodePoints,
  legacyId,
  refId,
  type IStorageBackend,
  type INotice,
} from '../src/contract.ts'
import { createStorageContract, type IStorageContract } from '../src/validate.ts'
import {
  mergeChat,
  placeOrds,
  type IChatRecord,
  type IStoredChat,
  type MergeFault,
} from './merge.ts'

// A row exactly as the dump shows it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
type Args = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export type MemoryFault =
  | 'noRevive'
  | 'ignoreGrace'
  | 'graceInclusive'
  | 'graceFromCreated'
  | 'noTouchOnBegin'
  | 'noTouchOnPutPart'
  | 'noTouchOnCommit'
  | 'noTouchOnPut'
  | 'noTouchOnRelease'
  | 'renameBumpsContent'
  | 'renameTombstone'
  | 'offsetCursor'
  | 'cursorIgnoresArgs'
  | 'cursorIgnoresOwner'
  | 'cursorIgnoresOp'
  | 'nonAtomic'
  | 'keepRefOnReplace'
  | 'vectorsIgnoreModel'
  | 'forgetKeepsModel'
  | 'forgetKeepsVectors'
  | 'getIgnoresModel'
  | 'utf16Order'
  | 'globalSeq'
  | 'collectKeepsIncomplete'
  | 'collectIgnoresRefs'
  | 'commitSkipsHash'
  | 'commitSkipsSize'
  | 'commitSkipsGap'
  | 'failedCommitDropsParts'
  | 'deleteKeepsRefs'
  | 'seqOnNoop'
  // The rules of saving a chat (merge.ts) and what `messages.saveChat` writes.
  | MergeFault
  | 'saveRewritesUnchanged'
  | 'saveKeepsDropped'
  | 'saveKeepsRefsOfDropped'
  | 'saveHeaderAlways'
  | 'saveSkipsBlobCheck'
  | 'saveDropsLegacyKey'
  // What `messages.patchChat` must not do, and the header's count.
  | 'patchIgnoresSince'
  | 'patchAfterUnchecked'
  | 'patchKeepsRemoved'
  | 'patchKeepsRefsOfRemoved'
  | 'patchRewritesUnchanged'
  | 'countsDeletedMessages'
  | 'contentAtOverwrites'
  | 'refusedStillWorks'
  | 'putDropsLegacyKey'
  | 'listIgnoresSession'
  | 'toOrdInclusive'
  // What a tombstone keeps: one table's delete leaving what was there, or taking the key's old
  // spelling too, and what the scrub of old tombstones must not do.
  | `keepsTombstone:${SyncedTable}`
  | 'tombstoneDropsLegacyKey'
  | 'scrubTouchesLive'
  | 'scrubStamps'
  | 'scrubOneOwner'
  | 'scrubIgnoresLimit'
  | 'scrubStopsAtTable'
  // The session of a deleted chat: what its delete and the scrub must take, and must not.
  | 'chatDeleteKeepsSession'
  | 'chatDeleteTakesLongerIds'
  | 'chatDeleteTakesEveryOwner'
  | 'noopDeleteTakesSession'
  | 'scrubKeepsSessions'
  | 'scrubTakesSessionOfNoChat'
  | 'scrubTakesSessionOfLiveChat'
  | 'scrubJudgesByAnyOwner'

export interface IMemoryOptions {
  faults?: MemoryFault[]
}

const TABLES = [
  'chats',
  'messages',
  'session_messages',
  'runs',
  'run_journal',
  'files',
  'blobs',
  'blob_parts',
  'blob_refs',
  'skills',
  'lessons',
  'memory_facts',
  'kv',
  'search_docs',
  'search_chunks',
  'vectors',
  'owner_state',
  'import_state',
] as const
type Table = (typeof TABLES)[number]

interface IState {
  tables: Record<Table, Map<string, Row>>
  meta: Map<string, string>
}

const emptyState = (): IState => ({
  tables: Object.fromEntries(TABLES.map((t) => [t, new Map()])) as unknown as IState['tables'],
  meta: new Map([['schema_version', String(SCHEMA_VERSION)]]),
})

const SEP = '\u0000'
const k = (...parts: (string | number)[]): string => parts.join(SEP)

// The primary key of each table, in order (what a dump sorts by).
const PK: Record<Table, string[]> = {
  chats: ['ownerId', 'id'],
  messages: ['ownerId', 'chatId', 'msgId'],
  session_messages: ['ownerId', 'sessionId', 'seq'],
  runs: ['ownerId', 'runId'],
  run_journal: ['ownerId', 'runId', 'entryId'],
  files: ['ownerId', 'ns', 'path'],
  blobs: ['ownerId', 'sha256'],
  blob_parts: ['ownerId', 'sha256', 'idx'],
  blob_refs: ['ownerId', 'sha256', 'refKind', 'refId'],
  skills: ['ownerId', 'id'],
  lessons: ['ownerId', 'id'],
  memory_facts: ['ownerId', 'id'],
  kv: ['ownerId', 'ns', 'key'],
  search_docs: ['ownerId', 'key'],
  search_chunks: ['ownerId', 'doc', 'n'],
  vectors: ['ownerId', 'model', 'textHash'],
  owner_state: ['ownerId'],
  import_state: ['store'],
}

// The tables whose rows carry the shared sync fields (deletedAt), in the order the scrub of old
// tombstones walks them.
const SYNCED = [
  'chats',
  'messages',
  'runs',
  'files',
  'skills',
  'lessons',
  'memory_facts',
  'kv',
] as const satisfies readonly Table[]
type SyncedTable = (typeof SYNCED)[number]

// What a tombstone holds in every column that is not its key (`legacyKey` with it), `changeSeq`,
// `updatedAt` or `deletedAt`. Written here a second time on purpose: the runner holds a dump to the
// `x-tombstone` of spec/model.schema.json, and this list is what has to agree with it.
const RECORD_BLANK: Row = { json: null }
const BLANK: Record<SyncedTable, Row> = {
  chats: { title: '', createdAt: 0, contentAt: 0, usage: null, source: null },
  messages: { ord: 0, json: null },
  runs: { sessionId: null, status: '', resumable: false, snapshot: null },
  files: { size: 0, mime: null, encoding: 'utf8', sha256: null, inline: '' },
  skills: RECORD_BLANK,
  lessons: RECORD_BLANK,
  memory_facts: RECORD_BLANK,
  kv: RECORD_BLANK,
}

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const unb64 = (s: string, what: string): Uint8Array => {
  if (!BASE64.test(s)) throw new StorageError('invalid_argument', `${what} is not base64`)
  return new Uint8Array(Buffer.from(s, 'base64'))
}
const concat = (chunks: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

type Dir = 1 | -1

export const createMemoryBackend = (o: IMemoryOptions = {}): IStorageBackend => {
  const faults = new Set<MemoryFault>(o.faults ?? [])
  const contract: IStorageContract = createStorageContract()
  const cmpStr = (a: string, b: string): number =>
    faults.has('utf16Order') ? (a < b ? -1 : a > b ? 1 : 0) : compareCodePoints(a, b)
  const cmpKey = (a: (string | number)[], b: (string | number)[], dirs: Dir[]): number => {
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i]!
      const y = b[i]!
      const c =
        typeof x === 'number' && typeof y === 'number' ? x - y : cmpStr(String(x), String(y))
      if (c !== 0) return c * (dirs[i] ?? 1)
    }
    return 0
  }

  let state = emptyState()
  let clock = 0
  let crashArm: number | undefined
  let globalSeq = 0
  const notices: INotice[] = []

  // ---- transactions

  class Tx {
    s: IState
    writes = 0
    fired = false
    pending: INotice[] = []
    crashAt: number | undefined
    constructor(s: IState, crashAt: number | undefined) {
      this.s = s
      this.crashAt = crashAt
    }
    // A row is about to be written: the armed crash fires here.
    tick(): void {
      if (this.crashAt !== undefined && this.writes === this.crashAt) {
        this.fired = true
        throw new StorageError('crashed', `simulated crash before row ${this.writes + 1}`)
      }
      this.writes += 1
    }
    put(table: Table, key: string, row: Row): void {
      this.tick()
      this.s.tables[table].set(key, row)
    }
    del(table: Table, key: string): void {
      this.tick()
      this.s.tables[table].delete(key)
    }
    notice(n: INotice): void {
      this.pending.push(n)
    }
  }

  const ownerOf = (a: Args): string => (typeof a.owner === 'string' ? a.owner : DEFAULT_OWNER)

  // The owner's next change_seq.
  const nextSeq = (tx: Tx, owner: string): number => {
    const row = tx.s.tables.owner_state.get(owner) ?? {
      ownerId: owner,
      changeSeq: 0,
      vectorsModel: null,
    }
    if (faults.has('globalSeq')) {
      globalSeq += 1
      row.changeSeq = globalSeq
    } else {
      row.changeSeq += 1
    }
    tx.s.tables.owner_state.set(owner, row)
    return row.changeSeq
  }

  const stamp = (tx: Tx, owner: string): { changeSeq: number; updatedAt: number } => ({
    changeSeq: nextSeq(tx, owner),
    updatedAt: clock,
  })

  const rowsOf = (
    s: IState,
    table: Table,
    owner: string,
    pred: (r: Row) => boolean = () => true,
  ): Row[] => [...s.tables[table].values()].filter((r) => r.ownerId === owner && pred(r))

  const live = (r: Row | undefined): r is Row => r !== undefined && r.deletedAt === null

  // ---- paging

  // What a cursor is bound to: the operation, the owner and every argument but the page's own
  // (`limit`, `cursor`) - the chat, the namespace, the prefix, `fromOrd`... A cursor used with
  // other arguments is not the place it names.
  const bindingOf = (op: string, a: Args): string => {
    const rest: Record<string, unknown> = {}
    for (const key of Object.keys(a).sort()) {
      if (key !== 'limit' && key !== 'cursor' && key !== 'owner') rest[key] = a[key]
    }
    const bound = [
      faults.has('cursorIgnoresOp') ? '' : op,
      faults.has('cursorIgnoresOwner') ? '' : ownerOf(a),
      faults.has('cursorIgnoresArgs') ? {} : rest,
    ]
    return createHash('sha256').update(JSON.stringify(bound)).digest('hex').slice(0, 16)
  }

  const encodeCursor = (op: string, bind: string, key: (string | number)[]): string =>
    Buffer.from(JSON.stringify([op, bind, ...key])).toString('base64url')

  const decodeCursor = (
    op: string,
    bind: string,
    types: string,
    cursor: string,
  ): (string | number)[] => {
    let v: unknown
    try {
      v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
      throw new StorageError('invalid_cursor', 'the cursor is not one this operation gave')
    }
    const ok =
      Array.isArray(v) &&
      (faults.has('cursorIgnoresOp') || v[0] === op) &&
      v[1] === bind &&
      v.length === types.length + 2 &&
      types
        .split('')
        .every((t, i) =>
          t === 'n'
            ? typeof v[i + 2] === 'number' && Number.isFinite(v[i + 2])
            : typeof v[i + 2] === 'string',
        )
    if (!ok) throw new StorageError('invalid_cursor', 'the cursor is not one these arguments gave')
    return (v as unknown[]).slice(2) as (string | number)[]
  }

  const page = <T>(
    op: string,
    items: T[],
    spec: { types: string; dirs?: Dir[]; key: (t: T) => (string | number)[] },
    a: Args,
  ): { items: T[]; next?: string } => {
    const dirs = spec.dirs ?? spec.types.split('').map((): Dir => 1)
    const limit = a.limit ?? PAGE_DEFAULT
    if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) {
      throw new StorageError('invalid_argument', `limit must be 1..${PAGE_MAX}`)
    }
    const bind = bindingOf(op, a)
    let sorted = items
      .map((t) => ({ t, key: spec.key(t) }))
      .sort((x, y) => cmpKey(x.key, y.key, dirs))
    if (faults.has('offsetCursor')) {
      let from = 0
      if (typeof a.cursor === 'string') from = decodeCursor(op, bind, 'n', a.cursor)[0] as number
      const rest = sorted.slice(from)
      const out = rest.slice(0, limit)
      return {
        items: out.map((x) => x.t),
        ...(rest.length > limit ? { next: encodeCursor(op, bind, [from + limit]) } : {}),
      }
    }
    if (typeof a.cursor === 'string') {
      const after = decodeCursor(op, bind, spec.types, a.cursor)
      sorted = sorted.filter((x) => cmpKey(x.key, after, dirs) > 0)
    }
    const out = sorted.slice(0, limit)
    return {
      items: out.map((x) => x.t),
      ...(sorted.length > limit ? { next: encodeCursor(op, bind, out[out.length - 1]!.key) } : {}),
    }
  }

  // ---- the shapes operations answer with

  const chatHeader = (tx: Tx, r: Row): Row => ({
    id: r.id,
    title: r.title,
    createdAt: r.createdAt,
    contentAt: r.contentAt,
    usage: r.usage,
    source: r.source,
    legacyKey: r.legacyKey,
    changeSeq: r.changeSeq,
    updatedAt: r.updatedAt,
    messageCount: rowsOf(
      tx.s,
      'messages',
      r.ownerId,
      (m) => m.chatId === r.id && (faults.has('countsDeletedMessages') || live(m)),
    ).length,
  })
  const fileHeader = (r: Row): Row => ({
    ns: r.ns,
    path: r.path,
    size: r.size,
    mime: r.mime,
    encoding: r.encoding,
    sha256: r.sha256,
    legacyKey: r.legacyKey,
    changeSeq: r.changeSeq,
    updatedAt: r.updatedAt,
  })

  // A write that names the key the old store had (spec: "Legacy keys") sets it; one that does not
  // leaves what the row has, so a later ordinary write cannot lose the original key.
  const legacyOf = (prev: Row | undefined, a: Args, key: string): string | null => {
    if (typeof a.legacyKey === 'string') {
      // The key given is the encoding of the one kept: anything else is a mistake of the caller.
      if (legacyId(a.legacyKey) !== key) {
        throw new StorageError('invalid_argument', `${key} is not the id of the legacy key given`)
      }
      return a.legacyKey
    }
    return faults.has('putDropsLegacyKey')
      ? null
      : ((prev?.legacyKey as string | null | undefined) ?? null)
  }

  const clone = <T>(v: T): T => structuredClone(v)

  // ---- references to bytes

  const completeBlob = (s: IState, owner: string, sha: string): Row | undefined => {
    const b = s.tables.blobs.get(k(owner, sha))
    return b && b.complete === true ? b : undefined
  }

  // The bytes were used now: the collector's grace counts from the last time.
  const touchBlob = (tx: Tx, owner: string, sha: string): void => {
    const b = tx.s.tables.blobs.get(k(owner, sha))
    if (b) tx.put('blobs', k(owner, sha), { ...b, lastTouched: Math.max(b.lastTouched, clock) })
  }

  // Make `holder`'s references exactly `want` (sha256 names); each must be a complete blob.
  const setRefs = (
    tx: Tx,
    owner: string,
    kind: 'file' | 'message',
    holder: string,
    want: string[],
    check = true,
  ): void => {
    for (const sha of check ? want : []) {
      if (!completeBlob(tx.s, owner, sha))
        throw new StorageError('blob_missing', `no complete blob ${sha}`)
    }
    const have = rowsOf(tx.s, 'blob_refs', owner, (r) => r.refKind === kind && r.refId === holder)
    for (const r of have) {
      if (!want.includes(r.sha256) && !faults.has('keepRefOnReplace')) {
        tx.del('blob_refs', k(owner, r.sha256, kind, holder))
        if (!faults.has('noTouchOnRelease')) touchBlob(tx, owner, r.sha256)
      }
    }
    for (const sha of want) {
      if (!have.some((r) => r.sha256 === sha)) {
        tx.put('blob_refs', k(owner, sha, kind, holder), {
          ownerId: owner,
          sha256: sha,
          refKind: kind,
          refId: holder,
        })
      }
    }
  }

  const dropRefs = (tx: Tx, owner: string, kind: 'file' | 'message', holder: string): void => {
    if (faults.has('deleteKeepsRefs')) return
    for (const r of rowsOf(
      tx.s,
      'blob_refs',
      owner,
      (x) => x.refKind === kind && x.refId === holder,
    )) {
      tx.del('blob_refs', k(owner, r.sha256, kind, holder))
      if (!faults.has('noTouchOnRelease')) touchBlob(tx, owner, r.sha256)
    }
  }

  // The one way a row is blanked: it must be a tombstone already.
  const blanked = (table: SyncedTable, row: Row): Row => ({ ...row, ...BLANK[table] })

  // The mark and the blanking are one write: what was deleted is not there after the call.
  const tombstone = (tx: Tx, table: SyncedTable, key: string, row: Row, owner: string): void => {
    const dead = { ...row, ...stamp(tx, owner), deletedAt: clock }
    const kept = faults.has(`keepsTombstone:${table}`) ? dead : blanked(table, dead)
    tx.put(table, key, faults.has('tombstoneDropsLegacyKey') ? { ...kept, legacyKey: null } : kept)
  }

  // A chat's header after its content changed.
  // `contentAt` only moves forward: a window whose clock is behind cannot put a chat back.
  const touchChat = (tx: Tx, owner: string, chat: Row, contentAt: number): void => {
    tx.put('chats', k(owner, chat.id), {
      ...chat,
      contentAt: faults.has('contentAtOverwrites')
        ? contentAt
        : Math.max(chat.contentAt, contentAt),
      ...stamp(tx, owner),
    })
  }

  // ---- the operations. A handler gets the transaction, its arguments and the owner.

  type Handler = (tx: Tx, a: Args, owner: string) => unknown
  const reads: Record<string, Handler> = {}
  const writes: Record<string, Handler> = {}

  // chats
  writes['chats.put'] = (tx, a, owner) => {
    const key = k(owner, a.id)
    const prev = tx.s.tables.chats.get(key)
    const row: Row = {
      ownerId: owner,
      id: a.id,
      title: a.title,
      createdAt: a.createdAt,
      contentAt: a.contentAt,
      usage: a.usage ?? null,
      source: a.source ?? null,
      legacyKey: legacyOf(prev, a, a.id),
      ...stamp(tx, owner),
      deletedAt:
        faults.has('noRevive') && prev !== undefined && prev.deletedAt !== null
          ? prev.deletedAt
          : null,
    }
    tx.put('chats', key, row)
    tx.notice({ kind: 'chats', op: 'put', key: a.id })
    return chatHeader(tx, row)
  }
  reads['chats.get'] = (tx, a, owner) => {
    const r = tx.s.tables.chats.get(k(owner, a.id))
    return live(r) ? chatHeader(tx, r) : null
  }
  reads['chats.list'] = (tx, a, owner) =>
    page(
      'chats.list',
      rowsOf(tx.s, 'chats', owner, live).map((r) => chatHeader(tx, r)),
      { types: 'nns', dirs: [-1, -1, 1], key: (h) => [h.contentAt, h.createdAt, h.id] },
      a,
    )
  writes['chats.rename'] = (tx, a, owner) => {
    const key = k(owner, a.id)
    const prev = tx.s.tables.chats.get(key)
    if (faults.has('renameTombstone') ? prev === undefined : !live(prev)) {
      throw new StorageError('not_found', `no chat ${a.id}`)
    }
    const row = {
      ...prev,
      title: a.title,
      ...(faults.has('renameBumpsContent') ? { contentAt: clock } : {}),
      ...stamp(tx, owner),
    }
    tx.put('chats', key, row)
    tx.notice({ kind: 'chats', op: 'put', key: a.id })
    return chatHeader(tx, row)
  }
  // The session of a chat goes with it: rows that are derived, so they keep no tombstone.
  const dropSessionOf = (tx: Tx, owner: string, chatId: string): void => {
    for (const [key, r] of [...tx.s.tables.session_messages.entries()]) {
      const id = faults.has('chatDeleteTakesLongerIds')
        ? String(r.sessionId).startsWith(chatId)
        : r.sessionId === chatId
      if (id && (r.ownerId === owner || faults.has('chatDeleteTakesEveryOwner'))) {
        tx.del('session_messages', key)
      }
    }
  }
  writes['chats.delete'] = (tx, a, owner) => {
    const key = k(owner, a.id)
    const prev = tx.s.tables.chats.get(key)
    if (!live(prev)) {
      if (faults.has('seqOnNoop')) nextSeq(tx, owner)
      if (faults.has('noopDeleteTakesSession')) dropSessionOf(tx, owner, a.id)
      return { deleted: false }
    }
    const msgs = rowsOf(tx.s, 'messages', owner, (r) => r.chatId === a.id && live(r)).sort((x, y) =>
      cmpStr(x.msgId, y.msgId),
    )
    for (const m of msgs) {
      tombstone(tx, 'messages', k(owner, a.id, m.msgId), m, owner)
      dropRefs(tx, owner, 'message', refId(a.id, m.msgId))
    }
    tombstone(tx, 'chats', key, prev, owner)
    if (!faults.has('chatDeleteKeepsSession')) dropSessionOf(tx, owner, a.id)
    tx.notice({ kind: 'chats', op: 'delete', key: a.id })
    return { deleted: true }
  }

  // messages
  writes['messages.put'] = (tx, a, owner) => {
    const chat = tx.s.tables.chats.get(k(owner, a.chatId))
    if (!live(chat)) throw new StorageError('not_found', `no chat ${a.chatId}`)
    const want: string[] = a.blobRefs ?? []
    for (const sha of want) {
      if (!completeBlob(tx.s, owner, sha))
        throw new StorageError('blob_missing', `no complete blob ${sha}`)
    }
    const key = k(owner, a.chatId, a.msgId)
    const row: Row = {
      ownerId: owner,
      chatId: a.chatId,
      msgId: a.msgId,
      ord: a.ord,
      json: clone(a.json),
      legacyKey: legacyOf(tx.s.tables.messages.get(key), a, a.msgId),
      ...stamp(tx, owner),
      deletedAt: null,
    }
    tx.put('messages', key, row)
    setRefs(tx, owner, 'message', refId(a.chatId, a.msgId), want)
    touchChat(tx, owner, chat, a.contentAt)
    tx.notice({ kind: 'chats', op: 'put', key: a.chatId })
    return { changeSeq: row.changeSeq, updatedAt: row.updatedAt }
  }
  const messageOut = (r: Row): Row => ({
    msgId: r.msgId,
    ord: r.ord,
    json: clone(r.json),
    legacyKey: r.legacyKey,
    changeSeq: r.changeSeq,
    updatedAt: r.updatedAt,
  })
  reads['messages.get'] = (tx, a, owner) => {
    const r = tx.s.tables.messages.get(k(owner, a.chatId, a.msgId))
    return live(r) ? messageOut(r) : null
  }
  reads['messages.list'] = (tx, a, owner) =>
    page(
      'messages.list',
      rowsOf(
        tx.s,
        'messages',
        owner,
        (r) =>
          r.chatId === a.chatId &&
          live(r) &&
          (a.fromOrd === undefined || r.ord >= a.fromOrd) &&
          (a.toOrd === undefined ||
            (faults.has('toOrdInclusive') ? r.ord <= a.toOrd : r.ord < a.toOrd)),
      ).map(messageOut),
      { types: 'ns', key: (m) => [m.ord, m.msgId] },
      a,
    )
  writes['messages.delete'] = (tx, a, owner) => {
    const key = k(owner, a.chatId, a.msgId)
    const prev = tx.s.tables.messages.get(key)
    if (!live(prev)) return { deleted: false }
    tombstone(tx, 'messages', key, prev, owner)
    dropRefs(tx, owner, 'message', refId(a.chatId, a.msgId))
    const chat = tx.s.tables.chats.get(k(owner, a.chatId))
    if (live(chat)) touchChat(tx, owner, chat, a.contentAt)
    tx.notice({ kind: 'chats', op: 'put', key: a.chatId })
    return { deleted: true }
  }

  // The rules of saving a chat that another window may have saved (merge.ts), as rows.
  writes['messages.saveChat'] = (tx, a, owner) => {
    const given: { json: Row; blobRefs?: string[] }[] = a.messages
    const isRemote = (m: Row): boolean => m.remote === true
    const seen = new Set<string>()
    for (const m of given) {
      if (isRemote(m.json)) continue
      if (seen.has(m.json.id)) {
        throw new StorageError('invalid_argument', `two messages have the id ${m.json.id}`)
      }
      seen.add(m.json.id)
    }
    for (const at of a.base?.known ?? []) {
      if (at >= given.length) {
        throw new StorageError('invalid_argument', `base.known: no message at index ${at}`)
      }
    }
    const isObj = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v)
    const chatKey = k(owner, a.id)
    const chatRow = tx.s.tables.chats.get(chatKey)
    const storedChat = live(chatRow) ? chatRow : undefined
    const byOrd = (x: Row, y: Row): number =>
      x.ord < y.ord ? -1 : x.ord > y.ord ? 1 : cmpStr(x.msgId, y.msgId)
    const storedRows = storedChat
      ? rowsOf(tx.s, 'messages', owner, (r) => r.chatId === a.id && live(r)).sort(byOrd)
      : []
    // A stored message is known by its row's `msgId`.
    const asMessage = (r: Row): Row =>
      isObj(r.json)
        ? r.json.id === r.msgId
          ? r.json
          : { ...r.json, id: r.msgId }
        : { id: r.msgId }
    const view: IChatRecord = {
      id: a.id,
      title: a.title,
      createdAt: a.createdAt,
      contentAt: a.contentAt,
      usage: a.usage ?? null,
      source: a.source ?? null,
      messages: given.map((m) => m.json),
    }
    const stored: IStoredChat | null = storedChat
      ? {
          changeSeq: storedChat.changeSeq,
          id: a.id,
          title: storedChat.title,
          createdAt: storedChat.createdAt,
          contentAt: storedChat.contentAt,
          usage: storedChat.usage,
          source: storedChat.source,
          messages: storedRows.map(asMessage),
        }
      : null
    const out = mergeChat({ view, stored, base: a.base ?? null, texts: a.texts ?? null }, faults)

    const final = out.record.messages.map((json, i) => {
      const placed = out.placed[i]!
      return {
        json: json as Row,
        msgId: (json as Row).id as string,
        // The references the window gives: only for a message taken from the view.
        refs: placed.source === 'view' ? (given[placed.index]!.blobRefs ?? []) : undefined,
      }
    })
    if (!faults.has('saveSkipsBlobCheck')) {
      for (const f of final) {
        for (const sha of f.refs ?? []) {
          if (!completeBlob(tx.s, owner, sha))
            throw new StorageError('blob_missing', `no complete blob ${sha}`)
        }
      }
    }

    const liveIds = new Map(storedRows.map((r) => [r.msgId as string, r]))
    const { ords } = placeOrds(
      final.map((f) => liveIds.get(f.msgId)?.ord ?? null),
      faults,
    )

    // Removed (stored, not in the result) first, by id; then the rows that are new or changed, in
    // reading order; the header last.
    const keep = new Set(final.map((f) => f.msgId))
    let wrote = false
    if (!faults.has('saveKeepsDropped')) {
      for (const r of [...storedRows]
        .filter((x) => !keep.has(x.msgId))
        .sort((x, y) => cmpStr(x.msgId, y.msgId))) {
        tombstone(tx, 'messages', k(owner, a.id, r.msgId), r, owner)
        if (!faults.has('saveKeepsRefsOfDropped'))
          dropRefs(tx, owner, 'message', refId(a.id, r.msgId))
        wrote = true
      }
    }
    final.forEach((f, i) => {
      const key = k(owner, a.id, f.msgId)
      const prev = liveIds.get(f.msgId)
      const have = rowsOf(
        tx.s,
        'blob_refs',
        owner,
        (r) => r.refKind === 'message' && r.refId === refId(a.id, f.msgId),
      ).map((r) => r.sha256 as string)
      const sameRefs =
        f.refs === undefined ||
        (f.refs.length === have.length && f.refs.every((sha) => have.includes(sha)))
      if (
        prev !== undefined &&
        isDeepStrictEqual(prev.json, f.json) &&
        prev.ord === ords[i] &&
        sameRefs &&
        !faults.has('saveRewritesUnchanged')
      ) {
        return
      }
      tx.put('messages', key, {
        ownerId: owner,
        chatId: a.id,
        msgId: f.msgId,
        ord: ords[i],
        json: clone(f.json),
        // What the old store called it is not the merge's to change.
        legacyKey: faults.has('saveDropsLegacyKey')
          ? null
          : (tx.s.tables.messages.get(key)?.legacyKey ?? null),
        ...stamp(tx, owner),
        deletedAt: null,
      })
      if (f.refs !== undefined) {
        setRefs(
          tx,
          owner,
          'message',
          refId(a.id, f.msgId),
          f.refs,
          !faults.has('saveSkipsBlobCheck'),
        )
      }
      wrote = true
    })
    const header: Row = {
      ownerId: owner,
      id: a.id,
      title: out.record.title,
      createdAt: out.record.createdAt,
      contentAt: out.record.contentAt,
      usage: out.record.usage ?? null,
      source: out.record.source ?? null,
      legacyKey: faults.has('saveDropsLegacyKey') ? null : (chatRow?.legacyKey ?? null),
    }
    const unchanged =
      storedChat !== undefined &&
      (['title', 'createdAt', 'contentAt', 'usage', 'source'] as const).every((f) =>
        isDeepStrictEqual(storedChat[f], header[f]),
      )
    if (!unchanged || wrote || faults.has('saveHeaderAlways')) {
      tx.put('chats', chatKey, { ...header, ...stamp(tx, owner), deletedAt: null })
    }
    if (tx.writes > 0) tx.notice({ kind: 'chats', op: 'put', key: a.id })
    return {
      merged: out.merged,
      chat: chatHeader(tx, tx.s.tables.chats.get(chatKey)!),
      messages: final.map((f) => messageOut(tx.s.tables.messages.get(k(owner, a.id, f.msgId))!)),
    }
  }

  // A save by what changed: `saveChat` of a view on a base that matches, the rest of it not sent.
  writes['messages.patchChat'] = (tx, a, owner) => {
    const put: { json: Row; blobRefs?: string[]; after: string | null }[] = a.put
    const remove: string[] = a.remove
    const invalid = (why: string): never => {
      throw new StorageError('invalid_argument', why)
    }
    const given = new Set<string>()
    for (const p of put) {
      if (p.json.remote === true) invalid('a remote message cannot be put')
      if (given.has(p.json.id)) invalid(`two messages have the id ${p.json.id}`)
      given.add(p.json.id)
    }
    for (const id of remove) if (given.has(id)) invalid(`${id} is both put and removed`)

    const stale = { stale: true, chat: null }
    const chatKey = k(owner, a.id)
    const chatRow = tx.s.tables.chats.get(chatKey)
    if (!live(chatRow)) return stale
    if (chatRow.changeSeq !== a.since && !faults.has('patchIgnoresSince')) return stale
    const storedRows = rowsOf(tx.s, 'messages', owner, (r) => r.chatId === a.id && live(r)).sort(
      (x, y) => (x.ord < y.ord ? -1 : x.ord > y.ord ? 1 : cmpStr(x.msgId, y.msgId)),
    )
    const stored = new Map(storedRows.map((r) => [r.msgId as string, r]))
    if (remove.some((id) => !stored.has(id))) return stale

    // The view: what is stored without the removed, each new message right after its `after`.
    const view = storedRows.map((r) => r.msgId as string).filter((id) => !remove.includes(id))
    for (const p of put) {
      if (view.includes(p.json.id)) continue
      const at = p.after === null ? 0 : view.indexOf(p.after) + 1
      if (p.after !== null && at === 0) return stale
      view.splice(at, 0, p.json.id)
    }
    const misplaced = put.some((p) => {
      const at = view.indexOf(p.json.id)
      return (at > 0 ? view[at - 1] : null) !== p.after
    })
    if (misplaced && !faults.has('patchAfterUnchecked')) return stale
    const { ords, renumbered } = placeOrds(
      view.map((id) => stored.get(id)?.ord ?? null),
      faults,
    )
    if (renumbered) return stale
    for (const p of put) {
      for (const sha of p.blobRefs ?? []) {
        if (!completeBlob(tx.s, owner, sha))
          throw new StorageError('blob_missing', `no complete blob ${sha}`)
      }
    }

    // As `saveChat` writes: the removed first, by id; then in reading order; the header last.
    let wrote = false
    if (!faults.has('patchKeepsRemoved')) {
      for (const id of [...remove].sort(cmpStr)) {
        tombstone(tx, 'messages', k(owner, a.id, id), stored.get(id)!, owner)
        if (!faults.has('patchKeepsRefsOfRemoved')) dropRefs(tx, owner, 'message', refId(a.id, id))
        wrote = true
      }
    }
    const byId = new Map(put.map((p) => [p.json.id as string, p]))
    view.forEach((id, i) => {
      const p = byId.get(id)
      if (p === undefined) return
      const key = k(owner, a.id, id)
      const prev = stored.get(id)
      const want = p.blobRefs ?? []
      const have = rowsOf(
        tx.s,
        'blob_refs',
        owner,
        (r) => r.refKind === 'message' && r.refId === refId(a.id, id),
      ).map((r) => r.sha256 as string)
      if (
        prev !== undefined &&
        isDeepStrictEqual(prev.json, p.json) &&
        want.length === have.length &&
        want.every((sha) => have.includes(sha)) &&
        !faults.has('patchRewritesUnchanged')
      ) {
        return
      }
      tx.put('messages', key, {
        ownerId: owner,
        chatId: a.id,
        msgId: id,
        ord: ords[i],
        json: clone(p.json),
        legacyKey: tx.s.tables.messages.get(key)?.legacyKey ?? null,
        ...stamp(tx, owner),
        deletedAt: null,
      })
      setRefs(tx, owner, 'message', refId(a.id, id), want)
      wrote = true
    })
    const header: Row = {
      ownerId: owner,
      id: a.id,
      title: a.title,
      createdAt: a.createdAt,
      contentAt: Math.max(chatRow.contentAt, a.contentAt),
      usage: a.usage ?? null,
      source: a.source ?? null,
      legacyKey: chatRow.legacyKey ?? null,
    }
    const unchanged = (['title', 'createdAt', 'contentAt', 'usage', 'source'] as const).every((f) =>
      isDeepStrictEqual(chatRow[f], header[f]),
    )
    if (!unchanged || wrote) {
      tx.put('chats', chatKey, { ...header, ...stamp(tx, owner), deletedAt: null })
    }
    if (tx.writes > 0) tx.notice({ kind: 'chats', op: 'put', key: a.id })
    return { stale: false, chat: chatHeader(tx, tx.s.tables.chats.get(chatKey)!) }
  }

  // session context
  const sessionRows = (s: IState, owner: string, id: string): Row[] =>
    rowsOf(s, 'session_messages', owner, (r) => r.sessionId === id).sort((x, y) => x.seq - y.seq)
  writes['session.append'] = (tx, a, owner) => {
    const have = sessionRows(tx.s, owner, a.sessionId)
    let seq = have.length === 0 ? 0 : have[have.length - 1]!.seq
    for (const json of a.items) {
      seq += 1
      tx.put('session_messages', k(owner, a.sessionId, seq), {
        ownerId: owner,
        sessionId: a.sessionId,
        seq,
        json: clone(json),
      })
    }
    tx.notice({ kind: 'session', op: 'put', key: a.sessionId })
    return { count: seq }
  }
  reads['session.read'] = (tx, a, owner) =>
    page(
      'session.read',
      sessionRows(tx.s, owner, a.sessionId)
        .filter((r) => r.seq >= (a.fromSeq ?? 1))
        .map((r) => ({ seq: r.seq, json: clone(r.json) })),
      { types: 'n', key: (r) => [r.seq] },
      a,
    )
  writes['session.replace'] = (tx, a, owner) => {
    for (const r of sessionRows(tx.s, owner, a.sessionId)) {
      tx.del('session_messages', k(owner, a.sessionId, r.seq))
    }
    let seq = 0
    for (const json of a.items) {
      seq += 1
      tx.put('session_messages', k(owner, a.sessionId, seq), {
        ownerId: owner,
        sessionId: a.sessionId,
        seq,
        json: clone(json),
      })
    }
    tx.notice({ kind: 'session', op: 'put', key: a.sessionId })
    return { count: seq }
  }
  writes['session.delete'] = (tx, a, owner) => {
    const have = sessionRows(tx.s, owner, a.sessionId)
    for (const r of have) tx.del('session_messages', k(owner, a.sessionId, r.seq))
    tx.notice({ kind: 'session', op: 'delete', key: a.sessionId })
    return { deleted: have.length }
  }

  // runs
  const runOut = (r: Row): Row => ({
    runId: r.runId,
    sessionId: r.sessionId,
    status: r.status,
    resumable: r.resumable,
    snapshot: clone(r.snapshot),
    legacyKey: r.legacyKey,
    changeSeq: r.changeSeq,
    updatedAt: r.updatedAt,
  })
  writes['runs.save'] = (tx, a, owner) => {
    const row: Row = {
      ownerId: owner,
      runId: a.runId,
      sessionId: a.sessionId ?? null,
      status: a.status,
      resumable: a.resumable,
      snapshot: clone(a.snapshot),
      legacyKey: legacyOf(tx.s.tables.runs.get(k(owner, a.runId)), a, a.runId),
      ...stamp(tx, owner),
      deletedAt: null,
    }
    tx.put('runs', k(owner, a.runId), row)
    tx.notice({ kind: 'runs', op: 'put', key: a.runId })
    return { changeSeq: row.changeSeq, updatedAt: row.updatedAt }
  }
  reads['runs.get'] = (tx, a, owner) => {
    const r = tx.s.tables.runs.get(k(owner, a.runId))
    return live(r) ? runOut(r) : null
  }
  reads['runs.listInterrupted'] = (tx, a, owner) =>
    page(
      'runs.listInterrupted',
      rowsOf(
        tx.s,
        'runs',
        owner,
        (r) =>
          live(r) &&
          r.resumable === true &&
          (a.sessionId === undefined ||
            faults.has('listIgnoresSession') ||
            r.sessionId === a.sessionId),
      ).map((r) => ({
        runId: r.runId,
        sessionId: r.sessionId,
        status: r.status,
        updatedAt: r.updatedAt,
        changeSeq: r.changeSeq,
      })),
      { types: 'ns', dirs: [-1, 1], key: (r) => [r.updatedAt, r.runId] },
      a,
    )
  writes['runs.delete'] = (tx, a, owner) => {
    const key = k(owner, a.runId)
    const prev = tx.s.tables.runs.get(key)
    const journal = rowsOf(tx.s, 'run_journal', owner, (r) => r.runId === a.runId)
    for (const r of journal) tx.del('run_journal', k(owner, a.runId, r.entryId))
    if (!live(prev)) {
      if (journal.length > 0) tx.notice({ kind: 'runs', op: 'delete', key: a.runId })
      return { deleted: false }
    }
    tombstone(tx, 'runs', key, prev, owner)
    tx.notice({ kind: 'runs', op: 'delete', key: a.runId })
    return { deleted: true }
  }
  writes['runs.journalAppend'] = (tx, a, owner) => {
    const have = rowsOf(tx.s, 'run_journal', owner, (r) => r.runId === a.runId)
    const same = have.find((r) => r.entryId === a.entryId)
    if (same) return { n: same.n, added: false }
    const n = have.reduce((m, r) => Math.max(m, r.n), 0) + 1
    tx.put('run_journal', k(owner, a.runId, a.entryId), {
      ownerId: owner,
      runId: a.runId,
      entryId: a.entryId,
      n,
      json: clone(a.json),
    })
    return { n, added: true }
  }
  reads['runs.journalRead'] = (tx, a, owner) =>
    page(
      'runs.journalRead',
      rowsOf(tx.s, 'run_journal', owner, (r) => r.runId === a.runId && r.n >= (a.fromN ?? 1)).map(
        (r) => ({
          n: r.n,
          entryId: r.entryId,
          json: clone(r.json),
        }),
      ),
      { types: 'n', key: (r) => [r.n] },
      a,
    )

  // the file catalogue
  writes['files.put'] = (tx, a, owner) => {
    const hasSha = a.sha256 !== undefined
    const hasInline = a.inline !== undefined
    if (hasSha === hasInline) {
      throw new StorageError('invalid_argument', 'exactly one of sha256 and inline is needed')
    }
    let size: number
    if (hasInline) {
      const bytes = unb64(a.inline, 'inline')
      if (bytes.length > INLINE_MAX_BYTES) {
        throw new StorageError(
          'inline_too_large',
          `${bytes.length} bytes inline, at most ${INLINE_MAX_BYTES}`,
        )
      }
      size = bytes.length
    } else {
      const blob = completeBlob(tx.s, owner, a.sha256)
      if (!blob) throw new StorageError('blob_missing', `no complete blob ${a.sha256}`)
      size = blob.size
    }
    const row: Row = {
      ownerId: owner,
      ns: a.ns,
      path: a.path,
      size,
      mime: a.mime ?? null,
      encoding: a.encoding ?? 'utf8',
      sha256: hasSha ? a.sha256 : null,
      inline: hasInline ? a.inline : null,
      legacyKey: legacyOf(tx.s.tables.files.get(k(owner, a.ns, a.path)), a, a.path),
      ...stamp(tx, owner),
      deletedAt: null,
    }
    tx.put('files', k(owner, a.ns, a.path), row)
    setRefs(tx, owner, 'file', refId(a.ns, a.path), hasSha ? [a.sha256] : [])
    tx.notice({ kind: 'files', op: 'put', key: a.path, namespace: a.ns })
    return fileHeader(row)
  }
  reads['files.get'] = (tx, a, owner) => {
    const r = tx.s.tables.files.get(k(owner, a.ns, a.path))
    return live(r) ? { ...fileHeader(r), inline: r.inline } : null
  }
  reads['files.list'] = (tx, a, owner) =>
    page(
      'files.list',
      rowsOf(
        tx.s,
        'files',
        owner,
        (r) => r.ns === a.ns && live(r) && r.path.startsWith(a.prefix ?? ''),
      ).map(fileHeader),
      { types: 's', key: (h) => [h.path] },
      a,
    )
  writes['files.delete'] = (tx, a, owner) => {
    const key = k(owner, a.ns, a.path)
    const prev = tx.s.tables.files.get(key)
    if (!live(prev)) return { deleted: false }
    tombstone(tx, 'files', key, prev, owner)
    dropRefs(tx, owner, 'file', refId(a.ns, a.path))
    tx.notice({ kind: 'files', op: 'delete', key: a.path, namespace: a.ns })
    return { deleted: true }
  }

  // bytes: a blob's parts are rows of `blob_parts`; the bytes are the parts in order of `idx`.
  const partRows = (s: IState, owner: string, sha: string): Row[] =>
    rowsOf(s, 'blob_parts', owner, (r) => r.sha256 === sha).sort((x, y) => x.idx - y.idx)
  const bytesOf = (s: IState, owner: string, sha: string): Uint8Array =>
    concat(partRows(s, owner, sha).map((r) => unb64(r.data, 'data')))
  writes['blobs.begin'] = (tx, a, owner) => {
    const key = k(owner, a.sha256)
    const have = tx.s.tables.blobs.get(key)
    if (have) {
      if (have.size !== a.size) {
        throw new StorageError('invalid_argument', `${a.sha256} was begun with size ${have.size}`)
      }
      if (!faults.has('noTouchOnBegin')) touchBlob(tx, owner, a.sha256)
      return {
        state: have.complete ? 'complete' : 'incomplete',
        parts: partRows(tx.s, owner, a.sha256).length,
      }
    }
    tx.put('blobs', key, {
      ownerId: owner,
      sha256: a.sha256,
      size: a.size,
      complete: false,
      createdAt: clock,
      lastTouched: clock,
    })
    return { state: 'new', parts: 0 }
  }
  writes['blobs.putPart'] = (tx, a, owner) => {
    const have = tx.s.tables.blobs.get(k(owner, a.sha256))
    if (!have) throw new StorageError('not_found', `blob ${a.sha256} was not begun`)
    if (have.complete) throw new StorageError('invalid_argument', `blob ${a.sha256} is complete`)
    unb64(a.data, 'data')
    tx.put('blob_parts', k(owner, a.sha256, a.index), {
      ownerId: owner,
      sha256: a.sha256,
      idx: a.index,
      data: a.data,
    })
    if (!faults.has('noTouchOnPutPart')) touchBlob(tx, owner, a.sha256)
    return { parts: partRows(tx.s, owner, a.sha256).length }
  }
  writes['blobs.commit'] = (tx, a, owner) => {
    const key = k(owner, a.sha256)
    const have = tx.s.tables.blobs.get(key)
    if (!have) throw new StorageError('not_found', `blob ${a.sha256} was not begun`)
    if (have.complete) return { size: have.size }
    // A refused commit leaves the parts where they were (the set can be finished or rewritten).
    const refuse = (why: string): never => {
      if (faults.has('failedCommitDropsParts')) {
        for (const r of partRows(state, owner, a.sha256)) {
          state.tables.blob_parts.delete(k(owner, a.sha256, r.idx))
        }
      }
      throw new StorageError('blob_mismatch', why)
    }
    const parts = partRows(tx.s, owner, a.sha256)
    if (!faults.has('commitSkipsGap') && parts.some((r, i) => r.idx !== i)) {
      refuse(`the parts of ${a.sha256} have a gap`)
    }
    const bytes = concat(parts.map((r) => unb64(r.data, 'data')))
    if (!faults.has('commitSkipsSize') && bytes.length !== have.size) {
      refuse(`${a.sha256}: ${bytes.length} bytes, declared ${have.size}`)
    }
    if (!faults.has('commitSkipsHash') && sha256Hex(bytes) !== a.sha256) {
      refuse(`the parts do not hash to ${a.sha256}`)
    }
    tx.put('blobs', key, {
      ...have,
      complete: true,
      lastTouched: faults.has('noTouchOnCommit') ? have.lastTouched : clock,
    })
    return { size: have.size }
  }
  writes['blobs.put'] = (tx, a, owner) => {
    const bytes = unb64(a.data, 'data')
    const sha = sha256Hex(bytes)
    const key = k(owner, sha)
    const have = tx.s.tables.blobs.get(key)
    if (have?.complete) {
      if (!faults.has('noTouchOnPut')) touchBlob(tx, owner, sha)
      return { sha256: sha, size: bytes.length }
    }
    // A set that is not complete is made whole from these bytes: its parts are replaced by one.
    for (const r of partRows(tx.s, owner, sha)) tx.del('blob_parts', k(owner, sha, r.idx))
    tx.put('blobs', key, {
      ownerId: owner,
      sha256: sha,
      size: bytes.length,
      complete: true,
      createdAt: have ? have.createdAt : clock,
      lastTouched: clock,
    })
    tx.put('blob_parts', k(owner, sha, 0), { ownerId: owner, sha256: sha, idx: 0, data: a.data })
    return { sha256: sha, size: bytes.length }
  }
  reads['blobs.get'] = (tx, a, owner) => {
    const have = completeBlob(tx.s, owner, a.sha256)
    if (!have) return null
    const all = bytesOf(tx.s, owner, a.sha256)
    const from = Math.min(a.offset ?? 0, all.length)
    const to = a.length === undefined ? all.length : Math.min(from + a.length, all.length)
    return { data: b64(all.subarray(from, to)), size: have.size }
  }
  reads['blobs.has'] = (tx, a, owner) => ({
    exists: completeBlob(tx.s, owner, a.sha256) !== undefined,
  })
  writes['blobs.collect'] = (tx, _a, owner) => {
    const held = new Set(rowsOf(tx.s, 'blob_refs', owner).map((r) => r.sha256))
    const removed: string[] = []
    for (const b of rowsOf(tx.s, 'blobs', owner)) {
      if (held.has(b.sha256) && !faults.has('collectIgnoresRefs')) continue
      if (faults.has('collectKeepsIncomplete') && b.complete !== true) continue
      // The grace counts from the last time the bytes were used (a part written, a commit, a
      // reference released), so a long upload or an undo is not collected under its own feet.
      const age = clock - (faults.has('graceFromCreated') ? b.createdAt : b.lastTouched)
      const old = faults.has('ignoreGrace')
        ? true
        : faults.has('graceInclusive')
          ? age >= BLOB_GRACE_MS
          : age > BLOB_GRACE_MS
      if (!old) continue
      for (const r of partRows(tx.s, owner, b.sha256))
        tx.del('blob_parts', k(owner, b.sha256, r.idx))
      tx.del('blobs', k(owner, b.sha256))
      removed.push(b.sha256)
    }
    return { removed: removed.sort(cmpStr) }
  }

  // skills, lessons, memory facts
  const recordOps = (group: string, table: SyncedTable, kind: INotice['kind']): void => {
    const out = (r: Row): Row => ({
      id: r.id,
      json: clone(r.json),
      legacyKey: r.legacyKey,
      changeSeq: r.changeSeq,
      updatedAt: r.updatedAt,
    })
    writes[`${group}.put`] = (tx, a, owner) => {
      const row: Row = {
        ownerId: owner,
        id: a.id,
        json: clone(a.json),
        legacyKey: legacyOf(tx.s.tables[table].get(k(owner, a.id)), a, a.id),
        ...stamp(tx, owner),
        deletedAt: null,
      }
      tx.put(table, k(owner, a.id), row)
      tx.notice({ kind, op: 'put', key: a.id })
      return { changeSeq: row.changeSeq, updatedAt: row.updatedAt }
    }
    reads[`${group}.get`] = (tx, a, owner) => {
      const r = tx.s.tables[table].get(k(owner, a.id))
      return live(r) ? out(r) : null
    }
    reads[`${group}.list`] = (tx, a, owner) =>
      page(
        `${group}.list`,
        rowsOf(tx.s, table, owner, live).map(out),
        { types: 's', key: (r) => [r.id] },
        a,
      )
    writes[`${group}.delete`] = (tx, a, owner) => {
      const key = k(owner, a.id)
      const prev = tx.s.tables[table].get(key)
      if (!live(prev)) return { deleted: false }
      tombstone(tx, table, key, prev, owner)
      tx.notice({ kind, op: 'delete', key: a.id })
      return { deleted: true }
    }
  }
  recordOps('skills', 'skills', 'skills')
  recordOps('lessons', 'lessons', 'lessons')
  recordOps('memory', 'memory_facts', 'memory')

  // settings
  const kvOut = (r: Row): Row => ({
    key: r.key,
    json: clone(r.json),
    legacyKey: r.legacyKey,
    changeSeq: r.changeSeq,
    updatedAt: r.updatedAt,
  })
  writes['kv.put'] = (tx, a, owner) => {
    const row: Row = {
      ownerId: owner,
      ns: a.ns,
      key: a.key,
      json: clone(a.json),
      legacyKey: legacyOf(tx.s.tables.kv.get(k(owner, a.ns, a.key)), a, a.key),
      ...stamp(tx, owner),
      deletedAt: null,
    }
    tx.put('kv', k(owner, a.ns, a.key), row)
    tx.notice({ kind: 'kv', op: 'put', key: a.key, namespace: a.ns })
    return { changeSeq: row.changeSeq, updatedAt: row.updatedAt }
  }
  reads['kv.get'] = (tx, a, owner) => {
    const r = tx.s.tables.kv.get(k(owner, a.ns, a.key))
    return live(r) ? kvOut(r) : null
  }
  reads['kv.list'] = (tx, a, owner) =>
    page(
      'kv.list',
      rowsOf(
        tx.s,
        'kv',
        owner,
        (r) => r.ns === a.ns && live(r) && r.key.startsWith(a.prefix ?? ''),
      ).map(kvOut),
      { types: 's', key: (r) => [r.key] },
      a,
    )
  writes['kv.delete'] = (tx, a, owner) => {
    const key = k(owner, a.ns, a.key)
    const prev = tx.s.tables.kv.get(key)
    if (!live(prev)) return { deleted: false }
    tombstone(tx, 'kv', key, prev, owner)
    tx.notice({ kind: 'kv', op: 'delete', key: a.key, namespace: a.ns })
    return { deleted: true }
  }

  // search index
  const dropDoc = (tx: Tx, owner: string, key: string): boolean => {
    const had = tx.s.tables.search_docs.has(k(owner, key))
    for (const c of rowsOf(tx.s, 'search_chunks', owner, (r) => r.doc === key)) {
      tx.del('search_chunks', k(owner, key, c.n))
    }
    if (had) tx.del('search_docs', k(owner, key))
    return had
  }
  writes['search.putDoc'] = (tx, a, owner) => {
    dropDoc(tx, owner, a.key)
    tx.put('search_docs', k(owner, a.key), {
      ownerId: owner,
      key: a.key,
      kind: a.kind,
      stamp: a.stamp,
    })
    a.chunks.forEach((c: Row, n: number) => {
      tx.put('search_chunks', k(owner, a.key, n), {
        ownerId: owner,
        doc: a.key,
        n,
        text: c.text,
        terms: c.terms,
        textHash: c.textHash,
      })
    })
    return { chunks: a.chunks.length }
  }
  writes['search.deleteDoc'] = (tx, a, owner) => ({ deleted: dropDoc(tx, owner, a.key) })
  reads['search.docs'] = (tx, a, owner) =>
    page(
      'search.docs',
      rowsOf(tx.s, 'search_docs', owner).map((r) => ({ key: r.key, kind: r.kind, stamp: r.stamp })),
      { types: 's', key: (r) => [r.key] },
      a,
    )
  reads['search.chunks'] = (tx, a, owner) =>
    page(
      'search.chunks',
      rowsOf(tx.s, 'search_chunks', owner, (r) => a.doc === undefined || r.doc === a.doc).map(
        (r) => ({
          doc: r.doc,
          n: r.n,
          text: r.text,
          terms: r.terms,
          textHash: r.textHash,
        }),
      ),
      { types: 'sn', key: (r) => [r.doc, r.n] },
      a,
    )

  // vectors
  const currentModel = (s: IState, owner: string): string | null =>
    s.tables.owner_state.get(owner)?.vectorsModel ?? null
  const setVectorsModel = (tx: Tx, owner: string, model: string | null): void => {
    const row = tx.s.tables.owner_state.get(owner) ?? {
      ownerId: owner,
      changeSeq: 0,
      vectorsModel: null,
    }
    tx.s.tables.owner_state.set(owner, { ...row, vectorsModel: model })
  }
  writes['vectors.setModel'] = (tx, a, owner) => {
    if (currentModel(tx.s, owner) === a.model) return { model: a.model, cleared: 0 }
    const had = rowsOf(tx.s, 'vectors', owner)
    for (const v of had) tx.del('vectors', k(owner, v.model, v.textHash))
    setVectorsModel(tx, owner, a.model)
    return { model: a.model, cleared: had.length }
  }
  reads['vectors.model'] = (tx, _a, owner) => ({ model: currentModel(tx.s, owner) })
  writes['vectors.put'] = (tx, a, owner) => {
    if (!faults.has('vectorsIgnoreModel') && currentModel(tx.s, owner) !== a.model) {
      throw new StorageError(
        'model_mismatch',
        `the current model is ${currentModel(tx.s, owner)}, not ${a.model}`,
      )
    }
    for (const it of a.items) {
      if (unb64(it.vec, 'vec').length !== it.dim * 4) {
        throw new StorageError(
          'invalid_argument',
          `vec of ${it.textHash} is not ${it.dim} float32 numbers`,
        )
      }
    }
    for (const it of a.items) {
      tx.put('vectors', k(owner, a.model, it.textHash), {
        ownerId: owner,
        model: a.model,
        textHash: it.textHash,
        dim: it.dim,
        vec: it.vec,
      })
    }
    return { count: a.items.length }
  }
  const item = (r: Row) => ({ textHash: r.textHash, dim: r.dim, vec: r.vec })
  reads['vectors.get'] = (tx, a, owner) => {
    const current = currentModel(tx.s, owner)
    const want = new Set<string>(a.hashes)
    const known = faults.has('getIgnoresModel') || current === a.model
    const found = known
      ? rowsOf(tx.s, 'vectors', owner, (r) => r.model === current && want.has(r.textHash))
      : []
    return { items: found.sort((x, y) => cmpStr(x.textHash, y.textHash)).map(item) }
  }
  writes['vectors.delete'] = (tx, a, owner) => {
    const gone = new Set<string>(a.hashes)
    const drop = rowsOf(tx.s, 'vectors', owner, (r) => gone.has(r.textHash))
    for (const v of drop) tx.del('vectors', k(owner, v.model, v.textHash))
    return { removed: drop.length }
  }
  writes['vectors.forget'] = (tx, _a, owner) => {
    const all = faults.has('forgetKeepsVectors') ? [] : rowsOf(tx.s, 'vectors', owner)
    for (const v of all) tx.del('vectors', k(owner, v.model, v.textHash))
    // Only an owner who has a model: forgetting what was never set writes nothing.
    if (currentModel(tx.s, owner) !== null && !faults.has('forgetKeepsModel')) {
      tx.tick()
      setVectorsModel(tx, owner, null)
    }
    return { removed: all.length }
  }
  reads['vectors.list'] = (tx, a, owner) =>
    page(
      'vectors.list',
      rowsOf(tx.s, 'vectors', owner, (r) => r.model === currentModel(tx.s, owner)).map((r) => ({
        textHash: r.textHash,
        dim: r.dim,
        vec: r.vec,
      })),
      { types: 's', key: (r) => [r.textHash] },
      a,
    )
  writes['vectors.keep'] = (tx, a, owner) => {
    const keep = new Set<string>(a.hashes)
    const drop = rowsOf(tx.s, 'vectors', owner, (r) => !keep.has(r.textHash))
    for (const v of drop) tx.del('vectors', k(owner, v.model, v.textHash))
    return { removed: drop.length }
  }
  writes['vectors.clear'] = (tx, _a, owner) => {
    const all = rowsOf(tx.s, 'vectors', owner)
    for (const v of all) tx.del('vectors', k(owner, v.model, v.textHash))
    return { removed: all.length }
  }

  // housekeeping
  reads['importState.get'] = (tx, a) => {
    const r = tx.s.tables.import_state.get(a.store)
    return r ? { store: r.store, lastKey: r.lastKey, done: r.done } : null
  }
  writes['importState.set'] = (tx, a) => {
    const row = { store: a.store, lastKey: a.lastKey, done: a.done }
    tx.put('import_state', a.store, row)
    return { ...row }
  }
  writes['tombstones.purge'] = (tx, a, owner) => {
    let removed = 0
    for (const table of SYNCED) {
      for (const [key, r] of [...tx.s.tables[table].entries()]) {
        if (r.ownerId === owner && r.deletedAt !== null && r.deletedAt < a.before) {
          tx.del(table, key)
          removed += 1
        }
      }
    }
    return { removed }
  }

  // The scrub of old tombstones, and of the sessions left beside a chat's. Its cursor is a place:
  // the table and the primary key of the last row looked at.
  const SCRUBBED = [...SYNCED, 'session_messages'] as const
  const scrubPlace = (cursor: string): { table: number; pk: (string | number)[] } => {
    let v: unknown
    try {
      v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
      throw new StorageError('invalid_cursor', 'the cursor is not one this operation gave')
    }
    const table = Array.isArray(v) ? SCRUBBED.indexOf(v[2] as (typeof SCRUBBED)[number]) : -1
    if (
      !Array.isArray(v) ||
      v[0] !== 'tombstones.scrub' ||
      v[1] !== '' ||
      table < 0 ||
      v.length !== 3 + PK[SCRUBBED[table]!].length ||
      !PK[SCRUBBED[table]!].every(
        (column, i) => typeof v[3 + i] === (column === 'seq' ? 'number' : 'string'),
      )
    ) {
      throw new StorageError('invalid_cursor', 'the cursor is not one this operation gave')
    }
    return { table, pk: v.slice(3) as (string | number)[] }
  }
  // A session beside the tombstone of a chat of its owner. No chat at all is not a deleted one.
  const ofDeletedChat = (s: IState, row: Row): boolean => {
    const chat = faults.has('scrubJudgesByAnyOwner')
      ? [...s.tables.chats.values()].find((c) => c.id === row.sessionId && c.deletedAt !== null)
      : s.tables.chats.get(k(row.ownerId, row.sessionId))
    if (chat === undefined) return faults.has('scrubTakesSessionOfNoChat')
    return chat.deletedAt !== null || faults.has('scrubTakesSessionOfLiveChat')
  }
  writes['tombstones.scrub'] = (tx, a) => {
    const limit: number = a.limit ?? PAGE_DEFAULT
    const from = typeof a.cursor === 'string' ? scrubPlace(a.cursor) : undefined
    let looked = 0
    let scrubbed = 0
    let last: (string | number)[] = []
    for (let i = from?.table ?? 0; i < SCRUBBED.length; i += 1) {
      const table = SCRUBBED[i]!
      const rows = [...tx.s.tables[table].entries()]
        .map(([key, row]) => ({ key, row, pk: PK[table].map((f) => row[f] as string | number) }))
        .sort((x, y) => cmpKey(x.pk, y.pk, []))
        .filter((r) => from === undefined || i > from.table || cmpKey(r.pk, from.pk, []) > 0)
      for (const { key, row, pk } of rows) {
        if (looked === limit && !faults.has('scrubIgnoresLimit')) {
          return { scrubbed, next: encodeCursor('tombstones.scrub', '', last) }
        }
        looked += 1
        last = [table, ...pk]
        if (table === 'session_messages') {
          if (faults.has('scrubKeepsSessions') || !ofDeletedChat(tx.s, row)) continue
          tx.del(table, key)
          scrubbed += 1
          continue
        }
        if (row.deletedAt === null && !faults.has('scrubTouchesLive')) continue
        if (faults.has('scrubOneOwner') && row.ownerId !== DEFAULT_OWNER) continue
        const blank = blanked(table, row)
        if (isDeepStrictEqual(blank, row)) continue
        tx.put(
          table,
          key,
          faults.has('scrubStamps') ? { ...blank, ...stamp(tx, row.ownerId) } : blank,
        )
        scrubbed += 1
      }
      if (faults.has('scrubStopsAtTable')) break
    }
    return { scrubbed }
  }

  // ---- the store and the test hooks

  const dump = (a: Args): { tables: Record<string, Row[]> } => {
    const want = new Set<string>(a.tables ?? [...TABLES, 'meta'])
    const owners: Set<string> | undefined = a.owners ? new Set(a.owners) : undefined
    const out: Record<string, Row[]> = {}
    for (const t of TABLES) {
      if (!want.has(t)) continue
      const list = [...state.tables[t].values()].filter(
        (r) => t === 'import_state' || owners === undefined || owners.has(r.ownerId),
      )
      const fields = PK[t]
      list.sort((x, y) =>
        cmpKey(
          fields.map((f) => x[f]),
          fields.map((f) => y[f]),
          [],
        ),
      )
      out[t] = clone(list)
    }
    if (want.has('meta')) {
      out.meta = [...state.meta.entries()]
        .map(([key, value]) => ({ key, value }))
        .sort((x, y) => cmpStr(x.key, y.key))
    }
    return { tables: out }
  }

  const load = (a: Args): void => {
    const next = emptyState()
    next.meta = new Map()
    const tables = a.tables as Record<string, Row[]>
    for (const t of TABLES) {
      for (const r of tables[t] ?? []) {
        next.tables[t].set(k(...PK[t].map((f) => r[f])), clone(r))
      }
    }
    for (const r of tables.meta ?? []) next.meta.set(r.key, r.value)
    state = next
  }

  // After an opening was refused every operation is, until a store this code knows is opened.
  let refused: string | undefined
  const open = (): void => {
    const v = state.meta.get('schema_version')
    if (v === undefined) state.meta.set('schema_version', String(SCHEMA_VERSION))
    else if (Number(v) > SCHEMA_VERSION) {
      refused = `schema ${v} is newer than ${SCHEMA_VERSION}`
      throw new StorageError('schema_too_new', refused)
    }
    refused = undefined
  }

  const call = async (op: string, args: Record<string, unknown>): Promise<unknown> => {
    if (!contract.hasOp(op)) throw new StorageError('invalid_argument', `no such operation: ${op}`)
    const bad = contract.args(op, args)
    if (bad.length > 0) throw new StorageError('invalid_argument', bad.join('; '))
    const a = args as Args
    // The store and its owners' operations are refused after a refused opening; the opening
    // itself and the test hooks are not.
    if (
      refused !== undefined &&
      !faults.has('refusedStillWorks') &&
      !/^(store\.reopen|clock\.|conformance\.)/.test(op)
    ) {
      throw new StorageError('schema_too_new', refused)
    }
    switch (op) {
      case 'store.info':
        return { schemaVersion: Number(state.meta.get('schema_version') ?? SCHEMA_VERSION) }
      case 'store.reopen':
        crashArm = undefined
        open()
        return {}
      case 'clock.set':
        clock = a.now
        return { now: clock }
      case 'clock.advance':
        clock += a.ms
        return { now: clock }
      case 'conformance.dump':
        return dump(a)
      case 'conformance.load':
        load(a)
        return {}
      case 'conformance.crashAfter':
        crashArm = a.rows
        return {}
      case 'conformance.drainNotices':
        return { notices: notices.splice(0, notices.length) }
    }
    const owner = ownerOf(a)
    const read = reads[op]
    if (read) {
      const tx = new Tx(state, undefined)
      return clone(read(tx, a, owner))
    }
    const write = writes[op]
    if (!write) throw new StorageError('invalid_argument', `not implemented: ${op}`)
    const direct = faults.has('nonAtomic')
    const tx = new Tx(direct ? state : clone(state), crashArm)
    let result: unknown
    try {
      result = write(tx, a, owner)
    } finally {
      // The armed crash is used up by the first operation that writes (died or not).
      if (crashArm !== undefined && (tx.writes > 0 || tx.fired)) crashArm = undefined
    }
    if (!direct) state = tx.s
    if (tx.writes > 0) notices.push(...tx.pending)
    return clone(result)
  }

  return { name: faults.size > 0 ? `memory+${[...faults].join(',')}` : 'memory', call }
}
