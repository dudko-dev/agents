// The chats of a workspace in the extension's own database: one SQLite file for every window
// (`context.globalStorageUri`, on the side the extension runs on), through the storage contract
// (`@dudko.dev/agent/store-sqlite`): a chat's header and its messages, a turn added or a chat
// deleted without rewriting the others, a workspace's rows under its own `owner`. No `vscode` here.
//
// `chat-history.ts`, the chats in the workspace state, is the old way: used where there is no
// `node:sqlite`, in a container (`keepsChatDatabase`) and when the database cannot be used. What
// it holds is copied here at first use, read back and then marked; its value is not deleted (an
// older version of the extension reads it), only the chats the person deletes are taken out of it.
import { createHash } from 'node:crypto'
import path from 'node:path'
import {
  titleOf,
  type ChatHistory,
  type ChatSummary,
  type SavedChat,
  type SavedTurn,
} from './chat-history.ts'
import type { LocalGateway } from './gateway.ts'
import { BRIDGE_BASE_URL } from './protocol.ts'

export const CHAT_DB = 'chats.sqlite'

export const STORE_LIMITS = {
  /** Chats of one workspace; past it the oldest is deleted. */
  chats: 500,
  /** Turns of one chat; past it the oldest go. */
  turns: 500,
  /** Characters of one message kept. */
  textChars: 200_000,
  /** How long a call waits for another window's lock before the database is given up on. */
  busyTimeoutMs: 5000,
} as const

const ID = /^[A-Za-z0-9_-]{1,128}$/
/** Where the chats taken from the old way are marked (`kv`). */
const MOVED = 'vscode-moved'
const PAGE = 500
const MAX_MILLIS = 8_640_000_000_000_000

/** What is used of the store. */
export interface ChatStore {
  call<T = unknown>(op: string, args?: Record<string, unknown>): Promise<T>
  close(): Promise<void>
}

// The remotes that are inside a container (`vscode.env.remoteName`): the Dev Containers extension's,
// and a codespace, whose rebuild keeps only `/workspaces`.
const IN_CONTAINER =
  /^(dev-container|attached-container|k8s-container|apple-container|exec|codespaces)$/

/**
 * Whether chats go into a database on this remote (`undefined`: a local window). Not in a
 * container: the extension's storage is inside it, and a rebuild would take the file along -
 * the workspace state, on the side of the window, stays.
 */
export const keepsChatDatabase = (remoteName: string | undefined): boolean =>
  !IN_CONTAINER.test(remoteName ?? '')

/**
 * The database in `dir`, or `undefined` where the old way goes on: in a container, and where
 * there is no `node:sqlite` to open it with.
 */
export const openChatStore = async (
  dir: string,
  remoteName: string | undefined,
  busyTimeoutMs: number = STORE_LIMITS.busyTimeoutMs,
): Promise<ChatStore | undefined> => {
  if (!keepsChatDatabase(remoteName) || !process.getBuiltinModule?.('node:sqlite')) return undefined
  // Loaded at the first use, never at activation.
  const { openSqliteStore } = await import('@dudko.dev/agent/store-sqlite')
  return openSqliteStore({ path: path.join(dir, CHAT_DB), busyTimeoutMs })
}

/** A value kept in the workspace state. */
export interface Kept<T> {
  get(): unknown
  set(value: T): PromiseLike<void>
}

/**
 * The `owner` of a workspace's rows. A window with a folder or a workspace file: made from its
 * URI, and kept - VS Code carries the workspace state along when a folder becomes a multi-root
 * workspace or that one is saved, and the chats with it. Windows without a folder have their own,
 * one for all of them: a chat of a window that is closed for good stays in a list.
 */
export const chatWorkspaceOf = (identity: string | undefined, kept: Kept<string>): string => {
  if (identity === undefined) return 'no-folder'
  const known = kept.get()
  if (typeof known === 'string' && /^ws-[0-9a-f]{32}$/.test(known)) return known
  const key = `ws-${createHash('sha256').update(identity).digest('hex').slice(0, 32)}`
  void kept.set(key)
  return key
}

interface Header {
  id: string
  title: string
  createdAt: number
  contentAt: number
  changeSeq: number
  messageCount: number
}

