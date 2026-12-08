import type { Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { estimateTokens } from '@dudko.dev/agent-web'
import { WEBLLM_MODELS } from '../src/device-chat/catalogue-data.ts'
import { WEBLLM_MIN_LIMITS } from '../src/device-chat/gpu.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import { expect, test } from './test.ts'

/**
 * "Chat on this device" with a real window (the owner's report of 2026-12-08: a NEW, EMPTY chat
 * with Qwen3.5 9B said "This conversation is too long … (window ~4,096 tokens)"). A fake adapter
 * and a SCRIPTED worker in place of the built one (as `device-chat.spec.ts`; nothing downloaded,
 * no WebGPU): the card says the window the model gets here and loads it with that window; an
 * empty chat says nothing of "too long"; a model with no window the agent can run in is shown
 * as not suitable, with why; the prompted tools of a step - `ask_user` and `fs_write` - reach the
 * model and run; an answer that claims a file nobody wrote gets the app's note. And the new
 * message for a window the instructions alone do not fit (on a server of the person's).
 * `DEVWIN_RENDERS=<dir>` writes the renders at 390 and 1280 px; `DEVWIN_MEASURE=<file>` the
 * prompt sizes the agent sent (the fixed overhead).
 */

if (process.env.DEVWIN_RENDERS) test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })

const render = async (page: Page, name: string, fullPage = false) => {
  const dir = process.env.DEVWIN_RENDERS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage })
  }
}

/** A fake adapter: WebLLM's minimums, 4 GB buffers, and the device memory the browser says. */
const fakeGpu = (page: Page, memory: number) =>
  page.addInitScript(
    ({ memory, limits }) => {
      const adapter = {
        features: new Set(['shader-f16']),
        limits: { ...limits, maxBufferSize: 4 * 1024 ** 3 },
      }
      Object.defineProperty(Navigator.prototype, 'gpu', {
        get: () => ({ requestAdapter: async () => adapter }),
        configurable: true,
      })
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {
        get: () => memory,
        configurable: true,
      })
    },
    { memory, limits: { ...WEBLLM_MIN_LIMITS } },
  )

const LIBS = JSON.stringify(Object.fromEntries(WEBLLM_MODELS.map((r) => [r.id, r.lib])))

/**
 * The scripted worker (the protocol of `src/device-chat/protocol.ts`). Every call logs its stage,
 * the window it was asked to load the model with and its prompt (`local-prompt …`). `MODE`:
 * `ask-write` - a plan of two steps: ask the person (ask_user), then write the SVG (fs_write,
 * found with find_tools when it is not listed), and an answer that names the file; `lie` - no
 * step, and an answer that says it saved a file.
 */
