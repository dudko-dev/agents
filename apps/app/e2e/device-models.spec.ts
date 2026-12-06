import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page, Request } from '@playwright/test'
import { formatBytes } from '../src/i18n/format.ts'
import {
  DEVICE_MODELS,
  WEBGPU_RUNTIME_BYTES,
  modelUrls,
  type DeviceModelId,
} from '../src/device-models/models.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'
import { HEARD_ON_DEVICE, tinyByUrl, tinyFiles } from './tiny-models.ts'

/**
 * Models ON THIS DEVICE, end to end over the BUILT app: the REAL transformers.js and
 * onnxruntime-web in the app's own worker, running TINY models made in the setup
 * (`e2e/tiny-models.ts`) and served under the catalogue's Hugging Face addresses by a route - no
 * model is ever downloaded.
 *
 * The fixture seam (`fixtureCatalogue`): the download keeps a file only at exactly its listed
 * size with exactly its pinned SHA-256, and the tiny models are not the real ones - so the TEST
 * rewrites, in the JavaScript this browser is served, each catalogue entry's size and hash to the
 * tiny file's. Nothing of it is in the app: the production build has no switch, no other
 * catalogue and no way to take one; the real guards run unchanged on the fixture's values.
 *
 * Nothing is fetched before the person confirms the size shown; a file with other bytes is
 * refused and not kept; the download shows its progress and stops on Stop (only whole files
 * kept); the model then embeds the index (Search by meaning finds by meaning, nothing sent to a
 * provider) and transcribes dictation (nothing sent) - and while it runs the runtime asks the
 * network for NOTHING; "Delete the downloaded model" (asked first) and "Delete everything" take
 * it off the device; with the service worker on, after a download the model works OFFLINE (a
 * reload offline: a file embedded, a dictation). The runtime's WebAssembly comes from
 * `/app/assets/`, never a CDN. Under the site's headers (`test:e2e:site`) every test also fails on
 * a CSP violation. `ONDEVICE_RENDERS=<dir>` writes the Settings renders (the real catalogue's
 * sizes) at 320 / 390 / 1280 px.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  permissions: ['microphone'],
  colorScheme: 'dark',
  ...(process.env.ONDEVICE_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const CACHE = 'agent-app-device-models'
const RENDERS = process.env.ONDEVICE_RENDERS
const USED: DeviceModelId[] = ['multilingual-e5-small', 'whisper-base', 'whisper-large-v3-turbo']
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** The tiny models' sizes, as the rewritten catalogue lists them. */
const tinySize = (id: DeviceModelId) =>
  [...tinyFiles(id).values()].reduce((n, b) => n + b.byteLength, 0)

/**
 * Whether a route's work failed only because what it served went away under it. "Delete
 * everything" starts the app again and the new page asks for its scripts at once; a page asks for
 * lazy chunks late too - and the test may end meanwhile. At its end Playwright closes the context
 * WITH a reason ("Test ended.", or "Test timeout of …ms exceeded."): a `route.fetch` in flight then
 * throws that reason, and an answer already fetched is cleared with the context's ("Response has
 * been disposed"). A context or page closed without a reason says "Target page, context or browser
 * has been closed", a request context "Request context disposed.". Playwright gives these errors no
 * class or name of their own, so they are told by their words - that family alone is let go; any
 * other error still fails the test.
 */
const DROPPED =
  /Response has been disposed|Target page, context or browser has been closed|Request context disposed|Test ended\.|Test timeout of \d+ms exceeded/

const droppedUnderRoute = (err: unknown): boolean =>
  err instanceof Error && DROPPED.test(err.message)

/**
 * The test's own seam: every `/app/assets/*.js` this browser loads, with each catalogue entry of
 * the two models used - `bytes:<n>,sha256:<hash>` as the build writes it - given the tiny file's
 * size and hash. `swapped()` says which scripts carried the catalogue and how many entries each.
 */
