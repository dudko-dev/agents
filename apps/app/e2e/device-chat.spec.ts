import type { BrowserContext, Page, Route } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WEBLLM_MODELS } from '../src/device-chat/catalogue-data.ts'
import { deviceChatWindow } from '../src/device-chat/catalogue.ts'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { CHAT_RUNTIME_BYTES } from '../src/device-chat/offline.ts'
import { formatBytes } from '../src/i18n/format.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import { nextVersion } from './next-version.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * "Chat on this device" (WebLLM). No model is ever downloaded here and no WebGPU is used:
 * - WebGPU absent (or no adapter): the note BEFORE anything is offered, nothing fetched, the
 *   worker never started;
 * - a fake adapter and a SCRIPTED worker - the test serves its own script in place of the built
 *   worker's file (`/app/assets/device-chat.worker-*.js`), so the build carries no test seam: the
 *   consent (nothing fetched before the yes), the progress, Stop, a model on the device, a chat turn
 *   whose step calls a tool through the PROMPTED protocol (no native tools reach the model), Delete;
 * - under the site's headers (`test:e2e:site`) the REAL worker chunk loads with no CSP violation;
 * - someone who never opens it never loads the chunk (and the chunk's name is proved real by the
 *   flow that does open it);
 * - a browser that does not say the device's memory: only the models up to 2 GB, and why;
 * - beside one of the person's servers: both in Settings.
 * `DEVICE_RENDERS=<dir>` writes the renders at 320 / 390 / 1280 px.
 */

// Renders for a person to look at: dark, at twice the pixels.
if (process.env.DEVICE_RENDERS) test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })

const WEIGHTS = /^https:\/\/(huggingface\.co|[\w.-]+\.hf\.co|raw\.githubusercontent\.com)\//

/** Every request to where the weights and the library come from - each one ANSWERED 404. */
const watchDownloads = async (page: Page) => {
  const seen: string[] = []
  await page.route(WEIGHTS, (route: Route) => {
    seen.push(route.request().url())
    return route.fulfill({ status: 404, body: '' })
  })
  return seen
}

/** The built worker's file requested (the WebLLM chunk). */
const watchWorker = (page: Page) => {
  const loaded: string[] = []
  page.on('request', (r) => {
    if (/\/assets\/device-chat\.worker-[\w-]+\.js$/.test(r.url())) loaded.push(r.url())
  })
  return loaded
}

const noWebGpu = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true })
  })

/**
 * A fake adapter with WebLLM's minimum limits, and the device's memory as the browser says it
 * (`memory: null`: a browser that does not say - Safari, Firefox).
 */
const fakeGpu = (page: Page, { f16 = true, memory = 8 as number | null } = {}) =>
  page.addInitScript(
    ({ f16, memory, limits }) => {
      const adapter = {
        features: new Set(f16 ? ['shader-f16'] : []),
        limits: { ...limits, maxBufferSize: 4 * 1024 ** 3 },
      }
      Object.defineProperty(Navigator.prototype, 'gpu', {
        get: () => ({ requestAdapter: async () => adapter }),
        configurable: true,
      })
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => memory ?? undefined,
        configurable: true,
      })
    },
    { f16, memory, limits: { ...WEBLLM_MIN_LIMITS } },
  )

/** A size as the screen says every size: the app's `formatBytes` (a MB of 1,048,576 bytes). */
const size = (bytes: number) => formatBytes('en-US', bytes)
const QWEN = WEBLLM_MODELS.find((r) => r.id === 'Qwen3-4B-q4f16_1-MLC')!

/** Each model's library, as the real worker stores it beside the weights. */
const LIBS = JSON.stringify(Object.fromEntries(WEBLLM_MODELS.map((r) => [r.id, r.lib])))

/**
 * The scripted worker: the protocol of `src/device-chat/protocol.ts`. A download reports progress and
 * stores a model's files under the prefix the page gave (so the page finds it downloaded); a call
 * answers as the core's prompted protocol expects - a plan, then a step that calls `run_sql`
 * through `{ reply, actions }`, then that step's end after the TOOL RESULTS, then the answer. A
 * request that carries native tools is answered "NATIVE TOOLS" (the test fails on it).
 */
