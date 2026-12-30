import type { Page } from '@playwright/test'
import { findAtRest, findInReact } from './at-rest.ts'
import { expect, test } from './test.ts'
import { CHAT_ROWS, answerSaved, isFreshMark, putChats, savedChats, turnSaved } from './saved.ts'
import {
  connectGoogle,
  fixture,
  mockAnthropic,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * The app end to end in a real page: the real agent (planner → executor → synthesizer), the real
 * provider SDK (`@ai-sdk/google`), the real vault and chat history (IndexedDB), run_js's QuickJS
 * and run_sql's SQLite in their Web Workers - only the providers' HTTP answers are scripted.
 */

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

/** Plan one step; the executor answers `executor`; the synthesizer writes `final` (from what it is shown). */
const script =
  (executor: (c: GeminiCall) => GeminiReply, final: (c: GeminiCall) => string) =>
  (c: GeminiCall): GeminiReply =>
    c.stage === 'planner'
      ? plan('Work it out')
      : c.stage === 'executor'
        ? executor(c)
        : { text: final(c) }

test('onboarding: a key is checked by listing the models, the three picks are shown with their reasons', async ({
  page,
}) => {
  const { listing } = await mockGemini(page)
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await connectGoogle(page)
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  expect(listing.keys).toEqual(['AIza-test-key'])
  const tier = (name: string) => page.locator(`.tier[data-tier="${name}"]`)
  await expect(tier('smart').locator('.tier__model')).toHaveText('Gemini 4 Carbon')
  await expect(tier('smart').locator('.tier__reason')).toContainText('newest Gemini Carbon')
  await expect(tier('medium').locator('.tier__model')).toHaveText('Gemini 4 Neon')
  await expect(tier('cheap').locator('.tier__model')).toHaveText('Gemini 4 Hydrogen')
  await expect(tier('cheap').locator('.tier__reason')).toContainText('newest Gemini Hydrogen')
  // Override one tier from the full list (Balanced's model: one model, two roles), and back.
  await tier('cheap').getByRole('combobox').selectOption('google|gemini-4-neon')
  await expect(tier('cheap').locator('.tier__reason')).toContainText('your choice')
  await expect(page.getByText('fewer than three suitable models')).toBeVisible()
  await tier('cheap').getByRole('combobox').selectOption('')
  await expect(tier('cheap').locator('.tier__model')).toHaveText('Gemini 4 Hydrogen')
  expect(await sidewaysScroll(page)).toBe(0)
})

test('the key at rest: only ciphertext in IndexedDB, never in Web Storage, the caches or the console', async ({
  page,
}) => {
  const logged: string[] = []
  page.on('console', (m) => logged.push(m.text()))
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  const KEY = 'AIza-test-key'
  const found = await findAtRest(page, KEY)
  expect(found.where).toEqual([])
  // The scan did reach the vault: a non-extractable key and one encrypted row for Google.
  expect(found.rows.some((r) => r.includes('[CryptoKey extractable=false]'))).toBe(true)
  expect(found.rows.some((r) => r.includes('app:google'))).toBe(true)
  expect(logged.filter((l) => l.includes(KEY))).toEqual([])
})

test('a wrong key is said in words, and nothing is stored', async ({ page }) => {
  await mockGemini(page, undefined, { listStatus: 401 })
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.getByRole('alert')).toHaveText(/did not accept the key \(401\)/)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
})

