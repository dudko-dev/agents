// The scan worker's work on one page, apart from the worker itself (so a test runs it on Node with
// an encoder of its own): the page's own picture out of the PDF with `@dudko.dev/pdf-to-md-core`'s
// `./images` entry - the converter the app already uses, no other library -, then made smaller.
// This is not a renderer: what a scan's page IS is its picture (text drawn over it, a scanner's
// invisible OCR layer, a vector stamp are not on it). No network.
import { extractImages } from '@dudko.dev/pdf-to-md-core/images'
import { SCAN_LIMITS, fitSize, pagePicture } from './scan.ts'
import type { ScanPage } from './protocol.ts'

/** Decodes an encoded picture and writes it at `width` x `height` as JPEG at `quality`. */
export type PageEncoder = (
  picture: { bytes: Uint8Array; mime: string },
  size: { width: number; height: number },
  quality: number,
) => Promise<Uint8Array>

export const scanPage = async (
  pdf: Uint8Array,
  page: number,
  encode: PageEncoder,
  limits: Record<
    'maxSourcePixels' | 'maxPageBytes' | 'quality' | 'retryQuality' | 'maxDimension' | 'maxPixels',
    number
  > = SCAN_LIMITS,
): Promise<ScanPage> => {
  try {
    // One page at a time: only its pictures are decoded (vector figures are not looked for).
    const { images } = await extractImages(pdf, { pages: [page], vectors: false })
    const picture = pagePicture(images, page)
    if (!picture) return { kind: 'page', page, ok: false, reason: 'no-picture' }
    // Read from the PDF's own numbers before a pixel is decoded.
    if (picture.width * picture.height > limits.maxSourcePixels)
      return { kind: 'page', page, ok: false, reason: 'too-large' }
    const size = fitSize(picture.width, picture.height, limits.maxDimension, limits.maxPixels)
    let bytes = await encode(picture, size, limits.quality)
    if (bytes.length > limits.maxPageBytes) bytes = await encode(picture, size, limits.retryQuality)
    if (bytes.length > limits.maxPageBytes)
      return { kind: 'page', page, ok: false, reason: 'too-large' }
    return { kind: 'page', page, ok: true, bytes, mediaType: 'image/jpeg', ...size }
  } catch {
    return { kind: 'page', page, ok: false, reason: 'failed' }
  }
}
