// The derived data (the search index, the vectors), the progress of a move from an older store, the
// collector of tombstones and the scrub: of old tombstones and of deleted chats' sessions.
import type { StoreCore, Tx } from './core.ts'
import { encodeCursor, readCursor } from './cursor.ts'
import { top } from './keys.ts'
import { asInt, readOp, writeOp, type Op } from './op.ts'
import {
  base64ToBytes,
  bytesToBase64,
  compareCodePoints,
  ErrorCode,
  PAGE_DEFAULT,
  StorageError,
} from './ports.ts'
import { table, type Row } from './tables.ts'
import { blanked, isBlank, SYNCED } from './tombstone.ts'

export const opsOfSearch = (c: StoreCore): Record<string, Op> => {
  const docsT = table('search_docs')
  const chunksT = table('search_chunks')
  const vectors = table('vectors')
  const state = table('owner_state')
  const importT = table('import_state')
  const chats = table('chats')

  // ---- the search index

  /** Removes a document and its chunks; whether the document was there. */
  const dropDoc = async (tx: Tx, owner: string, key: string): Promise<boolean> => {
    const had = (await tx.get(docsT, [owner, key])) !== null
    const chunks = await tx.count(chunksT, { lower: [owner, key], upper: [owner, key, top] })
    tx.tick(chunks)
    await tx.delPrefix(chunksT, [owner, key])
    if (had) {
      tx.tick()
      await tx.del(docsT, [owner, key])
    }
    return had
  }

  const putDoc: Op['run'] = async (tx, a, owner) => {
    const key: string = a.key
    await dropDoc(tx, owner, key)
    tx.tick()
    await tx.put(docsT, { owner_id: owner, key, kind: a.kind, stamp: a.stamp })
    const chunks = a.chunks as { text: string; terms: string; textHash: string }[]
    for (let n = 0; n < chunks.length; n += 1) {
      const ch = chunks[n]!
      tx.tick()
      await tx.put(chunksT, {
        owner_id: owner,
        doc: key,
        n,
        text: ch.text,
        terms: ch.terms,
        text_hash: ch.textHash,
      })
    }
    return { chunks: chunks.length }
  }

  const deleteDoc: Op['run'] = async (tx, a, owner) => ({
    deleted: await dropDoc(tx, owner, a.key),
  })

  const docs: Op['run'] = (tx, a, owner) =>
    c.page(tx, 'search.docs', a, owner, {
      types: 's',
      t: docsT,
      lower: [owner],
      upper: [owner, top],
      seek: (after) => [owner, after[0]!],
      item: (r) => ({ key: r.key, kind: r.kind, stamp: r.stamp }),
      keyOf: (r) => [r.key],
    })

  const chunks: Op['run'] = (tx, a, owner) => {
    const doc = (a.doc ?? null) as string | null
    const base = doc === null ? [owner] : [owner, doc]
    return c.page(tx, 'search.chunks', a, owner, {
      types: 'sn',
      t: chunksT,
      lower: base,
      upper: [...base, top],
      seek: (after) => [owner, after[0]!, after[1]!],
      item: (r) => ({ doc: r.doc, n: r.n, text: r.text, terms: r.terms, textHash: r.text_hash }),
      keyOf: (r) => [r.doc, r.n],
    })
  }

  // ---- vectors

  const current = async (tx: Tx, owner: string): Promise<string | null> =>
    ((await tx.get(state, [owner]))?.vectors_model as string | null | undefined) ?? null

  const model: Op['run'] = async (tx, _a, owner) => ({ model: await current(tx, owner) })

  const setModel: Op['run'] = async (tx, a, owner) => {
    const next: string = a.model
    if ((await current(tx, owner)) === next) return { model: next, cleared: 0 }
    const had = await tx.count(vectors, { lower: [owner], upper: [owner, top] })
    tx.tick(had)
    await tx.delPrefix(vectors, [owner])
    // Only the model: the owner's counter is the counter of the synced rows.
    const row = await tx.get(state, [owner])
    await tx.put(state, {
      owner_id: owner,
      change_seq: (row?.change_seq as number | undefined) ?? 0,
      vectors_model: next,
    })
    return { model: next, cleared: had }
  }

  const vectorsPut: Op['run'] = async (tx, a, owner) => {
    const want: string = a.model
    const have = await current(tx, owner)
    if (have !== want) {
      throw new StorageError(ErrorCode.modelMismatch, `the current model is ${have}, not ${want}`)
    }
    const items = a.items as { textHash: string; dim: number; vec: string }[]
    const bytes: Uint8Array[] = []
    for (const it of items) {
      const vec = base64ToBytes(it.vec)
      if (vec === null) throw new StorageError(ErrorCode.invalidArgument, 'vec is not base64')
      if (vec.length !== asInt(it.dim) * 4) {
        throw new StorageError(
          ErrorCode.invalidArgument,
          `vec of ${it.textHash} is not ${it.dim} float32 numbers`,
        )
      }
      bytes.push(vec)
    }
    for (let i = 0; i < items.length; i += 1) {
      tx.tick()
      await tx.put(vectors, {
        owner_id: owner,
        model: want,
        text_hash: items[i]!.textHash,
        dim: asInt(items[i]!.dim),
        vec: bytes[i]!,
      })
    }
    return { count: items.length }
  }

  const item = (r: Row) => ({
    textHash: r.text_hash,
    dim: r.dim,
    vec: bytesToBase64(r.vec as Uint8Array),
  })

  // Each hash once, in the contract's order.
  const hashesOf = (hashes: string[]): string[] => [...new Set(hashes)].sort(compareCodePoints)

  const vectorsGet: Op['run'] = async (tx, a, owner) => {
    const want: string = a.model
    if ((await current(tx, owner)) !== want) return { items: [] }
    const items = []
    for (const hash of hashesOf(a.hashes)) {
      const row = await tx.get(vectors, [owner, want, hash])
      if (row !== null) items.push(item(row))
    }
    return { items }
  }

  const vectorsDelete: Op['run'] = async (tx, a, owner) => {
    // Vectors are of the current model only: setting another one empties them.
    const m = await current(tx, owner)
    let removed = 0
    if (m !== null) {
      for (const hash of hashesOf(a.hashes)) {
        if ((await tx.get(vectors, [owner, m, hash])) === null) continue
        tx.tick()
        await tx.del(vectors, [owner, m, hash])
        removed += 1
      }
    }
    return { removed }
  }

  const vectorsForget: Op['run'] = async (tx, _a, owner) => {
    const n = await tx.count(vectors, { lower: [owner], upper: [owner, top] })
    tx.tick(n)
    await tx.delPrefix(vectors, [owner])
    const row = await tx.get(state, [owner])
    if (row !== null && row.vectors_model != null) {
      tx.tick()
      await tx.put(state, {
        owner_id: owner,
        change_seq: row.change_seq as number,
        vectors_model: null,
      })
    }
    return { removed: n }
  }

  const vectorsList: Op['run'] = async (tx, a, owner) => {
    const m = await current(tx, owner)
    return c.page(tx, 'vectors.list', a, owner, {
      types: 's',
      t: vectors,
      // No current model: no vectors (the range [top, top) holds nothing).
      lower: m === null ? [owner, top] : [owner, m],
      upper: m === null ? [owner, top] : [owner, m, top],
      seek: (after) => (m === null ? [owner, top] : [owner, m, after[0]!]),
      item,
      keyOf: (r) => [r.text_hash],
    })
  }

  const vectorsKeep: Op['run'] = async (tx, a, owner) => {
    const keep = new Set<string>(a.hashes)
    const all = await tx.prefixRows(vectors, [owner])
    const drop = all.filter((r) => !keep.has(r.text_hash))
    for (const r of drop) {
      tx.tick()
      await tx.del(vectors, [owner, r.model, r.text_hash])
    }
    return { removed: drop.length }
  }

  const vectorsClear: Op['run'] = async (tx, _a, owner) => {
    const n = await tx.count(vectors, { lower: [owner], upper: [owner, top] })
    tx.tick(n)
    await tx.delPrefix(vectors, [owner])
    return { removed: n }
  }

  // ---- housekeeping

  const importGet: Op['run'] = async (tx, a) => {
    const r = await tx.get(importT, [a.store])
    return r === null ? null : { store: r.store, lastKey: r.last_key, done: r.done === 1 }
  }

  const importSet: Op['run'] = async (tx, a) => {
    tx.tick()
    await tx.put(importT, {
      store: a.store,
      last_key: a.lastKey ?? null,
      done: a.done === true ? 1 : 0,
    })
    return { store: a.store, lastKey: a.lastKey ?? null, done: a.done === true }
  }

  const purge: Op['run'] = async (tx, a, owner) => {
    const before: number = a.before
    let removed = 0
    for (const name of SYNCED) {
      const t = table(name)
      const gone = await tx.prefixRows(t, [owner], {
        where: (r) => r.deleted_at != null && r.deleted_at < before,
      })
      tx.tick(gone.length)
      for (const r of gone)
        await tx.del(
          t,
          t.pk.map((k) => r[k]),
        )
      removed += gone.length
    }
    return { removed }
  }

  // The scrub of old tombstones, and then of the sessions left beside a chat's: table by table in
  // key order, `limit` rows looked at a call. Its cursor is a place: the table and the key of the
  // last row looked at.
  const SCRUBBED = [...SYNCED, 'session_messages'] as const
  const placeOf = (cursor: string): { table: number; pk: (string | number)[] } => {
    const v = readCursor(cursor)
    const i = Array.isArray(v) ? (SCRUBBED as readonly unknown[]).indexOf(v[2]) : -1
    if (
      !Array.isArray(v) ||
      v[0] !== 'tombstones.scrub' ||
      v[1] !== '' ||
      i < 0 ||
      v.length !== 3 + table(SCRUBBED[i]!).pk.length ||
      !table(SCRUBBED[i]!).pk.every(
        (column, part) => typeof v[3 + part] === (column === 'seq' ? 'number' : 'string'),
      )
    ) {
      throw new StorageError(ErrorCode.invalidCursor, 'the cursor is not one this operation gave')
    }
    return { table: i, pk: v.slice(3) as (string | number)[] }
  }

  const scrub: Op['run'] = async (tx, a) => {
    const limit = a.limit == null ? PAGE_DEFAULT : asInt(a.limit)
    const from = typeof a.cursor === 'string' ? placeOf(a.cursor) : null
    let looked = 0
    let scrubbed = 0
    let last: (string | number)[] = []
    // The chat of the session rows at hand (they are side by side): whether it is a tombstone.
    let judged: { owner: string; id: string; deleted: boolean } | null = null
    for (let i = from?.table ?? 0; i < SCRUBBED.length; i += 1) {
      const name = SCRUBBED[i]!
      const t = table(name)
      const resumed = from !== null && from.table === i
      const rows = await tx.scan(t, {
        lower: resumed ? from.pk : [],
        upper: [top],
        lowerOpen: resumed,
        // One more than there is room for says whether rows are left.
        limit: limit - looked + 1,
      })
      for (const row of rows) {
        if (looked === limit) return { scrubbed, next: encodeCursor('tombstones.scrub', '', last) }
        looked += 1
        last = [name, ...t.pk.map((k) => row[k] as string | number)]
        if (name === 'session_messages') {
          const owner = row.owner_id as string
          const id = row.session_id as string
          if (judged === null || judged.owner !== owner || judged.id !== id) {
            // A tombstone and nothing else: a session with no chat row is not a deleted chat's.
            const chat = await tx.get(chats, [owner, id])
            judged = { owner, id, deleted: chat !== null && chat.deleted_at != null }
          }
          if (!judged.deleted) continue
          tx.tick()
          await tx.del(
            t,
            t.pk.map((k) => row[k] as string | number),
          )
          scrubbed += 1
          continue
        }
        if (row.deleted_at == null || isBlank(name, row)) continue
        tx.tick()
        await tx.put(t, blanked(name, row))
        scrubbed += 1
      }
    }
    return { scrubbed }
  }

  return {
    'search.docs': readOp(['search_docs'], docs),
    'search.chunks': readOp(['search_chunks'], chunks),
    'vectors.model': readOp(['owner_state'], model),
    'vectors.list': readOp(['vectors', 'owner_state'], vectorsList),
    'vectors.get': readOp(['vectors', 'owner_state'], vectorsGet),
    'importState.get': readOp(['import_state'], importGet),
    'search.putDoc': writeOp(['search_docs', 'search_chunks'], putDoc),
    'search.deleteDoc': writeOp(['search_docs', 'search_chunks'], deleteDoc),
    'vectors.setModel': writeOp(['vectors'], setModel),
    'vectors.put': writeOp(['vectors'], vectorsPut),
    'vectors.keep': writeOp(['vectors'], vectorsKeep),
    'vectors.clear': writeOp(['vectors'], vectorsClear),
    'vectors.delete': writeOp(['vectors'], vectorsDelete),
    'vectors.forget': writeOp(['vectors'], vectorsForget),
    'importState.set': writeOp(['import_state'], importSet),
    'tombstones.purge': writeOp([...SYNCED], purge),
    'tombstones.scrub': writeOp([...SCRUBBED], scrub),
  }
}
