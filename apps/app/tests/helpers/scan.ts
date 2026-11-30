import { inflateSync } from 'node:zlib'
import type { PageEncoder, PageSource } from '../../src/tools/docs/scan.page.ts'
import { scanPage } from '../../src/tools/docs/scan.page.ts'
import type { ScanMessage, ScanRequest } from '../../src/tools/docs/protocol.ts'
import { streamWorker } from './files.ts'

/** What the stand-in encoder was asked for. */
export interface EncodeCall {
  /** Each picture drawn: 'gray' (pixels made here) or the file's mime type. */
  sources: string[]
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
  return async (page, quality) => {
    const call = {
      sources: page.draws.map((d) => (d.source.kind === 'gray' ? 'gray' : d.source.mime)),
      width: page.width,
      height: page.height,
      quality,
    }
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

/** A PNG as gray samples (8-bit gray, gray + alpha over white, RGB; or 1-bit gray), for the tests. */
export const decodePngGray = (
  png: Uint8Array,
): { data: Uint8Array; width: number; height: number } => {
  const b = Buffer.from(png)
  let at = 8
  let width = 0
  let height = 0
  let depth = 0
  let type = 0
  const idat: Buffer[] = []
  while (at < b.length) {
    const len = b.readUInt32BE(at)
    const kind = b.toString('latin1', at + 4, at + 8)
    const body = b.subarray(at + 8, at + 8 + len)
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      depth = body[8]
      type = body[9]
    } else if (kind === 'IDAT') idat.push(body)
    at += 12 + len
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type] ?? 0
  if (!channels || (depth !== 8 && !(depth === 1 && type === 0))) throw new Error('png kind')
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = Math.max(1, (channels * depth) / 8)
  const stride = Math.ceil((width * channels * depth) / 8)
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[y * stride + x - bpp] : 0
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0
      const c = x >= bpp && y > 0 ? rows[(y - 1) * stride + x - bpp] : 0
      const p = a + up - c
      const pred = [
        0,
        a,
        up,
        (a + up) >> 1,
        Math.abs(p - a) <= Math.abs(p - up) && Math.abs(p - a) <= Math.abs(p - c)
          ? a
          : Math.abs(p - up) <= Math.abs(p - c)
            ? up
            : c,
      ][filter]
      rows[y * stride + x] = (line[x] + pred) & 0xff
    }
  }
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = y * stride
      if (depth === 1) data[y * width + x] = (rows[o + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0
      else if (type === 0) data[y * width + x] = rows[o + x]
      else if (type === 4) {
        const alpha = rows[o + x * 2 + 1] / 255
        data[y * width + x] = Math.round(rows[o + x * 2] * alpha + 255 * (1 - alpha))
      } else {
        const i = o + x * channels
        data[y * width + x] = Math.round((rows[i] + rows[i + 1] + rows[i + 2]) / 3)
      }
    }
  return { data, width, height }
}

const grayOf = (source: PageSource) =>
  source.kind === 'gray'
    ? source
    : (() => {
        if (source.mime !== 'image/png') throw new Error(`no decoder for ${source.mime} here`)
        return decodePngGray(source.bytes)
      })()

/** A rendered page, gray, as the worker would draw it (nearest sample: Node has no canvas). */
export interface RenderedPage {
  data: Uint8Array
  width: number
  height: number
}

/**
 * An encoder that DRAWS the page the way the worker does - white, then each picture by its
 * matrix, a stencil mask in its fill colour over what is below - into gray samples handed to
 * `onPage`, and answers short "JPEG" bytes.
 */
export const renderEncoder =
  (onPage: (page: RenderedPage) => void): PageEncoder =>
  async (page) => {
    const out = new Uint8Array(page.width * page.height).fill(255)
    for (const { source, matrix, fill } of page.draws) {
      const src = grayOf(source)
      // A stencil mask: its fill colour (as gray) where it paints, what is below where it does not.
      const mask = source.kind === 'gray' && source.mask
      const [red, green, blue] = fill ?? [0, 0, 0]
      const ink = Math.round(0.299 * red + 0.587 * green + 0.114 * blue)
      // The file may decode larger than the PDF says: it is drawn at the PDF's size.
      const sx = src.width / source.width
      const sy = src.height / source.height
      const [a, b, c, d, e, f] = matrix
      const det = a * d - b * c
      for (let y = 0; y < page.height; y++)
        for (let x = 0; x < page.width; x++) {
          const px = x + 0.5 - e
          const py = y + 0.5 - f
          const i = Math.floor(((d * px - c * py) / det) * sx)
          const j = Math.floor(((-b * px + a * py) / det) * sy)
          if (i >= 0 && j >= 0 && i < src.width && j < src.height) {
            const v = src.data[j * src.width + i]
            const at = y * page.width + x
            if (!mask) out[at] = v
            else {
              const alpha = 1 - v / 255
              out[at] = Math.round(out[at] * (1 - alpha) + ink * alpha)
            }
          }
        }
    }
    onPage({ data: out, width: page.width, height: page.height })
    return new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  }

