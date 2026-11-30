// A scanned PDF's pages as pictures, in a Web Worker of its own (the parser's WebAssembly is the
// PDF worker's, fetched next to this chunk the first time). One request per worker: each page is
// answered as it is done, then `done`; the page terminates the worker afterwards, or to stop it.
// Nothing leaves the browser.
import { scanPage, type PageDraw, type PageEncoder, type PageSource } from './scan.page.ts'
import type { Rgb } from './scan.layout.ts'
import type { ScanMessage, ScanRequest } from './protocol.ts'

/**
 * A picture as a bitmap: the browser decodes a file; gray pixels become RGBA - a stencil mask's
 * as its fill colour, opaque where it paints and transparent where it does not, so what is
 * below shows through (a background picture, another ink's mask).
 */
const bitmapOf = (source: PageSource, fill: Rgb = [0, 0, 0]): Promise<ImageBitmap> => {
  if (source.kind === 'encoded')
    return createImageBitmap(
      new Blob([source.bytes as Uint8Array<ArrayBuffer>], { type: source.mime }),
    )
  const { data, width, height } = source
  const rgba = new Uint8ClampedArray(width * height * 4)
  if (source.mask) {
    for (let i = 0, j = 0; i < data.length; i++, j += 4) {
      rgba[j] = fill[0]
      rgba[j + 1] = fill[1]
      rgba[j + 2] = fill[2]
      rgba[j + 3] = 255 - data[i]
    }
  } else {
    for (let i = 0, j = 0; i < data.length; i++, j += 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = data[i]
      rgba[j + 3] = 255
    }
  }
  return createImageBitmap(new ImageData(rgba, width, height))
}

/**
 * The page on an OffscreenCanvas, each picture by its matrix. A source drawn several times is
 * made into a bitmap once (per fill colour, for a mask) and closed after its last draw.
 */
const encode: PageEncoder = async (page, quality) => {
  const canvas = new OffscreenCanvas(page.width, page.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  // A scan's white stays white where the picture has transparency (a stencil mask, a soft mask).
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, page.width, page.height)
  ctx.imageSmoothingQuality = 'high'
  const keyOf = (d: PageDraw) =>
    d.source.kind === 'gray' && d.source.mask ? (d.fill ?? [0, 0, 0]).join(',') : ''
  const last = new Map<PageSource, Map<string, number>>()
  page.draws.forEach((d, i) => {
    const byKey = last.get(d.source) ?? new Map<string, number>()
    byKey.set(keyOf(d), i)
    last.set(d.source, byKey)
  })
  const open = new Map<PageSource, Map<string, ImageBitmap>>()
  try {
    for (let i = 0; i < page.draws.length; i++) {
      const d = page.draws[i]
      const key = keyOf(d)
      const byKey = open.get(d.source) ?? new Map<string, ImageBitmap>()
      open.set(d.source, byKey)
      let bitmap = byKey.get(key)
      if (!bitmap) {
        bitmap = await bitmapOf(d.source, d.fill)
        byKey.set(key, bitmap)
      }
      ctx.setTransform(...d.matrix)
      // Drawn at the size the PDF gives it, whatever size the file decoded to.
      ctx.drawImage(bitmap, 0, 0, d.source.width, d.source.height)
      if (last.get(d.source)?.get(key) === i) {
        bitmap.close()
        byKey.delete(key)
      }
    }
  } finally {
    for (const byKey of open.values()) for (const b of byKey.values()) b.close()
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
