import { chunkChat, chunkFile, type ChatMessageText } from './chunk.ts'
import { EMBEDDING_LIMITS, KNOWLEDGE_LIMITS, semanticFloor, type TextFormat } from './limits.ts'
import { SearchIndex, fuseRankings, topHits, type RankedChunk } from './rank.ts'
import { cleanTitle, snippetOf } from './snippet.ts'
import { embeddingTokens } from './tokens.ts'
import { TOKENIZER_ID, queryTerms, tokenize } from './tokenize.ts'
import { VectorIndex, textHash, unitVector, type StoredVector } from './vectors.ts'

/**
 * The index itself, as it runs in its Web Worker (`knowledge.worker.ts`): documents in, chunks
 * stored (`KnowledgeStore`: IndexedDB in the worker, memory in the tests), the ranking in memory
 * (`rank.ts`), searches answered with cleaned snippets. Nothing here reads a file or a chat: the
 * page sends each document's text (`service.ts`), one at a time. No network, no log.
 *
 * "Search by meaning" (off unless the person turns it on): the chunks' vectors, of ONE model, in
 * the same database (`vectors`). The worker never calls a provider: it hands the page the text of
 * chunks it HOLDS that have no vector yet (`pending`), takes the vectors back (`putVectors`) only
 * for chunks it still holds with that very text, and ranks a query's vector by cosine similarity
 * beside BM25F - the two lists joined by `fuseRankings`. Without a query vector the ranking is
 * BM25F's alone, as before.
 */

/**
 * The stored format. A change of what a stored record is, or of the tokenizer (`TOKENIZER_ID`),
 * makes `open` clear the index and the page build it again.
 */
export const INDEX_FORMAT = 1

/** The error a request gets while another tab of an older app holds the database (`db.ts`). */
export const BLOCKED = 'Blocked'

export interface IndexMeta {
  format: number
  tokenizer: string
}

/** A document the page sends: a file's text, or a chat's messages. */
export type KnowledgeDoc =
  | {
      kind: 'file'
      /** `file:<path>` */
      key: string
      /** What says it changed: the file's size and time. */
      sig: string
      updatedAt: number
      path: string
      format: TextFormat
      text: string
    }
  | {
      kind: 'chat'
      /** `chat:<id>` */
      key: string
      sig: string
      updatedAt: number
      chatId: string
      title: string
      messages: ChatMessageText[]
      /** Only its newest messages fit (`maxChatChars`). */
      partial?: boolean
    }

/** What a document counts against the index's cap: its characters, as sent. */
export const docChars = (doc: KnowledgeDoc): number =>
  doc.kind === 'file' ? doc.text.length : doc.messages.reduce((n, m) => n + m.text.length, 0)

/** A document as stored: what it is, never its text (that is in its chunks). */
export interface StoredDoc {
  key: string
  kind: 'file' | 'chat'
  sig: string
  updatedAt: number
  chars: number
  /** The path, or the chat's title. */
  title: string
  chatId?: string
  partial?: boolean
}

/** A chunk as stored: its place, its text (for snippets) and its words (for the ranking). */
export interface StoredChunk {
  id: string
  doc: string
  from: number
  to: number
  heading: string
  text: string
  /** A chat's chunk: which message, whose. */
  message?: number
  role?: 'user' | 'assistant'
  terms: string[]
  counts: number[]
  length: number
  title: string[]
}

