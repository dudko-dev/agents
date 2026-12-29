/**
 * The files panel's tree: a workspace listing grouped by its folders (pure). A file's name and its
 * folders' are untrusted text: keys of a `Map` and words on screen, nothing else - `__proto__`, a
 * very long name, or one name both a file and a folder are plain names.
 */

/** What the tree reads of a file (the core's `VirtualFileInfo` has it). */
export interface FileTreeFile {
  readonly path: string
  readonly size: number
  readonly updatedAt: number
}

/** A folder: what is directly in it, and what everything under it adds up to. */
export interface FileFolderNode<F extends FileTreeFile = FileTreeFile> {
  /** Its segment (`''` for the root). */
  name: string
  /** Its path (`/reports/2026`; `''` for the root). */
  path: string
  /** The folders directly in it, by name. */
  folders: FileFolderNode<F>[]
  /** The files directly in it, in the listing's order. */
  files: F[]
  /** Every file under it, at any depth. */
  count: number
  /** Their bytes. */
  size: number
  /** The newest change under it. */
  updatedAt: number
}

const segments = (path: string): string[] => path.split('/').filter((s) => s !== '')

/** The root of the folders of a listing: its own `files` are the files at the top. */
export const fileTreeOf = <F extends FileTreeFile>(files: readonly F[]): FileFolderNode<F> => {
  const folder = (name: string, path: string): FileFolderNode<F> => ({
    name,
    path,
    folders: [],
    files: [],
    count: 0,
    size: 0,
    updatedAt: 0,
  })
  const root = folder('', '')
  const known = new Map<string, FileFolderNode<F>>()
  const add = (to: FileFolderNode<F>, file: F) => {
    to.count++
    to.size += file.size
    to.updatedAt = Math.max(to.updatedAt, file.updatedAt)
  }
  for (const file of files) {
    const parts = segments(file.path)
    let at = root
    add(at, file)
    for (let i = 0; i < parts.length - 1; i++) {
      const path = `${at.path}/${parts[i]}`
      let next = known.get(path)
      if (!next) {
        next = folder(parts[i]!, path)
        known.set(path, next)
        at.folders.push(next)
      }
      add(next, file)
      at = next
    }
    at.files.push(file)
  }
  const sort = (f: FileFolderNode<F>) => {
    f.folders.sort((a, b) => a.name.localeCompare(b.name))
    f.folders.forEach(sort)
  }
  sort(root)
  return root
}

/** The folders a path is in, the outermost first: `/a/b/c.txt` -> `/a`, `/a/b`. */
export const foldersOfPath = (path: string): string[] => {
  const parts = segments(path)
  return parts.slice(0, -1).map((_, i) => `/${parts.slice(0, i + 1).join('/')}`)
}

/** Up to this many files, every folder starts open. */
export const FEW_FILES = 12

/**
 * The folders open on a first look: all of them when there are at most `few` files, else the one
 * with the newest file in it and the folders above it.
 */
export const initialOpenFolders = <F extends FileTreeFile>(
  root: FileFolderNode<F>,
  few = FEW_FILES,
): Set<string> => {
  const open = new Set<string>()
  if (root.count <= few) {
    const all = (f: FileFolderNode<F>) =>
      f.folders.forEach((sub) => {
        open.add(sub.path)
        all(sub)
      })
    all(root)
    return open
  }
  let newest: F | undefined
  const find = (f: FileFolderNode<F>) => {
    if (f !== root)
      for (const file of f.files) if (!newest || file.updatedAt > newest.updatedAt) newest = file
    f.folders.forEach(find)
  }
  find(root)
  if (newest) for (const path of foldersOfPath(newest.path)) open.add(path)
  return open
}

/** How much of a name's end stays beside its extension when its middle is cut. */
const TAIL = 5
/** The beginning kept before the end is shortened for it: `IMG…`. */
const HEAD = 3

/** The characters as a person counts them: an emoji or a letter with its marks is one. */
const charsOf = (text: string): string[] => {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  return Segmenter
    ? Array.from(
        new Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
        (part) => part.segment,
      )
    : Array.from(text)
}

/**
 * A file's name in the room it has: the name itself when it fits, else its middle cut - the
 * longest beginning with "…" and the end that says what it is (the last few characters and the
 * extension): `IMG_2…231_n.jpeg`. A narrower room keeps a few letters of the beginning and less
 * of the end (`IMG…n.jpeg`); with none for that, "…" and as much of the end as fits. `measure` is
 * the width of a text as it is drawn.
 */
export const cutName = (name: string, width: number, measure: (text: string) => number): string => {
  if (measure(name) <= width) return name
  const chars = charsOf(name)
  const dot = chars.lastIndexOf('.')
  // An "extension" of a sentence's length is no extension.
  const stem = dot > 0 && chars.length - dot <= 10 ? dot : chars.length
  const join = (head: number, from: number) =>
    `${chars.slice(0, head).join('').trimEnd()}…${chars.slice(from).join('')}`
  /** The largest `n` in `low..high` for which `fits` holds (it holds for `low` and every smaller). */
  const most = (low: number, high: number, fits: (n: number) => boolean): number => {
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (fits(middle)) low = middle
      else high = middle - 1
    }
    return low
  }
  for (const head of [HEAD, 1]) {
    for (let keep = TAIL; keep >= 1; keep--) {
      const from = Math.max(0, stem - keep)
      // (Something is cut between them.)
      if (from <= head || measure(join(head, from)) > width) continue
      return join(
        most(head, from - 1, (n) => measure(join(n, from)) <= width),
        from,
      )
    }
  }
  const end = most(1, chars.length - 1, (n) => measure(`…${chars.slice(-n).join('')}`) <= width)
  return `…${chars.slice(chars.length - end).join('')}`
}
