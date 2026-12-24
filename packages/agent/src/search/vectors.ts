import { EMBEDDING_LIMITS } from './limits.ts'
import type { Scored } from './rank.ts'

/**
 * The semantic side of the index ("Search by meaning"): each chunk's vector, made by the person's
 * embedding model from the chunk's text, kept in the index's own database and in the worker's
 * memory, and the cosine similarity of a query's vector to them. Pure: the worker and the tests
 * run the same code. No network: the vectors are made on the page (`service.ts` → the embedder)
 * and handed in.
 *
 * A vector belongs to ONE chunk as it was when it was embedded (`hash` of its text) and to ONE
 * model (`model`: the provider, the model and the size asked). A chunk whose text changed, or that
 * is gone, drops its vector; another model clears them all (`engine.ts`, `db.ts`).
 */

/** A vector as stored: whose chunk, which text of it, which model, the numbers (unit length). */
export interface StoredVector {
  id: string
  doc: string
  model: string
  hash: string
  v: Float32Array
}

/** The longest vector taken (the largest models make 3,072 numbers). */
export const MAX_DIMENSIONS = 4_096

/** A short hash of a chunk's text (two FNV-1a 32-bit runs): what says the text is still the one embedded. */
export const textHash = (text: string): string => {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ text.length
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13)
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${text.length.toString(36)}`
}

/** A vector at unit length, or undefined when it is not one (empty, too long, not finite, zero). */
export const unitVector = (values: ArrayLike<number>): Float32Array | undefined => {
  const n = values.length
  if (!n || n > MAX_DIMENSIONS) return undefined
  let sum = 0
  for (let i = 0; i < n; i++) {
    const x = values[i]
    if (typeof x !== 'number' || !Number.isFinite(x)) return undefined
    sum += x * x
  }
  if (!(sum > 0)) return undefined
  const norm = Math.sqrt(sum)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = values[i] / norm
  return out
}

/** The cosine similarity of two vectors of unit length (their dot product); 0 when sizes differ. */
export const cosine = (a: Float32Array, b: Float32Array): number => {
  if (a.length !== b.length) return 0
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return dot
}

/**
 * The chunks closest to a query, best first: at most `candidates`, only those within
 * `relativeCut` of the best (an embedding ranks every chunk; the tail is noise for the fusion),
 * and none under `floor` - the model's absolute floor (`semanticFloor`): without it the best of
 * unrelated chunks would always be "found", and a query that matches nothing would get hits.
 */
export const semanticCut = (
  scored: readonly Scored[],
  floor: number,
  candidates: number = EMBEDDING_LIMITS.candidates,
  relativeCut: number = EMBEDDING_LIMITS.relativeCut,
): Scored[] => {
  const sorted = [...scored].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  const best = sorted[0]?.score ?? 0
  if (!(best > 0) || !(best >= floor)) return []
  const cut = Math.max(floor, best * relativeCut)
  return sorted.filter((s) => s.score >= cut).slice(0, candidates)
}

/** The vectors of the index in memory, of one model. */
export class VectorIndex {
  model: string | undefined
  private readonly byId = new Map<string, { doc: string; hash: string; v: Float32Array }>()

  get size(): number {
    return this.byId.size
  }

  /** The length of the vectors held (they are all one length), or undefined when there are none. */
  get dimensions(): number | undefined {
    for (const e of this.byId.values()) return e.v.length
    return undefined
  }

  /** Whether `id` has a vector of its text as it is now. */
  has(id: string, hash: string): boolean {
    return this.byId.get(id)?.hash === hash
  }

  put(vector: StoredVector): void {
    this.byId.set(vector.id, { doc: vector.doc, hash: vector.hash, v: vector.v })
  }

  /** The ids of a document's vectors. */
  idsOf(doc: string): string[] {
    return [...this.byId].filter(([, e]) => e.doc === doc).map(([id]) => id)
  }

  drop(id: string): void {
    this.byId.delete(id)
  }

  clear(model?: string): void {
    this.byId.clear()
    this.model = model
  }

  /** The chunks close enough to `query` (unit length), the accepted ones only (`semanticCut`). */
  rank(query: Float32Array, accept: (id: string, doc: string) => boolean, floor: number): Scored[] {
    const out: Scored[] = []
    for (const [id, e] of this.byId) {
      if (e.v.length !== query.length || !accept(id, e.doc)) continue
      out.push({ id, doc: e.doc, score: cosine(query, e.v) })
    }
    return semanticCut(out, floor)
  }
}
