import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'

/**
 * "Reading sites" with a list (`agent/egress.ts`): a public https site off it is asked about in
 * the chat. "Once" reads it once, "No" not at all, "Always" adds it to the list of Settings ->
 * Tools, marked as from a chat - without the agent being made again under the run that asked.
 * With "Any" there is no such question. `ASK_SHOTS=<dir>` writes the card in the chat and the
 * Tools tab, in Russian, on a computer and a phone.
 */

const OTHER = 'https://other.example.com/notes/today'
const PAGE = 'OTHER-PAGE-TEXT'
const DEFAULTS = 'from these sites without asking: en.wikipedia.org, api.github.com'
const LISTED = [/en\.wikipedia\.org/, /api\.github\.com/]

/**
 * The model reads `OTHER` in each run, then answers; `hold` keeps back what it says after the next
 * read - a file written then, when asked for.
 */
const reader = () => {
  const held: { wait?: Promise<unknown>; write?: boolean } = {}
  const script = (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Read the page')
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
    if (c.stage === 'synthesizer') return { text: 'Here you are.' }
    if (c.stage !== 'executor' || !c.tools.includes('web_fetch')) return { text: 'Hello.' }
    if (c.functionResponses.length === 0)
      return { call: { name: 'web_fetch', args: { url: OTHER } } }
    const wait = held.wait
    delete held.wait
    const after = wait ? { waitFor: wait } : {}
    if (held.write) {
      delete held.write
      return {
        call: { name: 'fs_write', args: { path: '/notes.md', content: 'Noted.' } },
        ...after,
      }
    }
    return { text: 'Done.', ...after }
  }
  const hold = (then: { write?: boolean } = {}) => {
    let release = () => {}
    held.wait = new Promise<void>((resolve) => (release = resolve))
    if (then.write) held.write = true
    return () => release()
  }
  return { script, hold }
}

const pages = async (page: Page) => {
  const read: string[] = []
  await page.context().route('https://other.example.com/**', (route) => {
    read.push(route.request().url())
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'text/plain',
      body: PAGE,
    })
  })
  return read
}

const start = async (page: Page) => {
  const model = reader()
  const read = await pages(page)
  const { calls } = await mockGemini(page, model.script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return { calls, read, hold: model.hold, script: model.script }
}

const ask = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answered = (page: Page) =>
  expect(page.locator('.awr-msg--assistant').last()).not.toHaveClass(/is-pending/, {
    timeout: 45_000,
  })

const card = (page: Page) => page.locator('.awr-approval--site[data-site="other.example.com"]')
const press = (page: Page, name: 'Once' | 'Always' | 'No') =>
  card(page).getByRole('button', { name, exact: true }).click()

const openTools = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Tools', exact: true }).click()
  await expect(page.getByTestId('webfetch-setting')).toBeVisible()
}
const back = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()
const sites = (page: Page) => page.getByTestId('webfetch-setting').getByRole('listitem')

/** What the model was told and answered about the fetches of the calls since `from`. */
const responses = (calls: GeminiCall[], from: number) =>
  calls
    .slice(from)
    .filter((c) => c.stage === 'executor')
    .flatMap((c) => c.functionResponses.map((r) => JSON.stringify(r.response)))
const systemOf = (calls: GeminiCall[], from: number) =>
  calls.slice(from).find((c) => c.stage === 'executor')!.system

test('a site off the list: "Once" reads it once, "No" not at all, and neither changes the list', async ({
  page,
}) => {
  const { calls, read } = await start(page)
  await ask(page, 'Read it.')
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText(OTHER)
  await expect(card(page)).toContainText('“Always” adds the site to the list in settings.')
  expect(systemOf(calls, 0)).toContain(DEFAULTS)
  expect(systemOf(calls, 0)).toContain('For another public https site the user is asked first')
  await press(page, 'Once')
  await answered(page)
  expect(read).toEqual([OTHER])
  expect(responses(calls, 0).at(-1)).toContain(PAGE)

  // The question comes in autopilot too, and a "No" reads nothing.
  await page.locator('.awr-mode').click()
  await page.getByRole('menuitemradio', { name: /^Auto/ }).click()
  await expect(page.locator('.awr-mode')).toHaveClass(/awr-mode--autopilot/)
  const from = calls.length
  await ask(page, 'Read it again.')
  await expect(card(page)).toBeVisible()
  await press(page, 'No')
  await answered(page)
  expect(read).toEqual([OTHER])
  expect(responses(calls, from).at(-1)).not.toContain(PAGE)
  await openTools(page)
  await expect(sites(page)).toHaveText(LISTED)
  await expect(page.getByTestId('webfetch-setting')).toContainText(
    'For a site that is not on the list, the assistant asks in the chat.',
  )
})

