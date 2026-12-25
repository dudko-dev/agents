// Bytes put in as a blob through the ports, in parts: what the move and a host's own stores share.
import { ErrorCode, StorageError, bytesToBase64, type StorageBackend } from './ports.ts'
import { sha256Hex } from './sha256.ts'

/** The part of a large file one `blobs.putPart` carries. */
export const BLOB_PART_BYTES = 1024 * 1024

/**
 * The bytes as a complete blob, in parts: a call carries a bounded part. A blob that is there is
 * not written again; a set that was begun before (an earlier try that did not finish) is carried
 * on from the parts it holds, not started again - and written afresh from the first part when its
 * parts are not the bytes (another writer cut them differently), which `blobs.commit` says
 * (`blob_mismatch`: the set is left as it was). A blob another writer of the same bytes (a second
 * tab) completes meanwhile is stored all the same. Returns the SHA-256.
 */
export const putBlob = async (backend: StorageBackend, bytes: Uint8Array): Promise<string> => {
  const sha = sha256Hex(bytes)
  const begun = (await backend.call('blobs.begin', { sha256: sha, size: bytes.length })) as {
    state?: unknown
    parts?: unknown
  } | null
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
  const finish = async (): Promise<void> => {
    await write(held)
    try {
      await backend.call('blobs.commit', { sha256: sha })
    } catch (e) {
      if (!(e instanceof StorageError) || e.code !== ErrorCode.blobMismatch || held === 0) throw e
      // What an earlier try left was not these bytes' parts: every part again, then the commit.
      await write(0)
      await backend.call('blobs.commit', { sha256: sha })
    }
  }
  try {
    await finish()
  } catch (e) {
    // A complete set takes no more parts (`invalid_argument`): when it is these bytes that are
    // complete by now, there is nothing left to do.
    if (!(e instanceof StorageError) || e.code !== ErrorCode.invalidArgument) throw e
    const now = (await backend.call('blobs.has', { sha256: sha })) as { exists?: unknown } | null
    if (now?.exists !== true) throw e
  }
  return sha
}
