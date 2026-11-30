import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { HeldAttachments, createAttachConverter, keepSentAttachments } from '../src/files/attach.ts'
import { ScanReadings } from '../src/files/scan-reading.ts'
import { Workspace } from '../src/files/workspace.ts'
import { en } from '../src/i18n/en.ts'
import { createTranslator } from '../src/i18n/format.ts'
import { fileCandidates } from '../src/knowledge/sources.ts'
import { convertPdfBytes } from '../src/tools/docs/pdf.convert.ts'
import type { PdfRequest, PdfResult, ScanMessage, ScanRequest } from '../src/tools/docs/protocol.ts'
import { scanPage } from '../src/tools/docs/scan.page.ts'
import {
  SCAN_LIMITS,
  fitSize,
  pageList,
  pagePicture,
  readScanPages,
  scanNote,
  scanPlan,
} from '../src/tools/docs/scan.ts'
import { inlineWorker, makePdf, makeScanPdf, streamWorker } from './helpers/files.ts'
import { fakeEncoder, onePagePdf, scanWorkerOnNode, type EncodeCall } from './helpers/scan.ts'

/**
 * A scanned PDF read as pictures: which pages (the cap), at what size (the bounds per page), the
 * worker job (stopped, timed out, answers checked), and the gate - a chat model that reads no
 * pictures gets none and starts no worker. The real converter runs here (`extractImages`); only
 * the encoder is a stand-in (Node has no canvas): the e2e (`e2e/scan.spec.ts`) runs the browser's.
 */

const t = createTranslator('en', en, en)
const result = (r: Partial<PdfResult>): PdfResult => ({
  markdown: '',
  pdfType: 'Scanned',
  pageCount: 1,
  pagesNeedingOcr: [],
  ...r,
})
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)
const page = (width = 340, height = 440) => ({ picture: { width, height } })
const file = (bytes: Uint8Array, name = 'scan.pdf') =>
  new File([bytes as BlobPart], name, { type: 'application/pdf' })
const pdfWorker = inlineWorker<PdfRequest, PdfResult>(convertPdfBytes)

describe('which pages of a PDF are read as pictures (the cap)', () => {
  test('a scan: every page, the first SCAN_LIMITS.pages of them; the rest are unsent', () => {
    assert.equal(SCAN_LIMITS.pages, 20)
    const small = scanPlan(result({ pageCount: 3, pagesNeedingOcr: [1, 2, 3] }))
    assert.deepEqual(small, { kind: 'scan', pages: [1, 2, 3], unsent: [], pageCount: 3 })
    // A 300-page scan is not sent whole.
    const big = scanPlan(result({ pageCount: 300, pagesNeedingOcr: range(1, 300) }))
    assert.equal(big.kind, 'scan')
    assert.deepEqual(big.pages, range(1, 20))
    assert.deepEqual(big.unsent, range(21, 300))
    // The parser listed no pages: all of them, still capped.
    assert.deepEqual(scanPlan(result({ pageCount: 25 })).pages, range(1, 20))
    // The cap is a parameter, and never below none.
    assert.deepEqual(scanPlan(result({ pageCount: 5 }), 2).pages, [1, 2])
    assert.deepEqual(scanPlan(result({ pageCount: 5 }), -3).pages, [])
  })
  test('a text PDF with scanned pages: only those; a text PDF: none', () => {
    const mixed = scanPlan(
      result({ markdown: '# Report', pdfType: 'Mixed', pageCount: 6, pagesNeedingOcr: [5, 2, 2] }),
    )
    assert.deepEqual(mixed, { kind: 'mixed', pages: [2, 5], unsent: [], pageCount: 6 })
    // The parser lists thin pages of a text PDF too: not a scan.
    assert.equal(
      scanPlan(result({ markdown: 'Text', pdfType: 'TextBased', pagesNeedingOcr: [1] })).kind,
      'none',
    )
    assert.equal(scanPlan(result({ markdown: 'Text', pdfType: 'Mixed' })).kind, 'none')
  })
  test("the parser's page numbers are checked: none outside the document, none twice", () => {
    const plan = scanPlan(result({ pageCount: 3, pagesNeedingOcr: [0, -1, 2, 2, 4, 1.5, 3] }))
    assert.deepEqual(plan.pages, [2, 3])
  })
})

