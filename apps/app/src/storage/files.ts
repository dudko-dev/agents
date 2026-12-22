// The core's file system on the storage ports (`files.*`, `blobs.*`): a `VfsStore` - the `store`
// option of the core's file system, and so of the app's `Workspace` - in place of a database of its
// own.
//
// A record's key is `<namespace>:<path>`; an entry of the ports is a namespace and a path: the file
// system's default namespace is `ns`, any other `ns.<name>` - as the move of the previous release's
// files names them. A file of at most `INLINE_MAX_BYTES` is in its entry, a larger one is a blob
// the entry names. Text is stored as UTF-8, base64 content as the bytes it stands for.
//
// What is different is listed in the pull request.
import {
  mimeFromPath,
  type VfsStore,
  type VirtualFile,
  type VirtualFileInfo,
} from '@dudko.dev/agent-web'
import {
  ErrorCode,
  INLINE_MAX_BYTES,
  base64ToBytes,
  bytesToBase64,
  putBlob,
  storedBase64ToBytes,
} from '@dudko.dev/agent-store-indexeddb'
import {
  asObject,
  keyOf,
  readAllPages,
  turns,
  type PlainObject,
  type PortBackend,
} from './ports.ts'

/** How many files of a listing are read at once. */
const AT_ONCE = 8

const queues = new WeakMap<PortBackend, ReturnType<typeof turns>>()

/** One queue per backend: every store over it sees the writes made before its read. */
export const turnsOf = (backend: PortBackend): ReturnType<typeof turns> => {
  let queue = queues.get(backend)
  if (!queue) queues.set(backend, (queue = turns()))
  return queue
}

/**
 * The browser says it has no room as a `QuotaExceededError`, and that is how the app tells the
 * person (`fileProblemOf`): a backend's `quota_exceeded` is the same.
 */
const asDom = (e: unknown): never => {
  if ((e as { code?: unknown } | null)?.code === ErrorCode.quotaExceeded) {
    throw new DOMException((e as Error).message, 'QuotaExceededError')
  }
  throw e
}

/** The bytes a file's content stands for. Throws on base64 that is none. */
const bytesOf = (content: string, encoding: VirtualFile['encoding']): Uint8Array => {
  if (encoding !== 'base64') return new TextEncoder().encode(content)
  // Read as the browser reads it (unpadded, with spaces in it), which throws on anything else.
  return storedBase64ToBytes(content) ?? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
}

/** Write an entry: its bytes in it, or in a blob it names. */
export const putEntry = async (
  backend: PortBackend,
  ns: string,
  path: string,
  mime: string | null,
  encoding: VirtualFile['encoding'],
  bytes: Uint8Array,
): Promise<void> => {
  try {
    const content =
      bytes.length <= INLINE_MAX_BYTES
        ? { inline: bytesToBase64(bytes) }
        : { sha256: await putBlob(backend as Parameters<typeof putBlob>[0], bytes) }
    const key = keyOf(path)
    await backend.call('files.put', {
      ns,
      path: key.id,
      ...(key.legacyKey === undefined ? {} : { legacyKey: key.legacyKey }),
      mime,
      encoding,
      ...content,
    })
  } catch (e) {
    asDom(e)
  }
}

/** The path an entry was written under. */
const pathOf = (entry: PlainObject): string =>
  typeof entry.legacyKey === 'string' ? entry.legacyKey : String(entry.path)

/** The bytes of an entry, as base64, or null when its blob is not there whole. */
const entryData = async (backend: PortBackend, entry: PlainObject): Promise<string | null> => {
  if (typeof entry.inline === 'string') return entry.inline
  try {
    const blob = asObject(await backend.call('blobs.get', { sha256: entry.sha256 }))
    return typeof blob?.data === 'string' ? blob.data : null
  } catch (e) {
    if ((e as { code?: unknown }).code === ErrorCode.blobMissing) return null
    throw e
  }
}

/** The entry at `path` and its bytes as base64, or null. */
export const readEntry = async (
  backend: PortBackend,
  ns: string,
  path: string,
): Promise<{ entry: PlainObject; data: string } | null> => {
  const entry = asObject(await backend.call('files.get', { ns, path: keyOf(path).id }))
  if (!entry) return null
  const data = await entryData(backend, entry)
  return data === null ? null : { entry, data }
}

