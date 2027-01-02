import type { UndoWorkspace } from '../agent/task-undo-shared.js'
import { postStorageChangeFrom } from '../sync/notices.js'
import { currentTab, type Tab } from '../sync/tab.js'
import { IndexedDBVfsStore, MemoryVfsStore, takeFromMemory, type VfsStore } from './store.js'

/** An id of its own for an object, also among those another copy of this package saw. */
const ownIds = new WeakMap<object, string>()
let ownSeen = 0
const ownId = (of: object): string => {
  const id = ownIds.get(of) ?? `own:${(ownSeen += 1)}:${Math.random().toString(36).slice(2)}`
  ownIds.set(of, id)
  return id
}

/** Does `of` do each of these exactly as `proto` does? */
const doesAs = (of: object, proto: object, methods: readonly string[]): boolean =>
  methods.every(
    (name) => (of as Record<string, unknown>)[name] === (proto as Record<string, unknown>)[name],
  )

/**
 * A small virtual file system for the browser — the agent's (and the user's)
 * workspace: attachments the user drops in, reports the agent writes, images
 * pasted into the chat. Persistent in IndexedDB by default, in-memory on
 * request (tests, private mode). Paths are POSIX-like and always absolute
 * ("/notes/todo.md"); there are no real directories — a "directory" is a path
 * prefix.
 */
export interface VirtualFile {
  path: string
  /** Text, or base64 for binary content (see `encoding`). */
  content: string
  encoding: 'utf8' | 'base64'
  mimeType: string
  /** Size of the decoded content in bytes. */
  size: number
  updatedAt: number
}

/** A listing entry (no content). */
export type VirtualFileInfo = Omit<VirtualFile, 'content'>

export interface VirtualFileSystemOptions {
  /** Keep files in memory only (default false: IndexedDB). */
  memory?: boolean
  /** IndexedDB database name, forwarded to the shared owner (default 'agent-web'). */
  dbName?: string
  /** The schema version of that database (see `AgentWebDBOptions.version`). */
  version?: number
  /** Told when an upgrade is held back (see `AgentWebDBOptions.onBlocked`). */
  onBlocked?: () => void
  /** Isolates several file systems in one database (default 'default'). */
  namespace?: string
  /** Refuse a single file larger than this many bytes (default 10 MB). */
  maxFileBytes?: number
  /**
   * Where the files are kept (`VfsStore`), in place of IndexedDB or memory. The other tabs hear of
   * a change under the store's own `dbName`, when it has one. It takes the place of `memory`,
   * `dbName`, `version` and `onBlocked`: giving it together with one of them (`memory: false` is
   * not one) is a `TypeError`.
   */
  store?: VfsStore
}

export type VfsListener = (change: { type: 'write' | 'delete'; path: string }) => void

const MIME: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  xml: 'application/xml',
  yaml: 'text/yaml',
  yml: 'text/yaml',
}

/** A best-effort MIME type from a file name. */
export const mimeFromPath = (path: string): string =>
  MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/** True for MIME types the agent can read as text. */
export const isTextMime = (mime: string): boolean =>
  /^text\/|json|xml|yaml|javascript|typescript|svg/.test(mime)

/**
 * Normalise a path: absolute, forward slashes, no "." / ".." / empty segments.
 * Throws on a path that escapes the root.
 */
export const normalizePath = (input: string): string => {
  const parts: string[] = []
  for (const seg of String(input ?? '')
    .replace(/\\/g, '/')
    .split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (parts.length === 0) throw new Error(`path "${input}" escapes the root`)
      parts.pop()
      continue
    }
    parts.push(seg)
  }
  if (parts.length === 0) throw new Error('a file path is required')
  return `/${parts.join('/')}`
}

const byteLength = (content: string, encoding: VirtualFile['encoding']): number =>
  encoding === 'base64'
    ? Math.floor((content.replace(/(?<!=)=+$/, '').length * 3) / 4)
    : new TextEncoder().encode(content).length

/** A stored file's text. Base64 holds the file's bytes, read as UTF-8 (`atob` alone reads bytes). */
export const textContentOf = (file: Pick<VirtualFile, 'content' | 'encoding'>): string =>
  file.encoding === 'base64'
    ? new TextDecoder().decode(Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)))
    : file.content

