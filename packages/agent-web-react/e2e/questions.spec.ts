import { expect, type BrowserContext, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'

/**
 * The model asks the person (the core's `ask_user`, the demo's "Let it ask you" - on by default):
 * the demo's real agent and real provider, `useAgent`'s queue as `onQuestion`, `<QuestionPrompt>`
 * in the chat - only Gemini's HTTP answers are scripted. The scripted executor calls `ask_user`
 * once, then answers with what the tool told it.
 *
 * What only a browser can check: a click, the keys, the field for one's own words, Skip, Stop,
 * the five minutes on the page's clock, a phone's width, another tab - and that what was typed is
 * nowhere on the page, in its storage or in IndexedDB once it was sent, but in the model's request.
 */

const ASK = {
  question: 'How should I make the picture?',
  options: [
    { label: 'Generate an image', description: 'Uses the image quota of your key' },
    { label: 'Draw it as SVG', description: 'A vector drawing, free' },
  ],
}

/** One step whose executor asks `args`, then reports the tool's result as its reply. */
const asking =
  (args: Record<string, unknown> = ASK) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Ask how to make it')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0
        ? { call: { name: 'ask_user', args } }
        : { text: 'Asked.' }
    }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    return { text: 'All done.' }
  }

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const card = (page: Page) =>
  page.locator(
    '.awr-question:not(.awr-question--remote):not([data-awr-ghost]):not([data-awr-ghost] *)',
  )
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

/** What the tool told the model, as the next executor call carried it. */
const toldModel = (calls: GeminiCall[]): string =>
  JSON.stringify(
    calls
      .filter((c) => c.stage === 'executor')
      .flatMap((c) => c.functionResponses)
      .filter((r) => r.name === 'ask_user'),
  )

/** Everything of the page a person's words could be left in: the document and the storages. */
const surfaceOf = (page: Page) =>
  page.evaluate(async () => {
    const fields = [...window.e2eDom.all('input, textarea, select')].map(
      (el) => (el as HTMLInputElement).value,
    )
    // Every record of every IndexedDB database of the origin, as text.
    const dumps: string[] = []
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(info.name as string)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      for (const store of [...db.objectStoreNames]) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const req = db.transaction(store, 'readonly').objectStore(store).getAll()
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        dumps.push(
          JSON.stringify(rows, (_key, value: unknown) =>
            value instanceof ArrayBuffer || ArrayBuffer.isView(value)
              ? new TextDecoder().decode(value as ArrayBuffer)
              : value,
          ),
        )
      }
      db.close()
    }
    return {
      page: [
        window.e2eDom.html(),
        window.e2eDom.text(),
        fields.join('\n'),
        JSON.stringify({ ...localStorage }),
        JSON.stringify({ ...sessionStorage }),
      ].join('\n'),
      stored: dumps.join('\n'),
    }
  })

test('a click on an option answers: the model is told the label, the card goes, the run finishes', async ({
  page,
}) => {
  const calls = await mockGemini(page, asking())
  await openWithKey(page)
  await send(page, 'Make me a picture of a fox')

  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  // The model is offered the tool; the card is the host's line, the question, a button per option.
  expect(calls.find((c) => c.stage === 'executor')?.tools).toContain('ask_user')
  await expect(q).toHaveAttribute('role', 'group')
  await expect(page.getByRole('group', { name: 'How should I make the picture?' })).toBeVisible()
  await expect(q.locator('.awr-question__lead')).toHaveText('The agent asks you')
  await expect(q.locator('.awr-question__label')).toHaveText([
    'Generate an image',
    'Draw it as SVG',
  ])
  await expect(q.locator('.awr-question__desc')).toHaveText([
    'Uses the image quota of your key',
    'A vector drawing, free',
  ])
  await expect(q.locator('.awr-question__expiry')).toContainText(
    /If you do not answer, the agent decides by itself in [45]:\d\d/,
  )
  await expect(q.getByRole('button', { name: 'Skip' })).toBeVisible()

  await q.getByRole('button', { name: /Draw it as SVG/ }).click()
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  await expect(q).toHaveCount(0)
  expect(toldModel(calls)).toContain('The user chose: \\"Draw it as SVG\\"')
  // Nothing was said about it going on without an answer.
  await expect(page.locator('.awr-question-outcome')).toHaveCount(0)
})

