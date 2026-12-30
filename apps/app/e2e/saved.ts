/**
 * Where the app under test keeps what a test reads, seeds or holds: the databases it has always
 * had, or - a build with the storage switch - the store behind the storage ports. A test says WHAT
 * it looks at; only this module says where that is, so one suite runs on both builds.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

/** Whether the build under test has the storage switch: the words of its screen are in it. */
export const MOVES = ((): boolean => {
  const assets = join(import.meta.dirname, '..', 'dist', 'assets')
  if (!existsSync(assets)) return false
  return readdirSync(assets).some(
    (name) =>
      name.endsWith('.js') &&
      readFileSync(join(assets, name), 'utf8').includes('Moving your data to the new storage'),
  )
})()

/** The database of the search index's documents and chunks. */
export const SEARCH_DB = MOVES ? 'agent-app-search' : 'agent-app-knowledge'

type Row = Record<string, unknown>

/** What the looks below run in the page. */
interface Looks {
  moved(): boolean
  /** Every record of a store: none where there is no such database or store (never made here). */
  rows(database: string, store: string): Promise<Row[]>
  keys(database: string, store: string): Promise<string[]>
  /** The rows of a table of the store behind the ports, deleted ones left out, `json` read. */
  live(table: string): Promise<Row[]>
}
type Seeing = Window & { e2eSaved: Looks; plainGetAll?: IDBObjectStore['getAll'] }

