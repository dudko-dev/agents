import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { scanPage } from '../src/tools/docs/scan.page.ts'
import { SCAN_LIMITS } from '../src/tools/docs/scan.ts'
import { LAYOUT_LIMITS, readPageLayout } from '../src/tools/docs/scan.layout.ts'
import { placePage } from '../src/tools/docs/scan.place.ts'
import {
  decodedPixels,
  downscaleGray,
  jpegPixels,
  jpxPixels,
  rawPictures,
} from '../src/tools/docs/scan.decode.ts'
import {
  fakeEncoder,
  meanIn,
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

  test('JPEG and JPEG 2000 by their own headers (and the dictionary, whichever is larger); masks count', () => {
    // SOI, an APP0 skipped, SOF0 of 3000 x 2000 x 3.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x07, 0xd0,
      0x0b, 0xb8, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    assert.equal(jpegPixels(jpeg), 3000 * 2000 * 3)
    assert.equal(jpegPixels(new Uint8Array([1, 2, 3])), undefined)
    const siz = new Uint8Array(60)
    siz.set([0xff, 0x4f, 0xff, 0x51, 0, 41, 0, 0], 10)
    new DataView(siz.buffer).setUint32(18, 5000) // Xsiz
    new DataView(siz.buffer).setUint32(22, 4000) // Ysiz
    new DataView(siz.buffer).setUint32(26, 1000) // XOsiz
    new DataView(siz.buffer).setUint16(50, 1) // Csiz
    assert.equal(jpxPixels(siz), 4000 * 4000)
    assert.equal(jpxPixels(new Uint8Array(80)), undefined)
    const base = {
      id: 'x',
      bitsPerComponent: 8,
      colorSpace: { kind: 'gray' as const, components: 1 },
      imageMask: false,
    }
    assert.equal(
      decodedPixels({ ...base, codec: 'jpeg', width: 10, height: 10, data: jpeg }),
      18_000_000,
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
    const started = Date.now()
    const many = onePage('q Q '.repeat(LAYOUT_LIMITS.maxOps / 2 + 10))
    assert.equal(await readPageLayout(pdfOf(many), 1), undefined)
    assert.ok(Date.now() - started < 10_000)
    // An encrypted file's content cannot be read: undefined, not a guess.
    assert.equal(
      await readPageLayout(pdfOf(onePage('/Im0 Do'), '<< /Root 1 0 R /Encrypt 9 0 R >>'), 1),
      undefined,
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
    assert.equal(await readPageLayout(bomb, 1), undefined)
  })
})
