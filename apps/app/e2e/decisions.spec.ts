import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Locator, Page, Route } from '@playwright/test'
import { DEVICE_DECISION_MODEL, DEVICE_MODELS, modelFileUrl } from '../src/device-models/models.ts'
import { askAtPicker, expectChosen } from './picker.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { connectGoogle, mockGemini, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * The Decisions role in the BUILT app, each kind with a scripted endpoint: a cloud Decisions API
 * (Google's, `page.route`), a server of the person's read through logprobs (a real loopback
 * server), and the classifier on this device (stand-in bytes through the catalogue's seam, as the
 * other on-device specs). Picked in Settings → Models; a run then asks it the triage first (a
 * `decision` note in the activity, the planner not called when it says "direct"), falls back to the
 * model when it is unsure, and the usage counts the calls. `DECISION_RENDERS=<dir>` writes the
 * renders (1280 and 390): the role in Settings, the device's consent, a run's decision.
 */

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
  },
  serviceWorkers: 'block',
  locale: 'en-US',
  ...(process.env.DECISION_RENDERS ? { deviceScaleFactor: 2 } : {}),
})

const RENDERS = process.env.DECISION_RENDERS

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const openModels = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()
const activity = async (page: Page) => {
  const a = page.locator('.awr-msg--assistant').last().locator('details.awr-activity')
  if ((await a.getAttribute('open')) === null) await a.locator('.awr-activity__summary').click()
  return a
}

