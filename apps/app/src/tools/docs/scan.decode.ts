// A scanned page's pictures as pixels, with the decoders' work bounded BEFORE they run. The
// pictures come from `@dudko.dev/pdf-to-md-core`'s WebAssembly as the PDF stores them (its raw
// `extractImages`: lossless filters undone, CCITT / JBIG2 / JPEG / JPEG 2000 still encoded), so the
// pixels a decoder would make are known from the PDF's own numbers first - CCITT's /Columns and
// /Rows (what its decoder fills, whatever /Width and /Height say), a JPEG's or a JPEG 2000's own
// header. A black-and-white or gray picture is then decoded here (the converter's codecs) and
// scaled down by area averaging straight from its samples - a 600 dpi page is never 35 MP of RGBA
// in memory; anything else (colour, a mask, JPEG 2000) is the converter's file, decoded by the
// browser. Pure but for the WebAssembly; the worker draws (`scan.worker.ts`).
import { init } from '@dudko.dev/pdf-to-md-core'
import { extractImages, initCodecs, type Codecs } from '@dudko.dev/pdf-to-md-core/images'
import {
  __wbg_reset_state as resetState,
  extractImages as rawExtractImages,
  type RawImage,
  type RawImageSet,
  type RawMask,
} from '@dudko.dev/pdf-to-md-core/wasm/pdf_to_md.js'

/** The page's pictures as stored, one page at a time; a trap restarts the module (as the converter does). */
export const rawPictures = async (pdf: Uint8Array, page: number): Promise<RawImageSet> => {
  await init()
  try {
    return rawExtractImages(pdf, { pages: [page], vectors: false })
  } catch (err) {
    if (err instanceof WebAssembly.RuntimeError || err instanceof RangeError) {
      try {
        resetState()
      } catch {
        // the module still answers; it has lost memory
      }
    }
    throw err
  }
}

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1]
const u32 = (b: Uint8Array, i: number) =>
  ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]

/** A JPEG's size from its frame header (SOFn), or undefined. */
export const jpegPixels = (b: Uint8Array): number | undefined => {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return undefined
    const marker = b[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const length = u16(b, i + 2)
    // SOF0-15 but DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return u16(b, i + 5) * u16(b, i + 7) * Math.max(1, b[i + 9])
    if (marker === 0xda || length < 2) return undefined
    i += 2 + length
  }
  return undefined
}

/** A JPEG 2000's samples from its codestream's SIZ (inside a JP2 file or bare), or undefined. */
export const jpxPixels = (b: Uint8Array): number | undefined => {
  // The codestream starts with SOC (FF4F) then SIZ (FF51); a JP2 file has it in its jp2c box.
  const end = Math.min(b.length - 42, 1 << 20)
  for (let i = 0; i < end; i++) {
    if (b[i] === 0xff && b[i + 1] === 0x4f && b[i + 2] === 0xff && b[i + 3] === 0x51) {
      const s = i + 4
      // Lsiz, Rsiz, then Xsiz, Ysiz, XOsiz, YOsiz, four tile fields, Csiz.
      const x = u32(b, s + 4) - u32(b, s + 12)
      const y = u32(b, s + 8) - u32(b, s + 16)
      const components = u16(b, s + 36)
      return x > 0 && y > 0 ? x * y * Math.max(1, components) : undefined
    }
  }
  return undefined
}

/** CCITT's grid: /Columns (default 1728) by /Rows (default: the picture's height). */
const ccittGrid = (p: Pick<RawImage, 'decodeParms' | 'height'>): [number, number] => [
  p.decodeParms?.columns ?? 1728,
  p.decodeParms?.rows && p.decodeParms.rows > 0 ? p.decodeParms.rows : p.height,
]

const pixelsOf = (p: Pick<RawMask, 'codec' | 'width' | 'height' | 'data' | 'decodeParms'>) => {
  switch (p.codec) {
    case 'ccitt': {
      const [c, r] = ccittGrid(p)
      return c * r
    }
    case 'jpeg':
      return jpegPixels(p.data) ?? Infinity
    case 'jpx':
      return jpxPixels(p.data) ?? Infinity
    default:
      return p.width * p.height
  }
}

/**
 * The pixels decoding this picture would make, its masks included, from the PDF's own numbers
 * and the encoded streams' headers - never from a decoder. Infinity: a header that cannot be read.
 */
export const decodedPixels = (image: RawImage): number => {
  let n = pixelsOf(image)
  if (image.codec === 'jpeg' || image.codec === 'jpx') {
    // The dictionary's numbers count too: the converter writes a file of that size.
    n = Math.max(n, image.width * image.height)
  }
  for (const mask of [image.softMask, image.stencilMask]) if (mask) n += pixelsOf(mask)
  return n
}

const inverted = (decode?: number[]) =>
  !!decode && decode.length >= 2 && decode[0] === 1 && decode[1] === 0

/** Samples a picture of ours is read from: packed rows, `bpc` bits each, gray. */
interface Samples {
  data: Uint8Array
  width: number
  height: number
  bpc: number
  /** 0 is white rather than black (`/Decode [1 0]`). */
  invert: boolean
}

