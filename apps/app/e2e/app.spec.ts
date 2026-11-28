import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  fixture,
  mockAnthropic,
  mockCloudflare,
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
  await expect(tier('smart').locator('.tier__model')).toHaveText('Gemini 3.1 Pro Preview')
  await expect(tier('smart').locator('.tier__reason')).toContainText('newest Gemini Pro, a preview')
  await expect(tier('medium').locator('.tier__model')).toHaveText('Gemini 3.8 Flash')
  await expect(tier('cheap').locator('.tier__model')).toHaveText('Gemini 3.5 Flash Lite')
  await expect(tier('cheap').locator('.tier__reason')).toContainText('newest Gemini Flash-Lite')
  // Override one tier from the full list, and back.
  await tier('cheap').getByRole('combobox').selectOption('gemini-3.8-flash')
  await expect(tier('cheap').locator('.tier__reason')).toContainText('your choice')
  await expect(page.getByText('fewer than three suitable models')).toBeVisible()
  await tier('cheap').getByRole('combobox').selectOption('')
  await expect(tier('cheap').locator('.tier__model')).toHaveText('Gemini 3.5 Flash Lite')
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
  const found = await page.evaluate(async (key) => {
    const text = (v: unknown): string => {
      if (v instanceof ArrayBuffer) return new TextDecoder('latin1').decode(v)
      if (ArrayBuffer.isView(v)) return new TextDecoder('latin1').decode(v as Uint8Array)
      if (v instanceof CryptoKey) return `[CryptoKey extractable=${v.extractable}]`
      if (Array.isArray(v)) return v.map(text).join('|')
      if (v && typeof v === 'object')
        return Object.entries(v)
          .map(([k, x]) => `${k}=${text(x)}`)
          .join('|')
      return String(v)
    }
    const where: string[] = []
    const rows: string[] = []
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)!
        if (`${k}${store.getItem(k)}`.includes(key)) where.push(`web storage ${k}`)
      }
    }
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(name!)
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
      for (const storeName of Array.from(db.objectStoreNames)) {
        const [keys, values] = await Promise.all(
          (['getAllKeys', 'getAll'] as const).map(
            (op) =>
              new Promise<unknown[]>((ok, ko) => {
                const r = db.transaction(storeName).objectStore(storeName)[op]()
                r.onsuccess = () => ok(r.result as unknown[])
                r.onerror = () => ko(r.error)
              }),
          ),
        )
        values.forEach((row, i) => {
          const t = `${text(keys[i])} => ${text(row)}`
          rows.push(`${name}/${storeName}: ${t.slice(0, 80)}`)
          if (t.includes(key)) where.push(`indexeddb ${name}/${storeName}`)
        })
      }
      db.close()
    }
    for (const cache of await caches.keys()) {
      for (const req of await (await caches.open(cache)).keys())
        if (req.url.includes(key)) where.push(`cache ${req.url}`)
    }
    return { where, rows }
  }, KEY)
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
  expect(calls.find((c) => c.stage === 'planner')?.model).toBe('gemini-3.1-pro-preview')
  expect(calls.find((c) => c.stage === 'synthesizer')?.model).toBe('gemini-3.1-pro-preview')
  expect(calls.find((c) => c.stage === 'executor')?.model).toBe('gemini-3.8-flash')
  // The system instruction and the tools are there.
  const executor = calls.find((c) => c.stage === 'executor')!
  expect(executor.system).toContain('Answer in the language of the user')
  expect(executor.tools).toEqual(expect.arrayContaining(['run_js', 'run_sql', 'sql_tables']))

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
    c.model === 'gemini-3.1-pro-preview'
      ? {
          // Gemini's free tier and a Pro model: a quota whose limit is zero.
          error: {
            status: 429,
            status_word: 'RESOURCE_EXHAUSTED',
            message:
              'You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.1-pro\nPlease retry in 38.2s.',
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
  await expect(alert).toContainText(
    'Gemini 3.1 Pro Preview (Smart) is not available with this key.',
  )
  // One call per planner attempt (the core tries structured output, then its prompted
  // fallback): the SDK does not retry a refusal that would only come again (3 calls each).
  expect(calls.filter((c) => c.model === 'gemini-3.1-pro-preview')).toHaveLength(2)
  await alert.getByRole('button', { name: 'Choose another model' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  // Nothing was replaced or stored: Smart is still the automatic pick.
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText(
    'Gemini 3.1 Pro Preview',
  )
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
  await page.reload()
  await expect(answer(page)).toContainText('(401)')
  const stored = await everythingStored(page)
  expect(stored.some((row) => row.startsWith('agent-app-chats/'))).toBe(true)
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
  const found = await page.evaluate((key) => {
    const root = document.getElementById('root')!
    const prop = Object.keys(root).find((k) => k.startsWith('__reactContainer$'))!
    const seen = new WeakSet<object>()
    const hits: string[] = []
    let visited = 0
    const scan = (value: unknown, path: string, depth: number) => {
      if (visited++ > 2_000_000 || depth > 12) return
      if (typeof value === 'string') {
        if (value.includes(key)) hits.push(path)
        return
      }
      if (!value || typeof value !== 'object' || seen.has(value)) return
      seen.add(value)
      if (value instanceof Node || value instanceof Window) return
      for (const k of Object.keys(value)) {
        if (k === 'return' || k === '_owner' || k.startsWith('__react') || k === 'stateNode')
          continue
        let v: unknown
        try {
          v = (value as Record<string, unknown>)[k]
        } catch {
          continue
        }
        scan(v, `${path}.${k}`, depth + 1)
      }
    }
    const walk = (fiber: Record<string, unknown> | null) => {
      for (let f = fiber; f; f = f.sibling as Record<string, unknown> | null) {
        scan(f.memoizedProps, `${String((f.type as { name?: string })?.name ?? f.type)}.props`, 0)
        scan(f.memoizedState, `${String((f.type as { name?: string })?.name ?? f.type)}.state`, 0)
        walk(f.child as Record<string, unknown> | null)
      }
    }
    walk(
      (root as unknown as Record<string, Record<string, unknown>>)[prop].child as Record<
        string,
        unknown
      >,
    )
    return hits.slice(0, 5)
  }, 'AIza-test-key')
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
  // A saved chat whose content is not what the page expects (an old or damaged record).
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('agent-app-chats')
      r.onsuccess = () => ok(r.result)
    })
    const store = Array.from(db.objectStoreNames)[0]
    const rows = await new Promise<Record<string, unknown>[]>((ok) => {
      const r = db.transaction(store).objectStore(store).getAll()
      r.onsuccess = () => ok(r.result as Record<string, unknown>[])
    })
    const row = rows[0] as { messages: { role: string; content: unknown }[] }
    for (const m of row.messages) if (m.role === 'assistant') m.content = { broken: true }
    await new Promise((ok) => {
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).put(row)
      tx.oncomplete = ok
    })
    db.close()
  })
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'Something went wrong on this screen.' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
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
    // From the second listing on, the Pro preview is gone from the key's models.
    models: (n) =>
      n < 2
        ? full
        : { models: full.models.filter((m) => m.name !== 'models/gemini-3.1-pro-preview') },
  })
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText(
    'Gemini 3.1 Pro Preview',
  )
  expect(
    await page.evaluate(() => (window as unknown as { persistCalls: number }).persistCalls),
  ).toBe(1)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const row = page.locator('[data-provider="google"]')
  await row.getByRole('button', { name: 'Check the key' }).click()
  await expect(row.getByRole('status')).toBeVisible()
  await row.getByRole('button', { name: 'Models' }).click()
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Gemini 2.5 Pro')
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
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  const left = (await everythingStored(page)).filter(
    (row) => !row.startsWith('storage ') || row.includes('agent-app:'),
  )
  expect(left).toEqual([])
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0)
})

