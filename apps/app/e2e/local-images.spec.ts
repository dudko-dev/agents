import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * Pictures through the person's own server: its `POST /v1/images/generations` (OpenAI's shape:
 * LocalAI, Ollama's experimental endpoint, vLLM-Omni, a ComfyUI / AUTOMATIC1111 bridge) - here a
 * REAL HTTP server on loopback (`e2e/local-llm.ts`), on another port than the app, so CORS
 * applies. The image model is found by its id in the listing (`x/z-image-turbo`); the chat runs
 * on the same server in the prompted mode, and its executor calls `generate_image`. Nothing goes
 * to another host: every request of the page is read.
 */

const png = discPng(64)
const IMAGE_MODEL = 'x/z-image-turbo'

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const picture = (page: Page) => page.locator('.awr-msg--assistant img.awr-media__img').last()

/** The core's prompted JSON: a plan of one step; the step finds the tool, then makes the picture. */
const draws = (call: LocalLlmCall): string => {
  if (call.stage === 'planner')
    return JSON.stringify({ reply: 'On it.', plan: ['Make the picture'], skills: [] })
  if (call.stage === 'executor')
    return !call.user.includes('- find_tools ')
      ? JSON.stringify({
          reply: 'Searching.',
          actions: [{ tool: 'find_tools', args: { query: 'generate image picture' } }],
        })
      : !call.user.includes('- generate_image ')
        ? JSON.stringify({
            reply: 'Making it.',
            actions: [{ tool: 'generate_image', args: { prompt: 'An orange fox' } }],
          })
        : JSON.stringify({ reply: 'Made.', actions: [] })
  if (call.stage === 'replanner') return JSON.stringify({ decision: 'finish', reason: 'Done.' })
  if (call.stage === 'synthesizer') return 'Here is your fox.'
  return 'Fox'
}

/** Every request the page makes to a host that is neither the app nor the local server. */
const watchHosts = (page: Page, allowed: () => string[]) => {
  const elsewhere: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return
    if (!allowed().includes(url.origin)) elsewhere.push(r.url())
  })
  return elsewhere
}

/** Every file of the workspace, read from its database (the app's own: `agent-app-files`). */
const workspacePaths = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'agent-app-files')) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('agent-app-files')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      if (!db.objectStoreNames.contains('files')) return []
      return await new Promise<string[]>((resolve, reject) => {
        const all = db.transaction('files').objectStore('files').getAllKeys()
        all.onsuccess = () =>
          resolve((all.result as unknown[]).map((k) => String(k).replace(/^[^:/]*:/, '')).sort())
        all.onerror = () => reject(all.error)
      })
    } finally {
      db.close()
    }
  })

/** Connect the server (its test first: it names the image model it found). */
const connect = async (page: Page, server: LocalLlm, key?: string) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Local server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  if (key) await page.getByLabel('API key (optional)').fill(key)
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(page.getByTestId('tested-images')).toHaveText(`Makes images: ${IMAGE_MODEL}`)
  // The image model is no chat model: the count is of the chat models only.
  await expect(page.getByRole('status').filter({ hasText: 'answers' })).toContainText(
    'Models: 1 - llama3.1:70b',
  )
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

for (const form of ['b64_json', 'url'] as const)
  test(`a picture from the server's images API (${form}): in the chat and in the files - only that server is reached, the key to its /v1 only`, async ({
    page,
    baseURL,
  }) => {
    const appOrigin = new URL(baseURL!).origin
    server = await startLocalLlm({
      cors: appOrigin,
      models: ['llama3.1:70b', IMAGE_MODEL],
      script: draws,
      images: { png, form },
    })
    const elsewhere = watchHosts(page, () => [appOrigin, new URL(server!.url).origin])
    const key = 'sk-local-images-e2e'
    await connect(page, server, key)

    // Settings → Images: the server is the provider (the chat's own), its model picked.
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Images' }).click()
    await expect(page.getByTestId('image-provider')).toHaveValue('local')
    await expect(page.getByTestId('image-model').locator('option').first()).toHaveText(
      `Automatic: ${IMAGE_MODEL}`,
    )
    await page.getByRole('button', { name: 'Back to the chat' }).click()

    await send(page, 'Make me a picture of a fox')
    await expect(answer(page)).toHaveText('Here is your fox.')
    await expect
      .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(64)
    await expect
      .poll(() => workspacePaths(page))
      .toEqual([expect.stringMatching(/^\/media\/image-/)])

    // The request: OpenAI's shape, the model by its id, the prompt; the key in the header.
    expect(server.images).toHaveLength(1)
    const [call] = server.images
    expect(call.path).toBe('/v1/images/generations')
    const body = JSON.parse(call.body) as Record<string, unknown>
    expect(body.model).toBe(IMAGE_MODEL)
    expect(body.prompt).toContain('An orange fox')
    expect(body.response_format).toBeUndefined()
    expect(call.authorization).toBe(`Bearer ${key}`)
    // The url form: the picture read from the server's own origin, WITHOUT the key.
    const fetched = server.requests.filter((r) => r.path.startsWith('/generated-images/'))
    expect(fetched).toHaveLength(form === 'url' ? 1 : 0)
    for (const r of fetched) expect(r.authorization).toBeUndefined()
    expect(elsewhere).toEqual([])

    // The files panel lists it.
    await page.getByRole('button', { name: 'Show files' }).click()
    await expect(
      page.locator('.awr-chat__files .awr-filelist__open', { hasText: /\/media\/image-/ }),
    ).toHaveCount(1)
  })

