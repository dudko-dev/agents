// The code index of a workspace: its files chunked by symbol (`chunk.ts`), each chunk embedded by
// the embedding model the person configured, the vectors kept in the extension's storage
// (`store.ts`) and searched by meaning (`rank.ts`). No `vscode` here: the listing, the outline of a
// file and the embedder come in (`vscode-index.ts` in the extension, doubles in
// `tests/code-index.test.ts`).
//
// A SECURITY BOUNDARY: what is embedded is SENT to the embedding provider. A file is taken only
// when the listing gives it (`.gitignore`, `files.exclude`), the deny list and `skipReason` (deps,
// build output, generated, binary) let it through, AND the reading guard (`resolveWorkspacePath`:
// inside the folder by its real path - links resolved -, the deny list on the asked and the real
// path) does, it is a regular file under the size cap and not binary. A file that stops passing
// (a deny pattern added, a link re-pointed) is dropped at its next sync; the search tool checks
// every hit through the guard again (`semantic-tools.ts`).
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  createDenyList,
  displayPath,
  isInside,
  resolveWorkspacePath,
  type WorkspaceFolder,
} from '../tools/paths.ts'
import type { WorkspaceHost } from '../tools/workspace-tools.ts'
import { chunkFile, embeddingText, type Chunk, type OutlineSymbol } from './chunk.ts'
import { looksBinary, skipReason } from './filter.ts'
import { normalize, rankChunks, type Hit } from './rank.ts'
import { loadIndex, removeIndex, saveIndex, type IndexData, type IndexedFile } from './store.ts'

/** Texts → vectors (the AI SDK's `embedMany` in the extension; a fake in the tests). */
export interface Embedder {
  /** Which model: an index made by another is not reused. */
  id: string
  /** `purpose`: what is searched in (the code, the default) or for (a query) - e5 marks each. */
  embed(texts: string[], signal?: AbortSignal, purpose?: 'document' | 'query'): Promise<number[][]>
}

/** What the index needs of the workspace. */
export interface IndexSource extends Pick<WorkspaceHost, 'folders' | 'denyPatterns' | 'listFiles'> {
  /** The language server's outline of a file (its real path), or `undefined`. */
  outline?(realPath: string): Promise<OutlineSymbol[] | undefined>
}

export const INDEX_LIMITS = {
  maxFiles: 20_000,
  maxChunks: 100_000,
  /** Texts a request to the embedding provider carries. */
  batch: 64,
  /** Chunks waiting before they are sent. */
  flushAt: 256,
  /** How long one file's outline may take; after this many timeouts in a row, lines only. */
  outlineMs: 3000,
  outlineTimeouts: 3,
} as const

export interface IndexProgress {
  phase: 'scanning' | 'indexing' | 'ready'
  /** Files looked at / to look at in this pass. */
  done: number
  total: number
  /** In the index now. */
  files: number
  chunks: number
  /** The caps cut the index short. */
  capped?: boolean
}

export interface CodeIndexOptions {
  source: IndexSource
  embedder: Embedder
  /** Where it is saved (`indexDirOf`); without it, in memory only. */
  dir?: string
  /** The largest file indexed, in bytes. */
  maxFileBytes: number
  maxFiles?: number
  maxChunks?: number
  onProgress?: (p: IndexProgress) => void
}

export interface CodeIndex {
  /** The saved index of this workspace (made by the same embedder), if any. */
  load(): Promise<boolean>
  /** The whole workspace: new and changed files embedded, gone ones dropped. */
  build(signal?: AbortSignal): Promise<IndexProgress>
  /** Files changed / created / deleted (absolute paths; a deleted folder drops what is under it). */
  update(change: { changed?: string[]; deleted?: string[] }, signal?: AbortSignal): Promise<void>
  query(text: string, k: number, signal?: AbortSignal): Promise<Hit[]>
  /** Everything forgotten, the saved copy deleted. */
  clear(): Promise<void>
  stats(): { files: number; chunks: number }
  /** The paths in the index (tests). */
  paths(): string[]
}

interface Pending {
  display: string
  hash: string
  size: number
  chunks: Chunk[]
  texts: string[]
}

