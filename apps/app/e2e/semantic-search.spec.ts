import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  connectGoogle,
  mockAnthropic,
  mockChatApi,
  mockGemini,
  mockOpenAIEmbeddings,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'

/**
 * "Search by meaning", end to end over the BUILT app: off by default - a search by words misses
 * a file that means what was asked, and NOTHING is sent to an embedding endpoint; turned on in
 * Settings → Memory, the index is embedded by the scripted Gemini embedding model (every text a
 * request carries is a chunk the index holds) and the same search finds that file; off again, the
 * vectors are dropped and nothing more is sent. Settings at 320 / 390 / 1280 px. Only the model is
 * scripted (`e2e/providers.ts`: a toy embedding of concepts, not words). Neutral data.
 */

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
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

const upload = (page: Page, name: string, content: string) =>
  page.getByTestId('workspace-upload').setInputFiles({
    name,
    mimeType: 'text/markdown',
    buffer: Buffer.from(content),
  })

/** A store of the index's database, read without ever making the database. */
const readIndex = (page: Page, store: 'docs' | 'chunks' | 'vectors'): Promise<unknown[]> =>
  page.evaluate(async (store) => {
    const name = 'agent-app-knowledge'
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return []
    const db = await new Promise<IDBDatabase>((ok, ko) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => ok(r.result)
      r.onerror = () => ko(r.error)
    })
    try {
      if (!db.objectStoreNames.contains(store)) return []
      return await new Promise<unknown[]>((ok) => {
        const r = db.transaction(store).objectStore(store).getAll()
        r.onsuccess = () =>
          ok(
            (r.result as Record<string, unknown>[]).map((v) =>
              store === 'vectors' ? { id: v.id, model: v.model } : store === 'docs' ? v.key : v,
            ),
          )
        r.onerror = () => ok([])
      })
    } finally {
      db.close()
    }
  }, store)
const chunkTexts = async (page: Page) =>
  ((await readIndex(page, 'chunks')) as { text: string }[]).map((c) => c.text.slice(0, 2000))

/** What the model was given back for search_files, in the calls from `from` on. */
const filesResult = (calls: GeminiCall[], from: number): string => {
  const call = calls
    .slice(from)
    .filter((c) => c.functionResponses.some((f) => f.name === 'search_files'))
    .at(-1)
  expect(call, 'a request with the result of search_files').toBeTruthy()
  return JSON.stringify(call!.functionResponses.find((f) => f.name === 'search_files')!.response)
}

const openMemory = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Memory' }).click()
  await expect(page.getByTestId('semantic-search')).toBeVisible()
}

