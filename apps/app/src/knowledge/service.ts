import {
  BLOCKED,
  docChars,
  type KnowledgeRequest,
  type KnowledgeResponse,
  type ManifestEntry,
  type SearchHit,
  type SearchRequest,
  type VectorStatus,
} from './engine.ts'
import { EMBEDDING_LIMITS, KNOWLEDGE_LIMITS } from './limits.ts'
import { embeddingTokens } from './tokens.ts'
import {
  EmbedError,
  OFF_PROGRESS,
  type EmbedFailureKind,
  type Embedder,
  type SemanticProgress,
  type SemanticState,
} from './progress.ts'
import {
  chatCandidates,
  fileCandidates,
  readCandidate,
  type Candidate,
  type ChatSource,
  type FileSource,
} from './sources.ts'

/**
 * The page's side of the search index (Settings → Memory, "Search my files and chats"): it starts
 * the index's Web Worker, keeps it up to date with the workspace and the saved chats, and asks it
 * the searches of `search_files` / `search_chats`.
 *
 * - **Lazily, a document at a time.** Nothing happens until it is switched on, and the first pass
 *   waits `startDelayMs` (the chat first). A pass lists the files and the chats, compares each with
 *   what the index holds (its size and time, a chat's time and length), reads and sends only what
 *   changed - one document, then the page gets a turn - and takes out what is gone. Newest first:
 *   past `maxTotalChars` the oldest are left out (and counted).
 * - **Incremental.** A write or a delete of the workspace (this tab's: `onChange`; another tab's:
 *   `onOtherTabChange('files')`), a chat saved or deleted (this tab's: the chat list,
 *   `chatsChanged`; another's: `onOtherTabChange('chats')`) start a pass after `settleMs`. A
 *   notice is never trusted: a pass reads the stores again.
 * - **Frozen** (this tab is going away - "Delete everything", another tab's restore) or switched
 *   off: the worker is stopped and nothing more is written. Off also deletes the index
 *   (`drop.ts`).
 * - **Search by meaning** (`setSemantic`: an embedder, or none - off, the default). Off, nothing
 *   is sent anywhere and the worker drops every vector it holds. On, after each pass the worker
 *   hands over the text of chunks it holds without a vector (`pending`), a batch at a time, within
 *   `EMBEDDING_LIMITS` (texts per request, characters per text, requests and characters per
 *   minute, `maxVectors`); the embedder sends them, the vectors go back to the worker. A quota
 *   answer waits a minute (three times at most); any other failure stops the work and says so -
 *   search by words goes on as before. Stop / Resume / Try again come from Settings. A search
 *   embeds its query once, with the same model, and the worker fuses the two rankings; without
 *   it (off, no vectors yet, a failed or slow call) the result is BM25F's alone.
 * - **Not known yet is not off.** Until the app knows the choice (`setSemantic('unknown')`: the
 *   vault or the listing not read yet, a read that failed), nothing more is sent AND nothing is
 *   cleared; only an explicit off (`setSemantic(undefined)`) drops the vectors. Known again with
 *   the SAME model, it carries on as it was: Stopped stays stopped, a failure is not retried by
 *   itself, a quota wait waits the rest; a batch already out is kept, never sent again.
 * - **Stopped means stopped.** While Stopped, after a failure or waiting after a quota answer, a
 *   search sends no query either (BM25F alone); turning it off or changing the model aborts a
 *   query in flight.
 * - **One tab at a time.** The work runs under a lock (`exclusive`, the Web Locks API where there
 *   is one), so two tabs never embed at once. The per-minute bounds are the lock holder's own:
 *   the lock changes hands at every pass (a file or a chat changed) and the new holder counts
 *   only what it sent itself, so across tabs one minute can reach about twice the bound; a
 *   search's query is not under the lock and counts only in its own tab's minute.
 */

/** The lock one tab's embedding work holds (a name, not storage). */
export const EMBED_LOCK = 'agent-app-embedding'

/** Run `work` while holding the page's embedding lock - or at once where there are no locks. */
const webLock = <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined> => {
  const locks = (globalThis as { navigator?: Navigator }).navigator?.locks
  if (!locks?.request) return work()
  return locks
    .request(EMBED_LOCK, { signal }, () => work())
    .catch((err: unknown) => {
      if (signal.aborted) return undefined
      throw err
    })
}

