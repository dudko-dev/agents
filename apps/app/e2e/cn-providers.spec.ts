import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  DEEPSEEK_API,
  KIMI_API,
  QWEN_API,
  fixture,
  mockChatApi,
  plan,
  sidewaysScroll,
  type ChatReply,
} from './providers.ts'
import { turnSaved } from './saved.ts'

/**
 * DeepSeek, Qwen (Alibaba Cloud Model Studio) and Kimi (Moonshot AI) in a real page: the real
 * agent and each provider's real SDK, with only the HTTP answers scripted (`mockChatApi`). No
 * test reaches a real API.
 */

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const tier = (page: Page, name: string) => page.locator(`.tier[data-tier="${name}"] .tier__model`)

const planned = (): ChatReply => plan('Work it out') as ChatReply

const connectFromStart = async (page: Page, name: RegExp, key: string, region?: string) => {
  await page.getByRole('button', { name }).click()
  await page.getByLabel('API key').fill(key)
  if (region) await page.getByLabel('Region').selectOption({ label: region })
  await page.getByRole('button', { name: 'Connect' }).click()
}

const connectInSettings = async (page: Page, id: string, key: string, region?: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator(`[data-provider="${id}"]`).getByRole('button', { name: 'Connect' }).click()
  await page.getByLabel('API key').fill(key)
  if (region) await page.getByLabel('Region').selectOption({ label: region })
  await page.getByRole('button', { name: 'Connect' }).click()
}

/** Every stored row, key and Web Storage entry as text (bytes as latin1: a key stored raw would show). */
const everythingAtRest = (page: Page) =>
  page.evaluate(async () => {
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
    const out: string[] = []
    for (const store of [localStorage, sessionStorage])
      for (let i = 0; i < store.length; i++)
        out.push(`web storage ${store.key(i)}=${store.getItem(store.key(i)!)}`)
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
        values.forEach((row, i) =>
          out.push(`${name}/${storeName}: ${text(keys[i])} => ${text(row)}`),
        )
      }
      db.close()
    }
    for (const cache of await caches.keys())
      for (const req of await (await caches.open(cache)).keys()) out.push(`cache ${req.url}`)
    return out
  })

