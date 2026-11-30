// A scanned page's pictures as pixels, with the decoders' work bounded BEFORE they run. The
// pictures come from `@dudko.dev/pdf-to-md-core`'s WebAssembly as the PDF stores them (its raw
// `extractImages`: lossless filters undone - only after `scan.check.ts` measured what each
// inflates to -, CCITT / JBIG2 / JPEG / JPEG 2000 still encoded), so what a decoder would make is
// known from the streams' own numbers first: CCITT's /Columns and /Rows (what its decoder fills,
// whatever /Width and /Height say), a JBIG2 stream's segment headers, a JPEG's frame header, a
// JPEG 2000's boxes and SIZ. A black-and-white or gray picture is then decoded here (the
// converter's codecs) and scaled down by area averaging straight from its samples - a 600 dpi
// page is never 35 MP of RGBA in memory; anything else (colour, a picture with a mask, JPEG 2000)
// is the converter's file, decoded by the browser. Pure but for the WebAssembly; the worker draws
// (`scan.worker.ts`).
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

/**
 * Pixels counted as the browser holds them: four samples a pixel (RGBA). A gray, RGB or CMYK
 * picture is its pixels; one of more than four components counts once per four.
 */
const perPixel = (components: number) => Math.max(1, Math.ceil(components / 4))

/** A JPEG's pixels from its frame header (SOFn), or undefined (none, or a size of 0). */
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
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = u16(b, i + 5)
      const width = u16(b, i + 7)
      // A height of 0 is given later (a DNL marker): the size is not known before decoding.
      if (height === 0 || width === 0) return undefined
      return width * height * perPixel(b[i + 9])
    }
    if (marker === 0xda || length < 2) return undefined
    i += 2 + length
  }
  return undefined
}

/** The SIZ right at `at` (SOC then SIZ): the image's size and components, or undefined. */
const sizAt = (b: Uint8Array, at: number) => {
  if (at + 42 > b.length) return undefined
  if (b[at] !== 0xff || b[at + 1] !== 0x4f || b[at + 2] !== 0xff || b[at + 3] !== 0x51)
    return undefined
  const s = at + 4
  // Lsiz, Rsiz, then Xsiz, Ysiz, XOsiz, YOsiz, four tile fields, Csiz.
  const width = u32(b, s + 4) - u32(b, s + 12)
  const height = u32(b, s + 8) - u32(b, s + 16)
  const components = u16(b, s + 36)
  if (!(width > 0 && height > 0 && components > 0)) return undefined
  return { width, height, components }
}

/**
 * A JPEG 2000's pixels, or undefined. A bare codestream: its SIZ at the start. A JP2 file: its
 * boxes walked - the signature, ONE `jp2c` box whose contents start with SOC + SIZ, and the
 * `ihdr` of its `jp2h` header saying the same size and components; anything else is not read
 * (a SIZ found anywhere else - inside an XML box, say - is somebody's, not the decoder's).
 */
export const jpxPixels = (b: Uint8Array): number | undefined => {
  const pixels = (s: { width: number; height: number; components: number }) =>
    s.width * s.height * perPixel(s.components)
  const bare = sizAt(b, 0)
  if (bare) return pixels(bare)
  // The JP2 signature box: 0000000C 'jP  ' 0D0A870A.
  if (u32(b, 0) !== 12 || u32(b, 4) !== 0x6a502020 || u32(b, 8) !== 0x0d0a870a) return undefined
  let ihdr: { width: number; height: number; components: number } | undefined
  let siz: ReturnType<typeof sizAt>
  let codestreams = 0
  // Each box is at least its 8-byte header long: the walk ends.
  for (let at = 12; at + 8 <= b.length;) {
    let length = u32(b, at)
    const type = u32(b, at + 4)
    let head = 8
    if (length === 1) {
      if (at + 16 > b.length || u32(b, at + 8) !== 0) return undefined
      length = u32(b, at + 12)
      head = 16
    } else if (length === 0) length = b.length - at
    if (length < head || at + length > b.length) return undefined
    if (type === 0x6a703268 /* jp2h */) {
      // Its first box is ihdr: HEIGHT, WIDTH, NC.
      const h = at + head
      if (u32(b, h + 4) !== 0x69686472 || h + 18 > at + length) return undefined
      ihdr = { height: u32(b, h + 8), width: u32(b, h + 12), components: u16(b, h + 16) }
    } else if (type === 0x6a703263 /* jp2c */) {
      codestreams++
      siz = sizAt(b, at + head)
    }
    at += length
  }
  if (codestreams !== 1 || !siz || !ihdr) return undefined
  if (ihdr.width !== siz.width || ihdr.height !== siz.height || ihdr.components !== siz.components)
    return undefined
  return pixels(siz)
}

/** What a JBIG2 stream may make, refused past it: the bounds of `jbig2Pixels`. */
export const JBIG2_LIMITS = {
  /** Symbols a symbol dictionary exports or defines. */
  maxSymbols: 65_536,
  /** Symbols a text region places. */
  maxInstances: 1 << 20,
  /** All its regions together, as times the picture's /Width x /Height. */
  regionsPerPage: 16,
  /** Segments of one stream (globals and the image's). */
  maxSegments: 65_536,
} as const