/** Where the index is kept. Every write is one transaction. */
export interface KnowledgeStore {
  meta(): Promise<IndexMeta | undefined>
  /**
   * The index cleared, and the meta written. Vectors kept with the chunks go with them; a store
   * that keeps them by the text they were made of (`storage/vectors.ts`) keeps them.
   */
  reset(meta: IndexMeta): Promise<void>
  docs(): Promise<StoredDoc[]>
  /** Every chunk, one at a time. */
  eachChunk(each: (chunk: StoredChunk) => void): Promise<void>
  chunk(id: string): Promise<StoredChunk | undefined>
  /** The document and its chunks, in place of what it had. */
  replace(doc: StoredDoc, chunks: StoredChunk[]): Promise<void>
  remove(keys: readonly string[]): Promise<void>
  /** The model the stored vectors are of (undefined: none). */
  vectorModel(): Promise<string | undefined>
  /** Every vector cleared, and the model they will be of written (undefined: off). */
  resetVectors(model: string | undefined): Promise<void>
  /** Every stored vector, one at a time. */
  eachVector(each: (vector: StoredVector) => void): Promise<void>
  /** The stored vectors of these chunks (another tab's worker may have made them). */
  vectorsOf(ids: readonly string[]): Promise<StoredVector[]>
  /**
   * The vectors written - only while the stored model is still `model`, checked in the same
   * transaction (another tab may have turned it off or changed it since). False: nothing written.
   */
  putVectors(model: string, vectors: readonly StoredVector[]): Promise<boolean>
  /**
   * Only a store that keeps vectors apart from the chunks has it: a pass over every document there
   * is to index (`all`) has ended, and the vectors no document holds can go. False: not done.
   */
  keepIndexed?(all: readonly string[]): Promise<boolean>
}

/**
 * The vectors a document's new chunks keep (`replace`): the same chunk id with the same text.
 * Everything else of the document's vectors is dropped with its old chunks.
 */
export const keptVectors = (
  old: readonly Pick<StoredVector, 'id' | 'hash'>[],
  chunks: readonly Pick<StoredChunk, 'id' | 'text'>[],
): Set<string> => {
  const now = new Map(chunks.map((c) => [c.id, textHash(c.text)]))
  return new Set(old.filter((v) => now.get(v.id) === v.hash).map((v) => v.id))
}

/** A store in this page's memory: for the tests, and where a browser has no IndexedDB. */
export class MemoryKnowledgeStore implements KnowledgeStore {
  private stored: IndexMeta | undefined
  readonly docsByKey = new Map<string, StoredDoc>()
  readonly chunksById = new Map<string, StoredChunk>()
  readonly vectorsById = new Map<string, StoredVector>()
  private model: string | undefined

  constructor(meta?: IndexMeta) {
    this.stored = meta
  }
  async meta() {
    return this.stored
  }
  async reset(meta: IndexMeta) {
    this.docsByKey.clear()
    this.chunksById.clear()
    this.vectorsById.clear()
    this.model = undefined
    this.stored = meta
  }
  async docs() {
    return [...this.docsByKey.values()]
  }
  async eachChunk(each: (chunk: StoredChunk) => void) {
    for (const c of this.chunksById.values()) each(c)
  }
  async chunk(id: string) {
    return this.chunksById.get(id)
  }
  async replace(doc: StoredDoc, chunks: StoredChunk[]) {
    const old = [...this.vectorsById.values()].filter((v) => v.doc === doc.key)
    const keep = keptVectors(old, chunks)
    this.drop([doc.key], keep)
    this.docsByKey.set(doc.key, doc)
    for (const c of chunks) this.chunksById.set(c.id, c)
  }
  async remove(keys: readonly string[]) {
    this.drop(keys)
  }
  private drop(keys: readonly string[], keepVectors: ReadonlySet<string> = new Set()) {
    for (const key of keys) {
      this.docsByKey.delete(key)
      for (const [id, c] of this.chunksById) if (c.doc === key) this.chunksById.delete(id)
      for (const [id, v] of this.vectorsById)
        if (v.doc === key && !keepVectors.has(id)) this.vectorsById.delete(id)
    }
  }
  async vectorModel() {
    return this.model
  }
  async resetVectors(model: string | undefined) {
    this.vectorsById.clear()
    this.model = model
  }
  async eachVector(each: (vector: StoredVector) => void) {
    for (const v of this.vectorsById.values()) each(v)
  }
  async vectorsOf(ids: readonly string[]) {
    return ids.flatMap((id) => (this.vectorsById.has(id) ? [this.vectorsById.get(id)!] : []))
  }
  async putVectors(model: string, vectors: readonly StoredVector[]) {
    if (this.model !== model) return false
    for (const v of vectors) this.vectorsById.set(v.id, v)
    return true
  }
}