const SCRIPTED_WORKER = `
const LIBS = ${LIBS}
let prefix = ''
const slow = new Set()
const post = (m) => self.postMessage(m)
const text = (options) => JSON.stringify(options.prompt ?? '')
const system = (options) => JSON.stringify((options.prompt ?? [])[0] ?? '')
const fedBack = (options) => (options.prompt ?? []).length > 2
const last = (options) => JSON.stringify((options.prompt ?? []).slice(-1))
const answer = (options) => {
  if (Array.isArray(options.tools) && options.tools.length) return 'NATIVE TOOLS'
  const t = system(options)
  if (t.includes('REPLANNER')) return JSON.stringify({ done: true, thought: 'Done.' })
  if (t.includes('PLANNER')) return JSON.stringify({ reply: 'On it.', plan: ['Find the SQL tool', 'Compute six times seven with run_sql'] })
  if (t.includes('EXECUTOR')) {
    if (fedBack(options)) return JSON.stringify({ reply: 'Done.', actions: [] })
    // A 4k window: the core lists the tool search only - find run_sql first, then call it.
    if (!JSON.stringify((options.prompt ?? [])[1] ?? '').includes('- run_sql(')) return JSON.stringify({ reply: 'Finding the SQL tool.', actions: [{ tool: 'find_tools', args: { query: 'run_sql sql' } }] })
    return JSON.stringify({ reply: 'Computing.', actions: [{ tool: 'run_sql', args: { sql: 'select 6*7 as answer' } }] })
  }
  return 'The answer is 42, worked out on this device.'
}
const stageOf = (o) => { const t = system(o); return t.includes('REPLANNER') ? 'replanner' : t.includes('PLANNER') ? 'planner' : t.includes('EXECUTOR') ? (fedBack(o) ? 'executor-after-tool' : 'executor') : 'other' }
self.onmessage = async (e) => {
  const m = e.data
  if (m.t === 'init') { prefix = m.prefix; return }
  if (m.t === 'abort' || m.t === 'unload') return
  if (m.t === 'load') {
    if (m.download) {
      post({ t: 'progress', id: m.id, progress: 0.4, text: 'Fetching' })
      if (m.modelId.startsWith('Phi-4-mini')) { slow.add(m.id); return }
      const repo = 'https://huggingface.co/mlc-ai/' + m.modelId + '/resolve/main/'
      const cache = await caches.open(prefix + 'webllm/model')
      await cache.put(repo + 'tensor-cache.json', new Response(JSON.stringify({ records: [{ dataPath: 'params_shard_0.bin' }] })))
      await cache.put(repo + 'params_shard_0.bin', new Response('x'))
      await (await caches.open(prefix + 'webllm/wasm')).put(LIBS[m.modelId], new Response('wasm'))
      post({ t: 'progress', id: m.id, progress: 1, text: 'Ready' })
    }
    post({ t: 'loaded', id: m.id })
    return
  }
  if (m.t === 'call') {
    const out = answer(m.options)
    console.log('local-call ' + stageOf(m.options) + ' tools=' + (Array.isArray(m.options.tools) ? m.options.tools.length : 0) + ' run_sql-result=' + /run_sql[^]{0,200}rows[^0-9]{0,12}42/.test(last(m.options)))
    const usage = { inputTokens: { total: 120 }, outputTokens: { total: 20 } }
    if (m.kind === 'generate') {
      post({ t: 'result', id: m.id, result: { content: [{ type: 'text', text: out }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] } })
      return
    }
    post({ t: 'part', id: m.id, part: { type: 'stream-start', warnings: [] } })
    post({ t: 'part', id: m.id, part: { type: 'text-start', id: 't' } })
    post({ t: 'part', id: m.id, part: { type: 'text-delta', id: 't', delta: out } })
    post({ t: 'part', id: m.id, part: { type: 'text-end', id: 't' } })
    post({ t: 'part', id: m.id, part: { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage } })
    post({ t: 'end', id: m.id })
  }
}
`

const scriptedWorker = (page: Page) =>
  page.route(/\/assets\/device-chat\.worker-[\w-]+\.js$/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: SCRIPTED_WORKER }),
  )

const renders = async (page: Page, name: string, fullPage = true) => {
  const dir = process.env.DEVICE_RENDERS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage })
  }
}

const noSideways = async (page: Page, what: string) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await sidewaysScroll(page), `${what} at ${width}`).toBe(0)
  }
}

/**
 * Enter, as a person sends - once the chat's agent is built, which the header says ("Ready"). It
 * takes about 0.1 s after "Start chatting"; an Enter before that is remembered by the composer and
 * sent once the agent is ready (`e2e/send-before-ready.spec.ts`) - waiting here keeps this test's
 * steps in the order it reads them.
 */
const sendWithEnter = async (page: Page, text: string) => {
  const composer = page.locator('.awr-composer2__input')
  await composer.fill(text)
  await expect(page.locator('.awr-status--ready')).toBeVisible()
  await composer.press('Enter')
  await expect(composer).toHaveValue('')
}

const openLocal = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  await expect(page.getByTestId('device-setup')).toBeVisible()
}

