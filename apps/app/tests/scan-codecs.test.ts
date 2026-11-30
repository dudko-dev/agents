import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { deflateSync, createDeflate } from 'node:zlib'
import { scanPage } from '../src/tools/docs/scan.page.ts'
import { SCAN_LIMITS } from '../src/tools/docs/scan.ts'
import { LAYOUT_LIMITS, readPageLayout } from '../src/tools/docs/scan.layout.ts'
import { placePage } from '../src/tools/docs/scan.place.ts'
import {
  JBIG2_LIMITS,
  decodedPixels,
  downscaleGray,
  jbig2Pixels,
  jpegPixels,
  jpxPixels,
  rawPictures,
} from '../src/tools/docs/scan.decode.ts'
import { CHECK_LIMITS, checkPageStreams } from '../src/tools/docs/scan.check.ts'
import { unfilter } from '../src/tools/docs/scan.filters.ts'
import type { PageDraw } from '../src/tools/docs/scan.page.ts'
import {
  fakeEncoder,
  jbig2Generic,
  jbig2PageInfo,
  jbig2Segment,
  meanIn,
  onePagePdf,
  renderEncoder,
  type EncodeCall,
  type RenderedPage,
} from './helpers/scan.ts'

/**
 * Scanned PDFs as scanners write them (`tests/fixtures/scans/`, made by `make-scans.py`: one
 * made-up page of text with a black square in its top-left corner): CCITT G4, JBIG2, 1-bit Flate
 * with /Decode [1 0], a stencil mask, 8-bit gray, JPEG 2000, pages turned by /Rotate, a page in
 * strips - each read as the page a viewer shows, upright. And the decoders' bound: what a picture
 * would decode to is read from the PDF's numbers before anything is decoded.
 */

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/scans/${name}.pdf`, import.meta.url)))

const render = async (pdf: Uint8Array, page = 1) => {
  let rendered: RenderedPage | undefined
  const out = await scanPage(
    pdf,
    page,
    renderEncoder((p) => (rendered = p)),
  )
  return { out, rendered }
}

/** Upright: the black square top left; the other corners white. */
const assertUpright = (p: RenderedPage | undefined, label: string) => {
  assert.ok(p, label)
  assert.ok(meanIn(p, 0.085, 0.06, 0.15, 0.1) < 40, `${label}: the square is not top left`)
  for (const [x0, y0] of [
    [0.9, 0.04],
    [0.9, 0.95],
    [0.01, 0.97],
  ])
    assert.ok(
      meanIn(p, x0, y0, x0 + 0.07, y0 + 0.03) > 240,
      `${label}: a dark corner at ${x0},${y0}`,
    )
}

describe('scanned PDFs as scanners write them: every page read, upright, at the size it is shown', () => {
  const a4 = [901, 1275] // A4 at 200 dpi, within 1568 px / 1.15 MP
  const cases: [string, number[], string][] = [
    ['ccitt-g4', a4, 'gray'],
    ['jbig2-generic', a4, 'gray'],
    ['flate-1bit-decode', a4, 'gray'],
    ['imagemask', a4, 'gray'],
    ['flate-gray8', [827, 1170], 'gray'],
    // /BlackIs1 true: the filter gives 1 for black, /Decode [1 0] paints it black.
    ['ccitt-blackis1', a4, 'gray'],
    // JPEG 2000 is the converter's PNG, decoded by the browser.
    ['jpx', [827, 1170], 'image/png'],
  ]
  for (const [name, size, source] of cases)
    test(name, async () => {
      const calls: EncodeCall[] = []
      assert.ok((await scanPage(fixture(name), 1, fakeEncoder(calls))).ok)
      assert.deepEqual(calls[0].sources, [source])
      const { out, rendered } = await render(fixture(name))
      assert.ok(out.ok)
      assert.deepEqual([out.width, out.height], size)
      assertUpright(rendered, name)
    })

  test('a page stored sideways stands up by its /Rotate - inherited (90) or its own (270), in object streams', async () => {
    for (const page of [1, 2]) {
      const { out, rendered } = await render(fixture('rotate'), page)
      assert.ok(out.ok)
      // Stored 2339 x 1654 (landscape); shown portrait.
      assert.deepEqual([out.width, out.height], [901, 1275])
      assertUpright(rendered, `rotate page ${page}`)
    }
    const layout = await readPageLayout(fixture('rotate'), 1)
    assert.equal(layout?.rotate, 90)
    assert.equal((await readPageLayout(fixture('rotate'), 2))?.rotate, 270)
  })

  test('a page written as four strips (drawn bottom first) is one page again', async () => {
    const calls: EncodeCall[] = []
    assert.ok((await scanPage(fixture('multi-strip'), 1, fakeEncoder(calls))).ok)
    assert.deepEqual(calls[0].sources, ['gray', 'gray', 'gray', 'gray'])
    const { out, rendered } = await render(fixture('multi-strip'))
    assert.ok(out.ok)
    assert.deepEqual([out.width, out.height], [901, 1275])
    assertUpright(rendered, 'multi-strip')
    // The same page as the one written whole, but for the strips' seams.
    const whole = (await render(fixture('ccitt-g4'))).rendered!
    let differ = 0
    for (let i = 0; i < whole.data.length; i++)
      if (Math.abs(whole.data[i] - rendered!.data[i]) > 64) differ++
    assert.ok(differ / whole.data.length < 0.01, `${differ} pixels differ`)
  })

  test('without a layout, the largest picture fills the page (as before), turned by nothing', () => {
    const pictures = [
      {
        id: 'big',
        width: 1000,
        height: 2000,
        format: 'png',
        refs: [{ page: 1, source: 'xobject' }],
      },
      { id: 'logo', width: 50, height: 50, format: 'png', refs: [{ page: 1, source: 'xobject' }] },
    ]
    const plan = placePage(undefined, pictures, 1, 1568, 1_150_000)
    assert.deepEqual(plan && [plan.width, plan.height, plan.placements.map((p) => p.id)], [
      758,
      1516,
      ['big'],
    ])
    // A transformation that is not a quarter turn: the same fallback, with the page's /Rotate.
    const skewed = placePage(
      {
        rotate: 90,
        box: [0, 0, 100, 200],
        draws: [{ id: 'big', matrix: [70, 70, -70, 70, 50, 0] }],
        incomplete: false,
      },
      pictures,
      1,
      1568,
      1_150_000,
    )
    assert.deepEqual(skewed && [skewed.width, skewed.height], [1516, 758])
  })
})

describe("THE DECODERS' BOUND: what a picture decodes to is read from the PDF before it is decoded", () => {
  test('a CCITT stream of 64 x 64 whose /Columns and /Rows ask for 60000 x 60000 is refused at once', async () => {
    const pdf = fixture('hostile')
    const raw = await rawPictures(pdf, 1)
    // /Width and /Height say 64; the decoder would fill /Columns x /Rows (3.6 GP, 450 MB of bits).
    assert.deepEqual([raw.images[0].width, raw.images[0].height], [64, 64])
    assert.equal(decodedPixels(raw.images[0]), 60000 * 60000)
    const calls: EncodeCall[] = []
    const started = Date.now()
    assert.deepEqual(await scanPage(pdf, 1, fakeEncoder(calls)), {
      kind: 'page',
      page: 1,
      ok: false,
      reason: 'too-large',
    })
    // The converter takes ~4 s and 450 MB to decode it: nothing was decoded.
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`)
    assert.equal(calls.length, 0)
    // A JBIG2 picture of 50000 x 50000: the same.
    assert.equal((await scanPage(pdf, 2, fakeEncoder(calls))).ok, false)
    assert.equal(calls.length, 0)
  })

  test('the bound is the page: exactly at it reads, one pixel under refuses (mutation check)', async () => {
    const pdf = fixture('ccitt-g4')
    const at = { ...SCAN_LIMITS, maxSourcePixels: 1654 * 2339 }
    assert.ok((await scanPage(pdf, 1, fakeEncoder(), at)).ok)
    const calls: EncodeCall[] = []
    const under = await scanPage(pdf, 1, fakeEncoder(calls), {
      ...at,
      maxSourcePixels: at.maxSourcePixels - 1,
    })
    assert.equal(under.ok, false)
    assert.equal(calls.length, 0)
    // Four strips count together.
    const strips = { ...SCAN_LIMITS, maxSourcePixels: 1654 * 2339 - 1 }
    assert.equal((await scanPage(fixture('multi-strip'), 1, fakeEncoder(), strips)).ok, false)
  })

  test('JPEG and JPEG 2000 by their own headers, in PIXELS (the dictionary when larger); masks count', () => {
    // SOI, an APP0 skipped, SOF0 of 3000 x 2000 x 3: 6 MP - a colour pixel is one pixel.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x07, 0xd0,
      0x0b, 0xb8, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    assert.equal(jpegPixels(jpeg), 3000 * 2000)
    assert.equal(jpegPixels(new Uint8Array([1, 2, 3])), undefined)
    // Five components count twice (four samples a pixel, as the browser holds one).
    const five = jpeg.slice()
    five[17] = 5
    assert.equal(jpegPixels(five), 3000 * 2000 * 2)
    // A height of 0 (given later by a DNL marker): not known before decoding - refused.
    const dnl = jpeg.slice()
    dnl[13] = 0
    dnl[14] = 0
    assert.equal(jpegPixels(dnl), undefined)
    const base = {
      id: 'x',
      bitsPerComponent: 8,
      colorSpace: { kind: 'gray' as const, components: 1 },
      imageMask: false,
    }
    assert.equal(
      decodedPixels({ ...base, codec: 'jpeg', width: 10, height: 10, data: dnl }),
      Infinity,
    )
    // A bare JPEG 2000 codestream: SOC + SIZ at its start (Xsiz - XOsiz by Ysiz - YOsiz).
    const siz = new Uint8Array(60)
    siz.set([0xff, 0x4f, 0xff, 0x51, 0, 41, 0, 0], 0)
    new DataView(siz.buffer).setUint32(8, 5000) // Xsiz
    new DataView(siz.buffer).setUint32(12, 4000) // Ysiz
    new DataView(siz.buffer).setUint32(16, 1000) // XOsiz
    new DataView(siz.buffer).setUint16(40, 3) // Csiz
    assert.equal(jpxPixels(siz), 4000 * 4000)
    // Not at the start: not a codestream, and not a JP2 file.
    const shifted = new Uint8Array(80)
    shifted.set(siz, 10)
    assert.equal(jpxPixels(shifted), undefined)
    assert.equal(jpxPixels(new Uint8Array(80)), undefined)
    assert.equal(
      decodedPixels({ ...base, codec: 'jpeg', width: 10, height: 10, data: jpeg }),
      6_000_000,
    )
    // An unreadable header is not trusted: refused.
    assert.equal(
      decodedPixels({ ...base, codec: 'jpx', width: 10, height: 10, data: new Uint8Array(80) }),
      Infinity,
    )
    assert.equal(
      decodedPixels({
        ...base,
        codec: 'raw',
        width: 10,
        height: 10,
        data: new Uint8Array(100),
        softMask: {
          codec: 'ccitt',
          width: 1,
          height: 1,
          bitsPerComponent: 1,
          data: new Uint8Array(),
          decodeParms: { columns: 2000, rows: 3000 },
        },
      }),
      100 + 6_000_000,
    )
  })

  test('the dictionary counts when it is the larger: a JPEG of 10 x 10 drawn as 7000 x 7000 (mutation check)', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x0a, 0x00, 0x0a, 0x03, 0, 0, 0, 0, 0, 0, 0,
      0, 0,
    ])
    assert.equal(jpegPixels(jpeg), 100)
    const image = {
      id: 'x',
      bitsPerComponent: 8,
      colorSpace: { kind: 'rgb' as const, components: 3 },
      imageMask: false,
      codec: 'jpeg' as const,
      width: 7000,
      height: 7000,
      data: jpeg,
    }
    // The converter writes the file at the dictionary's size: 49 MP, over the page's 40.
    assert.equal(decodedPixels(image), 49_000_000)
  })

  test('a 600 dpi A4 colour scan (35 MP) is within the bound, as it was before (pixels, not samples)', () => {
    // SOF0 of 4960 x 7016 x 3 (Y Cb Cr).
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x1b, 0x68, 0x13, 0x60, 0x03, 0, 0, 0, 0, 0, 0, 0,
      0, 0,
    ])
    const image = {
      id: 'x',
      bitsPerComponent: 8,
      colorSpace: { kind: 'rgb' as const, components: 3 },
      imageMask: false,
      codec: 'jpeg' as const,
      width: 4960,
      height: 7016,
      data: jpeg,
    }
    assert.equal(decodedPixels(image), 4960 * 7016)
    assert.ok(decodedPixels(image) <= SCAN_LIMITS.maxSourcePixels)
  })

  test('a stream of noise or a PDF cut short ends in bounded time, never a thrown error', async () => {
    const noise = Date.now()
    await scanPage(fixture('hostile'), 3, fakeEncoder())
    assert.ok(Date.now() - noise < 5000)
    const pdf = fixture('ccitt-g4')
    for (const cut of [0.3, 0.6, 0.95]) {
      const started = Date.now()
      const out = await scanPage(pdf.subarray(0, Math.floor(pdf.length * cut)), 1, fakeEncoder())
      assert.equal(out.kind, 'page')
      assert.ok(Date.now() - started < 5000)
    }
  })
})