test('off by default and nothing sent; on, the indexed chunks are embedded and a search by meaning finds what words miss; off again, nothing', async ({
  page,
}) => {
  const { calls, embeddings } = await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThanOrEqual(2)

  // Off (the default): words alone miss the file - and nothing went to an embedding endpoint.
  const before = calls.length
  await send(page, ASK)
  await expect(answer(page)).toHaveText('Done.')
  expect(filesResult(calls, before)).not.toContain('pipes.md')
  expect(embeddings).toHaveLength(0)

  // Settings → Memory: the switch is off, says what is sent where, and what it would cost.
  await openMemory(page)
  const part = page.getByTestId('semantic-search')
  const toggle = part.getByRole('switch', { name: 'Search by meaning' })
  await expect(toggle).not.toBeChecked()
  await expect(page.getByTestId('semantic-sends')).toContainText('sent to Google AI')
  await expect(page.getByTestId('semantic-sends')).toContainText('stay on this device')
  await expect(page.getByTestId('semantic-sends')).toContainText('a backup does not carry them')
  await expect(page.getByTestId('semantic-estimate')).toContainText('tokens')
  await expect(page.getByTestId('semantic-estimate')).toContainText('$')
  expect(embeddings).toHaveLength(0)

  await toggle.check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('semantic-count')).toContainText(/(\d+) of \1\b/)
  // Every text sent is a chunk the index holds - and only with the Google key, to Google.
  const held = new Set(await chunkTexts(page))
  expect(embeddings.length).toBeGreaterThan(0)
  for (const call of embeddings) {
    expect(call.host).toBe('generativelanguage.googleapis.com')
    expect(call.model).toBe('gemini-embedding-001')
    expect(call.key).toBe('AIza-test-key')
    expect(call.taskType).toBe('RETRIEVAL_DOCUMENT')
    expect(call.dimensions).toBe(768)
    expect(call.texts.length).toBeLessThanOrEqual(32)
    for (const text of call.texts) expect(held.has(text), text).toBe(true)
  }
  const sent = embeddings.flatMap((c) => c.texts)
  expect(sent.some((t) => t.includes(PIPES))).toBe(true)
  const vectors = (await readIndex(page, 'vectors')) as { model: string }[]
  expect(vectors.length).toBe(held.size)
  for (const v of vectors) expect(v.model).toBe('google|gemini-embedding-001|768')

  // The same search, by meaning: the file words missed is found; its query embedded once.
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await page.getByRole('button', { name: 'New chat' }).click()
  const built = embeddings.length
  const on = calls.length
  await send(page, ASK)
  await expect(answer(page)).toHaveText('Done.')
  const found = filesResult(calls, on)
  expect(found).toContain('/uploads/pipes.md')
  expect(found).toContain(PIPES)
  expect(found).toContain('"untrusted":true')
  const queries = embeddings.slice(built).filter((c) => c.taskType === 'RETRIEVAL_QUERY')
  expect(queries.map((c) => c.texts)).toEqual([[QUERY]])

  // Off again: the vectors are dropped, and a search sends nothing more.
  await openMemory(page)
  await page.getByTestId('semantic-search').getByRole('switch').uncheck()
  await expect.poll(async () => (await readIndex(page, 'vectors')).length).toBe(0)
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const off = embeddings.length
  const again = calls.length
  await send(page, ASK)
  await expect(answer(page)).toHaveText('Done.')
  expect(filesResult(calls, again)).not.toContain('pipes.md')
  expect(embeddings.length).toBe(off)
})

test('a refused embedding request stops the work and says so; search by words goes on', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script, { embedStatus: () => 403 })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThan(0)
  await openMemory(page)
  await page.getByTestId('semantic-search').getByRole('switch').check()
  const state = page.locator('[data-testid="semantic-state"][data-state="failed"]')
  await expect(state).toContainText('the provider refused the key')
  await expect(state).toContainText('Search by words works as before')
  // One request, not retried.
  expect(gemini.embeddings).toHaveLength(1)
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const before = gemini.calls.length
  await send(page, ASK)
  await expect(answer(page)).toHaveText('Done.')
  expect(filesResult(gemini.calls, before)).toContain('"hits"')
  // No vectors: the query is not embedded either.
  expect(gemini.embeddings).toHaveLength(1)
})

test.describe('phones', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })

  /** Where a render goes, when `SEMANTIC_RENDERS=<dir>` asks for them. */
  const render = async (page: Page, name: string) => {
    const dir = process.env.SEMANTIC_RENDERS
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await page.getByTestId('semantic-search').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(dir, `${name}.png`) })
  }

  test('320, 390 and 1280 px: Search by meaning in Settings → Memory, off and on, no sideways scroll, 40 px controls', async ({
    page,
  }) => {
    await start(page)
    await page.getByRole('button', { name: 'Show files' }).click()
    await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
    await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThan(0)
    await openMemory(page)
    const part = page.getByTestId('semantic-search')
    for (const on of [false, true]) {
      if (on) {
        await part.getByRole('switch').check()
        await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
          timeout: 20_000,
        })
      }
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: width > 400 ? 860 : 800 })
        await expect(part).toBeVisible()
        expect(await sidewaysScroll(page), `settings ${width}`).toBe(0)
        for (const control of await part.locator('.switch, select').all()) {
          const b = await control.boundingBox()
          expect(b!.height, `control ${width}`).toBeGreaterThanOrEqual(40)
          expect(b!.x + b!.width, `control ${width}`).toBeLessThanOrEqual(width)
        }
        await render(page, `semantic-${on ? 'on' : 'off'}-${width}`)
      }
    }
  })

  test('without a provider that embeds, the switch says why it cannot be turned on', async ({
    page,
  }) => {
    // Anthropic alone: no embedding model.
    await mockAnthropic(page)
    await page.goto('./')
    await page.getByRole('button', { name: /^Anthropic/ }).click()
    await page.getByLabel('API key').fill('sk-ant-test')
    await page.getByRole('button', { name: 'Connect' }).click()
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await openMemory(page)
    const part = page.getByTestId('semantic-search')
    await expect(part.getByRole('switch')).toBeDisabled()
    await expect(page.getByTestId('semantic-unable')).toContainText(
      'Google, OpenAI, OpenRouter and Qwen do',
    )
    // The model on this device is still offered - picked by the person, never by itself.
    await expect(part.getByTestId('semantic-provider')).toHaveValue('')
    await part.getByTestId('semantic-provider').selectOption('device')
    // Its models listed in the picker with their state: one to download, nothing chosen yet.
    await expect(
      part.getByTestId('semantic-device-model').locator('option[value="multilingual-e5-small"]'),
    ).toContainText('Download')
    await expect(part.getByRole('switch')).toBeDisabled()
    await page.setViewportSize({ width: 320, height: 800 })
    expect(await sidewaysScroll(page)).toBe(0)
    await render(page, 'semantic-unable-320')
  })
})