/** The words of a title field: a path's folders and name (no extension), or a chat's title. */
export const titleTerms = (doc: { kind: 'file' | 'chat'; title: string }): string[] =>
  tokenize(
    doc.kind === 'file' ? doc.title.replace(/\.[^./]+$/, '').replace(/[/_.-]+/g, ' ') : doc.title,
  )

const countTerms = (words: readonly string[]): { terms: string[]; counts: number[] } => {
  const counts = new Map<string, number>()
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1)
  return { terms: [...counts.keys()], counts: [...counts.values()] }
}

const ranked = (c: StoredChunk, kind: 'file' | 'chat'): RankedChunk => ({
  id: c.id,
  doc: c.doc,
  kind,
  terms: c.terms,
  counts: c.counts,
  length: c.length,
  title: c.title,
})

/** The id of a document's chunk. */
const chunkId = (doc: string, n: number) => `${doc}#${n}`

/** A search the page asks for. */
export interface SearchRequest {
  kind: 'file' | 'chat'
  query: string
  limit: number
  /** Files only: only paths under these folders (already checked by the page). */
  paths?: string[]
  /** Documents left out (the current chat). */
  exclude?: string[]
  /**
   * The query's vector, of the model of the stored vectors ("Search by meaning"): a second
   * ranking beside BM25F's. Absent, of another model or another size: BM25F's alone.
   */
  semantic?: { model: string; vector: number[] }
}

/** What the index holds of the vectors, for the page's progress and estimate. */
export interface VectorStatus {
  /** The model the vectors are of (undefined: none, "Search by meaning" is off). */
  model: string | undefined
  /** Chunks with a vector of their text as it is now. */
  embedded: number
  /** Every chunk of the index, its characters and their tokens (`embeddingTokens`, an estimate). */
  chunks: number
  chars: number
  tokens: number
  /** Chunks without a vector yet, their characters and tokens (as they would be sent: cut). */
  pending: number
  pendingChars: number
  pendingTokens: number
  /** No more vectors are made: `maxVectors` reached. */
  full: boolean
}

/** A chunk the page may have embedded: its id, which text (its hash), and that text (cut). */
export interface PendingChunk {
  id: string
  hash: string
  text: string
}

/**
 * How a hit was found: absent - by its words (and perhaps by meaning too); `meaning` - by meaning
 * ALONE, none of the query's words in it: approximate, a lead to read, not a match.
 */
export type HitMatch = 'meaning'

export interface FileHit {
  path: string
  /** The chunk's lines, and the best of them. */
  from: number
  to: number
  line: number
  score: number
  snippet: string
  match?: HitMatch
}

export interface ChatHit {
  chatId: string
  title: string
  updatedAt: number
  /** The message's place in the chat (0 is the first) and who wrote it. */
  message: number
  role: 'user' | 'assistant'
  score: number
  snippet: string
  match?: HitMatch
}

export type SearchHit = FileHit | ChatHit

/** What the page knows of each document the index holds (to see what changed). */
export interface ManifestEntry {
  key: string
  sig: string
  chars: number
  partial?: boolean
}

export class KnowledgeEngine {
  private readonly store: KnowledgeStore
  private readonly tokenizer: string
  private readonly index = new SearchIndex()
  private readonly docs = new Map<string, StoredDoc>()
  /** Every chunk's document, the length of its text as it would be embedded, and its text's hash. */
  private readonly chunkInfo = new Map<
    string,
    { doc: string; chars: number; tokens: number; hash: string }
  >()
  private readonly vectors = new VectorIndex()
  private opened: Promise<{ rebuilt: boolean }> | undefined
  /** Where `pending` starts among the first chunks waiting (see there). */
  private readonly random: () => number

