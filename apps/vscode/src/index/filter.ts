// Which files of the workspace the code index may take. On top of what the listing already leaves
// out (`.gitignore`, `files.exclude` / `search.exclude` - VS Code's ripgrep) and the reading guard
// (`paths.ts`: inside the folder, links resolved, never the deny list): dependency and build
// folders, generated files (minified, maps, lockfiles, generated code), binary files (by name, and
// by a NUL in their first bytes), files over the size cap. Pure - `tests/index-filter.test.ts`.
import type { DenyList } from '../tools/paths.ts'

/** Folders never indexed (any segment of the path). */
export const INDEX_SKIP_FOLDERS = [
  'node_modules',
  'bower_components',
  'jspm_packages',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  'target',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.gradle',
  '.idea',
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.tox',
  'Pods',
  '.dart_tool',
  '.vscode-test',
  '.terraform',
] as const

const SKIP_FOLDERS = new Set(INDEX_SKIP_FOLDERS.map((f) => f.toLowerCase()))

/** Generated or machine-made files. */
const GENERATED: RegExp[] = [
  /\.min\.(js|mjs|cjs|css)$/i,
  /\.(js|css)\.map$/i,
  /\.map$/i,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock|packages\.lock\.json)$/i,
  /\.(generated|gen|g)\.[a-z0-9]+$/i,
  /\.pb\.(go|cc|h)$/i,
  /_pb2(_grpc)?\.pyi?$/i,
  /\.snap$/i,
  /\.tsbuildinfo$/i,
]

/** Binary files by their extension (a NUL in the first bytes catches the rest). */
const BINARY = new Set(
  (
    'png jpg jpeg gif bmp ico icns webp avif tiff tif psd svgz heic ' +
    'mp3 mp4 m4a wav ogg oga flac aac webm mov avi mkv ' +
    'zip gz tgz bz2 xz 7z rar zst tar jar war ear apk aab ipa dmg iso ' +
    'exe dll so dylib a lib o obj class pyc pyo wasm node bin dat ' +
    'woff woff2 ttf otf eot ' +
    'pdf doc docx xls xlsx ppt pptx odt ods ' +
    'sqlite sqlite3 db mdb parquet avro arrow npy npz pkl h5 onnx pt safetensors ckpt ' +
    'keystore jks p12 pfx der crt cer'
  ).split(' '),
)

/** Bytes checked for a NUL (a binary file). */
export const BINARY_SNIFF = 8192

export type SkipReason = 'denied' | 'folder' | 'generated' | 'binary' | 'too-large'

/**
 * Why a folder-relative path (`/`-separated) is not indexed, or `undefined` when it may be. The
 * deny list first: a denied file is never read, so never sent to the embedding provider.
 */
export const skipReason = (relative: string, deny: DenyList): SkipReason | undefined => {
  const rel = relative.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || deny.denies(rel)) return 'denied'
  const segments = rel.split('/').filter(Boolean)
  if (segments.slice(0, -1).some((s) => SKIP_FOLDERS.has(s.toLowerCase()))) return 'folder'
  if (GENERATED.some((re) => re.test(rel))) return 'generated'
  const name = segments.at(-1) ?? ''
  const dot = name.lastIndexOf('.')
  if (dot > 0 && BINARY.has(name.slice(dot + 1).toLowerCase())) return 'binary'
  return undefined
}

/** Whether a file's first bytes say it is binary (a NUL). */
export const looksBinary = (bytes: Uint8Array): boolean =>
  bytes.subarray(0, BINARY_SNIFF).includes(0)