/** What an entry says of its file: all of it but the content. */
const infoOf = (entry: PlainObject): VirtualFileInfo => {
  const path = pathOf(entry)
  return {
    path,
    encoding: entry.encoding === 'base64' ? 'base64' : 'utf8',
    mimeType: typeof entry.mime === 'string' ? entry.mime : mimeFromPath(path),
    size: Number(entry.size),
    updatedAt: Number(entry.updatedAt),
  }
}

const fileOf = (entry: PlainObject, data: string): VirtualFile => {
  const info = infoOf(entry)
  return {
    ...info,
    content:
      info.encoding === 'base64'
        ? data
        : // A byte order mark is a character of the text that was written.
          new TextDecoder('utf-8', { ignoreBOM: true }).decode(base64ToBytes(data)!),
  }
}

/** `<namespace>:<path>` as its two halves, or null for a key that has no namespace. */
export const splitKey = (key: string): { vfs: string; path: string } | null => {
  const at = key.indexOf(':')
  return at < 0 ? null : { vfs: key.slice(0, at), path: key.slice(at + 1) }
}

export interface PortVfsStoreOptions {
  /** The namespace of the ports for the file system's default namespace (the move's: `workspace`). */
  ns: string
  /** The name the file system's `files` notices go out under. Absent: nothing is told. */
  dbName?: string
}

export class PortVfsStore implements VfsStore {
  readonly dbName?: string
  private readonly backend: PortBackend
  private readonly ns: string

  constructor(backend: PortBackend, options: PortVfsStoreOptions) {
    this.backend = backend
    this.ns = options.ns
    if (options.dbName !== undefined) this.dbName = options.dbName
  }

  private nsOf(vfs: string): string {
    return vfs === 'default' ? this.ns : `${this.ns}.${vfs}`
  }

  async get(key: string): Promise<VirtualFile | undefined> {
    const at = splitKey(key)
    if (!at) return undefined
    return turnsOf(this.backend).read(async () => {
      const got = await readEntry(this.backend, this.nsOf(at.vfs), at.path)
      return got ? fileOf(got.entry, got.data) : undefined
    })
  }

  async put(key: string, file: VirtualFile): Promise<void> {
    const at = splitKey(key)
    if (!at) throw new Error(`not a key of a file system: ${key}`)
    // As the file is now: what the caller does with the object after the call is not written.
    const { mimeType, encoding, content } = file
    const bytes = bytesOf(content, encoding)
    await turnsOf(this.backend).write(() =>
      putEntry(this.backend, this.nsOf(at.vfs), at.path, mimeType, encoding, bytes),
    )
  }

  async delete(key: string): Promise<void> {
    const at = splitKey(key)
    if (!at) return
    await turnsOf(this.backend).write(async () => {
      await this.backend.call('files.delete', {
        ns: this.nsOf(at.vfs),
        path: keyOf(at.path).id,
      })
    })
  }

  /** The entries of a namespace whose path starts with `path`, without their bytes. */
  private async headers(ns: string, path: string): Promise<PlainObject[]> {
    // Filtered here, by the paths as they were written: the ports' prefix is over their ids.
    return (await readAllPages(this.backend, 'files.list', { ns })).filter((h) =>
      pathOf(h).startsWith(path),
    )
  }

  /**
   * Every file whose key starts with `prefix`, without its content (`VfsStore.infos`): the listing
   * of the ports says all of it, so no file and no blob is read. A file whose blob is gone is
   * here, and not in `all`.
   */
  async infos(prefix: string): Promise<VirtualFileInfo[]> {
    const at = splitKey(prefix)
    if (!at) return []
    return turnsOf(this.backend).read(async () =>
      (await this.headers(this.nsOf(at.vfs), at.path)).map(infoOf),
    )
  }

  /**
   * Every file whose key starts with `prefix`, with its content (`VfsStore.all`). A listing of the
   * ports holds no content, so each file is read by a call of its own, a few at a time.
   */
  async all(prefix: string): Promise<VirtualFile[]> {
    const at = splitKey(prefix)
    if (!at) return []
    const ns = this.nsOf(at.vfs)
    return turnsOf(this.backend).read(async () => {
      const headers = await this.headers(ns, at.path)
      const out: (VirtualFile | undefined)[] = new Array(headers.length)
      let next = 0
      const reader = async () => {
        while (next < headers.length) {
          const i = next++
          const got = await readEntry(this.backend, ns, pathOf(headers[i]!))
          if (got) out[i] = fileOf(got.entry, got.data)
        }
      }
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, headers.length) }, reader))
      return out.filter((f) => f !== undefined)
    })
  }
}
