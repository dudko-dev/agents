import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import {
  connectGoogle,
  mockAnthropic,
  mockGemini,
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
    await expect(page.getByTestId('semantic-unable')).toContainText('Google, OpenAI and Qwen do')
    await page.setViewportSize({ width: 320, height: 800 })
    expect(await sidewaysScroll(page)).toBe(0)
    await render(page, 'semantic-unable-320')
  })
})
