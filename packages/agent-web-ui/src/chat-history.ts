import { loadAgentCore } from './core-later.js'
import type { IUsage } from '@dudko.dev/agent-web'
import type { ChatAttachment, ChatMessage } from './types.js'

/**
 * Saved conversations — the transcript a chat UI shows (messages with their
 * tool calls, usage and image attachments), one record per conversation. The
 * agent's own memory (what the MODEL sees) lives in the core's ContextStore
 * under the same id; keep both and a reloaded chat continues where it was.
 */
export interface ChatRecord {
  /** Also the agent's memory session id. */
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  totalUsage?: IUsage
}

/** A list entry (no messages). */
export type ChatSummary = Omit<ChatRecord, 'messages'> & { messageCount: number }

/**
 * A store's name for what a caller now has of a chat, answered by `get` and `save` and handed
 * back in `ChatBase.mark`. Opaque; a store without any answers none.
 */
export type ChatMark = string

/**
 * The `namespace` of the `host` notice that says a chat was saved while its answer is written (a
 * draft, `key` = the chat id): a listener reads that one chat, or nothing - never the whole list.
 */
export const CHAT_DRAFT_NOTICE = 'chat-draft'

/** `view` holds an answer of this window's that is still being written: its save is a draft. */
export const isDraft = (view: Pick<ChatRecord, 'messages'>): boolean =>
  view.messages.some((m) => m.pending && !m.remote)

/** A record's line in the list. */
export const summaryOf = ({ messages, ...rest }: ChatRecord): ChatSummary => ({
  ...rest,
  messageCount: messages.length,
})

/**
 * Where saved chats live - the seam `useChatHistory` and `<AgentChat history>` take. The
 * IndexedDB `ChatHistoryStore` (the default) implements it, and so can a store of your own (a
 * server, another database): pass it as `store` / `history`.
 *
 * What a store owes its callers:
 * - `list` is ordered by `byRecency` and holds no messages (`messageCount` instead); `get` answers
 *   the whole record or `undefined`;
 * - `save` is the one write of a chat open in a window: it reads what is stored and writes the
 *   merge (`mergeChatRecord`) as ONE step, so that two windows saving at once lose no turn, and
 *   resolves once the write is durable;
 * - the record `save` and `get` answer says the `updatedAt` the store keeps, to the millisecond
 *   (`mergeChatRecord` gives a record written over another a later one than it): a window takes
 *   any other time than the one it saw for another window's write;
 * - a store may answer a `mark` with what `get` or `save` hands out, to tell its callers' views
 *   of a chat apart: the caller hands back the mark of the LATEST answer it took in the
 *   `ChatBase` of its next save (an older one stands for an older base). A store must save
 *   rightly without one, or with one it no longer knows;
 * - once a write is durable, the other tabs of the origin hear which chat changed - a `chats`
 *   notice, `postStorageChange(dbName, { kind: 'chats', op, key })` of the core - when the store
 *   is one they share (`dbName` set); never a message, never a title.
 *
 * With drafts on (`useChatHistory`'s `drafts`: on for `ChatHistoryStore`, off unless asked for any
 * other store), `save` is also called while an answer is written, and then it must also:
 * - honour `ChatBase.drafts`, the stored messages this window saved while they were written (view
 *   id to stored id): put the view's message in the stored one's place, and drop the stored one
 *   when the view no longer has it - `mergeChatRecord` does both. A store that only appends what
 *   is not `base.known` saves every turn twice;
 * - keep what is stored of a run the view only follows from another tab (messages marked
 *   `remote`): never write those messages, and never remove the stored ones of their run;
 * - announce a draft (`isDraft(view)`) as `{ kind: 'host', namespace: CHAT_DRAFT_NOTICE,
 *   op: 'put', key }`, not as `chats`, so that no tab reads every chat again for it.
 *
 * These four are all the chat UI asks of a store (and `peek`, for one that needs it).
 * (`ChatHistoryStore` has more - `put`, a record written as it is, and `clear` - which the app's
 * backup uses on that class.)
 */
