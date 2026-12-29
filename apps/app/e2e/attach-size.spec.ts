import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { discPng, makePdf } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { filePaths } from './listed.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'

/**
 * The size of an attachment is judged on what is SENT. The app's cap (10 MB: one file of the
 * workspace) holds a photo after the composer made it smaller and a PDF by its Markdown; the
 * original of either is held to 50 MB (a picture's also to 200 megapixels, read from its header)
 * before anything reads or decodes it. One message carries at most 20 pictures and 20 MB. Over
 * the BUILT app, the real composer, PDF converter and provider SDK - only the provider's answers
 * are scripted.
 */

const MB = 1024 * 1024
/** A size as the app writes it (`formatBytes`): "14 MB", "13.6 MB". */
const megabytes = (bytes: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(bytes / MB)

const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const attach = (page: Page, name: string, mimeType: string, content: Uint8Array) =>
  page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name, mimeType, buffer: Buffer.from(content) })
const chips = (page: Page) => page.locator('.awr-files .awr-file')
const notice = (page: Page) => page.locator('.awr-composer2 .awr-notice')

/**
 * A photo-sized JPEG made by the page's own encoder at quality 1: a gradient under strong noise,
 * about 2.7 bytes a pixel - 2600 × 1950 is a 13 MB-class file. Nothing of it is in the repo.
 */
const photo = async (page: Page, width: number, height: number): Promise<Buffer> => {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')!
      const image = ctx.createImageData(w, h)
      let seed = 7
      const noise = () => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
        return ((seed >>> 24) / 255 - 0.5) * 256
      }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          image.data[i] = 60 + (150 * y) / h + noise()
          image.data[i + 1] = 120 + (60 * x) / w + noise()
          image.data[i + 2] = 200 - (120 * y) / h + noise()
          image.data[i + 3] = 255
        }
      ctx.putImageData(image, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 1 })
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(blob)
      })
      return url.slice(url.indexOf(',') + 1)
    },
    [width, height],
  )
  return Buffer.from(base64, 'base64')
}

/** A JPEG's size from its frame header - read here, independently of the package's reader. */
const jpegSize = (jpeg: Buffer) => {
  expect(jpeg.readUInt16BE(0)).toBe(0xffd8)
  for (let p = 2; p + 9 < jpeg.length; p += 2 + jpeg.readUInt16BE(p + 2)) {
    expect(jpeg[p]).toBe(0xff)
    if (jpeg[p + 1]! >= 0xc0 && jpeg[p + 1]! <= 0xc2)
      return { height: jpeg.readUInt16BE(p + 5), width: jpeg.readUInt16BE(p + 7) }
  }
  throw new Error('no frame header')
}

/** A PNG's signature and IHDR only - it declares its size and holds no picture to decode. */
const pngHeader = (width: number, height: number) => {
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0)
  png.writeUInt32BE(13, 8)
  png.write('IHDR', 12, 'ascii')
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  png.set([8, 6, 0, 0, 0], 24)
  return png
}

/** Count the page's decodes (`createImageBitmap`: what the composer makes a picture smaller with). */
const countDecodes = (page: Page) =>
  page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window)
    const w = window as unknown as { __decodes: number }
    w.__decodes = 0
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) => {
      w.__decodes++
      return real(...args)
    }) as typeof createImageBitmap
  })
const decodes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __decodes: number }).__decodes)

/** The picture the model got with the message (the executor's call). */
const sentPicture = (calls: GeminiCall[]) => {
  const part = calls.find((c) => c.stage === 'executor' && c.inline.length)?.inline[0]
  expect(part, 'the executor got a picture').toBeDefined()
  return { mimeType: part!.mimeType, bytes: Buffer.from(part!.data, 'base64') }
}

