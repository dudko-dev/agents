import type {
  ToolUndo,
  UndoableChange,
  UndoMade,
  UndoOutcome,
  UndoRoom,
} from '../agent/task-undo-shared.js'
import {
  normalizePath,
  textContentOf,
  workspaceIdOf,
  type VirtualFile,
  type VirtualFileSystem,
} from './vfs.js'

/**
 * The way back of a change of a workspace file (`task-undo-shared.ts` says what the rules are): the
 * file as it was is read before the change, under the path's lock, and put back only while the file
 * is still what the change left - its text and the time it was written, so another task that wrote
 * the same words keeps its work. Changes of one file with nothing written between them are kept as
 * one: from before the first to after the last.
 */

/** The names the run's rules know the file tools by: what putting a change back takes. */
export interface FileToolNames {
  write: string
  delete: string
}

/** The names the tools are mounted under, as the wrapper saw them (`undo` or `room`). */
export const mountedNames = (undo: unknown): Partial<FileToolNames> | undefined =>
  (undo as { fileTools?: Partial<FileToolNames> } | undefined)?.fileTools

/** Which thing a file is: the same path of another workspace is another. */
const thingKey = (vfs: VirtualFileSystem, path: string): string => `${workspaceIdOf(vfs)}\n${path}`

/** What is in flight on one file. `journaled`: something of it is kept for a task's undo. */
interface Turn {
  done: Promise<void>
  journaled: boolean
}
const queues = new Map<string, Turn>()
const nothing = (): void => {}

/**
 * Changes of one path, one after the other - where one of them is kept for a task's undo (`undo`).
 * With none in flight, a change starts at once, as without the feature. By path, whichever the
 * workspace: one known by two identities still has one change at a time.
 */
export const inFileTurn = <T>(path: string, fn: () => Promise<T>, undo?: unknown): Promise<T> => {
  let key: string
  try {
    key = normalizePath(path)
  } catch {
    return fn() // the file system refuses the path itself
  }
  const prev = queues.get(key)
  const journaled = !!undo || !!prev?.journaled
  const next = prev && journaled ? prev.done.then(fn) : fn()
  const done = next.then(nothing, nothing)
  const turn: Turn = {
    done: prev ? Promise.all([prev.done, done]).then(nothing) : done,
    journaled,
  }
  queues.set(key, turn)
  void turn.done.then(() => {
    if (queues.get(key) === turn) queues.delete(key)
  })
  return next
}

/**
 * A version that was put back has a new time: by that time and the path, the times it had before.
 * By path, not by workspace: one workspace may be known by two identities, and the text is compared
 * through the change's own file system whatever this says.
 */
const putBack = new Map<string, Set<number>>()
const versionOf = (file: VirtualFile): string => `${file.updatedAt}\n${file.path}`

const wasWrittenAt = (file: VirtualFile, at: number): boolean =>
  file.updatedAt === at || !!putBack.get(versionOf(file))?.has(at)

const restore = async (vfs: VirtualFileSystem, path: string, file: VirtualFile): Promise<void> => {
  await vfs.write(path, file.content, { mimeType: file.mimeType, encoding: file.encoding })
  const now = await vfs.read(path).catch(() => undefined)
  if (!now) return
  const key = versionOf(now)
  const was = [...(putBack.get(versionOf(file)) ?? []), file.updatedAt]
  putBack.set(key, new Set([...(putBack.get(key) ?? []), ...was]))
}

const sameFile = (a: VirtualFile, b: VirtualFile): boolean =>
  a.content === b.content && a.encoding === b.encoding && a.mimeType === b.mimeType

/** One change of a file, or several with nothing written between them. */
interface FileChange {
  before: VirtualFile | undefined
  /** The text the file holds afterwards; absent: it is deleted. */
  body: string | undefined
  /** When it was written. Unknown (the write failed, or was not seen): never taken for ours. */
  writtenAt: () => number | undefined
}

const fileChanges = new WeakMap<UndoableChange, FileChange>()

/**
 * The way back of `change`. `read`: the file as it was just before it, which tells whether it goes
 * on from an earlier change of the task. One joined already (`joinable` false) is not joined again
 * and holds no version besides its own two.
 */