/** The mean of a rendered page's samples in a box given as fractions of its size. */
export const meanIn = (p: RenderedPage, x0: number, y0: number, x1: number, y1: number): number => {
  let sum = 0
  let n = 0
  for (let y = Math.floor(y0 * p.height); y < Math.ceil(y1 * p.height); y++)
    for (let x = Math.floor(x0 * p.width); x < Math.ceil(x1 * p.width); x++) {
      sum += p.data[y * p.width + x]
      n++
    }
  return sum / n
}

/** A PDF object for `pdfOfObjects`: a dictionary, and the bytes of its stream if it is one. */
export type PdfObject = [string, (Uint8Array | string)?]

/**
 * A PDF with a classic xref of `objects` (object 1 is the catalog; `/Length` is written for each
 * stream) - one the converter reads as well as the layout reader. `junk` goes before object 1.
 */
export const pdfOfObjects = (objects: PdfObject[], junk: Uint8Array | string = ''): Uint8Array => {
  const bytes = (v: Uint8Array | string) => (typeof v === 'string' ? Buffer.from(v, 'latin1') : v)
  const parts: Uint8Array[] = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1'), bytes(junk)]
  let length = parts.reduce((n, p) => n + p.length, 0)
  const offsets: number[] = []
  const push = (b: Uint8Array) => {
    parts.push(b)
    length += b.length
  }
  objects.forEach(([dict, data], i) => {
    offsets.push(length)
    if (data === undefined) push(bytes(`${i + 1} 0 obj\n${dict}\nendobj\n`))
    else {
      const body = bytes(data)
      const head = `${dict.slice(0, dict.lastIndexOf('>>'))} /Length ${body.length} >>`
      push(bytes(`${i + 1} 0 obj\n${head}\nstream\n`))
      push(body)
      push(bytes('\nendstream\nendobj\n'))
    }
  })
  const xref = length
  push(
    bytes(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
        offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    ),
  )
  return new Uint8Array(Buffer.concat(parts))
}

/**
 * One page of 595 x 842 pt (objects 1-4: catalog, pages, page, content) drawing `content` with
 * `resources`; `more` are objects 5 on.
 */
export const onePagePdf = (
  content: Uint8Array | string,
  resources: string,
  more: PdfObject[],
  options: { page?: string; contentDict?: string; media?: string; junk?: string } = {},
): Uint8Array =>
  pdfOfObjects(
    [
      ['<< /Type /Catalog /Pages 2 0 R >>'],
      ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
      [
        `<< /Type /Page /Parent 2 0 R /MediaBox [${options.media ?? '0 0 595 842'}] /Resources << ${resources} >> /Contents 4 0 R ${options.page ?? ''} >>`,
      ],
      [options.contentDict ?? '<< >>', content],
      ...more,
    ],
    options.junk,
  )

/** JBIG2 segments (`jbig2Pixels`' input): a header with a one-byte page association, then data. */
export const jbig2Segment = (number: number, type: number, data: Uint8Array): Uint8Array => {
  const head = Buffer.alloc(11)
  head.writeUInt32BE(number, 0)
  head[4] = type
  head[5] = 0
  head[6] = 1
  head.writeUInt32BE(data.length, 7)
  return new Uint8Array(Buffer.concat([head, data]))
}

/** A JBIG2 page information segment's data: width, height, resolutions, flags, striping. */
export const jbig2PageInfo = (width: number, height: number): Uint8Array => {
  const b = Buffer.alloc(19)
  b.writeUInt32BE(width >>> 0, 0)
  b.writeUInt32BE(height >>> 0, 4)
  return new Uint8Array(b)
}

/** A JBIG2 generic region's data: its region info, template 0, the AT pixels, `coded` bytes. */
export const jbig2Generic = (width: number, height: number, coded = new Uint8Array(16)) => {
  const b = Buffer.alloc(17)
  b.writeUInt32BE(width >>> 0, 0)
  b.writeUInt32BE(height >>> 0, 4)
  return new Uint8Array(
    Buffer.concat([b, Buffer.from([0, 3, 0xff, 0xfd, 0xff, 2, 0xfe, 0xfe, 0xfe]), coded]),
  )
}