describe('the pixels made here: 1-bit and gray samples, scaled down by area', () => {
  test('1-bit: each pixel the mean of what it covers; /Decode [1 0] inverts; never scaled up', () => {
    // 4 x 2: a black left half on row 0 (0 is black), white row 1.
    const s = {
      data: new Uint8Array([0b00110000, 0b11110000]),
      width: 4,
      height: 2,
      bpc: 1,
      invert: false,
    }
    assert.deepEqual([...downscaleGray(s, 4, 2)], [0, 0, 255, 255, 255, 255, 255, 255])
    assert.deepEqual([...downscaleGray(s, 2, 1)], [128, 255])
    assert.deepEqual([...downscaleGray({ ...s, invert: true }, 2, 1)], [128, 0])
    assert.equal(downscaleGray(s, 40, 20).length, 8)
  })
  test('2, 4, 8 and 16 bits', () => {
    assert.deepEqual(
      [
        ...downscaleGray(
          { data: new Uint8Array([0b00011011]), width: 4, height: 1, bpc: 2, invert: false },
          4,
          1,
        ),
      ],
      [0, 85, 170, 255],
    )
    assert.deepEqual(
      [
        ...downscaleGray(
          { data: new Uint8Array([0x0f]), width: 2, height: 1, bpc: 4, invert: false },
          2,
          1,
        ),
      ],
      [0, 255],
    )
    assert.deepEqual(
      [
        ...downscaleGray(
          { data: new Uint8Array([10, 30]), width: 2, height: 1, bpc: 8, invert: false },
          1,
          1,
        ),
      ],
      [20],
    )
    assert.deepEqual(
      [
        ...downscaleGray(
          { data: new Uint8Array([200, 0, 100, 0]), width: 2, height: 1, bpc: 16, invert: false },
          2,
          1,
        ),
      ],
      [200, 100],
    )
  })
})