const render = async (page: Page, name: string, testId: string | Locator) => {
  if (!RENDERS) return
  mkdirSync(RENDERS, { recursive: true })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await (
      typeof testId === 'string' ? page.getByTestId(testId).first() : testId
    ).scrollIntoViewIfNeeded()
    expect(await sidewaysScroll(page), `${name} at ${width}px`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(RENDERS, `decision-${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

/** A Gemini answer to the one question the cores ask (its key is `decision`). */
const geminiDecision = (probabilities: Record<string, number>) => {
  const [choice, confidence] = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]!
  return {
    answers: { decision: { type: 'choice', choice, probabilities, confidence } },
    usage: { total_input_tokens: 120, total_output_tokens: 0, total_tokens: 120 },
  }
}

const isTriage = (system: string) => system.includes('Triage')
const TRIAGE_PLAN = JSON.stringify({ route: 'plan', reason: 'Several steps.' })

test('a cloud decision model (Google): picked in Settings, it answers the triage; unsure, the model does', async ({
  page,
}) => {
  const decisions: { key: string; body: string }[] = []
  let sure = true
  const calls = await mockGemini(page, (c: GeminiCall) =>
    isTriage(c.system)
      ? { text: TRIAGE_PLAN }
      : c.stage === 'planner'
        ? { text: JSON.stringify({ thought: 'On it.', steps: [{ description: 'Answer' }] }) }
        : c.stage === 'replanner'
          ? { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
          : { text: 'Hello! How can I help?' },
  )
  // Later routes win: the Decisions API's path, before the mock's catch-all.
  await page.route('https://generativelanguage.googleapis.com/v1beta/decisions', (route: Route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST',
        },
      })
    decisions.push({ key: req.headers()['x-goog-api-key'] ?? '', body: req.postData() ?? '' })
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify(
        geminiDecision(sure ? { direct: 0.96, plan: 0.04 } : { direct: 0.55, plan: 0.45 }),
      ),
    })
  })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openModels(page)
  const role = page.getByTestId('decision-role')
  await expect(role).toContainText('Decisions')
  await expect(page.getByTestId('decision-provider')).toHaveValue('')
  await render(page, 'settings-off', 'decision-role')
  await page.getByTestId('decision-provider').selectOption('google')
  await expect(page.getByTestId('decision-model')).toHaveValue('google/gemini-decision-1')
  await expect(role).toContainText('goes to Google')
  await render(page, 'settings', 'decision-role')
  await backToChat(page)

  // Sure: "direct" - one step, no planner call.
  const before = calls.calls.length
  await send(page, 'Hi there')
  await expect(answer(page)).toContainText('Hello!')
  expect(decisions.length).toBe(1)
  expect(decisions[0]!.key).toBe('AIza-test-key')
  expect(decisions[0]!.body).toContain('Hi there')
  const asked = calls.calls.slice(before)
  expect(asked.some((c) => c.stage === 'planner')).toBe(false)
  expect(asked.some((c) => isTriage(c.system))).toBe(false)
  await expect(await activity(page)).toContainText('decision model: direct')
  await render(page, 'run', page.locator('.awr-msg--assistant').last())

  // Unsure: the triage is the model's, and it plans.
  sure = false
  const mid = calls.calls.length
  await send(page, 'Plan my week and book the gym')
  await expect(answer(page)).toContainText('Hello!')
  const then = calls.calls.slice(mid)
  expect(then.some((c) => isTriage(c.system))).toBe(true)
  expect(then.some((c) => c.stage === 'planner')).toBe(true)
  await expect(await activity(page)).toContainText('decision model fell back: low confidence')
})

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

const logprobs = (letters: [string, number][]) => ({
  id: 'chatcmpl-decision',
  object: 'chat.completion',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: letters[0]![0] },
      finish_reason: 'length',
      logprobs: {
        content: [
          {
            token: letters[0]![0],
            logprob: Math.log(letters[0]![1]),
            top_logprobs: letters.map(([token, p]) => ({ token, logprob: Math.log(p) })),
          },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 80, completion_tokens: 1, total_tokens: 81 },
})

test('your own server as the decision model: a lettered question read through logprobs; one without them is said and not used', async ({
  page,
  baseURL,
}) => {
  let withLogprobs = true
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({
    cors: appOrigin,
    models: ['decider-small', 'chat-big'],
    script: (c: LocalLlmCall) =>
      isTriage(c.system)
        ? 'plan'
        : c.stage === 'planner'
          ? JSON.stringify({ reply: 'On it.', plan: ['Answer'], skills: [] })
          : c.stage === 'executor'
            ? JSON.stringify({ reply: 'Hello from your server.', actions: [] })
            : c.stage === 'replanner'
              ? JSON.stringify({ decision: 'finish', reason: 'ok' })
              : 'Hello from your server.',
    respond: (c) =>
      c.system.includes('multiple-choice')
        ? withLogprobs
          ? {
              status: 200,
              body: logprobs([
                ['A', 0.97],
                ['B', 0.03],
              ]),
            }
          : {
              status: 200,
              body: {
                choices: [{ index: 0, message: { role: 'assistant', content: 'A' } }],
              },
            }
        : undefined,
  })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openModels(page)
  await page.getByTestId('decision-provider').selectOption({ index: 1 })
  await page.getByTestId('decision-model').selectOption({ label: 'decider-small' })
  await expect(page.getByTestId('decision-role')).toContainText('token probabilities')
  await backToChat(page)

  await send(page, 'Hello')
  await expect(answer(page)).toContainText('Hello from your server.')
  const asked = server.calls.filter((c) => c.system.includes('multiple-choice'))
  expect(asked.length).toBe(1)
  expect(asked[0]!.model).toBe('decider-small')
  expect(asked[0]!.maxTokens).toBe(1)
  expect(server.calls.some((c) => c.stage === 'planner')).toBe(false)
  await expect(await activity(page)).toContainText('decision model: direct')

  // A server that returns no logprobs: said once, not asked again; the model triages.
  withLogprobs = false
  await send(page, 'Hello again')
  await expect(answer(page)).toContainText('Hello from your server.')
  await expect(await activity(page)).toContainText('decision model fell back')
  const n = server.calls.filter((c) => c.system.includes('multiple-choice')).length
  await send(page, 'And once more')
  await expect(answer(page)).toContainText('Hello from your server.')
  expect(server.calls.filter((c) => c.system.includes('multiple-choice')).length).toBe(n)
})

// ── on this device: stand-in bytes through the catalogue's seam ─────────────

const ID = DEVICE_DECISION_MODEL
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const stub = (path: string) => new TextEncoder().encode(`stand-in for ${path}`)

const stubCatalogue = async (context: BrowserContext) => {
  const swaps = DEVICE_MODELS[ID].files.map((f) => ({
    from: new RegExp(`bytes:(?:0x[0-9a-f]+|\\d+(?:e\\d+)?),sha256:([\`'"])${f.sha256}\\1`, 'g'),
    bytes: stub(f.path).byteLength,
    hash: sha256(stub(f.path)),
  }))
  await context.route(/\/app\/assets\/[^/?#]+\.js$/, async (route) => {
    try {
      const res = await route.fetch()
      let text = await res.text()
      for (const s of swaps)
        text = text.replace(s.from, (_m, q: string) => `bytes:${s.bytes},sha256:${q}${s.hash}${q}`)
      await route.fulfill({ response: res, body: text })
    } catch {
      /* the page went away meanwhile */
    }
  })
}

