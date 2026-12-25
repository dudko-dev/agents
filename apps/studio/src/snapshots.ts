// The workspace and its snapshots (local-store.ts, port-store.ts): one taken after each node visit of a run, one
// put back for "Run again from here".
import type { VfsStore, VirtualFileSystem } from '@dudko.dev/agent-web'
import type { LocalSnapshot, SnapshotInput } from './local-store.ts'
import type { StudioStore } from './port-store.ts'

/**
 * Writes to the workspace wait while a snapshot of it is being taken: a snapshot is the workspace
 * right after a visit, however long the storage takes to read and keep it.
 */
export const writeHold = () => {
  let taken: Promise<unknown> = Promise.resolve()
  return {
    /** Hold the writes asked for from now on until `snapshot` is taken. */
    until: (snapshot: Promise<unknown>): void => {
      taken = snapshot
    },
    wrap: (files: VfsStore): VfsStore => ({
      ...(files.dbName === undefined ? {} : { dbName: files.dbName }),
      get: (key) => files.get(key),
      all: (prefix) => files.all(prefix),
      ...(files.infos ? { infos: (prefix: string) => files.infos!(prefix) } : {}),
      put: async (key, file) => {
        await taken
        await files.put(key, file)
      },
      delete: async (key) => {
        await taken
        await files.delete(key)
      },
    }),
  }
}

/** More than a browser rounds `Date.now()` by: a file written this close to a snapshot is read. */
const CLOCK_ROUNDING_MS = 100

/**
 * Take the run's next snapshot; answers all of them. A file not written since the run's last
 * snapshot read it is taken over from there: not read, hashed or stored again.
 */
export const takeSnapshot = async (
  vfs: Pick<VirtualFileSystem, 'list' | 'read'>,
  store: Pick<StudioStore, 'snapshots' | 'putSnapshot'>,
  runId: string,
  at: { nodeId?: string; visit?: number },
): Promise<LocalSnapshot[]> => {
  const before = await store.snapshots(runId)
  const last = before.at(-1)
  const kept = new Map(last?.files.map((f) => [f.path, f]))
  const files: SnapshotInput['files'] = []
  for (const info of await vfs.list('/')) {
    const k = kept.get(info.path)
    const unchanged =
      k &&
      k.updatedAt === info.updatedAt &&
      k.size === info.size &&
      k.mimeType === info.mimeType &&
      k.updatedAt < last!.at - CLOCK_ROUNDING_MS
    const file = unchanged ? k : await vfs.read(info.path)
    if (file) files.push(file)
  }
  const taken = await store.putSnapshot({ runId, seq: before.length, ...at, files })
  return [...before, taken]
}

/**
 * The workspace as it was in a snapshot. Every content is read first, then written, and only then
 * what the snapshot does not have is deleted: a failure on the way deletes nothing.
 */
export const restoreWorkspace = async (
  vfs: Pick<VirtualFileSystem, 'list' | 'write' | 'delete'>,
  store: Pick<StudioStore, 'blob'>,
  snapshot: LocalSnapshot,
): Promise<void> => {
  const files = await Promise.all(
    snapshot.files.map(async (f) => {
      const blob = await store.blob(f.hash)
      if (!blob) throw new Error(`the kept content of ${f.path} is gone`)
      return { ...f, content: blob.content, encoding: blob.encoding }
    }),
  )
  for (const f of files)
    await vfs.write(f.path, f.content, { mimeType: f.mimeType, encoding: f.encoding })
  const kept = new Set(files.map((f) => f.path))
  for (const f of await vfs.list('/')) if (!kept.has(f.path)) await vfs.delete(f.path)
}