export const createCodeIndex = (o: CodeIndexOptions): CodeIndex => {
  const maxFiles = o.maxFiles ?? INDEX_LIMITS.maxFiles
  const maxChunks = o.maxChunks ?? INDEX_LIMITS.maxChunks
  let data: IndexData = { embedder: o.embedder.id, dims: 0, files: new Map() }
  let chunkCount = 0
  let capped = false
  // One thing at a time: a build, an update, a clear.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => {})
    return next
  }
  const recount = () => {
    chunkCount = 0
    for (const f of data.files.values()) chunkCount += f.chunks.length
  }
  const set = (display: string, f: IndexedFile) => {
    chunkCount += f.chunks.length - (data.files.get(display)?.chunks.length ?? 0)
    data.files.set(display, f)
  }
  const drop = (display: string): IndexedFile | undefined => {
    const f = data.files.get(display)
    if (f) {
      data.files.delete(display)
      chunkCount -= f.chunks.length
    }
    return f
  }

  /** An absolute path → the path the model names (no guard: a key into the index). */
  const displayOf = (fsPath: string): string | undefined => {
    const folders = o.source.folders()
    const folder = folders
      .filter((f) => isInside(f.path, fsPath))
      .sort((a, b) => b.path.length - a.path.length)[0]
    if (!folder) return undefined
    const rel = path.relative(folder.path, fsPath).split(path.sep).join('/')
    return rel ? displayPath(folders, folder, rel) : undefined
  }

  /** Whether the listing (with its ignore rules) gives this one file. */
  const listed = async (display: string, signal?: AbortSignal): Promise<boolean> => {
    const folders = o.source.folders()
    const segments = display.split('/')
    const folder = folders.length > 1 ? folders.find((f) => f.name === segments[0]) : folders[0]
    if (!folder) return false
    const rel = (folders.length > 1 ? segments.slice(1) : segments).join('/')
    const deny = createDenyList(o.source.denyPatterns())
    if (!rel || skipReason(rel, deny)) return false
    try {
      const out = await o.source.listFiles(folder, {
        // Anchored at the folder (`/`), its special characters escaped: this file only.
        glob: `/${rel.replace(/[*?[\]{}!\\]/g, '\\$&')}`,
        max: 2,
        ...(signal ? { signal } : {}),
        accept: (r) => !skipReason(r, deny),
      })
      return out.files.includes(rel)
    } catch {
      return false
    }
  }

  let outlineTimeouts = 0
  const outlineOf = async (real: string): Promise<OutlineSymbol[] | undefined> => {
    if (!o.source.outline || outlineTimeouts >= INDEX_LIMITS.outlineTimeouts) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = Symbol('timeout')
    try {
      const r = await Promise.race([
        o.source.outline(real),
        new Promise<typeof timedOut>((resolve) => {
          timer = setTimeout(() => resolve(timedOut), INDEX_LIMITS.outlineMs)
        }),
      ])
      if (r === timedOut) {
        outlineTimeouts += 1
        return undefined
      }
      outlineTimeouts = 0
      return r
    } catch {
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * One file → its chunks, waiting to be embedded; or reused (unchanged, or the same bytes as a
   * file just gone - a rename); or dropped (refused by a guard, gone, too large, binary).
   */
  const prepare = async (
    display: string,
    pool: Map<string, IndexedFile>,
  ): Promise<Pending | undefined> => {
    const folders = o.source.folders()
    const deny = createDenyList(o.source.denyPatterns())
    let real: string
    let relative: string
    try {
      const r = await resolveWorkspacePath(folders, display, deny)
      real = r.real
      relative = r.relative
    } catch {
      drop(display)
      return undefined
    }
    if (skipReason(relative, deny)) {
      drop(display)
      return undefined
    }
    let bytes: Buffer
    try {
      const info = await stat(real)
      if (!info.isFile() || info.size > o.maxFileBytes) {
        drop(display)
        return undefined
      }
      bytes = await readFile(real)
    } catch {
      drop(display)
      return undefined
    }
    if (bytes.length > o.maxFileBytes || looksBinary(bytes)) {
      drop(display)
      return undefined
    }
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (data.files.get(display)?.hash === hash) return undefined
    const same = pool.get(hash)
    if (same) {
      set(display, same)
      return undefined
    }
    const chunks = chunkFile(bytes.toString('utf8'), await outlineOf(real))
    if (chunkCount - (data.files.get(display)?.chunks.length ?? 0) + chunks.length > maxChunks) {
      capped = true
      drop(display)
      return undefined
    }
    return {
      display,
      hash,
      size: bytes.length,
      chunks,
      texts: chunks.map((c) => embeddingText(display, c)),
    }
  }

  /** Embed what waits, in batches; each file goes in once all its chunks have vectors. */
  const flush = async (pending: Pending[], signal?: AbortSignal): Promise<void> => {
    const texts = pending.flatMap((p) => p.texts)
    const vectors: Float32Array[] = []
    for (let i = 0; i < texts.length; i += INDEX_LIMITS.batch) {
      signal?.throwIfAborted()
      const batch = texts.slice(i, i + INDEX_LIMITS.batch)
      const out = await o.embedder.embed(batch, signal)
      if (!Array.isArray(out) || out.length !== batch.length) {
        throw new Error('the embedding model answered with the wrong number of vectors')
      }
      for (const v of out) {
        if (!data.dims) data.dims = v.length
        if (v.length !== data.dims || v.length === 0) {
          throw new Error('the embedding model answered vectors of another size')
        }
        vectors.push(normalize(v))
      }
    }
    let at = 0
    for (const p of pending) {
      set(p.display, {
        hash: p.hash,
        size: p.size,
        chunks: p.chunks.map((c) => ({
          startLine: c.startLine,
          endLine: c.endLine,
          ...(c.symbol ? { symbol: c.symbol } : {}),
          ...(c.kind ? { kind: c.kind } : {}),
          vector: vectors[at++]!,
        })),
      })
    }
    pending.length = 0
  }

  const save = async () => {
    if (o.dir) await saveIndex(o.dir, data)
  }

  const progress = (p: Omit<IndexProgress, 'files' | 'chunks' | 'capped'>): IndexProgress => {
    const full: IndexProgress = {
      ...p,
      files: data.files.size,
      chunks: chunkCount,
      ...(capped ? { capped: true } : {}),
    }
    o.onProgress?.(full)
    return full
  }

  /** Sync these files: embed what changed, flushing as chunks pile up. */
  const syncAll = async (
    displays: string[],
    pool: Map<string, IndexedFile>,
    signal: AbortSignal | undefined,
    report: boolean,
  ): Promise<void> => {
    const pending: Pending[] = []
    let waiting = 0
    let done = 0
    let lastReport = 0
    try {
      for (const d of displays) {
        signal?.throwIfAborted()
        const p = await prepare(d, pool)
        if (p) {
          pending.push(p)
          waiting += p.texts.length
        }
        done += 1
        if (waiting >= INDEX_LIMITS.flushAt) {
          await flush(pending, signal)
          waiting = 0
        }
        if (report && (done - lastReport >= 25 || done === displays.length)) {
          lastReport = done
          progress({ phase: 'indexing', done, total: displays.length })
        }
      }
      await flush(pending, signal)
    } finally {
      // What was embedded is kept, even when a request failed or the build was stopped.
      await save().catch(() => {})
    }
  }

  return {
    load: () =>
      serial(async () => {
        if (!o.dir) return false
        const loaded = await loadIndex(o.dir, o.embedder.id)
        if (!loaded) return false
        data = loaded
        recount()
        return true
      }),
    build: (signal) =>
      serial(async () => {
        outlineTimeouts = 0
        capped = false
        progress({ phase: 'scanning', done: 0, total: 0 })
        const folders: readonly WorkspaceFolder[] = o.source.folders()
        const deny = createDenyList(o.source.denyPatterns())
        const listed: string[] = []
        for (const folder of folders) {
          const left = maxFiles - listed.length
          if (left <= 0) {
            capped = true
            break
          }
          const out = await o.source.listFiles(folder, {
            max: left,
            ...(signal ? { signal } : {}),
            accept: (rel) => !skipReason(rel, deny),
          })
          if (out.truncated) capped = true
          listed.push(...out.files.map((f) => displayPath(folders, folder, f)))
        }
        // Files no longer listed (deleted, now ignored or denied) leave; their vectors may serve
        // a file with the same bytes (a move).
        const keep = new Set(listed)
        const pool = new Map<string, IndexedFile>()
        for (const [p, f] of [...data.files]) {
          pool.set(f.hash, f)
          if (!keep.has(p)) drop(p)
        }
        await syncAll(listed, pool, signal, true)
        return progress({ phase: 'ready', done: listed.length, total: listed.length })
      }),
    update: (change, signal) =>
      serial(async () => {
        const pool = new Map<string, IndexedFile>()
        let dirty = false
        for (const fsPath of change.deleted ?? []) {
          const d = displayOf(fsPath)
          if (!d) continue
          for (const p of [...data.files.keys()]) {
            if (p === d || p.startsWith(`${d}/`)) {
              const f = drop(p)
              if (f) pool.set(f.hash, f)
              dirty = true
            }
          }
        }
        const displays: string[] = []
        for (const d of new Set(
          (change.changed ?? []).map(displayOf).filter((x): x is string => x !== undefined),
        )) {
          // A file not in the index yet comes in only if the listing gives it (`.gitignore`,
          // `files.exclude`), as in a build.
          if (data.files.has(d) || (await listed(d, signal))) displays.push(d)
        }
        if (displays.length) await syncAll(displays, pool, signal, false)
        else if (dirty) await save()
        progress({ phase: 'ready', done: displays.length, total: displays.length })
      }),
    query: async (text, k, signal) => {
      if (data.files.size === 0) return []
      const [v] = await o.embedder.embed([text], signal, 'query')
      if (!v || v.length !== data.dims) return []
      return rankChunks(data.files, normalize(v), text, k)
    },
    clear: () =>
      serial(async () => {
        data = { embedder: o.embedder.id, dims: 0, files: new Map() }
        chunkCount = 0
        capped = false
        if (o.dir) await removeIndex(o.dir)
      }),
    stats: () => ({ files: data.files.size, chunks: chunkCount }),
    paths: () => [...data.files.keys()].sort(),
  }
}