describe('a page as sent (the size per page)', () => {
  test('within 1568 px and 1.15 MP, never larger than it was', () => {
    for (const [w, h] of [
      [2480, 3508], // A4 at 300 dpi
      [5100, 6600], // letter at 600 dpi
      [6000, 1000],
      [1000, 6000],
    ]) {
      const s = fitSize(w, h)
      assert.ok(Math.max(s.width, s.height) <= SCAN_LIMITS.maxDimension, `${w}x${h}`)
      assert.ok(s.width * s.height <= SCAN_LIMITS.maxPixels, `${w}x${h}`)
      assert.ok(Math.abs(s.width / s.height - w / h) < 0.01, 'the page keeps its shape')
    }
    assert.deepEqual(fitSize(800, 600), { width: 800, height: 600 })
  })
  test("the page's picture is the largest one it draws; vectors and other pages are not", () => {
    const pics = [
      {
        id: 'logo',
        width: 100,
        height: 100,
        format: 'png',
        refs: [{ page: 1, source: 'xobject' }],
      },
      {
        id: 'scan',
        width: 900,
        height: 1200,
        format: 'jpeg',
        refs: [{ page: 1, source: 'xobject' }],
      },
      {
        id: 'other',
        width: 3000,
        height: 3000,
        format: 'png',
        refs: [{ page: 2, source: 'xobject' }],
      },
      {
        id: 'fig',
        width: 5000,
        height: 5000,
        format: 'svg',
        refs: [{ page: 1, source: 'vector' }],
      },
    ]
    assert.equal(pagePicture(pics, 1)?.id, 'scan')
    assert.equal(pagePicture(pics, 2)?.id, 'other')
    assert.equal(pagePicture(pics, 3), undefined)
  })
  test('the real converter: the page picture, scaled into the bounds, JPEG', async () => {
    const calls: EncodeCall[] = []
    const pdf = makeScanPdf([page(2480, 3508), page()])
    const out = await scanPage(pdf, 1, fakeEncoder(calls))
    assert.equal(out.ok, true)
    assert.ok(out.ok)
    assert.equal(out.mediaType, 'image/jpeg')
    // The page as a viewer shows it: the picture is drawn over a Letter page (612 x 792 pt).
    assert.deepEqual([out.width, out.height], [942, 1219])
    assert.deepEqual(calls, [
      { sources: ['gray'], width: 942, height: 1219, quality: SCAN_LIMITS.quality },
    ])
    // The same bytes serve every page (the converter does not take them).
    assert.ok((await scanPage(pdf, 2, fakeEncoder())).ok)
    assert.ok((await scanPage(pdf, 1, fakeEncoder())).ok)
  })
  test('a page with no picture, or one too large to decode, is said - and nothing is decoded', async () => {
    const pdf = makeScanPdf([{ blank: true }, page(500, 500)])
    const calls: EncodeCall[] = []
    assert.deepEqual(await scanPage(pdf, 1, fakeEncoder(calls)), {
      kind: 'page',
      page: 1,
      ok: false,
      reason: 'no-picture',
    })
    // The pixels are read from the PDF's numbers: over the bound, the encoder is never called.
    const limits = { ...SCAN_LIMITS, maxSourcePixels: 500 * 500 - 1 }
    assert.deepEqual(await scanPage(pdf, 2, fakeEncoder(calls), limits), {
      kind: 'page',
      page: 2,
      ok: false,
      reason: 'too-large',
    })
    assert.equal(calls.length, 0)
    assert.ok((await scanPage(pdf, 2, fakeEncoder(), { ...limits, maxSourcePixels: 500 * 500 })).ok)
    assert.equal(SCAN_LIMITS.maxSourcePixels, 40_000_000)
  })
  test('a page over its byte budget is encoded once more at a lower quality, then refused', async () => {
    const pdf = makeScanPdf([page()])
    const calls: EncodeCall[] = []
    const shrinks = await scanPage(
      pdf,
      1,
      fakeEncoder(calls, (c) =>
        c.quality === SCAN_LIMITS.quality ? SCAN_LIMITS.maxPageBytes + 1 : 10,
      ),
    )
    assert.ok(shrinks.ok)
    assert.deepEqual(
      calls.map((c) => c.quality),
      [SCAN_LIMITS.quality, SCAN_LIMITS.retryQuality],
    )
    const never = await scanPage(
      pdf,
      1,
      fakeEncoder([], () => SCAN_LIMITS.maxPageBytes + 1),
    )
    assert.deepEqual(never, { kind: 'page', page: 1, ok: false, reason: 'too-large' })
    // 20 pages at the budget fit one message (the composer's 20 MB).
    assert.ok(SCAN_LIMITS.pages * SCAN_LIMITS.maxPageBytes < 20 * 1024 * 1024)
  })
  test('a damaged PDF is a failed page, not a thrown error', async () => {
    const out = await scanPage(new TextEncoder().encode('%PDF-1.4 nothing'), 1, fakeEncoder())
    assert.equal(out.ok, false)
  })
})