// ── The provider that embeds never changes by itself ───────────────────────────────────────────

const OPENAI_KEY = 'sk-openai-embed-test-key'
const openaiListing = () =>
  JSON.parse(readFileSync(new URL('../tests/fixtures/openai-models.json', import.meta.url), 'utf8'))

/** Google (the chat) and OpenAI connected; two files in the index; Settings → Memory open. */
const startBoth = async (page: Page) => {
  const gemini = await start(page)
  await mockChatApi(page, 'https://api.openai.com/v1', openaiListing())
  const openai = await mockOpenAIEmbeddings(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="openai"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(OPENAI_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('tab', { name: 'Memory' }).click()
  await expect(page.getByTestId('semantic-search')).toBeVisible()
  return { gemini, openai }
}

const turnOn = async (page: Page) => {
  await page
    .getByTestId('semantic-search')
    .getByRole('switch', { name: 'Search by meaning' })
    .check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 20_000,
  })
}

/** Upload from the chat screen (the files panel opened when it is closed). */
const uploadFromChat = async (page: Page, name: string, content: string) => {
  if (!(await page.getByTestId('workspace-upload').count()))
    await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, name, content)
}

const vectorModels = async (page: Page) => [
  ...new Set(((await readIndex(page, 'vectors')) as { model: string }[]).map((v) => v.model)),
]

