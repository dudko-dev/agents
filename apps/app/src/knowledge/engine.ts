import { chunkChat, chunkFile, type ChatMessageText } from './chunk.ts'
import { KNOWLEDGE_LIMITS, type TextFormat } from './limits.ts'
import { SearchIndex, fuseRankings, topHits, type RankedChunk } from './rank.ts'
import { cleanTitle, snippetOf } from './snippet.ts'
import { TOKENIZER_ID, queryTerms, tokenize } from './tokenize.ts'

/**
 * The index itself, as it runs in its Web Worker (`knowledge.worker.ts`): documents in, chunks
 * stored (`KnowledgeStore`: IndexedDB in the worker, memory in the tests), the ranking in memory
 * (`rank.ts`), searches answered with cleaned snippets. Nothing here reads a file or a chat: the
 * page sends each document's text (`service.ts`), one at a time. No network, no log.
 */

/**
 * The stored format. A change of what a stored record is, or of the tokenizer (`TOKENIZER_ID`),
 * makes `open` clear the index and the page build it again.
 */
export const INDEX_FORMAT = 1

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
  /** Everything cleared, and the meta written. */
  reset(meta: IndexMeta): Promise<void>
  docs(): Promise<StoredDoc[]>
  /** Every chunk, one at a time. */
  eachChunk(each: (chunk: StoredChunk) => void): Promise<void>
  chunk(id: string): Promise<StoredChunk | undefined>
  /** The document and its chunks, in place of what it had. */
  replace(doc: StoredDoc, chunks: StoredChunk[]): Promise<void>
  remove(keys: readonly string[]): Promise<void>
}

/** A store in this page's memory: for the tests, and where a browser has no IndexedDB. */
export class MemoryKnowledgeStore implements KnowledgeStore {
  private stored: IndexMeta | undefined
  readonly docsByKey = new Map<string, StoredDoc>()
  readonly chunksById = new Map<string, StoredChunk>()

  constructor(meta?: IndexMeta) {
    this.stored = meta
  }
  async meta() {
    return this.stored
  }
  async reset(meta: IndexMeta) {
    this.docsByKey.clear()
    this.chunksById.clear()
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
    this.drop([doc.key])
    this.docsByKey.set(doc.key, doc)
    for (const c of chunks) this.chunksById.set(c.id, c)
  }
  async remove(keys: readonly string[]) {
    this.drop(keys)
  }
  private drop(keys: readonly string[]) {
    for (const key of keys) {
      this.docsByKey.delete(key)
      for (const [id, c] of this.chunksById) if (c.doc === key) this.chunksById.delete(id)
    }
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
}

export interface FileHit {
  path: string
  /** The chunk's lines, and the best of them. */
  from: number
  to: number
  line: number
  score: number
  snippet: string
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
  private opened: Promise<{ rebuilt: boolean }> | undefined

  constructor(store: KnowledgeStore, options: { tokenizer?: string } = {}) {
    this.store = store
    this.tokenizer = options.tokenizer ?? TOKENIZER_ID
  }

  /**
   * Read the stored index into memory. One of another format or tokenizer is cleared first
   * (`rebuilt`): the page then sends every document again.
   */
  open(): Promise<{ rebuilt: boolean }> {
    return (this.opened ??= (async () => {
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
      })
      for (const [key, chunks] of byDoc) this.index.put(key, chunks)
      return { rebuilt: false }
    })())
  }

  manifest(): ManifestEntry[] {
    return [...this.docs.values()].map((d) => ({
      key: d.key,
      sig: d.sig,
      chars: d.chars,
      ...(d.partial ? { partial: true } : {}),
    }))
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
    }
  }

  /** The best chunks for a query, with their snippets. */
  async search(request: SearchRequest): Promise<SearchHit[]> {
    await this.open()
    const terms = queryTerms(
      request.query.slice(0, KNOWLEDGE_LIMITS.maxQueryChars),
      KNOWLEDGE_LIMITS.maxQueryTerms,
    )
    if (!terms.length) return []
    const exclude = new Set(request.exclude ?? [])
    const prefixes = request.paths?.map((p) => (p === '/' ? '/' : `${p.replace(/\/+$/, '')}/`))
    const accept = (c: RankedChunk) => {
      if (c.kind !== request.kind || exclude.has(c.doc)) return false
      if (!prefixes?.length) return true
      const path = this.docs.get(c.doc)?.title ?? ''
      return prefixes.some((p) => p === '/' || path.startsWith(p) || `${path}/` === p)
    }
    // One ranking today (BM25F); a semantic one would be the second list here.
    const lexical = this.index.rank(terms, { accept })
    const ranking = fuseRankings([lexical])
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
      const score = Math.round(s.score * 100) / 100
      if (doc.kind === 'file')
        hits.push({
          path: cleanTitle(doc.title),
          from: chunk.from,
          to: chunk.to,
          line: chunk.from + snippet.best,
          score,
          snippet: snippet.text,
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
  | { id: number; op: 'search'; request: SearchRequest }

/** The index's worker → the page. `closed` (id 0): its database went away; it does nothing more. */
export type KnowledgeResponse =
  | { id: number; op: 'opened'; manifest: ManifestEntry[]; rebuilt: boolean }
  | { id: number; op: 'put'; chars: number; chunks: number }
  | { id: number; op: 'removed' }
  | { id: number; op: 'search'; hits: SearchHit[] }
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
      case 'search':
        return { id: req.id, op: 'search', hits: await engine.search(req.request) }
    }
  } catch (err) {
    // The engine's own words only (a store error's name), never a file's text.
    return { id: req.id, op: 'error', error: err instanceof Error ? err.name : 'failed' }
  }
}
