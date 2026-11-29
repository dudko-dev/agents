// A scanned PDF's pages as pictures, in a Web Worker of its own (the parser's WebAssembly is the
// PDF worker's, fetched next to this chunk the first time). One request per worker: each page is
// answered as it is done, then `done`; the page terminates the worker afterwards, or to stop it.
// Nothing leaves the browser.
import { scanPage, type PageEncoder } from './scan.page.ts'
import type { ScanMessage, ScanRequest } from './protocol.ts'

/** The browser's decoder and an OffscreenCanvas: one page's pixels at a time, closed after. */
const encode: PageEncoder = async (picture, size, quality) => {
  const bitmap = await createImageBitmap(
    new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: picture.mime }),
  )
  try {
    const canvas = new OffscreenCanvas(size.width, size.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d context')
    // A scan's white stays white where the picture has transparency.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size.width, size.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, size.width, size.height)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    bitmap.close()
  }
}

const post = (m: ScanMessage) =>
  (self as unknown as Worker).postMessage(m, m.kind === 'page' && m.ok ? [m.bytes.buffer] : [])

self.addEventListener('message', (event: MessageEvent<ScanRequest>) => {
  const { bytes, pages } = event.data
  void (async () => {
    try {
      for (const page of pages) post(await scanPage(bytes, page, encode))
      post({ kind: 'done' })
    } catch {
      post({ kind: 'failed' })
    }
  })()
})