/** Whether this picture is read here (black and white, or gray, with no mask). */
export const readsHere = (image: RawImage): boolean => {
  if (image.softMask || image.stencilMask) return false
  if (image.codec === 'ccitt' || image.codec === 'jbig2')
    return image.imageMask || image.colorSpace.kind !== 'indexed'
  return (
    image.codec === 'raw' &&
    (image.imageMask || image.colorSpace.kind === 'gray') &&
    [1, 2, 4, 8, 16].includes(image.imageMask ? 1 : image.bitsPerComponent)
  )
}

/**
 * A picture's samples: CCITT and JBIG2 through the converter's codecs (bits with 0 for black, as
 * their filters deliver), raw ones as they are. A stencil mask paints black where a sample is 0
 * (1 with `/Decode [1 0]`) - the same rule as a gray sample's.
 */
const samplesOf = (image: RawImage, codecs: Codecs): Samples => {
  const invert = inverted(image.decode)
  if (image.codec === 'ccitt') {
    const [columns, rows] = ccittGrid(image)
    const p = image.decodeParms ?? {}
    const data = codecs.decodeCcitt(
      image.data,
      columns,
      rows,
      p.k ?? 0,
      p.blackIs1 ?? false,
      p.encodedByteAlign ?? false,
      p.endOfLine ?? false,
      p.endOfBlock ?? true,
    )
    return { data, width: columns, height: rows, bpc: 1, invert }
  }
  if (image.codec === 'jbig2') {
    const data = codecs.decodeJbig2(
      image.data,
      image.decodeParms?.jbig2Globals,
      image.width,
      image.height,
    )
    return { data, width: image.width, height: image.height, bpc: 1, invert }
  }
  const bpc = image.imageMask ? 1 : image.bitsPerComponent
  return { data: image.data, width: image.width, height: image.height, bpc, invert }
}

/**
 * Gray samples scaled down (never up) to `width` x `height` by area averaging: each pixel made is
 * the mean of the samples it covers, so thin strokes of a 1-bit scan become gray, not gaps. One
 * row of sums at a time; the samples are read where they are, packed.
 */
export const downscaleGray = (s: Samples, width: number, height: number): Uint8Array => {
  const w = Math.max(1, Math.min(width, s.width))
  const h = Math.max(1, Math.min(height, s.height))
  const out = new Uint8Array(w * h)
  const stride = Math.ceil((s.width * s.bpc) / 8)
  const max = (1 << Math.min(s.bpc, 8)) - 1
  const column = new Uint32Array(s.width)
  const perColumn = new Uint32Array(w)
  for (let x = 0; x < s.width; x++) {
    column[x] = Math.floor((x * w) / s.width)
    perColumn[column[x]]++
  }
  const sums = new Float64Array(w)
  let row = 0
  let rows = 0
  const flush = () => {
    for (let x = 0; x < w; x++) {
      const mean = sums[x] / (perColumn[x] * rows)
      out[row * w + x] = Math.round(s.invert ? 255 - mean : mean)
      sums[x] = 0
    }
  }
  for (let y = 0; y < s.height; y++) {
    const oy = Math.floor((y * h) / s.height)
    if (oy !== row) {
      flush()
      row = oy
      rows = 0
    }
    rows++
    const base = y * stride
    const { data, bpc } = s
    if (bpc === 8) {
      for (let x = 0; x < s.width; x++) sums[column[x]] += data[base + x] ?? 0
    } else if (bpc === 16) {
      for (let x = 0; x < s.width; x++) sums[column[x]] += data[base + x * 2] ?? 0
    } else if (bpc === 1) {
      for (let x = 0; x < s.width; x++)
        if (((data[base + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) sums[column[x]] += 255
    } else {
      const perByte = 8 / bpc
      for (let x = 0; x < s.width; x++) {
        const byte = data[base + Math.floor(x / perByte)] ?? 0
        const v = (byte >> (8 - bpc * ((x % perByte) + 1))) & max
        sums[column[x]] += (v * 255) / max
      }
    }
  }
  flush()
  return out
}

/** The converter's codecs, loaded once (a module of their own, fetched the first time). */
let codecs: Promise<Codecs> | undefined
const loadCodecs = () =>
  (codecs ??= initCodecs().catch((err) => {
    codecs = undefined
    throw err
  }))

/** A picture of ours as gray pixels at (at most) `width` x `height`. */
export const grayPicture = async (
  image: RawImage,
  width: number,
  height: number,
): Promise<{ data: Uint8Array; width: number; height: number }> => {
  const needs = image.codec === 'ccitt' || image.codec === 'jbig2'
  const s = samplesOf(image, needs ? await loadCodecs() : (undefined as unknown as Codecs))
  const w = Math.max(1, Math.min(width, s.width))
  const h = Math.max(1, Math.min(height, s.height))
  return { data: downscaleGray(s, w, h), width: w, height: h }
}

/** The converter's files of the page (PNG / JPEG), for the pictures not read here. */
export const convertedPictures = async (pdf: Uint8Array, page: number) =>
  (await extractImages(pdf, { pages: [page], vectors: false })).images
