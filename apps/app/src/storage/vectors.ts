// The search index with its vectors on the storage ports (`vectors.*`). `PortKnowledgeStore` is the
// index's store (`knowledge/engine.ts`' `KnowledgeStore`) with the documents and the chunks where
// they are (`knowledge/db.ts`, the database of their own) and the vectors behind the ports, where
// they are kept by the hash of the text they were made of, not by chunk.
//
// Nothing is removed as text leaves the index: another document may hold the same text, and one
// worker does not know what another wrote, or what a rebuild has not reached yet. The vectors of
// text no document holds go at the end of a pass over every document (`keepIndexed`), by the text
// as it is stored then, under a lock that a write of vectors takes too.
//
// A vector belongs to its text and the model, not to the index: clearing the index to build it
// again (another format or tokenizer; the first start after the move) keeps them all, and no
// unchanged text is embedded - and paid for - again. They also all go when the model changes and
// when the person turns the search off.
import {
  base64ToBytes,
  bytesToBase64,
  webLocksAvailable,
  withWebLock,
} from '@dudko.dev/agent-store-indexeddb'
import type { IndexMeta, KnowledgeStore, StoredChunk, StoredDoc } from '../knowledge/engine.ts'
import { textHash, type StoredVector } from '../knowledge/vectors.ts'
import { asObject, unknownOp, type PlainObject, type PortBackend } from './ports.ts'

/** The most hashes one `vectors.get` takes (the contract's cap). */
const BATCH = 500

/** An owner that keeps nothing: the calls that ask what a backend can do leave no row behind. */
const PROBE = 'vectors-probe'

/** One sweep or write of vectors at a time, across the workers of all tabs. */
const SWEEP_LOCK = 'agent-app-vectors'
const sweeping = <T>(job: () => Promise<T>): Promise<T> =>
  webLocksAvailable() ? (withWebLock(SWEEP_LOCK, job) as Promise<T>) : job()

/** Why "Search by meaning" cannot work on a backend that lacks what it needs. */
export const NO_VECTORS = 'this storage cannot forget its vectors or read single ones'

/** A vector as the ports hold it: its numbers as little-endian float32. */
const encode = (v: Float32Array): string => {
  const bytes = new Uint8Array(v.length * 4)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < v.length; i += 1) view.setFloat32(i * 4, v[i]!, true)
  return bytesToBase64(bytes)
}

const decode = (item: PlainObject): Float32Array | undefined => {
  const bytes = typeof item.vec === 'string' ? base64ToBytes(item.vec) : null
  if (!bytes || bytes.length === 0 || bytes.length % 4 !== 0) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.length / 4)
  for (let i = 0; i < out.length; i += 1) out[i] = view.getFloat32(i * 4, true)
  return out
}

const batches = <T>(all: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) =>
    all.slice(i * BATCH, (i + 1) * BATCH),
  )

/**
 * Every vector and their model forgotten, in one step: a write still on its way, from any tab's
 * worker, is refused. For the page too ("Search by meaning" or the whole search turned off). A
 * backend that cannot forget has its vectors cleared - nothing here writes to such a one again.
 */
export const forgetVectors = async (backend: PortBackend): Promise<void> => {
  try {
    await backend.call('vectors.forget', {})
  } catch (e) {
    if (!unknownOp(e, 'vectors.forget')) throw e
    await backend.call('vectors.clear', {}).catch((error: unknown) => {
      if (!unknownOp(error, 'vectors.clear')) throw error
    })
  }
}

interface Held {
  id: string
  doc: string
  hash: string
}

export class PortKnowledgeStore implements KnowledgeStore {
  private readonly disk: KnowledgeStore
  private readonly backend: PortBackend
  /** The chunks of each document as this worker knows them: the hash of each one's text. */
  private readonly docsHeld = new Map<string, Map<string, string>>()
  /** The document of each chunk held. */
  private readonly docOf = new Map<string, string>()
  private listed = false
  /** Text may have left the index since the last sweep (at first: unknown). */
  private loose = true
  private probe: Promise<boolean> | undefined

  constructor(disk: KnowledgeStore, backend: PortBackend) {
    this.disk = disk
    this.backend = backend
  }

  /** Why vectors cannot be kept here (`NO_VECTORS`), or undefined when they can. */
  async unsupported(): Promise<string | undefined> {
    return (await this.supported()) ? undefined : NO_VECTORS
  }

  private supported(): Promise<boolean> {
    return (this.probe ??= this.ask().catch((e: unknown) => {
      this.probe = undefined
      throw e
    }))
  }

  /**
   * Both of the optional operations used, or neither: each asked with nothing to do, under an owner
   * that keeps nothing - no row is made for it. (A refusal of bad arguments would not say: a
   * backend checks the arguments before it looks whether it has the operation.)
   */
  private async ask(): Promise<boolean> {
    const owner = PROBE
    const calls: [string, Record<string, unknown>][] = [
      ['vectors.get', { owner, model: '-', hashes: [] }],
      ['vectors.forget', { owner }],
    ]
    for (const [op, args] of calls) {
      try {
        await this.backend.call(op, args)
      } catch (e) {
        if (unknownOp(e, op)) return false
        throw e
      }
    }
    return true
  }

  private hold(doc: string, chunks: Map<string, string>): void {
    this.release(doc)
    if (chunks.size === 0) return
    this.docsHeld.set(doc, chunks)
    for (const id of chunks.keys()) this.docOf.set(id, doc)
  }

  private release(doc: string): void {
    for (const id of this.docsHeld.get(doc)?.keys() ?? []) this.docOf.delete(id)
    this.docsHeld.delete(doc)
  }