export interface ChatRecordStore {
  /**
   * The database the tabs share: the name the `chats` notices go out under (and
   * `useChatHistory` listens under). Absent for a store nothing of which is shared (memory).
   */
  readonly dbName?: string
  list(): Promise<ChatSummary[]>
  get(id: string): Promise<(ChatRecord & { mark?: ChatMark }) | undefined>
  /**
   * Optional: the record of `get`, only to be looked at - the search reads every chat with it. For
   * a store whose `get` remembers what it handed out (a `mark`). Default: `get`.
   */
  peek?(id: string): Promise<ChatRecord | undefined>
  /**
   * Save the chat as a window shows it, merged with what another window saved since `base`
   * (`mergeChatRecord`: the rules, `merged` says whether the stored chat was the truth). Resolves
   * with the record as written.
   */
  save(
    view: ChatRecord,
    base: ChatBase | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ record: ChatRecord; merged: boolean; mark?: ChatMark }>
  delete(id: string): Promise<void>
}

export interface ChatHistoryStoreOptions {
  /** IndexedDB database (default 'agent-web-react'). */
  dbName?: string
  /**
   * The schema version to open the database at (default 1: the package's own). A version above
   * it only shuts out older copies of the package, whose store the database is no longer for; the
   * store's one object store is the same at any version. A version the database is already above
   * fails with `VersionError`.
   */
  version?: number
  /**
   * Called when the upgrade to `version` is held back by another connection that does not close on
   * `versionchange`. The open goes on waiting and finishes once that connection closes; a page can
   * say "close the other windows" meanwhile.
   */
  onBlocked?: () => void
  /** Object store (default 'chats'). */
  storeName?: string
  /** Keep chats in memory only (tests, private mode; also the fallback without IndexedDB). */
  memory?: boolean
}

const DB_VERSION = 1

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

/**
 * A write, settled when its transaction COMMITTED (a request's success comes before that: the
 * transaction can still abort). Only then may the other tabs be told.
 */
const committed = (tx: IDBTransaction, r: IDBRequest): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? r.error ?? new Error('the transaction was aborted'))
    tx.onerror = () => reject(tx.error ?? r.error)
  })

/**
 * IndexedDB-backed chat history (raw IndexedDB — no extra dependency). Every tab of the origin
 * shares it: once a write has committed the other tabs hear which chat changed (a `chats`
 * notice from the core's `postStorageChange` - the id, never a message), and `useChatHistory`
 * there refreshes.
 */
export class ChatHistoryStore implements ChatRecordStore {
  /** The IndexedDB database (undefined in memory): the name its `chats` notices go out under. */
  readonly dbName: string | undefined
  private readonly name: string
  private readonly storeName: string
  private readonly version: number
  private readonly onBlocked?: () => void
  private readonly memory?: Map<string, ChatRecord>
  private db?: Promise<IDBDatabase>

  constructor(opts: ChatHistoryStoreOptions = {}) {
    this.name = opts.dbName ?? 'agent-web-react'
    this.storeName = opts.storeName ?? 'chats'
    this.version = opts.version ?? DB_VERSION
    this.onBlocked = opts.onBlocked
    if (opts.memory || typeof indexedDB === 'undefined') this.memory = new Map()
    this.dbName = this.memory ? undefined : this.name
  }