test('no WebGPU: the note before anything is offered, nothing fetched, no worker', async ({
  page,
}) => {
  const downloads = await watchDownloads(page)
  const worker = watchWorker(page)
  await noWebGpu(page)
  await openLocal(page)
  const note = page.getByTestId('device-unsupported')
  await expect(note).toHaveAttribute('data-reason', 'no-webgpu')
  // The chat models are what cannot run; speech and search below still can, and are offered.
  await expect(note).toContainText(
    'The models that need the graphics chip - the chat models and Whisper large v3 turbo - cannot run in this browser: it has no WebGPU.',
  )
  await expect(note).toContainText('Speech to text and search by meaning, below, work without it.')
  await expect(page.getByTestId('device-group-speech-to-text')).toBeVisible()
  await expect(page.getByTestId('device-group-embeddings')).toBeVisible()
  // Whisper base and small are offered; large v3 turbo (the graphics chip's) is not listed at all.
  await expect(page.getByTestId('device-group-speech-to-text')).toContainText('Whisper base')
  await expect(page.getByTestId('device-group-speech-to-text')).not.toContainText(
    'Whisper large v3 turbo',
  )
  // No chat model offered (search and speech run on WebAssembly: their rows stay, nothing fetched).
  await expect(
    page.getByTestId('device-group-chat').getByRole('button', { name: /^Download/ }),
  ).toHaveCount(0)
  await noSideways(page, 'no WebGPU')
  await renders(page, 'no-webgpu')
  expect(downloads).toEqual([])
  expect(worker).toEqual([])
})

test('WebGPU without an adapter: the other note', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', {
      get: () => ({ requestAdapter: async () => null }),
      configurable: true,
    })
  })
  await openLocal(page)
  const note = page.getByTestId('device-unsupported')
  await expect(note).toHaveAttribute('data-reason', 'no-adapter')
  // Said as the models that need the graphics chip - speech and search below still work.
  await expect(note).toContainText(
    'The models that need the graphics chip - the chat models and Whisper large v3 turbo - cannot run here',
  )
  await expect(note).toContainText('Speech to text and search by meaning, below, work without it.')
  // The speech model for the graphics chip is not offered (not even listed) without an adapter.
  await expect(page.getByTestId('device-group-speech-to-text')).toBeVisible()
  await expect(page.getByTestId('device-group-speech-to-text')).not.toContainText(
    'Whisper large v3 turbo',
  )
})

test('the catalogue, the consent (nothing before the yes), progress, Stop, a chat turn with a prompted tool call, Delete', async ({
  page,
}) => {
  const downloads = await watchDownloads(page)
  const worker = watchWorker(page)
  await fakeGpu(page)
  await scriptedWorker(page)
  const calls: string[] = []
  page.on('console', (m) => {
    if (m.text().startsWith('local-call ')) calls.push(m.text())
  })
  // The setup's chunk by its name: what the never-opened test below looks for is real.
  const chunks: string[] = []
  page.on('request', (r) => {
    if (/\/assets\/OnDeviceSetup-[\w-]+\.js$/.test(r.url())) chunks.push(r.url())
  })
  await openLocal(page)
  expect(chunks.length, 'the setup is its own chunk, by that name').toBe(1)
  // This browser says the device's memory: no note about it.
  await expect(page.getByTestId('device-memory-unknown')).toHaveCount(0)

  // The short list for a GPU with 16-bit floats, sizes and memory; "Show all" for the rest.
  const list = page.getByTestId('device-group-chat').getByTestId('device-shortlist')
  const qwen = list.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await expect(qwen).toContainText('Qwen3 4B')
  // In the app's one unit, as the models of search and speech below (never "2.3 GB" beside
  // "129.1 MB").
  await expect(qwen).toContainText(`Download ${size(QWEN.download)}`)
  // The memory it takes with the window it gets here (8 GB said: 4 GB for it - 8k).
  const here = deviceChatWindow(QWEN.id, {
    f16: true,
    maxBufferSize: 4 * 1024 ** 3,
    memoryMB: 8192,
  })
  expect(here).toMatchObject({ window: 8192 })
  await expect(qwen).toContainText('context ~8k tokens on this device')
  await expect(qwen).toContainText(
    `${size(('vramMB' in here ? here.vramMB : 0) * 1024 * 1024)} of graphics memory`,
  )
  await expect(list.locator('li')).toHaveCount(6)
  // Every row names its licence, as the model's card does.
  await expect(qwen.getByTestId('device-licence-row')).toHaveText('Its licence: Apache-2.0')
  await expect(
    list.locator('[data-device-model="Llama-3.1-8B-Instruct-q4f16_1-MLC"]').getByRole('link', {
      name: 'Llama 3.1 Community License',
    }),
  ).toHaveAttribute('href', 'https://huggingface.co/meta-llama/Meta-Llama-3.1-8B-Instruct')
  await expect(list.getByTestId('device-commercial')).toHaveCount(0)
  await renders(page, 'catalogue')
  await noSideways(page, 'catalogue')

  // The consent: the size, where from, the licence - and NOTHING has been fetched or started.
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  const consent = page.getByTestId('device-consent')
  await expect(consent).toContainText(
    `About ${size(QWEN.download)} will be downloaded from huggingface.co, raw.githubusercontent.com`,
  )
  await expect(consent.getByRole('link', { name: 'Apache-2.0' })).toHaveAttribute(
    'href',
    'https://huggingface.co/Qwen/Qwen3-4B/blob/main/LICENSE',
  )
  await expect(consent.getByTestId('device-consent-commercial')).toHaveCount(0)
  await renders(page, 'consent')
  await noSideways(page, 'consent')
  expect(worker, 'no worker before the yes').toEqual([])
  // Cancel: still nothing.
  await consent.getByRole('button', { name: 'Cancel' }).click()
  expect(worker).toEqual([])

  // A model that "takes long": its progress, then Stop.
  const big = list.locator('[data-device-model="Phi-4-mini-instruct-q4f16_1-MLC"]')
  await big.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(big.getByRole('status')).toContainText('Downloading and starting: 40%')
  await renders(page, 'download')
  await noSideways(page, 'download')
  expect(worker.length, 'the worker starts at the yes').toBe(1)
  await big.getByRole('button', { name: 'Stop the download' }).click()
  await expect(big).toContainText('Stopped.')

  // The small one: downloaded, the provider connected, ready.
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen).toContainText('Qwen3 4B is ready')
  await expect(qwen).toContainText('On the device')
  // Asked to keep it (`storage.persist()`), and the browser's answer said.
  await expect(qwen.getByTestId('device-persistence')).toHaveAttribute(
    'data-state',
    /^(kept|may-evict)$/,
  )
  await renders(page, 'ready')
  await noSideways(page, 'ready')
  await qwen.getByRole('button', { name: 'Continue' }).click()

  // The roles: the one model on the device plays all three.
  await expect(page.getByText('Qwen3 4B').first()).toBeVisible()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await sendWithEnter(page, 'What is six times seven?')
  await expect(page.getByText('The answer is 42, worked out on this device.')).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByText('NATIVE TOOLS')).toHaveCount(0)
  // The step called run_sql through the prompted protocol, and its result went back to the model.
  expect(calls.some((c) => c.startsWith('local-call planner'))).toBe(true)
  expect(calls.filter((c) => c.startsWith('local-call executor ')).length).toBeGreaterThanOrEqual(2)
  expect(calls.some((c) => /executor-after-tool .*run_sql-result=true/.test(c))).toBe(true)
  expect(calls.every((c) => c.includes('tools=0'))).toBe(true)

  // Delete from Settings → Providers → Chat on this device: the last model goes, and the provider.
  await page.getByRole('button', { name: 'Settings' }).click()
  const row = page.locator('[data-provider="webllm"]')
  await expect(row.getByRole('button', { name: 'Remove, with its models' })).toBeVisible()
  await row.getByRole('button', { name: 'Models on this device' }).click()
  const toDelete = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await toDelete.getByRole('button', { name: 'Delete the model' }).click()
  // Asked first, in the row (the shared component's question).
  await toDelete.getByTestId('device-delete-confirm').click()
  await expect(
    page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]').getByText('On the device'),
  ).toHaveCount(0)
  const left = await page.evaluate(async () => {
    const out: string[] = []
    for (const name of await caches.keys())
      for (const r of await (await caches.open(name)).keys()) out.push(`${name} ${r.url}`)
    return out
  })
  expect(left.filter((l) => l.includes('Qwen3-4B'))).toEqual([])
  // Every cache the models used is the app's own name.
  const names = await page.evaluate(() => caches.keys())
  expect(
    names.filter((n) => n.includes('webllm')).every((n) => n.startsWith('agent-app-device-chat-')),
  ).toBe(true)

  // The scripted worker fetched nothing: no request ever went to the weights' hosts.
  expect(downloads).toEqual([])
})