/** A small PDF of the given objects (no xref: the reader finds objects by scanning). */
const pdfOf = (objects: string[], trailer = '<< /Root 1 0 R >>'): Uint8Array =>
  new TextEncoder().encode(
    `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n${trailer}\n%%EOF\n`,
  )
const stream = (body: string, dict = '') =>
  `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`
const image = stream(
  'x',
  '/Type /XObject /Subtype /Image /Width 10 /Height 10 /BitsPerComponent 8 /ColorSpace /DeviceGray',
)
const onePage = (content: string, page = '') => [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] /Resources << /XObject << /Im0 5 0 R /Fm0 6 0 R >> >> /Contents 4 0 R ${page}>>`,
  stream(content),
  image,
  stream(
    'q 2 0 0 2 0 0 cm /Im0 Do Q',
    '/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Matrix [1 0 0 1 5 5]',
  ),
]

describe("the page's layout: a bounded reader of somebody else's PDF", () => {
  test('q / Q / cm / Do, forms with their /Matrix, the CropBox inside the MediaBox', async () => {
    const layout = await readPageLayout(
      pdfOf(
        onePage('q 10 0 0 20 1 2 cm /Im0 Do Q 3 0 0 3 0 0 cm /Fm0 Do', '/CropBox [10 10 300 150]'),
      ),
      1,
    )
    assert.deepEqual(layout, {
      rotate: 0,
      box: [10, 10, 100, 150],
      draws: [
        { id: '5_0', matrix: [10, 0, 0, 20, 1, 2] },
        { id: '5_0', matrix: [6, 0, 0, 6, 15, 15] },
      ],
      incomplete: false,
    })
    // Flate content, and /Rotate -90 is 270.
    const objs = onePage('', '/Rotate -90')
    const body = deflateSync(Buffer.from('q 10 0 0 20 0 0 cm /Im0 Do Q')).toString('latin1')
    objs[3] = stream(body, '/Filter /FlateDecode')
    // Deflated bytes: written as latin1 (TextEncoder would make UTF-8 of them).
    const latin = Uint8Array.from(
      `%PDF-1.4\n${objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Root 1 0 R >>\n`,
      (c) => c.charCodeAt(0),
    )
    const flate = await readPageLayout(latin, 1)
    assert.equal(flate?.rotate, 270)
    assert.deepEqual(flate?.draws, [{ id: '5_0', matrix: [10, 0, 0, 20, 0, 0] }])
  })

  test('an inline image or an XObject it cannot read marks the layout incomplete (the fallback is used)', async () => {
    assert.equal(
      (await readPageLayout(pdfOf(onePage('BI /W 2 /H 2 /BPC 8 /CS /G ID \x00EI\x01 EI Q')), 1))
        ?.incomplete,
      true,
    )
    assert.equal((await readPageLayout(pdfOf(onePage('/Nope Do')), 1))?.incomplete, true)
  })

  test('hostile structure: a cycle in the page tree, too deep a tree, nesting, too many operators - undefined, quickly', async () => {
    const cycle = pdfOf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Pages /Kids [2 0 R] /Count 1 >>',
    ])
    assert.equal(await readPageLayout(cycle, 1), undefined)
    const deep: string[] = ['<< /Type /Catalog /Pages 2 0 R >>']
    for (let i = 2; i < 2 + LAYOUT_LIMITS.maxTreeDepth + 2; i++)
      deep.push(`<< /Type /Pages /Kids [${i + 1} 0 R] >>`)
    deep.push('<< /Type /Page >>')
    assert.equal(await readPageLayout(pdfOf(deep), 1), undefined)
    // One fewer level reads.
    const shallow = deep.slice(0, deep.length - 3).concat('<< /Type /Page >>')
    assert.ok(await readPageLayout(pdfOf(shallow), 1))
    // Nesting past the bound: the object is not read (here the page itself); just under reads.
    const deepArray = (n: number) => `/Deep ${'['.repeat(n)}${']'.repeat(n)} `
    assert.equal(
      await readPageLayout(pdfOf(onePage('/Im0 Do', deepArray(LAYOUT_LIMITS.maxNesting + 2))), 1),
      undefined,
    )
    assert.ok(
      await readPageLayout(pdfOf(onePage('/Im0 Do', deepArray(LAYOUT_LIMITS.maxNesting - 2))), 1),
    )
    // A tree whose every level lists the next twice: 2^30 visits without the cycle check.
    const fan: string[] = ['<< /Type /Catalog /Pages 2 0 R >>']
    for (let i = 2; i < 30; i++) fan.push(`<< /Type /Pages /Kids [${i + 1} 0 R ${i + 1} 0 R] >>`)
    fan.push('<< /Type /Page >>')
    const fanStarted = Date.now()
    assert.equal(await readPageLayout(pdfOf(fan), 2), undefined)
    assert.ok(Date.now() - fanStarted < 2000)
    // Too many operators: the drawing is not followed, the page's /Rotate and box still are.
    const started = Date.now()
    const many = onePage('q Q '.repeat(LAYOUT_LIMITS.maxOps / 2 + 10), '/Rotate 90')
    assert.deepEqual(await readPageLayout(pdfOf(many), 1), {
      rotate: 90,
      box: [0, 0, 100, 200],
      draws: [],
      incomplete: true,
    })
    assert.ok(Date.now() - started < 10_000)
    // An encrypted file's content cannot be read: incomplete, not a guess - its /Rotate holds.
    assert.deepEqual(
      await readPageLayout(
        pdfOf(onePage('/Im0 Do', '/Rotate 180'), '<< /Root 1 0 R /Encrypt 9 0 R >>'),
        1,
      ),
      { rotate: 180, box: [0, 0, 100, 200], draws: [], incomplete: true },
    )
  })

  test('a deflate bomb in a content stream stops at the budget', async () => {
    const objs = onePage('')
    const body = deflateSync(Buffer.alloc(LAYOUT_LIMITS.maxInflated + 1024, 0x20)).toString(
      'latin1',
    )
    objs[3] = stream(body, '/Filter /FlateDecode')
    const bomb = Uint8Array.from(
      `%PDF-1.4\n${objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Root 1 0 R >>\n`,
      (c) => c.charCodeAt(0),
    )
    assert.equal((await readPageLayout(bomb, 1))?.incomplete, true)
  })
})

/** RSS grown while `run` runs (sampled before and after: an allocation the decoder kept shows). */
const grown = async <T>(run: () => Promise<T>): Promise<{ value: T; mb: number; ms: number }> => {
  const before = process.memoryUsage().rss
  const started = Date.now()
  const value = await run()
  return {
    value,
    mb: (process.memoryUsage().rss - before) / 1048576,
    ms: Date.now() - started,
  }
}

const GRAY_64 = '/Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent'
const imageObject = (dict: string, data: Uint8Array): [string, Uint8Array] => [
  `<< /Type /XObject /Subtype /Image ${dict} >>`,
  data,
]
const pageOf = (dict: string, data: Uint8Array, content = 'q 595 0 0 842 0 0 cm /Im0 Do Q') =>
  onePagePdf(content, '/XObject << /Im0 5 0 R >>', [imageObject(dict, data)])

/** A zlib stream that inflates to `bytes` zeros, made a megabyte at a time. */
const zeros = (bytes: number): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const z = createDeflate({ level: 9 })
    const parts: Buffer[] = []
    z.on('data', (c: Buffer) => parts.push(c))
    z.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))))
    z.on('error', reject)
    const mb = Buffer.alloc(1 << 20)
    let left = bytes
    const pump = () => {
      while (left > 0) {
        const n = Math.min(left, mb.length)
        left -= n
        if (!z.write(mb.subarray(0, n))) return void z.once('drain', pump)
      }
      z.end()
    }
    pump()
  })

describe('JBIG2: what its decoder allocates, read from the segment headers BEFORE it runs', () => {
  const stream = (...segments: Uint8Array[]) => new Uint8Array(Buffer.concat(segments))
  const generic = (pageW: number, pageH: number, w = pageW, h = pageH) =>
    stream(
      jbig2Segment(0, 48, jbig2PageInfo(pageW, pageH)),
      jbig2Segment(1, 39, jbig2Generic(w, h)),
    )

  test('a 64 x 64 picture whose stream fills a page of 46000 x 46000: refused at once, nothing decoded', async () => {
    // Before: the bound saw 4096 pixels and the decoder ran 37 s (page and region 46000^2).
    assert.equal(jbig2Pixels(generic(46000, 46000), undefined, 64, 64), undefined)
    const pdf = pageOf(`${GRAY_64} 1 /Filter /JBIG2Decode`, generic(46000, 46000))
    const { value, mb, ms } = await grown(() => scanPage(pdf, 1, fakeEncoder()))
    assert.deepEqual(value, { kind: 'page', page: 1, ok: false, reason: 'too-large' })
    assert.ok(ms < 2000, `${ms} ms`)
    assert.ok(mb < 100, `${mb} MB`)
    // A page that fits, and a region larger than it (30000^2 on 64 x 64: 12.5 s before).
    assert.equal(jbig2Pixels(generic(64, 64), undefined, 64, 64), 4096)
    assert.equal(jbig2Pixels(generic(64, 64, 30000, 30000), undefined, 64, 64), undefined)
    // At the picture's size reads; one more row or column is refused (mutation check).
    assert.equal(jbig2Pixels(generic(64, 64), undefined, 64, 64), 64 * 64)
    assert.equal(jbig2Pixels(generic(64, 65), undefined, 64, 64), undefined)
    assert.equal(jbig2Pixels(generic(65, 64), undefined, 64, 64), undefined)
    assert.equal(jbig2Pixels(generic(64, 64, 64, 65), undefined, 64, 64), undefined)
  })

  test('a page of unknown height, a segment of unknown length, a stream cut short: refused', () => {
    assert.equal(jbig2Pixels(generic(64, 0xffffffff, 64, 64), undefined, 64, 64), undefined)
    const unknown = generic(64, 64)
    new DataView(unknown.buffer).setUint32(11 + 19 + 7, 0xffffffff)
    assert.equal(jbig2Pixels(unknown, undefined, 64, 64), undefined)
    assert.equal(jbig2Pixels(generic(64, 64).subarray(0, 40), undefined, 64, 64), undefined)
    // A segment whose length runs past the stream's end (its region info whole).
    const long = generic(64, 64)
    const dv = new DataView(long.buffer)
    dv.setUint32(11 + 19 + 7, dv.getUint32(11 + 19 + 7) + 100)
    assert.equal(jbig2Pixels(long, undefined, 64, 64), undefined)
  })

  test('segments: at most maxSegments in a stream (mutation check)', () => {
    const page = jbig2Segment(0, 48, jbig2PageInfo(64, 64))
    // End-of-page segments (type 49, no data) after the page information.
    const many = (n: number) =>
      stream(
        page,
        ...Array.from({ length: n - 1 }, (_, i) => jbig2Segment(i + 1, 49, new Uint8Array())),
      )
    assert.equal(jbig2Pixels(many(JBIG2_LIMITS.maxSegments), undefined, 64, 64), 4096)
    assert.equal(jbig2Pixels(many(JBIG2_LIMITS.maxSegments + 1), undefined, 64, 64), undefined)
  })

  test('regions together at most 16 pages: one more is refused (mutation check)', () => {
    const regions = (n: number) =>
      stream(
        jbig2Segment(0, 48, jbig2PageInfo(64, 64)),
        ...Array.from({ length: n }, (_, i) => jbig2Segment(i + 1, 39, jbig2Generic(64, 64))),
      )
    assert.equal(jbig2Pixels(regions(JBIG2_LIMITS.regionsPerPage), undefined, 64, 64), 4096)
    assert.equal(
      jbig2Pixels(regions(JBIG2_LIMITS.regionsPerPage + 1), undefined, 64, 64),
      undefined,
    )
  })

  test('symbol dictionaries (the globals too) and text regions: their counts (mutation check)', () => {
    // Arithmetic, template 0: flags, 8 bytes of AT pixels, exported, new.
    const symbols = (exported: number, defined: number) => {
      const b = Buffer.alloc(18)
      b.writeUInt32BE(exported, 10)
      b.writeUInt32BE(defined, 14)
      return jbig2Segment(0, 0, new Uint8Array(b))
    }
    const page = jbig2Segment(1, 48, jbig2PageInfo(64, 64))
    const max = JBIG2_LIMITS.maxSymbols
    assert.equal(jbig2Pixels(stream(page), symbols(max, max), 64, 64), 4096)
    assert.equal(jbig2Pixels(stream(page), symbols(max, max + 1), 64, 64), undefined)
    assert.equal(jbig2Pixels(stream(page), symbols(max + 1, 1), 64, 64), undefined)
    assert.equal(jbig2Pixels(stream(page, symbols(1, max + 1)), undefined, 64, 64), undefined)
    // Text region: region info, flags 0 (arithmetic, no refinement), instances.
    const text = (instances: number) => {
      const b = Buffer.alloc(23)
      b.writeUInt32BE(64, 0)
      b.writeUInt32BE(64, 4)
      b.writeUInt32BE(instances, 19)
      return jbig2Segment(2, 6, new Uint8Array(b))
    }
    assert.equal(
      jbig2Pixels(stream(page, text(JBIG2_LIMITS.maxInstances)), undefined, 64, 64),
      4096,
    )
    assert.equal(
      jbig2Pixels(stream(page, text(JBIG2_LIMITS.maxInstances + 1)), undefined, 64, 64),
      undefined,
    )
  })

  test('a halftone grid and a pattern dictionary larger than the picture: refused', () => {
    const page = jbig2Segment(0, 48, jbig2PageInfo(64, 64))
    const halftone = (gw: number, gh: number) => {
      const b = Buffer.alloc(38)
      b.writeUInt32BE(64, 0)
      b.writeUInt32BE(64, 4)
      b.writeUInt32BE(gw, 18)
      b.writeUInt32BE(gh, 22)
      return jbig2Segment(1, 22, new Uint8Array(b))
    }
    assert.equal(jbig2Pixels(stream(page, halftone(64, 64)), undefined, 64, 64), 4096)
    assert.equal(jbig2Pixels(stream(page, halftone(64, 65)), undefined, 64, 64), undefined)
    const patterns = (graymax: number) => {
      const b = Buffer.from([0, 8, 8, 0, 0, 0, 0])
      b.writeUInt32BE(graymax, 3)
      return jbig2Segment(1, 16, new Uint8Array(b))
    }
    assert.equal(jbig2Pixels(stream(page, patterns(63)), undefined, 64, 64), 4096)
    assert.equal(jbig2Pixels(stream(page, patterns(64)), undefined, 64, 64), undefined)
  })

  test('the fixture (a page and one generic region) is its own size', async () => {
    const raw = await rawPictures(fixture('jbig2-generic'), 1)
    assert.equal(decodedPixels(raw.images[0]), 1654 * 2339)
  })
})

describe('JPEG 2000: the boxes walked, the SIZ of the one codestream, checked against ihdr', () => {
  /** The JP2 file of the jpx fixture (827 x 1170, gray). */
  const jp2 = async () => (await rawPictures(fixture('jpx'), 1)).images[0].data
  const box = (type: string, body: Uint8Array) => {
    const b = Buffer.alloc(8)
    b.writeUInt32BE(8 + body.length, 0)
    b.write(type, 4, 'latin1')
    return Buffer.concat([b, body])
  }
  /** `file`'s boxes with `extra` inserted before the one of `before`. */
  const insert = (file: Uint8Array, before: string, extra: Uint8Array) => {
    const b = Buffer.from(file)
    for (let at = 12; at < b.length; at += b.readUInt32BE(at))
      if (b.toString('latin1', at + 4, at + 8) === before)
        return new Uint8Array(Buffer.concat([b.subarray(0, at), extra, b.subarray(at)]))
    throw new Error('no box')
  }
  const fakeSiz = () => {
    const s = Buffer.alloc(45)
    s.set([0xff, 0x4f, 0xff, 0x51, 0, 41], 0)
    s.writeUInt32BE(10, 8)
    s.writeUInt32BE(10, 12)
    s.writeUInt16BE(1, 40)
    return s
  }

  test('a fake SIZ in a box before the codestream is not the size: the codestream is', async () => {
    // Before: the first FF4F FF51 anywhere was taken - 100 pixels for a 12000 x 12000 file
    // that the converter then decoded (+2.6 GB).
    const file = insert(await jp2(), 'jp2c', box('xml ', fakeSiz()))
    assert.equal(jpxPixels(file), 827 * 1170)
    // So a page bound under the real size refuses it, whatever the fake one says.
    const pdf = pageOf(
      '/Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode',
      file,
    )
    const out = await scanPage(pdf, 1, fakeEncoder(), {
      ...SCAN_LIMITS,
      maxSourcePixels: 827 * 1170 - 1,
    })
    assert.deepEqual(out, { kind: 'page', page: 1, ok: false, reason: 'too-large' })
  })

  test('ihdr and SIZ that disagree, two codestreams, none: refused (mutation check)', async () => {
    const file = await jp2()
    assert.equal(jpxPixels(file), 827 * 1170)
    // ihdr's HEIGHT: 4 bytes after the jp2h box's header and the ihdr box's header.
    const b = Buffer.from(file)
    let jp2h = 12
    while (b.toString('latin1', jp2h + 4, jp2h + 8) !== 'jp2h') jp2h += b.readUInt32BE(jp2h)
    const lie = Buffer.from(b)
    lie.writeUInt32BE(1169, jp2h + 16)
    assert.equal(jpxPixels(new Uint8Array(lie)), undefined)
    const c = Buffer.from(b)
    c.writeUInt16BE(3, jp2h + 24)
    assert.equal(jpxPixels(new Uint8Array(c)), undefined)
    // A second jp2c, and a file with its jp2c taken out.
    let jp2c = 12
    while (b.toString('latin1', jp2c + 4, jp2c + 8) !== 'jp2c') jp2c += b.readUInt32BE(jp2c)
    const codestream = b.subarray(jp2c, jp2c + b.readUInt32BE(jp2c))
    assert.equal(jpxPixels(new Uint8Array(Buffer.concat([b, codestream]))), undefined)
    assert.equal(jpxPixels(new Uint8Array(b.subarray(0, jp2c))), undefined)
  })
})

describe('one picture drawn many times: decoded once, the draws capped and counted', () => {
  const page = (draws: string) =>
    pageOf(
      '/Width 1654 /Height 2339 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 1654 /Rows 2339 >>',
      new Uint8Array(300).fill(0xff),
      draws,
    )
  const full = 'q 595 0 0 842 0 0 cm /Im0 Do Q\n'

  test('a page drawing its picture 1,200 times: its largest picture alone, said, one decode', async () => {
    // Before: 1,200 gray copies held at once - 1.4 GB and 24 s from a 38 KB PDF.
    let seen: PageDraw[] = []
    const { value, mb, ms } = await grown(() =>
      scanPage(page(full.repeat(1200)), 1, async (p) => {
        seen = p.draws
        return new Uint8Array(10)
      }),
    )
    assert.ok(value.ok && value.largestOnly, JSON.stringify({ ...value, bytes: undefined }))
    assert.equal(seen.length, 1)
    assert.ok(ms < 5000, `${ms} ms`)
    assert.ok(mb < 200, `${mb} MB`)
  })

  test('under the cap: every draw shares ONE source; past it (mutation check), the fallback', async () => {
    // 200 small draws (a tenth of the page each way): composed, one source for all.
    const small = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `q 59.5 0 0 84.2 ${(i % 10) * 59.5} ${Math.floor(i / 10) * 4} cm /Im0 Do Q`,
      ).join('\n')
    let seen: PageDraw[] = []
    const take = async (p: { draws: PageDraw[] }) => {
      seen = p.draws
      return new Uint8Array(10)
    }
    const at = await scanPage(page(small(SCAN_LIMITS.maxDraws)), 1, take)
    assert.ok(at.ok && !at.largestOnly)
    assert.equal(seen.length, SCAN_LIMITS.maxDraws)
    assert.equal(new Set(seen.map((d) => d.source)).size, 1)
    const over = await scanPage(page(small(SCAN_LIMITS.maxDraws + 1)), 1, take)
    assert.ok(over.ok && over.largestOnly)
    assert.equal(seen.length, 1)
  })

  test('the drawn sizes and the page count together: 40 full-page draws are past 40 MP (mutation check)', async () => {
    let seen: PageDraw[] = []
    const take = async (p: { draws: PageDraw[] }) => {
      seen = p.draws
      return new Uint8Array(10)
    }
    // Each full-page draw is the page's 901 x 1275 = 1.15 MP: 33 and the page fit, 40 do not.
    const fits = await scanPage(page(full.repeat(33)), 1, take)
    assert.ok(fits.ok && !fits.largestOnly)
    assert.equal(seen.length, 33)
    const over = await scanPage(page(full.repeat(40)), 1, take)
    assert.ok(over.ok && over.largestOnly)
  })
})

describe("lossless filters measured BEFORE the converter inflates them: a ceiling from the picture's own size", () => {
  test('a 64 x 64 picture whose Flate stream inflates to 256 MB: refused, nothing inflated past 4 KB', async () => {
    // Before: the converter inflated it all - a 1 GB one took 3.9 s and 4.3 GB.
    const pdf = pageOf(`${GRAY_64} 8 /Filter /FlateDecode`, await zeros(256 << 20))
    const { value, mb, ms } = await grown(() => scanPage(pdf, 1, fakeEncoder()))
    assert.deepEqual(value, { kind: 'page', page: 1, ok: false, reason: 'too-large' })
    assert.ok(ms < 2000, `${ms} ms`)
    assert.ok(mb < 64, `${mb} MB`)
  })

  test('the ceiling: the samples, a predictor byte a row, and slack - at it reads, one byte over refuses (mutation check)', async () => {
    const expected = 64 * 64
    const ceiling = expected + CHECK_LIMITS.slack + Math.floor(expected / 64)
    const page = async (bytes: number, parms = '') =>
      checkPageStreams(
        pageOf(`${GRAY_64} 8 /Filter /FlateDecode ${parms}`, deflateSync(Buffer.alloc(bytes))),
        1,
        SCAN_LIMITS.maxSourcePixels,
      )
    assert.deepEqual(await page(ceiling), { ok: true })
    assert.deepEqual(await page(ceiling + 1), { ok: false, reason: 'too-large' })
    // A PNG predictor adds a byte a row (and its 64th of slack grows with it).
    const png = '/DecodeParms << /Predictor 15 /Columns 64 /Colors 1 >>'
    const withRows = 64 * 65 + CHECK_LIMITS.slack + Math.floor((64 * 65) / 64)
    assert.deepEqual(await page(withRows, png), { ok: true })
    assert.deepEqual(await page(withRows + 1, png), { ok: false, reason: 'too-large' })
    // The predictor's own /Columns cannot raise it.
    const wide = '/DecodeParms << /Predictor 15 /Columns 100000000 /Colors 1 >>'
    assert.deepEqual(await page(withRows + 1, wide), { ok: false, reason: 'too-large' })
  })

  test('LZW, RunLength, a chain of filters, an inline image, a soft mask, a form, an annotation: each measured', async () => {
    const check = (pdf: Uint8Array) => checkPageStreams(pdf, 1, SCAN_LIMITS.maxSourcePixels)
    // RunLength: 2 bytes make 128; 2 MB of them, 128 MB.
    const rl = new Uint8Array(2 << 20).map((_, i) => (i % 2 === 0 ? 0x81 : 0))
    assert.deepEqual(await check(pageOf(`${GRAY_64} 8 /Filter /RunLengthDecode`, rl)), {
      ok: false,
      reason: 'too-large',
    })
    // ASCIIHex in front of Flate: the chain undone stage by stage, each under the ceiling.
    const hex = new TextEncoder().encode(
      Buffer.from(deflateSync(Buffer.alloc(1 << 20))).toString('hex') + '>',
    )
    assert.deepEqual(
      await check(pageOf(`${GRAY_64} 8 /Filter [/ASCIIHexDecode /FlateDecode]`, hex)),
      {
        ok: false,
        reason: 'too-large',
      },
    )
    // Flate in front of a codec: twice the samples and 64 KB.
    assert.deepEqual(
      await check(
        pageOf(
          `${GRAY_64} 8 /Filter [/FlateDecode /DCTDecode]`,
          deflateSync(Buffer.alloc(1 << 20)),
        ),
      ),
      { ok: false, reason: 'too-large' },
    )
    // An inline image of 8 x 8 inflating to 1 MB.
    const inline = Buffer.concat([
      Buffer.from('q 10 0 0 10 0 0 cm BI /W 8 /H 8 /BPC 8 /CS /G /F /Fl ID ', 'latin1'),
      deflateSync(Buffer.alloc(1 << 20)),
      Buffer.from('\nEI Q', 'latin1'),
    ])
    assert.deepEqual(await check(onePagePdf(inline, '', [])), { ok: false, reason: 'too-large' })
    // The picture is fine; its soft mask is the bomb.
    const masked = onePagePdf('q 595 0 0 842 0 0 cm /Im0 Do Q', '/XObject << /Im0 5 0 R >>', [
      imageObject(`${GRAY_64} 8 /SMask 6 0 R`, new Uint8Array(4096)),
      imageObject(`${GRAY_64} 8 /Filter /FlateDecode`, deflateSync(Buffer.alloc(1 << 20))),
    ])
    assert.deepEqual(await check(masked), { ok: false, reason: 'too-large' })
    // Drawn by a form; drawn by an annotation's appearance.
    const bomb = imageObject(
      `${GRAY_64} 8 /Filter /FlateDecode`,
      deflateSync(Buffer.alloc(1 << 20)),
    )
    const form = onePagePdf('/Fm0 Do', '/XObject << /Fm0 5 0 R >>', [
      [
        '<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im0 6 0 R >> >> >>',
        '/Im0 Do',
      ],
      bomb,
    ])
    assert.deepEqual(await check(form), { ok: false, reason: 'too-large' })
    const annotated = onePagePdf(
      '',
      '',
      [
        ['<< /Type /Annot /Subtype /Stamp /Rect [0 0 100 100] /AP << /N 6 0 R >> >>'],
        [
          '<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im0 7 0 R >> >> >>',
          '/Im0 Do',
        ],
        bomb,
      ],
      { page: '/Annots [5 0 R]' },
    )
    assert.deepEqual(await check(annotated), { ok: false, reason: 'too-large' })
    // In a Type 3 glyph, in a tiling pattern, in a soft mask's group.
    const formWith = (more = '') =>
      [
        `<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] ${more} /Resources << /XObject << /Im0 6 0 R >> >> >>`,
        '/Im0 Do',
      ] as [string, string]
    const type3 = onePagePdf('BT /T3 12 Tf (a) Tj ET', '/Font << /T3 7 0 R >>', [
      formWith(),
      bomb,
      [
        '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [1 0 0 1 0 0] /CharProcs << /a 5 0 R >> /Encoding << /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1] >>',
      ],
    ])
    assert.deepEqual(await check(type3), { ok: false, reason: 'too-large' })
    const pattern = onePagePdf('/Pattern cs /P0 scn 0 0 10 10 re f', '/Pattern << /P0 5 0 R >>', [
      formWith('/PatternType 1 /PaintType 1 /TilingType 1 /XStep 1 /YStep 1'),
      bomb,
    ])
    assert.deepEqual(await check(pattern), { ok: false, reason: 'too-large' })
    const group = onePagePdf(
      '/G0 gs 0 0 10 10 re f',
      '/ExtGState << /G0 << /SMask << /S /Luminosity /G 5 0 R >> >> >>',
      [formWith('/Group << /S /Transparency >>'), bomb],
    )
    assert.deepEqual(await check(group), { ok: false, reason: 'too-large' })
  })

  test('a picture larger than the page bound is not inflated at all; forms past maxDepth are not followed (mutation checks)', async () => {
    // 100 x 100 inflating to exactly its 10,000 bytes: within its ceiling, but over a bound of
    // 9,999 pixels - refused before a byte is inflated.
    const pdf = pageOf(
      '/Width 100 /Height 100 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode',
      deflateSync(Buffer.alloc(10_000)),
    )
    assert.deepEqual(await checkPageStreams(pdf, 1, 10_000), { ok: true })
    assert.deepEqual(await checkPageStreams(pdf, 1, 9_999), { ok: false, reason: 'too-large' })
    // A chain of forms: CHECK_LIMITS.maxDepth deep is followed, one more is refused.
    const chain = (n: number) => {
      const objs: [string, (Uint8Array | string)?][] = [
        imageObject(`${GRAY_64} 8`, new Uint8Array(4096)),
      ]
      for (let i = 1; i <= n; i++)
        objs.push([
          `<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im0 5 0 R /F${i + 1} ${6 + i} 0 R >> >> >>`,
          i === n ? '/Im0 Do' : `/F${i + 1} Do`,
        ])
      return onePagePdf('/F1 Do', '/XObject << /F1 6 0 R >>', objs)
    }
    assert.deepEqual(await checkPageStreams(chain(CHECK_LIMITS.maxDepth + 1), 1, 40e6), {
      ok: true,
    })
    assert.deepEqual(await checkPageStreams(chain(CHECK_LIMITS.maxDepth + 2), 1, 40e6), {
      ok: false,
      reason: 'failed',
    })
  })

  test('every definition of an object number is measured, and the page in all at 8 bytes a pixel', async () => {
    // Two objects numbered 5: the reader takes the later, the converter's xref may take either.
    const pdf = pageOf(`${GRAY_64} 8 /Filter /FlateDecode`, deflateSync(Buffer.alloc(4096)))
    const twin = Buffer.concat([
      Buffer.from(pdf),
      Buffer.from(
        '\n5 0 obj\n<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /FlateDecode /Length 0 >>\nstream\n\nendstream\nendobj\n',
        'latin1',
      ),
    ])
    const early = Buffer.from(
      pageOf(`${GRAY_64} 8 /Filter /FlateDecode`, deflateSync(Buffer.alloc(1 << 20))),
    )
    // The bomb first, a harmless definition after it: the bomb is still measured.
    const both = new Uint8Array(Buffer.concat([early, twin.subarray(pdf.length)]))
    assert.deepEqual(await checkPageStreams(both, 1, SCAN_LIMITS.maxSourcePixels), {
      ok: false,
      reason: 'too-large',
    })
    // All pictures together: at most maxSourcePixels x 8 bytes inflated. 64 x 64 CMYK is 16 KB:
    // two fill 4096 x 8 bytes, a third is past it (mutation check).
    const cmyk = (n: number) =>
      onePagePdf(
        Array.from({ length: n }, (_, i) => `q 10 0 0 10 ${i * 10} 0 cm /Im${i} Do Q`).join('\n'),
        `/XObject << ${Array.from({ length: n }, (_, i) => `/Im${i} ${5 + i} 0 R`).join(' ')} >>`,
        Array.from({ length: n }, () =>
          imageObject(
            '/Width 64 /Height 64 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode',
            deflateSync(Buffer.alloc(64 * 64 * 4)),
          ),
        ),
      )
    assert.deepEqual(await checkPageStreams(cmyk(2), 1, 4096), { ok: true })
    assert.deepEqual(await checkPageStreams(cmyk(3), 1, 4096), { ok: false, reason: 'too-large' })
  })

  test('what cannot be measured is not decoded: an encrypted file (said as protected), a content filter this does not undo', async () => {
    // A "restricted" scan (an owner password only): the converter opens and decrypts it - the
    // page was read before -, but its streams cannot be measured here, so it is not decoded, and
    // the reason is its own (mutation check: collapsed back to 'failed').
    const locked = fixture('protected')
    const raw = await rawPictures(locked, 1)
    assert.deepEqual([raw.images[0].codec, raw.images[0].error], ['ccitt', undefined])
    const calls: EncodeCall[] = []
    assert.deepEqual(await scanPage(locked, 1, fakeEncoder(calls)), {
      kind: 'page',
      page: 1,
      ok: false,
      reason: 'protected',
    })
    assert.equal(calls.length, 0)
    // A file whose trailer names a security handler at all is protected, whatever it holds.
    const pdf = pageOf(`${GRAY_64} 8`, new Uint8Array(4096))
    const encrypted = new Uint8Array(
      Buffer.from(
        Buffer.from(pdf).toString('latin1').replace('/Root 1 0 R', '/Root 1 0 R /Encrypt 9 0 R'),
        'latin1',
      ),
    )
    assert.deepEqual(await checkPageStreams(encrypted, 1, SCAN_LIMITS.maxSourcePixels), {
      ok: false,
      reason: 'protected',
    })
    const odd = onePagePdf(
      'q 595 0 0 842 0 0 cm /Im0 Do Q',
      '/XObject << /Im0 5 0 R >>',
      [imageObject(`${GRAY_64} 8`, new Uint8Array(4096))],
      { contentDict: '<< /Filter /Nope >>' },
    )
    assert.deepEqual(await checkPageStreams(odd, 1, SCAN_LIMITS.maxSourcePixels), {
      ok: false,
      reason: 'failed',
    })
    // LZW, RunLength, ASCIIHex and ASCII85 content are undone and read.
    assert.deepEqual(
      [
        ...(
          await unfilter(
            new Uint8Array([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]),
            [{ kind: 'lzw' }],
            100,
            true,
          )
        ).bytes,
      ],
      [0x2d, 0x2d, 0x2d, 0x2d, 0x2d, 0x41, 0x2d, 0x2d, 0x2d, 0x42],
    )
    const text = (b: Uint8Array) => Buffer.from(b).toString('latin1')
    assert.equal(
      text(
        (await unfilter(new TextEncoder().encode('9jqo^~>'), [{ kind: 'a85' }], 100, true)).bytes,
      ),
      'Man ',
    )
    assert.equal(
      text(
        (
          await unfilter(
            new Uint8Array([2, 0x61, 0x62, 0x63, 0xfe, 0x64, 0x80]),
            [{ kind: 'runlength' }],
            100,
            true,
          )
        ).bytes,
      ),
      'abcddd',
    )
    assert.equal(
      text(
        (await unfilter(new TextEncoder().encode('41 42 4>'), [{ kind: 'hex' }], 100, true)).bytes,
      ),
      'AB@',
    )
  })
})

describe('stencil masks: their fill colour where they paint, what is below where they do not', () => {
  test('a stencil over a picture: the picture shows through, the text is black', async () => {
    const { out, rendered } = await render(fixture('stencil-over-picture'))
    assert.ok(out.ok)
    assertUpright(rendered, 'stencil-over-picture')
    // The gray "photo" (120) where the mask paints nothing - white before (the mask was opaque).
    const photo = meanIn(rendered!, 0.65, 0.66, 0.83, 0.8)
    assert.ok(Math.abs(photo - 120) < 4, `the photo is ${photo}`)
  })

  test('two full-page stencils of two inks: the second does not wipe out the first', async () => {
    const calls: EncodeCall[] = []
    assert.ok((await scanPage(fixture('two-inks'), 1, fakeEncoder(calls))).ok)
    assert.deepEqual(calls[0].sources, ['gray', 'gray'])
    const { out, rendered } = await render(fixture('two-inks'))
    assert.ok(out.ok)
    // The black text of the first (the square top left), the red block of the second.
    assertUpright(rendered, 'two-inks')
    const red = meanIn(rendered!, 0.65, 0.66, 0.83, 0.8)
    assert.ok(Math.abs(red - Math.round(0.299 * 255)) < 4, `the red block is ${red}`)
  })
})

describe('the layout reader is linear: inputs that were quadratic, well under the 30 s', () => {
  const image64 = imageObject(`${GRAY_64} 8`, new Uint8Array(4096))
  test('a run of digits, headers inside a string that never ends, a big form drawn 2,000 times', async () => {
    // Before: 16.5 s (200,000 digits), 17.9 s (40,000 headers of 0.36 MB), 4.9 s (2,000 x 1 MB).
    const digits = onePagePdf(
      'q 595 0 0 842 0 0 cm /Im0 Do Q',
      '/XObject << /Im0 5 0 R >>',
      [image64],
      {
        junk: `%${'1'.repeat(200_000)}\n`,
      },
    )
    let started = Date.now()
    assert.equal((await readPageLayout(digits, 1))?.draws.length, 1)
    assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`)
    const strings = onePagePdf(
      'q 595 0 0 842 0 0 cm /Im0 Do Q',
      '/XObject << /Im0 5 0 R >>',
      [image64],
      {
        junk: `%${'1 0 obj ('.repeat(40_000)}\n`,
      },
    )
    started = Date.now()
    await readPageLayout(strings, 1)
    assert.ok((await scanPage(strings, 1, fakeEncoder())).kind === 'page')
    assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`)
    const form = onePagePdf(
      `q 595 0 0 842 0 0 cm /Im0 Do Q\n${'/Fm0 Do\n'.repeat(2000)}`,
      '/XObject << /Im0 5 0 R /Fm0 6 0 R >>',
      [
        image64,
        ['<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] >>', `(${'a'.repeat(1 << 20)})`],
      ],
    )
    started = Date.now()
    // The replays spend the page's budget: incomplete, so the page is its largest picture.
    assert.equal((await readPageLayout(form, 1))?.incomplete, true)
    assert.ok((await scanPage(form, 1, fakeEncoder())).ok)
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`)
  })

  test('streams with no end: one look for "endstream", not one a stream (mutation check)', async () => {
    const objs = onePage('q 10 0 0 10 0 0 cm /Im0 Do Q')
    const tail = Buffer.from('9 0 obj << >> stream\n'.repeat(40_000), 'latin1')
    const pdf = new Uint8Array(Buffer.concat([Buffer.from(pdfOf(objs)), tail]))
    const started = Date.now()
    assert.equal((await readPageLayout(pdf, 1))?.draws.length, 1)
    assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`)
  })

  test('maxObjects counts reads that fail: one past it, nothing is read (mutation check)', async () => {
    const failing = (n: number) => '1 0 obj << 1 >>\n'.repeat(n)
    const objs = onePage('q 10 0 0 10 0 0 cm /Im0 Do Q')
    // Five objects of the page, the rest failing reads: at the bound reads, one more does not.
    const at = pdfOf([...objs, failing(LAYOUT_LIMITS.maxObjects - objs.length - 1)])
    assert.ok(await readPageLayout(at, 1))
    const over = pdfOf([...objs, failing(LAYOUT_LIMITS.maxObjects - objs.length + 1)])
    assert.equal(await readPageLayout(over, 1), undefined)
  })

  test('forms nested past maxFormDepth are not followed (mutation check)', async () => {
    // Fm1 draws Fm2 ... draws Fm<n>, which draws the image.
    const chain = (n: number) => {
      const objs = onePage('/Fm1 Do')
      objs[2] = objs[2].replace('/XObject << /Im0 5 0 R /Fm0 6 0 R >>', '/XObject << /Fm1 7 0 R >>')
      for (let i = 1; i <= n; i++)
        objs.push(
          stream(
            i === n ? '/Im0 Do' : `/Fm${i + 1} Do`,
            `/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im0 5 0 R /Fm${i + 1} ${8 + i - 1} 0 R >> >>`,
          ),
        )
      return pdfOf(objs)
    }
    const followed = await readPageLayout(chain(LAYOUT_LIMITS.maxFormDepth), 1)
    assert.deepEqual([followed?.incomplete, followed?.draws.length], [false, 1])
    const deep = await readPageLayout(chain(LAYOUT_LIMITS.maxFormDepth + 1), 1)
    assert.deepEqual([deep?.incomplete, deep?.draws.length], [true, 0])
  })
})

describe('/Rotate and the box survive what the content does', () => {
  const sideways = (contentDict: string, content: string) =>
    onePagePdf(
      content,
      '/XObject << /Im0 5 0 R >>',
      [
        imageObject(
          '/Width 300 /Height 200 /ColorSpace /DeviceGray /BitsPerComponent 8',
          new Uint8Array(60000).fill(128),
        ),
      ],
      {
        page: '/Rotate 90',
        media: '0 0 842 595',
        contentDict,
      },
    )
  const draw = 'q 842 0 0 595 0 0 cm /Im0 Do Q'

  test('ASCIIHex and RunLength content are read; the page stands up', async () => {
    const hex = Buffer.from(draw).toString('hex') + '>'
    const rl = String.fromCharCode(draw.length - 1) + draw + '\x80'
    for (const [dict, content] of [
      ['<< /Filter /ASCIIHexDecode >>', hex],
      ['<< /Filter /RunLengthDecode >>', rl],
    ]) {
      const layout = await readPageLayout(sideways(dict, content), 1)
      assert.deepEqual([layout?.rotate, layout?.incomplete, layout?.draws.length], [90, false, 1])
      const out = await scanPage(sideways(dict, content), 1, fakeEncoder())
      assert.ok(out.ok)
      assert.deepEqual([out.width, out.height], [212, 300])
    }
  })

  test('content that cannot be followed: incomplete, its /Rotate kept - the fallback picture turned', async () => {
    assert.deepEqual(await readPageLayout(sideways('<< /Filter /Nope >>', draw), 1), {
      rotate: 90,
      box: [0, 0, 842, 595],
      draws: [],
      incomplete: true,
    })
    // Forms too deep for the layout (the check follows them): the largest picture, upright.
    const objs: [string, (Uint8Array | string)?][] = [
      imageObject(
        '/Width 300 /Height 200 /ColorSpace /DeviceGray /BitsPerComponent 8',
        new Uint8Array(60000).fill(128),
      ),
    ]
    for (let i = 1; i <= LAYOUT_LIMITS.maxFormDepth + 1; i++)
      objs.push([
        `<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im0 5 0 R /Fm 0 0 R /F${i + 1} ${6 + i} 0 R >> >> >>`,
        i === LAYOUT_LIMITS.maxFormDepth + 1 ? draw : `/F${i + 1} Do`,
      ])
    const deep = onePagePdf('/F1 Do', '/XObject << /F1 6 0 R >>', objs, {
      page: '/Rotate 90',
      media: '0 0 842 595',
    })
    const layout = await readPageLayout(deep, 1)
    assert.deepEqual([layout?.rotate, layout?.incomplete], [90, true])
    const out = await scanPage(deep, 1, fakeEncoder())
    assert.ok(out.ok)
    // Stored 300 x 200, shown turned: portrait.
    assert.deepEqual([out.width, out.height], [200, 300])
  })
})
