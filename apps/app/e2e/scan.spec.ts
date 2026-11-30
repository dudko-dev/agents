import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { makeScanPdf, type ScanPdfPage } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import {
  DEEPSEEK_API,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  plan,
  sidewaysScroll,
  type ChatReply,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * A scanned PDF in the real app over the BUILT bundle: the real PDF parser, the real scan worker
 * (the page's picture out of the PDF, made smaller by the browser's own decoder and an
 * OffscreenCanvas), the real composer and agent - only the providers' answers are scripted. The
 * scan is made here: a page of text drawn on a canvas, its pixels put into a PDF as a picture.
 * `SCAN_RENDERS=<dir>` writes the attachment's renders at 1280, 390 and 320 px, and the pages of
 * the scanners' fixtures as the model gets them.
 */

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const attach = (page: Page, name: string, content: Uint8Array) =>
  page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(content) })
const chips = (page: Page) => page.locator('.awr-composer2 .awr-files .awr-file')
const script =
  (final: (c: GeminiCall) => string) =>
  (c: GeminiCall): GeminiReply =>
    c.stage === 'planner'
      ? plan('Read the scan')
      : c.stage === 'executor'
        ? { text: 'Read.' }
        : { text: final(c) }

/** A page of text as a scanner would see it: drawn on a canvas in the page, its gray pixels. */
const scannedText = async (page: Page, lines: string[]): Promise<ScanPdfPage> => {
  const width = 850
  const height = 1100
  const gray = await page.evaluate(
    ({ lines, width, height }) => {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = '#111'
      ctx.font = 'bold 44px sans-serif'
      lines.forEach((line, i) => ctx.fillText(line, 70, 120 + i * 70))
      const { data } = ctx.getImageData(0, 0, width, height)
      let out = ''
      for (let i = 0; i < data.length; i += 4) out += String.fromCharCode(data[i])
      return btoa(out)
    },
    { lines, width, height },
  )
  const pixels = Buffer.from(gray, 'base64')
  return { picture: { width, height, gray: (x, y) => pixels[y * width + x] } }
}

/** Every file of the workspace, read from its database. */
const workspacePaths = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'agent-app-files')) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('agent-app-files')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const all = db.transaction('files').objectStore('files').getAll()
        all.onsuccess = () => resolve((all.result as { path: string }[]).map((f) => f.path).sort())
        all.onerror = () => reject(all.error)
      })
    } finally {
      db.close()
    }
  })

/** A JPEG's size from its SOF marker (the picture the provider got). */
const jpegSize = (base64: string) => {
  const b = Buffer.from(base64, 'base64')
  expect([b[0], b[1]]).toEqual([0xff, 0xd8])
  for (let i = 2; i < b.length;) {
    const marker = b[i + 1]
    const length = b.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xc3)
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    i += 2 + length
  }
  throw new Error('no SOF')
}

