import type { Browser, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  KIMI_API,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  plan,
  sidewaysScroll,
  type ChatCall,
  type ChatReply,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * Web search in the BUILT app: the real agent and provider SDKs, every provider answered by
 * `page.route` (`e2e/providers.ts`) - Google's grounded search (the core's own provider) and
 * Kimi's (an engine of the app's, the Responses API). Settings off = no tool and no request; on,
 * the search runs, its results show under the step, the answer cites them, its tokens are in the
 * answer's usage, and each request carried ITS provider's key and no other; a failed search (a
 * quota) is said, with the way to Settings, and the run goes on. Also run under the site's CSP
 * (`test:e2e:site`). `SEARCH_RENDERS=<dir>` writes the renders (desktop 1280, phone 390, dark,
 * twice the pixels) of the setting and of an answer with its results.
 */

const GOOGLE_KEY = 'AIza-test-key'
const KIMI_KEY = 'sk-kimi-search-test-key'
const QUERY = 'node.js latest lts release'
/** What the person asked: none of it may reach the search. */
const QUESTION = 'Which Node.js release is LTS now? It is for my project Bluefin.'
const REDIRECT = (n: number) =>
  `https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ-test-${n}`
const SOURCES = [
  {
    title: 'nodejs.example.org',
    uri: REDIRECT(1),
    said: 'Node.js 26 entered Active LTS on 28 October 2026.',
  },
  { title: 'news.example.com', uri: REDIRECT(2), said: 'Version 24 moved to maintenance.' },
]
const ANSWER = `Node.js 26 is the LTS line now ([nodejs.example.org](${REDIRECT(1)})).`

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant').last()
const bubble = (page: Page) => answer(page).locator('.awr-msg__bubble')
const openSettings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()
const searchSwitch = (page: Page) => page.getByRole('switch', { name: 'Search the web' })
/** The answer's steps, opened (they fold once the answer is there). */
const steps = async (page: Page) => {
  const activity = answer(page).locator('details.awr-activity')
  if ((await activity.getAttribute('open')) === null)
    await activity.locator('.awr-activity__summary').click()
  return activity
}

/**
 * The scripted agent: the plan is one step; the step searches when it has the tool (and has not
 * yet), then answers; the answer cites a result. `grounding` answers Google's search call.
 */
const searching =
  (grounding: (c: GeminiCall) => GeminiReply) =>
  (c: GeminiCall): GeminiReply => {
    if (c.search) return grounding(c)
    if (c.stage === 'planner') return plan('Look it up')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (c.stage === 'executor')
      return c.functionResponses.length === 0 && c.tools.includes('web_search')
        ? { call: { name: 'web_search', args: { query: QUERY } } }
        : { text: 'Node.js 26 is the LTS line.' }
    return { text: ANSWER }
  }
const grounded = (): GeminiReply => ({
  grounded: { text: 'Node.js 26 entered Active LTS on 28 October 2026.', sources: SOURCES },
})

const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

test('off by default: no web_search for the model and no search request; the setting says what a search sends, to whom, and its cost', async ({
  page,
}) => {
  const gemini = await mockGemini(page, searching(grounded))
  await start(page)
  await send(page, QUESTION)
  await expect(bubble(page)).toContainText('Node.js 26')
  const executor = gemini.calls.filter((c) => c.stage === 'executor')
  expect(executor.length).toBeGreaterThan(0)
  for (const c of gemini.calls) expect(c.tools).not.toContain('web_search')
  expect(gemini.calls.filter((c) => c.search)).toEqual([])
  // The instruction says the assistant cannot search, only read (web_fetch, on by default).
  expect(executor[0].system).toContain('You cannot search the web, but you can read')
  expect(executor[0].tools).toContain('web_fetch')

  await openSettings(page, 'Web search')
  const section = page.getByTestId('search')
  await expect(section.getByRole('heading', { name: 'Web search' })).toBeVisible()
  await expect(searchSwitch(page)).not.toBeChecked()
  await expect(page.getByTestId('search-sends')).toHaveText(
    'A search sends Google AI only the query the assistant writes - never your conversation or your files - with your Google AI key.',
  )
  await expect(page.getByTestId('search-cost')).toContainText(
    'about 20 searches a day per model and key',
  )
  await expect(page.getByTestId('search-model')).toHaveCount(0)
  expect(await sidewaysScroll(page)).toBe(0)
})

