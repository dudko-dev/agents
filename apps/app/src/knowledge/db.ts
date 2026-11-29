import { STORAGE } from '../storage.ts'
import {
  BLOCKED,
  keptVectors,
  type IndexMeta,
  type KnowledgeStore,
  type StoredChunk,
  type StoredDoc,
} from './engine.ts'
import { EMBEDDING_LIMITS } from './limits.ts'
import type { StoredVector } from './vectors.ts'

/**
 * The index on disk: the reserved database `STORAGE.knowledge`, opened in the index's Web Worker
 * (and by the page only to clear the vectors when "Search by meaning" is turned off: `drop.ts`). Four stores - `meta` (the format and the tokenizer; the model of the vectors), `docs` (what
 * each document is), `chunks` (each piece's text and words, by document), `vectors` (each chunk's
 * vector for "Search by meaning", by document: one model at a time, with the hash of the text it
 * was made of - version 2). It can be built again from the files and the chats (the vectors from
 * the provider, at a cost), so it is never in a backup - a backup carries no vector: they are
 * derived; "Delete everything" deletes it with the rest.
 *
 * When another tab deletes the database (or a newer app upgrades it), the connection is closed at
 * once - the deletion is never held up by this worker - and the worker does nothing more
 * (`onClosed`): a later write would make the database again.
 *
 * The upgrade from version 1 (no vectors) waits while a tab of the older app still holds the
 * database - that app closes its connection on the upgrade's `versionchange`, so the wait is
 * short. One that does not let go within `blockedWaitMs` fails the open as `Blocked`; the open is
 * asked again at the next change (`service.ts`), and the upgrade, still queued, goes on as soon
 * as the other tab lets go.
 */

const blocked = (): Error => {
  const err = new Error('another tab holds the database')
  err.name = BLOCKED
  return err
}

const DB = STORAGE.knowledge
const VERSION = 2
const META = 'meta'
const DOCS = 'docs'
const CHUNKS = 'chunks'
const VECTORS = 'vectors'
/** The key in `meta` of the vectors' model. */
const VECTOR_MODEL = 'vectors'

const done = (t: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error ?? new Error('failed'))
    t.onabort = () => reject(t.error ?? new Error('aborted'))
  })

const result = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

export class IdbKnowledgeStore implements KnowledgeStore {
  private opened: Promise<IDBDatabase> | undefined
  private closed = false
  private readonly onClosed: () => void

  constructor(onClosed: () => void) {
    this.onClosed = onClosed
  }