/** The part of a Worker the service uses (a test passes a stand-in). */
export type KnowledgeWorkerLike = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>

/** A request without its id (one of each kind). */
type Unsent<T> = T extends unknown ? Omit<T, 'id'> : never

/** The worker, one request after another; every answer or the end of the worker settles a call. */
class WorkerClient {
  private readonly worker: KnowledgeWorkerLike
  private readonly pending = new Map<number, (r: KnowledgeResponse) => void>()
  private nextId = 1
  closed = false
  private readonly onClosed: () => void

  constructor(worker: KnowledgeWorkerLike, onClosed: () => void) {
    this.worker = worker
    this.onClosed = onClosed
    worker.addEventListener('message', (event: MessageEvent<KnowledgeResponse>) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object') return
      if (msg.id === 0 && msg.op === 'closed') return this.close()
      const settle = this.pending.get(msg.id)
      if (!settle) return
      this.pending.delete(msg.id)
      settle(msg)
    })
    worker.addEventListener('error', () => this.close())
  }

  call(req: Unsent<KnowledgeRequest>): Promise<KnowledgeResponse> {
    if (this.closed) return Promise.resolve({ id: -1, op: 'error', error: 'closed' })
    const id = this.nextId++
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.worker.postMessage({ ...req, id } as KnowledgeRequest)
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.worker.terminate()
    for (const [id, settle] of this.pending) settle({ id, op: 'error', error: 'closed' })
    this.pending.clear()
    this.onClosed()
  }
}

/** What the index holds now, and what it left out (for the tools' answers). */
export interface KnowledgeStatus {
  files: number
  chats: number
  /** Files over `maxFileBytes`. */
  tooLarge: number
  /** Files and chats left out because the index is full (the oldest). */
  overCap: number
  /** Chats of which only the newest messages are indexed. */
  partialChats: number
  /** A pass is still going (a search may not see the latest change yet). */
  building: boolean
}

export interface KnowledgeServiceOptions {
  worker: () => KnowledgeWorkerLike
  files: FileSource & { onChange?: (listener: () => void) => () => void }
  chats: ChatSource
  /** This tab is going away: nothing is written. */
  frozen?: () => boolean
  /** Another tab changed the files or the chats (`onOtherTabChange`). */
  onOtherTab?: (scope: 'files' | 'chats', listener: () => void) => () => void
  settleMs?: number
  startDelayMs?: number
  waitMs?: number
  maxTotalChars?: number
  /** "Search by meaning": what the work is doing (Settings' progress). */
  onProgress?: (progress: SemanticProgress) => void
  /** The time and a wait that a stop ends (the tests' clock). */
  now?: () => number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** The lock the embedding work runs under (default: the Web Locks API, `EMBED_LOCK`). */
  exclusive?: <T>(signal: AbortSignal, work: () => Promise<T>) => Promise<T | undefined>
}

const sleepFor = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done)
  })

/** What a failed embedding call is, for Settings (an error that is not ours: `failed`). */
const failureOf = (err: unknown): EmbedFailureKind =>
  err instanceof EmbedError ? err.kind : 'failed'

