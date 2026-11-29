import type { Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall, type GeminiReply } from './providers.ts'

/**
 * A reference picture larger than the image provider takes, in the BUILT app: a photo of the
 * Files panel is kept as it was (6000 x 4000 here, 9 MB), and `generate_image` with it sends a
 * smaller copy - made by the core's `fitReferenceImage` in the app's Web Worker - while the file
 * in the workspace stays the original. The pictures are made IN THE PAGE (a canvas), so no fixture
 * here is over a few kilobytes; only the providers' HTTP answers are scripted.
 */

const MAX_SIDE = 4096
const MAX_BYTES = 8 * 1024 * 1024

/** Before the app loads: long tasks, frames, and when each fit worker lived (its own script). */
const watchThePage = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as {
      __longTasks: { start: number; duration: number }[]
      __frames: number[]
      __fitWorkers: { start: number; end: number }[]
    }
    w.__longTasks = []
    w.__frames = []
    w.__fitWorkers = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        w.__longTasks.push({ start: e.startTime, duration: e.duration })
    }).observe({ type: 'longtask', buffered: true })
    const frame = (t: number) => {
      w.__frames.push(t)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    const Native = window.Worker
    window.Worker = class extends Native {
      private lived?: { start: number; end: number }
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        if (/fit-reference/.test(String(url))) {
          this.lived = { start: performance.now(), end: 0 }
          w.__fitWorkers.push(this.lived)
        }
      }
      terminate() {
        if (this.lived && !this.lived.end) this.lived.end = performance.now()
        super.terminate()
      }
    }
  })

/** What the page saw while the fit workers lived: the longest task, the frames, the longest gap. */
const whileFitting = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as {
      __longTasks: { start: number; duration: number }[]
      __frames: number[]
      __fitWorkers: { start: number; end: number }[]
    }
    const lived = w.__fitWorkers.map((f) => ({ start: f.start, end: f.end || performance.now() }))
    const within = (t: number) => lived.some((f) => t >= f.start && t <= f.end)
    // How long a task kept the page busy WHILE a worker worked: the part of it inside the
    // window. The task that starts the worker (the core reading the file, then starting it) and
    // the one that begins with its answer (the image request being built) are the page's own
    // work before and after the fit; only what overlaps the fit counts.
    const inside = (t: { start: number; duration: number }) =>
      Math.max(
        0,
        ...lived.map((f) => Math.min(t.start + t.duration, f.end) - Math.max(t.start, f.start)),
      )
    const tasks = w.__longTasks.map(inside)
    const frames = w.__frames.filter(within)
    const gaps = frames.slice(1).map((t, i) => t - frames[i])
    return {
      workers: lived.length,
      fitMs: lived.map((f) => Math.round(f.end - f.start)),
      longestTask: Math.round(Math.max(0, ...tasks)),
      frames: frames.length,
      longestGap: Math.round(Math.max(0, ...gaps)),
      longestTaskOfRun: Math.round(Math.max(0, ...w.__longTasks.map((t) => t.duration))),
    }
  })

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
const rows = (page: Page) => page.locator('.awr-filelist__path')

/**
 * Pictures drawn in the page and put through the Files panel's own upload (its file input), as
 * a person's would be. Returns each one's SHA-256, to find the stored file unchanged later.
 * - `photo`: 6000 x 4000, a gradient with grain, JPEG 0.85 (about 9 MB: over 4096 px AND 8 MiB);
 * - `portrait`: the same stored landscape, with EXIF orientation 6 (a phone's portrait photo);
 * - `screenshot`: 5000 x 3000 PNG of text (about 1.3 MB: over 4096 px only).
 */
