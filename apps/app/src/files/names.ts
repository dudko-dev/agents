import { FILE_LIMITS } from './limits.ts'

/**
 * Paths of the workspace, checked. The workspace is the core's virtual file system: a flat map
 * of absolute POSIX-like paths in IndexedDB, with nothing outside it to reach. These checks keep
 * a name that came from somewhere else - a file the user dropped, a path the model wrote, an
 * entry of an archive - from meaning anything but one file inside it.
 */
export class PathError extends Error {
  override readonly name = 'PathError'
}

// C0 controls, DEL, C1 controls, and the characters that reorder or hide text (bidi, zero width).
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

/**
 * A file's name as ONE path segment: the directories of a name that has them are dropped
 * (`../../etc/passwd` → `passwd`, `C:\Users\me\a.pdf` → `a.pdf`), characters outside letters,
 * digits, `.`, `_`, `-` become `_`, leading dots go (no hidden or `..` names), and the length is
 * bounded with the extension kept.
 */
export const safeFileName = (name: string, fallback = 'file'): string => {
  const last =
    String(name ?? '')
      .split(/[\\/]/)
      .pop() ?? ''
  const cleaned = last
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^[._]+/, '')
    .replace(/_+$/, '')
  if (!cleaned) return fallback
  if (cleaned.length <= FILE_LIMITS.maxNameChars) return cleaned
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : ''
  return cleaned.slice(0, FILE_LIMITS.maxNameChars - ext.length) + ext
}

/**
 * A path a tool was given (by the model), as a path of the workspace: absolute, `.` and empty
 * segments dropped, and REFUSED - not repaired - when it climbs out of the root with `..`,
 * carries a control or text-direction character, or is too long.
 */
export const workspacePath = (input: unknown): string => {
  if (typeof input !== 'string' || !input.trim()) throw new PathError('a file path is required')
  if (UNSAFE.test(input)) throw new PathError('the path has characters a file name cannot have')
  const parts: string[] = []
  for (const segment of input.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') throw new PathError(`the path "${input}" leaves the workspace`)
    parts.push(segment)
  }
  if (parts.length === 0) throw new PathError('a file path is required')
  const path = `/${parts.join('/')}`
  if (path.length > FILE_LIMITS.maxPathChars)
    throw new PathError(`the path is longer than ${FILE_LIMITS.maxPathChars} characters`)
  return path
}

/** The file next to `path` with another extension: `/a/report.pdf` + `.md` → `/a/report.md`. */
export const siblingPath = (path: string, extension: string): string => {
  const p = workspacePath(path)
  const slash = p.lastIndexOf('/')
  const name = p.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  return workspacePath(`${p.slice(0, slash)}/${stem}${extension}`)
}

/**
 * Where a tool writes what it made: the path the model asked for, or the source's sibling. Either
 * way a path of the workspace that ends in `extension` - a tool that makes an SVG writes a `.svg`
 * and nothing else, whatever name it was given.
 */
export const outputPath = (source: string, extension: string, asked?: unknown): string => {
  if (asked === undefined || asked === null || asked === '') return siblingPath(source, extension)
  const path = workspacePath(asked)
  if (!path.toLowerCase().endsWith(extension))
    throw new PathError(`the output file must end in ${extension}`)
  return path
}

/**
 * A name beside the ones taken: `report.pdf` → `report-2.pdf`, `report-3.pdf`, … - the extension
 * kept, the whole within the name cap (the stem gives way). `taken` says whether a candidate is
 * in use; the first that is not is returned (the name itself, when it is free).
 */
export const freeName = (name: string, taken: (candidate: string) => boolean): string => {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : ''
  const stem = ext ? name.slice(0, dot) : name
  for (let n = 2; n < 10_000; n++) {
    const suffix = `-${n}${ext}`
    const candidate = stem.slice(0, Math.max(1, FILE_LIMITS.maxNameChars - suffix.length)) + suffix
    if (!taken(candidate)) return candidate
  }
  throw new PathError(`no free name beside ${name}`)
}

/** Whether two names are one to a file system that ignores case (Windows, macOS). */
export const sameNameIgnoringCase = (a: string, b: string): boolean =>
  a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