/** Installs `window.e2eSaved`, once for a document. */
const install = () => {
  const w = window as unknown as Seeing
  if (w.e2eSaved) return
  const done = <T>(r: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  const read = async <T>(
    database: string,
    store: string,
    ask: (s: IDBObjectStore) => IDBRequest<T[]>,
  ): Promise<T[]> => {
    if (!(await indexedDB.databases()).some((d) => d.name === database)) return []
    const db = await done(indexedDB.open(database))
    try {
      if (!db.objectStoreNames.contains(store)) return []
      return await done(ask(db.transaction(store).objectStore(store)))
    } finally {
      db.close()
    }
  }
  const rows = (database: string, store: string) =>
    // Not counted as the app's own reads (`countChatIo`).
    read<Row>(database, store, (s) => (w.plainGetAll ?? IDBObjectStore.prototype.getAll).call(s))
  w.e2eSaved = {
    moved: () => localStorage.getItem('agent-app:storage') === 'moved',
    rows,
    keys: async (database, store) =>
      (await read<IDBValidKey>(database, store, (s) => s.getAllKeys())).map(String),
    live: async (table) =>
      (await rows('agent-app-store', table))
        .filter((r) => r.deleted_at == null)
        .map((r) => (typeof r.json === 'string' ? { ...r, json: JSON.parse(r.json) } : r)),
  }
}

const ready = async (page: Page) => {
  await page.evaluate(install)
}

// ---- settings -------------------------------------------------------------------------------

/** The app's settings as they are kept. */
export const savedSettings = async (page: Page): Promise<Record<string, unknown>> => {
  await ready(page)
  // On the new storage a choice is written a moment after the click. Until then it is kept beside
  // the store too, from the click on (`src/storage/unwritten.ts`): the store is read once that is
  // gone. One that stays (a write that failed) is not waited for.
  await page
    .waitForFunction(
      () => !Object.keys(localStorage).some((k) => k.startsWith('agent-app:settings-unwritten:')),
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => {})
  return page.evaluate(async () => {
    const see = (window as unknown as Seeing).e2eSaved
    if (!see.moved()) return JSON.parse(localStorage.getItem('agent-app:settings') ?? '{}')
    const row = (await see.live('kv')).find((r) => r.ns === 'settings' && r.key === 'app')
    return (row?.json ?? {}) as Record<string, unknown>
  })
}

/**
 * Changes the fields of the app's settings where it keeps them, as the app will find them at its
 * next start. The page is loaded and has its side.
 */
export const editSettings = (page: Page, fields: Record<string, unknown>) =>
  page.evaluate(async (fields) => {
    if (localStorage.getItem('agent-app:storage') !== 'moved') {
      const key = 'agent-app:settings'
      const now = JSON.parse(localStorage.getItem(key) ?? '{}') as object
      localStorage.setItem(key, JSON.stringify({ ...now, ...fields }))
      return
    }
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await done(indexedDB.open('agent-app-store'))
    const rows = db.transaction('kv').objectStore('kv')
    const row = ((await done(rows.getAll())) as Record<string, unknown>[]).find(
      (r) => r.ns === 'settings' && r.key === 'app' && r.deleted_at == null,
    )
    if (!row) throw new Error('the app has saved no settings yet')
    const json = JSON.stringify({ ...JSON.parse(row.json as string), ...fields })
    await done(
      db
        .transaction('kv', 'readwrite')
        .objectStore('kv')
        .put({ ...row, json }),
    )
    db.close()
  }, fields)

// ---- files and clips ------------------------------------------------------------------------

export interface SavedFile {
  path: string
  /** `utf8`: `content` is the text; `base64`: the bytes. */
  encoding: string
  content: string
  size: number
}

/** The entries of a namespace of the store's files, with their bytes. */
const entries = async (page: Page, ns: string): Promise<SavedFile[]> => {
  await ready(page)
  return page.evaluate(async (ns) => {
    const see = (window as unknown as Seeing).e2eSaved
    const parts = await see.rows('agent-app-store', 'blob_parts')
    return (await see.live('files'))
      .filter((f) => f.ns === ns)
      .map((f) => {
        const chunks = f.inline
          ? [f.inline]
          : parts
              .filter((p) => p.sha256 === f.sha256)
              .sort((a, b) => Number(a.idx) - Number(b.idx))
              .map((p) => p.data)
        let binary = ''
        for (const chunk of chunks)
          for (const byte of new Uint8Array(chunk as ArrayBuffer))
            binary += String.fromCharCode(byte)
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
        return {
          path: String(f.legacy_key ?? f.path),
          encoding: String(f.encoding),
          content: f.encoding === 'base64' ? btoa(binary) : new TextDecoder().decode(bytes),
          size: Number(f.size),
        }
      })
  }, ns)
}

/** Every file of the workspace. */
export const savedFiles = async (page: Page): Promise<SavedFile[]> => {
  if (MOVES) return entries(page, 'workspace')
  await ready(page)
  return page.evaluate(
    async () =>
      (await (window as unknown as Seeing).e2eSaved.rows(
        'agent-app-files',
        'files',
      )) as unknown as SavedFile[],
  )
}

/** The paths of the workspace's files, in order. */
export const workspacePaths = async (page: Page): Promise<string[]> =>
  (await savedFiles(page)).map((f) => f.path).sort()

/** The names of the voices whose clips are kept on this device. */
export const keptClips = async (page: Page): Promise<string[]> => {
  if (MOVES) return (await entries(page, 'voices')).map((f) => f.path).sort()
  await ready(page)
  return page.evaluate(async () =>
    (await (window as unknown as Seeing).e2eSaved.keys('agent-app-voices', 'clips')).sort(),
  )
}

// ---- the search index -----------------------------------------------------------------------

/**
 * A store of the search index, read without ever making it: the documents' keys, the chunks, and
 * of each vector what it is of (an id) and its model.
 */
export const readIndex = async (
  page: Page,
  store: 'docs' | 'chunks' | 'vectors',
): Promise<unknown[]> => {
  await ready(page)
  return page.evaluate(
    async ([store, search, moves]) => {
      const see = (window as unknown as Seeing).e2eSaved
      if (moves && store === 'vectors')
        return (await see.rows('agent-app-store', 'vectors')).map((v) => ({
          id: v.text_hash,
          model: v.model,
        }))
      return (await see.rows(search, store)).map((v) =>
        store === 'vectors' ? { id: v.id, model: v.model } : store === 'docs' ? v.key : v,
      )
    },
    [store, SEARCH_DB, MOVES] as const,
  )
}

// ---- chats ----------------------------------------------------------------------------------

export interface SavedMessage {
  id: string
  role: string
  content: unknown
  [field: string]: unknown
}
export interface SavedChat {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: SavedMessage[]
  /** The conversation's usage so far (`IUsage`). */
  totalUsage?: Row
}

/** The saved chats, as records, in the order of their ids. */
export const savedChats = async (page: Page): Promise<SavedChat[]> => {
  await ready(page)
  return page.evaluate(async (moves) => {
    const see = (window as unknown as Seeing).e2eSaved
    let chats: SavedChat[]
    if (!moves) chats = (await see.rows('agent-app-chats', 'chats')) as unknown as SavedChat[]
    else {
      const messages = await see.live('messages')
      chats = (await see.live('chats')).map((c) => ({
        id: String(c.legacy_key ?? c.id),
        title: String(c.title),
        createdAt: Number(c.created_at),
        updatedAt: Number(c.content_at),
        messages: messages
          .filter((m) => m.chat_id === c.id)
          .sort((a, b) => Number(a.ord) - Number(b.ord))
          .map((m) => m.json as SavedMessage),
      }))
    }
    return chats.sort((a, b) => (a.id < b.id ? -1 : 1))
  }, MOVES)
}

/** Whether a saved chat has the finished answer `text`. */
export const answerSaved = async (page: Page, text: string) =>
  (await savedChats(page)).some((chat) =>
    chat.messages.some((m) => m.role === 'assistant' && !m.pending && m.content === text),
  )

/** Whether the one saved chat ends in a finished answer, whatever it says. */
export const turnSaved = async (page: Page) => {
  const last = (await savedChats(page))[0]?.messages.at(-1)
  return last?.role === 'assistant' && !last.pending
}

/**
 * Writes chats as the app keeps them: a new one, or one read with `savedChats` and changed. Ids
 * are plain ASCII (the store's keys are then the ids themselves).
 */
export const putChats = async (page: Page, chats: SavedChat[]) => {
  await page.evaluate(
    async ([chats, moves]) => {
      const done = <T>(r: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
      if (!moves) {
        const open = indexedDB.open('agent-app-chats')
        open.onupgradeneeded = () => open.result.createObjectStore('chats', { keyPath: 'id' })
        const db = await done(open)
        const tx = db.transaction('chats', 'readwrite')
        for (const chat of chats) tx.objectStore('chats').put(chat)
        await new Promise((resolve) => (tx.oncomplete = resolve))
        db.close()
        return
      }
      // The rows as the store lays them out (`agent-store-indexeddb/src/tables.ts`).
      const db = await done(indexedDB.open('agent-app-store'))
      const owner = 'local'
      const tx = db.transaction(['chats', 'messages'], 'readwrite')
      for (const chat of chats) {
        const stamp = { legacy_key: null, change_seq: 1, updated_at: Date.now(), deleted_at: null }
        tx.objectStore('chats').put({
          owner_id: owner,
          id: chat.id,
          title: chat.title,
          created_at: chat.createdAt,
          content_at: chat.updatedAt,
          usage_json: chat.totalUsage ? JSON.stringify(chat.totalUsage) : null,
          source: null,
          ...stamp,
          _pk: [owner, chat.id],
          _i_recent: [owner, 0 - chat.updatedAt, 0 - chat.createdAt, chat.id],
        })
        chat.messages.forEach((message, i) =>
          tx.objectStore('messages').put({
            owner_id: owner,
            chat_id: chat.id,
            msg_id: message.id,
            ord: i + 1,
            json: JSON.stringify(message),
            ...stamp,
            _pk: [owner, chat.id, message.id],
            _i_order: [owner, chat.id, i + 1, message.id],
          }),
        )
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onabort = () => reject(tx.error)
      })
      db.close()
    },
    [chats, MOVES] as const,
  )
}

/**
 * Everything kept of the saved chats, as one text: every record of the history's database, or
 * every row of the store's chats and messages - the rows of deleted ones with them, so that "not
 * contained" says gone from the device. A column that holds JSON is read, not quoted again.
 */
export const savedChatsText = async (page: Page): Promise<string> => {
  await ready(page)
  return page.evaluate(async () => {
    const see = (window as unknown as Seeing).e2eSaved
    const rows = [
      ...(await see.rows('agent-app-chats', 'chats')),
      ...(await see.rows('agent-app-store', 'chats')),
      ...(await see.rows('agent-app-store', 'messages')),
    ]
    return JSON.stringify(
      rows.map((r) => (typeof r.json === 'string' ? { ...r, json: JSON.parse(r.json) } : r)),
    )
  })
}

/** The database whose raise says that a newer build has the saved chats. */
export const CHATS_DB = MOVES ? 'agent-app-store' : 'agent-app-chats'

/** What a row of the skills starts with in a scan of every database (`at-rest.ts`). */
export const SKILL_ROWS = MOVES ? 'agent-app-store/skills' : 'agent-app-skills/'

/** What a row of the saved chats starts with in a scan of every database (`at-rest.ts`). */
export const CHAT_ROWS = MOVES ? 'agent-app-store/messages' : 'agent-app-chats/'

// ---- holding and refusing -------------------------------------------------------------------

/**
 * Before the app's scripts run (`addInitScript`): `window.holdReading(store, until)` makes what the
 * app asks of the saved `store` wait until `until` resolves - behind a transaction of the test's
 * own, begun just before the app's first one that includes that store.
 */
export const holdReadingScript = `
window.holdReading = (store, until) => {
  const moved = localStorage.getItem('agent-app:storage') === 'moved'
  const home = moved ? 'agent-app-store' : { chats: 'agent-app-chats' }[store]
  const begin = IDBDatabase.prototype.transaction
  let mine
  let held = true
  let asked = false
  void until.then(() => (held = false))
  const request = indexedDB.open(home)
  request.onsuccess = () => (mine = request.result)
  IDBDatabase.prototype.transaction = function (...args) {
    if (!asked && mine && this.name === home && [args[0]].flat().includes(store)) {
      asked = true
      const tx = begin.call(mine, store, 'readwrite')
      const spin = () => {
        if (held) tx.objectStore(store).count().onsuccess = spin
      }
      spin()
      tx.oncomplete = () => mine.close()
    }
    return begin.apply(this, args)
  }
}
`

/**
 * Makes the saved chats or notes slow on a loaded page: what the app asks of them from now on
 * waits behind a transaction of the test's own, until the returned function lets go.
 */
export const slowStore = async (
  page: Page,
  what: 'chats' | 'facts',
  from: 'the next write' | 'the end of the next run' = 'the next write',
) => {
  await page.evaluate(
    async ([what, moves, from]) => {
      const [name, store] = moves
        ? ['agent-app-store', what === 'chats' ? 'chats' : 'memory_facts']
        : [what === 'chats' ? 'agent-app-chats' : 'agent-app-memory', what]
      const mine = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      const begin = IDBDatabase.prototype.transaction
      let held = true
      let holding = false
      const seen = window as unknown as { queued: number }
      seen.queued = 0
      const hold = () => {
        holding = true
        const rows = begin.call(mine, store, 'readwrite').objectStore(store)
        const spin = () => {
          if (held) rows.count().onsuccess = spin
        }
        spin()
      }
      IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args) {
        if (held && this.name === name && [args[0]].flat().includes(store)) {
          if (!holding && from === 'the next write') hold()
          // What waits behind the hold, a read of the save's own as much as its write.
          if (holding) seen.queued += 1
        }
        return begin.apply(this, args)
      }
      if (from === 'the end of the next run') {
        // Before the save the run's end asks for: an observer hears that the run is over (a saved
        // chat can be deleted again) before the app's own effects run.
        let running = false
        const watch = new MutationObserver(() => {
          if (document.querySelector('.awr-history__delete:disabled')) running = true
          else if (running) {
            watch.disconnect()
            hold()
          }
        })
        watch.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['disabled'],
        })
      }
      Object.assign(window, {
        letGo: () => {
          held = false
          mine.close()
        },
      })
    },
    [what, MOVES, from] as const,
  )
  return () => page.evaluate(() => (window as unknown as { letGo: () => void }).letGo())
}

