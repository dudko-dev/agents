// `putBlob` with a second writer of the same bytes (two tabs), over the contract's reference store.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBackend } from '../../agent-protocol/storage/reference/memory.ts'
import { ErrorCode, StorageError, type StorageBackend } from '../src/ports.ts'
import { BLOB_PART_BYTES, putBlob } from '../src/put-blob.ts'

/** The reference store, its refusals as this package's errors; a part may be made to wait. */
const writer = (
  store: ReturnType<typeof createMemoryBackend>,
  beforePart: (index: number) => Promise<void> | void = () => {},
): StorageBackend => ({
  call: async (op, args) => {
    if (op === 'blobs.putPart') await beforePart((args as { index: number }).index)
    try {
      return await store.call(op, args)
    } catch (e) {
      const { code, message } = e as StorageError
      throw new StorageError(code, message)
    }
  },
})

const bytes = new Uint8Array(BLOB_PART_BYTES + 1).fill(7)

for (const [when, part] of [
  ['before its first part', 0],
  ['between two parts', 1],
] as const) {
  test(`putBlob: the set was completed by another writer ${when} - stored, not an error`, async () => {
    const store = createMemoryBackend()
    let done: (() => void) | undefined
    const other = new Promise<void>((resolve) => (done = resolve))
    const slower = putBlob(
      writer(store, (index) => (index === part ? other : undefined)),
      bytes,
    )
    const sha = await putBlob(writer(store), bytes)
    done?.()

    assert.equal(await slower, sha)
    assert.deepEqual(await store.call('blobs.has', { sha256: sha }), { exists: true })
  })
}

test('putBlob: a refused part of a set that is not complete stays an error', async () => {
  const refusing = writer(createMemoryBackend(), () => {
    throw new StorageError(ErrorCode.invalidArgument, 'refused')
  })
  await assert.rejects(() => putBlob(refusing, bytes), /refused/)
})
