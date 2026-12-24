// Documents in, ranked pieces out: the app's index (apps/app/src/knowledge/engine.ts) without its
// storage, its worker and its snippets. The same chunks, words, BM25F and merge with the ranking by
// vectors, so the same order of results (the storage contract's search fixtures). In memory, no I/O:
// the host reads its files and chats, calls its embedding model, and keeps what it wants to keep.
import { chunkChat, chunkFile, type ChatMessageText } from './chunk.ts'
import { EMBEDDING_LIMITS, KNOWLEDGE_LIMITS, semanticFloor, type TextFormat } from './limits.ts'
import { SearchIndex, fuseRankings, topHits, type RankedChunk, type Scored } from './rank.ts'
import { queryTerms, tokenize } from './tokenize.ts'
import { VectorIndex, textHash, unitVector } from './vectors.ts'

export interface FileDocument {
  kind: 'file'
  /** The document's key, unique in the index (the app's is `file:<path>`). */
  key: string
  path: string
  format: TextFormat
  text: string
}

export interface ChatDocument {
  kind: 'chat'
  /** The document's key, unique in the index (the app's is `chat:<id>`). */
  key: string
  chatId: string
  title: string
  updatedAt: number
  messages: readonly ChatMessageText[]
}

export type SearchDocument = FileDocument | ChatDocument

export interface SearchRequest {
  kind: 'file' | 'chat'
  query: string
  /** Results wanted: 8 by default, at least 1, at most 20. */
  limit?: number
  /** Files only: these files, or those under these folders. */
  paths?: readonly string[]
  /** Document keys left out. */
  exclude?: readonly string[]
  /** The query's vector, of the index's vector model: merged with the ranking by words. */
  semantic?: { model: string; vector: readonly number[] }
}

interface IHit {
  /** `<document key>#<its number>`. */
  chunk: string
  doc: string
  /** The piece's first and last line (1-based): of the file, or of the chat's message. */
  from: number
  to: number
  heading: string
  /** The piece as it is in the document. Third-party text: a host that shows it to a model says so. */
  text: string
  score: number
  /** Found by meaning alone: none of the query's words are in it. */
  match?: 'meaning'
}

export interface FileHit extends IHit {
  kind: 'file'
  path: string
}

export interface ChatHit extends IHit {
  kind: 'chat'
  chatId: string
  title: string
  updatedAt: number
  /** The message's place in the chat (`ChatMessageText.index`) and who wrote it. */
  message: number
  role: 'user' | 'assistant'
}

export type SearchHit = FileHit | ChatHit

/** A piece without a vector: what to embed, and the key its vector is kept under. */
export interface PendingText {
  textHash: string
  text: string
}

interface IPiece {
  doc: string
  from: number
  to: number
  heading: string
  text: string
  hash: string
  message?: number
  role?: 'user' | 'assistant'
}

type IDocument = { ids: string[] } & (
  | { kind: 'file'; path: string }
  | { kind: 'chat'; chatId: string; title: string; updatedAt: number }
)

const titleWords = (doc: SearchDocument): string[] =>
  tokenize(
    doc.kind === 'file' ? doc.path.replace(/\.[^./]+$/, '').replace(/[/_.-]+/g, ' ') : doc.title,
  )

const counted = (words: readonly string[]): { terms: string[]; counts: number[] } => {
  const counts = new Map<string, number>()
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1)
  return { terms: [...counts.keys()], counts: [...counts.values()] }
}

/** The search over files and chats: one index, both kinds. */
export class SearchEngine {
  readonly #index = new SearchIndex()
  readonly #docs = new Map<string, IDocument>()
  readonly #pieces = new Map<string, IPiece>()
  // Vectors belong to a text (`textHash`): the pieces of each text, the vector of each embedded
  // text, and the same vectors by piece for the ranking.
  readonly #byText = new Map<string, Set<string>>()
  readonly #made = new Map<string, Float32Array>()
  readonly #vectors = new VectorIndex()

  /** How many pieces the index holds. */
  get size(): number {
    return this.#pieces.size
  }

  /** The model the vectors are of (undefined: none, words alone). */
  get vectorModel(): string | undefined {
    return this.#vectors.model
  }

