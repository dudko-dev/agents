// What the move and its handlers share when they talk to the new store through its ports: reading
// every page of a list, reading an answer without trusting its static type, and putting bytes in
// as a blob.
import {
  INLINE_MAX_BYTES,
  PAGE_MAX,
  StorageError,
  ErrorCode,
  bytesToBase64,
  type StorageBackend,
} from '../ports.ts'
import { sha256Hex } from '../sha256.ts'

export { INLINE_MAX_BYTES }

export type Obj = { [key: string]: unknown }

/** An answer's object, or null. */
export const asObject = (v: unknown): Obj | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null

/** An answer's `items`. */
export const answerItems = (page: unknown): Obj[] => {
  const items = asObject(page)?.items
  return Array.isArray(items) ? items.map(asObject).filter((x): x is Obj => x !== null) : []
}

/**
 * Every item of a list operation, a page at a time: `each` sees one page and nothing of the others
 * is kept - for a list too big to hold. `args` are the operation's own arguments; the page size is
 * the contract's largest.
 */
export const forEachPage = async (
  backend: StorageBackend,
  op: string,
  each: (page: Obj[]) => void | Promise<void>,
  args: Record<string, unknown> = {},
): Promise<void> => {
  let cursor: string | undefined
  do {
    const page = await backend.call(op, {
      ...args,
      limit: PAGE_MAX,
      ...(cursor === undefined ? {} : { cursor }),
    })
    await each(answerItems(page))
    const next = asObject(page)?.next
    cursor = typeof next === 'string' ? next : undefined
  } while (cursor !== undefined)
}

/** Every item of a list operation, from the first page until there is none left. */
export const readAllPages = async (
  backend: StorageBackend,
  op: string,
  args: Record<string, unknown> = {},
): Promise<Obj[]> => {
  const out: Obj[] = []
  await forEachPage(backend, op, (page) => void out.push(...page), args)
  return out
}

/** The part of a large file one `blobs.putPart` carries. */
export const BLOB_PART_BYTES = 1024 * 1024

/**
 * The bytes as a complete blob, in parts: a call carries a bounded part. A blob that is there is
 * not written again; a set that was begun before (an earlier try that did not finish) is carried
 * on from the parts it holds, not started again - and written afresh from the first part when its
 * parts are not the bytes (another writer cut them differently), which `blobs.commit` says
 * (`blob_mismatch`: the set is left as it was). Returns the SHA-256.
 */
export const putBlob = async (backend: StorageBackend, bytes: Uint8Array): Promise<string> => {
  const sha = sha256Hex(bytes)
  const begun = asObject(await backend.call('blobs.begin', { sha256: sha, size: bytes.length }))
  if (begun?.state === 'complete') return sha
  const held = begun?.state === 'incomplete' && typeof begun.parts === 'number' ? begun.parts : 0
  const write = async (from: number): Promise<void> => {
    for (let at = from * BLOB_PART_BYTES, index = from; at < bytes.length; at += BLOB_PART_BYTES) {
      await backend.call('blobs.putPart', {
        sha256: sha,
        index,
        data: bytesToBase64(bytes.subarray(at, Math.min(at + BLOB_PART_BYTES, bytes.length))),
      })
      index += 1
    }
  }
  await write(held)
  try {
    await backend.call('blobs.commit', { sha256: sha })
  } catch (e) {
    if (!(e instanceof StorageError) || e.code !== ErrorCode.blobMismatch || held === 0) throw e
    // What an earlier try left was not these bytes' parts: every part again, then the commit.
    await write(0)
    await backend.call('blobs.commit', { sha256: sha })
  }
  return sha
}
