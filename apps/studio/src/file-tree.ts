// The workspace's files as a tree, and what each one is shown as - pure (tests/file-tree.test.ts).
// The Files panel draws the tree, the Files view previews a file by its kind, and "Preview site"
// opens the site's entry page in the live preview (SitePreview.tsx).

export interface FileEntry {
  /** Absolute, `/` separated (`/site/index.html`). */
  path: string
  size: number
  mimeType: string
  updatedAt: number
}

export interface FileTreeDir {
  kind: 'dir'
  /** The folder's own name ('' for the root). */
  name: string
  /** With a trailing slash (`/site/`; `/` for the root). */
  path: string
  dirs: FileTreeDir[]
  files: FileEntry[]
  /** Files below it, all levels. */
  count: number
  size: number
}

/** The files as folders: folders first, then files, each by name. */
export const buildFileTree = (files: readonly FileEntry[]): FileTreeDir => {
  const root: FileTreeDir = {
    kind: 'dir',
    name: '',
    path: '/',
    dirs: [],
    files: [],
    count: 0,
    size: 0,
  }
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean)
    if (!parts.length) continue
    let dir = root
    dir.count += 1
    dir.size += f.size
    for (const name of parts.slice(0, -1)) {
      let next = dir.dirs.find((d) => d.name === name)
      if (!next) {
        next = {
          kind: 'dir',
          name,
          path: `${dir.path}${name}/`,
          dirs: [],
          files: [],
          count: 0,
          size: 0,
        }
        dir.dirs.push(next)
      }
      dir = next
      dir.count += 1
      dir.size += f.size
    }
    dir.files.push(f)
  }
  const sort = (d: FileTreeDir) => {
    d.dirs.sort((a, b) => a.name.localeCompare(b.name))
    d.files.sort((a, b) => a.path.localeCompare(b.path))
    d.dirs.forEach(sort)
  }
  sort(root)
  return root
}

const ENTRY = /(^|\/)index\.html?$/i

/** Is it a site's entry page (an `index.html`)? */
export const isEntryPage = (path: string): boolean => ENTRY.test(path)

/**
 * The entry pages among the paths, the one a "Preview site" opens first: `/site/index.html`, then
 * the shallowest, then by name.
 */
export const entryPagesOf = (paths: readonly string[]): string[] =>
  paths.filter(isEntryPage).sort((a, b) => {
    const site = (p: string) => (/^\/site\/index\.html?$/i.test(p) ? 0 : 1)
    const depth = (p: string) => p.split('/').length
    return site(a) - site(b) || depth(a) - depth(b) || a.localeCompare(b)
  })

export type FileViewKind = 'page' | 'image' | 'markdown' | 'text' | 'binary'

const TEXT_EXT = new Set([
  'txt',
  'css',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'json',
  'csv',
  'tsv',
  'xml',
  'svg',
  'yaml',
  'yml',
  'toml',
  'ini',
  'sh',
  'py',
  'sql',
  'log',
  'env',
  'gitignore',
])

/** How a file is shown: a page (live preview), a picture, Markdown, text, or nothing (download). */
export const fileViewKindOf = (path: string, mimeType = ''): FileViewKind => {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  if (ext === 'html' || ext === 'htm') return 'page'
  // SVG is source (it can carry script): shown as text, never as a picture.
  if (ext === 'svg') return 'text'
  if (/^image\/(png|jpeg|gif|webp|avif)$/.test(mimeType) || /^(png|jpe?g|gif|webp|avif)$/.test(ext))
    return 'image'
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (TEXT_EXT.has(ext) || mimeType.startsWith('text/') || mimeType === 'application/json')
    return 'text'
  return 'binary'
}

/** 1234 → "1.2 KB". */
export const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** The name of a .zip of a folder (`/site/` → `site.zip`; the root → `workspace.zip`). */
export const zipNameOf = (folder: string, suffix = ''): string =>
  `${folder.split('/').filter(Boolean).pop() ?? 'workspace'}${suffix}.zip`