test('Google: the search runs through Gemini grounding with the Google key only, its results show under the step, the answer cites them, its tokens are in the usage', async ({
  page,
}) => {
  const gemini = await mockGemini(page, searching(grounded))
  await start(page)
  await openSettings(page, 'Web search')
  await searchSwitch(page).check()
  await expect(searchSwitch(page)).toBeChecked()
  // The app's pick from the listing: the cheapest model that grounds.
  const model = page.getByTestId('search-model')
  await expect(model.locator('option:checked')).toHaveText('Automatic: Gemini 2.5 Flash-Lite')
  await backToChat(page)

  await send(page, QUESTION)
  await expect(bubble(page)).toContainText('Node.js 26 is the LTS line now')
  // The model was offered the tool, told what it is, and called it.
  const executor = gemini.calls.find((c) => c.stage === 'executor')!
  expect(executor.tools).toContain('web_search')
  expect(executor.system).toContain('You can look things up with web_search')
  expect(executor.system).not.toContain('You cannot browse the web')
  // ONE grounded search, on the picked model, with the query and nothing of the conversation.
  const searches = gemini.calls.filter((c) => c.search)
  expect(searches.map((c) => c.model)).toEqual(['gemini-2.5-flash-lite'])
  expect(searches[0].user).toBe(QUERY)
  expect(searches[0].raw).not.toContain('Bluefin')
  expect(searches[0].system).toContain('web search front end')
  for (const c of gemini.calls) expect(c.key).toBe(GOOGLE_KEY)

  // Under the step: the query, then each result as a link (a new tab, no referrer) and its text.
  const activity = await steps(page)
  const results = activity.locator('.awr-search')
  await expect(results.locator('.awr-search__query')).toContainText(QUERY)
  await expect(results.locator('.awr-search__title')).toHaveText([
    'nodejs.example.org',
    'news.example.com',
  ])
  const first = results.locator('.awr-search__title').first()
  await expect(first).toHaveAttribute('href', REDIRECT(1))
  await expect(first).toHaveAttribute('target', '_blank')
  await expect(first).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(results.locator('.awr-search__snippet').first()).toHaveText(SOURCES[0].said)
  // The answer cites the result: a link to its address.
  await expect(bubble(page).locator(`a[href="${REDIRECT(1)}"]`)).toHaveText('nodejs.example.org')
  // The grounding call's 130 tokens are in the answer's usage, with the stages' own.
  const stages = gemini.calls.filter((c) => !c.search).length
  const usage = (await answer(page).locator('.awr-msg__usage').textContent()) ?? ''
  expect(parseTokens(/in ([\d.]+k?)/.exec(usage)![1])).toBeGreaterThanOrEqual(stages * 900 + 100)
})

/** "4.3k" → 4300, "980" → 980 (the React package's `formatTokens`). */
const parseTokens = (text: string): number =>
  text.endsWith('k') ? Math.round(Number(text.slice(0, -1)) * 1000) : Number(text)

