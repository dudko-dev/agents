import { VirtualFileSystem, type VirtualFile, type VirtualFileInfo } from '@dudko.dev/agent-web'
import { STORAGE } from '../storage.ts'
import { fileProblemOf, type FileProblem } from './errors.ts'
import { FILE_LIMITS } from './limits.ts'

export interface WriteFailure {
  path: string
  problem: FileProblem
}

/**
 * The person's files: the core's virtual file system in a database of its own (`STORAGE.files`,
 * so deleting the files never touches the keys). The one addition: a write that fails - the size
 * cap, the browser's quota - is reported to whoever listens, because the chat's composer saves an
 * attachment's copy without saying when it could not (the app says it, in the catalog's words).
 */
export class Workspace extends VirtualFileSystem {
  private readonly failureListeners = new Set<(failure: WriteFailure) => void>()

  onWriteFailure(listener: (failure: WriteFailure) => void): () => void {
    this.failureListeners.add(listener)
    return () => this.failureListeners.delete(listener)
  }

  override async write(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string; encoding?: VirtualFile['encoding'] } = {},
  ): Promise<VirtualFileInfo> {
    try {
      return await super.write(path, content, opts)
    } catch (err) {
      const failure = { path, problem: fileProblemOf(err) }
      for (const listener of this.failureListeners) listener(failure)
      throw err
    }
  }

  /** A write whose failure the caller says itself (the Files panel's upload): not reported. */
  writeOwn(
    path: string,
    content: string | Uint8Array,
    opts: { mimeType?: string } = {},
  ): Promise<VirtualFileInfo> {
    return super.write(path, content, opts)
  }
}

let workspace: Workspace | undefined

/** The app's one workspace (IndexedDB is opened at the first read or write, not here). */
export const getWorkspace = (): Workspace =>
  (workspace ??= new Workspace({ dbName: STORAGE.files, maxFileBytes: FILE_LIMITS.maxFileBytes }))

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