test('the server fails the picture: said in words under the answer; nothing is written', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: ['llama3.1:70b', IMAGE_MODEL],
    script: draws,
    images: { png, form: 'b64_json', status: 500 },
  })
  await connect(page, server)
  await send(page, 'Make me a picture of a fox')
  await expect(answer(page)).toBeVisible()
  await expect(page.locator('.notices .notice')).toContainText(
    'The picture was not made. The provider answered with an error (500).',
  )
  expect(await workspacePaths(page)).toEqual([])
})

test('the server cannot be reached for the picture: said as the local server, not as a provider', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: ['llama3.1:70b', IMAGE_MODEL],
    script: draws,
    images: { png, form: 'b64_json' },
  })
  await connect(page, server)
  // The images API goes away (the chat still answers): the browser gets no answer at all.
  await page.route(`${server.url}/images/**`, (route) => route.abort('connectionrefused'))
  await send(page, 'Make me a picture of a fox')
  await expect(answer(page)).toBeVisible()
  await expect(page.locator('.notices .notice')).toContainText(
    'The picture was not made. Your local server did not answer.',
  )
})

test('the picture in the chat at 320 px: no sideways scroll', async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: ['llama3.1:70b', IMAGE_MODEL],
    script: draws,
    images: { png: discPng(1024), form: 'b64_json' },
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await connect(page, server)
  await send(page, 'Make me a picture of a fox')
  await expect(answer(page)).toHaveText('Here is your fox.')
  await expect
    .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1024)
  expect(await sidewaysScroll(page)).toBe(0)
  const box = (await picture(page).boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(321)
})

/** Where the renders go when asked for (`LSIMG_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.LSIMG_RENDERS

test.describe('renders', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })
  for (const width of [320, 390, 1280])
    test(`the form with an image model found, Settings → Images, the picture in the chat - at ${width} px`, async ({
      page,
      baseURL,
    }) => {
      test.skip(!RENDERS, 'LSIMG_RENDERS=<dir> writes them')
      mkdirSync(RENDERS!, { recursive: true })
      const appOrigin = new URL(baseURL!).origin
      server = await startLocalLlm({
        cors: appOrigin,
        models: ['llama3.1:70b', IMAGE_MODEL],
        script: draws,
        images: { png: discPng(512), form: 'b64_json' },
      })
      await page.setViewportSize({ width, height: 900 })
      await page.goto('./')
      await page.getByRole('button', { name: /^Local server/ }).click()
      await page.getByLabel('Server address').fill(server.url)
      await page.getByRole('button', { name: 'Test connection' }).click()
      await expect(page.getByTestId('tested-images')).toBeVisible()
      await page.getByTestId('tested-images').scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(RENDERS!, `lsimg-form-${width}.png`) })
      await page.getByRole('button', { name: 'Connect', exact: true }).click()
      await page.getByRole('button', { name: 'Start chatting' }).click()
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'Images' }).click()
      await expect(page.getByTestId('image-provider')).toHaveValue('local')
      await page.screenshot({ path: join(RENDERS!, `lsimg-settings-${width}.png`) })
      await page.getByRole('button', { name: 'Back to the chat' }).click()
      await send(page, 'Make me a picture of a fox')
      await expect(answer(page)).toHaveText('Here is your fox.')
      await expect
        .poll(() => picture(page).evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBe(512)
      await page.screenshot({ path: join(RENDERS!, `lsimg-chat-${width}.png`) })
    })
})
