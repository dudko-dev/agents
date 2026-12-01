// Where the agent's tools may look: inside the workspace folders, never outside, never a file of
// the deny list. A SECURITY BOUNDARY - every guard below has a test in `tests/paths.test.ts` with
// a mutation check (the README's "Guards" lists them).
//
// A path from the model is workspace-relative (`src/a.ts`; with several folders, the folder's name
// first: `web/src/a.ts`). Refused before the disk is touched: empty, too long, NUL, absolute
// (`/x`, `C:\x`, `\\server\x`, `~`), a URI, any `..` segment (even one that would stay inside).
// Then the REAL path (symlinks resolved, `fs.realpath`) must be the folder's real path or under it:
// a link that leads out is refused. And neither the path asked for nor the real one may match the
// deny list (`.env*`, `*.pem`, `*.key`, `id_*` by default): a link named `notes.txt` that points at
// `.env` is refused too.
import { realpath } from 'node:fs/promises'
import path from 'node:path'

export interface WorkspaceFolder {
  /** The folder's name (VS Code's `WorkspaceFolder.name`): the first segment when there are several. */
  name: string
  /** Its absolute path on disk. */
  path: string
}

export const PATH_MAX_CHARS = 1024

/** A refusal the model reads (no stack, no absolute path of the machine). */
export class PathRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathRefusedError'
  }
}

const isAbsoluteAnywhere = (p: string): boolean =>
  p.startsWith('/') ||
  p.startsWith('\\') ||
  /^[A-Za-z]:/.test(p) ||
  p.startsWith('~') ||
  /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(p)

/**
 * The segments of a workspace-relative path (`/` or `\` separated, `.` and empty segments
 * dropped), or a refusal.
 */
export const relativeSegments = (input: unknown): string[] => {
  if (typeof input !== 'string') throw new PathRefusedError('the path must be a string')
  const p = input.trim()
  if (!p) throw new PathRefusedError('the path is empty')
  if (p.length > PATH_MAX_CHARS) throw new PathRefusedError('the path is too long')
  if (p.includes('\0')) throw new PathRefusedError('the path contains a NUL character')
  if (isAbsoluteAnywhere(p)) {
    throw new PathRefusedError(
      'absolute paths are refused: give a path relative to the workspace folder',
    )
  }
  const segments = p.split(/[\\/]+/).filter((s) => s !== '' && s !== '.')
  if (segments.some((s) => s === '..')) {
    throw new PathRefusedError('".." is refused: give a path inside the workspace folder')
  }
  return segments
}

// ── the deny list ──────────────────────────────────────────────────────────────────────────────

/** A glob (`*`, `?`, `**`, `{a,b}`) as a regular expression over a whole name / path. */
export const globToRegExp = (glob: string): RegExp => {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]!
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches any number of folders, `**` anything.
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else if (c === '{') {
      const close = glob.indexOf('}', i)
      if (close < 0) out += '\\{'
      else {
        out += `(?:${glob
          .slice(i + 1, close)
          .split(',')
          .map((part) => part.replace(/[.+^${}()|[\]\\*?]/g, '\\$&'))
          .join('|')})`
        i = close
      }
    } else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`, 'i')
}

export interface DenyList {
  /** Whether a folder-relative path (`/`-separated) is denied. */
  denies(relative: string): boolean
}

/**
 * The deny list: a pattern without `/` is matched against EVERY segment of the path (a file or a
 * folder of that name anywhere - `secrets.key/notes.txt` is denied too), one with `/` against the
 * whole folder-relative path. Case-insensitive (a file system may be). Blank patterns are skipped.
 */
export const createDenyList = (patterns: readonly unknown[]): DenyList => {
  const names: RegExp[] = []
  const paths: RegExp[] = []
  for (const raw of patterns) {
    if (typeof raw !== 'string') continue
    const p = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (!p) continue
    if (p.includes('/')) paths.push(globToRegExp(p.replace(/^\/+/, '')))
    else names.push(globToRegExp(p))
  }
  return {
    denies: (relative) => {
      const rel = relative.replace(/\\/g, '/').replace(/^\/+/, '')
      const segments = rel.split('/').filter(Boolean)
      if (segments.some((s) => names.some((re) => re.test(s)))) return true
      return paths.some((re) => re.test(rel))
    },
  }
}

/** The default deny list (also the setting's default). */
export const DEFAULT_DENY = ['.env*', '*.pem', '*.key', 'id_*'] as const

// ── resolution ────────────────────────────────────────────────────────────────────────────────

export interface ResolvedPath {
  folder: WorkspaceFolder
  /** `/`-separated, relative to the folder. */
  relative: string
  /** The path as the model should name it (with the folder's name when there are several). */
  display: string
  /** The real absolute path (symlinks resolved). */
  real: string
}

/** Which folder a path names, and the rest of it. */
export const pickFolder = (
  folders: readonly WorkspaceFolder[],
  segments: string[],
): { folder: WorkspaceFolder; rest: string[] } => {
  if (folders.length === 0) throw new PathRefusedError('no folder is open in the workspace')
  if (folders.length === 1) return { folder: folders[0]!, rest: segments }
  const named = folders.find((f) => f.name === segments[0])
  if (!named) {
    throw new PathRefusedError(
      `start the path with a workspace folder's name: ${folders.map((f) => f.name).join(', ')}`,
    )
  }
  return { folder: named, rest: segments.slice(1) }
}

/** Whether `child` is `parent` or inside it (both absolute and normalized). */
export const isInside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * A model's path → the real file inside a workspace folder, or a {@link PathRefusedError}. The
 * file must exist (its real path is read). `allowFolderRoot`: the folder itself is an answer
 * (listing), else it is refused (reading).
 */
export const resolveWorkspacePath = async (
  folders: readonly WorkspaceFolder[],
  input: unknown,
  deny: DenyList,
  opts: { allowFolderRoot?: boolean } = {},
): Promise<ResolvedPath> => {
  const segments = relativeSegments(input)
  const { folder, rest } = pickFolder(folders, segments)
  const relative = rest.join('/')
  if (!relative && !opts.allowFolderRoot) throw new PathRefusedError('name a file, not a folder')
  if (relative && deny.denies(relative)) {
    throw new PathRefusedError(`"${relative}" is on the deny list: it is never sent to a model`)
  }
  let realRoot: string
  let real: string
  try {
    realRoot = await realpath(folder.path)
  } catch {
    throw new PathRefusedError('the workspace folder cannot be read')
  }
  try {
    real = await realpath(path.join(folder.path, ...rest))
  } catch {
    throw new PathRefusedError(`"${segments.join('/')}" does not exist`)
  }
  if (!isInside(realRoot, real)) {
    throw new PathRefusedError(`"${segments.join('/')}" leads outside the workspace folder`)
  }
  const realRelative = path.relative(realRoot, real).split(path.sep).join('/')
  if (realRelative && deny.denies(realRelative)) {
    throw new PathRefusedError(`"${segments.join('/')}" leads to a file on the deny list`)
  }
  const display = folders.length > 1 ? [folder.name, ...rest].join('/') : relative
  return { folder, relative, display, real }
}

/** A path for the model: folder-relative, with the folder's name first when there are several. */
export const displayPath = (
  folders: readonly WorkspaceFolder[],
  folder: WorkspaceFolder,
  relative: string,
): string => (folders.length > 1 ? `${folder.name}/${relative}` : relative)
