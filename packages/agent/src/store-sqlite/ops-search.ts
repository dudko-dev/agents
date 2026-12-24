// The derived data (the search index, the vectors), the progress of a move from an older store, the
// collector of tombstones and the scrub: of old tombstones and of deleted chats' sessions.
import type { Args, OpGroup, StoreCore, Tx } from './core.ts'
import { encodeCursor, readCursor } from './cursor.ts'
import { text, type Value } from './driver.ts'
import {
  ErrorCode,
  PAGE_DEFAULT,
  StorageError,
  base64ToBytes,
  bytesToBase64,
  compareCodePoints,
} from './ports.ts'
import { tableDef } from './tables.ts'
import { SYNCED, blankSet, holdsSomething, type SyncedTable } from './tombstone.ts'

interface VectorItem {
  textHash: string
  dim: number
  vec: string
}

const SCRUBBED = [...SYNCED, 'session_messages'] as const

const keysOf = (table: string): readonly string[] => tableDef(table).order

// The scrub's cursor is a place: the table and the key of the last row looked at.
const placeOf = (cursor: string): { table: number; pk: Value[] } => {
  const v = readCursor(cursor)
  const table = Array.isArray(v) ? (SCRUBBED as readonly unknown[]).indexOf(v[2]) : -1
  const ok =
    Array.isArray(v) &&
    table >= 0 &&
    v[0] === 'tombstones.scrub' &&
    v[1] === '' &&
    v.length === 3 + keysOf(SCRUBBED[table]!).length &&
    keysOf(SCRUBBED[table]!).every(
      (column, i) => typeof v[3 + i] === (column === 'seq' ? 'number' : 'string'),
    )
  if (!ok) {
    throw new StorageError(ErrorCode.invalidCursor, 'the cursor is not one this operation gave')
  }
  return { table, pk: (v as Value[]).slice(3) }
}

