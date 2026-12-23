import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import {
  fixture,
  mockOpenRouter,
  mockOpenRouterEmbeddings,
  plan,
  sidewaysScroll,
  type ChatCall,
  type ChatReply,
} from './providers.ts'
import { expect, test } from './test.ts'

/**
 * "Search by meaning" with OpenRouter as the ONLY provider, end to end over the BUILT app: its
 * embedding models come from the chat listing's endpoint with `output_modalities=embeddings` (the
 * recorded answer), read beside the chat models with the OpenRouter key and nothing else; off by
 * default and nothing sent; turned on, every request to `openrouter.ai/api/v1/embeddings` carries
 * only chunks the index holds, with the OpenRouter key; a search by meaning finds the file words
 * miss; off again, nothing more. The default is a multilingual model (bge-m3 on the recorded
 * listing), never an English-only one; no model is asked for a size (`dimensions`). A 402 (no
 * balance) stops the work and says so. The embedding models' request failing at the key's
 * connection: OpenRouter connects and chats all the same, Settings says the models could not be
 * read and sends nothing, and "Refresh the list" reads them. Settings at 320 / 390 / 1280 px. Only
 * the endpoints are scripted (`e2e/providers.ts`); nothing goes to openrouter.ai.
 */

const KEY = 'sk-or-embed-not-a-real-key'
const LISTING = fixture('voice/openrouter-models-audio.json')

const PIPES = 'Payment for the pipe repair, settled on Friday.'
const GARDEN = 'Compost and raised beds by the shed.'
const ASK = 'find the invoice from the plumber'
const QUERY = 'plumber invoice'