/**
 * Before the app's scripts run (`addInitScript`): while `window.refusePut` or `window.refuseDelete`
 * is set, the browser's storage refuses a save or a delete of a saved chat, and while
 * `window.refuseForget`, a delete of a note.
 */
export const refusalsScript = `(${(() => {
  const flags = window as unknown as Record<string, boolean | undefined>
  const counted = window as unknown as { refused?: number }
  const refuse = () => {
    counted.refused = (counted.refused ?? 0) + 1
    throw new DOMException('refused by the test', 'QuotaExceededError')
  }
  const real = { put: IDBObjectStore.prototype.put, delete: IDBObjectStore.prototype.delete }
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value, key) {
    const { name } = this.transaction.db
    if (name === 'agent-app-chats' && flags.refusePut) refuse()
    if (name === 'agent-app-store') {
      // The store marks a row deleted rather than removing it.
      const gone = (value as { deleted_at?: unknown }).deleted_at != null
      const chats = this.name === 'chats' || this.name === 'messages'
      if (chats && flags.refusePut && !gone) refuse()
      if (chats && flags.refuseDelete && gone) refuse()
      if (this.name === 'memory_facts' && flags.refuseForget && gone) refuse()
    }
    return real.put.call(this, value, key)
  }
  IDBObjectStore.prototype.delete = function (this: IDBObjectStore, key) {
    const { name } = this.transaction.db
    if (name === 'agent-app-chats' && flags.refuseDelete) refuse()
    if (name === 'agent-app-memory' && flags.refuseForget) refuse()
    if (name === 'agent-app-store') {
      // A store that takes no room makes a delete again with removals only: refused too, or the
      // delete would go through.
      const chats = this.name === 'chats' || this.name === 'messages'
      if (chats && flags.refuseDelete) refuse()
      if (this.name === 'memory_facts' && flags.refuseForget) refuse()
    }
    return real.delete.call(this, key)
  }
}).toString()})()`