const uploadDrawn = (page: Page, which: ('photo' | 'portrait' | 'screenshot')[]) =>
  page.evaluate(async (names) => {
    const photo = async () => {
      const c = new OffscreenCanvas(6000, 4000)
      const x = c.getContext('2d')!
      const g = x.createLinearGradient(0, 0, 6000, 4000)
      g.addColorStop(0, '#c33')
      g.addColorStop(0.5, '#3c3')
      g.addColorStop(1, '#33c')
      x.fillStyle = g
      x.fillRect(0, 0, 6000, 4000)
      const band = x.getImageData(0, 0, 6000, 400)
      for (let i = 0; i < band.data.length; i++)
        band.data[i] = (band.data[i] + (((i * 2654435761) >>> 24) % 64)) & 255
      for (let y = 0; y < 4000; y += 400) x.putImageData(band, 0, y)
      return new Uint8Array(
        await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer(),
      )
    }
    // An APP1 Exif segment (big-endian TIFF, one IFD entry: Orientation = 6) after the SOI.
    const rotated = (jpeg: Uint8Array) => {
      const tiff = [
        0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]
      const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
      const app1 = [0xff, 0xe1, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255, ...body]
      const out = new Uint8Array(jpeg.length + app1.length)
      out.set(jpeg.subarray(0, 2))
      out.set(app1, 2)
      out.set(jpeg.subarray(2), 2 + app1.length)
      return out
    }
    const screenshot = async () => {
      const c = new OffscreenCanvas(5000, 3000)
      const x = c.getContext('2d')!
      x.fillStyle = '#fafafa'
      x.fillRect(0, 0, 5000, 3000)
      x.fillStyle = '#123'
      x.font = '48px sans-serif'
      for (let y = 60; y < 3000; y += 80)
        x.fillText(`Quarterly plan - row ${y} - the numbers are up and to the right`, 40, y)
      return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
    }
    const files: File[] = []
    for (const name of names) {
      const bytes =
        name === 'photo'
          ? await photo()
          : name === 'portrait'
            ? rotated(await photo())
            : await screenshot()
      const ext = name === 'screenshot' ? 'png' : 'jpg'
      files.push(
        new File([bytes], `${name}.${ext}`, { type: ext === 'png' ? 'image/png' : 'image/jpeg' }),
      )
    }
    const hashes: Record<string, string> = {}
    for (const f of files) {
      const digest = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
      hashes[`/uploads/${f.name}`] = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
      hashes[`/uploads/${f.name}:size`] = String(f.size)
    }
    const input = document.querySelector<HTMLInputElement>('[data-testid="workspace-upload"]')!
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(f)
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return hashes
  }, which)

/** A stored file of the workspace (the app's database), as its SHA-256 and size. */
const storedFile = (page: Page, path: string) =>
  page.evaluate(async (p) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('agent-app-files')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      // Keyed by namespace and path: found by its path, as the Files panel lists it.
      const file = await new Promise<{ content: string; size: number } | undefined>(
        (resolve, reject) => {
          const all = db.transaction('files').objectStore('files').getAll()
          all.onsuccess = () =>
            resolve(
              (all.result as { path: string; content: string; size: number }[]).find(
                (f) => f.path === p,
              ),
            )
          all.onerror = () => reject(all.error)
        },
      )
      if (!file) return undefined
      const bin = atob(file.content)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return {
        sha: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
        size: bytes.length,
      }
    } finally {
      db.close()
    }
  }, path)

/** A picture of a request, decoded by the browser itself: its real size, type and bytes. */
const decoded = (page: Page, part: { mimeType: string; data: string }) =>
  page.evaluate(async ({ mimeType, data }) => {
    const bin = atob(data)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }))
    const size = { width: bitmap.width, height: bitmap.height, bytes: bytes.length, mimeType }
    bitmap.close()
    return size
  }, part)

const lastResult = (c: GeminiCall) => c.functionResponses[c.functionResponses.length - 1]

/** The executor makes a picture with these references once, then answers. */
const rideWith =
  (images: string[]) =>
  (c: GeminiCall): GeminiReply => {
    if (c.model.includes('image')) return { image: TINY_PNG }
    if (c.stage === 'planner') return plan('Make the picture')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (c.stage === 'executor')
      return lastResult(c)
        ? { text: 'Done.' }
        : {
            call: {
              name: 'generate_image',
              args: { prompt: 'The person in the picture, riding a dinosaur', images },
            },
          }
    return { text: /\/media\/image-/.test(c.user) ? 'Here you are on a dinosaur.' : 'No picture.' }
  }
