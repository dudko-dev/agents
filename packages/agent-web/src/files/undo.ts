import {
  createTurns,
  type ToolUndo,
  type UndoableChange,
  type UndoMade,
  type UndoOutcome,
  type UndoRoom,
} from '../agent/task-undo-shared.js'
import {
  keptAt,
  normalizePath,
  textContentOf,
  workspaceOf,
  type VirtualFile,
  type VirtualFileSystem,
} from './vfs.js'

/**
 * The way back of a change of a workspace file (`task-undo-shared.ts` says what the rules are): the
 * file as it was is read before the change, in the file's turn, and put back only while the file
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
const thingKey = (vfs: VirtualFileSystem, path: string): string => `${workspaceOf(vfs).id}\n${path}`

/**
 * The turns of each file: by workspace and path, so nothing waits for another workspace, nor for the
 * same one under another identity - an undo judges the file as it finds it.
 */
const inTurn = createTurns()

/**
 * A change of a file in its turn (`createTurns`). `undo`: this one is kept for a task's undo.
 * `signal`: the call's - one stopped while it waited writes nothing.
 */
export const inFileTurn = <T>(
  vfs: VirtualFileSystem,
  path: string,
  fn: () => Promise<T>,
  undo?: unknown,
  signal?: AbortSignal,
): Promise<T> => {
  let key: string
  try {
    key = thingKey(vfs, normalizePath(path))
  } catch {
    return fn() // the file system refuses the path itself
  }
  return inTurn(key, fn, !!undo, signal)
}

/**
 * A version that was put back has a new time. By that time, the path of the record and what it holds
 * (`versionOf`): the times it had before. It only answers whether a text is exactly one an undo
 * wrote, so it is shared by all that keep the file in one place (`keptAt`), views that read other
 * records than their paths say included. Held only by their changes: it goes with the last of them
 * that a journal holds.
 */
class PutBack extends Map<string, Set<number>> {
  /** The place of the file it is of. */
  readonly of: string
  constructor(of: string) {
    super()
    this.of = of
  }
}
const putBacks = new Map<string, WeakRef<PutBack>>()
/** Made with the first of them: with undo off, nothing of it is there. */
let letGo: FinalizationRegistry<string> | undefined

const putBackOf = (key: string): PutBack => {
  let memory = putBacks.get(key)?.deref()
  if (memory) return memory
  memory = new PutBack(key)
  putBacks.set(key, new WeakRef(memory))
  letGo ??= new FinalizationRegistry((gone) => {
    if (!putBacks.get(gone)?.deref()) putBacks.delete(gone)
  })
  letGo.register(memory, key)
  return memory
}

/** A text's length and 64 bits of it: told apart, never kept. */
const printOf = (text: string): string => {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x9e3779b1)
    b = Math.imul(b ^ code, 0x5f356495)
    a ^= b >>> 15
    b ^= a >>> 13
  }
  return `${text.length}:${a >>> 0}:${b >>> 0}`
}

/** One version of a file: the record it is, what it holds and the time it was written (`at`). */
const versionOf = (file: VirtualFile, at = file.updatedAt): string =>
  `${at}\n${file.path}\n${file.encoding}\n${printOf(file.content)}`

/** The time a write says it wrote at, where the file system says one. */
const writtenTime = (out: unknown): number | undefined => {
  const at = (out as { updatedAt?: unknown } | null | undefined)?.updatedAt
  return typeof at === 'number' ? at : undefined
}

const wasWrittenAt = (file: VirtualFile, at: number, putBack: PutBack): boolean =>
  file.updatedAt === at || !!putBack.get(versionOf(file))?.has(at)

const restore = async (
  vfs: VirtualFileSystem,
  path: string,
  file: VirtualFile,
  putBack: PutBack,
): Promise<void> => {
  const out = await vfs.write(path, file.content, {
    mimeType: file.mimeType,
    encoding: file.encoding,
  })
  // The time of this very write: read back, another's of the same words could be taken for it.
  const at = writtenTime(out) ?? (await vfs.read(path).catch(() => undefined))?.updatedAt
  if (at === undefined) return
  const now = versionOf(file, at)
  const was = [...(putBack.get(versionOf(file)) ?? []), file.updatedAt]
  putBack.set(now, new Set([...(putBack.get(now) ?? []), ...was]))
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
  const key = thingKey(vfs, path)
  const putBack = putBackOf(keptAt(vfs, path) ?? key)
  const back = async (): Promise<UndoOutcome> => {
    const now = await vfs.read(path)
    if (!now) {
      if (body !== undefined) return before ? 'changed' : 'already'
      if (!before) return 'already'
      await restore(vfs, path, before, putBack)
      return 'undone'
    }
    const at = writtenAt()
    const ours =
      body !== undefined &&
      textContentOf(now) === body &&
      at !== undefined &&
      wasWrittenAt(now, at, putBack)
    if (!ours) return before && sameFile(now, before) ? 'already' : 'changed'
    if (before) await restore(vfs, path, before, putBack)
    else await vfs.delete(path)
    return 'undone'
  }
  // A file that was not there is deleted again: that takes what the delete tool takes.
  const inverse = before ? names.write : body !== undefined ? names.delete : undefined
  const change: UndoableChange = {
    kind: 'file',
    name: path,
    key,
    workspace: workspaceOf(vfs).at,
    size: (before?.content.length ?? 0) + (body?.length ?? 0),
    ...(inverse ? { inverse } : {}),
    undo: (gaveUp) => inTurn(key, back, true, gaveUp),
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
            !wasWrittenAt(read, at, putBack)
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
      ? now !== undefined && sameFile(now, before) && now.updatedAt === before.updatedAt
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
    const unread = {
      kind: 'file',
      name: path,
      key: thingKey(vfs, path),
      workspace: workspaceOf(vfs).at,
    } as const
    const kept = undo.record(unread, told)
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
    // A file that holds something else by now was overtaken: what the task wrote is not there.
    const now = await vfs.read(path).catch(() => undefined)
    // The time is the write's own where it says one: read back, another's of the same words could
    // be taken for it.
    if (now && textContentOf(now) === body) writtenAt = writtenTime(out) ?? now.updatedAt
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