export const searchOps = (core: StoreCore): OpGroup => {
  // ---- the search index

  // Removes a document and its chunks; whether the document was there.
  const dropDoc = (tx: Tx, owner: string, key: string): boolean => {
    const had =
      core.db.get('SELECT 1 AS one FROM search_docs WHERE owner_id = ? AND key = ?', owner, key) !==
      undefined
    const chunks = Number(
      core.db.get(
        'SELECT COUNT(*) AS n FROM search_chunks WHERE owner_id = ? AND doc = ?',
        owner,
        key,
      )!.n,
    )
    tx.tick(chunks)
    core.db.run('DELETE FROM search_chunks WHERE owner_id = ? AND doc = ?', owner, key)
    if (had) {
      tx.tick()
      core.db.run('DELETE FROM search_docs WHERE owner_id = ? AND key = ?', owner, key)
    }
    return had
  }

  const putDoc = (tx: Tx, a: Args, owner: string): unknown => {
    const key = a.key as string
    dropDoc(tx, owner, key)
    tx.tick()
    core.db.run(
      'INSERT INTO search_docs (owner_id, key, kind, stamp) VALUES (?, ?, ?, ?)',
      owner,
      key,
      a.kind as string,
      a.stamp as string,
    )
    const chunks = a.chunks as { text: string; terms: string; textHash: string }[]
    chunks.forEach((chunk, n) => {
      tx.tick()
      core.db.run(
        'INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
        owner,
        key,
        n,
        chunk.text,
        chunk.terms,
        chunk.textHash,
      )
    })
    return { chunks: chunks.length }
  }

  const deleteDoc = (tx: Tx, a: Args, owner: string): unknown => ({
    deleted: dropDoc(tx, owner, a.key as string),
  })

  const docs = (a: Args, owner: string): unknown =>
    core.page('search.docs', a, owner, {
      table: 'search_docs',
      types: 's',
      keys: ['key'],
      select:
        `SELECT ${text('key')}, ${text('kind')}, ${text('stamp')} FROM search_docs ` +
        'WHERE owner_id = ?',
      params: [owner],
      item: (r) => ({ key: r.key, kind: r.kind, stamp: r.stamp }),
      keyOf: (r) => [r.key as string],
    })

  const chunks = (a: Args, owner: string): unknown => {
    const doc = a.doc as string | undefined
    return core.page('search.chunks', a, owner, {
      table: 'search_chunks',
      types: 'sn',
      keys: ['doc', 'n'],
      select:
        `SELECT ${text('doc')}, n, ${text('text')}, ${text('terms')}, ${text('text_hash')} ` +
        'FROM search_chunks WHERE owner_id = ?' +
        (doc === undefined ? '' : ' AND doc = ?'),
      params: [owner, ...(doc === undefined ? [] : [doc])],
      item: (r) => ({
        doc: r.doc,
        n: r.n,
        text: r.text,
        terms: r.terms,
        textHash: r.text_hash,
      }),
      keyOf: (r) => [r.doc as string, r.n as number],
    })
  }

  // ---- vectors

  const current = (owner: string): string | null => {
    const r = core.db.get(
      `SELECT ${text('vectors_model')} FROM owner_state WHERE owner_id = ?`,
      owner,
    )
    return (r?.vectors_model as string | null | undefined) ?? null
  }

  const countVectors = (owner: string): number =>
    Number(core.db.get('SELECT COUNT(*) AS n FROM vectors WHERE owner_id = ?', owner)!.n)

  const dropVectors = (tx: Tx, owner: string): number => {
    const n = countVectors(owner)
    tx.tick(n)
    core.db.run('DELETE FROM vectors WHERE owner_id = ?', owner)
    return n
  }

  const model = (_a: Args, owner: string): unknown => ({ model: current(owner) })

  const setModel = (tx: Tx, a: Args, owner: string): unknown => {
    const next = a.model as string
    if (current(owner) === next) return { model: next, cleared: 0 }
    const cleared = dropVectors(tx, owner)
    core.db.run(
      'INSERT INTO owner_state (owner_id, change_seq, vectors_model) VALUES (?, 0, ?) ' +
        'ON CONFLICT (owner_id) DO UPDATE SET vectors_model = excluded.vectors_model',
      owner,
      next,
    )
    return { model: next, cleared }
  }

  const vectorsPut = (tx: Tx, a: Args, owner: string): unknown => {
    const name = a.model as string
    const now = current(owner)
    if (now !== name) {
      throw new StorageError(ErrorCode.modelMismatch, `the current model is ${now}, not ${name}`)
    }
    const items = a.items as VectorItem[]
    const vectors = items.map((item) => {
      const vec = base64ToBytes(item.vec)
      if (vec === null) throw new StorageError(ErrorCode.invalidArgument, 'vec is not base64')
      if (vec.length !== item.dim * 4) {
        throw new StorageError(
          ErrorCode.invalidArgument,
          `vec of ${item.textHash} is not ${item.dim} float32 numbers`,
        )
      }
      return vec
    })
    items.forEach((item, i) => {
      tx.tick()
      core.db.run(
        'INSERT OR REPLACE INTO vectors (owner_id, model, text_hash, dim, vec) ' +
          'VALUES (?, ?, ?, ?, ?)',
        owner,
        name,
        item.textHash,
        item.dim,
        vectors[i]!,
      )
    })
    return { count: items.length }
  }

  const vectorOut = (r: Record<string, Value>): VectorItem => ({
    textHash: r.text_hash as string,
    dim: r.dim as number,
    vec: bytesToBase64(r.vec as Uint8Array),
  })

  const vectorsList = (a: Args, owner: string): unknown =>
    core.page('vectors.list', a, owner, {
      table: 'vectors',
      types: 's',
      keys: ['text_hash'],
      select:
        `SELECT ${text('text_hash')}, dim, vec FROM vectors WHERE owner_id = ? AND model = ` +
        '(SELECT vectors_model FROM owner_state WHERE owner_id = ?)',
      params: [owner, owner],
      item: vectorOut,
      keyOf: (r) => [r.text_hash as string],
    })

  const vectorsGet = (a: Args, owner: string): unknown => {
    const name = current(owner)
    if (name === null || name !== a.model) return { items: [] }
    const items: VectorItem[] = []
    // Each once, in the order of the hashes' code points; at most 500 lookups by primary key.
    for (const hash of [...new Set(a.hashes as string[])].sort(compareCodePoints)) {
      const r = core.db.get(
        `SELECT ${text('text_hash')}, dim, vec FROM vectors ` +
          'WHERE owner_id = ? AND model = ? AND text_hash = ?',
        owner,
        name,
        hash,
      )
      if (r !== undefined) items.push(vectorOut(r))
    }
    return { items }
  }

  // The vectors of the owner whose text hash is, or is not, among `hashes`.
  const removeByHash = (tx: Tx, owner: string, hashes: string[], among: boolean): number => {
    const wanted = new Set(hashes)
    const drop = core.db
      .all(`SELECT ${text('model')}, ${text('text_hash')} FROM vectors WHERE owner_id = ?`, owner)
      .filter((r) => wanted.has(r.text_hash as string) === among)
    for (const v of drop) {
      tx.tick()
      core.db.run(
        'DELETE FROM vectors WHERE owner_id = ? AND model = ? AND text_hash = ?',
        owner,
        v.model!,
        v.text_hash!,
      )
    }
    return drop.length
  }

  const vectorsKeep = (tx: Tx, a: Args, owner: string): unknown => ({
    removed: removeByHash(tx, owner, a.hashes as string[], false),
  })

  const vectorsDelete = (tx: Tx, a: Args, owner: string): unknown => ({
    removed: removeByHash(tx, owner, a.hashes as string[], true),
  })

  const vectorsClear = (tx: Tx, _a: Args, owner: string): unknown => ({
    removed: dropVectors(tx, owner),
  })

  const vectorsForget = (tx: Tx, _a: Args, owner: string): unknown => {
    const removed = dropVectors(tx, owner)
    // Only an owner who has a model: forgetting what was never set writes nothing.
    if (current(owner) !== null) {
      tx.tick()
      core.db.run('UPDATE owner_state SET vectors_model = NULL WHERE owner_id = ?', owner)
    }
    return { removed }
  }

  // ---- housekeeping

  const importGet = (a: Args): unknown => {
    const r = core.db.get(
      `SELECT ${text('store')}, ${text('last_key')}, done FROM import_state WHERE store = ?`,
      a.store as string,
    )
    return r === undefined ? null : { store: r.store, lastKey: r.last_key, done: r.done === 1 }
  }

  const importSet = (tx: Tx, a: Args): unknown => {
    tx.tick()
    const lastKey = (a.lastKey ?? null) as string | null
    core.db.run(
      'INSERT OR REPLACE INTO import_state (store, last_key, done) VALUES (?, ?, ?)',
      a.store as string,
      lastKey,
      a.done === true ? 1 : 0,
    )
    return { store: a.store, lastKey, done: a.done === true }
  }

  const purge = (tx: Tx, a: Args, owner: string): unknown => {
    let removed = 0
    for (const table of SYNCED) {
      const where = 'WHERE owner_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?'
      const n = Number(
        core.db.get(`SELECT COUNT(*) AS n FROM ${table} ${where}`, owner, a.before as number)!.n,
      )
      tx.tick(n)
      core.db.run(`DELETE FROM ${table} ${where}`, owner, a.before as number)
      removed += n
    }
    return { removed }
  }

  // The scrub of old tombstones, and then of the sessions left beside a chat's: table by table in
  // primary-key order, `limit` rows looked at a call. It takes every owner's rows.
  const scrub = (tx: Tx, a: Args): unknown => {
    const limit = (a.limit ?? PAGE_DEFAULT) as number
    const from = typeof a.cursor === 'string' ? placeOf(a.cursor) : undefined
    let looked = 0
    let scrubbed = 0
    let last: (string | number)[] = []
    for (let i = from?.table ?? 0; i < SCRUBBED.length; i += 1) {
      const table = SCRUBBED[i]!
      const keys = keysOf(table)
      const selected = keys.map((k) => (k === 'seq' ? k : text(k))).join(', ')
      const order = keys.map((k) => `${table}.${k}`).join(', ')
      const resumed = from !== undefined && from.table === i
      // What there is to do with a row: blank a tombstone that holds something, or remove a
      // session row beside a chat's tombstone (a session with no chat row is not a deleted chat's).
      const session = table === 'session_messages'
      const todo = session
        ? 'EXISTS (SELECT 1 FROM chats c WHERE c.owner_id = session_messages.owner_id ' +
          'AND c.id = session_messages.session_id AND c.deleted_at IS NOT NULL)'
        : `deleted_at IS NOT NULL AND (${holdsSomething(table as SyncedTable)})`
      const rows = core.db.all(
        `SELECT ${selected}, ${todo} AS held FROM ${table} ` +
          (resumed ? `WHERE (${order}) > (${keys.map(() => '?').join(', ')}) ` : '') +
          `ORDER BY ${order} LIMIT ?`,
        // One more than there is room for says whether rows are left.
        ...(resumed ? from.pk : []),
        limit - looked + 1,
      )
      for (const row of rows) {
        if (looked === limit) {
          return { scrubbed, next: encodeCursor('tombstones.scrub', '', last) }
        }
        looked += 1
        last = [table, ...keys.map((k) => row[k] as string | number)]
        if (row.held !== 1) continue
        tx.tick()
        const at = keys.map((k) => `${k} = ?`).join(' AND ')
        const key = keys.map((k) => row[k]!)
        if (session) {
          core.db.run(`DELETE FROM ${table} WHERE ${at}`, ...key)
        } else {
          // `deleted_at` again: no statement here may blank a live row.
          core.db.run(
            `UPDATE ${table} SET ${blankSet(table as SyncedTable)} WHERE ${at} ` +
              'AND deleted_at IS NOT NULL',
            ...key,
          )
        }
        scrubbed += 1
      }
    }
    return { scrubbed }
  }

  return {
    reads: {
      'search.docs': docs,
      'search.chunks': chunks,
      'vectors.model': model,
      'vectors.list': vectorsList,
      'vectors.get': vectorsGet,
      'importState.get': importGet,
    },
    writes: {
      'search.putDoc': putDoc,
      'search.deleteDoc': deleteDoc,
      'vectors.setModel': setModel,
      'vectors.put': vectorsPut,
      'vectors.keep': vectorsKeep,
      'vectors.delete': vectorsDelete,
      'vectors.clear': vectorsClear,
      'vectors.forget': vectorsForget,
      'importState.set': importSet,
      'tombstones.purge': purge,
      'tombstones.scrub': scrub,
    },
  }
}
