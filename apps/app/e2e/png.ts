import { inflateSync } from 'node:zlib'
import type { Locator, Page } from '@playwright/test'

/**
 * Colours read off a screenshot - what the person sees - rather than a computed style of a
 * document inside the frames: a canvas the browser paints between two documents is in no style.
 * A copy of the React package's `e2e/png.ts` (the two e2e suites share no files).
 * A small PNG reader for Playwright's screenshots (8-bit RGB / RGBA, not interlaced), so no new
 * dependency and nothing that runs under the page's CSP.
 */

export type Rgb = [number, number, number]

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export const decodePng = (
  png: Buffer,
): { width: number; height: number; pixel: (x: number, y: number) => Rgb } => {
  let pos = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat: Buffer[] = []
  while (pos < png.length) {
    const length = png.readUInt32BE(pos)
    const type = png.toString('latin1', pos + 4, pos + 8)
    const data = png.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const depth = data[8]
      const colour = data[9]
      if (depth !== 8 || data[12] !== 0 || (colour !== 2 && colour !== 6)) {
        throw new Error('unsupported PNG')
      }
      channels = colour === 6 ? 4 : 3
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[y * stride + i - channels] : 0
      const b = y > 0 ? out[(y - 1) * stride + i] : 0
      const c = y > 0 && i >= channels ? out[(y - 1) * stride + i - channels] : 0
      const x = line[i]
      out[y * stride + i] =
        filter === 0
          ? x
          : filter === 1
            ? x + a
            : filter === 2
              ? x + b
              : filter === 3
                ? x + ((a + b) >> 1)
                : x + paeth(a, b, c)
    }
  }
  return {
    width,
    height,
    pixel: (x, y) => {
      const i = Math.round(y) * stride + Math.round(x) * channels
      return [out[i], out[i + 1], out[i + 2]]
    },
  }
}

/**
 * The colours at `points` (CSS pixels from the element's top-left; negative = from the right /
 * bottom edge), read off a screenshot of the element's box.
 */
export const pixelsOf = async (
  page: Page,
  element: Locator,
  points: [number, number][],
): Promise<Rgb[]> => {
  const box = await element.boundingBox()
  if (!box) throw new Error('not drawn')
  const image = decodePng(await page.screenshot({ clip: box }))
  const scale = image.width / box.width
  return points.map(([x, y]) =>
    image.pixel(
      (x < 0 ? box.width + x : x) * scale,
      Math.min((y < 0 ? box.height + y : y) * scale, image.height - 1),
    ),
  )
}

/** Perceived lightness, 0 - 255. */
export const lightness = ([r, g, b]: Rgb): number => 0.299 * r + 0.587 * g + 0.114 * b

/** `#rrggbb` / `rgb(r, g, b)` as a colour. */
export const rgbOf = (css: string): Rgb => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css.trim())
  if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(css)
  if (!m) throw new Error(`not a colour: ${css}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** The largest difference of one channel. */
export const distance = (a: Rgb, b: Rgb): number =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