  /**
   * The store's connection, opened on first use. Never in another tab's way: when another
   * connection asks to delete or upgrade the database (`versionchange` - another tab's
   * `indexedDB.deleteDatabase`, a newer copy of this package), it is closed at once, so that
   * request goes ahead instead of waiting for this tab to close; one the browser closed by itself
   * (site data cleared) is let go too. The next use opens the database again - after a deletion a
   * new, empty one (no chats: `list()` is empty, a save starts it again); after an upgrade by a
   * newer copy, the open fails until the page is reloaded with that copy.
   */
  private open(): Promise<IDBDatabase> {
    if (this.db) return this.db
    if (!(Number.isSafeInteger(this.version) && this.version >= DB_VERSION)) {
      return Promise.reject(
        new RangeError(
          `the version of "${this.name}" must be a whole number of at least ${DB_VERSION}, ` +
            `not ${JSON.stringify(this.version) ?? String(this.version)}`,
        ),
      )
    }
    const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(this.name, this.version)
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(this.storeName)) {
          r.result.createObjectStore(this.storeName, { keyPath: 'id' })
        }
      }
      r.onsuccess = () => {
        const db = r.result
        const forget = () => {
          if (this.db === opening) this.db = undefined
        }
        // Listeners, not `onversionchange` / `onclose`: a host's own handler on the connection
        // is not replaced, and cannot replace these.
        db.addEventListener('versionchange', () => {
          forget()
          db.close()
        })
        db.addEventListener('close', forget)
        resolve(db)
      }
      r.onerror = () => reject(r.error)
      r.onblocked = () => {
        // The host's own: what it throws is not the open's.
        try {
          this.onBlocked?.()
        } catch (err) {
          console.warn('[agent-web-ui] onBlocked threw:', err)
        }
      }
    }).catch((err: unknown) => {
      if (this.db === opening) this.db = undefined
      throw err
    })
    this.db = opening
    return opening
  }

  private async tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.open()
    return db.transaction(this.storeName, mode).objectStore(this.storeName)
  }

  /** One write in its own transaction, resolved once it committed - then the notice. */
  private async write(
    op: (store: IDBObjectStore) => IDBRequest,
    notice: { op: 'put' | 'delete' | 'clear'; key?: string },
  ): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(this.storeName, 'readwrite')
    await committed(tx, op(tx.objectStore(this.storeName)))
    this.announce(notice)
  }

  private announce(notice: { op: 'put' | 'delete' | 'clear'; key?: string }, draft = false): void {
    // The core loaded on the first write (never by a chat that saves nothing).
    loadAgentCore().then(
      (core) => {
        if (typeof core.postStorageChange === 'function') {
          core.postStorageChange(
            this.dbName,
            draft
              ? { kind: 'host', namespace: CHAT_DRAFT_NOTICE, ...notice }
              : { kind: 'chats', ...notice },
          )
        }
      },
      () => {},
    )
  }

  /**
   * Read the stored record and write what `merge` makes of it in ONE readwrite transaction: no
   * other tab's save can land between the read and the write. `merge` is synchronous (a
   * transaction does not survive an await). Resolves with what was written, once committed.
   * `draft`: saved while its answer is written - announced as such (`CHAT_DRAFT_NOTICE`).
   */
  async putMerged(
    id: string,
    merge: (stored: ChatRecord | undefined) => ChatRecord,
    { draft = false }: { draft?: boolean } = {},
  ): Promise<ChatRecord> {
    if (this.memory) {
      const record = merge(this.memory.get(id))
      this.memory.set(record.id, structuredClone(record))
      return record
    }
    const db = await this.open()
    const tx = db.transaction(this.storeName, 'readwrite')
    const store = tx.objectStore(this.storeName)
    let written: ChatRecord | undefined
    let failed: unknown
    const read = store.get(id) as IDBRequest<ChatRecord | undefined>
    const done = committed(tx, read)
    read.onsuccess = () => {
      try {
        written = merge(read.result)
        store.put(written)
      } catch (err) {
        failed = err
        tx.abort()
      }
    }
    try {
      await done
    } catch (err) {
      throw failed ?? err
    }
    if (!written) throw new Error('the chat could not be saved')
    this.announce({ op: 'put', key: id }, draft)
    return written
  }

  /** `ChatRecordStore.save`: `mergeChatRecord` inside one readwrite transaction (`putMerged`). */
  async save(
    view: ChatRecord,
    base: ChatBase | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ record: ChatRecord; merged: boolean }> {
    let merged = false
    const record = await this.putMerged(
      view.id,
      (stored) => {
        const out = mergeChatRecord(view, stored, base, texts)
        merged = out.merged
        return out.record
      },
      { draft: isDraft(view) },
    )
    return { record, merged }
  }

  async list(): Promise<ChatSummary[]> {
    const all = this.memory
      ? [...this.memory.values()]
      : await req((await this.tx('readonly')).getAll() as IDBRequest<ChatRecord[]>)
    return all.map(summaryOf).sort(byRecency)
  }

  /** How many chats are saved, none of them read. */
  async count(): Promise<number> {
    if (this.memory) return this.memory.size
    return req((await this.tx('readonly')).count())
  }

  async get(id: string): Promise<ChatRecord | undefined> {
    if (this.memory) return this.memory.get(id)
    return req((await this.tx('readonly')).get(id) as IDBRequest<ChatRecord | undefined>)
  }

  async put(record: ChatRecord): Promise<void> {
    if (this.memory) {
      this.memory.set(record.id, structuredClone(record))
      return
    }
    await this.write((store) => store.put(record), { op: 'put', key: record.id })
  }

  async delete(id: string): Promise<void> {
    if (this.memory) {
      this.memory.delete(id)
      return
    }
    await this.write((store) => store.delete(id), { op: 'delete', key: id })
  }

  async clear(): Promise<void> {
    if (this.memory) {
      this.memory.clear()
      return
    }
    await this.write((store) => store.clear(), { op: 'clear' })
  }
}