  constructor(store: KnowledgeStore, options: { tokenizer?: string; random?: () => number } = {}) {
    this.store = store
    this.tokenizer = options.tokenizer ?? TOKENIZER_ID
    this.random = options.random ?? Math.random
  }

  private noteChunk(c: Pick<StoredChunk, 'id' | 'doc' | 'text'>): void {
    const sent = c.text.slice(0, EMBEDDING_LIMITS.maxChunkChars)
    this.chunkInfo.set(c.id, {
      doc: c.doc,
      chars: sent.length,
      tokens: embeddingTokens(sent),
      hash: textHash(c.text),
    })
  }

  /**
   * Read the stored index into memory. One of another format or tokenizer is cleared first
   * (`rebuilt`): the page then sends every document again.
   */
  open(): Promise<{ rebuilt: boolean }> {
    if (this.opened) return this.opened
    const opening = (async () => {
      const meta = await this.store.meta()
      const want: IndexMeta = { format: INDEX_FORMAT, tokenizer: this.tokenizer }
      if (!meta || meta.format !== want.format || meta.tokenizer !== want.tokenizer) {
        await this.store.reset(want)
        return { rebuilt: meta !== undefined }
      }
      for (const doc of await this.store.docs()) this.docs.set(doc.key, doc)
      const byDoc = new Map<string, RankedChunk[]>()
      await this.store.eachChunk((c) => {
        const doc = this.docs.get(c.doc)
        if (!doc) return
        let list = byDoc.get(c.doc)
        if (!list) byDoc.set(c.doc, (list = []))
        list.push(ranked(c, doc.kind))
        this.noteChunk(c)
      })
      for (const [key, chunks] of byDoc) this.index.put(key, chunks)
      // The vectors of the model they are of, of chunks held with that very text; any other is
      // left out (and dropped with the next change of the model).
      this.vectors.clear(await this.store.vectorModel())
      await this.store.eachVector((v) => {
        const info = this.chunkInfo.get(v.id)
        if (v.model === this.vectors.model && info && info.hash === v.hash) this.vectors.put(v)
      })
      return { rebuilt: false }
    })()
    // A failed open (a database another tab still holds) is tried again by the next request.
    this.opened = opening
    opening.catch(() => {
      if (this.opened === opening) this.opened = undefined
    })
    return opening
  }

  manifest(): ManifestEntry[] {
    return [...this.docs.values()].map((d) => ({
      key: d.key,
      sig: d.sig,
      chars: d.chars,
      ...(d.partial ? { partial: true } : {}),
    }))
  }

  /**
   * The page's pass over every document there is to index has ended with none unread; `all`: the
   * documents it put or found unchanged.
   */
  async passed(all: readonly string[]): Promise<void> {
    await this.open()
    await this.store.keepIndexed?.(all)
  }

  /** Index one document (its old chunks replaced). */
  async put(doc: KnowledgeDoc): Promise<{ chars: number; chunks: number }> {
    await this.open()
    const title = doc.kind === 'file' ? doc.path : doc.title
    const stored: StoredDoc = {
      key: doc.key,
      kind: doc.kind,
      sig: doc.sig,
      updatedAt: doc.updatedAt,
      chars: docChars(doc),
      title,
      ...(doc.kind === 'chat' ? { chatId: doc.chatId } : {}),
      ...(doc.kind === 'chat' && doc.partial ? { partial: true } : {}),
    }
    const docTitle = titleTerms({ kind: doc.kind, title })
    const pieces =
      doc.kind === 'file'
        ? chunkFile(doc.text, doc.format).map((c) => ({
            ...c,
            message: undefined,
            role: undefined,
          }))
        : chunkChat(doc.messages)
    const chunks: StoredChunk[] = pieces.map((c, n) => {
      const words = tokenize(c.text)
      return {
        id: chunkId(doc.key, n),
        doc: doc.key,
        from: c.from,
        to: c.to,
        heading: c.heading,
        text: c.text,
        ...(c.message !== undefined ? { message: c.message, role: c.role } : {}),
        ...countTerms(words),
        length: words.length,
        title: [...docTitle, ...(c.heading ? tokenize(c.heading) : [])],
      }
    })
    await this.store.replace(stored, chunks)
    // In memory as on disk: the document's vectors whose chunk kept its text stay.
    for (const id of [...this.chunkInfo.keys()])
      if (this.chunkInfo.get(id)!.doc === doc.key) this.chunkInfo.delete(id)
    for (const c of chunks) this.noteChunk(c)
    this.dropStaleVectors(doc.key)
    await this.takeStored(chunks.map((c) => c.id))
    this.docs.set(doc.key, stored)
    this.index.put(
      doc.key,
      chunks.map((c) => ranked(c, doc.kind)),
    )
    return { chars: stored.chars, chunks: chunks.length }
  }