// ---- what saving costs ----------------------------------------------------------------------

/** What a page asked of the saved chats: reads of the whole list, saves and their size. */
export interface ChatIo {
  lists: number
  saves: number
  bytes: number
}

/**
 * Counts the app's own `ChatIo` from a page's first moment, on either side: the history's database
 * keeps one record a chat (a save is one `put`, a list is `getAll`), the store a row a chat and one
 * a message (a save is one transaction that puts them, a list reads the chats' index).
 */
export const countChatIo = (page: Page) =>
  page.addInitScript(() => {
    const io = { lists: 0, saves: 0, bytes: 0 }
    ;(window as unknown as { chatIo: typeof io }).chatIo = io
    const old = (s: IDBObjectStore) =>
      s.name === 'chats' && s.transaction.db.name === 'agent-app-chats'
    const moved = (s: IDBObjectStore) => s.transaction.db.name === 'agent-app-store'
    const saved = new WeakSet<IDBTransaction>()
    const { getAll, put } = IDBObjectStore.prototype
    ;(window as unknown as { plainGetAll: typeof getAll }).plainGetAll = getAll
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: []) {
      if (old(this)) io.lists += 1
      return getAll.apply(this, args)
    }
    for (const read of ['getAll', 'openCursor'] as const) {
      const real = IDBIndex.prototype[read] as (...args: unknown[]) => IDBRequest
      IDBIndex.prototype[read] = function (this: IDBIndex, ...args: unknown[]) {
        const s = this.objectStore
        if (moved(s) && s.name === 'chats') io.lists += 1
        return real.apply(this, args)
      } as never
    }
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: [unknown]) {
      if (old(this)) {
        io.saves += 1
        io.bytes += JSON.stringify(args[0]).length
      }
      if (moved(this) && (this.name === 'chats' || this.name === 'messages')) {
        if (!saved.has(this.transaction)) {
          saved.add(this.transaction)
          io.saves += 1
        }
        io.bytes += JSON.stringify(args[0]).length
      }
      return put.apply(this, args)
    }
  })

