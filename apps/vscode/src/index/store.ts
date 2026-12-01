// The code index on disk, in the extension's global storage (never the workspace): one folder per
// workspace (named by a hash of its folders' paths), `index.json` (the files, their hashes and
// their chunks' places - NO code text) and `vectors.f32` (the vectors, one after another). Written
// to a temporary file and renamed, so a crash leaves the old index. An index made by another
// embedding model (`embedder`) or format is not loaded - it is rebuilt.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const INDEX_FORMAT = 1

export interface IndexedChunk {
  startLine: number
  endLine: number
  symbol?: string
  kind?: string
  /** Normalized (length 1): the cosine is the dot product. */
  vector: Float32Array
}
export interface IndexedFile {
  /** sha256 of the file's bytes. */
  hash: string
  size: number
  chunks: IndexedChunk[]
}
export interface IndexData {
  /** The embedding model that made the vectors (`provider:model:baseURL`). */
  embedder: string
  dims: number
  /** By the path the model names (workspace-relative, the folder's name first with several). */
  files: Map<string, IndexedFile>
}

/** The folder of a workspace's index, under the extension's storage. */
export const indexDirOf = (storageRoot: string, folders: readonly { path: string }[]): string =>
  path.join(
    storageRoot,
    createHash('sha256')
      .update(folders.map((f) => f.path).join('\n'))
      .digest('hex')
      .slice(0, 24),
  )

interface ChunkJson {
  s: number
  e: number
  y?: string
  k?: string
  /** The vector's index in `vectors.f32`. */
  v: number
}
interface IndexJson {
  format: number
  embedder: string
  dims: number
  files: Record<string, { hash: string; size: number; chunks: ChunkJson[] }>
}

export const saveIndex = async (dir: string, data: IndexData): Promise<void> => {
  await mkdir(dir, { recursive: true })
  let count = 0
  for (const f of data.files.values()) count += f.chunks.length
  const vectors = new Float32Array(count * data.dims)
  const json: IndexJson = {
    format: INDEX_FORMAT,
    embedder: data.embedder,
    dims: data.dims,
    files: {},
  }
  let i = 0
  for (const [p, f] of data.files) {
    json.files[p] = {
      hash: f.hash,
      size: f.size,
      chunks: f.chunks.map((c) => {
        vectors.set(c.vector.subarray(0, data.dims), i * data.dims)
        return {
          s: c.startLine,
          e: c.endLine,
          ...(c.symbol ? { y: c.symbol } : {}),
          ...(c.kind ? { k: c.kind } : {}),
          v: i++,
        }
      }),
    }
  }
  const tmp = `.tmp-${process.pid}-${Date.now()}`
  await writeFile(path.join(dir, `vectors.f32${tmp}`), Buffer.from(vectors.buffer))
  await writeFile(path.join(dir, `index.json${tmp}`), JSON.stringify(json))
  await rename(path.join(dir, `vectors.f32${tmp}`), path.join(dir, 'vectors.f32'))
  await rename(path.join(dir, `index.json${tmp}`), path.join(dir, 'index.json'))
}

/** The saved index, or `undefined` (none, unreadable, another embedder or format). */
export const loadIndex = async (dir: string, embedder: string): Promise<IndexData | undefined> => {
  try {
    const json = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8')) as IndexJson
    if (json.format !== INDEX_FORMAT || json.embedder !== embedder) return undefined
    const dims = Number(json.dims)
    if (!Number.isInteger(dims) || dims <= 0) return undefined
    const raw = await readFile(path.join(dir, 'vectors.f32'))
    const all = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4))
    const files = new Map<string, IndexedFile>()
    for (const [p, f] of Object.entries(json.files)) {
      const chunks: IndexedChunk[] = []
      for (const c of f.chunks) {
        const at = c.v * dims
        if (!Number.isInteger(c.v) || at < 0 || at + dims > all.length) return undefined
        chunks.push({
          startLine: c.s,
          endLine: c.e,
          ...(c.y ? { symbol: c.y } : {}),
          ...(c.k ? { kind: c.k } : {}),
          vector: all.slice(at, at + dims),
        })
      }
      files.set(p, { hash: String(f.hash), size: Number(f.size) || 0, chunks })
    }
    return { embedder, dims, files }
  } catch {
    return undefined
  }
}

export const removeIndex = async (dir: string): Promise<void> => {
  await rm(dir, { recursive: true, force: true })
}