/**
 * What JBIG2's decoder will allocate, read from the segment headers of the image's stream and its
 * `/JBIG2Globals` BEFORE it runs - for the converter's decoder fills the page its stream
 * describes, whatever `/Width` and `/Height` say (a 64 x 64 picture whose page said 46000 x 46000
 * took it 37 s). Every size it has a number for - the page, each region, a halftone grid, a
 * pattern dictionary - must fit the picture's `/Width` x `/Height`, which is then what it counts;
 * all regions together at most `regionsPerPage` times that; the symbols and instances counted.
 * Undefined: refused - a page of unknown height, a segment of unknown length, one cut short, too
 * large, or a header that does not parse. (A symbol's own size is coded inside the arithmetic
 * data, not in a header: past the counts, it is not known before decoding.)
 */
export const jbig2Pixels = (
  data: Uint8Array,
  globals: Uint8Array | undefined,
  width: number,
  height: number,
): number | undefined => {
  const area = width * height
  if (!(area > 0)) return undefined
  let pageW = width
  let pageH = height
  let regions = 0
  let segments = 0
  const walk = (b: Uint8Array): boolean => {
    for (let at = 0; at < b.length;) {
      if (++segments > JBIG2_LIMITS.maxSegments) return false
      if (at + 6 > b.length) return false
      const number = u32(b, at)
      const flags = b[at + 4]
      const type = flags & 0x3f
      const pageWide = (flags & 0x40) !== 0
      let p = at + 5
      // Referred-to segments: a count of 0-4 in the top 3 bits, or 7 and a 29-bit count.
      let count = b[p] >> 5
      if (count === 7) {
        if (p + 4 > b.length) return false
        count = u32(b, p) & 0x1fffffff
        p += 4 + Math.ceil((count + 1) / 8)
      } else if (count > 4) return false
      else p += 1
      p += count * (number <= 256 ? 1 : number <= 65536 ? 2 : 4)
      p += pageWide ? 4 : 1
      if (p + 4 > b.length) return false
      const length = u32(b, p)
      p += 4
      // A segment past the stream's end - an unknown length (0xffffffff, an immediate generic
      // region read to its end marker) is one - is not measured.
      if (p + length > b.length) return false
      const d = p
      const regionArea = () => {
        if (length < 17) return false
        // An unknown height (0xffffffff) is larger than any page.
        const w = u32(b, d)
        const h = u32(b, d + 4)
        if (w > pageW || h > pageH) return false
        regions += w * h
        return regions <= JBIG2_LIMITS.regionsPerPage * area
      }
      switch (type) {
        case 48: {
          // Page information: its size is what the decoder allocates and fills; an unknown
          // height (0xffffffff, a striped page) is larger than any picture.
          if (length < 19) return false
          const w = u32(b, d)
          const h = u32(b, d + 4)
          if (w > width || h > height) return false
          pageW = w
          pageH = h
          break
        }
        case 0: {
          // Symbol dictionary: its flags, the AT pixels, then the exported and new counts.
          if (length < 2) return false
          const f = u16(b, d)
          const huffman = (f & 1) !== 0
          const refAgg = (f & 2) !== 0
          const template = (f >> 10) & 3
          const refTemplate = (f >> 12) & 1
          let q = d + 2 + (huffman ? 0 : template === 0 ? 8 : 2)
          q += refAgg && refTemplate === 0 ? 4 : 0
          if (q + 8 > d + length) return false
          if (u32(b, q) > JBIG2_LIMITS.maxSymbols || u32(b, q + 4) > JBIG2_LIMITS.maxSymbols)
            return false
          break
        }
        case 4:
        case 6:
        case 7: {
          // Text region: the region, its flags, maybe Huffman flags and refinement AT, instances.
          if (!regionArea() || length < 19) return false
          const f = u16(b, d + 17)
          let q = d + 19 + ((f & 1) !== 0 ? 2 : 0)
          q += (f & 2) !== 0 && (f & 0x8000) === 0 ? 4 : 0
          if (q + 4 > d + length || u32(b, q) > JBIG2_LIMITS.maxInstances) return false
          break
        }
        case 16: {
          // Pattern dictionary: GRAYMAX + 1 patterns of HDPW x HDPH.
          if (length < 7) return false
          const patterns = (u32(b, d + 3) + 1) * b[d + 1] * b[d + 2]
          if (patterns > area) return false
          break
        }
        case 20:
        case 22:
        case 23: {
          // Halftone region: the region, and its grid HGW x HGH.
          if (!regionArea() || length < 38) return false
          if (u32(b, d + 18) * u32(b, d + 22) > area) return false
          break
        }
        case 36:
        case 38:
        case 39:
        case 40:
        case 42:
        case 43:
          // Generic and refinement regions: the region is what is decoded.
          if (!regionArea()) return false
          break
      }
      at = p + length
    }
    return true
  }
  if (globals && !walk(globals)) return undefined
  if (!walk(data)) return undefined
  return area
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
    case 'jbig2':
      return jbig2Pixels(p.data, p.decodeParms?.jbig2Globals, p.width, p.height) ?? Infinity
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
 * and the encoded streams' headers - never from a decoder. Infinity: a header that cannot be
 * read, or a stream that asks for more than its picture.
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

/** Whether this picture is read here (black and white, or gray, with no mask of its own). */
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