export const chatIo = (page: Page): Promise<ChatIo> =>
  page.evaluate(() => ({ ...(window as unknown as { chatIo: ChatIo }).chatIo }))

// ---- what another tab does to the data ------------------------------------------------------

/**
 * Before the app's scripts run (`addInitScript`): the page is not told of a delete or a raise of
 * its databases. `closes`: its connections close all the same, and nothing starts it again;
 * `stays`: they stay open.
 */
export const deafDatabasesScript = (then: 'closes' | 'stays') =>
  `(${((closes: boolean) => {
    const real = IDBDatabase.prototype.addEventListener
    const close = (db: IDBDatabase) => {
      if (closes) real.call(db, 'versionchange', () => db.close())
    }
    // The databases' own connections set the property; the store behind the ports listens.
    Object.defineProperty(IDBDatabase.prototype, 'onversionchange', {
      configurable: true,
      get: () => null,
      set(this: IDBDatabase) {
        close(this)
      },
    })
    IDBDatabase.prototype.addEventListener = function (
      this: IDBDatabase,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type === 'versionchange' && this.name === 'agent-app-store') return close(this)
      return real.call(this, type, listener, options)
    } as IDBDatabase['addEventListener']
  }).toString()})(${then === 'closes'})`

/** What another tab does to turn "Search by meaning" off: the vectors and their model cleared. */
export const forgetVectorsElsewhere = (page: Page) =>
  page.evaluate(async (moves) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(moves ? 'agent-app-store' : 'agent-app-knowledge')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const t = db.transaction(moves ? ['owner_state', 'vectors'] : ['meta', 'vectors'], 'readwrite')
    t.objectStore('vectors').clear()
    if (moves) {
      const states = t.objectStore('owner_state')
      const all = states.getAll()
      all.onsuccess = () => {
        for (const row of all.result as object[]) states.put({ ...row, vectors_model: null })
      }
    } else t.objectStore('meta').delete('vectors')
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
    })
    db.close()
  }, MOVES)

