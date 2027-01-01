import { VirtualFileSystem, type VirtualFile, type VirtualFileInfo } from '@dudko.dev/agent-web'
import { isFrozen } from '../state/other-tabs.ts'
import { portSide } from '../state/side.ts'
import { STORAGE } from '../storage.ts'
import { fileProblemOf, type FileProblem } from './errors.ts'
import { FILE_LIMITS } from './limits.ts'
import { freeName } from './names.ts'

export interface WriteFailure {
  path: string
  problem: FileProblem
}

/** An attachment that was asked to be saved at one path and is at another (`place`). */
export interface Move {
  asked: string
  actual: string
  /** The message's attachment it was written for (`takeMoves`). */
  of?: string
}

const bytesOf = (content: string, encoding: VirtualFile['encoding']): Uint8Array => {
  if (encoding === 'utf8') return new TextEncoder().encode(content)
  const bin = atob(content)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

const byteLength = (content: string | Uint8Array, encoding: VirtualFile['encoding'] = 'utf8') =>
  typeof content === 'string' ? bytesOf(content, encoding).length : content.length

export type WrittenListener = (path: string, content: string | Uint8Array) => void | Promise<void>

/**
 * The person's files: the core's virtual file system in a database of its own (`STORAGE.files`,
 * so deleting the files never touches the keys). The one addition: a write that fails - the size
 * cap, the browser's quota - is reported to whoever listens, because the chat's composer saves an
 * attachment's copy without saying when it could not (the app says it, in the catalog's words);
 * and what was written is told to whoever listens (`onWritten`). And a NEW file of the person's
 * (an upload, an attachment) never replaces another: `place`.
 */
export class Workspace extends VirtualFileSystem {
  private readonly failureListeners = new Set<(failure: WriteFailure) => void>()
  private readonly writtenListeners = new Set<WrittenListener>()

  onWriteFailure(listener: (failure: WriteFailure) => void): () => void {
    this.failureListeners.add(listener)
    return () => this.failureListeners.delete(listener)
  }

  /** A file that is not written because it could not be kept (`not-kept`): said as a failure is. */
  report(failure: WriteFailure): void {
    for (const listener of this.failureListeners) listener(failure)
  }

  override async write(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding'] } = {},
  ): Promise<VirtualFileInfo> {
    // Nothing is written by a tab whose data was deleted or replaced, by an answer that did not
    // stop when told either.
    if (isFrozen()) throw new Error('frozen')
    let info: VirtualFileInfo
    try {
      info = await super.write(path, content, opts)
    } catch (err) {
      const failure = { path, problem: fileProblemOf(err) }
      for (const listener of this.failureListeners) listener(failure)
      throw err
    }
    // What follows a write is part of it for the caller (awaited), and never fails it.
    for (const listener of [...this.writtenListeners])
      await Promise.resolve(listener(info.path, content)).catch(() => {})
    return info
  }

  /**
   * After each write through `write` (the composer's, the agent's tools'): the path and what was
   * written. Awaited before `write` returns. `files/attach.ts` keeps a sent PDF with it.
   */
  onWritten(listener: WrittenListener): () => void {
    this.writtenListeners.add(listener)
    return () => this.writtenListeners.delete(listener)
  }

  /**
   * A NEW file of the person's (an upload, an attachment): nothing that is there is replaced.
   * - the path is free: written there;
   * - a file is there with exactly these bytes: that file is the one (nothing is written twice);
   * - otherwise the newcomer gets a free name beside it: `report-2.pdf`, `report-3.pdf`, …
   * A name that differs from another of the folder only by the letters' case counts as taken
   * (the workspace itself tells them apart; a disk the files are exported to may not).
   * `own`: the caller says a failure itself. Returns the file as it is now - `path` is where.
   */
  async place(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding']; own?: boolean } = {},
  ): Promise<VirtualFileInfo> {
    return (await this.placed(path, content, opts)).info
  }

  /** `place`, and whether it wrote a file: false - the very same file was there (`info`). */
  async placed(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding']; own?: boolean } = {},
  ): Promise<{ info: VirtualFileInfo; created: boolean }> {
    if (isFrozen()) throw new Error('frozen')
    const { own, ...rest } = opts
    const slash = path.lastIndexOf('/')
    const dir = path.slice(0, slash) || '/'
    const here = new Map<string, VirtualFileInfo>()
    for (const info of await this.list(dir)) {
      const name = info.path.slice(dir === '/' ? 1 : dir.length + 1)
      if (!name.includes('/')) here.set(name.normalize('NFC').toLowerCase(), info)
    }
    // The files whose names were in the way, nearest first: one with these very bytes IS the file.
    const inTheWay: VirtualFileInfo[] = []
    const name = freeName(path.slice(slash + 1), (candidate) => {
      const info = here.get(candidate.normalize('NFC').toLowerCase())
      if (info?.path === `${dir === '/' ? '' : dir}/${candidate}`) inTheWay.push(info)
      return info !== undefined
    })
    const size = byteLength(content, rest.encoding)
    for (const info of inTheWay)
      if (info.size === size && (await this.holds(info.path, content, rest.encoding)))
        return { info, created: false }
    const target = `${dir === '/' ? '' : dir}/${name}`
    const info = await (own
      ? super.write(target, content, rest)
      : this.write(target, content, rest))
    return { info, created: true }
  }

  /** Whether the file at `path` is exactly `content`. */
  private async holds(
    path: string,
    content: string | Uint8Array,
    encoding: VirtualFile['encoding'] = 'utf8',
  ): Promise<boolean> {
    const file = await this.read(path)
    if (!file) return false
    if (typeof content === 'string' && file.encoding === encoding) return file.content === content
    const a = bytesOf(file.content, file.encoding)
    const b = typeof content === 'string' ? bytesOf(content, encoding) : content
    return a.length === b.length && a.every((byte, i) => byte === b[i])
  }

  /**
   * The workspace as the chat's composer writes to it. THIS layer names a message's attachments:
   * the composer (the React package's `saveAttachments`) asks `saveAttachment` for
   * `/attachments/<name>`, which PLACES it (`place`: never over another message's file - beside
   * it, `-2`…, or the very same file already there, `created: false`) and answers where; the
   * composer tells the model THAT path and, when the message cannot go (a write failed), deletes
   * only what was created. No move is noted for it: the composer names the real path itself.
   * Anything else written under `/attachments/` through this view is placed too, a move noted
   * (`takeMoves`). Everything else is this workspace: the same files, the same listeners. The
   * agent's tools get the workspace itself: `fs_write` writes where it says, after asking.
   */
  forComposer(): Workspace & ComposerFiles {
    const base = this
    const view = Object.create(this) as Workspace & ComposerFiles
    view.write = async function (path, content, opts = {}) {
      if (!path.startsWith('/attachments/')) return base.write(path, content, opts)
      return base.placeAttachment(path, content, opts)
    }
    view.saveAttachment = async (path, content, opts) => {
      const { info, created } = await base.placed(path, content, opts)
      return { path: info.path, created }
    }
    return view
  }

  /**
   * `place`, for a message's attachment: where it landed under another name is noted. `of`: the
   * attachment of that message it belongs to.
   */
  async placeAttachment(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding'] } = {},
    of?: string,
  ): Promise<VirtualFileInfo> {
    const info = await this.place(path, content, opts)
    if (info.path !== path)
      this.moves.push({ asked: path, actual: info.path, ...(of ? { of } : {}) })
    return info
  }

  private moves: Move[] = []

  /**
   * The attachments placed under another name since the last call (and forget them). With
   * `paths`, a message's attachments: only what was written for those (or for none named), so
   * that two chats sending at once never take each other's.
   */
  takeMoves(paths?: readonly string[]): Move[] {
    const mine = (move: Move) => !paths || move.of === undefined || paths.includes(move.of)
    const moves = this.moves.filter(mine)
    this.moves = this.moves.filter((move) => !mine(move))
    return moves
  }
}

/**
 * What the React package's composer asks of the workspace it writes to (its `AttachmentFiles`
 * `saveAttachment`): a host that names the attachments itself.
 */
export interface ComposerFiles {
  saveAttachment(
    path: string,
    content: string,
    opts: { mimeType: string; encoding: 'utf8' | 'base64' },
  ): Promise<{ path: string; created: boolean }>
}

let workspace: Workspace | undefined

/** The app's one workspace (IndexedDB is opened at the first read or write, not here). */
export const getWorkspace = (): Workspace => {
  if (workspace) return workspace
  const ports = portSide()
  return (workspace = new Workspace({
    ...(ports ? { store: ports.workspace } : { dbName: STORAGE.files }),
    maxFileBytes: FILE_LIMITS.maxFileBytes,
  }))
}

/** The bytes of a workspace file (text as UTF-8), or undefined when there is no such file. */
export const readBytes = async (
  files: VirtualFileSystem,
  path: string,
): Promise<{ bytes: Uint8Array; mimeType: string } | undefined> => {
  const file = await files.read(path)
  if (!file) return undefined
  if (file.encoding === 'utf8')
    return { bytes: new TextEncoder().encode(file.content), mimeType: file.mimeType }
  const bin = atob(file.content)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return { bytes, mimeType: file.mimeType }
}