describe('the worker job: page by page, stoppable, its answers checked', () => {
  const ok = (p: number): ScanMessage => ({
    kind: 'page',
    page: p,
    ok: true,
    bytes: new Uint8Array([1]),
    mediaType: 'image/jpeg',
    width: 1,
    height: 1,
  })
  const request = (pages: number[]): ScanRequest => ({ bytes: new Uint8Array(4), pages })

  test('every page answered, then done; the worker is terminated', async () => {
    const log = { made: 0, terminated: 0, requests: [] as ScanRequest[] }
    const seen: number[] = []
    const out = await readScanPages(
      streamWorker<ScanRequest, ScanMessage>((r, post) => {
        r.pages.forEach((p) => post(ok(p)))
        post({ kind: 'done' })
      }, log),
      request([1, 2, 3]),
      { onPage: (_, done) => seen.push(done) },
    )
    assert.equal(out.end, 'done')
    assert.deepEqual(
      out.pages.map((p) => p.page),
      [1, 2, 3],
    )
    assert.deepEqual(seen, [1, 2, 3])
    assert.deepEqual([log.made, log.terminated], [1, 1])
  })
  test('stopped: the pages done so far are kept, the worker is terminated at once', async () => {
    const log = { made: 0, terminated: 0, requests: [] as ScanRequest[] }
    const stop = new AbortController()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const job = readScanPages(
      streamWorker<ScanRequest, ScanMessage>(async (_, post) => {
        post(ok(1))
        await held
        post(ok(2))
        post({ kind: 'done' })
      }, log),
      request([1, 2]),
      { signal: stop.signal, onPage: () => stop.abort() },
    )
    const out = await job
    release()
    assert.equal(out.end, 'stopped')
    assert.deepEqual(
      out.pages.map((p) => p.page),
      [1],
    )
    assert.equal(log.terminated, 1)
    // Stopped before it began: no worker at all.
    const before = { made: 0, terminated: 0, requests: [] as ScanRequest[] }
    const aborted = AbortSignal.abort()
    assert.equal(
      (
        await readScanPages(
          streamWorker(() => {}, before),
          request([1]),
          { signal: aborted },
        )
      ).end,
      'stopped',
    )
    assert.equal(before.made, 0)
  })
  test('a page that takes too long ends the job with what it has', async () => {
    const out = await readScanPages(
      streamWorker<ScanRequest, ScanMessage>((_, post) => post(ok(1))),
      request([1, 2]),
      { pageTimeoutMs: 20 },
    )
    assert.equal(out.end, 'timeout')
    assert.equal(out.pages.length, 1)
  })
  test('an answer for a page that was not asked for, or a page twice, is ignored', async () => {
    const out = await readScanPages(
      streamWorker<ScanRequest, ScanMessage>((_, post) => {
        post(ok(7))
        post(ok(1))
        post(ok(1))
        post({ kind: 'done' })
      }),
      request([1, 2]),
    )
    assert.deepEqual(
      out.pages.map((p) => p.page),
      [1],
    )
    // A worker that fails, or cannot be made: what it had, and the end said.
    assert.equal(
      (
        await readScanPages(
          () => {
            throw new Error('no')
          },
          request([1]),
        )
      ).end,
      'failed',
    )
  })
  test('the bytes go to the worker moved, not copied', async () => {
    const bytes = new Uint8Array(16)
    const moved: Transferable[][] = []
    await readScanPages(
      () =>
        ({
          addEventListener: (type: string, l: (e: unknown) => void) =>
            type === 'message' && queueMicrotask(() => l({ data: { kind: 'done' } })),
          postMessage: (_: unknown, transfer: Transferable[]) => moved.push(transfer),
          terminate: () => {},
        }) as never,
      { bytes, pages: [1] },
    )
    assert.deepEqual(moved, [[bytes.buffer]])
  })
})

