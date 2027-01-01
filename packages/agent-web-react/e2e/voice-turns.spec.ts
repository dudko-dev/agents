import type { Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { defaultLabels } from '../dist/index.js'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// Voice turn by turn (`<AgentChat voiceTurns={useVoiceTurns(...)}>`) on the real engine, detector
// and recorder: the phrases, their words and the model are scripted (fixtures/voice-turns-page.ts).

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
test.use({
  viewport: { width: 390, height: 844 },
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--autoplay-policy=no-user-gesture-required'],
  },
})

let server: IPageServer
test.beforeAll(async () => {
  server = await startPageServer('voice-turns-page.ts')
})
test.afterAll(() => server?.close())

const L = defaultLabels
const button = (page: Page) => page.getByRole('button', { name: L.turns.title, exact: true })
const title = (page: Page) => page.locator('.awr-face__head b')
const box = (page: Page) => page.getByRole('textbox', { name: L.message })
const say = (page: Page, words: string, ms?: number) =>
  page.evaluate(([w, long]) => window.voiceTurns.say(w, long), [words, ms] as const)
const spoken = (page: Page) => page.evaluate(() => window.voiceTurns.spoken())
const messages = (page: Page) => page.evaluate(() => window.voiceTurns.messages())
const live = (page: Page) => page.evaluate(() => window.voiceTurns.live())
const height = async (page: Page) =>
  Math.round((await page.locator('.awr-composer2').boundingBox())!.height)

const open = async (page: Page, query = '') => {
  await page.goto(server.url + query)
  await page.waitForFunction(() => Boolean(window.voiceTurns))
  await expect(button(page)).toBeEnabled()
}

/** Switch on through the dialog of a chat's first time; the microphone listens. */
const turnOn = async (page: Page) => {
  await button(page).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(L.turns.engines('Scripted', 'Scripted'))
  // A button that has just appeared takes no press (SettledButton).
  await page.waitForTimeout(800)
  await dialog.getByRole('button', { name: L.voice.begin, exact: true }).click()
  await expect(title(page)).toHaveText(L.voice.listening)
  // The detector learns the room's quiet first.
  await page.waitForTimeout(700)
}

test('a phrase goes as a message after the countdown, the answer is read, the person’s words stop it, and it is finished from there', async ({
  page,
}) => {
  await open(page, '?bargeIn=confirmed')
  await turnOn(page)
  const listening = await height(page)
  expect(await live(page)).toBeGreaterThan(0)

  await page.evaluate(() => window.voiceTurns.hold())
  await say(page, 'plan my trip')
  await expect(title(page)).toHaveText(/^Sending in [12] s$/)
  await expect(page.locator('.awr-face__words')).toHaveText('plan my trip')
  await expect(page.getByRole('button', { name: L.turns.sendNow })).toBeVisible()
  expect(await height(page), 'counting down').toBe(listening)

  await expect(title(page)).toHaveText(L.turns.working)
  expect(await height(page), 'working').toBe(listening)
  expect(await messages(page)).toMatchObject([
    { role: 'user', content: 'plan my trip', byVoice: true },
    { role: 'assistant' },
  ])
  await page.evaluate(() => window.voiceTurns.release())

  await expect(title(page)).toHaveText(L.turns.reading)
  expect(await height(page), 'reading').toBe(listening)
  await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0)
  expect((await spoken(page))[0]).toContain('Here is the plan')
  // Into the second sentence: then the person speaks.
  await page.waitForTimeout(2500)
  await say(page, 'wait')
  await expect(title(page)).toHaveText(L.voice.listening)
  await expect(page.locator('.awr-readmark')).toHaveText(L.turns.readUpToHere)
  await expect(page.locator('.awr-unread')).toContainText('check the weather')
  const finish = page.getByRole('button', { name: L.turns.finishReading })
  await expect(finish).toBeVisible()
  await page.waitForTimeout(2600)
  expect((await messages(page)).length, '"wait" is not a message').toBe(2)

  const before = (await spoken(page)).length
  await say(page, 'finish reading')
  await expect(title(page)).toHaveText(L.turns.readingOn)
  await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(before)
  const rest = (await spoken(page)).slice(before).join(' ')
  expect(rest, 'from the mark, not from the start').not.toContain('Here is the plan')
  expect((await messages(page)).length).toBe(2)

  // Read to its end: listening again, nothing left to finish.
  await expect(title(page)).toHaveText(L.voice.listening, { timeout: 20_000 })
  await expect(page.locator('.awr-readmark')).toHaveCount(0)

  await button(page).click()
  await expect(page.locator('.awr-face')).toHaveCount(0)
  await expect.poll(() => live(page)).toBe(0)
})

