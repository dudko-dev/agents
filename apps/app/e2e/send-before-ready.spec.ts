import type { Page, Route } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * A message sent while the app's agent is still being built is not lost: the composer remembers
 * it ("Sends when the assistant is ready"), keeps the text, and sends it once the agent is ready -
 * once. The build is held by the test: the core's `sandbox` module (run_js) is a chunk of its own
 * loaded while the agent is built, and the test answers its request only when it chooses. Only the
 * model is scripted.
 */

const script = (c: GeminiCall) =>
  c.stage === 'planner'
    ? plan('Answer')
    : c.stage === 'replanner'
      ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      : c.stage === 'executor'
        ? { text: 'Step done.' }
        : { text: 'The answer is four.' }

test('Enter before the agent is ready: remembered, then sent once it is ready', async ({
  page,
}) => {
  const gemini = await mockGemini(page, script)
  // Hold the first request of the core's sandbox chunk: the agent's build waits on it.
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => (release = resolve))
  let seen = 0
  await page.route(/\/assets\/sandbox-[\w-]+\.js$/, async (route: Route) => {
    seen++
    await held
    await route.continue()
  })

  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()
  await expect.poll(() => seen).toBeGreaterThan(0)
  await expect(page.locator('.awr-status--ready')).toHaveCount(0)

  await box.fill('What is two plus two?')
  await box.press('Enter')
  const notice = page.locator('.awr-notice', { hasText: 'Sends when the assistant is ready' })
  await expect(notice).toBeVisible()
  await expect(box).toHaveValue('What is two plus two?')
  await page.waitForTimeout(300)
  expect(gemini.calls).toHaveLength(0)

  release()
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(box).toHaveValue('')
  await expect(notice).toHaveCount(0)
  // One run: one plan for the one message, the user's words in it.
  const planners = gemini.calls.filter((c) => c.stage === 'planner')
  expect(planners).toHaveLength(1)
  expect(planners[0].user).toContain('What is two plus two?')
})

/**
 * The same while the MODELS are being made (their key decrypted, before the agent's build starts).
 * The test holds the decryption: `window.hold()` from a moment on, `window.release()`, or a
 * decryption that fails (`window.fail`).
 */
const gate = () => {
  const w = window as unknown as {
    held?: Promise<void>
    fail?: boolean
    hold: () => void
    release: () => void
    chatsHeld?: Promise<void>
    releaseChats: () => void
  }
  let open: () => void = () => undefined
  // Braces: an evaluate that returned the promise would wait for it.
  w.hold = () => {
    w.held = new Promise<void>((resolve) => (open = resolve))
  }
  w.release = () => open()
  const real = crypto.subtle.decrypt.bind(crypto.subtle)
  crypto.subtle.decrypt = async (...args: Parameters<typeof real>) => {
    await w.held
    if (w.fail) throw new Error('no key')
    return real(...args)
  }
  // A load after `test-hold` was noted holds both from its first moment: the decryption, and the
  // read of the saved chats (`releaseChats`).
  if (!sessionStorage.getItem('test-hold')) return
  w.hold()
  let openChats: () => void = () => undefined
  w.chatsHeld = new Promise<void>((resolve) => (openChats = resolve))
  w.releaseChats = () => openChats()
  const getAll = IDBObjectStore.prototype.getAll
  IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args) {
    const request = getAll.apply(this, args)
    if (this.name !== 'chats') return request
    let handler: ((this: IDBRequest, event: Event) => void) | null = null
    Object.defineProperty(request, 'onsuccess', {
      get: () => handler,
      set: (value) => (handler = value),
    })
    request.addEventListener('success', (event) => {
      void w.chatsHeld!.then(() => handler?.call(request, event))
    })
    return request
  }
}

const hold = (page: Page) => page.evaluate(() => (window as unknown as { hold(): void }).hold())
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { release(): void }).release())

const waiting = (page: Page) =>
  page.locator('.awr-notice', { hasText: 'Sends when the assistant is ready' })
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const planners = (gemini: { calls: GeminiCall[] }) =>
  gemini.calls.filter((c) => c.stage === 'planner')