test('a failed search (the quota) is said - which model, why - with the way to Settings, and the answer goes on without it', async ({
  page,
}) => {
  const gemini = await mockGemini(
    page,
    searching(() => ({
      error: {
        status: 429,
        status_word: 'RESOURCE_EXHAUSTED',
        message: `You exceeded your current quota. ${GOOGLE_KEY}`,
      },
    })),
  )
  await start(page)
  await openSettings(page, 'Web search')
  await searchSwitch(page).check()
  await backToChat(page)
  await send(page, QUESTION)
  await expect(bubble(page)).toContainText('Node.js 26 is the LTS line now')
  expect(gemini.calls.filter((c) => c.search)).toHaveLength(1)
  const notice = page.getByTestId('search-failed')
  await expect(notice).toContainText(
    'Web search did not run (gemini-2.5-flash-lite · Google AI). The search quota of this model on this key is used up for now (429), or the key’s plan has none. The answer went on without it.',
  )
  // Never the provider's text (it can quote the key).
  await expect(notice).not.toContainText('exceeded')
  await expect(page.locator('body')).not.toContainText(GOOGLE_KEY)
  // The step shows the failed call.
  const activity = await steps(page)
  await expect(activity.locator('.awr-tool--failed .awr-tool__name')).toHaveText('web_search')
  // The way to choose another model.
  await notice.getByRole('button', { name: 'Web search settings' }).click()
  await expect(page.getByRole('tab', { name: 'Web search' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.getByTestId('search-model').selectOption('gemini-3.1-flash-lite')
  await backToChat(page)
  await send(page, 'And the one before?')
  await expect(bubble(page)).toContainText('Node.js 26 is the LTS line now')
  expect(gemini.calls.filter((c) => c.search).map((c) => c.model)).toEqual([
    'gemini-2.5-flash-lite',
    'gemini-3.1-flash-lite',
  ])
})

/** Kimi answers its chat calls like the Gemini script, and its search through the Responses API. */
const kimiChat = (c: ChatCall): ChatReply => {
  if (c.stage === 'planner') return plan('Look it up') as ChatReply
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  if (c.stage === 'executor')
    return c.toolResults.length === 0 && c.tools.includes('web_search')
      ? { call: { name: 'web_search', args: { query: QUERY } } }
      : { text: 'Node.js 26 is the LTS line.' }
  return { text: 'Node.js 26 is the LTS line now (nodejs.example.org).' }
}
const KIMI_SEARCH = (() => {
  const body = fixture('search/kimi.json')
  // Large enough to see in the usage line.
  body.usage = { input_tokens: 48_000, output_tokens: 96, total_tokens: 48_096 }
  return body
})()

const connectKimiForSearch = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="kimi"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(KIMI_KEY)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

test('an engine (Kimi, the Responses API): the search goes to Kimi with the Kimi key, the Google key never leaves for Kimi and the Kimi key never for Google', async ({
  page,
}) => {
  const gemini = await mockGemini(page, searching(grounded))
  const kimi = await mockChatApi(
    page,
    KIMI_API.intl,
    fixture('kimi-models.json'),
    kimiChat,
    () => ({
      body: KIMI_SEARCH,
    }),
  )
  await start(page)
  await connectKimiForSearch(page)
  await openSettings(page, 'Web search')
  await searchSwitch(page).check()
  const provider = page.getByTestId('search-provider')
  await expect(provider.locator('option')).toHaveText(['Google AI', 'Kimi'])
  await provider.selectOption('kimi')
  await expect(page.getByTestId('search-model').locator('option:checked')).toHaveText(
    /^Automatic: .*/,
  )
  await expect(page.getByTestId('search-sends')).toContainText('A search sends Kimi only the query')
  await expect(page.getByTestId('search-cost')).toContainText(
    'Moonshot AI bills $0.005 per search.',
  )
  await backToChat(page)

  await send(page, QUESTION)
  await expect(bubble(page)).toContainText('Node.js 26 is the LTS line')
  // One search, to Kimi's own host, on a K3 model, with the query only and the Kimi key.
  expect(kimi.searches).toHaveLength(1)
  const search = kimi.searches[0]
  expect(search.host).toBe('api.moonshot.ai')
  expect(search.model).toBe('kimi-k3.1-pro')
  expect(search.input).toBe(QUERY)
  expect(search.raw).not.toContain('Bluefin')
  expect(search.tools).toEqual([{ type: 'web_search' }])
  expect(search.authorization).toBe(`Bearer ${KIMI_KEY}`)
  // Google did not search.
  expect(gemini.calls.filter((c) => c.search)).toEqual([])
  // Each provider's requests carry its own key, never the other's.
  expect(gemini.raw.length).toBeGreaterThan(0)
  for (const r of gemini.raw) expect(r).not.toContain(KIMI_KEY)
  for (const r of kimi.requests) expect(r.raw).not.toContain(GOOGLE_KEY)
  // The results under the step; the search's 48k tokens in the answer's usage.
  const activity = await steps(page)
  await expect(activity.locator('.awr-search__title')).toHaveText([
    'Node.js Releases',
    'Node.js 26 enters LTS',
  ])
  const usage = (await answer(page).locator('.awr-msg__usage').textContent()) ?? ''
  expect(parseTokens(/in ([\d.]+k?)/.exec(usage)![1])).toBeGreaterThanOrEqual(48_000)
})

test('a provider without web search is never offered: with DeepSeek only, Settings has no Web search tab', async ({
  page,
}) => {
  await mockChatApi(page, 'https://api.deepseek.com', fixture('deepseek-models.json'))
  await page.goto('./')
  await page.getByRole('button', { name: /^DeepSeek/ }).click()
  await page.getByLabel('API key').fill('sk-deepseek-test')
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('tab', { name: 'Images' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Web search' })).toHaveCount(0)
})

/** Where the renders go when asked for (`SEARCH_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.SEARCH_RENDERS
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone-390', width: 390, height: 844 },
]

const contextAt = (browser: Browser, baseURL: string | undefined, size: (typeof SIZES)[number]) =>
  browser.newContext({
    baseURL,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    locale: 'en-US',
  })

for (const size of SIZES) {
  test(`at ${size.width} px: the setting and an answer with its results fit - no sideways scroll`, async ({
    browser,
    baseURL,
  }) => {
    const context = await contextAt(browser, baseURL, size)
    const page = await context.newPage()
    try {
      await mockGemini(page, searching(grounded))
      await start(page)
      await openSettings(page, 'Web search')
      await searchSwitch(page).check()
      await expect(page.getByTestId('search-model')).toBeVisible()
      expect(await sidewaysScroll(page)).toBe(0)
      if (RENDERS)
        await page.screenshot({ path: `${RENDERS}/setting-${size.name}.png`, fullPage: true })
      await backToChat(page)
      await send(page, QUESTION)
      await expect(bubble(page)).toContainText('Node.js 26 is the LTS line now')
      const activity = await steps(page)
      await expect(activity.locator('.awr-search')).toBeVisible()
      await activity.locator('.awr-search').scrollIntoViewIfNeeded()
      expect(await sidewaysScroll(page)).toBe(0)
      const box = await activity.locator('.awr-search').boundingBox()
      expect(box && box.x + box.width).toBeLessThanOrEqual(size.width)
      if (RENDERS) await page.screenshot({ path: `${RENDERS}/answer-${size.name}.png` })
    } finally {
      await context.close()
    }
  })
}
