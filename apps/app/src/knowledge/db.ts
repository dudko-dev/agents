import { STORAGE } from '../storage.ts'
import type { IndexMeta, KnowledgeStore, StoredChunk, StoredDoc } from './engine.ts'

/**
 * The index on disk: the reserved database `STORAGE.knowledge`, opened in the index's Web Worker
 * only. Three stores - `meta` (the format and the tokenizer), `docs` (what each document is),
 * `chunks` (each piece's text and words, by document). It can be built again from the files and
 * the chats, so it is never in a backup; "Delete everything" deletes it with the rest.
 *
 * When another tab deletes the database (or a newer app upgrades it), the connection is closed at
 * once - the deletion is never held up by this worker - and the worker does nothing more
 * (`onClosed`): a later write would make the database again.
 */

const DB = STORAGE.knowledge
const VERSION = 1
const META = 'meta'
const DOCS = 'docs'
const CHUNKS = 'chunks'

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
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: 'key' })
        if (!db.objectStoreNames.contains(CHUNKS))
          db.createObjectStore(CHUNKS, { keyPath: 'id' }).createIndex('doc', 'doc')
      }
      req.onsuccess = () => {
        const db = req.result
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
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('blocked'))
    })
    this.opened.catch(() => {
      this.opened = undefined
    })
    return this.opened
  }

  async meta(): Promise<IndexMeta | undefined> {
    const db = await this.db()
    return (await result(db.transaction(META).objectStore(META).get('index'))) as
      | IndexMeta
      | undefined
  }

  async reset(meta: IndexMeta): Promise<void> {
    const db = await this.db()
    const t = db.transaction([META, DOCS, CHUNKS], 'readwrite')
    t.objectStore(DOCS).clear()
    t.objectStore(CHUNKS).clear()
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
      | StoredChunk
      | undefined
  }

  /** Delete the chunks of these documents (and the documents) inside `t`. */
  private dropIn(t: IDBTransaction, keys: readonly string[]): void {
    const chunks = t.objectStore(CHUNKS)
    for (const key of keys) {
      t.objectStore(DOCS).delete(key)
      const ids = chunks.index('doc').getAllKeys(IDBKeyRange.only(key))
      ids.onsuccess = () => {
        for (const id of ids.result) chunks.delete(id)
      }
    }
  }

  async replace(doc: StoredDoc, list: StoredChunk[]): Promise<void> {
    const db = await this.db()
    const t = db.transaction([DOCS, CHUNKS], 'readwrite')
    const chunks = t.objectStore(CHUNKS)
    const old = chunks.index('doc').getAllKeys(IDBKeyRange.only(doc.key))
    // The old chunks go before the new ones are written, in the same transaction.
    old.onsuccess = () => {
      for (const id of old.result) chunks.delete(id)
      t.objectStore(DOCS).put(doc)
      for (const c of list) chunks.put(c)
    }
    await done(t)
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    const db = await this.db()
    const t = db.transaction([DOCS, CHUNKS], 'readwrite')
    this.dropIn(t, keys)
    await done(t)
  }
}