/** Counts the page's own writes of the settings, on either side (`tabs.ts`' `writesOf` reads it). */
export const countSettingsWrites = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __writes: number }
    w.__writes = 0
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (this === window.localStorage && k === 'agent-app:settings') w.__writes++
      return setItem.call(this, k, v)
    }
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: [unknown]) {
      const row = args[0] as { ns?: unknown; key?: unknown }
      if (this.transaction.db.name === 'agent-app-store' && this.name === 'kv')
        if (row.ns === 'settings' && row.key === 'app') w.__writes++
      return put.apply(this, args)
    }
  })

/**
 * What another page of the origin does when it writes the settings, whatever it writes: the value
 * where they are kept and the notice a change makes (the browser's `storage` event; on the store,
 * the message on its channel).
 */
export const writeSettingsElsewhere = (page: Page, value: unknown) =>
  page.evaluate(async (value) => {
    const json = JSON.stringify(value)
    if (localStorage.getItem('agent-app:storage') !== 'moved')
      return localStorage.setItem('agent-app:settings', json)
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await done(indexedDB.open('agent-app-store'))
    const rows = (await done(db.transaction('kv').objectStore('kv').getAll())) as Record<
      string,
      unknown
    >[]
    const row = rows.find((r) => r.ns === 'settings' && r.key === 'app')!
    await done(
      db
        .transaction('kv', 'readwrite')
        .objectStore('kv')
        .put({ ...row, json }),
    )
    db.close()
    const channel = new BroadcastChannel('@dudko.dev/agent-web/storage:agent-app-store')
    channel.postMessage({
      v: 1,
      t: 'change',
      from: 'test',
      kind: 'host',
      op: 'put',
      ns: 'settings',
    })
    channel.close()
  }, value)

// ---- after "Delete everything" --------------------------------------------------------------