test('the keys: Tab through the options, Enter presses one; with several picks 1-6 toggle and Send sends', async ({
  page,
}) => {
  let multiple = false
  const calls = await mockGemini(page, (c) =>
    asking(
      multiple ? { ...ASK, multiple: true, options: [...ASK.options, { label: 'Both' }] } : ASK,
    )(c),
  )
  await openWithKey(page)
  await send(page, 'Make me a picture')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  // From the first option, Tab reaches the second; Enter presses it.
  await q.locator('.awr-question__option').first().focus()
  await page.keyboard.press('Tab')
  await expect(q.locator('.awr-question__option').nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  expect(toldModel(calls)).toContain('The user chose: \\"Draw it as SVG\\"')

  multiple = true
  await send(page, 'Another one')
  await expect(q).toBeVisible({ timeout: 30_000 })
  await expect(q.locator('.awr-question__hint')).toHaveText('Pick one or more, then Send.')
  const sendPicks = q.getByRole('button', { name: 'Send', exact: true })
  await expect(sendPicks).toBeDisabled()
  // Number keys, while the focus is in the card: 3 and 1 on, 3 off again, then 2.
  await q.locator('.awr-question__option').first().focus()
  for (const key of ['3', '1', '3', '2']) await page.keyboard.press(key)
  await expect(q.locator('.awr-question__option[aria-pressed="true"]')).toHaveCount(2)
  await expect(sendPicks).toBeEnabled()
  await sendPicks.focus()
  await page.keyboard.press('Enter')
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  // In the order offered.
  expect(toldModel(calls)).toContain(
    'The user chose: \\"Generate an image\\", \\"Draw it as SVG\\"',
  )
})

test('Other…: the person’s own words reach the model - and are nowhere else afterwards', async ({
  page,
}) => {
  const calls = await mockGemini(page, asking({ ...ASK, allowOther: true }))
  const logged: { type: string; text: string }[] = []
  page.on('console', (m) => logged.push({ type: m.type(), text: m.text() }))
  await openWithKey(page)
  await send(page, 'Make me a picture')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })

  const other = q.getByRole('button', { name: 'Other…' })
  await expect(other).toHaveAttribute('aria-expanded', 'false')
  await other.click()
  await expect(other).toHaveAttribute('aria-expanded', 'true')
  const field = q.getByLabel('Your answer')
  await expect(field).toBeFocused()
  const sendOwn = q.getByRole('button', { name: 'Send', exact: true })
  await expect(sendOwn).toBeDisabled()
  // Esc closes the field and gives the focus back; Other… opens it again.
  await page.keyboard.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(other).toBeFocused()
  await other.click()

  const SECRET = 'Zq-OWN-WORDS-5512 a watercolour fox'
  await q.getByLabel('Your answer').fill(SECRET)
  // Number keys type into the field, they do not pick.
  await q.getByLabel('Your answer').press('End')
  await page.keyboard.type(' 2')
  await page.keyboard.press('Enter')
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  await expect(q).toHaveCount(0)
  const typed = `${SECRET} 2`
  expect(toldModel(calls)).toContain(typed)

  // Not in the document (text, markup, fields), not in the transcript with its activity opened,
  // not in web storage, not in IndexedDB (the saved chats live there), not logged by this page -
  // the core's own debug log (the demo sets logLevel 'debug') prints every tool result raw.
  await page.locator('.awr-activity__summary').last().click()
  await expect(page.locator('.awr-tool__name').filter({ hasText: 'ask_user' })).toBeVisible()
  // The saved chat is written once the run has settled: wait for it to hold this turn's answer.
  await expect
    .poll(async () => (await surfaceOf(page)).stored.includes('All done.'), { timeout: 15_000 })
    .toBe(true)
  const surface = await surfaceOf(page)
  expect(surface.stored).toContain('Make me a picture')
  expect(surface.page.includes('OWN-WORDS'), 'the words are still on the page').toBe(false)
  expect(surface.stored.includes('OWN-WORDS'), 'the words were stored in IndexedDB').toBe(false)
  const ours = logged.filter((l) => !(l.type === 'debug' && l.text.startsWith('[agent-web]')))
  expect(
    ours.some((l) => l.text.includes('OWN-WORDS')),
    'the words were logged',
  ).toBe(false)
})

test('Skip: the model is told the person chose not to answer', async ({ page }) => {
  const calls = await mockGemini(page, asking())
  await openWithKey(page)
  await send(page, 'Make me a picture')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  await q.getByRole('button', { name: 'Skip' }).click()
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  expect(toldModel(calls)).toContain('The user chose not to answer.')
  await expect(page.locator('.awr-question-outcome')).toHaveCount(0)
})

test('the model’s text is text: markup in the question and the options shows as characters', async ({
  page,
}) => {
  await mockGemini(
    page,
    asking({
      question: '<b>Bold?</b> <img src=x onerror="document.title=1">',
      options: [{ label: '<script>window.__owned=1</script>' }, { label: '<i>two</i>' }],
    }),
  )
  await openWithKey(page)
  await send(page, 'Ask me')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  await expect(q.locator('.awr-question__text')).toHaveText(
    '<b>Bold?</b> <img src=x onerror="document.title=1">',
  )
  await expect(q.locator('.awr-question__label').first()).toHaveText(
    '<script>window.__owned=1</script>',
  )
  await expect(q.locator('b, img, script, i')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { __owned?: number }).__owned)).toBeUndefined()
  await q.getByRole('button', { name: 'Skip' }).click()
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
})