/** The words a chat's title and a message of attachments only are said with (`AgentLabels`'). */
export interface AttachmentTexts {
  /** A recording - audio attachments only (default "Voice message"). */
  voiceMessage?: string
}

/**
 * A message of attachments only, in words - where a text is needed (a chat's title, the name a
 * screen reader gives the message): `voiceMessage` when every attachment is audio (a voice
 * message), else the files' names.
 */
export const attachmentsText = (
  attachments: readonly ChatAttachment[],
  texts: AttachmentTexts = {},
): string =>
  attachments.length > 0 && attachments.every((a) => a.mediaType.toLowerCase().startsWith('audio/'))
    ? (texts.voiceMessage ?? 'Voice message')
    : attachments.map((a) => a.name).join(', ')

// The C0 controls that are not white space, and DEL: the escape codes of pasted terminal output,
// what a PDF's text carries. Nothing draws them, and a reader of the record may refuse them.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f]/g

const oneLine = (text: string | undefined): string =>
  (text ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim()

/**
 * A chat's title: its first user message on one line, with no control character, trimmed. A first
 * message of attachments only is named by what was said in it once the run has transcribed it (the
 * next answer's transcript of an attachment), else by `attachmentsText` - "Voice message", or the
 * files' names.
 */
export const chatTitle = (messages: ChatMessage[], texts: AttachmentTexts = {}): string => {
  const at = messages.findIndex((m) => m.role === 'user')
  const user = at >= 0 ? messages[at] : undefined
  let first = oneLine(user?.content)
  if (!first && user?.attachments?.length) {
    const answer = messages.slice(at + 1).find((m) => m.role === 'assistant')
    const heard = answer?.transcripts?.find((t) => t.source === 'attachment')?.text
    first = oneLine(heard) || oneLine(attachmentsText(user.attachments, texts))
  }
  if (!first) return 'New chat'
  return first.length > 60 ? `${first.slice(0, 59)}…` : first
}

/**
 * A fresh conversation id (also a valid memory session id): a UUID in lower case, from the
 * platform's random source - `crypto.randomUUID()`, or the same version-4 layout from
 * `crypto.getRandomValues` where the page is not a secure context (no `randomUUID` there). Never
 * `Math.random`. Ids made by earlier versions (`chat-<time, base 36>-<random, base 36>`) stay
 * valid as they are: an id is only a key - nothing reads a time out of it or orders by it
 * (`list` orders by the record's own times).
 */
/**
 * The chats' order: the most recently updated first, then the most recently created, then the id
 * (only to be the same in every tab). By the record's own times, never by its id: ids are random.
 */
export const byRecency = (
  a: Pick<ChatRecord, 'id' | 'updatedAt' | 'createdAt'>,
  b: Pick<ChatRecord, 'id' | 'updatedAt' | 'createdAt'>,
): number =>
  b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export const newChatId = (): string => {
  const c = globalThis.crypto
  if (typeof c.randomUUID === 'function') return c.randomUUID().toLowerCase()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// ── Two tabs, one chat: the merge of a save ─────────────────────────────────

/** The token counts: a total has all six, zero or not. */
const TOKEN_KEYS = new Set([
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cachedInputTokens',
  'cacheWriteTokens',
])

/**
 * `base` plus each of `more`, counter by counter - every number a usage holds, so the media and
 * decision calls of a turn merged in are counted too. A counter that is not a token count is left
 * out once it comes to nothing (a usage without media has no such field).
 */
const sumUsage = (base: IUsage | undefined, more: (IUsage | undefined)[]): IUsage => {
  const out = { ...(base ?? {}) } as Record<string, number>
  const summed = new Set<string>()
  for (const u of more) {
    for (const [k, n] of Object.entries(u ?? {})) {
      if (typeof n !== 'number' || !Number.isFinite(n)) continue
      out[k] = (out[k] ?? 0) + n
      summed.add(k)
    }
  }
  for (const k of summed) if (!TOKEN_KEYS.has(k) && !(out[k] > 0)) delete out[k]
  for (const k of TOKEN_KEYS) out[k] ??= 0
  return out as unknown as IUsage
}

/** `stored` holds messages of a run the view shows as followed from another tab. */
const holdsFollowed = (stored: ChatRecord, view: ChatRecord): boolean => {
  const followed = new Set(view.messages.filter((m) => m.remote && m.runId).map((m) => m.runId))
  return followed.size > 0 && stored.messages.some((m) => m.runId && followed.has(m.runId))
}

const negated = (usage: IUsage | undefined): IUsage | undefined =>
  usage &&
  (Object.fromEntries(
    Object.entries(usage).map(([k, n]) => [k, typeof n === 'number' ? -n : n]),
  ) as unknown as IUsage)

/** Ids for messages appended after `after`'s: past its highest `msg-<n>`, so none collide. */
const renumber = (own: ChatMessage[], after: ChatMessage[]): ChatMessage[] => {
  let next = after.reduce(
    (max, m) => Math.max(max, Number(/^msg-(\d+)$/.exec(m.id)?.[1] ?? -1)),
    -1,
  )
  return own.map((m) => ({ ...m, id: `msg-${(next += 1)}` }))
}

/** When a message's turn began, if it says (a finite number: a record from elsewhere may not). */
const turnAt = (m: ChatMessage): number | undefined =>
  typeof m.startedAt === 'number' && Number.isFinite(m.startedAt) ? m.startedAt : undefined

/**
 * The stored messages with this tab's own new ones (in their order) among them, each where its
 * turn belongs: after every stored message, except a stored turn that began LATER - another tab's,
 * run once this tab's had given the session back and saved first (this tab was frozen before its
 * save) - which it goes before. Only what the times tell: a stored message without one is never
 * passed (a chat saved before turns had times merges as it always did: this tab's own after it),
 * nor is one of the same time, and an own message without one goes after all that is stored. It
 * only inserts: nothing is dropped, doubled or moved among the stored ones.
 */
const placeByTurn = (stored: ChatMessage[], own: ChatMessage[]): ChatMessage[] => {
  // The stored messages that may be passed: those after the last one without a time.
  let i = stored.length
  while (i > 0 && turnAt(stored[i - 1]) !== undefined) i -= 1
  const out = stored.slice(0, i)
  for (const m of own) {
    const at = turnAt(m)
    // Every stored message up to the first whose turn began after this one's (all of them when
    // this one has no time). Past the last untimed one, each stored message has a time.
    while (i < stored.length && (at === undefined || turnAt(stored[i])! <= at)) {
      out.push(stored[i])
      i += 1
    }
    out.push(m)
  }
  return [...out, ...stored.slice(i)]
}

/** What this tab last read or wrote of a chat: the very message objects, and when. */
export interface ChatBase {
  /** The messages as read or written (by identity: an edit, a reset or a trim is not "known"). */
  known: ReadonlySet<ChatMessage>
  /**
   * The `updatedAt` of the stored record this view stands for, as it was written: a record that
   * says another time was written since. -1 (no record says it) where the view stands for none,
   * so that the next save merges.
   */
  updatedAt: number
  /** The `mark` the store answered with them, if it did. */
  mark?: ChatMark
  /**
   * This tab's messages saved while their turn was still being written: the stored message's id by
   * the view's. They are not `known` - the next save writes them as they are then. A merge puts the
   * view's message in the stored one's place instead of adding it again, and drops the stored one
   * when the view no longer has it (a message taken back before its run began).
   */
  drafts?: ReadonlyMap<string, string>
  /**
   * What each of those drafts was (`draftKey`), by the stored id. A stored message at that id that
   * is another one - a restored backup, another window - is neither replaced nor taken out.
   */
  draftKeys?: ReadonlyMap<string, string>
}

/** This tab's view holds a message of its own (not another tab's, relayed) it never read or wrote. */
export const ownUnsaved = (messages: ChatMessage[], base: ChatBase | undefined): boolean =>
  messages.some((m) => !m.remote && !base?.known.has(m))

/**
 * What a message written as it was answered is told by: its turn (role and `runId`), or - for one
 * no run has taken yet - its role and words.
 */
export const draftKey = ({ role, runId, content }: ChatMessage): string =>
  JSON.stringify(runId ? [role, runId] : [role, '', content])

/** This tab's view says nothing new (every message is one it read or wrote). */
export const unchangedSince = (messages: ChatMessage[], base: ChatBase | undefined): boolean =>
  base !== undefined &&
  messages.length === base.known.size &&
  messages.every((m) => base.known.has(m))

/**
 * The record to save. A turn this tab only followed from another tab (`remote`) is never saved
 * from here - that tab saves its own, unclipped copy. When another tab saved the chat after this
 * tab last read or wrote it (or saved a chat this tab never read), THAT record is the truth for
 * everything that is not this tab's own: this tab's own new messages - by identity, not by count,
 * so a reset or a trim here drops nothing there - go after it, each before a stored turn that
 * began after its own (`ChatMessage.startedAt`: this tab saved its turn late, after another tab
 * ran the next one and saved first). Without times, after it all.
 */
export const mergeChatRecord = (
  view: ChatRecord,
  stored: ChatRecord | undefined,
  base: ChatBase | undefined,
  /** The words of a title of attachments only (`chatTitle`). */
  texts?: AttachmentTexts,
): { record: ChatRecord; merged: boolean } => {
  const local = view.messages.filter((m) => !m.remote)
  // That a chat was written since is told by its time alone (`ChatBase.updatedAt`), so a record
  // written over a stored one says a later time than it, whatever this window's clock says: two
  // writes can fall in one millisecond, and a clock can be set back. (Here, between the store's
  // read and its write: `putMerged`.)
  const updatedAt =
    stored && Number.isFinite(stored.updatedAt)
      ? Math.max(view.updatedAt, stored.updatedAt + 1)
      : view.updatedAt
  // A turn shown from another tab's run took the place of the copy read from here: what is stored
  // of it stays, however old (that tab may have closed, and nothing else would write it again).
  // (Any OTHER time, an earlier one too: a window of a release before this one writes its own.)
  if (!stored || (base && stored.updatedAt === base.updatedAt && !holdsFollowed(stored, view))) {
    return { record: { ...view, updatedAt, messages: local }, merged: false }
  }
  // What this tab saved while it was being written is its own: the view's goes in its place.
  const drafted = new Map([...(base?.drafts ?? [])].map(([from, at]) => [at, from]))
  const mine = new Map(local.map((m) => [m.id, m]))
  // A turn of this window's that is stored already (a write whose answer never came): by its run.
  const turnOf = (m: ChatMessage) => (m.runId ? `${m.role} ${m.runId}` : undefined)
  const unsaved = new Map(
    local.filter((m) => m.runId && !base?.known.has(m)).map((m) => [turnOf(m), m]),
  )
  const placed = new Set<ChatMessage>()
  const gone: ChatMessage[] = []
  const kept: ChatMessage[] = []
  for (const theirs of stored.messages) {
    const was = base?.draftKeys?.get(theirs.id)
    // Not the draft once written here, but another message at its id: it is left as it is.
    const from = was !== undefined && draftKey(theirs) !== was ? undefined : drafted.get(theirs.id)
    const again = unsaved.get(turnOf(theirs))
    if (from === undefined && !again) {
      kept.push(theirs)
      continue
    }
    gone.push(theirs)
    const now = again ?? mine.get(from!)
    if (now && now.role === theirs.role && !placed.has(now)) {
      placed.add(now)
      kept.push({ ...now, id: theirs.id })
    }
  }
  const own = local.filter((m) => !base?.known.has(m) && !placed.has(m))
  const messages = placeByTurn(kept, renumber(own, kept))
  return {
    record: {
      ...view,
      updatedAt,
      createdAt: stored.createdAt,
      title: chatTitle(messages, texts),
      messages,
      // The stored total counts the drafts as they were saved: theirs out, this tab's in.
      totalUsage: sumUsage(stored.totalUsage, [
        ...gone.map((m) => (m.role === 'assistant' ? negated(m.usage) : undefined)),
        ...[...placed, ...own].map((m) => (m.role === 'assistant' ? m.usage : undefined)),
      ]),
    },
    merged: true,
  }
}

/** Why a chat could not be saved, as far as its error says. */
export type SaveFailureReason = 'full' | 'outdated' | 'other'

/**
 * Read a failed save's error (and what caused it): `full` - the browser or the store has no room
 * (`QuotaExceededError`, `quota_exceeded`); `outdated` - a newer copy of the page owns the database
 * now (`VersionError`, `schema_too_new`), so only a reload saves again; `other` - anything else.
 */
export const saveFailureReason = (error: unknown): SaveFailureReason => {
  let at = error
  for (let depth = 0; at && typeof at === 'object' && depth < 5; depth += 1) {
    const { name, code, cause } = at as { name?: unknown; code?: unknown; cause?: unknown }
    if (name === 'QuotaExceededError' || code === 'quota_exceeded') return 'full'
    if (name === 'VersionError' || code === 'schema_too_new') return 'outdated'
    at = cause
  }
  return 'other'
}

/**
 * A chat as plain text, for a person to keep (copied, or a file): each message under its speaker,
 * with the names of what was attached. Tool calls and steps are not in it.
 */
export const chatAsText = (
  messages: readonly ChatMessage[],
  speakers: { user: string; assistant: string },
): string =>
  messages
    .map((m) => {
      const files = (m.attachments ?? []).map((a) => a.name).join(', ')
      const body = [m.content, files && `[${files}]`].filter(Boolean).join('\n')
      return body ? `${speakers[m.role]}:\n${body}` : ''
    })
    .filter(Boolean)
    .join('\n\n')

/**
 * What `useChatHistory` does to save the open chat: the store's `save` - on `ChatHistoryStore` the
 * stored record is read and the merged one written in ONE readwrite transaction
 * (`putMerged`), so another tab's save cannot land between the two.
 */
export const saveChat = async (
  store: ChatRecordStore,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts?: AttachmentTexts,
): Promise<{ record: ChatRecord; merged: boolean; mark?: ChatMark }> =>
  store.save(view, base, texts)

/** `value` is a store of chats (`ChatRecordStore`) - what `<AgentChat history>` is told from a hook's result. */
export const isChatRecordStore = (value: unknown): value is ChatRecordStore => {
  const v = value as Partial<Record<keyof ChatRecordStore, unknown>> | null | undefined
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.list === 'function' &&
    typeof v.get === 'function' &&
    typeof v.save === 'function' &&
    typeof v.delete === 'function'
  )
}