const fixtureCatalogue = async (context: BrowserContext) => {
  const swaps: { from: RegExp; bytes: number; hash: string }[] = []
  for (const id of USED) {
    const tiny = tinyFiles(id)
    for (const f of DEVICE_MODELS[id].files) {
      const body = tiny.get(f.path)!
      swaps.push({
        from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+),sha256:([\`'"])${f.sha256}\\1`, 'g'),
        bytes: body.byteLength,
        hash: sha256(body),
      })
    }
  }
  const swapped = new Map<string, number>()
  await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
    try {
      const res = await route.fetch()
      let text = await res.text()
      let n = 0
      for (const s of swaps)
        text = text.replace(s.from, (_m, q: string) => {
          n++
          return `bytes:${s.bytes},sha256:${q}${s.hash}${q}`
        })
      await route.fulfill({ response: res, body: text })
      // Counted once served: a script dropped on the way counts for nothing (`check`).
      if (n > 0) swapped.set(new URL(route.request().url()).pathname, n)
    } catch (err) {
      if (droppedUnderRoute(err)) return
      throw err
    }
  })
  return {
    /** The page's script and the worker's both carried every entry. */
    check: () => {
      const counts = [...swapped.values()]
      expect(counts.length, [...swapped.keys()].join(', ')).toBeGreaterThanOrEqual(2)
      for (const n of counts) expect(n).toBeGreaterThanOrEqual(swaps.length)
    },
  }
}

/** Hugging Face, as the tiny models: every request recorded; a file can be held or tampered with. */
const hub = async (
  context: BrowserContext,
  opts: { hold?: (url: string) => boolean; tamper?: (url: string) => boolean } = {},
) => {
  const files = new Map(USED.flatMap((id) => [...tinyByUrl(id)]))
  const requests: string[] = []
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = route.request().url()
    requests.push(url)
    try {
      const real = files.get(url)
      if (!real) return await route.fulfill({ status: 404, body: 'not here' })
      if (opts.hold?.(url)) await held
      const body = new Uint8Array(real)
      // Other bytes of the same size: what only the hash tells apart.
      if (opts.tamper?.(url)) body[body.length - 2] ^= 1
      await route.fulfill({
        status: 200,
        body: Buffer.from(body),
        headers: {
          'content-type': 'application/octet-stream',
          'access-control-allow-origin': '*',
        },
      })
    } catch (err) {
      // A held file whose download was stopped, or a test that ended meanwhile: nothing to serve.
      if (droppedUnderRoute(err)) return
      throw err
    }
  })
  return { requests, release }
}

/** Every request of the page and its workers that is not the app's own or Hugging Face. */
const watchElsewhere = (context: BrowserContext, origin: string) => {
  const seen: string[] = []
  const wasm: string[] = []
  context.on('request', (r: Request) => {
    const u = r.url()
    if (u.endsWith('.wasm')) wasm.push(u)
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return
    if (/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//.test(u)) return
    // The scripted chat provider.
    if (u.startsWith('https://generativelanguage.googleapis.com/')) return
    seen.push(u)
  })
  return { seen, wasm }
}

const cacheKeys = (page: Page) =>
  page.evaluate(async (name) => {
    if (!(await caches.keys()).includes(name)) return null
    return (await (await caches.open(name)).keys()).map((r) => r.url)
  }, CACHE)

/**
 * Whether the models' cache is there - read from the list of caches, never by opening it:
 * `caches.open` MAKES the cache it is asked for, so a look taken while "Delete everything" runs
 * (`has` true, then the deletion, then `open`) would leave an empty cache that never goes.
 */
const cacheThere = (page: Page) =>
  page.evaluate(async (name) => (await caches.keys()).includes(name), CACHE)

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

const PIPES = 'Payment for the pipe repair, settled on Friday.'
const GARDEN = 'Compost and raised beds by the shed.'
const ASK = 'find the invoice from the plumber'
const QUERY = 'plumber invoice'

const script = (c: GeminiCall): GeminiReply => {
  const asked = c.user.includes(ASK)
  if (c.stage === 'planner') return plan(asked ? 'Search' : 'Answer')
  if (c.stage === 'executor') {
    if (asked && c.functionResponses.length === 0 && c.tools.includes('search_files'))
      return { call: { name: 'search_files', args: { query: QUERY } } }
    return { text: 'ok' }
  }
  if (c.stage === 'replanner')
    return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  return { text: asked ? 'Done.' : 'Hello.' }
}

const start = async (page: Page) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  return gemini
}