const scripted = (mode: 'ask-write' | 'lie') => `
const LIBS = ${LIBS}
const MODE = ${JSON.stringify(mode)}
let prefix = ''
const post = (m) => self.postMessage(m)
const content = (msg) => typeof msg.content === 'string' ? msg.content : (msg.content || []).map((p) => p.text || (p.type === 'tool-result' ? JSON.stringify(p.output) : '')).join('')
const all = (o) => (o.prompt || []).map(content).join('\\n')
const system = (o) => content((o.prompt || [])[0] || {})
const last = (o) => content((o.prompt || []).slice(-1)[0] || {})
const stageOf = (o) => { const t = system(o); return t.includes('REPLANNER') ? 'replanner' : t.includes('PLANNER') ? 'planner' : t.includes('EXECUTOR') ? 'executor' : t.includes('SYNTHESIZER') ? 'synthesizer' : 'other' }
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
const answer = (o) => {
  if (Array.isArray(o.tools) && o.tools.length) return 'NATIVE TOOLS'
  const stage = stageOf(o)
  if (stage === 'replanner') return JSON.stringify({ decision: 'continue', reason: 'ok' })
  if (stage === 'planner') return MODE === 'lie' ? JSON.stringify({ reply: 'Sure.', plan: [] }) : JSON.stringify({ reply: 'On it.', plan: ['Ask the user: a picture or an SVG', 'Write the bicycle as an SVG file /media/bicycle.svg'] })
  if (stage === 'executor') {
    const text = all(o), tail = last(o)
    const step = text.includes('STEP 2/2') ? 'write' : 'ask'
    if (step === 'ask') {
      if (tail.includes('The user chose')) return JSON.stringify({ reply: 'The user chose SVG.', actions: [] })
      return JSON.stringify({ reply: 'Asking.', actions: [{ tool: 'ask_user', args: { question: 'A picture or an SVG?', options: [{ label: 'A picture' }, { label: 'An SVG' }] } }] })
    }
    if (tail.includes('written')) return JSON.stringify({ reply: 'Written.', actions: [] })
    if (!text.includes('- fs_write(')) return JSON.stringify({ reply: 'Finding the file tool.', actions: [{ tool: 'find_tools', args: { query: 'write a file' } }] })
    return JSON.stringify({ reply: 'Writing.', actions: [{ tool: 'fs_write', args: { path: '/media/bicycle.svg', content: SVG } }] })
  }
  return MODE === 'lie' ? 'I saved the bicycle to /media/bicycle.svg.' : 'The bicycle is in /media/bicycle.svg - I saved it as an SVG.'
}
self.onmessage = async (e) => {
  const m = e.data
  if (m.t === 'init') { prefix = m.prefix; return }
  if (m.t === 'abort' || m.t === 'unload') return
  if (m.t === 'load') {
    if (m.download) {
      const repo = 'https://huggingface.co/mlc-ai/' + m.modelId + '/resolve/main/'
      const cache = await caches.open(prefix + 'webllm/model')
      await cache.put(repo + 'tensor-cache.json', new Response(JSON.stringify({ records: [{ dataPath: 'params_shard_0.bin' }] })))
      await cache.put(repo + 'params_shard_0.bin', new Response('x'))
      await (await caches.open(prefix + 'webllm/wasm')).put(LIBS[m.modelId], new Response('wasm'))
      post({ t: 'progress', id: m.id, progress: 1, text: 'Ready' })
    }
    console.log('local-load window=' + m.window)
    post({ t: 'loaded', id: m.id })
    return
  }
  if (m.t === 'call') {
    const o = m.options
    console.log('local-prompt ' + JSON.stringify({ stage: stageOf(o), window: m.window, system: system(o).length, chars: all(o).length, prompt: all(o) }))
    const out = answer(o)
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

interface Prompt {
  stage: string
  window: number
  system: number
  chars: number
  prompt: string
}

const setUp = async (page: Page, mode: 'ask-write' | 'lie', memory = 8) => {
  await fakeGpu(page, memory)
  await page.route(
    /^https:\/\/(huggingface\.co|[\w.-]+\.hf\.co|raw\.githubusercontent\.com)\//,
    (r) => r.fulfill({ status: 404, body: '' }),
  )
  await page.route(/\/assets\/device-chat\.worker-[\w-]+\.js$/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: scripted(mode) }),
  )
  const prompts: Prompt[] = []
  const loads: string[] = []
  page.on('console', (m) => {
    const text = m.text()
    if (text.startsWith('local-prompt ')) prompts.push(JSON.parse(text.slice(13)) as Prompt)
    if (text.startsWith('local-load ')) loads.push(text)
  })
  await page.goto('./')
  await page.getByRole('button', { name: /^Chat on this device/ }).click()
  await expect(page.getByTestId('device-setup')).toBeVisible()
  return { prompts, loads }
}

const download = async (page: Page, id: string) => {
  const row = page.locator(`[data-device-model="${id}"]`)
  await row.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByTestId('device-consent-ok').click()
  await expect(row).toContainText('is ready')
  await row.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

const send = async (page: Page, text: string) => {
  const composer = page.locator('.awr-composer2__input')
  await composer.fill(text)
  await expect(page.locator('.awr-status--ready')).toBeVisible()
  await composer.press('Enter')
}
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()

test('the card says the window the model gets here; it is loaded with it; an empty chat says nothing of "too long"; ask_user and fs_write run through the prompted protocol', async ({
  page,
}) => {
  // Chrome says 8 GB: 4 GB for a model - Qwen3 4B with 8k (its 4k alone was WebLLM's default).
  const { prompts, loads } = await setUp(page, 'ask-write', 8)
  const list = page.getByTestId('device-group-chat').getByTestId('device-shortlist')
  const qwen = list.locator('[data-device-model="Qwen3-4B-q4f16_1-MLC"]')
  await expect(qwen.getByTestId('device-notes')).toHaveText(
    'context ~8k tokens on this device · 4-bit',
  )
  await qwen.scrollIntoViewIfNeeded()
  await render(page, 'card-window')
  await download(page, 'Qwen3-4B-q4f16_1-MLC')
  // Downloaded with the window chosen here, and recorded with it.
  expect(loads).toContain('local-load window=8192')

  // A new, empty chat: no notice at all - nothing is "too long" (the owner's report).
  await expect(page.locator('.awr-status--ready')).toBeVisible()
  await expect(page.getByTestId('fit-notice')).toHaveCount(0)

  await send(page, 'Draw me a bicycle')
  // Step 1: the model asks through the prompted protocol (ask_user) - the card is there.
  const q = page.locator('.awr-question')
  await expect(q).toBeVisible({ timeout: 30_000 })
  await expect(q.locator('.awr-question__text')).toHaveText('A picture or an SVG?')
  await q.getByRole('button', { name: /An SVG/ }).click()
  // Step 2: fs_write (a write: asked first in the default mode).
  const consent = page.locator('.awr-approval').filter({ hasText: 'fs_write' })
  await expect(consent).toBeVisible({ timeout: 30_000 })
  await consent.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toContainText('I saved it as an SVG', { timeout: 30_000 })
  // Written in this answer: no note.
  await expect(page.getByTestId('no-file-written')).toHaveCount(0)

  // Every call named the window, and no native tools reached the model.
  expect(prompts.length).toBeGreaterThan(3)
  expect(prompts.every((p) => p.window === 8192)).toBe(true)
  await expect(page.getByText('NATIVE TOOLS')).toHaveCount(0)
  // The executor was offered ask_user in the prompted catalogue.
  expect(prompts.some((p) => p.stage === 'executor' && p.prompt.includes('ask_user'))).toBe(true)

  // The fixed overhead the agent sent, per stage (the first call of each), in the core's estimate.
  const first = new Map<string, Prompt>()
  for (const p of prompts) if (!first.has(p.stage)) first.set(p.stage, p)
  const sizes = Object.fromEntries(
    [...first].map(([stage, p]) => [stage, estimateTokens(p.prompt)]),
  )
  if (process.env.DEVWIN_MEASURE)
    writeFileSync(
      process.env.DEVWIN_MEASURE,
      JSON.stringify({ window: 8192, sizes, prompts: [...first.values()] }, null, 2),
    )
  // Well under the window: the share compaction allows (85 %), with room for the conversation.
  for (const [stage, tokens] of Object.entries(sizes))
    expect(tokens, stage).toBeLessThan(8192 * 0.6)
})

test('an answer that says it saved a file the run never wrote: the note under it', async ({
  page,
}) => {
  await setUp(page, 'lie', 8)
  await download(page, 'Qwen3-4B-q4f16_1-MLC')
  await send(page, 'Draw me a bicycle')
  await expect(answer(page)).toContainText('I saved the bicycle to /media/bicycle.svg.', {
    timeout: 30_000,
  })
  const note = page.getByTestId('no-file-written')
  await expect(note).toHaveText('No file was written in this answer.')
  await render(page, 'no-file-written')
})

test('a model with no window the agent can run in: not offered for chat here, with why', async ({
  page,
}) => {
  await setUp(page, 'lie', 8)
  await page.getByRole('button', { name: 'Show all models' }).click()
  const all = page.getByTestId('device-group-chat').getByTestId('device-all')
  // Gemma 2 2B takes 4,096 tokens at most.
  const gemma = all.locator('[data-device-model="gemma-2-2b-it-q4f16_1-MLC"]')
  await expect(gemma).toContainText(
    'Not for chat: its window of ~4k tokens is too small for the assistant’s instructions and tools (it needs 8k).',
  )
  await expect(gemma.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  // Phi 3.5 mini: its 4k fits these 4 GB, an 8k cache does not.
  const phi = all.locator('[data-device-model="Phi-3.5-mini-instruct-q4f16_1-MLC"]')
  await expect(phi).toContainText(
    /Not for chat on this device: its graphics memory holds a window of only ~\dk tokens for this model, and the assistant needs 8k\./,
  )
  await gemma.scrollIntoViewIfNeeded()
  await render(page, 'unsuitable')
})

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('the instructions and tools alone over the window, in a NEW chat: said as that - never "too long"', async ({
  page,
  baseURL,
}) => {
  const SMALL = 'tiny-ctx-model-7b'
  server = await startLocalLlm({
    cors: new URL(baseURL!).origin,
    models: [SMALL],
    windows: { [SMALL]: 2048 },
    script: () => 'Hi.',
  })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  const notice = page.getByTestId('fit-notice')
  await expect(notice).toHaveAttribute('data-kind', 'overhead')
  await expect(notice).toContainText(
    `The window of ${SMALL} (~2,048 tokens) is too small for the assistant’s instructions and tools alone`,
  )
  await expect(notice).not.toContainText('too long')
  await render(page, 'overhead-message')
})