test('"Always": the site is on the list, marked; the run that asked is not rebuilt under; no question after, also after a reload', async ({
  page,
}) => {
  const { calls, read, hold, script } = await start(page)
  // Another tab, on Settings -> Tools: it follows the list.
  const other = await page.context().newPage()
  await mockGemini(other, script)
  await other.goto(page.url())
  await openTools(other)
  await expect(sites(other)).toHaveCount(2)

  const release = hold({ write: true })
  await ask(page, 'Read it.')
  await press(page, 'Always')
  await expect.poll(() => read.length).toBe(1)
  await expect(sites(other)).toHaveText([...LISTED, /other\.example\.com/])
  await expect(sites(other).nth(2)).toContainText('added from chat')
  // (Closed again: a second tab slows every click of the first one.)
  await other.close()

  // The answer still goes, with the agent that asked - not one made again under it: a word said
  // to it now reaches it, and so does a change of the chat's consent mode (the file it writes
  // next is not asked about).
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('And the date, please.')
  await box.press('Enter')
  await page.locator('.awr-mode').click()
  await page.getByRole('menuitemradio', { name: /^Auto/ }).click()
  await expect(page.locator('.awr-mode')).toHaveClass(/awr-mode--autopilot/)
  release()
  await answered(page)
  await expect(page.locator('.awr-approval').filter({ hasText: 'fs_write' })).toHaveCount(0)
  await expect.poll(() => calls.some((c) => c.raw.includes('And the date, please.'))).toBe(true)
  await expect(page.locator('.awr-msg--assistant').last()).toContainText('Here you are.')

  // Once no run goes, the next agent has the longer list - and asks nothing.
  let from = calls.length
  await expect(async () => {
    from = calls.length
    await ask(page, 'And again.')
    await answered(page)
    expect(systemOf(calls, from)).toContain(
      'from these sites without asking: en.wikipedia.org, api.github.com, other.example.com',
    )
  }).toPass({ timeout: 45_000 })
  await expect(card(page)).toHaveCount(0)

  await openTools(page)
  await expect(sites(page)).toHaveText([...LISTED, /other\.example\.com/])
  await expect(sites(page).nth(2)).toContainText('added from chat')
  await expect(sites(page).nth(0)).not.toContainText('added from chat')

  await page.reload()
  await openTools(page)
  await expect(sites(page).nth(2)).toContainText('added from chat')
  await back(page)
  from = calls.length
  const before = read.length
  await ask(page, 'After the reload.')
  await answered(page)
  expect(read).toHaveLength(before + 1)
  expect(responses(calls, from).at(-1)).toContain(PAGE)
  await expect(card(page)).toHaveCount(0)

  // Taken off by the person, it is asked about again; typed back, it is theirs, not the chat's.
  await openTools(page)
  await page.getByRole('button', { name: 'Remove other.example.com' }).click()
  await back(page)
  await ask(page, 'Once more.')
  await expect(card(page)).toBeVisible()
  await press(page, 'No')
  await answered(page)
  await openTools(page)
  const field = page.getByRole('textbox', { name: 'Site address' })
  await field.fill('other.example.com')
  await field.press('Enter')
  await expect(sites(page)).toHaveCount(3)
  await expect(page.getByText('added from chat')).toHaveCount(0)
})

test('a site "Always" saved and the person takes off while the run goes is asked about again', async ({
  page,
}) => {
  const { read, hold } = await start(page)
  const release = hold()
  await ask(page, 'Read it.')
  await press(page, 'Always')
  await expect.poll(() => read.length).toBe(1)
  await openTools(page)
  await page.getByRole('button', { name: 'Remove other.example.com' }).click()
  await expect(sites(page)).toHaveCount(2)
  await back(page)
  release()
  await answered(page)
  await ask(page, 'Read it again.')
  await expect(card(page)).toBeVisible()
  expect(read).toHaveLength(1)
})