test('the start screen: nine providers in order, tidy at 1280, 390 and 320 px', async ({
  page,
}) => {
  await page.goto('./')
  await expect(page.locator('.provider__name')).toHaveText([
    'Google AI',
    'Anthropic',
    'OpenAI',
    'OpenRouter',
    'DeepSeek',
    'Qwen',
    'Kimi',
    'Your server (OpenAI-compatible)',
    'Chat on this device',
  ])
  for (const [width, columns] of [
    [1280, 2],
    [390, 1],
    [320, 1],
  ] as const) {
    await page.setViewportSize({ width, height: 800 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
    const boxes = await page.locator('.providers > li').evaluateAll((items) =>
      items.map((li) => {
        const { left, right } = li.getBoundingClientRect()
        return { left: Math.round(left), right: Math.round(right) }
      }),
    )
    const lefts = new Set(boxes.map((b) => b.left))
    const rights = new Set(boxes.map((b) => b.right))
    expect(lefts.size, `${width}px`).toBe(columns)
    // Nine cards in two columns: four full rows, and the ninth takes its whole row, edge to edge
    // (`app.css`) - never a card beside an empty cell.
    const last = boxes[boxes.length - 1]
    expect(last.right, `${width}px`).toBe(Math.max(...rights))
    if (boxes.length % 2 === 1 || columns === 1)
      expect(last.left, `${width}px`).toBe(Math.min(...lefts))
    else expect(last.left, `${width}px`).toBe(Math.max(...lefts))
  }
  await page.getByRole('button', { name: /^Qwen/ }).click()
  await expect(page.getByLabel('Region')).toHaveValue('intl')
  await expect(page.getByLabel('Region').locator('option')).toHaveText([
    'International (Singapore)',
    'China (Beijing)',
  ])
  expect(await sidewaysScroll(page)).toBe(0)
})

test('DeepSeek: a key, the tiers from its listing, a chat run with a tool call - all to api.deepseek.com', async ({
  page,
}) => {
  const { calls, requests } = await mockChatApi(
    page,
    DEEPSEEK_API,
    fixture('deepseek-models.json'),
    (c) =>
      c.stage === 'planner'
        ? planned()
        : c.stage === 'executor'
          ? c.toolResults.length === 0
            ? {
                call: {
                  name: 'run_js',
                  args: { code: '[12.4, 7.15, 3.99].reduce((a, b) => a + b, 0).toFixed(2)' },
                },
              }
            : { text: 'Computed.' }
          : { text: `The total is ${/"result":"([\d.]+)"/.exec(c.user)?.[1] ?? 'unknown'}.` },
  )
  await page.goto('./')
  await connectFromStart(page, /^DeepSeek/, 'sk-deepseek-test-key')
  await expect(tier(page, 'smart')).toHaveText('DeepSeek-V4-Pro')
  await expect(tier(page, 'medium')).toHaveText('DeepSeek-V4.1-Flash')
  await expect(tier(page, 'cheap')).toHaveText('DeepSeek-V4.1-Flash')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Add 12.40, 7.15 and 3.99')
  const card = page.locator('.awr-approval').first()
  await expect(card).toContainText('run_js')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('The total is 23.54.')
  // The smart model plans and answers, the balanced one does the step; the tool's result went back.
  expect(calls.find((c) => c.stage === 'planner')?.model).toBe('deepseek-v4-pro')
  expect(calls.find((c) => c.stage === 'synthesizer')?.model).toBe('deepseek-v4-pro')
  const steps = calls.filter((c) => c.stage === 'executor')
  expect(steps.map((c) => c.model)).toEqual(['deepseek-flash', 'deepseek-flash'])
  expect(steps[0].tools).toEqual(expect.arrayContaining(['run_js', 'run_sql']))
  expect(steps[1].toolResults.join(' ')).toContain('23.54')
  // The key: in the Authorization header of every request, and nowhere in a URL.
  expect(requests.length).toBeGreaterThan(3)
  for (const r of requests) {
    expect(new URL(r.url).origin).toBe('https://api.deepseek.com')
    expect(r.authorization).toBe('Bearer sk-deepseek-test-key')
    expect(r.url).not.toContain('sk-deepseek-test-key')
  }
})

test('Qwen and Kimi: the region is where the key goes - and only there; the tiers from each listing', async ({
  page,
}) => {
  const qwenIntl = await mockChatApi(page, QWEN_API.intl, fixture('qwen-models.json'))
  const qwenCn = await mockChatApi(page, QWEN_API.cn, fixture('qwen-models.json'))
  const kimiIntl = await mockChatApi(page, KIMI_API.intl, fixture('kimi-models.json'))
  const kimiCn = await mockChatApi(page, KIMI_API.cn, fixture('kimi-models.json'), (c) =>
    c.stage === 'planner' ? planned() : { text: 'Paris is the capital of France.' },
  )
  await page.goto('./')
  await connectFromStart(page, /^Qwen/, 'sk-qwen-test-key', 'China (Beijing)')
  await expect(tier(page, 'smart')).toHaveText('qwen4-max')
  await expect(tier(page, 'medium')).toHaveText('qwen3.7-plus')
  await expect(tier(page, 'cheap')).toHaveText('qwen3.8-flash')
  expect(qwenCn.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    'GET https://dashscope.aliyuncs.com/compatible-mode/v1/models',
  ])
  expect(qwenCn.requests[0].authorization).toBe('Bearer sk-qwen-test-key')
  expect(qwenIntl.requests).toEqual([])

  await page.getByRole('button', { name: 'Start chatting' }).click()
  await connectInSettings(page, 'kimi', 'sk-kimi-test-key', 'China')
  await expect(tier(page, 'smart')).toHaveText('kimi-k3.1-pro')
  await expect(tier(page, 'medium')).toHaveText('kimi-k3')
  expect(kimiCn.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    'GET https://api.moonshot.cn/v1/models',
  ])
  expect(kimiIntl.requests).toEqual([])

  // A chat through Kimi's China platform: every call goes to api.moonshot.cn with its key. Kimi
  // answers in the chat (Settings → Providers), with its own three (Auto, not across providers).
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page
    .locator('[data-provider="kimi"]')
    .getByRole('button', { name: 'Use for the chat' })
    .click()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await page.getByRole('button', { name: 'Auto across providers' }).click()
  await page.getByRole('menuitemradio', { name: /^Auto(?! across)/ }).click()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Kimi · Auto')
  await send(page, 'What is the capital of France?')
  await expect(answer(page)).toHaveText('Paris is the capital of France.')
  expect(kimiCn.calls.find((c) => c.stage === 'planner')?.model).toBe('kimi-k3.1-pro')
  expect(kimiCn.calls.find((c) => c.stage === 'executor')?.model).toBe('kimi-k3')
  for (const c of kimiCn.calls) {
    expect(c.host).toBe('api.moonshot.cn')
    expect(c.authorization).toBe('Bearer sk-kimi-test-key')
  }
  expect(kimiIntl.requests).toEqual([])
  expect(qwenIntl.requests).toEqual([])
  expect(qwenCn.calls).toEqual([])

  // The keys at rest: ciphertext in the vault only; the regions beside them are not secrets.
  const stored = await everythingAtRest(page)
  expect(stored.some((r) => r.includes('[CryptoKey extractable=false]'))).toBe(true)
  expect(stored.some((r) => r.includes('app:qwen'))).toBe(true)
  expect(stored.some((r) => r.includes('app:kimi'))).toBe(true)
  for (const row of stored) {
    expect(row).not.toContain('sk-qwen-test-key')
    expect(row).not.toContain('sk-kimi-test-key')
  }
})