interface Row {
  msgId: string
  json: unknown
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const millis = (at: number): number =>
  Number.isFinite(at) ? Math.min(Math.max(Math.round(at), 0), MAX_MILLIS) : 0

// A title is a text column: no control characters, and no half of a surrogate pair (it would not
// be read back as written).
const titled = (title: string): string =>
  title.replace(/\p{Surrogate}/gu, '\ufffd').replace(/[\u0000-\u001f\u007f]+/g, ' ')

const cap = (s: string): string => {
  if (s.length <= STORE_LIMITS.textChars) return s
  let end = STORE_LIMITS.textChars - 1
  if (/[\ud800-\udbff]/.test(s[end - 1]!)) end -= 1
  return `${s.slice(0, end)}…`
}

const keptTurn = (t: SavedTurn): SavedTurn => ({
  input: cap(t.input),
  text: cap(t.text),
  ...(t.historyText && t.historyText !== t.text ? { historyText: cap(t.historyText) } : {}),
})

/** A turn is two messages: the question, and the answer with the agent's history text. */
const messagesOf = (turns: readonly SavedTurn[], first: number) =>
  turns.flatMap((t, i) => [
    { id: `msg-${first + 2 * i}`, role: 'user', content: t.input },
    {
      id: `msg-${first + 2 * i + 1}`,
      role: 'assistant',
      content: t.text,
      ...(t.historyText !== undefined ? { historyText: t.historyText } : {}),
    },
  ])

const turnsOf = (rows: readonly Row[]): SavedTurn[] => {
  const out: SavedTurn[] = []
  let asked = ''
  for (const { json } of rows) {
    if (!isRecord(json) || typeof json.content !== 'string') continue
    if (json.role === 'user') asked = json.content
    if (json.role !== 'assistant') continue
    out.push({
      input: asked,
      text: json.content,
      ...(typeof json.historyText === 'string' ? { historyText: json.historyText } : {}),
    })
    asked = ''
  }
  return out
}

/** What a turn is told apart by. */
const turnKey = (t: SavedTurn): string =>
  createHash('sha256')
    .update(JSON.stringify([t.input, t.text, t.historyText ?? null]))
    .digest('hex')
    .slice(0, 16)

/** The turns of `from` beyond those `held` names (`turnKey`), each counted once. */
const beyond = (from: readonly SavedTurn[], held: readonly string[]): SavedTurn[] => {
  const left = new Map<string, number>()
  for (const k of held) left.set(k, (left.get(k) ?? 0) + 1)
  return from.filter((t) => {
    const k = turnKey(t)
    const n = left.get(k) ?? 0
    if (n > 0) left.set(k, n - 1)
    return n === 0
  })
}

const idsOf = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && ID.test(id)) : []

export interface StoredChatsOptions {
  /** Smaller limits than `STORE_LIMITS` (the tests'). */
  limits?: Partial<Record<keyof typeof STORE_LIMITS, number>>
  /** The database (`openChatStore`), or `undefined` where there is none. */
  open: () => Promise<ChatStore | undefined>
  /** This workspace's `owner` (`chatWorkspaceOf`). */
  workspace: string
  /** The chats in the workspace state. */
  old: ChatHistory
  /** The chats deleted while the database could not be used: deleted in it at a later start. */
  deletions: Kept<string[]>
  /** The database cannot be used (said once; the old way goes on). */
  warn: (reason: string) => void
  now?: () => number
}

export interface StoredChatHistory {
  list(): Promise<ChatSummary[]>
  get(id: string): Promise<SavedChat | undefined>
  /** A turn ended: added to its chat (a new chat for a new session, none for a deleted one). */
  addTurn(id: string, turn: SavedTurn): Promise<void>
  remove(id: string): Promise<void>
  clear(): Promise<void>
  close(): Promise<void>
}