// A 1 x 1 PNG: the image model's answer.
const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

test('a 6000 x 4000 photo and a 5000 x 3000 screenshot of the Files panel go to the image model as copies within the bounds, made in a Web Worker while the page keeps answering - the files stay the originals', async ({
  page,
}) => {
  await watchThePage(page)
  const { calls } = await mockGemini(
    page,
    rideWith(['/uploads/photo.jpg', '/uploads/screenshot.png']),
  )
  await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  const hashes = await uploadDrawn(page, ['photo', 'screenshot'])
  await expect(rows(page)).toHaveText(['/uploads/photo.jpg', '/uploads/screenshot.png'])
  expect(Number(hashes['/uploads/photo.jpg:size'])).toBeGreaterThan(MAX_BYTES)
  await send(page, 'Make a picture of me riding a dinosaur, like my photo')
  await expect(answer(page)).toHaveText('Here you are on a dinosaur.')

  // The image request: two pictures, each within the bounds - the photo a JPEG at 4096 px on its
  // longer side, the screenshot still a PNG (it fits) - as the browser decodes them.
  const made = calls.filter((c) => c.model.includes('image'))
  expect(made).toHaveLength(1)
  expect(made[0].images).toEqual(['image/jpeg', 'image/png'])
  const [photo, screenshot] = await Promise.all(made[0].inline.map((p) => decoded(page, p)))
  expect(photo).toMatchObject({ width: 4095, height: 2730, mimeType: 'image/jpeg' })
  expect(screenshot).toMatchObject({ width: 4095, height: 2457, mimeType: 'image/png' })
  for (const p of [photo, screenshot]) {
    expect(Math.max(p.width, p.height)).toBeLessThanOrEqual(MAX_SIDE)
    expect(p.bytes).toBeLessThan(MAX_BYTES)
  }
  // Together within the 12 MiB the provider gets at most.
  expect(photo.bytes + screenshot.bytes).toBeLessThanOrEqual(12 * 1024 * 1024)

  // What the language model read: the paths and which went smaller - never the bytes.
  const after = calls.filter((c) => c.stage === 'executor' && c.functionResponses.length)
  const result = JSON.stringify(lastResult(after[0]).response)
  expect(result).toContain('"fitted":["/uploads/photo.jpg","/uploads/screenshot.png"]')
  for (const p of made[0].inline) expect(result).not.toContain(p.data.slice(0, 40))

  // The workspace files are the originals, byte for byte.
  for (const path of ['/uploads/photo.jpg', '/uploads/screenshot.png']) {
    expect(await storedFile(page, path)).toEqual({
      sha: hashes[path],
      size: Number(hashes[`${path}:size`]),
    })
  }
  // Made in a worker of its own, one per picture, each gone afterwards - and the page answered
  // meanwhile: no long task over 100 ms on its thread while they worked, and frames kept coming.
  // (The gap between frames is logged, not asserted: on a busy machine the compositor is late
  // with the main thread idle - the long task is what says the page itself was held up.)
  const seen = await whileFitting(page)
  console.log(`fit-reference: ${JSON.stringify(seen)}`)
  expect(seen.workers).toBe(2)
  expect(seen.longestTask).toBeLessThan(100)
  expect(seen.frames).toBeGreaterThan(5)
})

test('a portrait phone photo (stored 6000 x 4000 with EXIF orientation 6) goes upright, 4096 px on its longer side', async ({
  page,
}) => {
  await watchThePage(page)
  const { calls } = await mockGemini(page, rideWith(['/uploads/portrait.jpg']))
  await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  const hashes = await uploadDrawn(page, ['portrait'])
  await expect(rows(page)).toHaveText(['/uploads/portrait.jpg'])
  await send(page, 'Make a picture of me riding a dinosaur')
  await expect(answer(page)).toHaveText('Here you are on a dinosaur.')
  const made = calls.filter((c) => c.model.includes('image'))
  const sent = await decoded(page, made[0].inline[0])
  expect(sent).toMatchObject({ width: 2730, height: 4095, mimeType: 'image/jpeg' })
  expect(sent.bytes).toBeLessThan(MAX_BYTES)
  expect(await storedFile(page, '/uploads/portrait.jpg')).toEqual({
    sha: hashes['/uploads/portrait.jpg'],
    size: Number(hashes['/uploads/portrait.jpg:size']),
  })
})