test('a 13 MB photo is made smaller on attach and sent - not refused: the note says so, the model gets at most 1568 px / 1.15 MP, well under the cap; two of them fit one message', async ({
  page,
}) => {
  await countDecodes(page)
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Look at the picture')
      : c.stage === 'executor'
        ? { text: 'Looked.' }
        : { text: c.images.length ? 'A blue and sandy picture.' : 'I see no picture.' },
  )
  await start(page)
  const original = await photo(page, 2600, 1950)
  expect(original.length, 'over the 10 MB cap').toBeGreaterThan(10 * MB)

  await attach(page, 'IMG_2041.jpg', 'image/jpeg', original)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['IMG_2041.jpg'])
  const note = `reduced from ${megabytes(original.length)}`
  await expect(chips(page).locator('.awr-file__note')).toHaveText(note)
  await expect(notice(page)).toHaveCount(0)
  expect(await decodes(page)).toBe(1)
  // A second one: 28 MB of originals, but the message carries what goes - under its 20 MB.
  await attach(page, 'IMG_2042.jpg', 'image/jpeg', original)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['IMG_2041.jpg', 'IMG_2042.jpg'])
  await expect(chips(page).locator('.awr-file__note')).toHaveText([note, note])
  await expect(notice(page)).toHaveCount(0)

  await send(page, 'What is in the pictures?')
  await expect(answer(page)).toHaveText('A blue and sandy picture.')
  expect(calls.find((c) => c.stage === 'executor')?.images).toEqual(['image/jpeg', 'image/jpeg'])
  const sent = sentPicture(calls)
  expect(sent.mimeType).toBe('image/jpeg')
  expect(sent.bytes.length, 'well under the cap').toBeLessThan(2 * MB)
  const { width, height } = jpegSize(sent.bytes)
  expect(Math.max(width, height)).toBeLessThanOrEqual(1568)
  // 1.15 MP, to a whole pixel (each side is rounded).
  expect(width * height).toBeLessThanOrEqual(1_150_000 + width + height)
  expect(width / height).toBeCloseTo(4 / 3, 2)
  // The workspace keeps what was sent.
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect
    .poll(() => filePaths(page))
    .toEqual(['/attachments/IMG_2041.jpg', '/attachments/IMG_2042.jpg'])
})

test('the original of a picture past its bounds is refused in words before anything decodes it: over 50 MB, over 200 megapixels', async ({
  page,
}, testInfo) => {
  await countDecodes(page)
  await mockGemini(page)
  await start(page)
  // 50 MB and a byte - a JPEG's first bytes, then nothing (it is never read). From a file on
  // disk: the way a picker hands over a large file.
  const huge = testInfo.outputPath('huge.jpg')
  const bytes = Buffer.alloc(50 * MB + 1)
  bytes.writeUInt16BE(0xffd8, 0)
  writeFileSync(huge, bytes)
  await page.locator('.awr-composer2 input[type="file"]').setInputFiles(huge)
  await expect(notice(page)).toHaveText('huge.jpg is larger than 50 MB, so it was not added.')
  await expect(chips(page)).toHaveCount(0)

  // 33 bytes that declare 30000 × 30000 px: 3.6 GB once decoded.
  await attach(page, 'bomb.png', 'image/png', pngHeader(30_000, 30_000))
  await expect(notice(page)).toHaveText(
    'bomb.png has more than 200 megapixels, so it was not added.',
  )
  await expect(chips(page)).toHaveCount(0)
  expect(await decodes(page), 'neither was decoded').toBe(0)
})

test('a picture the browser cannot decode goes on as it is - over 10 MB it is refused in words, as before; a photo within the limits goes unchanged, without a note', async ({
  page,
}) => {
  await countDecodes(page)
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Look') : { text: c.images.length ? 'Seen.' : 'Nothing.' },
  )
  await start(page)
  // No decoder for this (a HEIC that stayed HEIC, say): tried, and judged as it is.
  await attach(page, 'IMG_0001.heic', 'image/heic', Buffer.alloc(12 * MB, 7))
  await expect(notice(page)).toHaveText('IMG_0001.heic is larger than 10 MB, so it was not added.')
  await expect(chips(page)).toHaveCount(0)
  expect(await decodes(page)).toBe(1)

  // Within the limits (1200 × 900): the very bytes go, no note.
  const small = await photo(page, 1200, 900)
  await attach(page, 'small.jpg', 'image/jpeg', small)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['small.jpg'])
  await expect(chips(page).locator('.awr-file__note')).toHaveCount(0)
  await send(page, 'And this one?')
  await expect(answer(page)).toHaveText('Seen.')
  expect(sentPicture(calls).bytes.equals(small)).toBe(true)
})

test('a PDF over the 10 MB cap is read as Markdown and sent - not refused; its text is kept on the device, and the chat says the original was not', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? plan('Read the report')
      : c.stage === 'executor'
        ? { text: 'Read it.' }
        : { text: /Revenue grew 12 percent/.test(c.user) ? 'Revenue grew 12%.' : 'No report.' },
  )
  await start(page)
  // 11 MB: one page of text, and a stream no page uses.
  const pdf = makePdf([['Quarterly report', 'Revenue grew 12 percent.']], { padBytes: 11 * MB })
  expect(pdf.length).toBeGreaterThan(10 * MB)
  await attach(page, 'Q3 report.pdf', 'application/pdf', pdf)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['Q3_report.md'])
  await expect(chips(page).locator('.awr-file__note')).toHaveText('converted from Q3 report.pdf')
  await expect(notice(page)).toHaveCount(0)

  await send(page, 'Summarise the report')
  await expect(answer(page)).toHaveText('Revenue grew 12%.')
  // The model read the text; no byte of the PDF went.
  expect(calls.some((c) => /Revenue grew 12 percent/.test(c.user))).toBe(true)
  expect(calls.flatMap((c) => c.images)).toEqual([])
  await expect(page.locator('.notice--bar').filter({ hasText: 'Q3_report.pdf' })).toContainText(
    'Q3_report.pdf is larger than 10 MB, so only its text was kept on this device - the original was not saved.',
  )
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect.poll(() => filePaths(page)).toEqual(['/attachments/Q3_report.md'])
})

