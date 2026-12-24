// The bytes of deleted files. A delete takes a file's reference off its blob and leaves the bytes;
// `blobs.collect` removes what nothing refers to and nothing used in the last 24 hours. So what a
// delete releases now goes at a start a day or more later, and a blob something refers to, or one
// just written that nothing refers to yet, is never removed: the store decides, this only asks.
import type { PortBackend } from './ports.ts'

/** How long after the stores are made the first collection is asked for. */
export const COLLECT_AFTER_START_MS = 10_000
/** How long after a delete the next one is. */
export const COLLECT_AFTER_DELETE_MS = 30_000

/** A timer that does not keep a process alive (the tests run these stores in Node). */
const later = (run: () => void, ms: number): void => {
  const timer: unknown = setTimeout(run, ms)
  ;(timer as { unref?: () => void }).unref?.()
}

/** `backend`, with `blobs.collect` asked at a quiet moment after the start and after a delete. */
export const collectingBlobs = (backend: PortBackend): PortBackend => {
  // One is waiting at a time, and a later delete does not put it off.
  let waiting = false
  const soon = (ms: number): void => {
    if (waiting) return
    waiting = true
    later(() => {
      waiting = false
      // Closed, busy or full: the next start asks again.
      void backend.call('blobs.collect', {}).catch(() => {})
    }, ms)
  }
  soon(COLLECT_AFTER_START_MS)
  return {
    call: async (op, args) => {
      const out = await backend.call(op, args)
      if (op.endsWith('.delete')) soon(COLLECT_AFTER_DELETE_MS)
      return out
    },
  }
}
