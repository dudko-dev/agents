// What the model's worker reads (`embed-worker.ts`): a file's bytes, only if they are exactly the
// ones the catalogue pins - hashed as read, so what runs is what was checked, whatever happened to
// the disk after the download. Pure Node, tested in `tests/device-embedder.test.ts`.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/** A file the worker reads, with the SHA-256 it must have. */
export interface PinnedFile {
  path: string
  sha256: string
}

/** A file's bytes, only if they are exactly the pinned ones; else it throws and nothing loads. */
export const readPinned = async (f: PinnedFile): Promise<Buffer> => {
  const bytes = await readFile(f.path)
  if (createHash('sha256').update(bytes).digest('hex') !== f.sha256) {
    throw new Error(`a model file does not match its pinned hash: ${path.basename(f.path)}`)
  }
  return bytes
}