/** A PNG whose header says 30000 x 30000 (3.6 GB once decoded) - 70 bytes on disk. */
const bombPng = (): Buffer => {
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52]
  return Buffer.from([
    ...head,
    ...be32(30_000),
    ...be32(30_000),
    8,
    6,
    0,
    0,
    0,
    ...new Array(41).fill(0),
  ])
}

test('a 30000 x 30000 PNG header is refused before anything decodes it: no worker, no image request, the reason to the model', async ({
  page,
}) => {
  await watchThePage(page)
  // The executor says it is too large only when the tool's answer said why; the answer says so.
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'executor' && lastResult(c)
      ? {
          text: /not opened/.test(JSON.stringify(lastResult(c).response))
            ? 'It is too large.'
            : 'Something else.',
        }
      : c.stage === 'synthesizer'
        ? { text: /It is too large/.test(c.user) ? 'That picture is too large to use.' : 'Made.' }
        : rideWith(['/uploads/huge.png'])(c),
  )
  await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'huge.png',
    mimeType: 'image/png',
    buffer: bombPng(),
  })
  await expect(rows(page)).toHaveText(['/uploads/huge.png'])
  await send(page, 'Make a picture of me riding a dinosaur')
  // The answer was written from what the tool said: the reason reached the model.
  await expect(answer(page)).toHaveText('That picture is too large to use.')
  const after = calls.filter((c) => c.stage === 'executor' && c.functionResponses.length)
  const result = JSON.stringify(lastResult(after[0]).response)
  expect(result).toContain('30000x30000 px (900 MP)')
  expect(result).toContain('this one is not opened')
  expect(calls.filter((c) => c.model.includes('image'))).toHaveLength(0)
  expect((await whileFitting(page)).workers).toBe(0)
})

/** The fit worker of the built app (`dist/assets/fit-reference.worker-<hash>.js`). */
const fitWorkerUrl = () => {
  const name = readdirSync(new URL('../dist/assets/', import.meta.url)).find((f) =>
    /^fit-reference\.worker-[\w-]+\.js$/.test(f),
  )
  if (!name) throw new Error('the build has no fit-reference worker')
  return `assets/${name}`
}