/** Connected, into a chat whose models are being made and stay so until `release`. */
const startHeld = async (page: Page) => {
  await page.addInitScript(gate)
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await hold(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(message(page)).toBeVisible()
  await expect(page.locator('.awr-status--initializing')).toHaveCount(1)
  return gemini
}

test('Enter while the models are being made: one message, sent once they are', async ({ page }) => {
  const gemini = await startHeld(page)
  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await message(page).press('Enter')
  await expect(waiting(page)).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(gemini.calls).toHaveLength(0)

  await release(page)
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(message(page)).toHaveValue('')
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
  expect(planners(gemini)).toHaveLength(1)
})

test('text changed after the press is not sent without a new one', async ({ page }) => {
  const gemini = await startHeld(page)
  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await expect(waiting(page)).toBeVisible()
  await message(page).fill('What is two plus three?')
  await expect(waiting(page)).toHaveCount(0)

  await release(page)
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(gemini.calls).toHaveLength(0)
  await expect(message(page)).toHaveValue('What is two plus three?')

  await message(page).press('Enter')
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  expect(planners(gemini)).toHaveLength(1)
  expect(planners(gemini)[0].user).toContain('What is two plus three?')
})

test('a press does not follow the person into a new chat', async ({ page }) => {
  const gemini = await startHeld(page)
  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await expect(waiting(page)).toBeVisible()
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(waiting(page)).toHaveCount(0)

  await release(page)
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(gemini.calls).toHaveLength(0)
  await expect(page.locator('.awr-msg--user')).toHaveCount(0)
})

const releaseChats = (page: Page) =>
  page.evaluate(() => (window as unknown as { releaseChats(): void }).releaseChats())

// The page loaded again on a chat already begun: the press comes before the chat is read back.
for (const [where, byAddress] of [
  ['the app opened plain', false],
  ['the address of the chat', true],
] as const) {
  for (const [order, first, then, before] of [
    ['the chat before the models', releaseChats, release, undefined],
    ['the models before the chat', release, releaseChats, undefined],
    // A ready agent: only the chat still being read holds the send.
    ['pressed with the models ready', null, releaseChats, release],
  ] as const) {
    test(`an early Enter on a saved chat goes into it, once (${where}; ${order})`, async ({
      page,
    }) => {
      await page.addInitScript(gate)
      const gemini = await mockGemini(page, script)
      await page.goto('./')
      await connectGoogle(page)
      await page.getByRole('button', { name: 'Start chatting' }).click()
      await message(page).fill('What is two plus two?')
      await message(page).press('Enter')
      await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
      await expect(page).toHaveURL(/\/chat\//)
      const address = byAddress ? page.url() : './'

      await page.evaluate(() => sessionStorage.setItem('test-hold', 'yes'))
      await page.goto(address)
      if (before) {
        await before(page)
        await expect(page.locator('.awr-status--ready')).toHaveCount(1)
      }
      await message(page).fill('And what was that again?')
      await message(page).press('Enter')
      await expect(waiting(page)).toBeVisible()
      await first?.(page)
      await page.waitForTimeout(500)
      expect(planners(gemini)).toHaveLength(1)
      await then(page)

      await expect.poll(() => planners(gemini).length, { timeout: 30_000 }).toBe(2)
      await expect(page.locator('.awr-msg--user')).toHaveCount(2)
      await expect(page.locator('.awr-msg--user').first()).toContainText('What is two plus two?')
      await expect(page.locator('.awr-msg--user').last()).toContainText('And what was that again?')
      expect(planners(gemini)[1].user).toContain('What is two plus two?')
      await expect(message(page)).toHaveValue('')
      await page.waitForTimeout(500)
      expect(planners(gemini)).toHaveLength(2)
    })
  }
}

test('New chat while the saved chat is still being read takes the press back', async ({ page }) => {
  await page.addInitScript(gate)
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/\/chat\//)

  await page.evaluate(() => sessionStorage.setItem('test-hold', 'yes'))
  await page.reload()
  await message(page).fill('And what was that again?')
  await message(page).press('Enter')
  await expect(waiting(page)).toBeVisible()
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(waiting(page)).toHaveCount(0)
  await releaseChats(page)
  await release(page)
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(planners(gemini)).toHaveLength(1)
  await expect(message(page)).toHaveValue('And what was that again?')
})

test('Back while the saved chat is still being read takes the press back', async ({ page }) => {
  await page.addInitScript(gate)
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  for (const text of ['What is two plus two?', 'And two plus three?']) {
    await message(page).fill(text)
    await message(page).press('Enter')
    await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/chat\//)
    if (text !== 'What is two plus two?') break
    await page.getByRole('button', { name: 'New chat' }).click()
    await expect(page.locator('.awr-msg--user')).toHaveCount(0)
  }

  await page.evaluate(() => sessionStorage.setItem('test-hold', 'yes'))
  await page.reload()
  await message(page).fill('And what was that again?')
  await message(page).press('Enter')
  await expect(waiting(page)).toBeVisible()
  await page.goBack()
  await expect(waiting(page)).toHaveCount(0)
  await releaseChats(page)
  await release(page)
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(planners(gemini)).toHaveLength(2)
})

test('models that cannot be made: nothing is remembered, and it says so', async ({ page }) => {
  await page.addInitScript(gate)
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.evaluate(() => ((window as unknown as { fail: boolean }).fail = true))
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(message(page)).toBeVisible()
  await expect(page.locator('.awr-status--idle')).toHaveCount(1)

  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await expect(
    page.locator('.awr-notice', { hasText: 'Not sent: the assistant is not ready.' }),
  ).toBeVisible()
  await expect(waiting(page)).toHaveCount(0)
  await expect(message(page)).toHaveValue('What is two plus two?')
  await expect(page.locator('.awr-status--initializing')).toHaveCount(0)
  expect(gemini.calls).toHaveLength(0)
})

test('another model chosen during an answer: the answer goes on as running', async ({ page }) => {
  await page.addInitScript(gate)
  const gemini = await mockGemini(page, script)
  let answer: () => void = () => undefined
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.fallback()
  })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-status--ready')).toHaveCount(1)
  await message(page).fill('What is two plus two?')
  await message(page).press('Enter')
  await expect(page.locator('.awr-status--running')).toHaveCount(1)

  await hold(page)
  await page.locator('.awr-popwrap--model button').first().click()
  const models = page.getByRole('menuitemradio', { name: /^Gemini/ })
  await models.first().click()
  await page.waitForTimeout(500)
  await expect(page.locator('.awr-status--running')).toHaveCount(1)
  await expect(page.locator('.awr-status--initializing')).toHaveCount(0)
  // The box is not locked: what is typed now is said to the run.
  await expect(message(page)).toBeEditable()

  answer()
  await expect(page.getByText('The answer is four.')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.awr-status--initializing')).toHaveCount(1)
  await message(page).fill('And three?')
  await message(page).press('Enter')
  await expect(waiting(page)).toBeVisible()
  await release(page)
  await expect.poll(() => planners(gemini).length).toBe(2)
  await expect(message(page)).toHaveValue('')
})
