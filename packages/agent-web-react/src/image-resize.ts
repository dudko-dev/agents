/**
 * Downscale an image in the browser before it goes to a model. Providers bill
 * images by their pixel size and resize anything over ~1.15 MP / 1568 px on
 * the long edge themselves — sending more only costs upload time and, for
 * some providers, tokens. GIF and SVG are left as they are.
 */
export interface DownscaleOptions {
  /** Longest edge in pixels (default 1568). */
  maxDimension?: number
  /** Total pixels (default 1 150 000). */
  maxPixels?: number
  /** JPEG/WebP quality 0..1 (default 0.9). */
  quality?: number
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement

const canvasOf = (w: number, h: number): AnyCanvas | undefined => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  }
  return undefined
}

const toBlob = (canvas: AnyCanvas, type: string, quality: number): Promise<Blob | null> =>
  'convertToBlob' in canvas
    ? canvas.convertToBlob({ type, quality })
    : new Promise((resolve) => canvas.toBlob(resolve, type, quality))

/** A picture's size in pixels, as its file declares it. */
export interface ImageSize {
  width: number
  height: number
}

const WINDOW = 64 * 1024
// JPEG markers that start a frame and carry its size (SOF0-15 but DHT, JPG and DAC).
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

/**
 * A picture's size in pixels read from its file's header - a few small reads, nothing decoded -
 * for PNG, JPEG and WebP (by their bytes, whatever the file's type says). undefined for any
 * other format, a header that does not add up, or a file that cannot be read: the caller then
 * goes by the bytes alone. Never throws.
 */
export const imageSizeOf = async (file: Blob): Promise<ImageSize | undefined> => {
  let at = 0
  let buf = new Uint8Array(0)
  /** `length` bytes from `start` (a 64 KB window is read at a time), or undefined past the end. */
  const read = async (start: number, length: number): Promise<Uint8Array | undefined> => {
    if (start < 0 || start + length > file.size) return undefined
    if (start < at || start + length > at + buf.length) {
      at = start
      buf = new Uint8Array(
        await file
          .slice(start, Math.min(file.size, start + Math.max(WINDOW, length)))
          .arrayBuffer(),
      )
    }
    return buf.subarray(start - at, start - at + length)
  }
  const sized = (width: number, height: number): ImageSize | undefined =>
    width > 0 && height > 0 ? { width, height } : undefined
  try {
    const head = await read(0, 30)
    if (!head) return undefined
    const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!
    const u32be = (b: Uint8Array, i: number) => u16be(b, i) * 0x10000 + u16be(b, i + 2)
    const ascii = (b: Uint8Array, i: number, n: number) =>
      String.fromCharCode(...Array.from(b.subarray(i, i + n)))
    // PNG: the signature, then IHDR - always the first chunk.
    if (ascii(head, 1, 3) === 'PNG' && head[0] === 0x89 && ascii(head, 12, 4) === 'IHDR')
      return sized(u32be(head, 16), u32be(head, 20))
    // WebP: RIFF … WEBP, then its first chunk - lossy (VP8), lossless (VP8L) or extended (VP8X).
    if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') {
      const chunk = ascii(head, 12, 4)
      const u16le = (i: number) => head[i]! | (head[i + 1]! << 8)
      const u24le = (i: number) => u16le(i) | (head[i + 2]! << 16)
      if (chunk === 'VP8X') return sized(u24le(24) + 1, u24le(27) + 1)
      if (chunk === 'VP8L' && head[20] === 0x2f) {
        const bits = (u16le(21) | (u16le(23) << 16)) >>> 0
        return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      if (chunk === 'VP8 ' && head[23] === 0x9d && head[24] === 0x01 && head[25] === 0x2a)
        return sized(u16le(26) & 0x3fff, u16le(28) & 0x3fff)
      return undefined
    }
    // JPEG: walk the segments (EXIF, XMP, ICC… each up to 64 KB, any number) to the frame header.
    if (head[0] === 0xff && head[1] === 0xd8) {
      let p = 2
      for (let segments = 0; segments < 4096; segments++) {
        const m = await read(p, 4)
        if (!m || m[0] !== 0xff) return undefined
        const marker = m[1]!
        if (marker === 0xff) {
          p += 1 // a fill byte
          continue
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
          p += 2 // a marker without a length
          continue
        }
        if (marker === 0xd9 || marker === 0xda) return undefined // image data before any frame
        const length = u16be(m, 2)
        if (length < 2) return undefined
        if (SOF.has(marker)) {
          const frame = await read(p + 4, 5)
          return frame ? sized(u16be(frame, 3), u16be(frame, 1)) : undefined
        }
        p += 2 + length
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

/** The image, smaller when it is larger than the limits; the original otherwise. */
export const downscaleImage = async (file: Blob, opts: DownscaleOptions = {}): Promise<Blob> => {
  const maxDimension = opts.maxDimension ?? 1568
  const maxPixels = opts.maxPixels ?? 1_150_000
  if (
    typeof createImageBitmap !== 'function' ||
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    file.type === 'image/svg+xml'
  ) {
    return file
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file // a format the browser can't decode: send it as it is
  }
  const { width, height } = bitmap
  const scale = Math.min(
    1,
    maxDimension / Math.max(width, height),
    Math.sqrt(maxPixels / Math.max(1, width * height)),
  )
  if (scale >= 1) {
    bitmap.close()
    return file
  }
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = canvasOf(w, h)
  const ctx = canvas?.getContext('2d') as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null
    | undefined
  if (!canvas || !ctx) {
    bitmap.close()
    return file
  }
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  // Screenshots (PNG) stay lossless so text stays readable; photos go to JPEG.
  const type = file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg'
  const out = await toBlob(canvas, type, opts.quality ?? 0.9)
  return out && out.size < file.size ? out : file
}