describe('a scanned PDF attached to a message', () => {
  const setup = (
    options: { reads?: boolean; scan?: Parameters<typeof scanWorkerOnNode>[0] } = {},
  ) => {
    const files = new Workspace({ memory: true })
    const held = new HeldAttachments()
    keepSentAttachments(files, held)
    const log = { made: 0, terminated: 0, requests: [] as ScanRequest[] }
    const readings = new ScanReadings()
    const convert = createAttachConverter({
      held,
      pdfWorker,
      scanWorker: scanWorkerOnNode({ log, ...options.scan }),
      readsImages: () => options.reads ?? true,
      readings,
      t,
    })
    return { files, held, log, readings, convert }
  }

  test('a model that reads pictures: each page goes as a picture, with a note that names them', async () => {
    const { files, held, log, convert } = setup()
    const out = await convert(file(makeScanPdf([page(), page(), page()]), 'Scan 1.pdf'))
    assert.equal(out.name, 'Scan_1.scan.md')
    assert.equal(out.note, 'Scan · pages the assistant sees: 3 of 3')
    assert.deepEqual(
      out.images?.map((i) => [i.name, i.blob.type]),
      [
        ['Scan_1-page-1.jpg', 'image/jpeg'],
        ['Scan_1-page-2.jpg', 'image/jpeg'],
        ['Scan_1-page-3.jpg', 'image/jpeg'],
      ],
    )
    assert.match(out.text, /^\["Scan_1\.pdf" is a scanned PDF of 3 pages/)
    assert.match(out.text, /Pages 1-3 are attached to this message as pictures/)
    assert.doesNotMatch(out.text, /not sent/)
    assert.deepEqual(
      log.requests.map((r) => r.pages),
      [[1, 2, 3]],
    )
    assert.equal(log.terminated, 1)
    // Held like any PDF: sent, the original is kept next to the note.
    assert.equal(held.size, 1)
    await files.write(`/attachments/${out.name}`, out.text, { mimeType: 'text/markdown' })
    assert.deepEqual(
      (await files.list()).map((f) => f.path),
      ['/attachments/Scan_1.pdf', '/attachments/Scan_1.scan.md'],
    )
  })
  test('a long scan: the first 20 pages go; the model is told which did not, and the person how many it sees', async () => {
    const { log, convert } = setup()
    const out = await convert(file(makeScanPdf(Array.from({ length: 23 }, () => page(60, 80)))))
    assert.equal(out.images?.length, SCAN_LIMITS.pages)
    assert.deepEqual(log.requests[0].pages, range(1, 20))
    assert.equal(out.note, 'Scan · pages the assistant sees: 20 of 23')
    assert.match(
      out.text,
      /Pages 21-23 were not sent: at most 20 pages of a scan go with one message/,
    )
    assert.match(out.text, /tell the user which pages you could not see/)
  })
  test('THE GATE: a model that reads no pictures gets none - no worker, the note to the model and to the person', async () => {
    const { log, held, convert } = setup({ reads: false })
    const out = await convert(file(makeScanPdf([page(), page()])))
    assert.equal(log.made, 0, 'no page was read')
    assert.equal(out.images, undefined)
    assert.equal(out.note, en['pdf.scanNoImages'])
    assert.match(out.text, /The model answering cannot read pictures/)
    assert.match(out.text, /choose a model that reads images/)
    assert.equal(held.size, 1, 'the original is still kept when sent')
  })
  test('a text PDF with a scanned page: its text, and that page as a picture', async () => {
    const pdf = makeScanPdf([{ text: ['Quarterly report', 'Revenue grew 12 percent.'] }, page()])
    const { convert } = setup()
    const out = await convert(file(pdf, 'mixed.pdf'))
    assert.equal(out.name, 'mixed.md')
    assert.match(out.text, /Revenue grew 12 percent/)
    assert.match(out.text, /Page 2 is attached to this message as a picture \(mixed-page-2\.jpg/)
    assert.deepEqual(
      out.images?.map((i) => i.name),
      ['mixed-page-2.jpg'],
    )
    assert.equal(out.note, 'Scanned pages the assistant sees as pictures: 1 of 1')
    // And with a model that reads none: the text, and the note.
    const blind = await setup({ reads: false }).convert(file(pdf, 'mixed.pdf'))
    assert.match(blind.text, /Revenue grew 12 percent/)
    assert.match(blind.text, /cannot read pictures/)
    // No picture is read for it, so the count is the parser's (it lists the thin text page too).
    assert.equal(blind.note, 'Scanned pages this chat model cannot read: 2')
    assert.equal(blind.images, undefined)
  })
  test('stopped by the person: the pages read so far go, the note says the rest were not read', async () => {
    let readings!: ScanReadings
    const s = setup({ scan: { beforePage: (p) => void (p === 3 && readings.stop()) } })
    readings = s.readings
    const progress: (number | undefined)[] = []
    readings.subscribe(() => progress.push(readings.snapshot()?.done))
    const out = await s.convert(file(makeScanPdf([page(), page(), page(), page()])))
    assert.deepEqual(
      out.images?.map((i) => i.name),
      ['scan-page-1.jpg', 'scan-page-2.jpg'],
    )
    assert.match(out.text, /Pages 3-4 were not read: the user stopped the reading/)
    assert.equal(out.note, 'Scan · pages the assistant sees: 2 of 4')
    assert.deepEqual(progress, [0, 1, 2, undefined], 'the line follows each page, then goes')
    // Stopped before any page: nothing attached, said in words.
    let r2!: ScanReadings
    const early = setup({ scan: { beforePage: () => r2.stop() } })
    r2 = early.readings
    await assert.rejects(early.convert(file(makeScanPdf([page()]))), {
      message: 'Stopped: nothing of scan.pdf was attached.',
    })
    assert.equal(early.held.size, 0)
  })
  test('a page that draws more pictures than are composed goes as its largest, and the note says so', async () => {
    const { convert } = setup()
    const draws = Array.from(
      { length: SCAN_LIMITS.maxDraws + 1 },
      (_, i) => `q 59.5 0 0 84.2 ${(i % 10) * 59.5} ${Math.floor(i / 10) * 4} cm /Im0 Do Q`,
    ).join('\n')
    const pdf = onePagePdf(draws, '/XObject << /Im0 5 0 R >>', [
      [
        '<< /Type /XObject /Subtype /Image /Width 200 /Height 280 /ColorSpace /DeviceGray /BitsPerComponent 8 >>',
        new Uint8Array(200 * 280).fill(128),
      ],
    ])
    const out = await convert(file(pdf))
    assert.equal(out.images?.length, 1)
    assert.match(out.text, /Page 1 draws more pictures than this app puts together/)
  })
  test('an encrypted (password-protected or restricted) scan: refused in words that say why and what to do', async () => {
    const { convert, held } = setup()
    const locked = new Uint8Array(
      readFileSync(new URL('./fixtures/scans/protected.pdf', import.meta.url)),
    )
    await assert.rejects(convert(file(locked, 'locked.pdf')), {
      message: en['pdf.scanProtected'],
    })
    assert.equal(held.size, 0)
    // The model's note: which pages, why, and what to tell the person - not "could not be read".
    const plan = scanPlan(result({ pageCount: 2 }))
    const note = scanNote(
      'a.pdf',
      plan,
      { sent: [], unread: [], protected: [1, 2], notReached: [], stopped: false },
      'a',
    )
    assert.match(
      note,
      /Pages 1-2 were not read: this PDF is password-protected or restricted, so its scanned pages are not read here\. Tell the user so, and that a copy saved without protection \(for example, printed to PDF\) can be read\./,
    )
    assert.doesNotMatch(note, /could not be read as a picture/)
  })
  test('pages that could not be read are named; a scan with none readable is refused in words', async () => {
    const { convert } = setup()
    const out = await convert(file(makeScanPdf([page(), { blank: true }])))
    assert.deepEqual(
      out.images?.map((i) => i.name),
      ['scan-page-1.jpg'],
    )
    assert.match(out.text, /Page 2 could not be read as a picture/)
    await assert.rejects(convert(file(makePdf([[], []]))), { message: en['pdf.scanUnreadable'] })
  })
  test('the note, word for word, for one page', () => {
    const plan = scanPlan(result({ pageCount: 1 }))
    assert.equal(
      scanNote('a.pdf', plan, { sent: [1], unread: [], notReached: [], stopped: false }, 'a'),
      '["a.pdf" is a scanned PDF of 1 page: pictures of pages, with no text in them (this app has no text recognition). Page 1 is attached to this message as a picture (a-page-1.jpg, one per page, in order): read the text from them.]',
    )
    assert.equal(pageList([1, 2, 3, 5, 7, 8]), '1-3, 5, 7-8')
  })
  test('a page sent as its largest picture only (it draws more than are composed) is said', () => {
    const plan = scanPlan(result({ pageCount: 3 }))
    const note = scanNote(
      'a.pdf',
      plan,
      { sent: [1, 2, 3], unread: [], partial: [2], notReached: [], stopped: false },
      'a',
    )
    assert.match(
      note,
      /Page 2 draws more pictures than this app puts together \(over 512\): only the largest picture of it is attached, so parts of that page may be missing - say so to the user if the answer needs them\./,
    )
    // None: no such sentence.
    assert.doesNotMatch(
      scanNote('a.pdf', plan, { sent: [1, 2, 3], unread: [], notReached: [], stopped: false }, 'a'),
      /largest picture/,
    )
  })
})

describe('the search index and a scan', () => {
  test("a scan's note is not indexed beside its PDF (it is the app's words, not the file's)", () => {
    const at = (path: string) => ({ path, size: 10, updatedAt: 1, mimeType: 'text/markdown' })
    const listed = (paths: string[]) =>
      fileCandidates(paths.map(at)).candidates.map((c) => (c.kind === 'file' ? c.path : ''))
    assert.deepEqual(listed(['/attachments/scan.scan.md', '/attachments/scan.pdf']), [])
    assert.deepEqual(listed(['/notes/my.scan.md']), ['/notes/my.scan.md'])
  })
  test('the tool says a scan is not in it, and Settings says so under the index', () => {
    const tools = readFileSync(new URL('../src/knowledge/tools.ts', import.meta.url), 'utf8')
    assert.match(tools, /a scanned PDF has no text and is not in it/)
    const section = readFileSync(
      new URL('../src/ui/settings/MemorySection.tsx', import.meta.url),
      'utf8',
    )
    assert.match(section, /t\('ks\.scans'\)/)
  })
})