  private db(): Promise<IDBDatabase> {
    if (this.closed) return Promise.reject(new Error('closed'))
    this.opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION)
      let late: ReturnType<typeof setTimeout> | undefined
      let given = false
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: 'key' })
        if (!db.objectStoreNames.contains(CHUNKS))
          db.createObjectStore(CHUNKS, { keyPath: 'id' }).createIndex('doc', 'doc')
        if (!db.objectStoreNames.contains(VECTORS))
          db.createObjectStore(VECTORS, { keyPath: 'id' }).createIndex('doc', 'doc')
      }
      req.onsuccess = () => {
        clearTimeout(late)
        const db = req.result
        if (given) {
          // The open was given up while blocked: this connection is not used - the next open,
          // made now that nothing blocks it, is.
          db.close()
          return
        }
        db.onversionchange = () => {
          db.close()
          this.closed = true
          this.onClosed()
        }
        db.onclose = () => {
          this.closed = true
          this.onClosed()
        }
        resolve(db)
      }
      req.onerror = () => {
        clearTimeout(late)
        reject(req.error)
      }
      // Another tab holds the database at the older version: wait for it to let go, a while.
      req.onblocked = () => {
        clearTimeout(late)
        late = setTimeout(() => {
          given = true
          reject(blocked())
        }, EMBEDDING_LIMITS.blockedWaitMs)
      }
    })
    this.opened.catch(() => {
      this.opened = undefined
    })
    return this.opened
  }

  async meta(): Promise<IndexMeta | undefined> {
    const db = await this.db()
    return (await result(db.transaction(META).objectStore(META).get('index'))) as
      IndexMeta | undefined
  }

  async reset(meta: IndexMeta): Promise<void> {
    const db = await this.db()
    const t = db.transaction([META, DOCS, CHUNKS, VECTORS], 'readwrite')
    t.objectStore(DOCS).clear()
    t.objectStore(CHUNKS).clear()
    t.objectStore(VECTORS).clear()
    t.objectStore(META).delete(VECTOR_MODEL)
    t.objectStore(META).put(meta, 'index')
    await done(t)
  }

  async docs(): Promise<StoredDoc[]> {
    const db = await this.db()
    return (await result(db.transaction(DOCS).objectStore(DOCS).getAll())) as StoredDoc[]
  }

  async eachChunk(each: (chunk: StoredChunk) => void): Promise<void> {
    const db = await this.db()
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction(CHUNKS).objectStore(CHUNKS).openCursor()
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) return resolve()
        each(cursor.value as StoredChunk)
        cursor.continue()
      }
      req.onerror = () => reject(req.error)
    })
  }

  async chunk(id: string): Promise<StoredChunk | undefined> {
    const db = await this.db()
    return (await result(db.transaction(CHUNKS).objectStore(CHUNKS).get(id))) as
      StoredChunk | undefined
  }

  /** Delete the chunks and vectors of these documents (and the documents) inside `t`. */
  private dropIn(t: IDBTransaction, keys: readonly string[]): void {
    const chunks = t.objectStore(CHUNKS)
    const vectors = t.objectStore(VECTORS)
    for (const key of keys) {
      t.objectStore(DOCS).delete(key)
      const ids = chunks.index('doc').getAllKeys(IDBKeyRange.only(key))
      ids.onsuccess = () => {
        for (const id of ids.result) chunks.delete(id)
      }
      const vids = vectors.index('doc').getAllKeys(IDBKeyRange.only(key))
      vids.onsuccess = () => {
        for (const id of vids.result) vectors.delete(id)
      }
    }
  }

  async replace(doc: StoredDoc, list: StoredChunk[]): Promise<void> {
    const db = await this.db()
    const t = db.transaction([DOCS, CHUNKS, VECTORS], 'readwrite')
    const chunks = t.objectStore(CHUNKS)
    const vectors = t.objectStore(VECTORS)
    const old = chunks.index('doc').getAllKeys(IDBKeyRange.only(doc.key))
    // The old chunks go before the new ones are written, in the same transaction.
    old.onsuccess = () => {
      for (const id of old.result) chunks.delete(id)
      t.objectStore(DOCS).put(doc)
      for (const c of list) chunks.put(c)
    }
    // A vector stays only for a chunk of the same id with the same text; the rest go with them.
    const oldVectors = vectors.index('doc').getAll(IDBKeyRange.only(doc.key))
    oldVectors.onsuccess = () => {
      const had = oldVectors.result as StoredVector[]
      const keep = keptVectors(had, list)
      for (const v of had) if (!keep.has(v.id)) vectors.delete(v.id)
    }
    await done(t)
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    const db = await this.db()
    const t = db.transaction([DOCS, CHUNKS, VECTORS], 'readwrite')
    this.dropIn(t, keys)
    await done(t)
  }

  async vectorModel(): Promise<string | undefined> {
    const db = await this.db()
    const model = await result(db.transaction(META).objectStore(META).get(VECTOR_MODEL))
    return typeof model === 'string' ? model : undefined
  }

  async resetVectors(model: string | undefined): Promise<void> {
    const db = await this.db()
    const t = db.transaction([META, VECTORS], 'readwrite')
    t.objectStore(VECTORS).clear()
    if (model === undefined) t.objectStore(META).delete(VECTOR_MODEL)
    else t.objectStore(META).put(model, VECTOR_MODEL)
    await done(t)
  }

  async eachVector(each: (vector: StoredVector) => void): Promise<void> {
    const db = await this.db()
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction(VECTORS).objectStore(VECTORS).openCursor()
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) return resolve()
        each(cursor.value as StoredVector)
        cursor.continue()
      }
      req.onerror = () => reject(req.error)
    })
  }

  async vectorsOf(ids: readonly string[]): Promise<StoredVector[]> {
    if (!ids.length) return []
    const db = await this.db()
    const store = db.transaction(VECTORS).objectStore(VECTORS)
    const found = await Promise.all(ids.map((id) => result(store.get(id))))
    return found.filter((v): v is StoredVector => !!v)
  }

  async putVectors(model: string, list: readonly StoredVector[]): Promise<boolean> {
    if (!list.length) return true
    const db = await this.db()
    const t = db.transaction([META, VECTORS], 'readwrite')
    let written = false
    // The model as stored NOW, in the same transaction as the writes: a vector is never written
    // after another tab turned "Search by meaning" off or changed its model.
    const stored = t.objectStore(META).get(VECTOR_MODEL)
    stored.onsuccess = () => {
      if (stored.result !== model) return
      written = true
      for (const v of list) t.objectStore(VECTORS).put(v)
    }
    await done(t)
    return written
  }
}
