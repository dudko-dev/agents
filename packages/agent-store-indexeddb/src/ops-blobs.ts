// blobs.*: bytes in parts, a part set that becomes readable only when committed whole and
// verified, and the collector.
//
// The rows (`blobs`, `blob_refs`) say what exists, the parts (`blob_parts`) are the bytes, one row
// each, in the same database: a part is written in a transaction of its own (`putPart`), and
// `commit` verifies the set and marks it complete in one more, together with the manifest of the
// lengths of its parts. Nobody sees a complete blob whose bytes are not there: the commit is one
// transaction. A set that is never finished (a tab closed in the middle of an upload) stays
// incomplete and invisible until the collector removes it, parts and row together, once nobody has
// touched it for the grace.
//
// A complete blob is judged by its manifest, not only by its row: `wholeBlob` says the row's
// `lens` (the lengths of the parts the commit saw) add up to the size the row declares, and that
// the part rows are as many as the manifest lists. A row without a manifest, or with a part gone
// (a database a test loaded, another window's cleanup, a bug) is never read as if it were whole:
// `get` answers `blob_missing`, `has` says no, a reference to it is refused, and a new `put` or
// `begin` of the same bytes heals it.
import type { StoreCore, Tx } from './core.ts'
import { top } from './keys.ts'
import { lensOf, readOp, writeOp, type Op } from './op.ts'
import {
  base64ToBytes,
  bytesToBase64,
  BLOB_GRACE_MS,
  compareCodePoints,
  ErrorCode,
  StorageError,
} from './ports.ts'
import { Sha256, sha256Hex } from './sha256.ts'
import { table, type Row } from './tables.ts'

const bytesOf = (data: string, what: string): Uint8Array => {
  const b = base64ToBytes(data)
  if (b === null) throw new StorageError(ErrorCode.invalidArgument, `${what} is not base64`)
  return b
}

const gone = (sha: string): StorageError =>
  new StorageError(
    ErrorCode.blobMissing,
    `the bytes of blob ${sha} are not all there: its parts are gone or cut short`,
  )

