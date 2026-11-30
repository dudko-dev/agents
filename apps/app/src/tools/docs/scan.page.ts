// The scan worker's work on one page, apart from the worker itself (so a test runs it on Node with
// an encoder of its own): the page's pictures measured (`scan.check.ts`), taken out of the PDF
// with `@dudko.dev/pdf-to-md-core` - the converter the app already uses, no other library - and
// bounded by what they would decode to (`scan.decode.ts`), placed as the page shows them
// (`scan.layout.ts`, `scan.place.ts`), decoded ONCE each, then drawn small by the encoder. This is
// not a renderer: what a scan's page IS is its pictures (text drawn over them, a scanner's
// invisible OCR layer, a vector stamp are not on it). No network.
import { SCAN_LIMITS } from './scan.ts'
import { checkPageStreams } from './scan.check.ts'
import { readPageLayout, type Matrix, type Rgb } from './scan.layout.ts'
import { placePage, sourceMatrix } from './scan.place.ts'
import {
  convertedPictures,
  decodedPixels,
  grayPicture,
  rawPictures,
  readsHere,
} from './scan.decode.ts'
import type { ScanPage } from './protocol.ts'

/**
 * A picture handed to the encoder: a file the browser decodes, or gray pixels made here - a
 * stencil mask's (`mask`) being how much of its fill colour each pixel takes (0: all of it).
 */
export type PageSource =
  | { kind: 'encoded'; bytes: Uint8Array; mime: string; width: number; height: number }
  | { kind: 'gray'; data: Uint8Array; width: number; height: number; mask?: true }

/**
 * One picture on the page: its pixels (row 0 at the top) → the page's pixels by `matrix`. A
 * picture drawn several times is ONE source in several draws. `fill`: a mask's colour (absent:
 * black).
 */
export interface PageDraw {
  source: PageSource
  matrix: Matrix
  fill?: Rgb
}

/** Draws the pictures on a white page of `width` x `height` and writes it as JPEG at `quality`. */
export type PageEncoder = (
  page: { width: number; height: number; draws: PageDraw[] },
  quality: number,
) => Promise<Uint8Array>

export const scanPage = async (
  pdf: Uint8Array,
  page: number,
  encode: PageEncoder,
  limits: Record<
    | 'maxSourcePixels'
    | 'maxDraws'
    | 'maxPageBytes'
    | 'quality'
    | 'retryQuality'
    | 'maxDimension'
    | 'maxPixels',
    number
  > = SCAN_LIMITS,
): Promise<ScanPage> => {
  try {
    // What the page's pictures inflate to, measured before the converter inflates anything.
    const check = await checkPageStreams(pdf, page, limits.maxSourcePixels)
    if (!check.ok) return { kind: 'page', page, ok: false, reason: check.reason }
    // One page at a time, as the PDF stores its pictures (no codec run yet).
    const raw = await rawPictures(pdf, page)
    const onPage = new Set(
      raw.refs.filter((r) => r.page === page && r.source !== 'vector').map((r) => r.id),
    )
    const images = raw.images.filter((i) => onPage.has(i.id))
    if (images.length === 0) return { kind: 'page', page, ok: false, reason: 'no-picture' }
    // THE DECODERS' BOUND: what every picture of the page would decode to, read from the streams'
    // own numbers before a pixel is made (the converter decodes them all).
    let pixels = 0
    for (const image of images) pixels += decodedPixels(image)
    if (!(pixels <= limits.maxSourcePixels))
      return { kind: 'page', page, ok: false, reason: 'too-large' }
    const usable = images.filter((i) => !i.error && i.width > 0 && i.height > 0)
    if (usable.length === 0) return { kind: 'page', page, ok: false, reason: 'failed' }
    const plan = placePage(
      await readPageLayout(pdf, page),
      usable.map((i) => ({
        id: i.id,
        width: i.width,
        height: i.height,
        format: 'raster',
        refs: raw.refs.filter((r) => r.id === i.id),
      })),
      page,
      limits.maxDimension,
      limits.maxPixels,
      { maxDraws: limits.maxDraws, maxDrawnPixels: limits.maxSourcePixels },
    )
    if (!plan) return { kind: 'page', page, ok: false, reason: 'no-picture' }
    const byId = new Map(usable.map((i) => [i.id, i]))
    // Each picture decoded once, at the largest size it is drawn: a picture drawn many times is
    // one source the draws share.
    const sizes = new Map<string, { width: number; height: number }>()
    for (const p of plan.placements) {
      const s = sizes.get(p.id)
      sizes.set(p.id, {
        width: Math.max(s?.width ?? 0, p.width),
        height: Math.max(s?.height ?? 0, p.height),
      })
    }
    let files: Awaited<ReturnType<typeof convertedPictures>> | undefined
    const sources = new Map<string, PageSource>()
    for (const [id, size] of sizes) {
      const image = byId.get(id)!
      if (readsHere(image)) {
        const gray = await grayPicture(image, size.width, size.height)
        sources.set(id, { kind: 'gray', ...gray, ...(image.imageMask ? { mask: true } : {}) })
        continue
      }
      files ??= await convertedPictures(pdf, page)
      const file = files.find((f) => f.id === id)
      if (!file) throw new Error('not converted')
      sources.set(id, {
        kind: 'encoded',
        bytes: file.bytes,
        mime: file.mime,
        width: image.width,
        height: image.height,
      })
    }
    const draws: PageDraw[] = plan.placements.map((p) => {
      const source = sources.get(p.id)!
      const mask = source.kind === 'gray' && source.mask
      return {
        source,
        matrix: sourceMatrix(p.matrix, source.width, source.height),
        ...(mask && p.fill ? { fill: p.fill } : {}),
      }
    })
    const size = { width: plan.width, height: plan.height }
    let bytes = await encode({ ...size, draws }, limits.quality)
    if (bytes.length > limits.maxPageBytes)
      bytes = await encode({ ...size, draws }, limits.retryQuality)
    if (bytes.length > limits.maxPageBytes)
      return { kind: 'page', page, ok: false, reason: 'too-large' }
    return {
      kind: 'page',
      page,
      ok: true,
      bytes,
      mediaType: 'image/jpeg',
      ...size,
      ...(plan.largestOnly ? { largestOnly: true as const } : {}),
    }
  } catch {
    return { kind: 'page', page, ok: false, reason: 'failed' }
  }
}
