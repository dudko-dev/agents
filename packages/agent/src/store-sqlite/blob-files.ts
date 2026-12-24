// The bytes of blobs, as files beside the database: one directory per blob, one file per part.
//
//   <root>/o-<owner hash>/<sha256[0..2]>/<sha256>/<index>.part
//
// The layout is the Dart backend's, so the two read each other's bytes. A part is written to a
// temporary name, flushed, and renamed, so a part file is whole or absent; then its directory is
// flushed too (and the parent of every directory the write created), so the NAME survives a power
// loss as well as the bytes. The `blobs` and `blob_refs` tables decide what exists; a directory with
// no `blobs` row is an orphan and the collector removes it. A complete blob whose files are not what
// its row says is not `intact`: the store answers `blob_missing` for it and a new upload heals it.
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
  type Dirent,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { ErrorCode, StorageError } from './ports.ts'

const PART = /^(0|[1-9][0-9]{0,15})\.part$/
const TEMP = /^[0-9]+\.tmp-[0-9]+$/
const SHA = /^[0-9a-f]{64}$/

const code = (e: unknown): string | undefined => (e as { code?: string })?.code

// Flushes a directory's entries to disk. Windows cannot open a directory for it, and has its own
// order of metadata writes.
const syncDirectory = (path: string): void => {
  if (process.platform === 'win32') return
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY)
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

const entries = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    if (code(e) === 'ENOENT') return []
    throw e
  }
}

/** What a test can see or break between two steps on the files. */
export interface BlobFileHooks {
  syncDir: (path: string) => void
  beforeRead?: (part: string) => void
  beforeRename?: (temp: string, part: string) => void
  beforeDelete?: (owner: string, sha: string) => void
}

/** The name of an owner's directory: a hash, so any owner id is a legal file name everywhere. */
export const ownerDirName = (owner: string): string =>
  `o-${createHash('sha256').update(owner, 'utf8').digest('hex').slice(0, 32)}`

export class BlobFiles {
  readonly root: string
  readonly hooks: BlobFileHooks = { syncDir: syncDirectory }

  constructor(root: string) {
    this.root = root
  }

  #owner(owner: string): string {
    return join(this.root, ownerDirName(owner))
  }

  dirOf(owner: string, sha: string): string {
    // A name of anything else would be a path of the caller's choosing.
    if (!SHA.test(sha)) {
      throw new StorageError(ErrorCode.invalidArgument, `not a sha256 name: ${sha.slice(0, 80)}`)
    }
    return join(this.#owner(owner), sha.slice(0, 2), sha)
  }

  #part(owner: string, sha: string, index: number): string {
    return join(this.dirOf(owner, sha), `${index}.part`)
  }

  /** The indexes of the parts that are there, in order. */
  partIndexes(owner: string, sha: string): number[] {
    return entries(this.dirOf(owner, sha))
      .filter((e) => e.isFile())
      .map((e) => PART.exec(e.name))
      .filter((m) => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b)
  }

  partLength(owner: string, sha: string, index: number): number {
    return statSync(this.#part(owner, sha, index)).size
  }

  /**
   * Whether the files of a complete blob are what its row says: parts numbered 0..n-1 with no gap,
   * together exactly `size` bytes. Only names and lengths are looked at: a part is written whole, so
   * a wrong length is a file that is gone or was cut, never a half write.
   */
  intact(owner: string, sha: string, size: number): boolean {
    try {
      const parts = this.partIndexes(owner, sha)
      let total = 0
      for (let i = 0; i < parts.length; i += 1) {
        if (parts[i] !== i) return false
        total += this.partLength(owner, sha, i)
      }
      return total === size
    } catch (e) {
      if (e instanceof StorageError) throw e
      return false
    }
  }

  readPart(owner: string, sha: string, index: number): Buffer {
    return readFileSync(this.#part(owner, sha, index))
  }

  /**
   * `[from, to)` of one part: what is there, which is less than asked if the file was cut since its
   * length was looked at (the caller checks it got what it asked for).
   */
  readRange(owner: string, sha: string, index: number, from: number, to: number): Buffer {
    const part = this.#part(owner, sha, index)
    this.hooks.beforeRead?.(part)
    const fd = openSync(part, 'r')
    try {
      const out = Buffer.alloc(to - from)
      let n = 0
      while (n < out.length) {
        const got = readSync(fd, out, n, out.length - n, from + n)
        if (got <= 0) return out.subarray(0, n)
        n += got
      }
      return out
    } finally {
      closeSync(fd)
    }
  }

  /**
   * Writes a part. Durable when it returns: the file is flushed, renamed, and the directory that
   * holds the new name is flushed, as is the parent of each directory this call had to create. A
   * failure to flush is a failure to write (the caller's transaction rolls back).
   */
  writePart(owner: string, sha: string, index: number, bytes: Uint8Array): void {
    const dir = this.dirOf(owner, sha)
    // The directories this write brings into being, outermost first: each one's name lives in its
    // parent, which has to be flushed too.
    const missing: string[] = []
    for (let d = dir; statSync(d, { throwIfNoEntry: false }) === undefined; d = dirname(d)) {
      missing.unshift(d)
    }
    for (const d of missing) {
      try {
        mkdirSync(d)
      } catch (e) {
        if (code(e) !== 'EEXIST') throw e
      }
    }
    // Under the write lock nobody else writes this blob's files: a temporary is what a crash left.
    this.#removeTemps(dir)
    const temp = join(dir, `${index}.tmp-${process.pid}`)
    const fd = openSync(temp, 'w')
    try {
      for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, bytes.length - at)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    const part = join(dir, `${index}.part`)
    this.hooks.beforeRename?.(temp, part)
    renameSync(temp, part)
    this.hooks.syncDir(dir)
    for (const d of missing.reverse()) this.hooks.syncDir(dirname(d))
  }

  /** Removes the temporary files a crash left in a blob's directory. */
  removeTemps(owner: string, sha: string): void {
    this.#removeTemps(this.dirOf(owner, sha))
  }

  #removeTemps(dir: string): void {
    for (const e of entries(dir)) {
      if (e.isFile() && TEMP.test(e.name)) unlinkSync(join(dir, e.name))
    }
  }

  /** Removes a blob's directory (every part, and what a crash left). */
  deleteBlob(owner: string, sha: string): void {
    this.hooks.beforeDelete?.(owner, sha)
    const dir = this.dirOf(owner, sha)
    rmSync(dir, { recursive: true, force: true })
    // The shard directory goes when it is empty (rmdir refuses one that is not).
    try {
      rmdirSync(dirname(dir))
    } catch {
      // not empty, or not there
    }
  }

  /** The hashes of the blobs an owner has directories for. */
  blobsOf(owner: string): string[] {
    const out: string[] = []
    for (const shard of entries(this.#owner(owner))) {
      if (!shard.isDirectory()) continue
      for (const d of entries(join(this.#owner(owner), shard.name))) {
        // Only what this code could have made.
        if (d.isDirectory() && SHA.test(d.name)) out.push(d.name)
      }
    }
    return out.sort()
  }

  /** Removes every blob of every owner (a test's `conformance.load`). */
  deleteAll(): void {
    for (const e of entries(this.root)) {
      rmSync(join(this.root, e.name), { recursive: true, force: true })
    }
  }
}