const hub = async (context: BrowserContext) => {
  const files = new Map(
    DEVICE_MODELS[ID].files.map((f) => [modelFileUrl(ID, f.path), stub(f.path)] as const),
  )
  const requests: string[] = []
  await context.route(/^https:\/\/([\w-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = route.request().url()
    requests.push(url)
    const body = files.get(url)
    try {
      await route.fulfill(
        body
          ? {
              status: 200,
              body: Buffer.from(body),
              headers: { 'access-control-allow-origin': '*' },
            }
          : { status: 404, body: 'not here' },
      )
    } catch {
      /* the page went away meanwhile */
    }
  })
  return requests
}

test('on this device: picked before it is here, its consent downloads it and only then is it the role; Cancel keeps the choice', async ({
  page,
  context,
}) => {
  await stubCatalogue(context)
  const requests = await hub(context)
  await mockGemini(page, (c) =>
    isTriage(c.system)
      ? { text: TRIAGE_PLAN }
      : c.stage === 'planner'
        ? { text: JSON.stringify({ thought: 'On it.', steps: [{ description: 'Answer' }] }) }
        : c.stage === 'replanner'
          ? { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
          : { text: 'Hello!' },
  )
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openModels(page)
  // "On this device" is a provider of the picker; its model's state on its row.
  await page.getByTestId('decision-provider').selectOption('device')
  const model = page.getByTestId('decision-device-model')
  await expect(model.locator(`option[value="${ID}"]`)).toContainText('mDeBERTa-v3 XNLI · Download')
  await expect(model).toHaveValue('')

  // Picked: its consent at the picker, nothing fetched; Cancel keeps the role as it was (off).
  const first = await askAtPicker(page, 'decision', ID)
  await expect(first.getByTestId('device-consent')).toBeVisible()
  await first.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('decision-pending')).toHaveCount(0)
  await expect(model).toHaveValue('')
  expect(requests).toEqual([])

  // Picked again, the download confirmed: then, and only then, the role.
  const card = await askAtPicker(page, 'decision', ID)
  await expect(card.getByTestId('device-consent')).toContainText('huggingface.co')
  await render(page, 'consent', 'decision-role')
  expect(requests).toEqual([])
  await card.getByTestId('device-consent-ok').click()
  await expectChosen(page, 'decision', ID, 30_000)
  await expect(page.getByTestId('decision-role')).toContainText('nothing is sent')
  expect(requests.length).toBe(DEVICE_MODELS[ID].files.length)

  // A run: the stand-in bytes are no model - the question fails and the model triages.
  await backToChat(page)
  await send(page, 'Hi')
  await expect(answer(page)).toContainText('Hello!')
  await expect(await activity(page)).toContainText('decision model fell back')
})