test('a chat run end to end; a reload keeps the key (vault) and the chat (history)', async ({
  page,
}) => {
  const { calls } = await mockGemini(
    page,
    script(
      () => ({ text: 'The capital of France is Paris.' }),
      () => 'Paris is the capital of France.',
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'What is the capital of France?')
  await expect(answer(page)).toHaveText('Paris is the capital of France.')
  // The smart model plans and answers; the step ran on a tier the planner did not rate: balanced.
  expect(calls.find((c) => c.stage === 'planner')?.model).toBe('gemini-4-carbon')
  expect(calls.find((c) => c.stage === 'synthesizer')?.model).toBe('gemini-4-carbon')
  expect(calls.find((c) => c.stage === 'executor')?.model).toBe('gemini-4-neon')
  // The system instruction and the tools are there.
  const executor = calls.find((c) => c.stage === 'executor')!
  expect(executor.system).toContain('Answer in the language of the user')
  expect(executor.tools).toEqual(expect.arrayContaining(['run_js', 'run_sql', 'sql_tables']))

  // The answer is saved as it shows, and then the list beside the chat has it.
  await expect(page.locator('.awr-history__title')).toHaveText(['What is the capital of France?'])
  // Not before the saved chat has the answer: the write takes a moment, and a page loaded within
  // it reads "Interrupted" (MAINTAINERS.md, "A reload right after an answer").
  await expect.poll(() => answerSaved(page, 'Paris is the capital of France.')).toBe(true)
  await page.reload()
  await expect(answer(page)).toHaveText('Paris is the capital of France.')
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toHaveCount(
    0,
  )
  // A wide window shows the saved chats beside the chat.
  await expect(page.locator('.awr-history__title')).toHaveText(['What is the capital of France?'])
})

test('run_js: the executor runs a program (asked first: code is a write), and the answer uses its output', async ({
  page,
}) => {
  const { calls } = await mockGemini(
    page,
    script(
      (c) =>
        c.functionResponses.length === 0
          ? {
              call: {
                name: 'run_js',
                args: {
                  code: 'const xs = [12.4, 7.15, 3.99]; xs.reduce((a, b) => a + b, 0).toFixed(2)',
                },
              },
            }
          : { text: 'Computed.' },
      (c) => {
        const m = /"result":"([\d.]+)"/.exec(c.user)
        return `The total is ${m?.[1] ?? 'unknown'}.`
      },
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Add 12.40, 7.15 and 3.99')
  // The consent card shows the code before it runs.
  const card = page.locator('.awr-approval').first()
  await expect(card).toContainText('run_js')
  await expect(card).toContainText('xs.reduce')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('The total is 23.54.')
  const result = calls.flatMap((c) => c.functionResponses).find((r) => r.name === 'run_js')
  expect(JSON.stringify(result)).toContain('23.54')
})

test('run_sql: create + insert + group by in the task’s SQLite (read-only: no question), the answer uses the rows', async ({
  page,
}) => {
  const sql = `CREATE TABLE sales (product TEXT, qty INTEGER, price REAL);
INSERT INTO sales VALUES ('tea', 3, 4.5), ('cake', 1, 12), ('tea', 2, 4.5);
SELECT product, SUM(qty * price) AS revenue FROM sales GROUP BY product ORDER BY revenue DESC;`
  const { calls } = await mockGemini(
    page,
    script(
      (c) =>
        c.functionResponses.length === 0
          ? { call: { name: 'run_sql', args: { sql } } }
          : { text: 'Queried.' },
      (c) => {
        const m = /\["tea",([\d.]+)\]/.exec(c.user.replace(/\\"/g, '"').replace(/\s/g, ''))
        return `Tea brought in **${m?.[1] ?? 'unknown'}**.`
      },
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Which product earned more?')
  await expect(answer(page)).toHaveText('Tea brought in 22.5.')
  // The answer's Markdown is rendered (as elements: no asterisks left).
  await expect(answer(page).locator('strong')).toHaveText('22.5')
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  const result = calls.flatMap((c) => c.functionResponses).find((r) => r.name === 'run_sql')
  expect(JSON.stringify(result)).toContain('"changes":3')
})

test('a model the key cannot use (Smart answers 429 with a zero limit) is said in words, with the way to Models; nothing is replaced', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, (c) =>
    c.model === 'gemini-4-carbon'
      ? {
          // Gemini's free tier and Carbon (paid tier only): a quota whose limit is zero.
          error: {
            status: 429,
            status_word: 'RESOURCE_EXHAUSTED',
            message:
              'You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-4-carbon\nPlease retry in 38.2s.',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaMetric:
                      'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                    quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
                  },
                ],
              },
            ],
          },
        }
      : { text: 'unused' },
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Plan my week')
  const alert = page.locator('.awr-msg--assistant').last().getByRole('alert')
  await expect(alert).toContainText('Gemini 4 Carbon (Smart) is not available with this key.')
  // One call per planner attempt (the core tries structured output, then its prompted
  // fallback): the SDK does not retry a refusal that would only come again (3 calls each).
  expect(calls.filter((c) => c.model === 'gemini-4-carbon')).toHaveLength(2)
  await alert.getByRole('button', { name: 'Choose another model' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  // Nothing was replaced or stored: Smart is still the automatic pick.
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Gemini 4 Carbon')
})

/** Every value of the app's IndexedDB databases and Web Storage, as text (for a scan). */
const everythingStored = (page: Page) =>
  page.evaluate(async () => {
    const text = (v: unknown): string => {
      if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return '<bytes>'
      if (v instanceof CryptoKey) return '<key>'
      try {
        return JSON.stringify(v)
      } catch {
        return String(v)
      }
    }
    const out: string[] = []
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(name!)
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((ok) => {
          const r = db.transaction(store).objectStore(store).getAll()
          r.onsuccess = () => ok(r.result)
          r.onerror = () => ok([])
        })
        for (const row of rows) out.push(`${name}/${store}: ${text(row)}`)
      }
      db.close()
    }
    for (const s of [localStorage, sessionStorage])
      for (let i = 0; i < s.length; i++) out.push(`storage ${s.key(i)}: ${s.getItem(s.key(i)!)}`)
    return out
  })

test("a provider error mid-run is said in the UI's words; neither the key nor the provider's text is shown or saved", async ({
  page,
}) => {
  const PROVIDER_TEXT = 'API key not valid. Please pass a valid API key.'
  await mockGemini(page, (c) =>
    c.stage === 'planner'
      ? // Google's 401 can quote the key back: the worst case, verbatim.
        {
          error: {
            status: 401,
            status_word: 'UNAUTHENTICATED',
            message: `${PROVIDER_TEXT} AIza-test-key`,
          },
        }
      : { text: 'unused' },
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Plan my week')
  await expect(answer(page)).toHaveText(
    'The provider did not accept the key (401). Check that it was copied whole.',
  )
  await expect(page.getByText(PROVIDER_TEXT)).toHaveCount(0)
  // Saved with the chat and in the agent's memory: the marker at most, never the text or the key.
  // The end of the run shows before it is saved (MAINTAINERS.md, "A reload right after an answer").
  await expect.poll(() => turnSaved(page)).toBe(true)
  await page.reload()
  await expect(answer(page)).toContainText('(401)')
  const stored = await everythingStored(page)
  expect(stored.some((row) => row.startsWith(CHAT_ROWS))).toBe(true)
  for (const row of stored) {
    expect(row).not.toContain('AIza-test-key')
    expect(row).not.toContain('API key not valid')
  }
})

test("no credential is held in React's state or props: decrypted at use only", async ({ page }) => {
  await mockGemini(
    page,
    script(
      () => ({ text: 'ok' }),
      () => 'Answered.',
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Hello')
  await expect(answer(page)).toHaveText('Answered.')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page
    .locator('[data-provider="google"]')
    .getByRole('button', { name: 'Check the key' })
    .click()
  await expect(page.locator('[data-provider="google"]').getByRole('status')).toBeVisible()
  // Every fiber's props and hook state, walked as values: the key is in none of them.
  const found = await findInReact(page, 'AIza-test-key')
  expect(found).toEqual([])
})

test('a page that fails to render offers Reload and Reset this chat - never a blank page', async ({
  page,
}) => {
  await mockGemini(
    page,
    script(
      () => ({ text: 'ok' }),
      () => 'A fine answer.',
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Hello')
  await expect(answer(page)).toHaveText('A fine answer.')
  await expect.poll(() => turnSaved(page)).toBe(true)
  // A saved chat whose content is not what the page expects (an old or damaged record).
  const [chat] = await savedChats(page)
  for (const m of chat!.messages) if (m.role === 'assistant') m.content = { broken: true }
  await putChats(page, [chat!])
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'Something went wrong on this screen.' }),
  ).toBeVisible()
  // Buttons of a button's height, and the three together, not shared out over the window.
  const reload = page.getByRole('button', { name: 'Reload' })
  await expect(reload).toBeVisible()
  const tall = await reload.evaluate((el) => el.getBoundingClientRect().height)
  expect(tall).toBeLessThan(60)
  const gap = await reload.evaluate(
    (el) =>
      el.getBoundingClientRect().top -
      el.closest('.crashed')!.querySelector('h1')!.getBoundingClientRect().bottom,
  )
  expect(gap).toBeLessThan(40)
  await page.getByRole('button', { name: 'Reset this chat' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
})

test('Settings: checking a key again updates the picks everywhere; storage persistence is asked once, after the first key', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { persistCalls: number }
    w.persistCalls = 0
    if (navigator.storage)
      navigator.storage.persist = async () => {
        w.persistCalls++
        return true
      }
  })
  const full = fixture('google-models.json') as { models: { name: string }[] }
  await mockGemini(page, undefined, {
    // From the second listing on, Carbon is gone from the key's models.
    models: (n) =>
      n < 2 ? full : { models: full.models.filter((m) => m.name !== 'models/gemini-4-carbon') },
  })
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Gemini 4 Carbon')
  expect(
    await page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls),
  ).toBe(1)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const row = page.locator('[data-provider="google"]')
  await row.getByRole('button', { name: 'Check the key' }).click()
  await expect(row.getByRole('status')).toBeVisible()
  await row.getByRole('button', { name: 'Models' }).click()
  // Version 4 before 3.x: the next of Smart's families is Argon, not 3.1 Pro.
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Gemini 4 Argon')
  expect(
    await page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls),
  ).toBe(1)
  // A second provider: persistence is not asked again.
  await mockAnthropic(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-ant-test')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls),
  ).toBe(1)
})

test('Delete everything on this device: keys, chats, models, settings and caches gone; the app starts over', async ({
  page,
}) => {
  await mockGemini(
    page,
    script(
      () => ({ text: 'ok' }),
      () => 'Kept until deleted.',
    ),
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Hello')
  await expect(answer(page)).toHaveText('Kept until deleted.')
  expect((await everythingStored(page)).length).toBeGreaterThan(3)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  // The confirmation offers a backup first; this test deletes.
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  const left = (await everythingStored(page)).filter(
    (row) => (!row.startsWith('storage ') || row.includes('agent-app:')) && !isFreshMark(row),
  )
  expect(left).toEqual([])
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0)
})

test('a second provider: the roles across both, each with its provider; the chat provider from Settings', async ({
  page,
}) => {
  await mockGemini(page)
  await mockAnthropic(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Google AI · Auto')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-ant-test')
  await page.getByRole('button', { name: 'Connect' }).click()
  // Two providers: Auto picks each role across both (on by default), and says from which.
  await expect(page.locator('.tier[data-tier="smart"] .tier__provider')).toHaveText('Google AI')
  await page.getByRole('switch', { name: 'Auto across providers' }).click()
  // Off: the chat provider's own three (Google stays it: it was first).
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Gemini 4 Carbon')
  // A role of the other provider, from its group of the list.
  await page
    .locator('.tier[data-tier="smart"]')
    .getByRole('combobox')
    .selectOption('anthropic|claude-opus-5-5')
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Claude Opus 5.5')
  await expect(page.locator('.tier[data-tier="smart"] .tier__provider')).toHaveText('Anthropic')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Anthropic, Google AI · Auto')
  // Which provider Auto picks from: Settings → Providers.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page
    .locator('[data-provider="anthropic"]')
    .getByRole('button', { name: 'Use for the chat' })
    .click()
  await expect(page.locator('[data-provider="anthropic"] .badge')).toHaveText('Answers in the chat')
  await page.getByRole('tab', { name: 'Models' }).click()
  const roles = page.locator('[data-roles]')
  await expect(roles.locator('[data-tier="smart"] .picks__model')).toHaveText('Claude Opus 5.5')
  await expect(roles.locator('[data-tier="smart"] .tier__provider')).toHaveText('Anthropic')
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  await expect(page.locator('[data-roles] [data-tier="smart"] .picks__model')).toHaveText(
    'Claude Opus 5.5',
  )
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Anthropic · Auto')
})

test('every screen fits 320 px with no sideways scroll', async ({ page }) => {
  await mockGemini(
    page,
    script(
      () => ({ text: 'ok' }),
      () => 'A short answer.',
    ),
  )
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('./')
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByRole('button', { name: /^Google AI/ }).click()
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByLabel('API key').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  expect(await sidewaysScroll(page)).toBe(0)
  await send(page, 'Hello')
  await expect(answer(page)).toHaveText('A short answer.')
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByRole('button', { name: 'Settings' }).click()
  expect(await sidewaysScroll(page)).toBe(0)
  // Every section of Settings, and each of its controls tall enough to touch.
  for (const tab of [
    'Models',
    'Images',
    'Tools',
    'Memory',
    'Skills',
    'MCP servers',
    'App and data',
    'Providers',
  ]) {
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.getByRole('tabpanel').locator('h2').first()).toBeVisible()
    expect(await sidewaysScroll(page), tab).toBe(0)
  }
  for (const box of await page
    .getByRole('tab')
    .evaluateAll((tabs) => tabs.map((el) => el.getBoundingClientRect().height)))
    expect(box).toBeGreaterThanOrEqual(40)
})

