import { KNOWLEDGE_LIMITS } from './limits.ts'
import { expandsAsPrefix } from './tokenize.ts'

/**
 * The ranking: BM25F over two fields of each chunk - its BODY (the chunk's words) and its TITLE
 * (the file's path or the chat's title, and the heading the chunk is under) - in memory, built
 * from what the index stores. Pure: the worker and the tests run the same code.
 *
 * The semantic ranking ("Search by meaning", `vectors.ts`) joins here: `rank` gives BM25F's list,
 * the vectors' cosine similarity a second list of the same chunk ids, and `fuseRankings` joins
 * them by reciprocal rank fusion. Without the second list BM25F's comes back as it is.
 */

/** A chunk as the ranking knows it: its id, whose it is, and its words per field. */
export interface RankedChunk {
  /** `<doc key>#<n>` - unique in the index. */
  id: string
  /** The document: `file:/path` or `chat:<id>`. */
  doc: string
  kind: 'file' | 'chat'
  /** Body words with how often each occurs (parallel arrays). */
  terms: readonly string[]
  counts: readonly number[]
  /** All the body's words (with repeats): the field's length. */
  length: number
  /** The title field's words (repeats kept): the doc's title and the chunk's heading. */
  title: readonly string[]
}

/** A chunk's score for a query. */
export interface Scored {
  id: string
  doc: string
  score: number
}

/** BM25F's constants: saturation, and how much length counts per field. Title words weigh more. */
export const BM25 = { k1: 1.2, bodyB: 0.75, titleB: 0.5, bodyWeight: 1, titleWeight: 2.5 } as const

interface Slot {
  chunk: RankedChunk
  titleCounts: Map<string, number>
}

/**
 * The index in memory: the postings of every word, per field. Chunks are added and removed by
 * document (a file written again replaces its chunks; one deleted takes them away).
 */
export class SearchIndex {
  private readonly slots = new Map<string, Slot>()
  private readonly byDoc = new Map<string, string[]>()
  /** word → chunk id → (body count, title count) */
  private readonly postings = new Map<string, Map<string, { body: number; title: number }>>()
  private bodyTotal = 0
  private titleTotal = 0
  private sortedTerms: string[] | undefined

  get size(): number {
    return this.slots.size
  }

  get documents(): number {
    return this.byDoc.size
  }

  has(doc: string): boolean {
    return this.byDoc.has(doc)
  }

  /** A chunk by its id. */
  chunk(id: string): RankedChunk | undefined {
    return this.slots.get(id)?.chunk
  }

  /** The document's chunks, replacing what it had. */
  put(doc: string, chunks: readonly RankedChunk[]): void {
    this.remove(doc)
    if (!chunks.length) return
    this.byDoc.set(
      doc,
      chunks.map((c) => c.id),
    )
    for (const chunk of chunks) {
      const titleCounts = new Map<string, number>()
      for (const t of chunk.title) titleCounts.set(t, (titleCounts.get(t) ?? 0) + 1)
      this.slots.set(chunk.id, { chunk, titleCounts })
      this.bodyTotal += chunk.length
      this.titleTotal += chunk.title.length
      chunk.terms.forEach((term, i) => (this.post(term, chunk.id).body += chunk.counts[i]))
      for (const [term, n] of titleCounts) this.post(term, chunk.id).title += n
    }
    this.sortedTerms = undefined
  }

  private post(term: string, id: string): { body: number; title: number } {
    let list = this.postings.get(term)
    if (!list) this.postings.set(term, (list = new Map()))
    let entry = list.get(id)
    if (!entry) list.set(id, (entry = { body: 0, title: 0 }))
    return entry
  }

  remove(doc: string): void {
    const ids = this.byDoc.get(doc)
    if (!ids) return
    this.byDoc.delete(doc)
    for (const id of ids) {
      const slot = this.slots.get(id)
      if (!slot) continue
      this.slots.delete(id)
      this.bodyTotal -= slot.chunk.length
      this.titleTotal -= slot.chunk.title.length
      for (const term of new Set([...slot.chunk.terms, ...slot.titleCounts.keys()])) {
        const list = this.postings.get(term)
        list?.delete(id)
        if (list && list.size === 0) this.postings.delete(term)
      }
    }
    this.sortedTerms = undefined
  }

