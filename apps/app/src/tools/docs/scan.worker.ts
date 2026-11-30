// A scanned PDF's pages as pictures, in a Web Worker of its own (the parser's WebAssembly is the
// PDF worker's, fetched next to this chunk the first time). One request per worker: each page is
// answered as it is done, then `done`; the page terminates the worker afterwards, or to stop it.
// Nothing leaves the browser.
import { scanPage, type PageEncoder, type PageSource } from './scan.page.ts'
import type { ScanMessage, ScanRequest } from './protocol.ts'

/** A picture as a bitmap: the browser decodes a file; gray pixels become RGBA. */
const bitmapOf = (source: PageSource): Promise<ImageBitmap> => {
  if (source.kind === 'encoded')
    return createImageBitmap(
      new Blob([source.bytes as Uint8Array<ArrayBuffer>], { type: source.mime }),
    )
  const { data, width, height } = source
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    rgba[j] = rgba[j + 1] = rgba[j + 2] = data[i]
    rgba[j + 3] = 255
  }
  return createImageBitmap(new ImageData(rgba, width, height))
}

/** The page on an OffscreenCanvas, each picture by its matrix, one at a time, closed after. */
const encode: PageEncoder = async (page, quality) => {
  const canvas = new OffscreenCanvas(page.width, page.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  // A scan's white stays white where the picture has transparency (a stencil mask, a soft mask).
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, page.width, page.height)
  ctx.imageSmoothingQuality = 'high'
  for (const { source, matrix } of page.draws) {
    const bitmap = await bitmapOf(source)
    try {
      ctx.setTransform(...matrix)
      // Drawn at the size the PDF gives it, whatever size the file decoded to.
      ctx.drawImage(bitmap, 0, 0, source.width, source.height)
    } finally {
      bitmap.close()
    }
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
  return new Uint8Array(await blob.arrayBuffer())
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