const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export class KnowledgeService {
  private readonly options: KnowledgeServiceOptions
  private client: WorkerClient | undefined
  private manifest = new Map<string, ManifestEntry>()
  /**
   * What a pass looked at and did not index, by key: too long for the room left (`chars`), or
   * nothing to index (no `chars`).
   */
  private readonly unkept = new Map<string, { sig: string; chars?: number }>()
  private opened: Promise<boolean> | undefined
  private enabled = false
  /** The worker ended by itself (see `open`). */
  private gone = false
  private dirty = { files: true, chats: true }
  private timer: ReturnType<typeof setTimeout> | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | undefined
  private waiters: (() => void)[] = []
  private fileList: { candidates: Candidate[]; tooLarge: number } | undefined
  private chatList: Candidate[] | undefined
  private counts = { tooLarge: 0, overCap: 0 }
  private offs: (() => void)[] = []
  /** Workers started (for the tests: switched off, none is). */
  started = 0
  /** The worker's database is held by another tab of an older app (see `db.ts`). */
  private blocked = false
  // Search by meaning.
  private embedder: Embedder | undefined
  /** Whether the app knows the choice yet (until then nothing is sent and nothing cleared). */
  private known = false
  /**
   * The key of the model last chosen (undefined: off, or never known). It outlives a moment of
   * not known: the same model known again carries on as it was (`setSemantic`), and a batch out
   * for it is kept (`embedLoop`).
   */
  private chosenKey: string | undefined
  private embedding: Promise<void> | undefined
  private embedAbort: AbortController | undefined
  /** The queries in flight (aborted by off, a change of model, Stop). */
  private readonly queries = new Set<AbortController>()
  private semantic: SemanticState = 'off'
  private failure: EmbedFailureKind | undefined
  private vectorStatus: VectorStatus | undefined
  private sentTokens = 0
  private estimated = false
  private queryFailed = false
  /** The requests of the last minute, the queries' too: when, and their tokens (estimated). */
  private sent: { at: number; tokens: number }[] = []
  /** The 429s in a row, and until when the next request waits. */
  private quotaWaits = 0
  private quotaUntil = 0

  constructor(options: KnowledgeServiceOptions) {
    this.options = options
  }

  private frozen(): boolean {
    return this.options.frozen?.() ?? false
  }

  get isEnabled(): boolean {
    return this.enabled
  }

  /** On: a first pass after `startDelayMs`, then one after every change. Off: stopped. */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return
    if (!on) return this.stop()
    if (this.frozen()) return
    this.enabled = true
    this.gone = false
    this.dirty = { files: true, chats: true }
    const { files, onOtherTab } = this.options
    if (files.onChange) this.offs.push(files.onChange(() => this.changed('files')))
    if (onOtherTab) {
      this.offs.push(onOtherTab('files', () => this.changed('files')))
      this.offs.push(onOtherTab('chats', () => this.changed('chats')))
    }
    this.schedule(this.options.startDelayMs ?? KNOWLEDGE_LIMITS.startDelayMs)
  }

  /** Stop: the worker ended, nothing more written. (On again starts afresh.) */
  stop(): void {
    this.enabled = false
    clearTimeout(this.timer)
    this.timer = undefined
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.blocked = false
    for (const off of this.offs.splice(0)) off()
    const client = this.client
    this.client = undefined
    this.opened = undefined
    client?.close()
    this.manifest.clear()
    this.unkept.clear()
    this.fileList = undefined
    this.chatList = undefined
    this.embedAbort?.abort()
    this.abortQueries()
    this.vectorStatus = undefined
    if (this.semantic !== 'off') this.setState(this.embedder ? 'starting' : 'off')
    this.settleWaiters()
  }

  /** Something changed (this tab's chat list, a write): a pass soon. */
  changed(what: 'files' | 'chats'): void {
    if (!this.enabled) return
    this.dirty[what] = true
    this.schedule(this.options.settleMs ?? KNOWLEDGE_LIMITS.settleMs)
  }

  /** A pass again in a while (the database was held by another tab): every document looked at. */
  private retrySoon(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      if (!this.enabled) return
      this.dirty = { files: true, chats: true }
      this.schedule(0)
    }, this.options.waitMs ?? KNOWLEDGE_LIMITS.waitMs)
  }

  /** Whether the index waits for another tab of an older app to let go of its database. */
  get isBlocked(): boolean {
    return this.blocked
  }

  private schedule(delay: number): void {
    if (!this.enabled) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.pump()
    }, delay)
  }

  private pump(): void {
    if (this.running || !this.enabled) return
    this.running = (async () => {
      while (this.enabled && !this.frozen() && (this.dirty.files || this.dirty.chats)) {
        const what = this.dirty
        this.dirty = { files: false, chats: false }
        const ok = await this.pass(what).catch(() => false)
        if (!ok) break
      }
    })().finally(() => {
      this.running = undefined
      this.settleWaiters()
      this.embedSoon()
    })
  }

  private get busy(): boolean {
    return (
      this.enabled &&
      (this.timer !== undefined ||
        this.running !== undefined ||
        this.dirty.files ||
        this.dirty.chats)
    )
  }

  private settleWaiters(): void {
    if (this.busy) return
    for (const w of this.waiters.splice(0)) w()
  }

  /** Resolves once no pass is due or running (or after `timeoutMs`). */
  idle(timeoutMs = Infinity): Promise<void> {
    if (!this.busy) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = Number.isFinite(timeoutMs) ? setTimeout(resolve, timeoutMs) : undefined
      this.waiters.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private startWorker(): WorkerClient {
    this.started++
    const client: WorkerClient = new WorkerClient(this.options.worker(), () => {
      // The worker ended by itself: its database was deleted or upgraded elsewhere, or it failed.
      // Not started again on this page (a new worker would make the deleted database again) -
      // until the switch is turned on again.
      if (this.client !== client) return
      this.client = undefined
      this.opened = undefined
      this.manifest.clear()
      this.unkept.clear()
      this.gone = true
    })
    this.client = client
    return client
  }

  /** The worker, started and its index read (false: it could not be). */
  private open(): Promise<boolean> {
    if (this.opened) return this.opened
    if (this.frozen() || !this.enabled || this.gone) return Promise.resolve(false)
    // The worker of an open that was blocked is asked again - never a second one beside it.
    const client = this.client && !this.client.closed ? this.client : this.startWorker()
    const opened = client.call({ op: 'open' }).then(async (r) => {
      if (r.op === 'error' && r.error === BLOCKED) {
        // Another tab of an older app holds the database: the worker stays, the open is asked
        // again after a while (the upgrade goes on as soon as that tab lets go).
        this.blocked = true
        if (this.opened === opened) this.opened = undefined
        this.retrySoon()
        return false
      }
      this.blocked = false
      if (r.op !== 'opened') {
        // No index to be had here (no IndexedDB in a private mode, a failed start): the worker
        // is ended, and not started again on this page - a search says it is not available.
        client.close()
        return false
      }
      this.manifest = new Map(r.manifest.map((m) => [m.key, m]))
      // The vectors' model as the setting is now - an explicit off drops whatever is kept; not
      // known yet changes nothing (the size only, for Settings).
      const v = await client.call(
        this.known ? { op: 'vectorModel', model: this.embedder?.key } : { op: 'vectorStatus' },
      )
      if (v.op === 'vectors') this.noteVectors(v.status)
      return true
    })
    this.opened = opened
    return opened
  }

  /** One pass: bring the index to what the files and chats are now. False: stop trying. */
  private async pass(what: { files: boolean; chats: boolean }): Promise<boolean> {
    if (!(await this.open()) || !this.client) {
      // Blocked: the dirty marks were set again for the retry - but not run now, in this loop.
      return false
    }
    const client = this.client
    const { files, chats } = this.options
    if (what.files || !this.fileList) {
      const listed = fileCandidates(await files.list('/'))
      this.fileList = { candidates: listed.candidates, tooLarge: listed.skipped.tooLarge }
    }
    if (what.chats || !this.chatList) this.chatList = chatCandidates(await chats.list())
    const all = [...this.fileList.candidates, ...this.chatList].sort(
      (a, b) => b.updatedAt - a.updatedAt || (a.key < b.key ? -1 : 1),
    )
    const cap = this.options.maxTotalChars ?? KNOWLEDGE_LIMITS.maxTotalChars
    const keep = new Set<string>()
    let total = 0
    let overCap = 0
    let unread = false
    const writable = () =>
      this.enabled && !this.frozen() && this.client === client && !client.closed
    for (const c of all) {
      if (!writable()) return false
      const known = this.manifest.get(c.key)
      if (known && known.sig === c.sig) {
        if (total + known.chars > cap) {
          this.unkept.set(c.key, { sig: c.sig, chars: known.chars })
          overCap++
          continue
        }
        total += known.chars
        keep.add(c.key)
        continue
      }
      // Read before and not indexed: not read again while it stands as it was and still would
      // not be. Room that appears (something was deleted) has it looked at again.
      const seen = this.unkept.get(c.key)
      if (seen && seen.sig === c.sig) {
        if (seen.chars === undefined) continue
        if (total + seen.chars > cap) {
          overCap++
          continue
        }
      }
      // A file whose bytes are already more than the room left cannot fit (a character is a byte or more).
      if (c.kind === 'file' && total + Math.ceil(c.size / 4) > cap) {
        overCap++
        continue
      }
      const doc = await readCandidate(c, files, chats).catch(() => undefined)
      if (doc === undefined) {
        // Not read says nothing about the document: what is indexed of it stays, and nothing is
        // swept at this pass.
        unread = true
        if (!known) continue
        if (total + known.chars > cap) {
          overCap++
          continue
        }
        total += known.chars
        keep.add(c.key)
        continue
      }
      if (doc === null) {
        this.unkept.set(c.key, { sig: c.sig })
        continue
      }
      const chars = docChars(doc)
      if (total + chars > cap) {
        this.unkept.set(c.key, { sig: doc.sig, chars })
        overCap++
        continue
      }
      if (!writable()) return false
      const r = await client.call({ op: 'put', doc })
      if (r.op !== 'put') return false
      this.manifest.set(doc.key, {
        key: doc.key,
        sig: doc.sig,
        chars: r.chars,
        ...(doc.kind === 'chat' && doc.partial ? { partial: true } : {}),
      })
      total += r.chars
      keep.add(c.key)
      this.unkept.delete(c.key)
      await yieldToPage()
    }
    const listed = new Set(all.map((c) => c.key))
    for (const key of this.unkept.keys()) if (!listed.has(key)) this.unkept.delete(key)
    const gone = [...this.manifest.keys()].filter((k) => !keep.has(k))
    if (gone.length) {
      if (!writable()) return false
      const r = await client.call({ op: 'remove', keys: gone })
      if (r.op !== 'removed') return false
      for (const k of gone) this.manifest.delete(k)
    }
    // Every document was seen: a store that keeps vectors apart removes those no document holds.
    if (!unread && writable()) await client.call({ op: 'passed', keys: [...keep] })
    this.counts = { tooLarge: this.fileList.tooLarge, overCap }
    const v = await client.call({ op: 'vectorStatus' })
    if (v.op === 'vectors') this.noteVectors(v.status)
    return true
  }

  status(): KnowledgeStatus {
    let files = 0
    let chats = 0
    let partialChats = 0
    for (const m of this.manifest.values()) {
      if (m.key.startsWith('file:')) files++
      else {
        chats++
        if (m.partial) partialChats++
      }
    }
    return { files, chats, ...this.counts, partialChats, building: this.busy }
  }

  /**
   * A search, once the index has taken the latest changes (a pass due now runs now) - or after
   * `waitMs`, over what it holds by then (`status().building` says so).
   */
  async search(
    request: SearchRequest,
  ): Promise<{ hits: SearchHit[]; status: KnowledgeStatus; embeddingTokens?: number }> {
    if (!this.enabled) throw new Error('search is off')
    if (this.blocked) {
      // Held by another tab when last tried: try again now, and bring the index up to date first.
      clearTimeout(this.retryTimer)
      this.retryTimer = undefined
      this.dirty = { files: true, chats: true }
      this.schedule(0)
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
      this.pump()
    }
    await this.idle(this.options.waitMs ?? KNOWLEDGE_LIMITS.waitMs)
    // Still held (the pass just tried): said at once, not tried a second time.
    if (this.blocked) throw new Error('blocked')
    if (!(await this.open()) || !this.client)
      throw new Error(this.blocked ? 'blocked' : 'the index is not available')
    const client = this.client
    const meaning = await this.embedQuery(request.query)
    const r = await client.call({
      op: 'search',
      request: meaning ? { ...request, semantic: meaning.semantic } : request,
    })
    if (r.op !== 'search') throw new Error('the index is not available')
    return {
      hits: r.hits,
      status: this.status(),
      ...(meaning ? { embeddingTokens: meaning.tokens } : {}),
    }
  }

  // ---- Search by meaning ----

  /**
   * The embedder; none - an explicit off; or `'unknown'` - the app does not know the choice yet.
   * Another model starts over (the worker clears the vectors of the one before); off stops the
   * work at once and the worker drops every vector; unknown sends nothing more and touches
   * nothing (a batch out is kept); the same model again carries on as it was.
   */
  setSemantic(next: Embedder | undefined | 'unknown'): void {
    if (next === 'unknown') {
      // Not known (the vault or the listing not read, a read that failed): nothing more is sent,
      // and nothing is cleared - that is only for an explicit off. A batch already out is not
      // aborted: it is paid for, and kept while its model is still the one chosen (`embedLoop`).
      this.known = false
      if (this.embedder) {
        this.embedder = undefined
        this.abortQueries()
      }
      return
    }
    const sameModel = next !== undefined && this.chosenKey === next.key
    this.known = true
    this.embedder = next
    this.chosenKey = next?.key
    if (sameModel) {
      // The same model - a newer credential, or known again after a moment not known: carry on
      // as it was. Stopped stays stopped until Resume, a failure stays until Try again, a quota
      // wait waits the rest. A loop running with the old one ends after its batch and starts
      // again with this one (`embedSoon`).
      if (this.semantic === 'off') this.setState('starting')
      this.embedSoon()
      return
    }
    this.embedAbort?.abort()
    this.abortQueries()
    this.failure = undefined
    this.queryFailed = false
    this.sentTokens = 0
    this.estimated = false
    this.quotaWaits = 0
    this.quotaUntil = 0
    this.setState(next ? 'starting' : 'off')
    const client = this.client
    if (client && this.opened && !this.frozen()) {
      void this.opened.then(async (ok) => {
        if (this.frozen()) return
        if (!ok || this.client !== client || this.embedder !== next || !this.known) return
        const v = await client.call({ op: 'vectorModel', model: next?.key })
        if (v.op === 'vectors') this.noteVectors(v.status)
        this.embedSoon()
      })
    }
  }

  /** Stop: the request in flight is dropped, nothing more is sent - no query either - until `resume`. */
  pauseSemantic(): void {
    if (this.chosenKey === undefined || this.semantic === 'off') return
    this.embedAbort?.abort()
    this.abortQueries()
    this.setState('paused')
  }

  resumeSemantic(): void {
    if (this.chosenKey === undefined || this.semantic !== 'paused') return
    this.setState('starting')
    this.embedSoon()
  }

  /** Try again after a failure. */
  retrySemantic(): void {
    if (this.chosenKey === undefined || this.semantic !== 'failed') return
    this.failure = undefined
    this.quotaWaits = 0
    this.quotaUntil = 0
    this.setState('starting')
    this.embedSoon()
  }

  get semanticState(): SemanticState {
    return this.semantic
  }

  private abortQueries(): void {
    for (const ctl of this.queries) ctl.abort()
    this.queries.clear()
  }

  private progress(): SemanticProgress {
    if (this.semantic === 'off') return OFF_PROGRESS
    const v = this.vectorStatus
    return {
      state: this.semantic,
      embedded: v?.embedded ?? 0,
      chunks: v?.chunks ?? 0,
      chars: v?.chars ?? 0,
      tokens: v?.tokens ?? 0,
      pendingChars: v?.pendingChars ?? 0,
      pendingTokens: v?.pendingTokens ?? 0,
      sentTokens: this.sentTokens,
      estimated: this.estimated,
      ...(this.failure ? { failure: this.failure } : {}),
      ...(this.queryFailed ? { queryFailed: true } : {}),
    }
  }

  private setState(state: SemanticState): void {
    this.semantic = state
    this.options.onProgress?.(this.progress())
  }

  private noteVectors(status: VectorStatus): void {
    this.vectorStatus = status
    if (this.semantic === 'off') {
      // Off: only the size of the index, for Settings' estimate before it is turned on.
      this.options.onProgress?.({
        ...OFF_PROGRESS,
        chunks: status.chunks,
        chars: status.chars,
        tokens: status.tokens,
      })
      return
    }
    if (this.embedder && status.model === this.embedder.key) {
      if (status.full) this.semantic = 'full'
      else if (status.pending === 0 && this.semantic !== 'paused' && this.semantic !== 'failed')
        this.semantic = 'done'
    }
    this.options.onProgress?.(this.progress())
  }

  private get now(): number {
    return this.options.now?.() ?? Date.now()
  }

  /** Whether one more request of `tokens` is within the per-minute bounds now. */
  private withinMinute(tokens: number): boolean {
    const now = this.now
    this.sent = this.sent.filter((r) => now - r.at < 60_000)
    const used = this.sent.reduce((n, r) => n + r.tokens, 0)
    return (
      this.sent.length === 0 ||
      (this.sent.length < EMBEDDING_LIMITS.requestsPerMinute &&
        used + tokens <= EMBEDDING_LIMITS.tokensPerMinute)
    )
  }

  /**
   * Wait until one more request of `tokens` is within the per-minute bounds (or the stop). A text
   * over the whole minute's tokens still goes - alone in its minute.
   */
  private async throttle(tokens: number, signal: AbortSignal): Promise<void> {
    const sleep = this.options.sleep ?? sleepFor
    while (!this.withinMinute(tokens)) {
      if (signal.aborted) return
      await sleep(Math.max(1, this.sent[0].at + 60_000 - this.now), signal)
      if (signal.aborted) return
    }
  }

  /** Start the work when there is something to do and nothing stands in its way. */
  private embedSoon(): void {
    if (this.embedding || this.running || !this.embedder || !this.enabled || this.frozen()) return
    if (!['starting', 'building', 'waiting', 'done', 'full'].includes(this.semantic)) return
    if (this.dirty.files || this.dirty.chats || this.timer) return
    const embedder = this.embedder
    const ctl = new AbortController()
    this.embedAbort = ctl
    const exclusive = this.options.exclusive ?? webLock
    this.embedding = exclusive(ctl.signal, () => this.embedLoop(embedder, ctl))
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        if (this.embedAbort === ctl) this.embedAbort = undefined
        this.embedding = undefined
        // A change came while it worked: the pass runs, then this again.
        if (this.dirty.files || this.dirty.chats) return this.schedule(0)
        // Replaced while it ran (a newer credential, another model): the work goes on with that.
        if (this.embedder && this.embedder !== embedder) this.embedSoon()
      })
  }

  private async embedLoop(embedder: Embedder, ctl: AbortController): Promise<void> {
    if (!(await this.open()) || !this.client) return
    const client = this.client
    const sleep = this.options.sleep ?? sleepFor
    const going = () =>
      this.embedder === embedder &&
      this.known &&
      !ctl.signal.aborted &&
      this.enabled &&
      !this.frozen() &&
      this.client === client &&
      !client.closed
    // Before anything is SENT, also no change waiting for its pass (it may take chunks out). A
    // batch already sent is kept whatever changed meanwhile: the worker refuses only the chunks
    // whose text changed (`putVectors`), never one paid for that is still there.
    const fresh = () => going() && !this.dirty.files && !this.dirty.chats
    // A batch that came back: kept while its model is still the one chosen - a newer credential
    // of it, or a moment not known, is the same model, and what was paid for is not sent again.
    // Off, another model, Stop (they abort), the worker gone: dropped.
    const kept = () =>
      this.chosenKey === embedder.key &&
      !ctl.signal.aborted &&
      this.enabled &&
      !this.frozen() &&
      this.client === client &&
      !client.closed
    const first = await client.call({ op: 'vectorModel', model: embedder.key })
    if (first.op !== 'vectors' || !going()) return
    this.noteVectors(first.status)
    while (fresh()) {
      const status = this.vectorStatus
      // Another tab moved the vectors off this model (or off): nothing more from here.
      if (status?.model !== embedder.key) return
      if (status.full) return this.setState('full')
      const wait = this.quotaUntil - this.now
      if (wait > 0) {
        if (this.semantic !== 'waiting') this.setState('waiting')
        await sleep(wait, ctl.signal)
        continue
      }
      const perRequest = Math.max(
        1,
        Math.min(EMBEDDING_LIMITS.perRequest, embedder.maxPerCall ?? EMBEDDING_LIMITS.perRequest),
      )
      const embeddedBefore = status.embedded
      const r = await client.call({ op: 'pending', model: embedder.key, max: perRequest })
      if (r.op !== 'pending' || !going()) return
      // Only what the index holds, as it handed it out - cut again here, whatever it said.
      const items = r.items
        .slice(0, perRequest)
        .map((i) => ({ ...i, text: i.text.slice(0, EMBEDDING_LIMITS.maxChunkChars) }))
      if (!items.length) {
        const v = await client.call({ op: 'vectorStatus' })
        if (v.op !== 'vectors') return
        // `done` only when the worker says nothing waits (`noteVectors`) - never because one
        // batch came back empty.
        this.noteVectors(v.status)
        if (v.status.model !== embedder.key || v.status.full || v.status.pending === 0) return
        // Chunks still wait though none was handed out: another tab made those drawn (taken from
        // the database just now) - draw again; else the stored chunks changed under this tab,
        // and its next pass brings them back.
        if (v.status.embedded > embeddedBefore) continue
        return
      }
      if (this.semantic !== 'building') this.setState('building')
      const tokens = items.reduce((n, i) => n + embeddingTokens(i.text), 0)
      // On this device: nothing is sent, so no per-minute bound and nothing counted.
      if (!embedder.local) {
        await this.throttle(tokens, ctl.signal)
        if (!fresh()) return
        this.sent.push({ at: this.now, tokens })
      }
      let made: { vectors: number[][]; tokens?: number }
      try {
        made = await embedder.embed(
          items.map((i) => i.text),
          'document',
          ctl.signal,
        )
      } catch (err) {
        if (!kept()) return
        const kind = failureOf(err)
        if (kind === 'quota' && this.quotaWaits < EMBEDDING_LIMITS.maxQuotaWaits) {
          // The provider's minute holds for the model whoever asks next (this loop or the next).
          this.quotaWaits++
          this.quotaUntil = this.now + EMBEDDING_LIMITS.quotaWaitMs
          continue
        }
        // The old credential refused, or not known for a moment: not this choice's failure.
        if (!going()) return
        this.failure = kind
        return this.setState('failed')
      }
      this.quotaWaits = 0
      if (embedder.local) {
        /* free, on the device: nothing sent */
      } else if (made.tokens !== undefined) this.sentTokens += made.tokens
      else {
        this.sentTokens += tokens
        this.estimated = true
      }
      // Turned off, another model, Stop, the worker gone: dropped. A file or a chat that changed
      // meanwhile, a newer credential or a moment not known is NOT a reason - the vectors of what
      // is still there are kept.
      if (!kept()) return
      if (made.vectors.length !== items.length) {
        if (!going()) return
        this.failure = 'failed'
        return this.setState('failed')
      }
      const put = await client.call({
        op: 'putVectors',
        model: embedder.key,
        items: items.map((i, n) => ({ id: i.id, hash: i.hash, vector: made.vectors[n] })),
      })
      if (put.op !== 'vectors') return
      this.noteVectors(put.status)
      // A vector that could not be kept leaves its chunk pending: drawn again it would be sent -
      // and paid for - again and again with the same answer. And a batch of which nothing was
      // kept although no part changed meanwhile (and the vectors are still of this model, not
      // full) has the same end. Either way the work stops, said (`unusable`), until Try again.
      const nothingKept = put.kept === 0 && !put.stale && put.status.model === embedder.key
      if ((put.unusable ?? 0) > 0 || (nothingKept && !put.status.full)) {
        if (!going()) return
        this.failure = 'unusable'
        return this.setState('failed')
      }
      if (this.semantic === 'done') return
      if (this.semantic !== 'building') this.setState('building')
    }
  }

  /**
   * The query's vector, with the same model - or nothing: off, not known, Stopped, failed,
   * waiting after a quota answer, no vectors yet, over the minute's bounds, a failed or slow
   * call, or turned off while it ran.
   */
  private async embedQuery(
    query: string,
  ): Promise<{ semantic: { model: string; vector: number[] }; tokens: number } | undefined> {
    const embedder = this.embedder
    const v = this.vectorStatus
    if (!embedder || !this.known || !v || v.model !== embedder.key || v.embedded < 1)
      return undefined
    // Stopped ("nothing is sent until you resume"), failed (a refused key, no balance) or waiting
    // out the provider's quota answer (a 429): no query - words alone.
    if (
      this.semantic === 'off' ||
      this.semantic === 'paused' ||
      this.semantic === 'failed' ||
      this.semantic === 'waiting' ||
      this.quotaUntil > this.now
    )
      return undefined
    const tokens = embeddingTokens(query)
    // The queries count against the same minute; over it, words alone - a search never waits.
    if (!embedder.local) {
      if (!this.withinMinute(tokens)) return undefined
      this.sent.push({ at: this.now, tokens })
    }
    const ctl = new AbortController()
    this.queries.add(ctl)
    const sleep = this.options.sleep ?? sleepFor
    try {
      const made = await Promise.race([
        embedder.embed([query], 'query', ctl.signal),
        sleep(EMBEDDING_LIMITS.queryTimeoutMs, ctl.signal).then(() => undefined),
      ])
      // Turned off or changed while it ran: its answer is not used.
      if (ctl.signal.aborted || this.embedder !== embedder) return undefined
      const vector = made?.vectors[0]
      if (!made || !Array.isArray(vector)) throw new Error('no vector')
      if (this.queryFailed) {
        this.queryFailed = false
        this.options.onProgress?.(this.progress())
      }
      return {
        semantic: { model: embedder.key, vector },
        tokens: embedder.local ? 0 : (made.tokens ?? tokens),
      }
    } catch {
      if (ctl.signal.aborted || this.embedder !== embedder) return undefined
      this.queryFailed = true
      this.options.onProgress?.(this.progress())
      return undefined
    } finally {
      this.queries.delete(ctl)
      ctl.abort()
    }
  }
}