const wayBack = (
  vfs: VirtualFileSystem,
  path: string,
  read: VirtualFile | undefined,
  { before, body, writtenAt }: FileChange,
  names: FileToolNames,
  joinable = true,
): UndoableChange => {
  const back = async (): Promise<UndoOutcome> => {
    const now = await vfs.read(path)
    if (!now) {
      if (body !== undefined) return before ? 'changed' : 'already'
      if (!before) return 'already'
      await restore(vfs, path, before)
      return 'undone'
    }
    const at = writtenAt()
    const ours =
      body !== undefined && textContentOf(now) === body && at !== undefined && wasWrittenAt(now, at)
    if (!ours) return before && sameFile(now, before) ? 'already' : 'changed'
    if (before) await restore(vfs, path, before)
    else await vfs.delete(path)
    return 'undone'
  }
  // A file that was not there is deleted again: that takes what the delete tool takes.
  const inverse = before ? names.write : body !== undefined ? names.delete : undefined
  const change: UndoableChange = {
    kind: 'file',
    name: path,
    key: thingKey(vfs, path),
    size: (before?.content.length ?? 0) + (body?.length ?? 0),
    ...(inverse ? { inverse } : {}),
    undo: () => inFileTurn(path, back, true),
  }
  fileChanges.set(change, { before, body, writtenAt })
  if (joinable) {
    change.join = (earlier) => {
      const first = fileChanges.get(earlier)
      if (!first) return undefined
      // Nothing was written between: the file is exactly what the earlier change left.
      const at = first.writtenAt()
      const between =
        first.body === undefined
          ? read !== undefined
          : !read ||
            textContentOf(read) !== first.body ||
            at === undefined ||
            !wasWrittenAt(read, at)
      return between
        ? undefined
        : wayBack(vfs, path, undefined, { before: first.before, body, writtenAt }, names, false)
    }
  }
  return change
}

/**
 * What came of a change that failed, by the file as it is now: nothing where it is plainly as it was,
 * the write where it plainly holds its text, else not known. A deletion that failed is never taken
 * as made: a file that is gone may be the person's own doing, and is not brought back.
 */
const cameOf = async (
  vfs: VirtualFileSystem,
  path: string,
  before: VirtualFile | undefined,
  body: string | undefined,
): Promise<{ came: UndoMade; at?: number }> => {
  try {
    const now = await vfs.read(path)
    const asItWas = before
      ? now !== undefined && sameFile(now, before) && wasWrittenAt(now, before.updatedAt)
      : !now
    if (asItWas) return { came: 'not-made' }
    return body !== undefined && now && textContentOf(now) === body
      ? { came: 'made', at: now.updatedAt }
      : { came: 'unknown' }
  } catch {
    return { came: 'unknown' }
  }
}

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
  names: FileToolNames,
  change: () => Promise<T>,
): Promise<T> => {
  if (!undo) return change()
  const path = normalizePath(rawPath)
  const read = await vfs.read(path).then(
    (file) => ({ file }),
    () => undefined,
  )
  // A deletion that found nothing to delete changed nothing.
  const came = (out: unknown): UndoMade =>
    body === undefined && out === false ? 'not-made' : 'made'
  if (!read) {
    const kept = undo.record({ kind: 'file', name: path, key: thingKey(vfs, path) }, told)
    const out = await change()
    kept.settle(came(out))
    return out
  }
  const before = read.file
  if (!before && body === undefined) return change()
  let writtenAt: number | undefined
  const kept = undo.record(
    wayBack(vfs, path, before, { before, body, writtenAt: () => writtenAt }, names),
    told,
  )
  let out: T
  try {
    out = await change()
  } catch (err) {
    const found = await cameOf(vfs, path, before, body)
    writtenAt = found.at
    kept.settle(found.came)
    throw err
  }
  if (body !== undefined) {
    const now = await vfs.read(path).catch(() => undefined)
    if (now && textContentOf(now) === body) writtenAt = now.updatedAt
  }
  kept.settle(came(out))
  return out
}

/** Can this write or deletion be undone, as the file is now? */
export const canUndoFile = async (
  vfs: VirtualFileSystem,
  input: unknown,
  room: UndoRoom,
  op: 'write' | 'delete',
  names: FileToolNames,
): Promise<boolean> => {
  const { path: raw, content, append } = (input ?? {}) as Record<string, unknown>
  if (typeof raw !== 'string') return false
  if (op === 'write' && typeof content !== 'string') return false
  let path: string
  try {
    path = normalizePath(raw)
  } catch {
    return false
  }
  const now = await vfs.read(path)
  const body =
    op === 'delete'
      ? undefined
      : append === true
        ? (now?.content ?? '') + (content as string)
        : (content as string)
  // The change as it would be recorded: its size and what it takes count with the earlier ones.
  const probe = wayBack(vfs, path, now, { before: now, body, writtenAt: () => undefined }, names)
  return room.fits(probe.size!, probe)
}
