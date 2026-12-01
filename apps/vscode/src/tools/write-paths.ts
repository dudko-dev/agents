// Where the agent's WRITE tools may write: a SECURITY BOUNDARY, on top of `paths.ts`'s read guard
// (every guard here has a test in `tests/write-paths.test.ts` and a mutation check).
//
// A write target is workspace-relative and goes through the same checks as a read (absolute, `~`,
// URI, `..`, NUL, length, the folder name with several folders, the deny list on the name asked).
// Then, because the file may not exist yet:
// - the deepest EXISTING ancestor's real path must be inside the folder (a linked folder that
//   leads out is refused, as a link to a file is for a read);
// - an existing target must be a regular file, not a symbolic link (nothing is written THROUGH a
//   link), its real path inside the folder and off the deny list;
// - never the git directory (`.git` as any segment) nor the files that set the agent's own
//   permissions (`.claude/settings.json`, `.claude/settings.local.json`): the agent cannot widen
//   what it may do by writing them.
import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'
import {
  PathRefusedError,
  isInside,
  pickFolder,
  relativeSegments,
  type DenyList,
  type WorkspaceFolder,
} from './paths.ts'

/** Paths a write never touches, whatever the deny list says (folder-relative, lower-cased). */
export const isProtectedPath = (relative: string): boolean => {
  const segments = relative
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((s) => s.toLowerCase())
  if (segments.includes('.git')) return true
  const joined = segments.join('/')
  return /(^|\/)\.claude\/settings(\.local)?\.json$/.test(joined)
}

export interface WriteTarget {
  folder: WorkspaceFolder
  /** `/`-separated, relative to the folder. */
  relative: string
  /** As the model names it (with the folder's name when there are several). */
  display: string
  /** The absolute path written (the real folder + the relative path). */
  absolute: string
  /** Whether a file is there now. */
  exists: boolean
}

const refuseName = (relative: string, deny: DenyList): void => {
  if (deny.denies(relative)) {
    throw new PathRefusedError(`"${relative}" is on the deny list: the agent never writes it`)
  }
  if (isProtectedPath(relative)) {
    throw new PathRefusedError(
      `"${relative}" is protected: the agent never writes the git directory or the agent's own settings`,
    )
  }
}

/**
 * A model's path → where a write may go, or a {@link PathRefusedError}. `mustExist`: the file must
 * be there (edit, delete, a rename's source); `mustNotExist`: it must not (create, a rename's
 * target).
 */
export const resolveWritePath = async (
  folders: readonly WorkspaceFolder[],
  input: unknown,
  deny: DenyList,
  opts: { mustExist?: boolean; mustNotExist?: boolean } = {},
): Promise<WriteTarget> => {
  const segments = relativeSegments(input)
  const { folder, rest } = pickFolder(folders, segments)
  const relative = rest.join('/')
  if (!relative) throw new PathRefusedError('name a file, not a folder')
  refuseName(relative, deny)
  let realRoot: string
  try {
    realRoot = await realpath(folder.path)
  } catch {
    throw new PathRefusedError('the workspace folder cannot be read')
  }
  const absolute = path.join(realRoot, ...rest)
  const shown = segments.join('/')

  // The target itself.
  let exists = false
  try {
    const info = await lstat(absolute)
    exists = true
    if (info.isSymbolicLink()) {
      throw new PathRefusedError(
        `"${shown}" is a symbolic link: the agent does not write through links`,
      )
    }
    if (!info.isFile()) throw new PathRefusedError(`"${shown}" is not a file`)
  } catch (err) {
    if (err instanceof PathRefusedError) throw err
    exists = false
  }
  if (opts.mustExist && !exists) throw new PathRefusedError(`"${shown}" does not exist`)
  if (opts.mustNotExist && exists) throw new PathRefusedError(`"${shown}" already exists`)

  // The deepest existing ancestor (the target's real folder when it exists) must be inside.
  let probe = exists ? absolute : path.dirname(absolute)
  for (;;) {
    try {
      const real = await realpath(probe)
      if (!isInside(realRoot, real)) {
        throw new PathRefusedError(`"${shown}" leads outside the workspace folder`)
      }
      const realRelative = path.relative(realRoot, real).split(path.sep).join('/')
      if (realRelative) {
        if (exists && probe === absolute) refuseName(realRelative, deny)
        else if (deny.denies(realRelative) || isProtectedPath(realRelative)) {
          throw new PathRefusedError(`"${shown}" leads into a folder the agent never writes`)
        }
      }
      break
    } catch (err) {
      if (err instanceof PathRefusedError) throw err
      const up = path.dirname(probe)
      if (up === probe || !isInside(realRoot, up)) {
        throw new PathRefusedError(`"${shown}" leads outside the workspace folder`)
      }
      probe = up
    }
  }
  const display = folders.length > 1 ? [folder.name, ...rest].join('/') : relative
  return { folder, relative, display, absolute, exists }
}