test('one message takes at most 20 pictures: of 21 added at once, 20 are kept and the 21st is said; one more later is said too', async ({
  page,
}) => {
  await countDecodes(page)
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Look') : { text: `${c.images.length} pictures.` },
  )
  await start(page)
  const png = Buffer.from(discPng())
  const name = (n: number) => `pic-${String(n).padStart(2, '0')}.png`
  await page.locator('.awr-composer2 input[type="file"]').setInputFiles(
    Array.from({ length: 21 }, (_, i) => ({
      name: name(i + 1),
      mimeType: 'image/png',
      buffer: png,
    })),
  )
  await expect(notice(page)).toHaveText(
    'pic-21.png: not added - at most 20 pictures go in one message.',
  )
  await expect(chips(page)).toHaveCount(20)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(
    Array.from({ length: 20 }, (_, i) => name(i + 1)),
  )
  // The one left out was not even read.
  expect(await decodes(page)).toBe(20)
  // The twenty already in the composer count: one more is said the same way.
  await attach(page, name(22), 'image/png', png)
  await expect(notice(page)).toHaveText(
    'pic-22.png: not added - at most 20 pictures go in one message.',
  )
  await expect(chips(page)).toHaveCount(20)
  // A text file still has room (only pictures count against the twenty).
  await attach(page, 'notes.md', 'text/markdown', new TextEncoder().encode('# Notes'))
  await expect(chips(page)).toHaveCount(21)
  await expect(notice(page)).toHaveCount(0)

  await send(page, 'How many pictures?')
  await expect(answer(page)).toHaveText('20 pictures.')
  expect(calls.find((c) => c.stage === 'executor')?.images).toHaveLength(20)
})

test('one message carries at most 20 MB: of three 8 MB text files, two are kept and the third is said', async ({
  page,
}) => {
  await mockGemini(page)
  await start(page)
  const text = Buffer.alloc(8 * MB, 'a')
  await page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles(
      ['a.txt', 'b.txt', 'c.txt'].map((name) => ({ name, mimeType: 'text/plain', buffer: text })),
    )
  await expect(notice(page)).toHaveText('c.txt: not added - this message would be over 20 MB.')
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['a.txt', 'b.txt'])
  // Taken out, there is room again.
  await chips(page).first().getByRole('button', { name: 'Remove a.txt' }).click()
  await attach(page, 'c.txt', 'text/plain', text)
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['b.txt', 'c.txt'])
  await expect(notice(page)).toHaveCount(0)
})

// ── phones: the note in the chip ──────────────────────────────────────────────────────────────

/** Where the renders go when asked for (`ATTACH_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.ATTACH_RENDERS

test.describe('on a phone', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })
  for (const size of [
    { width: 390, height: 844, render: true },
    { width: 320, height: 640, render: false },
  ]) {
    test(`${size.width} px: a made-smaller photo's chip and its note fit - no sideways scroll`, async ({
      page,
    }) => {
      await mockGemini(page)
      await page.setViewportSize({ width: size.width, height: size.height })
      await start(page)
      await attach(
        page,
        'PXL_20261129_103512417.PORTRAIT.jpg',
        'image/jpeg',
        await photo(page, 2600, 1950),
      )
      const chip = chips(page)
      await expect(chip.locator('.awr-file__note')).toHaveText(/^reduced from 1\d(\.\d)? MB$/)
      expect(await sidewaysScroll(page)).toBe(0)
      for (const part of [chip, chip.locator('.awr-file__name'), chip.locator('.awr-file__note')]) {
        const box = (await part.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      }
      // The note is inside its chip, under the name, and the remove button still fits beside it.
      const chipBox = (await chip.boundingBox())!
      const noteBox = (await chip.locator('.awr-file__note').boundingBox())!
      const nameBox = (await chip.locator('.awr-file__name').boundingBox())!
      expect(noteBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height - 1)
      expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(chipBox.y + chipBox.height)
      const remove = chip.getByRole('button', { name: /^Remove / })
      await expect(remove).toBeVisible()
      expect((await remove.boundingBox())!.x + 1).toBeGreaterThan(noteBox.x + noteBox.width)
      if (RENDERS && size.render)
        await page.screenshot({ path: `${RENDERS}/composer-photo-${size.width}.png` })
    })
  }
})