  /** Index a document, in place of what it had; the number of its pieces. */
  put(document: SearchDocument): number {
    const touched = this.#drop(document.key)
    const chunks =
      document.kind === 'file'
        ? chunkFile(document.text, document.format).map((c) => ({
            ...c,
            message: undefined,
            role: undefined,
          }))
        : chunkChat(document.messages)
    const title = titleWords(document)
    const ids: string[] = []
    const ranked: RankedChunk[] = chunks.map((c, n) => {
      const id = `${document.key}#${n}`
      const hash = textHash(c.text)
      ids.push(id)
      const piece: IPiece = {
        doc: document.key,
        from: c.from,
        to: c.to,
        heading: c.heading,
        text: c.text,
        hash,
        ...(c.message !== undefined ? { message: c.message, role: c.role } : {}),
      }
      this.#pieces.set(id, piece)
      let same = this.#byText.get(hash)
      if (!same) this.#byText.set(hash, (same = new Set()))
      same.add(id)
      const v = this.#made.get(hash)
      if (v) this.#vector(id, v)
      const words = tokenize(c.text)
      return {
        id,
        doc: document.key,
        kind: document.kind,
        ...counted(words),
        length: words.length,
        title: [...title, ...(c.heading ? tokenize(c.heading) : [])],
      }
    })
    this.#docs.set(
      document.key,
      document.kind === 'file'
        ? { ids, kind: 'file', path: document.path }
        : {
            ids,
            kind: 'chat',
            chatId: document.chatId,
            title: document.title,
            updatedAt: document.updatedAt,
          },
    )
    this.#index.put(document.key, ranked)
    this.#forget(touched)
    return ids.length
  }

  /** Take a document out. False: the index does not hold it. */
  remove(key: string): boolean {
    if (!this.#docs.has(key)) return false
    this.#forget(this.#drop(key))
    this.#docs.delete(key)
    this.#index.remove(key)
    return true
  }

  // A document's pieces taken out; the texts they had, whose vectors may now be nobody's.
  #drop(key: string): Set<string> {
    const touched = new Set<string>()
    for (const id of this.#docs.get(key)?.ids ?? []) {
      const { hash } = this.#pieces.get(id)!
      touched.add(hash)
      this.#byText.get(hash)?.delete(id)
      this.#pieces.delete(id)
      this.#vectors.drop(id)
    }
    return touched
  }

  #forget(texts: ReadonlySet<string>): void {
    for (const hash of texts) {
      if (this.#byText.get(hash)?.size) continue
      this.#byText.delete(hash)
      this.#made.delete(hash)
    }
  }

  #vector(id: string, v: Float32Array): void {
    const { doc, hash } = this.#pieces.get(id)!
    this.#vectors.put({ id, doc, model: this.#vectors.model!, hash, v })
  }

  /**
   * The model the vectors are to be of. Another one (or none) drops every vector held: two models'
   * numbers cannot be compared.
   */
  setVectorModel(model: string | undefined): void {
    if (model === this.#vectors.model) return
    this.#made.clear()
    this.#vectors.clear(model)
  }

  /** The texts that wait for a vector, each once, at most `max`. */
  pending(max = Infinity): PendingText[] {
    const out: PendingText[] = []
    if (this.#vectors.model === undefined) return out
    for (const [hash, ids] of this.#byText) {
      if (out.length >= max) break
      if (this.#made.has(hash)) continue
      const [id] = ids
      const text = this.#pieces.get(id)!.text.slice(0, EMBEDDING_LIMITS.maxChunkChars)
      out.push({ textHash: hash, text })
    }
    return out
  }

  /**
   * Vectors of `model` for texts the index holds; how many were taken. One of another model, of a
   * text no piece has now, or that is no vector (empty, zero, not numbers, of another length than
   * those held) is not.
   */
  putVectors(
    model: string,
    items: readonly { textHash: string; vector: ArrayLike<number> }[],
  ): number {
    if (model !== this.#vectors.model) return 0
    let kept = 0
    for (const { textHash: hash, vector } of items) {
      const ids = this.#byText.get(hash)
      const v = unitVector(vector)
      const size = this.#vectors.dimensions
      if (!ids || !v || (size !== undefined && v.length !== size)) continue
      this.#made.set(hash, v)
      for (const id of ids) this.#vector(id, v)
      kept++
    }
    return kept
  }

  /** The best pieces for a query: BM25F, merged with the ranking by vectors when there is one. */
  search(request: SearchRequest): SearchHit[] {
    const terms = queryTerms(
      request.query.slice(0, KNOWLEDGE_LIMITS.maxQueryChars),
      KNOWLEDGE_LIMITS.maxQueryTerms,
    )
    if (!terms.length && !request.semantic) return []
    const exclude = new Set(request.exclude ?? [])
    const folders = request.paths?.map((p) =>
      p === '/' ? '/' : `${p.replace(/(?<!\/)\/+$/, '')}/`,
    )
    const accept = (c: RankedChunk): boolean => {
      if (c.kind !== request.kind || exclude.has(c.doc)) return false
      if (!folders?.length) return true
      const doc = this.#docs.get(c.doc)!
      // As in the app: a chat has no path, and `paths` (for files) then looks at its title.
      const path = doc.kind === 'file' ? doc.path : doc.title
      return folders.some((f) => f === '/' || path.startsWith(f) || `${path}/` === f)
    }
    const lexical = this.#index.rank(terms, { accept })
    const model = this.#vectors.model
    const query =
      request.semantic && request.semantic.model === model
        ? unitVector(request.semantic.vector)
        : undefined
    const semantic: Scored[] =
      query && query.length === this.#vectors.dimensions
        ? this.#vectors.rank(
            query,
            (id) => {
              const slot = this.#index.chunk(id)
              return slot !== undefined && accept(slot)
            },
            semanticFloor(model),
          )
        : []
    const byWords = new Set(lexical.map((l) => l.id))
    const limit = Math.max(
      1,
      Math.min(
        KNOWLEDGE_LIMITS.maxHits,
        Math.floor(request.limit ?? KNOWLEDGE_LIMITS.defaultHits) || 1,
      ),
    )
    return topHits(fuseRankings([lexical, semantic]), limit, KNOWLEDGE_LIMITS.hitsPerSource).map(
      (s) => this.#hit(s, semantic.length > 0, byWords),
    )
  }

  #hit(scored: Scored, fused: boolean, byWords: ReadonlySet<string>): SearchHit {
    const piece = this.#pieces.get(scored.id)!
    const doc = this.#docs.get(scored.doc)!
    const found = {
      chunk: scored.id,
      doc: scored.doc,
      from: piece.from,
      to: piece.to,
      heading: piece.heading,
      text: piece.text,
      // BM25's score to two places; a merged one (1 / (60 + rank) summed) needs four.
      score: fused
        ? Math.round(scored.score * 10_000) / 10_000
        : Math.round(scored.score * 100) / 100,
      ...(fused && !byWords.has(scored.id) ? { match: 'meaning' as const } : {}),
    }
    return doc.kind === 'file'
      ? { ...found, kind: 'file', path: doc.path }
      : {
          ...found,
          kind: 'chat',
          chatId: doc.chatId,
          title: doc.title,
          updatedAt: doc.updatedAt,
          message: piece.message!,
          role: piece.role!,
        }
  }
}