test('"Show all": names, not ids; a licence that forbids or limits commercial use said in the row and in the consent', async ({
  page,
}) => {
  const worker = watchWorker(page)
  await fakeGpu(page)
  await openLocal(page)
  await expect(
    page
      .getByTestId('device-group-chat')
      .getByTestId('device-shortlist')
      .getByTestId('device-commercial'),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Show all models' }).click()
  const all = page.getByTestId('device-group-chat').getByTestId('device-all')
  // Every row by its name, never WebLLM's id; one build of each model for this GPU (16-bit here).
  const names = await all.locator('.awr-dm__name').allTextContents()
  expect(names.length).toBeGreaterThan(50)
  expect(names.filter((n) => /MLC|q\d+f\d+/.test(n))).toEqual([])
  expect(new Set(names).size).toBe(names.length)
  await expect(all.locator('[data-device-model$="q4f32_1-MLC"]')).toHaveCount(0)
  const research = all.locator('[data-device-model="Qwen2.5-3B-Instruct-q4f16_1-MLC"]')
  await expect(research.locator('.awr-dm__name')).toHaveText('Qwen2.5 3B Instruct')
  await expect(research.getByTestId('device-notes')).toHaveText(
    'context ~32k tokens on this device · 4-bit',
  )
  await expect(
    all
      .locator('[data-device-model="Llama-3.1-8B-Instruct-q4f16_1-MLC-1k"]')
      .getByTestId('device-notes'),
  ).toHaveText('4-bit · a short memory: 1,024 tokens')
  await expect(research.getByTestId('device-commercial')).toHaveAttribute('data-commercial', 'no')
  await expect(research.getByTestId('device-commercial')).toHaveText(
    'Not for commercial use: its licence allows research and evaluation only.',
  )
  await expect(research.getByTestId('device-licence-row')).toHaveText(
    'Its licence: Qwen Research License',
  )
  const lfm = all.locator('[data-device-model="LFM2.5-1.2B-Instruct-q4f16_1-MLC"]')
  await expect(lfm.getByTestId('device-commercial')).toHaveAttribute('data-commercial', 'limited')
  await expect(lfm.getByRole('link', { name: 'LFM Open License v1.0' })).toHaveAttribute(
    'href',
    'https://huggingface.co/mlc-ai/LFM2.5-1.2B-Instruct-q4f16_1-MLC/blob/main/LICENSE',
  )
  // Four rows here: Qwen2.5 3B and Coder 3B, LFM2.5 350M and 1.2B (this GPU's build of each).
  await expect(all.getByTestId('device-commercial')).toHaveCount(4)
  if (process.env.DEVICE_RENDERS) {
    // The whole page with "Show all" open (390 px), and the rows around Qwen2.5 3B at each width.
    await page.setViewportSize({ width: 390, height: 900 })
    await page.screenshot({
      path: join(process.env.DEVICE_RENDERS, 'catalogue-all-full-390.png'),
      fullPage: true,
    })
    await research.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await renders(page, 'catalogue-all', false)
  }
  await research.getByRole('button', { name: 'Download', exact: true }).click()
  const consent = page.getByTestId('device-consent')
  await expect(consent.getByRole('heading')).toHaveText('Download Qwen2.5 3B Instruct?')
  // The row's limit again in the consent, above its Download button.
  await expect(consent.getByTestId('device-consent-commercial')).toHaveText(
    'Not for commercial use: its licence allows research and evaluation only.',
  )
  const limitBox = await consent.getByTestId('device-consent-commercial').boundingBox()
  const okBox = await consent.getByTestId('device-consent-ok').boundingBox()
  expect(limitBox!.y).toBeLessThan(okBox!.y)
  await expect(consent.getByRole('link', { name: 'Qwen Research License' })).toHaveAttribute(
    'href',
    'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE',
  )
  await research.scrollIntoViewIfNeeded()
  await renders(page, 'consent-licence', false)
  await noSideways(page, 'consent with a custom licence')
  await consent.getByRole('button', { name: 'Cancel' }).click()
  // LFM2.5's limit, in its consent too.
  await lfm.getByRole('button', { name: 'Download', exact: true }).click()
  await expect(consent.getByTestId('device-consent-commercial')).toHaveAttribute(
    'data-commercial',
    'limited',
  )
  await expect(consent.getByTestId('device-consent-commercial')).toHaveText(
    'Commercial use only for organisations under $10 million in annual revenue (its licence).',
  )
  await consent.getByRole('button', { name: 'Cancel' }).click()
  expect(worker).toEqual([])
})

test('a browser that does not say the device’s memory: only the models up to 2 GB, and why', async ({
  page,
}) => {
  const worker = watchWorker(page)
  await fakeGpu(page, { memory: null })
  await openLocal(page)
  await expect(page.getByTestId('device-memory-unknown')).toContainText(
    `only the models that need at most ${size(2048 * 1024 * 1024)} of graphics memory are offered`,
  )
  const list = page.getByTestId('device-group-chat').getByTestId('device-shortlist')
  const big = list.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await expect(big).toContainText('Not offered here: this browser does not say whether')
  await expect(big.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  // The short list is 4B and up: none of it here. A small model is under "Show all".
  await expect(list.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Show all models' }).click()
  const small = page
    .getByTestId('device-group-chat')
    .getByTestId('device-all')
    // (Qwen3 1.7B's 8k cache does not fit 2 GB; Qwen3.5 0.8B's does.)
    .locator('[data-device-model="Qwen3.5-0.8B-q4f16_1-MLC"]')
  await expect(small.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
  await renders(page, 'memory-unknown')
  await noSideways(page, 'memory unknown')
  expect(worker).toEqual([])
})

test('an adapter under WebLLM’s own limits: the note, nothing offered', async ({ page }) => {
  await page.addInitScript(() => {
    const adapter = { features: new Set(), limits: { maxBufferSize: 4 * 1024 ** 3 } }
    Object.defineProperty(Navigator.prototype, 'gpu', {
      get: () => ({ requestAdapter: async () => adapter }),
      configurable: true,
    })
  })
  await openLocal(page)
  await expect(page.getByTestId('device-unsupported')).toHaveAttribute('data-reason', 'limits')
  // No chat model offered (search and speech run on WebAssembly: their rows stay, nothing fetched).
  await expect(
    page.getByTestId('device-group-chat').getByRole('button', { name: /^Download/ }),
  ).toHaveCount(0)
})

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test("beside one of the person's servers: both in Settings, each its own provider", async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({ cors: appOrigin })
  await fakeGpu(page)
  await scriptedWorker(page)
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="webllm"]').getByRole('button', { name: 'Connect' }).click()
  const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen).toContainText('is ready')
  await qwen.getByRole('button', { name: 'Continue' }).click()
  // Both prompted, neither cloud: Smart is the person's own server's (a larger model of any size).
  await expect(page.locator('[data-tier="smart"]').first()).toHaveAttribute(
    'data-provider',
    /^local:/,
  )
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  // No name typed: the server is named by its address.
  await expect(page.locator('[data-provider^="local:"] .prow__name')).toHaveText(
    new URL(server.url).host,
  )
  await expect(page.locator('[data-provider="webllm"] .prow__name')).toHaveText(
    'Chat on this device',
  )
  await expect(
    page.locator('[data-provider="webllm"]').getByRole('button', { name: 'Models on this device' }),
  ).toBeVisible()
  await renders(page, 'settings-both')
  await noSideways(page, 'settings with both')
})

test('Settings → Memory beside it: search’s own "On this device", not the chat provider', async ({
  page,
}) => {
  await fakeGpu(page)
  await scriptedWorker(page)
  await openLocal(page)
  const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen).toContainText('is ready')
  await qwen.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('[data-provider="webllm"] .prow__name')).toHaveText(
    'Chat on this device',
  )
  const dir = process.env.DEVICE_RENDERS
  if (dir) {
    mkdirSync(dir, { recursive: true })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.locator('[data-provider="webllm"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(dir, 'settings-providers-390.png') })
  }
  await page.getByRole('tab', { name: 'Memory' }).click()
  // Search by meaning offers ITS model on the device; the chat provider embeds nothing - not offered.
  const menu = page.getByTestId('semantic-provider')
  await expect(menu.locator('option')).toHaveText(['—', 'On this device'])
  await menu.selectOption('device')
  await expect(menu).toHaveValue('device')
  await noSideways(page, 'Settings → Memory')
  if (dir) {
    await page.setViewportSize({ width: 390, height: 900 })
    await menu.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(dir, 'settings-memory-390.png') })
  }
})

