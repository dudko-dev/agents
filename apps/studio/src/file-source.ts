// Where the Files view, the live Preview and the .zip read files from: the workspace on this device
// (the core's VirtualFileSystem), or a snapshot of it after a node visit (local-store.ts) - the same
// three reads either way, so the same screens show both.
import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import type { LocalSnapshot } from './local-store.ts'
import type { StudioStore } from './port-store.ts'
import { zip } from './zip.ts'

export interface SourceFileInfo {
  path: string
  size: number
  mimeType: string
  updatedAt: number
}

export interface SourceFile extends SourceFileInfo {
  content: string
  encoding: 'utf8' | 'base64'
}

export interface FileSource {
  /** Files under a folder (`/site/`, or `/` for all), sorted by path. */
  list: (prefix?: string) => Promise<SourceFileInfo[]>
  read: (path: string) => Promise<SourceFile | undefined>
  readDataUrl: (path: string) => Promise<string | undefined>
}

/** The workspace itself. */
export const workspaceSource = (vfs: VirtualFileSystem): FileSource => ({
  list: (prefix) => vfs.list(prefix),
  read: (path) => vfs.read(path),
  readDataUrl: (path) => vfs.readDataUrl(path),
})

const under = (prefix: string | undefined, path: string): boolean => {
  if (!prefix || prefix === '/') return true
  const dir = prefix.endsWith('/') ? prefix : `${prefix}/`
  return path.startsWith(dir)
}

export const dataUrlOf = (f: SourceFile): string =>
  f.encoding === 'base64'
    ? `data:${f.mimeType};base64,${f.content}`
    : `data:${f.mimeType};charset=utf-8,${encodeURIComponent(f.content)}`

/** The workspace as it was in a snapshot: read-only, the contents from the store. */
export const snapshotSource = (
  store: Pick<StudioStore, 'blob'>,
  snapshot: LocalSnapshot,
): FileSource => {
  const read = async (path: string): Promise<SourceFile | undefined> => {
    const info = snapshot.files.find((f) => f.path === path)
    if (!info) return undefined
    const blob = await store.blob(info.hash)
    if (!blob) return undefined
    const { hash, ...rest } = info
    void hash
    return { ...rest, content: blob.content, encoding: blob.encoding }
  }
  return {
    list: async (prefix) =>
      snapshot.files
        .filter((f) => under(prefix, f.path))
        .map(({ hash, ...rest }) => (void hash, rest))
        .sort((a, b) => a.path.localeCompare(b.path)),
    read,
    readDataUrl: async (path) => {
      const f = await read(path)
      return f ? dataUrlOf(f) : undefined
    },
  }
}

export const bytesOf = (f: { content: string; encoding: 'utf8' | 'base64' }): Uint8Array =>
  f.encoding === 'base64'
    ? Uint8Array.from(atob(f.content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(f.content)

/** Hand the person a file to save (a download, never a page). */
export const saveBytes = (name: string, bytes: Uint8Array, type: string): void => {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The files under a folder as a stored .zip (paths inside it as in the workspace, no leading /). */
export const zipOf = async (source: FileSource, folder = '/'): Promise<Uint8Array> => {
  const files = await source.list(folder)
  const entries = await Promise.all(
    files.map(async (info) => {
      const f = await source.read(info.path)
      return {
        name: info.path.replace(/^\//, ''),
        data: f ? bytesOf(f) : new Uint8Array(),
        date: new Date(info.updatedAt),
      }
    }),
  )
  return zip(entries)
}