// Where a file system keeps its store. A symbol, not a name: a subclass may have a member called
// `store`; and not a `#` private, which a view made over an instance (`Object.create(vfs)`, a
// proxy) could not read - hosts make such views to override one method. `Symbol.for`, so that two
// copies of this package on one page read each other's instances.
const STORE: unique symbol = Symbol.for('@dudko.dev/agent-web/vfs-store')

/** Base64 of bytes, chunked so a large file can't blow the call stack. */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

export class VirtualFileSystem {
  /**
   * The IndexedDB database the files live in - and the name the other tabs hear of a change
   * under (`files` notices, see `onStorageChange`). Undefined for an in-memory file system:
   * nothing of it is shared.
   */
  readonly dbName: string | undefined
  /** Isolates several file systems in one database: a `files` notice carries it. */
  readonly namespace: string
  private readonly [STORE]: VfsStore
  private readonly ns: string
  private readonly maxFileBytes: number
  private readonly listeners = new Set<VfsListener>()
  private readonly tab: Tab

  constructor(opts: VirtualFileSystemOptions = {}) {
    const ignored = [
      ...(opts.memory ? ['memory'] : []),
      ...(['dbName', 'version', 'onBlocked'] as const).filter((o) => opts[o] !== undefined),
    ]
    if (opts.store && ignored.length > 0) {
      throw new TypeError(
        `VirtualFileSystem: \`store\` is given with \`${ignored.join('`, `')}\`, which it takes the place of`,
      )
    }
    this[STORE] =
      opts.store ??
      (opts.memory
        ? new MemoryVfsStore()
        : new IndexedDBVfsStore({
            dbName: opts.dbName ?? 'agent-web',
            version: opts.version,
            onBlocked: opts.onBlocked,
          }))
    this.dbName = this[STORE].dbName
    this.ns = opts.namespace ?? 'default'
    this.namespace = this.ns
    this.maxFileBytes = opts.maxFileBytes ?? 10 * 1024 * 1024
    this.tab = currentTab()
  }

  private key(path: string): string {
    return `${this.ns}:${path}`
  }

  /** After a write committed: the other tabs hear which file (never its content). */
  private announce(op: 'put' | 'delete', path: string): void {
    postStorageChangeFrom(this.tab, this.dbName, {
      kind: 'files',
      op,
      key: path,
      namespace: this.ns,
    })
  }

