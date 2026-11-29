import * as core from '@dudko.dev/agent-web'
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

export interface ChatHistoryStoreOptions {
  /** IndexedDB database (default 'agent-web-react'). */
  dbName?: string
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
export class ChatHistoryStore {
  /** The IndexedDB database (undefined in memory): the name its `chats` notices go out under. */
  readonly dbName: string | undefined
  private readonly name: string
  private readonly storeName: string
  private readonly memory?: Map<string, ChatRecord>
  private db?: Promise<IDBDatabase>

  constructor(opts: ChatHistoryStoreOptions = {}) {
    this.name = opts.dbName ?? 'agent-web-react'
    this.storeName = opts.storeName ?? 'chats'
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
    const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(this.name, DB_VERSION)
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

  private announce(notice: { op: 'put' | 'delete' | 'clear'; key?: string }): void {
    if (typeof core.postStorageChange === 'function') {
      core.postStorageChange(this.dbName, { kind: 'chats', ...notice })
    }
  }

  /**
   * Read the stored record and write what `merge` makes of it in ONE readwrite transaction: no
   * other tab's save can land between the read and the write. `merge` is synchronous (a
   * transaction does not survive an await). Resolves with what was written, once committed.
   */
  async putMerged(
    id: string,
    merge: (stored: ChatRecord | undefined) => ChatRecord,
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
    this.announce({ op: 'put', key: id })
    return written
  }

  async list(): Promise<ChatSummary[]> {
    const all = this.memory
      ? [...this.memory.values()]
      : await req((await this.tx('readonly')).getAll() as IDBRequest<ChatRecord[]>)
    return all
      .map(({ messages, ...rest }) => ({ ...rest, messageCount: messages.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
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

const oneLine = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()

/**
 * A chat's title: its first user message, trimmed. A first message of attachments only is named
 * by what was said in it once the run has transcribed it (the next answer's transcript of an
 * attachment), else by `attachmentsText` - "Voice message", or the files' names.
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

/** A fresh, sortable conversation id (also a valid memory session id). */
export const newChatId = (): string =>
  `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