  async remove(keys: readonly string[]): Promise<void> {
    await this.open()
    const known = keys.filter((k) => this.docs.has(k))
    if (!known.length) return
    await this.store.remove(known)
    for (const key of known) {
      this.docs.delete(key)
      this.index.remove(key)
      for (const id of [...this.chunkInfo.keys()])
        if (this.chunkInfo.get(id)!.doc === key) this.chunkInfo.delete(id)
      this.dropStaleVectors(key)
    }
  }

  /**
   * The vectors the store already has of these chunks' texts - another tab's worker made them,
   * or the index is being built again over vectors that were kept - so that they are not counted
   * as waiting. One that cannot be read is drawn again (`pending`, which looks first too).
   */
  private async takeStored(ids: readonly string[]): Promise<void> {
    const model = this.vectors.model
    if (model === undefined) return
    const missing = ids.filter((id) => !this.vectors.has(id, this.chunkInfo.get(id)!.hash))
    const stored = missing.length ? await this.store.vectorsOf(missing).catch(() => []) : []
    for (const v of stored) {
      const info = this.chunkInfo.get(v.id)
      if (v.model === model && info && info.hash === v.hash) this.vectors.put(v)
    }
  }

  /** The vectors of a document whose chunk is gone or has another text now. */
  private dropStaleVectors(doc: string): void {
    for (const id of this.vectors.idsOf(doc)) {
      const info = this.chunkInfo.get(id)
      if (!info || !this.vectors.has(id, info.hash)) this.vectors.drop(id)
    }
  }

  /**
   * The model the vectors are to be of: another one (or none - off) clears them all, on disk and
   * here, so a model change embeds everything again and "off" keeps nothing.
   */
  async vectorModel(model: string | undefined): Promise<VectorStatus> {
    await this.open()
    // Off also where none is held here: a store can keep vectors over a rebuilt index.
    const stale = async () =>
      this.vectors.size > 0 || (await this.store.vectorModel()) !== undefined
    if (model !== this.vectors.model || (model === undefined && (await stale()))) {
      if (model !== undefined && (await this.store.vectorModel()) === model) {
        // Another tab's worker moved the vectors to this model already: what it made is kept.
        this.vectors.clear(model)
        await this.store.eachVector((v) => {
          const info = this.chunkInfo.get(v.id)
          if (v.model === model && info && info.hash === v.hash) this.vectors.put(v)
        })
      } else {
        await this.store.resetVectors(model)
        this.vectors.clear(model)
      }
    }
    return this.vectorStatus()
  }

  vectorStatus(): VectorStatus {
    let chars = 0
    let tokens = 0
    let pending = 0
    let pendingChars = 0
    let pendingTokens = 0
    let embedded = 0
    for (const [id, info] of this.chunkInfo) {
      chars += info.chars
      tokens += info.tokens
      if (this.vectors.model !== undefined && this.vectors.has(id, info.hash)) embedded++
      else {
        pending++
        pendingChars += info.chars
        pendingTokens += info.tokens
      }
    }
    return {
      model: this.vectors.model,
      embedded,
      chunks: this.chunkInfo.size,
      chars,
      tokens,
      pending,
      pendingChars,
      pendingTokens,
      full: embedded >= EMBEDDING_LIMITS.maxVectors,
    }
  }