test('a full list: the site is read, and the chat says it was not saved', async ({ page }) => {
  const { read } = await start(page)
  await openTools(page)
  const field = page.getByRole('textbox', { name: 'Site address' })
  await field.fill(`${'a'.repeat(450)}.example`)
  await field.press('Enter')
  await expect(sites(page)).toHaveCount(3)
  await back(page)
  await ask(page, 'Read it.')
  await press(page, 'Always')
  await answered(page)
  expect(read).toHaveLength(1)
  const note = page.getByTestId('site-not-saved')
  await expect(note).toContainText('The list of sites is full, so other.example.com was not saved.')
  await note.getByRole('button', { name: 'Dismiss' }).click()
  await expect(note).toHaveCount(0)
  await openTools(page)
  await expect(sites(page)).toHaveCount(3)
})

test('"Any": no question about a site; a request is asked as a change is, as before', async ({
  page,
}) => {
  const { calls, read } = await start(page)
  await openTools(page)
  await page.getByTestId('webfetch-setting').getByRole('radio', { name: 'Any' }).check()
  await expect(page.getByTestId('webfetch-setting')).not.toContainText('asks in the chat')
  await back(page)
  await ask(page, 'Read it.')
  const consent = page.locator('.awr-approval').filter({ hasText: 'other.example.com' })
  await expect(consent.getByRole('button', { name: 'Allow once' })).toBeVisible()
  await expect(page.locator('.awr-approval--site')).toHaveCount(0)
  expect(systemOf(calls, 0)).not.toContain('For another public https site')
  await consent.getByRole('button', { name: 'Deny' }).click()
  await answered(page)
  expect(read).toEqual([])
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the card fits and answers by touch; the marked row and the hint fit', async ({ page }) => {
    const { read } = await start(page)
    await ask(page, 'Read it.')
    await expect(card(page)).toBeVisible()
    for (const name of ['Once', 'Always', 'No']) {
      const box = await card(page).getByRole('button', { name, exact: true }).boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    expect(await sidewaysScroll(page)).toBe(0)
    await card(page).getByRole('button', { name: 'Always', exact: true }).tap()
    await answered(page)
    expect(read).toHaveLength(1)
    await openTools(page)
    await expect(sites(page).nth(2)).toContainText('added from chat')
    expect(await sidewaysScroll(page)).toBe(0)
  })
})

const SHOTS = process.env.ASK_SHOTS

test.describe('pictures, in Russian', () => {
  test.skip(!SHOTS, 'ASK_SHOTS=<dir>')
  test.use({ locale: 'ru-RU', deviceScaleFactor: 2 })

  for (const [name, viewport] of [
    ['desktop', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const)
    test(name, async ({ page }) => {
      mkdirSync(SHOTS!, { recursive: true })
      const shot = (file: string) =>
        page.screenshot({ path: join(SHOTS!, `web-${file}-${name}.png`) })
      await page.setViewportSize(viewport)
      const model = reader()
      await pages(page)
      await mockGemini(page, model.script)
      await page.goto('./')
      await page.getByRole('button', { name: /^Google AI/ }).click()
      await page.getByLabel('API-ключ').fill('AIza-test-key')
      await page.getByRole('button', { name: 'Подключить' }).click()
      await page.getByRole('button', { name: 'Начать разговор' }).click()
      await page.getByRole('textbox').last().fill('Прочитай заметки на other.example.com')
      await page.keyboard.press('Enter')
      const question = card(page)
      await expect(question).toBeVisible()
      await shot('card')
      await question.getByRole('button', { name: 'Всегда', exact: true }).click()
      await answered(page)
      await page.getByRole('button', { name: 'Настройки' }).click()
      await page.getByRole('tab', { name: 'Инструменты', exact: true }).click()
      const reading = page.getByTestId('webfetch-setting')
      await expect(reading).toContainText('добавлен из чата')
      await expect(reading).toContainText('Если нужен сайт не из списка, ассистент спросит в чате.')
      await reading.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await shot('tools')
    })
})