test("the core's fitReferenceImage in the app's worker, on the browser's own codecs: falling quality and size until it fits, a PNG kept when it fits, transparency on white", async ({
  page,
}) => {
  await page.goto('./')
  const out = await page.evaluate(async (url) => {
    const fit = (
      bytes: Uint8Array,
      mediaType: string,
      width: number,
      height: number,
      bounds: { maxSide: number; maxBytes: number },
    ) =>
      new Promise<{ ok: boolean; bytes?: Uint8Array; mediaType?: string; error?: string }>(
        (resolve) => {
          const worker = new Worker(url, { type: 'module' })
          worker.onmessage = (ev) => {
            worker.terminate()
            resolve(ev.data)
          }
          worker.postMessage(
            {
              type: 'fit-reference',
              picture: { bytes, mediaType, width, height, path: '/x' },
              bounds,
            },
            [bytes.buffer],
          )
        },
      )
    const look = async (answer: { bytes?: Uint8Array; mediaType?: string }) => {
      if (!answer.bytes) return undefined
      const bitmap = await createImageBitmap(new Blob([answer.bytes as Uint8Array<ArrayBuffer>]))
      const c = new OffscreenCanvas(bitmap.width, bitmap.height)
      const x = c.getContext('2d')!
      x.drawImage(bitmap, 0, 0)
      const corner = [...x.getImageData(0, 0, 1, 1).data]
      const head = [...answer.bytes.subarray(0, 4)]
      return {
        width: bitmap.width,
        height: bitmap.height,
        bytes: answer.bytes.length,
        mediaType: answer.mediaType,
        head,
        corner,
      }
    }
    // A photo with grain: at 1024 px a first JPEG is far over 120 KB - the ladder must step down.
    const noisy = async (w: number, h: number, type: string, alpha = false) => {
      const c = new OffscreenCanvas(w, h)
      const x = c.getContext('2d')!
      if (!alpha) {
        x.fillStyle = '#4a7'
        x.fillRect(0, 0, w, h)
      }
      const band = x.createImageData(w, 200)
      for (let i = 0; i < band.data.length; i += 4) {
        const r = (i * 2654435761) >>> 24
        band.data[i] = r
        band.data[i + 1] = (r * 7) & 255
        band.data[i + 2] = (r * 13) & 255
        band.data[i + 3] = 255
      }
      for (let y = alpha ? 200 : 0; y < (alpha ? h - 200 : h); y += 200) x.putImageData(band, 0, y)
      return new Uint8Array(await (await c.convertToBlob({ type, quality: 0.9 })).arrayBuffer())
    }
    const screenshot = async () => {
      const c = new OffscreenCanvas(5000, 3000)
      const x = c.getContext('2d')!
      x.fillStyle = '#fff'
      x.fillRect(0, 0, 5000, 3000)
      x.fillStyle = '#123'
      x.font = '40px sans-serif'
      for (let y = 50; y < 3000; y += 70) x.fillText(`row ${y}: total 1,234.56`, 30, y)
      return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
    }
    return {
      ladder: await look(
        await fit(await noisy(6000, 4000, 'image/jpeg'), 'image/jpeg', 6000, 4000, {
          maxSide: 1024,
          maxBytes: 120_000,
        }),
      ),
      png: await look(
        await fit(await screenshot(), 'image/png', 5000, 3000, {
          maxSide: 2048,
          maxBytes: 8 * 1024 * 1024,
        }),
      ),
      transparent: await look(
        await fit(await noisy(3000, 1000, 'image/png', true), 'image/png', 3000, 1000, {
          maxSide: 3000,
          maxBytes: 400_000,
        }),
      ),
      nothing: await fit(await noisy(2000, 2000, 'image/jpeg'), 'image/jpeg', 2000, 2000, {
        maxSide: 2000,
        maxBytes: 100,
      }),
    }
  }, fitWorkerUrl())
  // Down the ladder: within 1024 px and 120 KB, a JPEG (FF D8 FF), the aspect kept.
  expect(out.ladder).toBeDefined()
  expect(out.ladder!.mediaType).toBe('image/jpeg')
  expect(out.ladder!.head.slice(0, 3)).toEqual([0xff, 0xd8, 0xff])
  expect(Math.max(out.ladder!.width, out.ladder!.height)).toBeLessThanOrEqual(1024)
  expect(out.ladder!.bytes).toBeLessThanOrEqual(120_000)
  expect(Math.abs(out.ladder!.width / out.ladder!.height - 1.5)).toBeLessThan(0.02)
  // A screenshot that fits as a PNG stays one (89 50 4E 47), within 2048 px (the shorter side asked for: never stretched).
  expect(out.png).toMatchObject({ width: 2047, height: 1228, mediaType: 'image/png' })
  expect(out.png!.head).toEqual([0x89, 0x50, 0x4e, 0x47])
  // A transparent PNG too large as a PNG becomes a JPEG - white where it was transparent.
  expect(out.transparent!.mediaType).toBe('image/jpeg')
  expect(out.transparent!.bytes).toBeLessThanOrEqual(400_000)
  for (const channel of out.transparent!.corner.slice(0, 3)) expect(channel).toBeGreaterThan(245)
  // Nothing fits in 100 bytes: no picture, said plainly (the agent then refuses it).
  expect(out.nothing).toEqual({ type: 'fit-reference', ok: true })
})