const openTab = async (page: Page, tab: 'Memory' | 'Voice') => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const render = async (page: Page, name: string, testId: string, widths = [390, 1280]) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByTestId(testId).first().scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`), fullPage: false })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const upload = async (page: Page, name: string, text: string) =>
  page.getByTestId('workspace-upload').setInputFiles({
    name,
    mimeType: 'text/markdown',
    buffer: Buffer.from(text),
  })

const confirmDelete = async (page: Page, card: ReturnType<Page['getByTestId']>) => {
  await card.getByTestId('device-delete').click()
  const dialog = page.getByTestId('device-delete-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('device-delete-confirm').click()
  await expect(dialog).toHaveCount(0)
}

test('Search by meaning on this device: nothing fetched before the yes; then downloaded, the index embedded here and a search by meaning finds what words miss - nothing sent, the runtime asks the network for nothing', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  const seam = await fixtureCatalogue(context)
  const { requests } = await hub(context)
  const elsewhere = watchElsewhere(context, origin)
  const gemini = await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)

  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')
  await expect(part.getByTestId('semantic-sends')).toContainText('on this device')
  await expect(part.getByTestId('semantic-sends')).toContainText('nothing is sent')
  await expect(part.getByTestId('semantic-sends')).toContainText('chat’s model')
  await expect(part.getByTestId('semantic-estimate')).toHaveCount(0)
  const toggle = part.getByRole('switch', { name: 'Search by meaning' })
  await expect(toggle).toBeDisabled()
  await expect(part.getByTestId('semantic-device-first')).toBeVisible()

  // The consent: the size, from Hugging Face, kept on this device, what stays and what goes, the
  // licence and its source - nothing fetched.
  const card = part.getByTestId('device-model-multilingual-e5-small')
  await card.getByTestId('device-download').click()
  const consent = card.getByTestId('device-consent')
  await expect(consent).toContainText(formatBytes('en-US', tinySize('multilingual-e5-small')))
  await expect(consent).toContainText('huggingface.co')
  await expect(consent).toContainText('kept in this browser on this device')
  await expect(consent).toContainText('not sent anywhere')
  await expect(consent).toContainText('Licence: MIT')
  await expect(consent.getByRole('link', { name: 'intfloat/multilingual-e5-small' })).toBeVisible()
  await consent.getByRole('button', { name: 'Cancel' }).click()
  await expect(card.getByTestId('device-consent')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(requests, 'nothing fetched before the yes').toEqual([])
  expect(await cacheKeys(page)).toBeNull()

  await card.getByTestId('device-download').click()
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  seam.check()
  // No service worker in this run: nothing promises offline.
  await expect(card.getByTestId('device-offline')).toHaveCount(0)
  // Exactly the catalogue's files, from the pinned commit - and kept under those addresses.
  const urls = modelUrls('multilingual-e5-small').sort()
  expect([...requests].sort()).toEqual(urls)
  expect((await cacheKeys(page))?.sort()).toEqual(urls)

  await expect(toggle).toBeEnabled()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(part.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 30_000,
  })
  await expect(part.getByTestId('semantic-sent')).toHaveCount(0)

  // The search: "plumber invoice" has no word of pipes.md - found by meaning, on this device.
  await backToChat(page)
  const before = gemini.calls.length
  await box(page).fill(ASK)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(answer(page)).toHaveText('Done.')
  const result = JSON.stringify(
    gemini.calls
      .slice(before)
      .filter((c) => c.functionResponses.some((f) => f.name === 'search_files'))
      .at(-1)!
      .functionResponses.find((f) => f.name === 'search_files')!.response,
  )
  expect(result).toContain('pipes.md')
  expect(result).toContain('meaning')
  expect(result).not.toContain('garden.md')
  // Nothing went to a provider's embedding endpoint, nor anywhere but the app and Hugging Face -
  // and while the model ran, not even Hugging Face: the requests are the download's, no more.
  expect(gemini.embeddings).toHaveLength(0)
  expect(elsewhere.seen).toEqual([])
  expect([...requests].sort()).toEqual(urls)
  expect(
    elsewhere.wasm.some((u) => /\/app\/assets\/ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(u)),
  ).toBe(true)
  expect(elsewhere.wasm.every((u) => u.startsWith(`${origin}/app/assets/`))).toBe(true)

  // Delete the model - asked first: it turns itself off, says why, and the files are gone.
  await openTab(page, 'Memory')
  await card.getByTestId('device-delete').click()
  const dialog = page.getByTestId('device-delete-dialog')
  await expect(dialog).toContainText('Search by meaning turns off')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(toggle).toBeChecked()
  await confirmDelete(page, card)
  await expect(card.getByTestId('device-download')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await expect(part.getByTestId('semantic-stopped')).toHaveAttribute('data-reason', 'device')
  expect(await cacheKeys(page)).toEqual([])
})

test('the download: other bytes refused and not kept; progress, Stop keeps only whole files, then it goes on; "Delete everything" deletes the models too', async ({
  page,
  context,
}) => {
  await fixtureCatalogue(context)
  const big = (u: string) => u.endsWith('/onnx/model_quantized.onnx')
  const config = (u: string) => u.endsWith('/config.json')
  let tampering = true
  const { requests, release } = await hub(context, {
    hold: big,
    tamper: (u) => tampering && config(u),
  })
  await start(page)
  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')
  const card = part.getByTestId('device-model-multilingual-e5-small')
  // The first file comes with other bytes of its size: refused by its hash, nothing kept.
  await card.getByTestId('device-download').click()
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-failed')).toBeVisible()
  expect(((await cacheKeys(page)) ?? []).filter(config)).toEqual([])
  tampering = false

  await card.getByTestId('device-download').click()
  await card.getByTestId('device-consent-ok').click()
  const total = formatBytes('en-US', tinySize('multilingual-e5-small'))
  await expect(card.getByTestId('device-progress')).toContainText(`of ${total}`)
  await expect(card.locator('progress')).toBeVisible()
  await expect.poll(() => requests.some(big)).toBe(true)
  await card.getByTestId('device-stop').click()
  await expect(card.getByTestId('device-stopped')).toBeVisible()
  release()
  // The small files arrived whole and stay; the one arriving is not kept.
  const kept = (await cacheKeys(page)) ?? []
  expect(kept.some(big)).toBe(false)
  expect(kept.length).toBe(modelUrls('multilingual-e5-small').length - 1)

  // Again: only what is missing is asked for.
  const asked = requests.length
  await card.getByTestId('device-download').click()
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  expect(requests.slice(asked)).toEqual(modelUrls('multilingual-e5-small').filter(big))

  // "Delete everything on this device" takes the downloaded models with it.
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  // It ends by loading the app again at the SAME address: wait for that page (the address alone
  // matches at once, and a look at the cache would then race the deletion and the reload).
  const restarted = page.waitForEvent('load')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete everything/ })
    .last()
    .click()
  await restarted
  // Empty: the start screen again, whole - its "Restore from a backup" is a chunk of its own the
  // new page loads after it starts (the scripts a closing context once caught mid-request).
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore from a backup' })).toBeVisible()
  await expect.poll(() => cacheThere(page)).toBe(false)
})

test('speech to text on this device: Whisper downloaded, dictation lands in the box, nothing sent - the runtime asks the network for nothing', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  await fixtureCatalogue(context)
  const { requests } = await hub(context)
  const elsewhere = watchElsewhere(context, origin)
  const gemini = await mockGemini(page, script, { transcribe: () => 'from Google' })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openTab(page, 'Voice')
  await page.getByTestId('stt-engine').getByLabel('On this device').check()
  await expect(page.getByTestId('stt-device-model')).toHaveValue('whisper-base')
  const note = page.getByTestId('stt-sends')
  await expect(note).toContainText('the recording is not sent')
  // Whisper is told the app's language, and how to dictate in another.
  await expect(note).toContainText('(English)')
  await expect(note).toContainText('Settings → App and data')
  await expect(page.getByTestId('stt-device-absent')).toBeVisible()
  const card = page.getByTestId('device-model-whisper-base')
  // Until the model is here there is no speech to text at all - never the provider instead.
  await backToChat(page)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
  await openTab(page, 'Voice')
  await card.getByTestId('device-download').click()
  await expect(card.getByTestId('device-consent')).toContainText(
    formatBytes('en-US', tinySize('whisper-base')),
  )
  await expect(card.getByTestId('device-consent')).toContainText('Apache-2.0')
  expect(requests).toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-ready')).toBeVisible()
  await expect(page.getByTestId('stt-device-absent')).toHaveCount(0)
  const downloaded = [...requests].sort()
  expect(downloaded).toEqual(modelUrls('whisper-base').sort())

  await backToChat(page)
  await page.getByRole('button', { name: 'Dictate', exact: true }).click()
  const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
  await expect(listening).toBeVisible()
  await page.waitForTimeout(900)
  await listening.click()
  await expect(box(page)).toHaveValue(HEARD_ON_DEVICE, { timeout: 30_000 })
  expect(gemini.transcriptions).toHaveLength(0)
  expect(elsewhere.seen).toEqual([])
  // The runtime ran Whisper and asked Hugging Face for nothing more.
  expect([...requests].sort()).toEqual(downloaded)

  // Deleted (asked first): the mic goes (no provider takes over).
  await openTab(page, 'Voice')
  await confirmDelete(page, card)
  await expect(card.getByTestId('device-download')).toBeVisible()
  await backToChat(page)
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0)
})

test('Whisper large v3 turbo is not offered without a WebGPU adapter (this browser has none) - the small ones are, nothing fetched', async ({
  page,
  context,
}) => {
  await fixtureCatalogue(context)
  const { requests } = await hub(context)
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  // As this headless browser is: `navigator.gpu` there, `requestAdapter()` null.
  expect(await page.evaluate(async () => !!(await (navigator as any).gpu?.requestAdapter()))).toBe(
    false,
  )
  await openTab(page, 'Voice')
  await page.getByTestId('stt-engine').getByLabel('On this device').check()
  // The picker: the models on this device and the one chosen; the others in the list below it -
  // Whisper small there, turbo nowhere.
  const options = page.getByTestId('stt-device-model').locator('option')
  await expect(options).toHaveText([/^Whisper base/])
  await expect(page.getByTestId('stt-sends')).not.toContainText('large v3 turbo')
  const more = page.getByTestId('stt-device-more')
  await more.locator('summary').click()
  await expect(more.getByTestId('device-model-whisper-small')).toBeVisible()
  await expect(more.getByTestId('device-model-whisper-large-v3-turbo')).toHaveCount(0)
  expect(requests).toEqual([])
})

test('Whisper large v3 turbo: offered, its consent says the WebGPU runtime, downloaded, a dictation transcribed on WebGPU - its WebAssembly the app’s own, gzipped, nothing else', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(180_000)
  // A WebGPU adapter in a headless browser: Chromium's software one (SwiftShader), in a browser
  // of this test's own (the file's other tests run without one).
  const browser = await playwright.chromium.launch({
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
    ],
  })
  const context = await browser.newContext({
    baseURL,
    permissions: ['microphone'],
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
  })
  const page = await context.newPage()
  try {
    const origin = new URL(baseURL!).origin
    await fixtureCatalogue(context)
    const { requests } = await hub(context)
    const elsewhere = watchElsewhere(context, origin)
    const assets: string[] = []
    context.on('request', (r) => {
      if (r.url().startsWith(`${origin}/app/assets/`)) assets.push(new URL(r.url()).pathname)
    })
    const gemini = await mockGemini(page, script, { transcribe: () => 'from Google' })
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    test.skip(
      !(await page.evaluate(async () => !!(await (navigator as any).gpu?.requestAdapter()))),
      'this browser gives no WebGPU adapter even with SwiftShader',
    )
    await openTab(page, 'Voice')
    await page.getByTestId('stt-engine').getByLabel('On this device').check()
    const select = page.getByTestId('stt-device-model')
    await expect(select.locator('option')).toHaveText([/^Whisper base/])
    await expect(page.getByTestId('stt-sends')).toContainText(
      'Whisper large v3 turbo makes the fewest mistakes',
    )
    // Downloaded from the list of the other models, then chosen in the picker.
    const more = page.getByTestId('stt-device-more')
    await more.locator('summary').click()
    const card = more.getByTestId('device-model-whisper-large-v3-turbo')
    await card.getByTestId('device-download').click()
    const consent = card.getByTestId('device-consent')
    await expect(consent).toContainText(formatBytes('en-US', tinySize('whisper-large-v3-turbo')))
    await expect(consent).toContainText('MIT')
    // The first model for the graphics chip: the WebGPU runtime's size, before the yes.
    await expect(consent.getByTestId('device-gpu-runtime')).toContainText(
      `It runs on the graphics chip (WebGPU), with a runtime of its own (${formatBytes('en-US', WEBGPU_RUNTIME_BYTES)}) from this site`,
    )
    expect(requests).toEqual([])
    await card.getByTestId('device-consent-ok').click()
    await expect(card.getByTestId('device-ready')).toBeVisible()
    const downloaded = [...requests].sort()
    expect(downloaded).toEqual(modelUrls('whisper-large-v3-turbo').sort())
    await expect(select.locator('option')).toHaveText([/^Whisper base/, /^Whisper large v3 turbo/])
    await select.selectOption('whisper-large-v3-turbo')

    await backToChat(page)
    await page.getByRole('button', { name: 'Dictate', exact: true }).click()
    const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
    await expect(listening).toBeVisible()
    await page.waitForTimeout(900)
    await listening.click()
    await expect(box(page)).toHaveValue(HEARD_ON_DEVICE, { timeout: 90_000 })
    expect(gemini.transcriptions).toHaveLength(0)
    expect(elsewhere.seen).toEqual([])
    expect([...requests].sort()).toEqual(downloaded)
    // The WebGPU worker and its WebAssembly - gzipped, the app's own; never the plain 25.6 MiB
    // file, and the CPU worker's WebAssembly not at all for this model.
    expect(assets.some((a) => /\/device-models-gpu\.worker-[\w-]+\.js$/.test(a))).toBe(true)
    expect(assets.some((a) => /\/ort-wasm-simd-threaded\.asyncify\.wasm-[\w-]+\.gz$/.test(a))).toBe(
      true,
    )
    expect(assets.filter((a) => /asyncify[^/]*\.wasm$/.test(a))).toEqual([])
    expect(assets.filter((a) => /\/ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(a))).toEqual([])
  } finally {
    await browser.close()
  }
})

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' })

  test('with the service worker: after the download the runtime is kept, and offline - after a reload - a file is embedded and a dictation transcribed on this device', async ({
    page,
    context,
  }) => {
    await fixtureCatalogue(context)
    await hub(context)
    await start(page)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await openTab(page, 'Memory')
    const part = page.getByTestId('semantic-search')
    await part.getByTestId('semantic-provider').selectOption('device')
    const e5 = part.getByTestId('device-model-multilingual-e5-small')
    await e5.getByTestId('device-download').click()
    await e5.getByTestId('device-consent-ok').click()
    await expect(e5.getByTestId('device-ready')).toBeVisible()
    // The service worker kept the runtime: only now is offline promised.
    await expect(e5.getByTestId('device-offline')).toBeVisible({ timeout: 30_000 })
    await part.getByRole('switch', { name: 'Search by meaning' }).click()
    await expect(part.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
      timeout: 30_000,
    })
    await page.getByRole('tab', { name: 'Voice' }).click()
    await page.getByTestId('stt-engine').getByLabel('On this device').check()
    const whisper = page.getByTestId('device-model-whisper-base')
    await whisper.getByTestId('device-download').click()
    await whisper.getByTestId('device-consent-ok').click()
    await expect(whisper.getByTestId('device-offline')).toBeVisible({ timeout: 30_000 })

    // Offline, from a reload: the shell, the worker, transformers.js, the WebAssembly and the
    // models all come from this device.
    const failed: string[] = []
    page.on('requestfailed', (r) => failed.push(r.url()))
    const runtime: { url: string; sw: boolean }[] = []
    context.on('response', (r) => {
      if (/\/app\/assets\/(device-models\.worker|transformers\.web|ort-wasm)/.test(r.url()))
        runtime.push({ url: r.url(), sw: r.fromServiceWorker() })
    })
    await context.setOffline(true)
    try {
      await page.reload()
      await expect(box(page)).toBeVisible()
      await page.getByRole('button', { name: 'Show files' }).click()
      await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
      await openTab(page, 'Memory')
      // The new file's part embedded here, offline: every part of the index has its vector.
      const count = page.getByTestId('semantic-search').getByTestId('semantic-count')
      await expect(count).toHaveText(/vectors: ([1-9]\d*) of \1\./, { timeout: 30_000 })
      await backToChat(page)
      await page.getByRole('button', { name: 'Dictate', exact: true }).click()
      const listening = page.getByRole('button', { name: 'Listening — tap to finish' })
      await expect(listening).toBeVisible()
      await page.waitForTimeout(900)
      await listening.click()
      await expect(box(page)).toHaveValue(HEARD_ON_DEVICE, { timeout: 30_000 })
      expect(failed.filter((u) => new URL(u).pathname.startsWith('/app/'))).toEqual([])
      // The runtime came from the service worker's cache, not the network.
      expect(runtime.length, 'the runtime was loaded').toBeGreaterThan(0)
      expect(runtime.filter((r) => !r.sw)).toEqual([])
    } finally {
      await context.setOffline(false)
    }
  })
})

test('renders of the consent, the download, ready and the delete question - the real catalogue', async ({
  page,
  context,
}) => {
  test.skip(!RENDERS, 'ONDEVICE_RENDERS=<dir> writes them')
  // No seam here: the sizes are the real models'. A download goes no further than the files the
  // cache is given beforehand (dummy bytes - the state is read from the cache alone).
  const id = 'multilingual-e5-small'
  const urls = modelUrls(id)
  const big = urls.find((u) => u.endsWith('.onnx'))!
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, () => {
    /* held: never answered */
  })
  await start(page)
  await openTab(page, 'Memory')
  const part = page.getByTestId('semantic-search')
  await part.getByTestId('semantic-provider').selectOption('device')
  const card = part.getByTestId(`device-model-${id}`)
  await card.getByTestId('device-download').click()
  await expect(card.getByTestId('device-consent')).toContainText('129.1 MB')
  await render(page, 'consent', `device-model-${id}`, [320, 390, 1280])
  const put = (list: string[]) =>
    page.evaluate(
      async ({ name, list }) => {
        const cache = await caches.open(name)
        for (const u of list) await cache.put(u, new Response('x'))
      },
      { name: CACHE, list },
    )
  await put(urls.filter((u) => u !== big))
  await card.getByTestId('device-consent-ok').click()
  await expect(card.getByTestId('device-progress')).toContainText('of 129.1 MB')
  await render(page, 'downloading', `device-model-${id}`)
  await card.getByTestId('device-stop').click()
  await put([big])
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(card.getByTestId('device-ready')).toContainText('129.1 MB')
  await render(page, 'ready', `device-model-${id}`)
  await card.getByTestId('device-delete').click()
  await expect(page.getByTestId('device-delete-dialog')).toBeVisible()
  await render(page, 'delete-question', 'device-delete-dialog')
})