test('a second provider, and the chat switches operator from the composer', async ({ page }) => {
  await mockGemini(page)
  await mockAnthropic(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Google AI · Gemini 3.8 Flash')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill('sk-ant-test')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('Claude Opus 5.5')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  // Google stays the operator (it was first); switch from the composer's chip.
  await page.getByRole('button', { name: 'Google AI · Gemini 3.8 Flash' }).click()
  await page.getByRole('menuitemradio', { name: 'Anthropic' }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Anthropic · Claude Sonnet 5.5')
  await page.reload()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Anthropic · Claude Sonnet 5.5')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('[data-provider="anthropic"] .badge')).toHaveText('Answers in the chat')
})

test('Cloudflare: a gateway the browser cannot reach is said in words; a reachable one gets the built-in list, and says so', async ({
  page,
}) => {
  await mockCloudflare(page, 'blocked')
  await page.goto('./')
  await page.getByRole('button', { name: /^Cloudflare/ }).click()
  await page.getByLabel('Account ID').fill('0123456789abcdef0123456789abcdef')
  await page.getByLabel('API token').fill('cf-token')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('alert')).toHaveText(/Cloudflare did not answer the browser/)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  const seen = await mockCloudflare(page, 'ok')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('.tier[data-tier="smart"] .tier__model')).toHaveText('GLM-5.3')
  await expect(page.getByText('built-in list of Workers AI models')).toBeVisible()
  expect(seen[0]).toBe('POST /v1/0123456789abcdef0123456789abcdef/default/compat/chat/completions')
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
})