/** A database of the app's: not there, there with no record in it, or holding something. */
export const databaseState = async (page: Page, name: string): Promise<string> =>
  page.evaluate(async (name) => {
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return 'none'
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    let records = 0
    for (const store of Array.from(db.objectStoreNames))
      records += await new Promise<number>((resolve, reject) => {
        const r = db.transaction(store).objectStore(store).count()
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    db.close()
    return records === 0 ? 'empty' : 'kept'
  }, name)

/**
 * The state of a database the app no longer has anything in: gone - or, on a build with the
 * switch, made again by the fresh start, raised and empty.
 */
export const GONE = MOVES ? 'empty' : 'none'

/** How many records the store behind the ports holds in `table`, deleted ones with them. */
export const storeRecords = async (page: Page, table: string): Promise<number> => {
  await ready(page)
  return page.evaluate(
    async (table) =>
      (await (window as unknown as Seeing).e2eSaved.rows('agent-app-store', table)).length,
    table,
  )
}

// ---- a device from before the switch --------------------------------------------------------

/** The providers that have a saved model list, where this device keeps them now. */
export const modelListKeys = async (page: Page): Promise<string[]> => {
  await ready(page)
  return page.evaluate(async () => {
    const see = (window as unknown as Seeing).e2eSaved
    if (!see.moved()) return (await see.keys('agent-app-models', 'models')).sort()
    return (await see.live('kv'))
      .filter((r) => r.ns === 'models')
      .map((r) => String(r.legacy_key ?? r.key))
      .sort()
  })
}

/**
 * Puts a device that has started once back to before the switch, for a test that makes an install
 * of an earlier release of it: the settings and model lists where that release keeps them, the
 * keys' database at its version, no new store. What the test then writes is moved by the next
 * start, as that install's data would be. Leaves the page off the app: open it again after the
 * writes. Nothing on a build without the switch, where this is a no-op and the page stays.
 */
export const beforeTheSwitch = async (page: Page): Promise<void> => {
  if (!MOVES) return
  await page.goto('./favicon.svg')
  await ready(page)
  await page.evaluate(async () => {
    const see = (window as unknown as Seeing).e2eSaved
    if (!see.moved()) throw new Error('the device has not switched')
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const gone = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = () => resolve()
        r.onerror = () => reject(r.error)
        r.onblocked = () => reject(new Error(`${name} is held open`))
      })
    const kv = await see.live('kv')
    const settings = kv.find((r) => r.ns === 'settings' && r.key === 'app')?.json
    const lists = kv.filter((r) => r.ns === 'models').map((r) => r.json)

    // The keys' database, store by store, made again at the version the released build has.
    const core = await done(indexedDB.open('agent-app'))
    const stores: {
      name: string
      keyPath: string | string[] | null
      autoIncrement: boolean
      indexes: { name: string; keyPath: string | string[]; unique: boolean; multi: boolean }[]
      keys: IDBValidKey[]
      values: unknown[]
    }[] = []
    for (const name of Array.from(core.objectStoreNames)) {
      const s = core.transaction(name).objectStore(name)
      const { keyPath, autoIncrement } = s
      const indexes = Array.from(s.indexNames).map((i) => {
        const index = s.index(i)
        return { name: i, keyPath: index.keyPath, unique: index.unique, multi: index.multiEntry }
      })
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())])
      stores.push({ name, keyPath, autoIncrement, indexes, keys, values })
    }
    const version = core.version - 1
    core.close()

    for (const { name } of await indexedDB.databases()) await gone(name!)

    const open = indexedDB.open('agent-app', version)
    open.onupgradeneeded = () => {
      for (const { name, keyPath, autoIncrement, indexes, keys, values } of stores) {
        const s = open.result.createObjectStore(name, { keyPath, autoIncrement })
        for (const i of indexes)
          s.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multi })
        values.forEach((value, n) => (keyPath === null ? s.put(value, keys[n]) : s.put(value)))
      }
    }
    ;(await done(open)).close()

    const models = indexedDB.open('agent-app-models', 1)
    models.onupgradeneeded = () =>
      models.result.createObjectStore('models', { keyPath: 'provider' })
    const db = await done(models)
    const tx = db.transaction('models', 'readwrite')
    for (const list of lists) tx.objectStore('models').put(list)
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()

    if (settings) localStorage.setItem('agent-app:settings', JSON.stringify(settings))
    for (const key of Object.keys(localStorage))
      if (key.startsWith('agent-app:storage')) localStorage.removeItem(key)
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('agent-app:storage')) sessionStorage.removeItem(key)
  })
}

// ---- what a switch build's own start leaves -------------------------------------------------

/** What the one-time move reads from: it keeps a mark for each, whether or not it held anything. */
const MOVED_FROM = [
  'agent-app.files',
  'agent-app.runs',
  'agent-app.sessions',
  'agent-app-chats.chats',
  'agent-app-files.files',
  'agent-app-knowledge.vectors',
  'agent-app-lessons.files',
  'agent-app-memory.facts',
  'agent-app-models.models',
  'agent-app-skills.files',
  'agent-app-voices.clips',
  'localStorage.settings',
]
/** A fingerprint of nothing. */
const OF_NOTHING = `0:${'0'.repeat(64)}`
const only = (value: object, ...fields: string[]) =>
  Object.keys(value).every((field) => fields.includes(field))

/**
 * One of the marks a switch build's first start makes on a device with nothing of the person's,
 * each by name and with all it may say; `row` as `database/store: JSON` or `storage key: value`.
 * Whatever else is left after "Delete everything" is a leftover.
 */