test.describe('the provider that embeds', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })

  const render = async (page: Page, name: string) => {
    const dir = process.env.SEMANTIC_RENDERS
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await page.getByTestId('semantic-search').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(dir, `${name}.png`) })
  }
  const widths = async (page: Page, name: string) => {
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: width > 400 ? 860 : 800 })
      await expect(page.getByTestId('semantic-search')).toBeVisible()
      expect(await sidewaysScroll(page), `${name} ${width}`).toBe(0)
      await render(page, `${name}-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 860 })
  }

  test('on with Google, the chat moved to OpenAI: nothing goes to OpenAI; the Google key removed: it turns itself off and says why', async ({
    page,
  }) => {
    const { gemini, openai } = await startBoth(page)
    // The suggestion: the chat's provider, Google.
    await expect(page.getByTestId('semantic-provider')).toHaveValue('google')
    await expect(page.getByTestId('semantic-sends')).toContainText('sent to Google AI')
    await turnOn(page)
    const built = gemini.embeddings.length
    expect(built).toBeGreaterThan(0)
    expect(await vectorModels(page)).toEqual(['google|gemini-embedding-001|768'])
    // On with the saved provider: shown as is, at every width.
    await widths(page, 'semantic-on-saved')

    // The chat moves to OpenAI: the provider that embeds stays Google.
    await page.getByRole('tab', { name: 'Providers' }).click()
    await page
      .locator('[data-provider="openai"]')
      .getByRole('button', { name: 'Use for the chat' })
      .click()
    await expect(page.locator('[data-provider="openai"] .badge')).toHaveText('Answers in the chat')
    await page.getByRole('tab', { name: 'Memory' }).click()
    await expect(page.getByTestId('semantic-provider')).toHaveValue('google')
    await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done')
    // A new file: embedded by Google - nothing to OpenAI, the vectors kept.
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await uploadFromChat(page, 'bread.md', '# Bread\n\nA recipe for soup and bread in the oven.\n')
    await expect.poll(() => gemini.embeddings.length).toBeGreaterThan(built)
    await page.waitForTimeout(500)
    expect(openai.embeddings).toHaveLength(0)
    expect(await vectorModels(page)).toEqual(['google|gemini-embedding-001|768'])

    // The Google key removed: OFF - never OpenAI - the vectors deleted, and Settings says why.
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Providers' }).click()
    page.once('dialog', (d) => void d.accept())
    await page
      .locator('[data-provider="google"]')
      .getByRole('button', { name: 'Remove the key' })
      .click()
    await expect(
      page.locator('[data-provider="google"]').getByRole('button', { name: 'Connect' }),
    ).toBeVisible()
    await page.getByRole('tab', { name: 'Memory' }).click()
    const toggle = page.getByTestId('semantic-search').getByRole('switch')
    await expect(toggle).not.toBeChecked()
    const stopped = page.getByTestId('semantic-stopped')
    await expect(stopped).toHaveAttribute('data-reason', 'provider')
    await expect(stopped).toContainText('Google AI')
    await expect(stopped).toContainText('Nothing was sent to another provider')
    await expect.poll(async () => (await readIndex(page, 'vectors')).length).toBe(0)
    // A new file: nothing is embedded anywhere.
    const sent = gemini.embeddings.length
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await uploadFromChat(page, 'trip.md', '# Trip\n\nA train ticket and a hotel for the trip.\n')
    await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThanOrEqual(4)
    await page.waitForTimeout(500)
    expect(openai.embeddings).toHaveLength(0)
    expect(gemini.embeddings.length).toBe(sent)
    // It stays off after a reload, and still says why.
    await page.reload()
    await openMemory(page)
    await expect(page.getByTestId('semantic-search').getByRole('switch')).not.toBeChecked()
    await expect(page.getByTestId('semantic-stopped')).toHaveAttribute('data-reason', 'provider')
    await widths(page, 'semantic-off-provider-gone')
    expect(openai.embeddings).toHaveLength(0)
  })

  test('another provider while on is a switch the person confirms: then everything is embedded again with it', async ({
    page,
  }) => {
    const { gemini, openai } = await startBoth(page)
    await turnOn(page)
    const held = new Set(await chunkTexts(page))
    const google = gemini.embeddings.length
    // Picking OpenAI asks first: what is sent where - nothing is sent before the answer.
    await page.getByTestId('semantic-provider').selectOption('openai')
    await expect(page.getByTestId('semantic-switch')).toContainText('Switch to OpenAI')
    await expect(page.getByTestId('semantic-switch')).toContainText('sent to it again')
    await expect(page.getByTestId('semantic-estimate')).toContainText('tokens')
    await widths(page, 'semantic-switch-ask')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByTestId('semantic-provider')).toHaveValue('google')
    await page.waitForTimeout(300)
    expect(openai.embeddings).toHaveLength(0)
    expect(await vectorModels(page)).toEqual(['google|gemini-embedding-001|768'])
    // Confirmed: OpenAI, with its own key, embeds every chunk the index holds; Google no more.
    await page.getByTestId('semantic-provider').selectOption('openai')
    await page.getByTestId('semantic-switch-confirm').click()
    await expect(page.getByTestId('semantic-provider')).toHaveValue('openai')
    await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
      timeout: 20_000,
    })
    expect(openai.embeddings.length).toBeGreaterThan(0)
    for (const call of openai.embeddings) {
      expect(call.key).toBe(OPENAI_KEY)
      expect(call.model).toBe('text-embedding-3-large')
      for (const text of call.texts) expect(held.has(text), text).toBe(true)
    }
    expect(openai.embeddings.flatMap((c) => c.texts).length).toBe(held.size)
    expect(gemini.embeddings.length).toBe(google)
    expect(await vectorModels(page)).toEqual(['openai|text-embedding-3-large|768'])
  })
})

test('off deletes the vectors also from a tab whose index never started', async ({
  page,
  context,
}) => {
  await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThan(0)
  await openMemory(page)
  await page.getByTestId('semantic-search').getByRole('switch').check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 20_000,
  })
  expect((await readIndex(page, 'vectors')).length).toBeGreaterThan(0)
  // Another tab whose index never starts (its worker cannot be made); the first one goes away.
  const other = await context.newPage()
  await mockGemini(other, script)
  await other.addInitScript(() => {
    const Real = window.Worker
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('knowledge.worker')) throw new Error('no index in this tab')
        super(url, options)
      }
    }
  })
  await page.close()
  await other.goto('./')
  await openMemory(other)
  const toggle = other.getByTestId('semantic-search').getByRole('switch')
  await expect(toggle).toBeChecked()
  expect((await readIndex(other, 'vectors')).length).toBeGreaterThan(0)
  await toggle.uncheck()
  await expect.poll(async () => (await readIndex(other, 'vectors')).length).toBe(0)
})

test('the index held by a tab of the older app: the search says so, and works once that tab lets go', async ({
  page,
  context,
}) => {
  const ASK_WORDS = 'find my compost notes'
  const words = (c: GeminiCall): GeminiReply => {
    const asked = c.user.includes(ASK_WORDS)
    if (c.stage === 'planner') return plan(asked ? 'Search' : 'Answer')
    if (c.stage === 'executor') {
      if (asked && c.functionResponses.length === 0 && c.tools.includes('search_files'))
        return { call: { name: 'search_files', args: { query: 'compost' } } }
      return { text: 'ok' }
    }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: asked ? 'Done.' : 'Hello.' }
  }
  // The older app's tab: the index's database at version 1, held, never let go.
  const old = await context.newPage()
  await old.goto('./favicon.svg')
  await old.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('agent-app-knowledge', 1)
        req.onupgradeneeded = () => {
          const db = req.result
          db.createObjectStore('meta')
          db.createObjectStore('docs', { keyPath: 'key' })
          db.createObjectStore('chunks', { keyPath: 'id' }).createIndex('doc', 'doc')
        }
        req.onsuccess = () => {
          ;(globalThis as unknown as { held: IDBDatabase }).held = req.result
          resolve()
        }
        req.onerror = () => reject(req.error)
      }),
  )
  const gemini = await mockGemini(page, words)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  let before = gemini.calls.length
  await send(page, ASK_WORDS)
  await expect(answer(page)).toHaveText('Done.', { timeout: 40_000 })
  expect(filesResult(gemini.calls, before)).toContain('another tab of this app')
  // That tab lets go: the upgrade goes on, the index is built, and the search finds the file.
  await old.evaluate(() => (globalThis as unknown as { held: IDBDatabase }).held.close())
  await page.getByRole('button', { name: 'New chat' }).click()
  before = gemini.calls.length
  await send(page, ASK_WORDS)
  await expect(answer(page)).toHaveText('Done.', { timeout: 40_000 })
  expect(filesResult(gemini.calls, before)).toContain('/uploads/garden.md')
})

test('a tab still on writes no vector once another tab turned it off while its batch was out', async ({
  page,
}) => {
  const gemini = await start(page)
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThan(0)
  await openMemory(page)
  await page.getByTestId('semantic-search').getByRole('switch').check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 20_000,
  })
  // The next batch is held at the provider…
  let armed = false
  let out = false
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route(/:(batchEmbedContents|embedContent)$/, async (route) => {
    if (!armed) return route.fallback()
    out = true
    await released
    return route.fallback()
  })
  armed = true
  const sent = gemini.embeddings.length
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await uploadFromChat(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  await expect.poll(() => out).toBe(true)
  // …while another tab turns Search by meaning off: its vectors and its model are cleared.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('agent-app-knowledge')
        req.onsuccess = () => {
          const db = req.result
          const t = db.transaction(['meta', 'vectors'], 'readwrite')
          t.objectStore('vectors').clear()
          t.objectStore('meta').delete('vectors')
          t.oncomplete = () => {
            db.close()
            resolve()
          }
          t.onerror = () => reject(t.error)
        }
        req.onerror = () => reject(req.error)
      }),
  )
  release()
  await expect.poll(() => gemini.embeddings.length).toBeGreaterThan(sent)
  await page.waitForTimeout(800)
  // The batch came back: nothing of it was written - no vector without a model.
  expect(await readIndex(page, 'vectors')).toEqual([])
})