const script = (c: ChatCall): ChatReply => {
  const asked = c.user.includes(ASK)
  if (c.stage === 'planner') return plan(asked ? 'Search' : 'Answer') as ChatReply
  if (c.stage === 'executor') {
    if (asked && c.toolResults.length === 0 && c.tools.includes('search_files'))
      return { call: { name: 'search_files', args: { query: QUERY } } }
    return { text: 'ok' }
  }
  if (c.stage === 'replanner')
    return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  return { text: asked ? 'Done.' : 'Hello.' }
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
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
const vectorModels = async (page: Page) => [
  ...new Set(((await readIndex(page, 'vectors')) as { model: string }[]).map((v) => v.model)),
]

/** What the model was given back for search_files, in the calls from `from` on. */
const filesResult = (calls: ChatCall[], from: number): string => {
  const call = calls
    .slice(from)
    .filter((c) => c.toolResults.length > 0)
    .at(-1)
  expect(call, 'a request with the result of search_files').toBeTruthy()
  return call!.toolResults.join('\n')
}

const start = async (
  page: Page,
  status?: (n: number) => number | undefined,
  embeddingListing?: (n: number) => { status?: number; body: unknown },
) => {
  const chat = await mockOpenRouter(page, LISTING, script, undefined, embeddingListing)
  let n = 0
  const emb = await mockOpenRouterEmbeddings(page, () => status?.(n++))
  await page.goto('./')
  await page.getByRole('button', { name: /^OpenRouter/ }).click()
  await page.getByLabel('API key').fill(KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  await page.getByRole('button', { name: 'Show files' }).click()
  await upload(page, 'pipes.md', `# Repairs\n\n${PIPES}\n`)
  await upload(page, 'garden.md', `# Garden\n\n${GARDEN}\n`)
  await expect.poll(async () => (await readIndex(page, 'docs')).length).toBeGreaterThanOrEqual(2)
  return { chat, emb }
}

const openMemory = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Memory' }).click()
  await expect(page.getByTestId('semantic-search')).toBeVisible()
}

test.describe('OpenRouter only', () => {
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
      const part = page.getByTestId('semantic-search')
      await expect(part).toBeVisible()
      expect(await sidewaysScroll(page), `${name} ${width}`).toBe(0)
      for (const control of await part.locator('.switch, select').all()) {
        const b = await control.boundingBox()
        expect(b!.height, `control ${width}`).toBeGreaterThanOrEqual(40)
        expect(b!.x + b!.width, `control ${width}`).toBeLessThanOrEqual(width)
      }
      await render(page, `${name}-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 860 })
  }

  test('off and nothing sent; on, only indexed chunks go to openrouter.ai with its key, a search by meaning finds what words miss; off again, nothing', async ({
    page,
  }) => {
    const { chat, emb } = await start(page)
    // Off (the default): words alone miss the file, and nothing went to the embeddings endpoint.
    let before = chat.calls.length
    await send(page, ASK)
    await expect(answer(page)).toHaveText('Done.')
    expect(filesResult(chat.calls, before)).not.toContain('pipes.md')
    expect(emb.embeddings).toHaveLength(0)

    await openMemory(page)
    const part = page.getByTestId('semantic-search')
    const toggle = part.getByRole('switch', { name: 'Search by meaning' })
    await expect(toggle).toBeEnabled()
    await expect(toggle).not.toBeChecked()
    // The embedding models were read beside the chat ones - with the OpenRouter key, and every
    // request to openrouter.ai carried that key and no other.
    const listed = chat.requests.filter((r) => r.url.includes('output_modalities=embeddings'))
    expect(listed.length).toBeGreaterThan(0)
    for (const r of chat.requests) expect(['', `Bearer ${KEY}`]).toContain(r.authorization)
    for (const r of listed) expect(r.authorization).toBe(`Bearer ${KEY}`)
    // The default: a documented multilingual model, never an English-only one.
    const model = page.getByTestId('semantic-model')
    await expect(model.locator('option').first()).toHaveText('Automatic: BAAI: bge-m3')
    await expect(page.getByTestId('semantic-sends')).toContainText('sent to OpenRouter')
    await expect(page.getByTestId('semantic-estimate')).toContainText('tokens')
    await widths(page, 'openrouter-semantic-off')
    expect(emb.embeddings).toHaveLength(0)

    await toggle.check()
    await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
      timeout: 20_000,
    })
    const held = new Set(await chunkTexts(page))
    expect(emb.embeddings.length).toBeGreaterThan(0)
    for (const call of emb.embeddings) {
      expect(call.host).toBe('openrouter.ai')
      expect(call.model).toBe('baai/bge-m3')
      expect(call.key).toBe(KEY)
      // No size asked for: OpenRouter's listing declares `dimensions` for no model.
      expect(call.dimensions).toBeUndefined()
      expect(call.texts.length).toBeLessThanOrEqual(32)
      for (const text of call.texts) expect(held.has(text), text).toBe(true)
    }
    expect(emb.embeddings.flatMap((c) => c.texts).some((t) => t.includes(PIPES))).toBe(true)
    expect(await vectorModels(page)).toEqual(['openrouter|baai/bge-m3|native'])
    expect((await readIndex(page, 'vectors')).length).toBe(held.size)
    await widths(page, 'openrouter-semantic-on')

    // The same search, by meaning: the file words missed is found; its query embedded once.
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await page.getByRole('button', { name: 'New chat' }).click()
    const built = emb.embeddings.length
    before = chat.calls.length
    await send(page, ASK)
    await expect(answer(page)).toHaveText('Done.')
    const found = filesResult(chat.calls, before)
    expect(found).toContain('/uploads/pipes.md')
    expect(found).toContain(PIPES)
    // The query, once. The chat's message is saved as it is sent, so the index may have it (and
    // send it to be embedded) already; nothing else goes.
    const since = emb.embeddings.slice(built).map((c) => c.texts)
    expect(since.filter((texts) => texts[0] === QUERY)).toEqual([[QUERY]])
    for (const texts of since) expect([[QUERY], [ASK]]).toContainEqual(texts)

    // Off again: the vectors dropped, and a search sends nothing more.
    await openMemory(page)
    await page.getByTestId('semantic-search').getByRole('switch').uncheck()
    await expect.poll(async () => (await readIndex(page, 'vectors')).length).toBe(0)
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    const off = emb.embeddings.length
    before = chat.calls.length
    await send(page, ASK)
    await expect(answer(page)).toHaveText('Done.')
    expect(filesResult(chat.calls, before)).not.toContain('pipes.md')
    await page.waitForTimeout(300)
    expect(emb.embeddings.length).toBe(off)
  })

  test('OpenAI’s text-embedding-3 picked: its own size (no `dimensions`), priced from the listing', async ({
    page,
  }) => {
    const { emb } = await start(page)
    await openMemory(page)
    await page.getByTestId('semantic-model').selectOption('openai/text-embedding-3-small')
    await expect(page.getByTestId('semantic-estimate')).toContainText('$')
    await page.getByTestId('semantic-search').getByRole('switch').check()
    await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
      timeout: 20_000,
    })
    expect(emb.embeddings.length).toBeGreaterThan(0)
    for (const call of emb.embeddings) {
      expect(call.model).toBe('openai/text-embedding-3-small')
      expect(call.dimensions).toBeUndefined()
      expect(call.key).toBe(KEY)
    }
    expect(await vectorModels(page)).toEqual(['openrouter|openai/text-embedding-3-small|native'])
  })

  test('no model the app would pick by itself: the menu lists them all, "Choose a model…", the switch waits for the choice', async ({
    page,
  }) => {
    // Only English-only and free models listed (from the recorded answer): none is a default.
    const recorded = fixture('openrouter-embeddings.json') as { data: { id: string }[] }
    const only = (id: string) =>
      /^(?:sentence-transformers\/|thenlper\/gte-)/.test(id) || id.endsWith(':free')
    const { emb } = await start(page, undefined, () => ({
      body: { ...recorded, data: recorded.data.filter((m) => only(m.id)) },
    }))
    await openMemory(page)
    const part = page.getByTestId('semantic-search')
    const model = page.getByTestId('semantic-model')
    await expect(model.locator('option').first()).toHaveText('Choose a model…')
    await expect(model.locator('option')).toHaveCount(1 + 10)
    await expect(page.getByTestId('semantic-no-auto')).toContainText(
      'No model of OpenRouter is chosen automatically here',
    )
    await expect(page.getByTestId('semantic-no-model')).toHaveCount(0)
    await expect(part.getByRole('switch')).toBeDisabled()
    await widths(page, 'openrouter-semantic-no-auto')
    // The person's choice - an English-only one is theirs to make.
    await model.selectOption('thenlper/gte-base')
    await expect(page.getByTestId('semantic-no-auto')).toHaveCount(0)
    await expect(part.getByRole('switch')).toBeEnabled()
    await part.getByRole('switch').check()
    await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
      timeout: 20_000,
    })
    for (const call of emb.embeddings) expect(call.model).toBe('thenlper/gte-base')
    expect(await vectorModels(page)).toEqual(['openrouter|thenlper/gte-base|native'])
  })

  test('the embedding models cannot be read at the connection: OpenRouter connects and chats, Settings says so and sends nothing; Refresh reads them', async ({
    page,
  }) => {
    // The first read of the embedding models fails (503), the next ones answer.
    const { chat, emb } = await start(page, undefined, (n) =>
      n === 0
        ? { status: 503, body: { error: { code: 503, message: 'down' } } }
        : { body: fixture('openrouter-embeddings.json') },
    )
    // Connected and chatting: the chat listing was enough.
    const before = chat.calls.length
    await send(page, 'hello')
    await expect(answer(page)).toHaveText('Hello.')
    expect(chat.calls.length).toBeGreaterThan(before)
    await openMemory(page)
    const part = page.getByTestId('semantic-search')
    // Not "lists no embedding model": not read. The switch waits; nothing is sent.
    await expect(page.getByTestId('semantic-unread')).toContainText(
      'The embedding models of OpenRouter could not be read just now',
    )
    await expect(page.getByTestId('semantic-no-model')).toHaveCount(0)
    await expect(part.getByRole('switch')).toBeDisabled()
    await widths(page, 'openrouter-semantic-unread')
    expect(emb.embeddings).toHaveLength(0)
    // Read again: the models are there, the default with them.
    await page.getByRole('button', { name: 'Refresh the list' }).click()
    await expect(page.getByTestId('semantic-unread')).toHaveCount(0)
    await expect(page.getByTestId('semantic-model').locator('option').first()).toHaveText(
      'Automatic: BAAI: bge-m3',
    )
    await expect(part.getByRole('switch')).toBeEnabled()
    expect(emb.embeddings).toHaveLength(0)
  })

  test('402 (no balance): one request, the work stops and says so; search by words goes on', async ({
    page,
  }) => {
    const { chat, emb } = await start(page, () => 402)
    await openMemory(page)
    await page.getByTestId('semantic-search').getByRole('switch').check()
    const state = page.locator('[data-testid="semantic-state"][data-state="failed"]')
    await expect(state).toContainText('the account has no balance left')
    await expect(state).toContainText('Search by words works as before')
    expect(emb.embeddings).toHaveLength(1)
    await widths(page, 'openrouter-semantic-failed')
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    const before = chat.calls.length
    await send(page, ASK)
    await expect(answer(page)).toHaveText('Done.')
    expect(filesResult(chat.calls, before)).toContain('"hits"')
    // Failed: no query is sent either.
    expect(emb.embeddings).toHaveLength(1)
  })
})