test('Settings: a key is replaced in place - one that is refused leaves the stored key', async ({
  page,
}) => {
  const gemini = await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const row = page.locator('[data-provider="google"]')
  const replace = async (key: string) => {
    await row.getByRole('button', { name: 'Replace the key' }).click()
    await expect(page.getByLabel('API key')).toHaveValue('')
    await page.getByLabel('API key').fill(key)
    await page.getByRole('button', { name: 'Connect' }).click()
  }
  // A refused one: said on its form, and the key before it still answers.
  await page.route('https://generativelanguage.googleapis.com/v1beta/models?*', (route) =>
    route.request().headers()['x-goog-api-key'] === 'AIza-wrong-key'
      ? route.fulfill({
          status: 401,
          headers: { 'access-control-allow-origin': '*' },
          json: { error: { code: 401, message: 'no', status: 'UNAUTHENTICATED' } },
        })
      : route.fallback(),
  )
  await replace('AIza-wrong-key')
  await expect(page.getByRole('alert')).toContainText('(401)')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await row.getByRole('button', { name: 'Check the key' }).click()
  await expect(row.getByRole('status')).toBeVisible()
  expect(gemini.listing.keys.at(-1)).toBe('AIza-test-key')
  // A good one takes its place, without the provider being removed.
  await replace('AIza-new-key')
  await expect(page.locator('.tier[data-tier="smart"]')).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await row.getByRole('button', { name: 'Check the key' }).click()
  await expect(row.getByRole('status')).toBeVisible()
  expect(gemini.listing.keys.at(-1)).toBe('AIza-new-key')
})