test('bargeIn auto: the reading heard back by the microphone stops nothing and is no message; a voice over it only stops it', async ({
  page,
}) => {
  await open(page, '?bargeIn=auto')
  await turnOn(page)
  await say(page, 'plan my trip')
  await expect(title(page)).toHaveText(L.turns.reading)
  await expect(page.locator('.awr-face__hint')).toHaveText(L.turns.hintReadingStop)
  await expect.poll(() => live(page), 'the microphone stays open').toBeGreaterThan(0)
  // The echo alone, over the first sentences.
  await page.waitForTimeout(5000)
  await expect(title(page)).toHaveText(L.turns.reading)
  expect((await messages(page)).length).toBe(2)
  expect(await page.evaluate(() => window.voiceTurns.transcribed()), 'only the phrase').toBe(1)

  await say(page, 'wait', 2000)
  await expect(title(page)).toHaveText(L.voice.listening)
  await expect(page.locator('.awr-readmark')).toHaveText(L.turns.readUpToHere)
  // What was said over the reading only stopped it: it is never written down.
  await expect(page.locator('.awr-face__hint')).toHaveText(L.turns.problemTranscribe)
  expect(await page.evaluate(() => window.voiceTurns.transcribed()), 'only the request').toBe(1)
  expect((await messages(page)).length, '"wait" is not a message').toBe(2)
  await page.evaluate(() => window.voiceTurns.unheard())

  // Said now that it listens, a phrase is taken as ever.
  await say(page, 'finish reading')
  await expect(title(page)).toHaveText(L.turns.readingOn)
  expect((await messages(page)).length).toBe(2)
  await button(page).click()
  await expect.poll(() => live(page)).toBe(0)
})

test('over a reading the microphone is closed by default: the button stops it', async ({
  page,
}) => {
  await open(page)
  await turnOn(page)
  await say(page, 'plan my trip')
  await expect(title(page)).toHaveText(L.turns.reading)
  await expect(page.locator('.awr-face__hint')).toHaveText(L.turns.hintReading)
  await expect.poll(() => live(page), 'no microphone').toBe(0)
  await say(page, 'wait')
  await page.waitForTimeout(2500)
  await expect(title(page)).toHaveText(L.turns.reading)
  await page.evaluate(() => window.voiceTurns.unheard())

  await page.locator('.awr-face__slot').getByRole('button', { name: L.readAloudStop }).click()
  await expect(title(page)).toHaveText(L.voice.listening)
  await expect(page.locator('.awr-readmark')).toHaveText(L.turns.readUpToHere)
  await expect.poll(() => live(page)).toBeGreaterThan(0)
  await page.waitForTimeout(2600)
  expect((await messages(page)).length, 'nothing said over the reading was sent').toBe(2)
})

test('the start dialog opens with nothing ringed, and its settings link is as wide as its words', async ({
  page,
}) => {
  await open(page)
  await button(page).click()
  const dialog = page.getByRole('dialog')
  // The dialog itself holds the focus: the first thing in it that takes a press is not marked
  // before the person has moved.
  await expect(dialog).toBeFocused()
  const link = dialog.getByRole('button', { name: L.turns.settings, exact: true })
  const card = (await dialog.locator('.awr-voiceway').boundingBox())!
  const size = (await link.boundingBox())!
  expect(size.width, 'the link, not the row').toBeLessThan(card.width / 2)
  expect(size.height, 'still a target for a finger').toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button(page)).toBeFocused()
})

test('Cancel drops what was said; typing pauses the mode and sending goes on with it', async ({
  page,
}) => {
  await open(page)
  await turnOn(page)
  await say(page, 'never mind this')
  await expect(page.locator('.awr-face__cancel')).toBeVisible()
  await page.locator('.awr-face__cancel').click()
  await expect(title(page)).toHaveText(L.voice.listening)
  await page.waitForTimeout(2600)
  expect(await messages(page)).toEqual([])

  await box(page).click()
  await expect(page.locator('.awr-turnspause')).toContainText(L.turns.paused)
  await box(page).fill('typed instead')
  await box(page).press('Enter')
  await expect(page.locator('.awr-turnspause')).toHaveCount(0)
  await expect
    .poll(async () => (await messages(page))[0])
    .toEqual({
      role: 'user',
      content: 'typed instead',
    })

  // Another chat: the mode ends with the one it was switched on in.
  await page.getByRole('button', { name: L.showHistory }).click()
  await page.getByRole('button', { name: L.newChat }).first().click()
  await expect(page.locator('.awr-face')).toHaveCount(0)
  await expect.poll(() => live(page)).toBe(0)
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false')
})

test('a request for approval is answered by a spoken yes', async ({ page }) => {
  await open(page)
  await turnOn(page)
  await say(page, 'write the notes')
  await expect(page.locator('.awr-approval')).toBeVisible()
  await expect(title(page)).toHaveText(L.voice.sayYesOrNo)
  await page.waitForTimeout(900)
  await say(page, 'yes')
  await expect.poll(() => page.evaluate(() => window.voiceTurns.ran())).toEqual(['fs_write'])
  await expect(page.locator('.awr-approval')).toHaveCount(0)
})

test('a refused microphone is said in words and the mode stays off', async ({ page }) => {
  await open(page)
  await page.evaluate(() => window.voiceTurns.refuse())
  await button(page).click()
  await page.waitForTimeout(800)
  await page.getByRole('dialog').getByRole('button', { name: L.voice.begin, exact: true }).click()
  await expect(page.locator('.awr-turnsclosed')).toContainText(L.voice.errorPermission)
  await expect(page.locator('.awr-face')).toHaveCount(0)
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('the face stands still', async ({ page }) => {
    await open(page)
    await turnOn(page)
    await page.evaluate(() => window.voiceTurns.hold())
    await say(page, 'plan my trip')
    await expect(title(page)).toHaveText(L.turns.working)
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => (a.effect as KeyframeEffect).target?.closest('.awr-face'))
        .filter((a) => a.playState === 'running' && Number(a.effect!.getTiming().duration) > 1)
        .map((a) => (a as CSSAnimation).animationName),
    )
    expect(moving).toEqual([])
    await page.evaluate(() => window.voiceTurns.release())
  })
})
