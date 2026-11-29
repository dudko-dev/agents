// A host's fitReference module, loaded by fitReferenceInWorker in a worker thread
// (tests/media.test.ts). No codec: it answers a PNG header of the size asked for, and says in the
// answer what it was given (the bytes' length and first byte), so the test sees the transfer.
import { isMainThread } from 'node:worker_threads'

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const png = (width: number, height: number, size: number): Uint8Array => {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]
  const bytes = new Uint8Array(size)
  bytes.set([...head, ...be32(width), ...be32(height), 8, 6, 0, 0, 0])
  return bytes
}

interface IPicture {
  bytes: Uint8Array
  width: number
  height: number
  mediaType: string
}

// Answers within the bounds: as wide as allowed, the height scaled, `maxBytes / 2` bytes long. The
// last four bytes carry what it was given: the input's length, and whether it ran off the main
// thread (1).
export const fitReference = async (
  picture: IPicture,
  bounds: { maxSide: number; maxBytes: number },
) => {
  const height = Math.max(1, Math.floor((picture.height * bounds.maxSide) / picture.width))
  const out = png(bounds.maxSide, height, Math.min(64 * 1024, Math.floor(bounds.maxBytes / 2)))
  const tail = out.length - 8
  out.set(be32(picture.bytes.length), tail)
  out.set([isMainThread ? 0 : 1, picture.bytes[0], 0, 0], tail + 4)
  return { bytes: out, mediaType: 'image/png' }
}

// A synchronous loop that never ends: only terminating the worker stops it.
export const blocking = (): never => {
  for (;;) {
    // spin
  }
}

// Answers what no picture is.
export const nothing = async () => undefined
export const broken = async () => {
  throw new Error('no codec here')
}