  /**
   * Chunks the index HOLDS that have no vector of `model` yet - at most `max`, their text cut at
   * `maxChunkChars` - the newest documents first. Never a text the index does not hold: this is
   * all the page may send. Where the list starts is drawn among the first few batches waiting, so
   * two tabs building at once mostly take different chunks; each is checked against the database
   * first, and one another tab's worker already made is taken from there, not sent again.
   */
  async pending(model: string, max: number): Promise<PendingChunk[]> {
    await this.open()
    if (model !== this.vectors.model || max < 1) return []
    // Another tab turned it off (or changed the model) since: nothing more is handed out to send.
    if (!(await this.followStoredModel(model))) return []
    if (this.vectors.size >= EMBEDDING_LIMITS.maxVectors) return []
    const room = Math.min(max, EMBEDDING_LIMITS.maxVectors - this.vectors.size)
    const waiting = [...this.chunkInfo]
      .filter(([id, info]) => !this.vectors.has(id, info.hash))
      .sort(
        ([a, x], [b, y]) =>
          (this.docs.get(y.doc)?.updatedAt ?? 0) - (this.docs.get(x.doc)?.updatedAt ?? 0) ||
          (a < b ? -1 : 1),
      )
    if (!waiting.length) return []
    const window = Math.min(waiting.length, room * 8)
    const from = Math.floor(this.random() * window) % window
    const picked = [...waiting.slice(from), ...waiting.slice(0, from)].slice(0, room)
    const already = await this.store.vectorsOf(picked.map(([id]) => id))
    const made = new Set<string>()
    for (const v of already) {
      const info = this.chunkInfo.get(v.id)
      if (v.model === model && info && info.hash === v.hash) {
        this.vectors.put(v)
        made.add(v.id)
      }
    }
    const out: PendingChunk[] = []
    for (const [id, info] of picked) {
      if (made.has(id)) continue
      const chunk = await this.store.chunk(id)
      if (!chunk || textHash(chunk.text) !== info.hash) continue
      out.push({ id, hash: info.hash, text: chunk.text.slice(0, EMBEDDING_LIMITS.maxChunkChars) })
    }
    return out
  }

  /**
   * The vectors the page made: kept only for `model` (the one the vectors are of now) and for a
   * chunk the index still holds WITH THE TEXT that was handed out (`hash`); all of one length.
   * Returns how many were kept.
   */
  async putVectors(
    model: string,
    items: readonly { id: string; hash: string; vector: readonly number[] }[],
  ): Promise<number> {
    return (await this.storeVectors(model, items)).kept
  }

  /**
   * `putVectors`, saying what became of the rest: `stale` - the chunk is gone or its text changed
   * (it was handed out before), nothing wrong with the vector; `unusable` - the vector itself
   * cannot be kept: not numbers, zero, longer than `MAX_DIMENSIONS`, or of another length than the
   * vectors kept (or the batch's first, with none kept yet; the length a key asks for - `|768` -
   * is the embedder's check, `agent/embed.ts`). An unusable vector's chunk stays pending, so the
   * page must not send it again (`embedLoop` stops).
   */
  async storeVectors(
    model: string,
    items: readonly { id: string; hash: string; vector: readonly number[] }[],
  ): Promise<{ kept: number; stale: number; unusable: number }> {
    await this.open()
    if (model !== this.vectors.model) return { kept: 0, stale: 0, unusable: 0 }
    let size = this.vectors.dimensions
    const keep: StoredVector[] = []
    let stale = 0
    let unusable = 0
    for (const item of items) {
      if (this.vectors.size + keep.length >= EMBEDDING_LIMITS.maxVectors) break
      const info = this.chunkInfo.get(item.id)
      if (!info || info.hash !== item.hash) {
        stale++
        continue
      }
      const v = Array.isArray(item.vector) ? unitVector(item.vector) : undefined
      if (!v || (size !== undefined && v.length !== size)) {
        unusable++
        continue
      }
      size = v.length
      keep.push({ id: item.id, doc: info.doc, model, hash: item.hash, v })
    }
    if (!keep.length) return { kept: 0, stale, unusable }
    if (!(await this.store.putVectors(model, keep))) {
      await this.followStoredModel(model)
      return { kept: 0, stale, unusable }
    }
    for (const v of keep) this.vectors.put(v)
    return { kept: keep.length, stale, unusable }
  }