test('nobody answers: after five minutes (the page clock) the agent goes on, and the chat says so', async ({
  page,
}) => {
  await page.clock.install()
  // The model's next call is held: the card must go when the core stops waiting, not when the
  // run is over.
  let open!: () => void
  const held = new Promise<void>((r) => (open = r))
  const ask = asking()
  const calls = await mockGemini(page, (c) =>
    c.stage === 'executor' && c.functionResponses.length > 0
      ? { text: 'Asked.', waitFor: held }
      : ask(c),
  )
  await openWithKey(page)
  await send(page, 'Make me a picture')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  await expect(q.locator('.awr-question__expiry')).toContainText('decides by itself in')

  await page.clock.fastForward(301_000)

  await expect(q).toHaveCount(0)
  const outcome = page.locator('.awr-question-outcome')
  await expect(outcome).toHaveAttribute('data-reason', 'timeout')
  await expect(outcome).toContainText(
    'The agent went on without your answer: nobody answered in time.',
  )
  await expect(outcome).toContainText('How should I make the picture?')
  // Still running: the model has been told, and its answer is held.
  await expect(page.locator('.awr-sendbtn--stop')).toBeVisible()
  open()
  await expect(answer(page)).toHaveText('All done.', { timeout: 30_000 })
  expect(toldModel(calls)).toContain('The user did not answer in time.')
  await outcome.getByRole('button', { name: 'Dismiss' }).click()
  await expect(outcome).toHaveCount(0)
})

test('Stop while the question waits: the card goes at once, and nothing is said about an answer', async ({
  page,
}) => {
  const calls = await mockGemini(page, asking())
  await openWithKey(page)
  await send(page, 'Make me a picture')
  const q = card(page)
  await expect(q).toBeVisible({ timeout: 30_000 })
  await page.locator('.awr-sendbtn--stop').click()
  await expect(q).toHaveCount(0)
  await expect(page.locator('.awr-question-outcome')).toHaveCount(0)
  await expect(answer(page)).toHaveText('Stopped.')
  // The model was never handed an answer.
  expect(toldModel(calls)).toBe('[]')
})

for (const width of [390, 320]) {
  test(`a phone (${width} px): the card fits without sideways scroll, every target at least 40 px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await mockGemini(page, asking({ ...ASK, allowOther: true }))
    await openWithKey(page)
    await send(page, 'Make me a picture')
    const q = card(page)
    await expect(q).toBeVisible({ timeout: 30_000 })
    await q.getByRole('button', { name: 'Other…' }).click()
    await expect(q.getByLabel('Your answer')).toBeVisible()
    // The chat (and the card in it) does not scroll sideways. (The demo's own header - its tabs
    // and links - is wider than 320 px by a few pixels; that is the page's chrome, not the chat.)
    const chat = page.locator('.awr-chat')
    expect(await chat.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    expect(await q.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    if (width >= 390) {
      const sideways = await page.evaluate(() =>
        Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      )
      expect(sideways).toBe(0)
    }
    const box = await q.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    for (const target of await q.locator('button, input').all()) {
      const b = await target.boundingBox()
      expect(
        b!.height,
        await target.evaluate((el) => el.outerHTML.slice(0, 80)),
      ).toBeGreaterThanOrEqual(40)
      expect(b!.x + b!.width).toBeLessThanOrEqual(width)
    }
    // One option under the other on a phone.
    const [first, second] = await q.locator('.awr-question__option').all()
    expect((await second.boundingBox())!.y).toBeGreaterThan((await first.boundingBox())!.y)
  })
}

test('another tab: the question is shown there without buttons, and answered only where the agent runs', async ({
  context,
}: {
  context: BrowserContext
}) => {
  const script = (c: GeminiCall): GeminiReply =>
    c.user.includes('hello there') && !c.user.includes('picture')
      ? c.stage === 'planner'
        ? plan('Say hi')
        : { text: 'Hi.' }
      : asking()(c)
  const a = await context.newPage()
  const calls = await mockGemini(a, script)
  await openWithKey(a)
  await send(a, 'hello there')
  await expect(answer(a)).toHaveText('Hi.', { timeout: 30_000 })

  // B opens the same conversation (the latest chat) after A saved it.
  const b = await context.newPage()
  await mockGemini(b, script)
  await b.goto('/')
  await expect(answer(b)).toHaveText('Hi.')

  await send(a, 'now a picture')
  await expect(card(a)).toBeVisible({ timeout: 30_000 })
  // B: the question and its options, no button to answer it with; the note above the composer.
  const there = b.locator('.awr-question--remote')
  await expect(there).toBeVisible()
  await expect(there.locator('.awr-question__text')).toHaveText('How should I make the picture?')
  await expect(there).toContainText('Answered in the other tab, where the agent is running.')
  await expect(there.locator('button')).toHaveCount(0)
  await expect(b.locator('.awr-question__option')).toHaveCount(0)
  await expect(b.locator('.awr-tabnote')).toContainText('It waits for an answer in the other tab.')

  await card(a)
    .getByRole('button', { name: /Generate an image/ })
    .click()
  await expect(answer(a)).toHaveText('All done.', { timeout: 30_000 })
  await expect(there).toHaveCount(0)
  expect(toldModel(calls)).toContain('The user chose: \\"Generate an image\\"')
})