test.describe('a scanned PDF', () => {
  test.use({ deviceScaleFactor: 2 })

  test('a model that reads pictures: its pages go as pictures with the note; the attachment says it is a scan and how many pages the assistant sees', async ({
    page,
  }) => {
    const { calls } = await mockGemini(
      page,
      script((c) =>
        c.images.filter((t) => t === 'image/jpeg').length === 3 &&
        /scanned PDF of 3 pages/.test(c.user)
          ? 'I read the three pages.'
          : 'I see no pages.',
      ),
    )
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    const pdf = makeScanPdf([
      await scannedText(page, ['INVOICE 4417', 'Total due: 120.00']),
      await scannedText(page, ['Page two', 'Terms and notes']),
      await scannedText(page, ['Page three', 'Signature']),
    ])
    await attach(page, 'Scanned invoice.pdf', pdf)
    await expect(chips(page).locator('.awr-file__name')).toHaveText([
      'Scanned_invoice.scan.md',
      'Scanned_invoice-page-1.jpg',
      'Scanned_invoice-page-2.jpg',
      'Scanned_invoice-page-3.jpg',
    ])
    await expect(chips(page).first()).toContainText('Scan · pages the assistant sees: 3 of 3')
    // The note is read whole on a phone too: the count at its end is never cut.
    const note = chips(page).first().locator('.awr-file__note')
    // The reading line is gone once the pages are in.
    await expect(page.getByTestId('scan-reading')).toHaveCount(0)
    // Attached, not sent: nothing is on the device yet.
    expect(await workspacePaths(page)).toEqual([])

    const dir = process.env.SCAN_RENDERS
    if (dir) mkdirSync(dir, { recursive: true })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: width > 400 ? 800 : 700 })
      expect(await sidewaysScroll(page), `${width}px`).toBe(0)
      const composer = page.locator('.awr-composer2')
      const box = (await composer.boundingBox())!
      expect(box.x + box.width, `${width}px`).toBeLessThanOrEqual(width + 0.5)
      expect(
        await note.evaluate((n) => n.scrollWidth <= n.clientWidth + 0.5),
        `${width}px: the note is not cut`,
      ).toBe(true)
      await expect(note).toBeVisible()
      if (dir) await page.screenshot({ path: `${dir}/scan-attached-${width}.png` })
    }
    await page.setViewportSize({ width: 1280, height: 800 })

    await send(page, 'What is the total due?')
    await expect(answer(page)).toHaveText('I read the three pages.')
    const withPages = calls.filter((c) => c.inline.some((p) => p.mimeType === 'image/jpeg'))
    expect(withPages.length).toBeGreaterThan(0)
    for (const c of withPages) {
      const pictures = c.inline.filter((p) => p.mimeType === 'image/jpeg')
      expect(pictures).toHaveLength(3)
      // Each page within the bounds of one picture of a message (1568 px, 1.15 MP).
      for (const p of pictures) {
        const { width, height } = jpegSize(p.data)
        expect(Math.max(width, height)).toBeLessThanOrEqual(1568)
        expect(width * height).toBeLessThanOrEqual(1_150_000)
        expect(width / height).toBeCloseTo(850 / 1100, 1)
      }
      expect(c.user).toContain('Pages 1-3 are attached to this message as pictures')
    }
    // Sent: the PDF, the note and each page are files of the workspace, next to each other.
    await expect
      .poll(() => workspacePaths(page))
      .toEqual([
        '/attachments/Scanned_invoice-page-1.jpg',
        '/attachments/Scanned_invoice-page-2.jpg',
        '/attachments/Scanned_invoice-page-3.jpg',
        '/attachments/Scanned_invoice.pdf',
        '/attachments/Scanned_invoice.scan.md',
      ])
    if (dir) {
      for (const width of [1280, 390, 320]) {
        await page.setViewportSize({ width, height: width > 400 ? 800 : 700 })
        expect(await sidewaysScroll(page), `${width}px`).toBe(0)
        await page.screenshot({ path: `${dir}/scan-sent-${width}.png` })
      }
    }
  })

  test('scans as scanners write them - CCITT G4 (BlackIs1 too), JBIG2, JPEG 2000, pages turned by /Rotate, a page in strips, stencil masks over a picture and of two inks: every page goes upright, at its size', async ({
    page,
  }) => {
    const { calls } = await mockGemini(
      page,
      script((c) =>
        c.images.filter((t) => t === 'image/jpeg').length === 9 ? 'I read nine pages.' : 'No.',
      ),
    )
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    const scans: [string, number][] = [
      ['ccitt-g4', 1],
      ['jbig2-generic', 1],
      ['jpx', 1],
      ['rotate', 2],
      ['multi-strip', 1],
      ['ccitt-blackis1', 1],
      ['stencil-over-picture', 1],
      ['two-inks', 1],
    ]
    let expected = 0
    for (const [name, pages] of scans) {
      const pdf = readFileSync(new URL(`../tests/fixtures/scans/${name}.pdf`, import.meta.url))
      await attach(page, `${name}.pdf`, pdf)
      expected += 1 + pages
      await expect(chips(page)).toHaveCount(expected)
    }
    for (const [name, pages] of scans)
      await expect(chips(page).filter({ hasText: `${name}.scan.md` })).toContainText(
        `Scan · pages the assistant sees: ${pages} of ${pages}`,
      )
    const dir = process.env.SCAN_RENDERS
    if (dir) mkdirSync(dir, { recursive: true })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: width > 400 ? 800 : 700 })
      expect(await sidewaysScroll(page), `${width}px`).toBe(0)
      if (dir) await page.screenshot({ path: `${dir}/scan-codecs-${width}.png` })
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await send(page, 'Read them')
    await expect(answer(page)).toHaveText('I read nine pages.')
    const c = calls.find((x) => x.inline.some((p) => p.mimeType === 'image/jpeg'))!
    const pictures = c.inline.filter((p) => p.mimeType === 'image/jpeg')
    expect(pictures).toHaveLength(9)
    // The pages as the model gets them.
    if (dir)
      pictures.forEach((p, i) =>
        writeFileSync(`${dir}/scan-codecs-page-${i + 1}.jpg`, Buffer.from(p.data, 'base64')),
      )
    const sizes = pictures.map((p) => jpegSize(p.data))
    // A4 at 200 dpi within 1.15 MP; the JPEG 2000 page is a 100 dpi one, sent as it is.
    expect(sizes.map((s) => `${s.width}x${s.height}`).sort()).toEqual([
      '827x1170',
      ...Array.from({ length: 8 }, () => '901x1275'),
    ])
    const boxes: [number, number][] = []
    for (const p of pictures) {
      // Upright: the black square top left, the other corners white - read in the browser.
      const corners = await page.evaluate(async (data) => {
        const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const mean = (x0: number, y0: number, x1: number, y1: number) => {
          const w = Math.round((x1 - x0) * bitmap.width)
          const h = Math.round((y1 - y0) * bitmap.height)
          const { data } = ctx.getImageData(x0 * bitmap.width, y0 * bitmap.height, w, h)
          let sum = 0
          for (let i = 0; i < data.length; i += 4) sum += data[i]
          return sum / (w * h)
        }
        const box = ctx.getImageData(0.65 * bitmap.width, 0.66 * bitmap.height, 50, 50).data
        let red = 0
        let green = 0
        for (let i = 0; i < box.length; i += 4) {
          red += box[i]
          green += box[i + 1]
        }
        return [
          mean(0.085, 0.06, 0.15, 0.1),
          mean(0.9, 0.04, 0.97, 0.07),
          mean(0.9, 0.95, 0.97, 0.98),
          mean(0.01, 0.97, 0.08, 1),
          red / (box.length / 4),
          green / (box.length / 4),
        ]
      }, p.data)
      expect(corners[0]).toBeLessThan(40)
      for (const v of corners.slice(1, 4)) expect(v).toBeGreaterThan(240)
      boxes.push([corners[4], corners[5]])
    }
    // The lower right of each page: white on seven; the gray photo under the stencil's text (it
    // shows through where the mask does not paint); the second ink's red block over the first.
    const sorted = boxes.sort((a, b) => a[1] - b[1])
    expect(sorted[0][0]).toBeGreaterThan(200)
    expect(sorted[0][1]).toBeLessThan(40)
    expect(Math.abs(sorted[1][0] - 120)).toBeLessThan(20)
    expect(Math.abs(sorted[1][1] - 120)).toBeLessThan(20)
    for (const [r, g] of sorted.slice(2)) expect(Math.min(r, g)).toBeGreaterThan(240)
    // A text page of 1-bit made gray: well within the page budget.
    for (const p of pictures) expect(Buffer.from(p.data, 'base64').length).toBeLessThan(800 * 1024)
  })

  test('a long scan: the first 20 pages go, and both the model and the person are told the rest did not', async ({
    page,
  }) => {
    const { calls } = await mockGemini(
      page,
      script(() => 'Read what came.'),
    )
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    const pdf = makeScanPdf(
      Array.from({ length: 23 }, () => ({ picture: { width: 120, height: 160 } })),
    )
    await attach(page, 'long.pdf', pdf)
    await expect(chips(page).first()).toContainText('Scan · pages the assistant sees: 20 of 23')
    await expect(chips(page)).toHaveCount(21)
    await send(page, 'Summarise it')
    await expect(answer(page)).toHaveText('Read what came.')
    const c = calls.find((x) => x.inline.some((p) => p.mimeType === 'image/jpeg'))!
    expect(c.inline.filter((p) => p.mimeType === 'image/jpeg')).toHaveLength(20)
    expect(c.user).toContain(
      'Pages 21-23 were not sent: at most 20 pages of a scan go with one message',
    )
  })

  test('a model that reads no pictures: no page is read or sent; the note goes to the model and is shown on the attachment', async ({
    page,
  }) => {
    const workers: string[] = []
    page.on('worker', (w) => workers.push(w.url()))
    const { calls } = await mockChatApi(
      page,
      DEEPSEEK_API,
      fixture('deepseek-models.json'),
      (c): ChatReply =>
        c.stage === 'planner'
          ? (plan('Read it') as ChatReply)
          : c.stage === 'executor'
            ? { text: 'Done.' }
            : {
                text: /model answering cannot read pictures/.test(c.user)
                  ? 'I cannot see this scan: choose a model that reads images.'
                  : 'I read it.',
              },
    )
    await page.goto('./')
    await page.getByRole('button', { name: /^DeepSeek/ }).click()
    await page.getByLabel('API key').fill('sk-not-a-real-key')
    await page.getByRole('button', { name: 'Connect' }).click()
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await attach(page, 'scan.pdf', makeScanPdf([{ picture: { width: 300, height: 400 } }]))
    await expect(chips(page).locator('.awr-file__name')).toHaveText(['scan.scan.md'])
    await expect(chips(page).first()).toContainText(
      'Scan · this chat model cannot read pictures, so the assistant cannot see it',
    )
    // The PDF was parsed; no scan worker was started.
    expect(workers.some((u) => /scan\.worker/.test(u))).toBe(false)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      expect(await sidewaysScroll(page), `${width}px`).toBe(0)
      if (process.env.SCAN_RENDERS)
        await page.screenshot({ path: `${process.env.SCAN_RENDERS}/scan-no-images-${width}.png` })
    }
    await send(page, 'What does it say?')
    await expect(answer(page)).toHaveText(
      'I cannot see this scan: choose a model that reads images.',
    )
    expect(calls.some((c) => /"image_url"|data:image\//.test(c.raw))).toBe(false)
  })

  test('a PDF with no text and no picture is refused in words; nothing is attached', async ({
    page,
  }) => {
    await mockGemini(page)
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await attach(page, 'empty.pdf', makeScanPdf([{ blank: true }]))
    await expect(page.locator('.awr-notice')).toContainText(
      'empty.pdf: This PDF is a scan, and none of its pages could be read as a picture.',
    )
    await expect(chips(page)).toHaveCount(0)
  })
})