export const isFreshMark = (row: string): boolean => {
  if (!MOVES) return false
  if (row === 'storage agent-app:storage: moved') return true
  const [, table, json] = /^agent-app-store\/([a-z_]+): (\{.*\})$/s.exec(row) ?? []
  if (!table || !json) return false
  const value = JSON.parse(json) as Record<string, unknown>
  if (table === 'meta') return value['key'] === 'schema_version'
  if (table === 'owner_state') {
    return value['owner_id'] === 'local' && only(value, 'owner_id', 'change_seq', '_pk')
  }
  if (table === 'import_state') {
    const store = String(value['store'])
    if (store === 'idb:@complete') return only(value, 'store', 'last_key', 'done', '_pk')
    return MOVED_FROM.includes(store.replace(/^idb:/, '')) && only(value, 'store', 'done', '_pk')
  }
  if (table !== 'kv') return false
  if (value['ns'] === 'settings') {
    return value['key'] === 'previous-window' && value['json'] === JSON.stringify('{}')
  }
  if (value['ns'] !== 'move~state') return false
  const mark = JSON.parse(String(value['json'])) as Record<string, unknown>
  return (
    value['key'] === `idb/${String(mark['store'])}/meta` &&
    MOVED_FROM.includes(String(mark['store'])) &&
    mark['kind'] === 'meta' &&
    mark['fingerprint'] === OF_NOTHING &&
    mark['whole'] === OF_NOTHING &&
    mark['chunks'] === 0 &&
    mark['unreadChunks'] === 0
  )
}

/**
 * A page the new store never tells that the settings changed in another tab - what
 * `missStorageEvents` does for the old settings, which speak by the storage event alone.
 */
export const missSettingsNotices = (page: Page) =>
  page.addInitScript(() => {
    const property = Object.getOwnPropertyDescriptor(BroadcastChannel.prototype, 'onmessage')!
    Object.defineProperty(BroadcastChannel.prototype, 'onmessage', {
      ...property,
      set(this: BroadcastChannel, listener: ((event: MessageEvent) => void) | null) {
        const store = this.name === '@dudko.dev/agent-web/storage:agent-app-store'
        property.set!.call(
          this,
          store && listener
            ? (event: MessageEvent<{ ns?: string }>) => {
                if (event.data?.ns !== 'settings') listener.call(this, event)
              }
            : listener,
        )
      },
    })
  })

/**
 * Every row of the new store that is not one of a fresh start's marks (`isFreshMark`), as
 * `agent-app-store/table: JSON`. None without the switch: there is no such database.
 */
export const storeLeftovers = async (page: Page): Promise<string[]> => {
  const rows = await page.evaluate(async () => {
    const name = 'agent-app-store'
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const out: string[] = []
    for (const table of db.objectStoreNames) {
      const found = await new Promise<unknown[]>((resolve, reject) => {
        const r = db.transaction(table).objectStore(table).getAll()
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      for (const row of found) out.push(`${name}/${table}: ${JSON.stringify(row)}`)
    }
    db.close()
    return out
  })
  return rows.filter((row) => !isFreshMark(row))
}

// ---- the end of a run -----------------------------------------------------------------------

/** Where the agent's memory keeps a turn: the last thing a run writes, after its answer. */
const MEMORY_STORES = ['sessions', 'session_messages']

/**
 * Holds the end of a run on a loaded page: a write of the agent's memory is made, but not said to
 * be done until the returned function lets go. Nothing else waits for it - no transaction is kept
 * open, the saved chats are written as ever.
 */
export const holdRunEnd = async (page: Page) => {
  await page.evaluate((stores) => {
    const begin = IDBDatabase.prototype.transaction
    const waiting: (() => void)[] = []
    let held = true
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args) {
      const tx = begin.apply(this, args)
      const names = typeof args[0] === 'string' ? [args[0]] : [...args[0]]
      if (args[1] !== 'readwrite' || !names.some((s) => stores.includes(s))) return tx
      const listen = tx.addEventListener.bind(tx) as (type: string, listener: EventListener) => void
      tx.addEventListener = (type: string, listener: EventListener) =>
        listen(type, (event) => {
          if (held && type === 'complete') waiting.push(() => listener.call(tx, event))
          else listener.call(tx, event)
        })
      return tx
    }
    ;(window as unknown as { letRunsEnd: () => void }).letRunsEnd = () => {
      held = false
      for (const go of waiting.splice(0)) go()
    }
  }, MEMORY_STORES)
  return () => page.evaluate(() => (window as unknown as { letRunsEnd: () => void }).letRunsEnd())
}