export const createStoredChatHistory = (o: StoredChatsOptions): StoredChatHistory => {
  const now = o.now ?? Date.now
  const limits = { ...STORE_LIMITS, ...o.limits }
  /** Deleted here: a turn that ends later does not bring one back. */
  const removed = new Set<string>()
  /** Seen in the database: one that is gone from it was deleted by another window. */
  const known = new Set<string>()
  let store: Promise<ChatStore | undefined> | undefined
  let tail: Promise<unknown> = Promise.resolve()

  const call = <T>(s: ChatStore, op: string, args: Record<string, unknown> = {}): Promise<T> =>
    s.call<T>(op, { ...args, owner: o.workspace })

  const all = async <T>(s: ChatStore, op: string, args: Record<string, unknown> = {}) => {
    const items: T[] = []
    let cursor: string | undefined
    do {
      const page = await call<{ items: T[]; next?: string }>(s, op, {
        ...args,
        limit: PAGE,
        ...(cursor ? { cursor } : {}),
      })
      items.push(...page.items)
      cursor = page.next
    } while (cursor)
    return items
  }
  const headers = (s: ChatStore) => all<Header>(s, 'chats.list')
  const rows = (s: ChatStore, id: string) => all<Row>(s, 'messages.list', { chatId: id })
  const header = (s: ChatStore, id: string) => call<Header | null>(s, 'chats.get', { id })
  /** The deleted rows go from the file too, not only their text. */
  const purge = (s: ChatStore) => call(s, 'tombstones.purge', { before: MAX_MILLIS })

  const create = (s: ChatStore, id: string, title: string, at: number, turns: SavedTurn[]) =>
    call(s, 'messages.saveChat', {
      id,
      title: titled(title),
      createdAt: at,
      contentAt: at,
      messages: messagesOf(turns, 0).map((json) => ({ json })),
    })

  /** `turns` at the end of a chat: `false` when there is no such chat. */
  const append = async (s: ChatStore, id: string, turns: SavedTurn[], at: number) => {
    // Again when another window wrote the chat in between: after a pause of its own length, or two
    // windows writing the same chat meet again and again.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (attempt) await new Promise((r) => setTimeout(r, Math.random() * 5 * attempt))
      const head = await header(s, id)
      if (!head) return false
      const held = await rows(s, id)
      const next = held.reduce((n, r) => {
        const m = /^msg-(\d{1,15})$/.exec(r.msgId)
        return m ? Math.max(n, Number(m[1]) + 1) : n
      }, 0)
      const added = messagesOf(turns, next)
      const over = Math.max(held.length + added.length - 2 * limits.turns, 0)
      let after: string | null = held.length > over ? held.at(-1)!.msgId : null
      const put = added.map((json) => {
        const entry = { json, after }
        after = json.id
        return entry
      })
      const saved = await call<{ stale: boolean }>(s, 'messages.patchChat', {
        id,
        since: head.changeSeq,
        title: head.title,
        createdAt: head.createdAt,
        contentAt: at,
        put,
        remove: held.slice(0, over).map((r) => r.msgId),
      })
      if (!saved.stale) return true
    }
    throw new Error('a chat kept changing while it was saved')
  }

  const heldKeys = async (s: ChatStore, id: string) => turnsOf(await rows(s, id)).map(turnKey)

  // What the old way holds, brought in: everything at first use, and what it took since (a start
  // on which the database could not be used, an older version of the extension).
  const move = async (s: ChatStore) => {
    const deleted = idsOf(o.deletions.get())
    if (deleted.length) {
      for (const id of deleted) await call(s, 'chats.delete', { id })
      await purge(s)
      await o.deletions.set([])
    }
    for (const chat of o.old.all()) {
      const at = millis(chat.updatedAt)
      // The mark: the old value's chat as it was when it was last taken.
      const mark = await call<{ json: { updatedAt: number; turns: string[] } } | null>(
        s,
        'kv.get',
        {
          ns: MOVED,
          key: chat.id,
        },
      )
      const there = await header(s, chat.id)
      if (mark) {
        // Moved before and deleted since, by another window: not kept in the old value either.
        if (!there) await o.old.remove(chat.id)
        if (!there || at <= mark.json.updatedAt) continue
      }
      const turns = chat.turns.map(keptTurn)
      // Only what was added since: a turn the database has dropped by its limit stays dropped.
      const added = mark ? beyond(turns, mark.json.turns) : turns
      if (!there) await create(s, chat.id, chat.title, at, turns)
      else {
        const more = beyond(added, await heldKeys(s, chat.id))
        if (more.length) await append(s, chat.id, more, at)
      }
      // Read back before it is marked.
      const lost = beyond(added, await heldKeys(s, chat.id)).length
      if (lost || !(await header(s, chat.id))) throw new Error('a chat was not read back as saved')
      const json = { updatedAt: at, turns: turns.map(turnKey) }
      await call(s, 'kv.put', { ns: MOVED, key: chat.id, json })
    }
  }

  const giveUp = async (err: unknown, s: ChatStore | undefined) => {
    store = Promise.resolve(undefined)
    await s?.close().catch(() => {})
    o.warn(err instanceof Error ? err.message : String(err))
  }

  const opened = () =>
    (store ??= (async () => {
      let s: ChatStore | undefined
      try {
        s = await o.open()
        if (s) await move(s)
        return s
      } catch (err) {
        await giveUp(err, s)
        return undefined
      }
    })())

  // One at a time, in the order asked for.
  const run = <T>(inStore: (s: ChatStore) => Promise<T>, oldWay: () => T | Promise<T>) => {
    const done = tail.then(async (): Promise<T> => {
      const s = await opened()
      if (s) {
        try {
          return await inStore(s)
        } catch (err) {
          await giveUp(err, s)
        }
      }
      return oldWay()
    })
    tail = done.catch(() => {})
    return done
  }

  const deletedLater = (ids: string[]) =>
    o.deletions.set([...new Set([...idsOf(o.deletions.get()), ...ids])])

  return {
    list: () =>
      run<ChatSummary[]>(
        async (s) =>
          (await headers(s))
            .filter((h) => ID.test(h.id))
            .map((h) => ({
              id: h.id,
              title: h.title,
              updatedAt: h.contentAt,
              turns: Math.ceil(h.messageCount / 2),
            })),
        () => o.old.list(),
      ),
    get: async (id) => {
      if (!ID.test(id) || removed.has(id)) return undefined
      return run<SavedChat | undefined>(
        async (s) => {
          const head = await header(s, id)
          if (!head) return undefined
          known.add(id)
          const turns = turnsOf(await rows(s, id))
          return { id, title: head.title, updatedAt: head.contentAt, turns }
        },
        () => o.old.get(id),
      )
    },
    addTurn: async (id, turn) => {
      if (!ID.test(id) || removed.has(id)) return
      await run(
        async (s) => {
          const kept = keptTurn(turn)
          if (!(await append(s, id, [kept], millis(now())))) {
            if (known.has(id)) return void removed.add(id)
            await create(s, id, titleOf(turn.input), millis(now()), [kept])
            const over = (await headers(s)).slice(limits.chats)
            for (const h of over) await call(s, 'chats.delete', { id: h.id })
            if (over.length) await purge(s)
          }
          known.add(id)
        },
        () => o.old.addTurn(id, turn),
      )
    },
    remove: async (id) => {
      if (!ID.test(id)) return
      // At once: a turn of it that ends from here on is not kept.
      removed.add(id)
      await run(
        async (s) => {
          await call(s, 'chats.delete', { id })
          await purge(s)
          await o.old.remove(id)
        },
        async () => {
          await o.old.remove(id)
          await deletedLater([id])
        },
      )
    },
    clear: () =>
      run(
        async (s) => {
          for (const h of await headers(s)) {
            removed.add(h.id)
            await call(s, 'chats.delete', { id: h.id })
          }
          await purge(s)
          await o.old.clear()
        },
        async () => {
          const ids = o.old.all().map((c) => c.id)
          for (const id of ids) removed.add(id)
          await o.old.clear()
          await deletedLater(ids)
        },
      ),
    close: () => {
      const done = tail.then(async () => {
        const s = await store
        store = Promise.resolve(undefined)
        await s?.close()
      })
      tail = done.catch(() => {})
      return done
    },
  }
}

/**
 * What the chat's view does with the past chats (`view-channel.ts`'s `chats`), over the history
 * and the gateway that holds the running sessions.
 */
export const viewChats = (
  chats: StoredChatHistory,
  gateway: Pick<LocalGateway, 'handle' | 'restore' | 'sessionIds'>,
) => ({
  list: async () => ({ type: 'chats' as const, items: await chats.list() }),
  /** Bring one back as the gateway's session: its id, or `undefined` when it is gone. */
  open: async (id: string): Promise<string | undefined> => {
    if (gateway.sessionIds().includes(id)) return id
    const saved = await chats.get(id)
    if (!saved) return undefined
    gateway.restore(id, saved.turns)
    return id
  },
  remove: async (id: string): Promise<void> => {
    const gone = chats.remove(id)
    // Its turn stops, if one runs: nothing of a deleted chat goes on.
    await gateway.handle(
      new Request(`${BRIDGE_BASE_URL}/sessions/${encodeURIComponent(id)}/stop`, {
        method: 'POST',
        body: '{"end":true}',
      }),
    )
    await gone
  },
})