test('Qwen: the international region is the default host', async ({ page }) => {
  const intl = await mockChatApi(page, QWEN_API.intl, fixture('qwen-models.json'))
  const cn = await mockChatApi(page, QWEN_API.cn, fixture('qwen-models.json'))
  await page.goto('./')
  await connectFromStart(page, /^Qwen/, 'sk-qwen-test-key')
  await expect(tier(page, 'smart')).toHaveText('qwen4-max')
  expect(intl.requests.map((r) => r.url)).toEqual([
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models',
  ])
  expect(cn.requests).toEqual([])
})

test('DeepSeek: an empty balance (402 "Insufficient Balance") is said in words; the provider’s text and the key are neither shown nor saved', async ({
  page,
}) => {
  const { calls } = await mockChatApi(page, DEEPSEEK_API, fixture('deepseek-models.json'), () => ({
    error: {
      status: 402,
      body: {
        error: {
          message: 'Insufficient Balance for sk-deepseek-test-key',
          type: 'unknown_error',
          param: null,
          code: 'invalid_request_error',
        },
      },
    },
  }))
  await page.goto('./')
  await connectFromStart(page, /^DeepSeek/, 'sk-deepseek-test-key')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Plan my week')
  await expect(answer(page)).toHaveText(
    'The provider refused: the balance of the account is used up (402). Top it up with the provider and try again.',
  )
  await expect(page.getByText('Insufficient Balance')).toHaveCount(0)
  // The run ended at the planner (its two attempts): nothing went on to a step.
  expect(calls.every((c) => c.stage === 'planner')).toBe(true)
  expect(calls.length).toBeLessThanOrEqual(2)
  // The refusal shows before it is saved (MAINTAINERS.md, "A reload right after an answer").
  await expect.poll(() => turnSaved(page)).toBe(true)
  await page.reload()
  await expect(answer(page)).toContainText('(402)')
  for (const row of await everythingAtRest(page)) {
    expect(row).not.toContain('sk-deepseek-test-key')
    expect(row).not.toContain('Insufficient Balance')
  }
})