test('the roles on this device: their thinking cannot be set, and it says why', async ({
  page,
}) => {
  await fakeGpu(page)
  await scriptedWorker(page)
  await openLocal(page)
  const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen).toContainText('is ready')
  await qwen.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await page.locator('[data-roles]').getByRole('button', { name: 'Models' }).click()
  for (const name of ['Smart Thinking', 'Balanced Thinking']) {
    const level = page.getByRole('combobox', { name })
    await expect(level).toBeDisabled()
    await expect(level).toHaveAccessibleDescription('On this device: set by the model, not here.')
  }
  await renders(page, 'roles-on-device')
  await noSideways(page, 'roles on this device')
})

test('a GPU without 16-bit floats: the 32-bit builds', async ({ page }) => {
  await fakeGpu(page, { f16: false })
  await openLocal(page)
  await expect(
    page
      .getByTestId('device-group-chat')
      .getByTestId('device-shortlist')
      .locator('[data-device-model="Qwen3-4B-q4f32_1-MLC"]'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Show all models' }).click()
  await expect(
    page.getByTestId('device-group-chat').getByTestId('device-all').locator('li').first(),
  ).toBeVisible()
  await noSideways(page, 'show all')
})

test('a cloud provider connected: Auto never puts the local model in a role by itself', async ({
  page,
}) => {
  await fakeGpu(page)
  await scriptedWorker(page)
  await mockGemini(page, (c) => (c.stage === 'planner' ? plan('Answer') : { text: 'From Gemini.' }))
  await openLocal(page)
  const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen).toContainText('is ready')
  await qwen.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="google"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  // The roles: all three on Google.
  const roles = page.locator('[data-tier]')
  await expect(roles.first()).toBeVisible()
  for (const tier of ['smart', 'medium', 'cheap'])
    await expect(page.locator(`[data-tier="${tier}"]`).first()).toHaveAttribute(
      'data-provider',
      'google',
    )
})

test('someone who never opens it never loads the WebLLM chunk', async ({ page }) => {
  const worker = watchWorker(page)
  const chunks: string[] = []
  page.on('request', (r) => {
    if (/\/assets\/(OnDeviceSetup|catalogue|catalogue-data)-[\w-]+\.js$/.test(r.url()))
      chunks.push(r.url())
  })
  await mockGemini(page, (c) => (c.stage === 'planner' ? plan('Answer') : { text: 'Answered' }))
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await sendWithEnter(page, 'Hi')
  // The run over (the composer can send again), whatever is shown of its steps.
  await expect(page.getByText('Answered').first()).toBeAttached({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('[data-provider="webllm"]')).toBeVisible()
  expect(worker).toEqual([])
  expect(chunks).toEqual([])
})

test('the real worker chunk starts with no CSP violation: WebLLM fetches through the gate and instantiates WebAssembly', async ({
  page,
}) => {
  // The REAL built worker (WebLLM). Its hosts are answered here - never a real download: the
  // model's small config (a recorded copy), and in place of the model library a minimal valid
  // WebAssembly module, which WebLLM compiles and instantiates (`'wasm-unsafe-eval'`) before it
  // finds nothing in it; every other file 404.
  const config = readFileSync(
    new URL('../tests/fixtures/device-chat/qwen2.5-1.5b-mlc-chat-config.json', import.meta.url),
  )
  const record = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC'
  const seen: string[] = []
  await page.route(WEIGHTS, (route: Route) => {
    const url = route.request().url()
    seen.push(url)
    if (url.endsWith('/mlc-chat-config.json'))
      return route.fulfill({ status: 200, contentType: 'application/json', body: config })
    if (url.endsWith('.wasm'))
      return route.fulfill({
        status: 200,
        contentType: 'application/wasm',
        body: Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
      })
    return route.fulfill({ status: 404, body: '' })
  })
  const worker = watchWorker(page)
  await fakeGpu(page)
  await openLocal(page)
  // A small model: under "Show all" since the short list is 4B and up.
  await page.getByRole('button', { name: 'Show all models' }).click()
  const qwen = page.locator(`[data-device-model="${record}"]`)
  await qwen.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(qwen.getByRole('alert')).toBeVisible({ timeout: 45_000 })
  expect(worker.length).toBe(1)
  // The config, then the library: WebLLM got as far as the WebAssembly.
  expect(seen.some((u) => u.endsWith('/mlc-chat-config.json'))).toBe(true)
  expect(seen.some((u) => u.endsWith('.wasm'))).toBe(true)
  // Whatever it asked for was this model's own files and its library.
  for (const url of seen)
    expect(url).toMatch(
      /^https:\/\/(huggingface\.co\/mlc-ai\/Qwen2\.5-1\.5B-Instruct-q4f16_1-MLC\/|raw\.githubusercontent\.com\/mlc-ai\/binary-mlc-llm-libs\/)/,
    )
  // The app's own cache names only (the gate's view): the config is stored under them.
  const names = await page.evaluate(() => caches.keys())
  expect(names.filter((n) => n.includes('webllm'))).not.toEqual([])
  expect(
    names.filter((n) => n.includes('webllm')).every((n) => n.startsWith('agent-app-device-chat-')),
  ).toBe(true)
})

// The service worker fetches the app's files itself: the scripted worker in place of the built
// one, for its requests too - under the built file's own name.
const WORKER_FILE = /\/app\/assets\/device-chat\.worker-[\w-]+\.js$/
const scriptedWorkerEverywhere = (context: BrowserContext) =>
  context.route(WORKER_FILE, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: SCRIPTED_WORKER }),
  )