  meta(): Promise<IndexMeta | undefined> {
    return this.disk.meta()
  }

  private clearHeld(): void {
    this.docsHeld.clear()
    this.docOf.clear()
  }

  /** The index only: the vectors stay, for the text to come back. */
  async reset(meta: IndexMeta): Promise<void> {
    await this.disk.reset(meta)
    this.clearHeld()
    this.listed = true
    this.loose = true
  }

  docs(): Promise<StoredDoc[]> {
    return this.disk.docs()
  }

  async eachChunk(each: (chunk: StoredChunk) => void): Promise<void> {
    const found = new Map<string, Map<string, string>>()
    await this.disk.eachChunk((c) => {
      let chunks = found.get(c.doc)
      if (!chunks) found.set(c.doc, (chunks = new Map()))
      chunks.set(c.id, textHash(c.text))
      each(c)
    })
    this.clearHeld()
    for (const [doc, chunks] of found) this.hold(doc, chunks)
    this.listed = true
  }

  private async list(): Promise<void> {
    if (!this.listed) await this.eachChunk(() => {})
  }

  chunk(id: string): Promise<StoredChunk | undefined> {
    return this.disk.chunk(id)
  }

  async replace(doc: StoredDoc, chunks: StoredChunk[]): Promise<void> {
    await this.list()
    const next = new Map(chunks.map((c) => [c.id, textHash(c.text)]))
    const texts = new Set(next.values())
    if ([...(this.docsHeld.get(doc.key)?.values() ?? [])].some((h) => !texts.has(h)))
      this.loose = true
    await this.disk.replace(doc, chunks)
    this.hold(doc.key, next)
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    this.loose = true
    await this.disk.remove(keys)
    for (const key of keys) this.release(key)
  }

  async vectorModel(): Promise<string | undefined> {
    if (!(await this.supported())) return undefined
    const model = asObject(await this.backend.call('vectors.model', {}))?.model
    return typeof model === 'string' ? model : undefined
  }

  /** Unlike the old store, the model already current keeps its vectors. */
  async resetVectors(model: string | undefined): Promise<void> {
    if (model === undefined) return forgetVectors(this.backend)
    if (!(await this.supported())) {
      throw Object.assign(new Error(NO_VECTORS), { name: 'VectorsUnsupported' })
    }
    await this.backend.call('vectors.setModel', { model })
  }

  /** The vectors there are of these chunks, under the model current now. */
  private async found(chunks: Held[], each: (vector: StoredVector) => void): Promise<void> {
    const model = await this.vectorModel()
    if (model === undefined) return
    const byHash = new Map<string, Held[]>()
    for (const c of chunks) {
      const same = byHash.get(c.hash)
      if (same) same.push(c)
      else byHash.set(c.hash, [c])
    }
    for (const hashes of batches([...byHash.keys()])) {
      const got = asObject(await this.backend.call('vectors.get', { model, hashes }))
      for (const item of (got?.items ?? []) as PlainObject[]) {
        const v = decode(item)
        const hash = String(item.textHash)
        if (!v) continue
        for (const c of byHash.get(hash) ?? []) each({ id: c.id, doc: c.doc, model, hash, v })
      }
    }
  }

  async eachVector(each: (vector: StoredVector) => void): Promise<void> {
    await this.list()
    const all: Held[] = []
    for (const [doc, chunks] of this.docsHeld)
      for (const [id, hash] of chunks) all.push({ id, doc, hash })
    await this.found(all, each)
  }

  /**
   * Of the chunks as this worker holds them: the engine asks only for those, and takes a vector
   * only for the text it holds, so none is read from the disk for this.
   */
  async vectorsOf(ids: readonly string[]): Promise<StoredVector[]> {
    await this.list()
    const held = ids.flatMap((id) => {
      const doc = this.docOf.get(id)
      const hash = doc === undefined ? undefined : this.docsHeld.get(doc)?.get(id)
      return hash === undefined ? [] : [{ id, doc: doc!, hash }]
    })
    const out: StoredVector[] = []
    if (held.length) await this.found(held, (v) => out.push(v))
    return out
  }

  /**
   * The end of a pass over every document there is to index (`all`): the vectors of text no
   * document holds are removed. Only where the index has every one of them - before a rebuild has
   * seen them all their vectors would go, and be paid for again - and only when text may have left
   * since the last time. The text is read as stored now, another tab's writes too. False: not done.
   */
  async keepIndexed(all: readonly string[]): Promise<boolean> {
    if (!this.loose) return true
    if (!(await this.supported())) return false
    return sweeping(async () => {
      const indexed = new Set((await this.disk.docs()).map((doc) => doc.key))
      if (!all.every((key) => indexed.has(key))) return false
      await this.eachChunk(() => {})
      const texts = new Set([...this.docsHeld.values()].flatMap((held) => [...held.values()]))
      await this.backend.call('vectors.keep', { hashes: [...texts] })
      this.loose = false
      return true
    })
  }

  async putVectors(model: string, vectors: readonly StoredVector[]): Promise<boolean> {
    if (!vectors.length) return true
    if (!(await this.supported())) return false
    const byHash = new Map(vectors.map((v) => [v.hash, v]))
    const items = [...byHash.values()].map((v) => ({
      textHash: v.hash,
      dim: v.v.length,
      vec: encode(v.v),
    }))
    try {
      await sweeping(() => this.backend.call('vectors.put', { model, items }))
      return true
    } catch (e) {
      // Turned off, or another model, since: by any tab.
      if ((e as { code?: unknown } | null)?.code === 'model_mismatch') return false
      throw e
    }
  }
}