  /**
   * Whether the stored vectors are still of `model`. Not (another tab's worker turned "Search by
   * meaning" off, or moved to another model): this worker's vectors follow the database - none,
   * or that model's - and false.
   */
  private async followStoredModel(model: string): Promise<boolean> {
    const stored = await this.store.vectorModel()
    if (stored === model) return true
    this.vectors.clear(stored)
    if (stored !== undefined)
      await this.store.eachVector((v) => {
        const info = this.chunkInfo.get(v.id)
        if (v.model === stored && info && info.hash === v.hash) this.vectors.put(v)
      })
    return false
  }

  /** The best chunks for a query, with their snippets. */
  async search(request: SearchRequest): Promise<SearchHit[]> {
    await this.open()
    const terms = queryTerms(
      request.query.slice(0, KNOWLEDGE_LIMITS.maxQueryChars),
      KNOWLEDGE_LIMITS.maxQueryTerms,
    )
    if (!terms.length && !request.semantic) return []
    const exclude = new Set(request.exclude ?? [])
    const prefixes = request.paths?.map((p) =>
      p === '/' ? '/' : `${p.replace(/(?<!\/)\/+$/, '')}/`,
    )
    const accept = (c: RankedChunk) => {
      if (c.kind !== request.kind || exclude.has(c.doc)) return false
      if (!prefixes?.length) return true
      const path = this.docs.get(c.doc)?.title ?? ''
      return prefixes.some((p) => p === '/' || path.startsWith(p) || `${path}/` === p)
    }
    // BM25F's ranking, and - with a query vector of the vectors' model - the semantic one.
    const lexical = this.index.rank(terms, { accept })
    const query =
      request.semantic && request.semantic.model === this.vectors.model
        ? unitVector(request.semantic.vector)
        : undefined
    const semantic =
      query && query.length === this.vectors.dimensions
        ? this.vectors.rank(
            query,
            (id, doc) => {
              const slot = this.index.chunk(id)
              return slot !== undefined && slot.doc === doc && accept(slot)
            },
            semanticFloor(this.vectors.model),
          )
        : []
    // A chunk none of the query's words found: by meaning alone (said in the hit).
    const byWords = new Set(lexical.map((l) => l.id))
    const ranking = fuseRankings([lexical, semantic])
    const limit = Math.max(1, Math.min(KNOWLEDGE_LIMITS.maxHits, Math.floor(request.limit) || 1))
    const top = topHits(ranking, limit, KNOWLEDGE_LIMITS.hitsPerSource)
    // The words a snippet looks for: the query's, and the longer words they matched as prefixes.
    const words = new Set(terms)
    for (const t of terms)
      for (const w of this.index.prefixed(t, KNOWLEDGE_LIMITS.maxPrefixTerms)) words.add(w)
    const hits: SearchHit[] = []
    for (const s of top) {
      const chunk = await this.store.chunk(s.id)
      const doc = this.docs.get(s.doc)
      if (!chunk || !doc) continue
      const snippet = snippetOf(chunk.text, words)
      // BM25's score to two places; a fused one (1 / (60 + rank) summed) needs four.
      const score = semantic.length
        ? Math.round(s.score * 10_000) / 10_000
        : Math.round(s.score * 100) / 100
      const match = semantic.length && !byWords.has(s.id) ? { match: 'meaning' as const } : {}
      if (doc.kind === 'file')
        hits.push({
          path: cleanTitle(doc.title),
          from: chunk.from,
          to: chunk.to,
          line: chunk.from + snippet.best,
          score,
          snippet: snippet.text,
          ...match,
        })
      else
        hits.push({
          chatId: doc.chatId ?? '',
          title: cleanTitle(doc.title),
          updatedAt: doc.updatedAt,
          message: chunk.message ?? 0,
          role: chunk.role ?? 'user',
          score,
          snippet: snippet.text,
          ...match,
        })
    }
    return hits
  }

