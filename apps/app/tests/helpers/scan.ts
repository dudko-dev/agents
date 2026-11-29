import type { PageEncoder } from '../../src/tools/docs/scan.page.ts'
import { scanPage } from '../../src/tools/docs/scan.page.ts'
import type { ScanMessage, ScanRequest } from '../../src/tools/docs/protocol.ts'
import { streamWorker } from './files.ts'

/** What the stand-in encoder was asked for. */
export interface EncodeCall {
  mime: string
  width: number
  height: number
  quality: number
}

/**
 * An encoder for Node (no canvas there): "JPEG" bytes whose length is one per 20 pixels of the
 * size asked for (a JPEG's magic first), each call logged. `bytesOf` overrides the length.
 */
export const fakeEncoder = (
  calls: EncodeCall[] = [],
  bytesOf: (c: EncodeCall) => number = (c) => Math.ceil((c.width * c.height) / 20),
): PageEncoder => {
  return async (picture, size, quality) => {
    const call = { mime: picture.mime, ...size, quality }
    calls.push(call)
    const out = new Uint8Array(Math.max(3, bytesOf(call)))
    out.set([0xff, 0xd8, 0xff])
    return out
  }
}

/** The scan worker's work (`scanPage` with the real converter) in this process, page by page. */
export const scanWorkerOnNode = (
  options: {
    encode?: PageEncoder
    log?: { made: number; terminated: number; requests: ScanRequest[] }
    /** Called before each page: a test stops or holds the reading there. */
    beforePage?: (page: number) => Promise<void> | void
  } = {},
) =>
  streamWorker<ScanRequest, ScanMessage>(async ({ bytes, pages }, post) => {
    for (const page of pages) {
      await options.beforePage?.(page)
      post(await scanPage(bytes, page, options.encode ?? fakeEncoder()))
    }
    post({ kind: 'done' })
  }, options.log)
