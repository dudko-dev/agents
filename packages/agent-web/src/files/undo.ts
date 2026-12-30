import type { ToolUndo, UndoOutcome, UndoRoom } from '../agent/task-undo-shared.js'
import { normalizePath, textContentOf, type VirtualFile, type VirtualFileSystem } from './vfs.js'

/**
 * The way back of a change of a workspace file (`task-undo-shared.ts` says what the rules are): the
 * file as it was is read before the change, under the path's lock, and put back only while the file
 * is still what the change left - its text and the time it was written, so another task that wrote
 * the same words keeps its work.
 */

const queues = new WeakMap<VirtualFileSystem, Map<string, Promise<unknown>>>()

/** Changes of one path of a file system, one after the other. */
export const inFileTurn = <T>(
  vfs: VirtualFileSystem,
  path: string,
  fn: () => Promise<T>,
): Promise<T> => {
  let key: string
  try {
    key = normalizePath(path)
  } catch {
    return fn() // the file system refuses the path itself
  }
  const turns = queues.get(vfs) ?? new Map<string, Promise<unknown>>()
  queues.set(vfs, turns)
  const prev = turns.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const tail = next.then(
    () => undefined,
    () => undefined,
  )
  turns.set(key, tail)
  void tail.then(() => {
    if (turns.get(key) === tail) turns.delete(key)
  })
  return next
}

/** A version that was put back has a new time: the times it had before. */
const putBack = new WeakMap<VirtualFileSystem, Map<string, { now: number; was: Set<number> }>>()

const wasWrittenAt = (vfs: VirtualFileSystem, file: VirtualFile, at: number): boolean => {
  if (file.updatedAt === at) return true
  const known = putBack.get(vfs)?.get(file.path)
  return known?.now === file.updatedAt && known.was.has(at)
}

const restore = async (vfs: VirtualFileSystem, path: string, file: VirtualFile): Promise<void> => {
  await vfs.write(path, file.content, { mimeType: file.mimeType, encoding: file.encoding })
  const now = await vfs.read(path).catch(() => undefined)
  if (!now) return
  const paths = putBack.get(vfs) ?? new Map<string, { now: number; was: Set<number> }>()
  putBack.set(vfs, paths)
  const known = paths.get(now.path)
  const was = known?.now === file.updatedAt ? known.was : new Set<number>()
  was.add(file.updatedAt)
  paths.set(now.path, { now: now.updatedAt, was })
}

const sameFile = (a: VirtualFile, b: VirtualFile): boolean =>
  a.content === b.content && a.encoding === b.encoding && a.mimeType === b.mimeType

/**
 * Make one change of a file inside its turn (`inFileTurn`), telling `undo` of it first. `body`: the
 * text the file will hold; absent for a deletion.
 */
export const changeFile = async <T>(
  vfs: VirtualFileSystem,
  rawPath: string,
  body: string | undefined,
  undo: ToolUndo | undefined,
  told: boolean | undefined,
  change: () => Promise<T>,
): Promise<T> => {
  if (!undo) return change()
  const path = normalizePath(rawPath)
  const item = { kind: 'file', name: path } as const
  const read = await vfs.read(path).then(
    (file) => ({ file }),
    () => undefined,
  )
  if (!read) {
    undo.record(item, told)
    return change()
  }
  const before = read.file
  if (!before && body === undefined) return change()
  // When it was written. Unknown (the write failed, or was not seen): never taken for ours.
  let writtenAt: number | undefined
  const back = async (): Promise<UndoOutcome> => {
    const now = await vfs.read(path)
    if (!now) {
      if (body !== undefined) return before ? 'changed' : 'already'
      await restore(vfs, path, before as VirtualFile)
      return 'undone'
    }
    const ours =
      body !== undefined &&
      textContentOf(now) === body &&
      writtenAt !== undefined &&
      wasWrittenAt(vfs, now, writtenAt)
    if (!ours) return before && sameFile(now, before) ? 'already' : 'changed'
    if (before) await restore(vfs, path, before)
    else await vfs.delete(path)
    return 'undone'
  }
  undo.record(
    {
      ...item,
      size: (before?.content.length ?? 0) + (body?.length ?? 0),
      undo: () => inFileTurn(vfs, path, back),
    },
    told,
  )
  const out = await change()
  if (body !== undefined) {
    const now = await vfs.read(path).catch(() => undefined)
    if (now && textContentOf(now) === body) writtenAt = now.updatedAt
  }
  return out
}

/** Can this write or deletion be undone, as the file is now? */
export const canUndoFile = async (
  vfs: VirtualFileSystem,
  input: unknown,
  room: UndoRoom,
  op: 'write' | 'delete',
): Promise<boolean> => {
  const { path, content, append } = (input ?? {}) as Record<string, unknown>
  if (typeof path !== 'string') return false
  const before = (await vfs.read(path))?.content.length ?? 0
  if (op === 'delete') return room.fits(before)
  if (typeof content !== 'string') return false
  return room.fits(before + content.length + (append === true ? before : 0))
}