  /**
   * Subscribe to writes and deletes made through THIS file system (e.g. to refresh a file list).
   * Another tab's changes come as `files` notices (`onStorageChange(vfs.dbName, ...)`). Returns
   * an unsubscribe.
   */
  onChange(listener: VfsListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(type: 'write' | 'delete', path: string): void {
    for (const l of this.listeners) {
      try {
        l({ type, path })
      } catch {
        /* a bad listener must not break a write */
      }
    }
  }

  async write(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding'] } = {},
  ): Promise<VirtualFileInfo> {
    const p = normalizePath(path)
    const binary = content instanceof Uint8Array
    const encoding = binary ? 'base64' : (opts.encoding ?? 'utf8')
    const text = binary ? bytesToBase64(content) : content
    const size = binary ? content.length : byteLength(text, encoding)
    if (size > this.maxFileBytes) {
      throw new Error(`"${p}" is ${size} bytes; the limit is ${this.maxFileBytes}`)
    }
    const file: VirtualFile = {
      path: p,
      content: text,
      encoding,
      mimeType: opts.mimeType ?? mimeFromPath(p),
      size,
      updatedAt: Date.now(),
    }
    await this[STORE].put(this.key(p), file)
    this.announce('put', p)
    this.notify('write', p)
    const { content: _drop, ...info } = file
    return info
  }

  /** Store a data URL ("data:image/png;base64,…") as a file. */
  async writeDataUrl(path: string, dataUrl: string): Promise<VirtualFileInfo> {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
    if (!m) throw new Error('not a data URL')
    const mimeType = m[1] ?? 'application/octet-stream'
    return m[2]
      ? this.write(path, m[3], { mimeType, encoding: 'base64' })
      : this.write(path, decodeURIComponent(m[3]), { mimeType })
  }

  async read(path: string): Promise<VirtualFile | undefined> {
    return this[STORE].get(this.key(normalizePath(path)))
  }

  /** The file as a data URL (for <img src>, downloads). */
  async readDataUrl(path: string): Promise<string | undefined> {
    const f = await this.read(path)
    if (!f) return undefined
    return f.encoding === 'base64'
      ? `data:${f.mimeType};base64,${f.content}`
      : `data:${f.mimeType};charset=utf-8,${encodeURIComponent(f.content)}`
  }

  async delete(path: string): Promise<boolean> {
    const p = normalizePath(path)
    const key = this.key(p)
    const store = this[STORE]
    let existed: boolean
    // The shipped memory store says it in one step: of two deletes made at once, one deleted. (A
    // subclass of it has its own `get` / `delete`: it is a store like any other.)
    if (Object.getPrototypeOf(store) === MemoryVfsStore.prototype) {
      existed = takeFromMemory(store as MemoryVfsStore, key)
    } else {
      existed = (await store.get(key)) !== undefined
      await store.delete(key)
    }
    if (existed) {
      this.announce('delete', p)
      this.notify('delete', p)
    }
    return existed
  }

  /** Files under a prefix ("/" = all), sorted by path. */
  async list(prefix = '/'): Promise<VirtualFileInfo[]> {
    const dir = prefix === '/' ? '/' : `${normalizePath(prefix)}/`
    const store = this[STORE]
    const key = `${this.ns}:`
    const files: (VirtualFileInfo & { content?: string })[] = store.infos
      ? await store.infos(key)
      : await store.all(key)
    return files
      .filter((f) => dir === '/' || f.path.startsWith(dir))
      .map(({ content: _drop, ...info }) => info)
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  /** Remove every file (of this namespace). */
  async clear(): Promise<void> {
    for (const f of await this.list()) await this.delete(f.path)
  }
}

/**
 * Which files a file system is of, for the undo of a task, which must never put the text of one
 * workspace's file into another's. Two share an `id` only where it is certain that they are one:
 * file systems with the package's own way to their files, over one store object - or over the
 * shipped IndexedDB store as it is, by its database. A view, a subclass or a proxy that goes any
 * other way is a workspace of its own, and so is an object a host made itself. `at` is what is known
 * of where the files are, to tell apart two that certainly are not one. Settled the first time it is
 * asked: one object is one workspace for its life.
 */
export const workspaceOf = (vfs: VirtualFileSystem): WorkspaceOf => {
  let known = workspaces.get(vfs)
  if (!known) workspaces.set(vfs, (known = identify(vfs)))
  return known
}

/** Is `store` the package's IndexedDB store, unchanged: one database by its name? */
const isShipped = (store: VfsStore): store is IndexedDBVfsStore =>
  Object.getPrototypeOf(store) === IndexedDBVfsStore.prototype &&
  doesAs(store, IndexedDBVfsStore.prototype, ['get', 'put', 'delete', 'use'])

/** Whose records a store reads: that database's, else those of the store object itself. */
const recordsOf = (store: VfsStore): string =>
  isShipped(store) ? `idb:${store.dbName}` : ownId(store)

/**
 * Where a file system keeps the file of `path`: the records of its store and the key there. Views of
 * it (`Object.create`, a proxy) and subclasses share it, whatever their identity. Of one that does
 * not say - an object that only calls another's `read`, `write` and `delete` - undefined.
 */
export const keptAt = (vfs: VirtualFileSystem, path: string): string | undefined => {
  try {
    const store = vfs[STORE]
    if (!store) return undefined
    const key = (vfs as unknown as { key(path: string): string }).key(path)
    return JSON.stringify([recordsOf(store), key])
  } catch {
    return undefined
  }
}

interface WorkspaceOf {
  id: string
  at: UndoWorkspace
}

const workspaces = new WeakMap<VirtualFileSystem, WorkspaceOf>()

const identify = (vfs: VirtualFileSystem): WorkspaceOf => {
  if (!doesAs(vfs, VirtualFileSystem.prototype, ['read', 'write', 'delete', 'key'])) {
    return { id: JSON.stringify([ownId(vfs)]), at: {} }
  }
  const store = vfs[STORE]
  // What it puts before a path: the namespace it really uses.
  const namespace = (vfs as unknown as { key(path: string): string }).key('')
  // One database by its name, and a memory store as it is by itself: of any other store it is not
  // known what is behind it.
  const inMemory =
    Object.getPrototypeOf(store) === MemoryVfsStore.prototype &&
    doesAs(store, MemoryVfsStore.prototype, ['get', 'put', 'delete'])
  const backend =
    store instanceof IndexedDBVfsStore ? `idb:${store.dbName}` : inMemory ? ownId(store) : undefined
  return {
    id: JSON.stringify([recordsOf(store), namespace]),
    at: backend === undefined ? { namespace } : { backend, namespace },
  }
}