  clear(): void {
    this.slots.clear()
    this.byDoc.clear()
    this.postings.clear()
    this.bodyTotal = 0
    this.titleTotal = 0
    this.sortedTerms = undefined
  }

  /** The words of the index that begin with `prefix` (not `prefix` itself), at most `max`. */
  prefixed(prefix: string, max: number): string[] {
    const terms = (this.sortedTerms ??= [...this.postings.keys()].sort())
    let lo = 0
    let hi = terms.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (terms[mid] < prefix) lo = mid + 1
      else hi = mid
    }
    const out: string[] = []
    for (let i = lo; i < terms.length && out.length < max && terms[i].startsWith(prefix); i++)
      if (terms[i] !== prefix) out.push(terms[i])
    return out
  }

  /**
   * The chunks that match `terms`, best first, by BM25F. A word of 4 letters or more of a script
   * with spaces also matches the words it begins, at `prefixWeight` (no stemming: this is what
   * finds "gardens" for "garden", "договора" for "договор"). `accept` narrows by chunk.
   */
  rank(
    terms: readonly string[],
    options: { accept?: (chunk: RankedChunk) => boolean; prefix?: boolean } = {},
  ): Scored[] {
    const n = this.slots.size
    if (!n || !terms.length) return []
    const avgBody = this.bodyTotal / n || 1
    const avgTitle = this.titleTotal / n || 1
    const weighted = new Map<string, number>()
    for (const term of terms) {
      weighted.set(term, Math.max(weighted.get(term) ?? 0, 1))
      if (options.prefix !== false && expandsAsPrefix(term))
        for (const longer of this.prefixed(term, KNOWLEDGE_LIMITS.maxPrefixTerms))
          if (!weighted.has(longer)) weighted.set(longer, KNOWLEDGE_LIMITS.prefixWeight)
    }
    const scores = new Map<string, number>()
    for (const [term, weight] of weighted) {
      const list = this.postings.get(term)
      if (!list) continue
      const idf = Math.log(1 + (n - list.size + 0.5) / (list.size + 0.5))
      for (const [id, tf] of list) {
        const slot = this.slots.get(id)!
        if (options.accept && !options.accept(slot.chunk)) continue
        const body = tf.body / (1 - BM25.bodyB + (BM25.bodyB * slot.chunk.length) / avgBody)
        const title =
          tf.title / (1 - BM25.titleB + (BM25.titleB * slot.chunk.title.length) / avgTitle)
        const f = BM25.bodyWeight * body + BM25.titleWeight * title
        scores.set(id, (scores.get(id) ?? 0) + weight * idf * ((f * (BM25.k1 + 1)) / (BM25.k1 + f)))
      }
    }
    return [...scores]
      .map(([id, score]) => ({ id, doc: this.slots.get(id)!.chunk.doc, score }))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  }
}

/**
 * Join rankings of the same chunks by reciprocal rank fusion: each list adds 1 / (k + rank) for
 * a chunk it has. With ONE list (BM25F's alone - "Search by meaning" off, or no query vector)
 * that list comes back as it is, its scores kept, so a hit's score is BM25's. With the semantic
 * list beside it, a chunk either finds is ranked, one both find higher.
 */
export const fuseRankings = (rankings: readonly (readonly Scored[])[], k = 60): Scored[] => {
  const lists = rankings.filter((r) => r.length > 0)
  if (lists.length <= 1) return [...(lists[0] ?? [])]
  const fused = new Map<string, Scored>()
  for (const list of lists)
    list.forEach((s, i) => {
      const was = fused.get(s.id)
      fused.set(s.id, { id: s.id, doc: s.doc, score: (was?.score ?? 0) + 1 / (k + i + 1) })
    })
  return [...fused.values()].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
}

/** The best of a ranking, at most `perDoc` chunks of one document, at most `limit` in all. */
export const topHits = (ranked: readonly Scored[], limit: number, perDoc: number): Scored[] => {
  const out: Scored[] = []
  const count = new Map<string, number>()
  for (const s of ranked) {
    if (out.length >= limit) break
    const c = count.get(s.doc) ?? 0
    if (c >= perDoc) continue
    count.set(s.doc, c + 1)
    out.push(s)
  }
  return out
}
