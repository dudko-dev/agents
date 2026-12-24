// blobs.*: bytes in parts, a part set that becomes readable only when committed whole and verified,
// and the collector.
//
// The rows (`blobs`, `blob_refs`) say what exists; the bytes are files (blob-files.ts). A part is
// written after its rows, inside the lock of the writing transaction and before its commit, so
// nobody sees a row whose bytes are not there. The collector removes rows first and files after.
// Files can still be lost behind the rows' back; a complete blob whose files are not what its row
// says is never read as if it were whole.
import { createHash } from 'node:crypto'
import type { Args, OpGroup, StoreCore, Tx } from './core.ts'
import { BLOB_GRACE_MS, ErrorCode, StorageError, base64ToBytes, bytesToBase64 } from './ports.ts'

interface BlobRow {
  size: number
  complete: boolean
  createdAt: number
}

export const blobOps = (core: StoreCore): OpGroup => {
  const bytesOf = (data: string, what: string): Uint8Array => {
    const bytes = base64ToBytes(data)
    if (bytes === null) throw new StorageError(ErrorCode.invalidArgument, `${what} is not base64`)
    return bytes
  }

  const blobRow = (owner: string, sha: string): BlobRow | undefined => {
    const r = core.db.get(
      'SELECT size, complete, created_at FROM blobs WHERE owner_id = ? AND sha256 = ?',
      owner,
      sha,
    )
    return r === undefined
      ? undefined
      : { size: Number(r.size), complete: r.complete === 1, createdAt: Number(r.created_at) }
  }

  const begin = (tx: Tx, a: Args, owner: string): unknown => {
    const sha = a.sha256 as string
    const size = a.size as number
    const have = blobRow(owner, sha)
    if (have !== undefined) {
      if (have.size !== size) {
        throw new StorageError(ErrorCode.invalidArgument, `${sha} was begun with size ${have.size}`)
      }
      if (have.complete && !core.blobs.intact(owner, sha, have.size)) {
        // Complete on paper, and the files are gone or cut: the set starts again, from nothing
        // (what is left of it is not a part of the new upload).
        tx.tick(core.blobs.partIndexes(owner, sha).length + 1)
        core.db.run(
          'UPDATE blobs SET complete = 0, last_touched = MAX(last_touched, ?) ' +
            'WHERE owner_id = ? AND sha256 = ?',
          core.now(),
          owner,
          sha,
        )
        tx.afterRows.push(() => core.blobs.deleteBlob(owner, sha))
        return { state: 'new', parts: 0 }
      }
      core.touchBlob(tx, owner, sha)
      return {
        state: have.complete ? 'complete' : 'incomplete',
        parts: core.blobs.partIndexes(owner, sha).length,
      }
    }
    tx.tick()
    const at = core.now()
    core.db.run(
      'INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) ' +
        'VALUES (?, ?, ?, 0, ?, ?)',
      owner,
      sha,
      size,
      at,
      at,
    )
    // Files a crash left under this name are not this set's parts.
    tx.afterRows.push(() => core.blobs.deleteBlob(owner, sha))
    return { state: 'new', parts: 0 }
  }

  const putPart = (tx: Tx, a: Args, owner: string): unknown => {
    const sha = a.sha256 as string
    const index = a.index as number
    const have = blobRow(owner, sha)
    if (have === undefined) {
      throw new StorageError(ErrorCode.notFound, `blob ${sha} was not begun`)
    }
    if (have.complete) {
      throw new StorageError(ErrorCode.invalidArgument, `blob ${sha} is complete`)
    }
    const bytes = bytesOf(a.data as string, 'data')
    // The part, then the touch: the reference's two rows.
    tx.tick()
    core.touchBlob(tx, owner, sha)
    tx.afterRows.push(() => core.blobs.writePart(owner, sha, index, bytes))
    const existing = core.blobs.partIndexes(owner, sha)
    return { parts: existing.includes(index) ? existing.length : existing.length + 1 }
  }

  const commit = (tx: Tx, a: Args, owner: string): unknown => {
    const sha = a.sha256 as string
    const have = blobRow(owner, sha)
    if (have === undefined) {
      throw new StorageError(ErrorCode.notFound, `blob ${sha} was not begun`)
    }
    if (have.complete) return { size: have.size }
    // A refused commit leaves the parts where they were (the set can be finished or rewritten).
    const parts = core.blobs.partIndexes(owner, sha)
    if (parts.some((part, i) => part !== i)) {
      throw new StorageError(ErrorCode.blobMismatch, `the parts of ${sha} have a gap`)
    }
    let size = 0
    for (const i of parts) size += core.blobs.partLength(owner, sha, i)
    if (size !== have.size) {
      throw new StorageError(ErrorCode.blobMismatch, `${sha}: ${size} bytes, declared ${have.size}`)
    }
    const hash = createHash('sha256')
    for (const i of parts) hash.update(core.blobs.readPart(owner, sha, i))
    if (hash.digest('hex') !== sha) {
      throw new StorageError(ErrorCode.blobMismatch, `the parts do not hash to ${sha}`)
    }
    tx.tick()
    core.db.run(
      'UPDATE blobs SET complete = 1, last_touched = MAX(last_touched, ?) ' +
        'WHERE owner_id = ? AND sha256 = ?',
      core.now(),
      owner,
      sha,
    )
    return { size: have.size }
  }

  const put = (tx: Tx, a: Args, owner: string): unknown => {
    const bytes = bytesOf(a.data as string, 'data')
    const sha = createHash('sha256').update(bytes).digest('hex')
    const have = blobRow(owner, sha)
    if (have?.complete && core.blobs.intact(owner, sha, have.size)) {
      core.touchBlob(tx, owner, sha)
      return { sha256: sha, size: bytes.length }
    }
    // A set that is not complete, or whose files are not there, is made whole from these bytes: its
    // parts are replaced by one.
    tx.tick(core.blobs.partIndexes(owner, sha).length)
    tx.tick()
    const at = core.now()
    core.db.run(
      'INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) ' +
        'VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT (owner_id, sha256) DO UPDATE SET ' +
        'size = excluded.size, complete = 1, last_touched = MAX(last_touched, excluded.last_touched)',
      owner,
      sha,
      bytes.length,
      have?.createdAt ?? at,
      at,
    )
    tx.tick()
    tx.afterRows.push(() => {
      core.blobs.deleteBlob(owner, sha)
      core.blobs.writePart(owner, sha, 0, bytes)
    })
    return { sha256: sha, size: bytes.length }
  }

  const gone = (sha: string): StorageError =>
    new StorageError(
      ErrorCode.blobMissing,
      `the bytes of blob ${sha} are not all there: its files are gone or cut short`,
    )

  // `[from, to)` of a complete blob, after checking its files are what the row says: parts 0..n-1
  // with no gap, together `size` bytes, and exactly the bytes asked for read back.
  const readBytes = (
    owner: string,
    sha: string,
    size: number,
    from: number,
    to: number,
  ): Buffer => {
    const parts = core.blobs.partIndexes(owner, sha)
    const lengths = parts.map((i) => core.blobs.partLength(owner, sha, i))
    let total = 0
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i] !== i) throw gone(sha)
      total += lengths[i]!
    }
    if (total !== size) throw gone(sha)
    const out: Buffer[] = []
    let at = 0
    for (let i = 0; i < parts.length; i += 1) {
      const lo = Math.max(from, at)
      const hi = Math.min(to, at + lengths[i]!)
      if (lo < hi) out.push(core.blobs.readRange(owner, sha, i, lo - at, hi - at))
      at += lengths[i]!
      if (at >= to) break
    }
    const bytes = Buffer.concat(out)
    if (bytes.length !== to - from) throw gone(sha)
    return bytes
  }

  const get = (a: Args, owner: string): unknown => {
    const sha = a.sha256 as string
    const have = blobRow(owner, sha)
    if (have === undefined || !have.complete) return null
    const offset = (a.offset ?? 0) as number
    const from = Math.min(offset, have.size)
    const length = a.length as number | undefined
    const to = length === undefined ? have.size : Math.min(from + length, have.size)
    let bytes: Buffer
    try {
      bytes = readBytes(owner, sha, have.size, from, to)
    } catch (e) {
      // A file went between the listing and the read (another process's collection).
      if (e instanceof StorageError) throw e
      throw gone(sha)
    }
    return { data: bytesToBase64(bytes), size: have.size }
  }

  const has = (a: Args, owner: string): unknown => ({
    exists: core.completeBlob(owner, a.sha256 as string),
  })

  const collect = (tx: Tx, _a: Args, owner: string): unknown => {
    const now = core.now()
    // Nothing references them, and the last time they were used is more than the grace ago
    // (exactly the grace is kept).
    const due = core.db
      .all(
        'SELECT CAST(sha256 AS BLOB) AS sha256 FROM blobs WHERE owner_id = ? ' +
          'AND ? - last_touched > ? AND NOT EXISTS (SELECT 1 FROM blob_refs r ' +
          'WHERE r.owner_id = blobs.owner_id AND r.sha256 = blobs.sha256) ORDER BY blobs.sha256',
        owner,
        now,
        BLOB_GRACE_MS,
      )
      .map((r) => String(r.sha256))
    for (const sha of due) {
      tx.tick(core.blobs.partIndexes(owner, sha).length + 1)
      core.db.run('DELETE FROM blobs WHERE owner_id = ? AND sha256 = ?', owner, sha)
    }
    // The rows are gone and committed; now the files of them, and any other a crash left.
    tx.afterCommit.push(() => core.sweepOrphans(owner))
    return { removed: due }
  }

  return {
    reads: { 'blobs.get': get, 'blobs.has': has },
    writes: {
      'blobs.begin': begin,
      'blobs.putPart': putPart,
      'blobs.commit': commit,
      'blobs.put': put,
      'blobs.collect': collect,
    },
  }
}