/** The page's own files that start the chat: lazy, and kept with its worker (`plan.deviceChat`). */
const PAGE_FILES = /\/assets\/(device-chat|gpu|client)-[\w-]+\.js$/
/**
 * The chat's page files in the app's caches, by name without the hash (read again over a reload).
 * A file of the shell itself (`precache`) is none of them, whatever the bundler named it: a chunk
 * shared by the app's screens may be called `client` too.
 */
const pageFilesKept = (page: Page, precache: readonly string[]) =>
  page
    .evaluate(
      async ([files, shell]) => {
        const out = new Set<string>()
        for (const name of await caches.keys()) {
          if (!name.startsWith('agent-app-shell-')) continue
          for (const r of await (await caches.open(name)).keys()) {
            if (shell.includes(new URL(r.url).pathname)) continue
            const file = new RegExp(files).exec(r.url)
            if (file) out.add(file[1]!)
          }
        }
        return [...out].sort()
      },
      [PAGE_FILES.source, precache] as const,
    )
    .catch(() => ['(reloading)'])

test.describe('offline, after the app is updated', () => {
  test.use({ serviceWorkers: 'allow' })

  test('a model downloaded, the app updated (a new service worker, the old caches gone), the network off: the chat on this device still answers - and the model deleted, nothing of its worker is kept', async ({
    page,
    context,
  }) => {
    const downloads = await watchDownloads(page)
    await fakeGpu(page)
    await scriptedWorkerEverywhere(context)
    const update = await nextVersion(page)
    const NEXT = update.version
    // Read again while the update reloads the page: a look the reload cut short is no answer.
    const ownCaches = () =>
      page
        .evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('agent-app-shell-')))
        .catch(() => ['(reloading)'])
    /** Each cache of the app's shell that holds the chat's worker (read again over a reload). */
    const workerKeptIn = () =>
      page
        .evaluate(async () => {
          const out: string[] = []
          for (const name of await caches.keys()) {
            if (!name.startsWith('agent-app-shell-')) continue
            const keys = await (await caches.open(name)).keys()
            if (keys.some((r) => /\/assets\/device-chat\.worker-[\w-]+\.js$/.test(r.url)))
              out.push(name)
          }
          return out
        })
        .catch(() => ['(reloading)'])

    await openLocal(page)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true)
    const [before] = await ownCaches()
    expect(before).toBeTruthy()
    // Nothing of the chat's worker in the shell before a download.
    expect(await workerKeptIn()).toEqual([])

    // The consent says what is kept beside the model, and its size.
    const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
    await qwen.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByTestId('device-consent-runtime')).toHaveText(
      `The app also keeps its chat engine on this device (${size(CHAT_RUNTIME_BYTES)}), so the model keeps working offline after the app updates. It is deleted with the last model.`,
    )
    await page.getByTestId('device-consent-ok').click()
    await expect(qwen).toContainText('Qwen3 4B is ready')
    await expect.poll(workerKeptIn).toEqual([before])
    await qwen.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(page.locator('.awr-status--ready')).toBeVisible()

    // The update: installed, it takes over at once (nothing going on) and the page reloads; the
    // old version's cache - where the worker was fetched into - is deleted.
    const afterTheUpdate = async () => {
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())?.update()
      })
      await expect.poll(ownCaches, { timeout: 30_000 }).toEqual([`agent-app-shell-${NEXT}`])
      await expect(page.locator('.awr-status--ready')).toBeVisible()
      // The new version kept the chat's worker at its install, because a model is on the device.
      expect(await workerKeptIn()).toEqual([`agent-app-shell-${NEXT}`])
      expect(await pageFilesKept(page, update.precache)).toEqual(['client', 'device-chat', 'gpu'])

      // Offline: the app starts again from its cache, the chat's worker too, and the model answers.
      const worker: { url: string; sw: boolean }[] = []
      context.on('response', (r) => {
        if (WORKER_FILE.test(r.url())) worker.push({ url: r.url(), sw: r.fromServiceWorker() })
      })
      // Nothing but the caches can answer now: not the network, and not this test's route either.
      await context.unroute(WORKER_FILE)
      await context.setOffline(true)
      try {
        await page.reload()
        await sendWithEnter(page, 'What is six times seven?')
        await expect(page.getByText('The answer is 42, worked out on this device.')).toBeVisible({
          timeout: 30_000,
        })
        expect(worker.length, 'the worker was loaded').toBeGreaterThan(0)
        expect(worker.filter((w) => !w.sw)).toEqual([])
      } finally {
        await context.setOffline(false)
      }

      // The model deleted (the last one): what the service worker kept of the chat's worker goes.
      await page.getByRole('button', { name: 'Settings' }).click()
      const row = page.locator('[data-provider="webllm"]')
      await row.getByRole('button', { name: 'Models on this device' }).click()
      const toDelete = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
      await toDelete.getByRole('button', { name: 'Delete the model' }).click()
      await toDelete.getByTestId('device-delete-confirm').click()
      await expect.poll(workerKeptIn).toEqual([])
      await expect.poll(() => pageFilesKept(page, update.precache)).toEqual([])
      // And nothing of the shell with them, the `run_js` sandbox every agent starts with included.
      expect(update.precache.some((u) => /\/assets\/sandbox-[\w-]+\.js$/.test(u))).toBe(true)
      expect(
        await page.evaluate(
          async ([urls, name]) => {
            const cache = await caches.open(name as string)
            const out: string[] = []
            for (const url of urls as string[])
              if (!(await cache.match(url, { ignoreVary: true }))) out.push(url)
            return out
          },
          [update.precache, `agent-app-shell-${NEXT}`] as const,
        ),
      ).toEqual([])
      // By the deletion itself: still the same version, no other update in between.
      expect(await ownCaches()).toEqual([`agent-app-shell-${NEXT}`])
      expect(downloads).toEqual([])
    }
    update.publish()
    try {
      await afterTheUpdate()
    } finally {
      update.withdraw()
    }
  })

  test('the new version installed, the network gone before it takes over: "Reload", and the chat on this device starts', async ({
    page,
    context,
  }) => {
    const downloads = await watchDownloads(page)
    await fakeGpu(page)
    await scriptedWorkerEverywhere(context)
    const update = await nextVersion(page)

    await openLocal(page)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true)
    const qwen = page.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
    await qwen.getByRole('button', { name: 'Download', exact: true }).click()
    await page.getByTestId('device-consent-ok').click()
    await expect(qwen).toContainText('Qwen3 4B is ready')
    await qwen.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await expect(page.locator('.awr-status--ready')).toBeVisible()
    // Unsent text: the new version waits for the person's "Reload".
    await page.locator('.awr-composer2__input').fill('half a thought')

    update.publish()
    try {
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())?.update()
      })
      const reload = page.getByRole('button', { name: 'Reload', exact: true })
      await expect(reload).toBeVisible({ timeout: 30_000 })
      // From here nothing but the caches can answer: nothing of the new version's page has run.
      await context.unroute(WORKER_FILE)
      await context.setOffline(true)
      page.on('dialog', (dialog) => void dialog.accept())
      await page.evaluate(() => Object.assign(window, { before: true }))
      await reload.click()
      await expect
        .poll(() => page.evaluate(() => 'before' in window).catch(() => true), { timeout: 30_000 })
        .toBe(false)
      await sendWithEnter(page, 'What is six times seven?')
      await expect(page.getByText('The answer is 42, worked out on this device.')).toBeVisible({
        timeout: 30_000,
      })
      expect(downloads).toEqual([])
    } finally {
      await context.setOffline(false)
      update.withdraw()
    }
  })
})
