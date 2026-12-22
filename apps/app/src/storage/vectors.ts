// The search index with its vectors on the storage ports (`vectors.*`). `PortKnowledgeStore` is the
// index's store (`knowledge/engine.ts`' `KnowledgeStore`) with the documents and the chunks where
// they are (`knowledge/db.ts`, the database of their own) and the vectors behind the ports, where
// they are kept by the hash of the text they were made of, not by chunk.
//
// Two writes where the old store has one: what leaves the index loses its vectors FIRST, then its
// text. A death between the two leaves a chunk whose vector is made again, never a vector of text
// that is gone.
//
// A vector belongs to its text and the model, not to the index: clearing the index to build it
// again (another format or tokenizer; the first start after the move) keeps them all, and no
// unchanged text is embedded - and paid for - again. They go when the text leaves a document,
// when the model changes, when the person turns the search off, and by `keepIndexed`.
import { base64ToBytes, bytesToBase64 } from '@dudko.dev/agent-store-indexeddb'
import type { IndexMeta, KnowledgeStore, StoredChunk, StoredDoc } from '../knowledge/engine.ts'
import { textHash, type StoredVector } from '../knowledge/vectors.ts'
import { asObject, unknownOp, type PlainObject, type PortBackend } from './ports.ts'

/** The most hashes one `vectors.get` or `vectors.delete` takes (the contract's cap). */
const BATCH = 500

/** An owner that keeps nothing: the calls that ask what a backend can do change nothing. */
const PROBE = 'vectors-probe'

/** Why "Search by meaning" cannot work on a backend that lacks what it needs. */
export const NO_VECTORS = 'this storage cannot forget, read or remove single vectors'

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

/** The index's store, and what one document's chunks are in it now (`db.ts` has it). */
export type KnowledgeDisk = KnowledgeStore & {
  chunksOf(doc: string): Promise<StoredChunk[]>
}

interface Held {
  id: string
  doc: string
  hash: string
}

export class PortKnowledgeStore implements KnowledgeStore {
  private readonly disk: KnowledgeDisk
  private readonly backend: PortBackend
  /** The chunks of each document as this worker knows them: the hash of each one's text. */
  private readonly docsHeld = new Map<string, Map<string, string>>()
  /** The documents that hold each hash, as this worker knows them. */
  private readonly holders = new Map<string, Set<string>>()
  /** The document of each chunk held. */
  private readonly docOf = new Map<string, string>()
  private listed = false
  private probe: Promise<boolean> | undefined

  constructor(disk: KnowledgeDisk, backend: PortBackend) {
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

  /** All three or none: each asked with nothing to do. */
  private async ask(): Promise<boolean> {
    const owner = PROBE
    const calls: [string, Record<string, unknown>][] = [
      ['vectors.get', { owner, model: '-', hashes: [] }],
      ['vectors.delete', { owner, hashes: [] }],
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
    for (const [id, hash] of chunks) {
      this.docOf.set(id, doc)
      const docs = this.holders.get(hash)
      if (docs) docs.add(doc)
      else this.holders.set(hash, new Set([doc]))
    }
  }

  private release(doc: string): void {
    for (const [id, hash] of this.docsHeld.get(doc) ?? []) {
      this.docOf.delete(id)
      const docs = this.holders.get(hash)
      docs?.delete(doc)
      if (docs?.size === 0) this.holders.delete(hash)
    }
    this.docsHeld.delete(doc)
  }

  /**
   * Removes the vectors of the text that leaves with `docs`: not in `next`, and in no other
   * document. What the documents hold is read from the disk, as another tab's worker writes the
   * same ones; which OTHER documents hold a text is what this worker knows - one it does not know
   * of has its vector made again.
   */
  private async drop(docs: ReadonlySet<string>, next: ReadonlySet<string>): Promise<void> {
    if (!(await this.supported())) return
    const leaving = new Set<string>()
    const chunks = await Promise.all([...docs].map((doc) => this.disk.chunksOf(doc)))
    for (const chunk of chunks.flat()) leaving.add(textHash(chunk.text))
    const gone = [...leaving].filter(
      (hash) => !next.has(hash) && [...(this.holders.get(hash) ?? [])].every((d) => docs.has(d)),
    )
    for (const hashes of batches(gone)) await this.backend.call('vectors.delete', { hashes })
  }

  meta(): Promise<IndexMeta | undefined> {
    return this.disk.meta()
  }

  private clearHeld(): void {
    this.docsHeld.clear()
    this.holders.clear()
    this.docOf.clear()
  }

  /** The index only: the vectors stay, for the text to come back. */
  async reset(meta: IndexMeta): Promise<void> {
    await this.disk.reset(meta)
    this.clearHeld()
    this.listed = true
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
    await this.drop(new Set([doc.key]), new Set(next.values()))
    await this.disk.replace(doc, chunks)
    this.hold(doc.key, next)
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    await this.list()
    await this.drop(new Set(keys), new Set())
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
   * The vectors of text no document holds are removed - only where the index has EVERY document
   * in `all` (all there is to index): before a rebuild has seen them all, their vectors would go
   * and be paid for again. False: nothing removed.
   */
  async keepIndexed(all: readonly string[]): Promise<boolean> {
    if (!(await this.supported())) return false
    const indexed = new Set((await this.disk.docs()).map((doc) => doc.key))
    if (!all.every((key) => indexed.has(key))) return false
    // As stored now, another tab's writes too.
    await this.eachChunk(() => {})
    await this.backend.call('vectors.keep', { hashes: [...this.holders.keys()] })
    return true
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
      await this.backend.call('vectors.put', { model, items })
      return true
    } catch (e) {
      // Turned off, or another model, since: by any tab.
      if ((e as { code?: unknown } | null)?.code === 'model_mismatch') return false
      throw e
    }
  }
}