export const opsOfBlobs = (c: StoreCore): Record<string, Op> => {
  const blobs = table('blobs')
  const parts = table('blob_parts')
  const refs = table('blob_refs')

  const rowOf = (tx: Tx, owner: string, sha: string) => tx.get(blobs, [owner, sha])

  const partCount = (tx: Tx, owner: string, sha: string) =>
    tx.count(parts, { lower: [owner, sha], upper: [owner, sha, top] })

  /** Whether the part rows are what the manifest lists, read one at a time (only lengths kept). */
  const partsMatch = async (tx: Tx, owner: string, sha: string, lens: number[]) => {
    let i = 0
    let ok = true
    await tx.forEach(parts, { lower: [owner, sha], upper: [owner, sha, top] }, (r) => {
      if (r.idx !== i || (r.data as Uint8Array).length !== lens[i]) {
        ok = false
        return false
      }
      i += 1
      return true
    })
    return ok && i === lens.length
  }

  const blobRow = (
    owner: string,
    sha: string,
    o: { size: number; complete: boolean; createdAt: number; touched: number; lens?: number[] },
  ): Row => ({
    owner_id: owner,
    sha256: sha,
    size: o.size,
    complete: o.complete ? 1 : 0,
    created_at: o.createdAt,
    last_touched: o.touched,
    _lens: o.lens === undefined ? null : JSON.stringify(o.lens),
  })

  const begin: Op['run'] = async (tx, a, owner) => {
    const sha: string = a.sha256
    const size = Math.trunc(a.size)
    const have = await rowOf(tx, owner, sha)
    if (have !== null) {
      if (have.size !== size) {
        throw new StorageError(ErrorCode.invalidArgument, `${sha} was begun with size ${have.size}`)
      }
      const complete = have.complete === 1
      if (complete && !(await c.wholeBlob(tx, have))) {
        // Complete on paper, and the parts are not what the row says: the set starts again, from
        // nothing (what is left of it is not a part of the new upload).
        tx.tick((await partCount(tx, owner, sha)) + 1)
        const at = c.now()
        have.complete = 0
        have._lens = null
        if (at > have.last_touched) have.last_touched = at
        await tx.put(blobs, have)
        await tx.delPrefix(parts, [owner, sha])
        return { state: 'new', parts: 0 }
      }
      await c.touchBlob(tx, owner, sha)
      return { state: complete ? 'complete' : 'incomplete', parts: await partCount(tx, owner, sha) }
    }
    tx.tick()
    const at = c.now()
    await tx.put(blobs, blobRow(owner, sha, { size, complete: false, createdAt: at, touched: at }))
    // Parts left under this name by something that is gone are not this set's.
    await tx.delPrefix(parts, [owner, sha])
    return { state: 'new', parts: 0 }
  }

  const putPart: Op['run'] = async (tx, a, owner) => {
    const sha: string = a.sha256
    const index = Math.trunc(a.index)
    const have = await rowOf(tx, owner, sha)
    if (have === null) throw new StorageError(ErrorCode.notFound, `blob ${sha} was not begun`)
    if (have.complete === 1) {
      throw new StorageError(ErrorCode.invalidArgument, `blob ${sha} is complete`)
    }
    const bytes = bytesOf(a.data, 'data')
    // The part, then the touch: the reference's two rows.
    tx.tick()
    await tx.put(parts, { owner_id: owner, sha256: sha, idx: index, data: bytes })
    await c.touchBlob(tx, owner, sha)
    return { parts: await partCount(tx, owner, sha) }
  }

  const commit: Op['run'] = async (tx, a, owner) => {
    const sha: string = a.sha256
    const have = await rowOf(tx, owner, sha)
    if (have === null) throw new StorageError(ErrorCode.notFound, `blob ${sha} was not begun`)
    if (have.complete === 1) return { size: have.size }
    // A refused commit leaves the parts where they were (the set can be finished or rewritten).
    // One pass over the parts, in order: no gap, the lengths, the hash - checked in that order,
    // each on its own - holding one part at a time. The hash is a synchronous one: waiting for
    // `crypto.subtle` here would let the transaction commit under us.
    const hash = new Sha256()
    const lens: number[] = []
    let gap = false
    await tx.forEach(parts, { lower: [owner, sha], upper: [owner, sha, top] }, (r) => {
      if (r.idx !== lens.length) {
        gap = true
        return false
      }
      const data = r.data as Uint8Array
      lens.push(data.length)
      hash.update(data)
      return true
    })
    if (gap) throw new StorageError(ErrorCode.blobMismatch, `the parts of ${sha} have a gap`)
    let size = 0
    for (const n of lens) size += n
    if (size !== have.size) {
      throw new StorageError(ErrorCode.blobMismatch, `${sha}: ${size} bytes, declared ${have.size}`)
    }
    if (hash.hex() !== sha) {
      throw new StorageError(ErrorCode.blobMismatch, `the parts do not hash to ${sha}`)
    }
    tx.tick()
    const at = c.now()
    have.complete = 1
    have._lens = JSON.stringify(lens)
    if (at > have.last_touched) have.last_touched = at
    await tx.put(blobs, have)
    return { size: have.size }
  }

  const put: Op['run'] = async (tx, a, owner) => {
    const bytes = bytesOf(a.data, 'data')
    const sha = sha256Hex(bytes)
    const have = await rowOf(tx, owner, sha)
    // The bytes are in hand, so the parts that are there are checked against the manifest down to
    // their lengths (a begin, which has no bytes, takes the cheaper word of the part count).
    if (
      have !== null &&
      have.complete === 1 &&
      (await c.wholeBlob(tx, have)) &&
      (await partsMatch(tx, owner, sha, lensOf(have)!))
    ) {
      await c.touchBlob(tx, owner, sha)
      return { sha256: sha, size: bytes.length }
    }
    // A set that is not complete, whose manifest is not there, or whose parts are not what it
    // lists is made whole from these bytes: its parts are replaced by one.
    tx.tick(await partCount(tx, owner, sha))
    tx.tick()
    const at = c.now()
    await tx.delPrefix(parts, [owner, sha])
    await tx.put(
      blobs,
      blobRow(owner, sha, {
        size: bytes.length,
        complete: true,
        createdAt: (have?.created_at as number | undefined) ?? at,
        touched: at,
        lens: [bytes.length],
      }),
    )
    tx.tick()
    await tx.put(parts, { owner_id: owner, sha256: sha, idx: 0, data: bytes })
    return { sha256: sha, size: bytes.length }
  }

  const get: Op['run'] = async (tx, a, owner) => {
    const sha: string = a.sha256
    const have = await rowOf(tx, owner, sha)
    if (have === null || have.complete !== 1) return null
    const size: number = have.size
    if (!(await c.wholeBlob(tx, have))) throw gone(sha)
    const lens = lensOf(have)!
    const offset = a.offset == null ? 0 : Math.trunc(a.offset)
    const from = Math.min(offset, size)
    const length = a.length == null ? null : Math.trunc(a.length)
    const to = length === null ? size : Math.min(from + length, size)
    const chunks: Uint8Array[] = []
    if (from < to) {
      // Only the parts that overlap [from, to) are read, each checked against the manifest.
      let at = 0
      let first = 0
      while (first < lens.length && at + lens[first]! <= from) {
        at += lens[first]!
        first += 1
      }
      let last = first
      let end = at
      while (last < lens.length && end < to) {
        end += lens[last]!
        last += 1
      }
      let i = first
      let partAt = at
      let broken = false
      await tx.forEach(
        parts,
        { lower: [owner, sha, first], upper: [owner, sha, last - 1], upperOpen: false },
        (r) => {
          const data = r.data as Uint8Array
          if (r.idx !== i || data.length !== lens[i]) {
            broken = true
            return false
          }
          const lo = Math.max(from, partAt)
          const hi = Math.min(to, partAt + data.length)
          if (lo < hi) chunks.push(data.subarray(lo - partAt, hi - partAt))
          partAt += data.length
          i += 1
          return true
        },
      )
      if (broken || i !== last) throw gone(sha)
    }
    const bytes = new Uint8Array(chunks.reduce((n, ch) => n + ch.length, 0))
    let at = 0
    for (const ch of chunks) {
      bytes.set(ch, at)
      at += ch.length
    }
    if (bytes.length !== to - from) throw gone(sha)
    return { data: bytesToBase64(bytes), size }
  }

  const has: Op['run'] = async (tx, a, owner) => ({
    exists: await c.completeBlob(tx, owner, a.sha256),
  })

  const collect: Op['run'] = async (tx, _a, owner) => {
    const now = c.now()
    // Nothing references them, and the last time they were used is more than the grace ago
    // (exactly the grace is kept): `last_touched < now - grace`.
    const old = await tx.scan(blobs, {
      index: 'touched',
      lower: [owner],
      upper: [owner, now - BLOB_GRACE_MS],
    })
    const due: string[] = []
    for (const b of old) {
      const sha = b.sha256 as string
      const held = await tx.count(refs, { lower: [owner, sha], upper: [owner, sha, top] })
      if (held === 0) due.push(sha)
    }
    due.sort(compareCodePoints)
    for (const sha of due) {
      tx.tick((await partCount(tx, owner, sha)) + 1)
      await tx.delPrefix(parts, [owner, sha])
      await tx.del(blobs, [owner, sha])
    }
    return { removed: due }
  }

  return {
    'blobs.get': readOp(['blobs', 'blob_parts'], get),
    'blobs.has': readOp(['blobs', 'blob_parts'], has),
    'blobs.begin': writeOp(['blobs', 'blob_parts'], begin),
    'blobs.putPart': writeOp(['blobs', 'blob_parts'], putPart),
    'blobs.commit': writeOp(['blobs', 'blob_parts'], commit),
    'blobs.put': writeOp(['blobs', 'blob_parts'], put),
    'blobs.collect': writeOp(['blobs', 'blob_parts', 'blob_refs'], collect),
  }
}