  stats(): { files: number; chats: number; chunks: number } {
    let files = 0
    let chats = 0
    for (const d of this.docs.values()) d.kind === 'file' ? files++ : chats++
    return { files, chats, chunks: this.index.size }
  }
}

/** Page → the index's worker. */
export type KnowledgeRequest =
  | { id: number; op: 'open' }
  | { id: number; op: 'put'; doc: KnowledgeDoc }
  | { id: number; op: 'remove'; keys: string[] }
  | { id: number; op: 'passed'; keys: string[] }
  | { id: number; op: 'search'; request: SearchRequest }
  | { id: number; op: 'vectorModel'; model?: string }
  | { id: number; op: 'vectorStatus' }
  | { id: number; op: 'pending'; model: string; max: number }
  | {
      id: number
      op: 'putVectors'
      model: string
      items: { id: string; hash: string; vector: number[] }[]
    }

/** The index's worker → the page. `closed` (id 0): its database went away; it does nothing more. */
export type KnowledgeResponse =
  | { id: number; op: 'opened'; manifest: ManifestEntry[]; rebuilt: boolean }
  | { id: number; op: 'put'; chars: number; chunks: number }
  | { id: number; op: 'removed' }
  | { id: number; op: 'passed' }
  | { id: number; op: 'search'; hits: SearchHit[] }
  | {
      id: number
      op: 'vectors'
      status: VectorStatus
      /** After `putVectors`: how many were kept, how many were of a chunk gone or changed, how many could not be kept (`storeVectors`). */
      kept?: number
      stale?: number
      unusable?: number
    }
  | { id: number; op: 'pending'; items: PendingChunk[] }
  | { id: number; op: 'error'; error: string }
  | { id: 0; op: 'closed' }

/** One request answered by the engine (the worker's loop, and the tests' in-page stand-in). */
export const answerKnowledge = async (
  engine: KnowledgeEngine,
  req: KnowledgeRequest,
): Promise<KnowledgeResponse> => {
  try {
    switch (req.op) {
      case 'open': {
        const { rebuilt } = await engine.open()
        return { id: req.id, op: 'opened', manifest: engine.manifest(), rebuilt }
      }
      case 'put':
        return { id: req.id, op: 'put', ...(await engine.put(req.doc)) }
      case 'remove':
        await engine.remove(req.keys)
        return { id: req.id, op: 'removed' }
      case 'passed':
        await engine.passed(req.keys)
        return { id: req.id, op: 'passed' }
      case 'search':
        return { id: req.id, op: 'search', hits: await engine.search(req.request) }
      case 'vectorModel':
        return { id: req.id, op: 'vectors', status: await engine.vectorModel(req.model) }
      case 'vectorStatus':
        await engine.open()
        return { id: req.id, op: 'vectors', status: engine.vectorStatus() }
      case 'pending':
        return { id: req.id, op: 'pending', items: await engine.pending(req.model, req.max) }
      case 'putVectors': {
        const put = await engine.storeVectors(req.model, req.items)
        return { id: req.id, op: 'vectors', status: engine.vectorStatus(), ...put }
      }
    }
  } catch (err) {
    // The engine's own words only (a store error's name), never a file's text.
    return { id: req.id, op: 'error', error: err instanceof Error ? err.name : 'failed' }
  }
}
