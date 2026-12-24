import { expect, type Page } from '@playwright/test'
import { test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { ComposerPageApi, ComposerPageOptions } from './fixtures/composer-page.ts'

/**
 * A command that needs its text (`SlashCommand.args: 'required'`, as the app's `/orchestrate
 * <task>`), on the composer alone (a test-only page, `fixtures/composer-page.ts` with its
 * `commands`): picked from the "/" menu it is put in the box with the caret after it and the hint
 * said - never run with nothing; Enter with nothing after the name keeps the box and says what to
 * type, with its examples a click away (put in the box, not sent); Enter with text runs it and
 * clears the box. An action that needs nothing still runs at once.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('composer-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const notice = (page: Page) => page.locator('.awr-notice')
const commandRuns = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as { composerPage: ComposerPageApi }).composerPage.commandRuns(),
  )

const show = async (page: Page) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() =>
    (window as unknown as { composerPage: ComposerPageApi }).composerPage.show({ commands: true }),
  )
  await expect(box(page)).toBeVisible()
}

const HINT =
  'Type your text after /orchestrate, then press Enter. Describe the task for the graph of agents.'

test('picked from the menu: put in the box with its hint, focused - not run', async ({ page }) => {
  await show(page)
  await page.getByRole('button', { name: 'Commands', exact: true }).click()
  await page.getByRole('option', { name: /\/orchestrate/ }).click()
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(box(page)).toBeFocused()
  await expect(notice(page)).toContainText(HINT)
  expect(await commandRuns(page)).toEqual([])
  // The task typed after it, Enter: it runs with the task, the box empties, the hint goes.
  await page.keyboard.type('plan a trip to Lisbon')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('')
  expect(await commandRuns(page)).toEqual(['orchestrate plan a trip to Lisbon'])
  await expect(notice(page)).toHaveCount(0)
})

test('typed in full and Enter: never an empty run - the box stays and says what to type', async ({
  page,
}) => {
  await show(page)
  await box(page).click()
  await page.keyboard.type('/orchestrate')
  // The menu is open on the name: Enter takes it (the hint said), and a second Enter on nothing
  // still says it - the box is never emptied in silence.
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(notice(page)).toContainText(HINT)
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('/orchestrate ')
  await expect(notice(page)).toContainText(HINT)
  expect(await commandRuns(page)).toEqual([])
  // Typed with its text at once: it runs.
  await box(page).fill('/orchestrate compare three phones')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('')
  expect(await commandRuns(page)).toEqual(['orchestrate compare three phones'])
})

test('an example is one click into the box - whole, its lines kept, editable, not sent', async ({
  page,
}) => {
  await show(page)
  await box(page).fill('/orchestrate')
  await page.keyboard.press('Enter')
  const example = notice(page).getByRole('button', {
    name: 'Try an example: Compare three phones',
  })
  await expect(example).toBeVisible()
  await example.click()
  const text =
    '/orchestrate Compare three phones:\n1. Find their specs\n2. Score each in parallel\n3. Make a table'
  await expect(box(page)).toHaveValue(text)
  await expect(box(page)).toBeFocused()
  await expect(notice(page)).toHaveCount(0)
  expect(await commandRuns(page)).toEqual([])
  // Edited, then Enter: it runs with what the box holds.
  await page.keyboard.press('End')
  await page.keyboard.type(' with prices')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('')
  expect(await commandRuns(page)).toEqual([
    'orchestrate Compare three phones:\n1. Find their specs\n2. Score each in parallel\n3. Make a table with prices',
  ])
})

test('without a hint the words name the command and its description; Send says it too', async ({
  page,
}) => {
  await show(page)
  await box(page).fill('/brief ')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(box(page)).toHaveValue('/brief ')
  await expect(notice(page)).toHaveText(
    'Type your text after /brief, then press Enter. Write a brief',
  )
  expect(await commandRuns(page)).toEqual([])
  // Dismissed, it goes; the box keeps the command.
  await notice(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(notice(page)).toHaveCount(0)
  await expect(box(page)).toHaveValue('/brief ')
})

test('an action that needs nothing still runs at once from the menu', async ({ page }) => {
  await show(page)
  await page.getByRole('button', { name: 'Commands', exact: true }).click()
  await page.getByRole('option', { name: /\/ping/ }).click()
  await expect(box(page)).toHaveValue('')
  expect(await commandRuns(page)).toEqual(['ping '])
  await expect(notice(page)).toHaveCount(0)
})

const showComposer = async (page: Page, options: ComposerPageOptions) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { composerPage: ComposerPageApi }).composerPage.show(o),
    options,
  )
  await expect(box(page)).toBeVisible()
}
const cleared = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as { composerPage: ComposerPageApi }).composerPage.cleared(),
  )
const newOption = (page: Page) => page.getByRole('option', { name: /\/new/ })

test('/new without saved chats clears the conversation, a run under way or not', async ({
  page,
}) => {
  for (const running of [false, true]) {
    await showComposer(page, { running })
    await box(page).fill('/new')
    await expect(newOption(page)).toContainText('Start a new conversation')
    await newOption(page).click()
    expect(await cleared(page)).toEqual(['reset'])
  }
})

test('/new with saved chats is "New chat": it starts one and clears nothing', async ({ page }) => {
  await showComposer(page, { chats: {} })
  await box(page).fill('/new')
  await expect(newOption(page)).toContainText('New chat')
  await box(page).press('Enter')
  await expect(box(page)).toHaveValue('')
  expect(await cleared(page)).toEqual(['new-chat'])
})

test('/new with saved chats is off where the New chat button is', async ({ page }) => {
  const others = page.getByRole('option', { name: /\/compact/ })
  // A run under way, as the chat list's button: not offered - and never the clearing instead.
  await showComposer(page, { running: true, chats: {} })
  await box(page).fill('/')
  await expect(others).toBeVisible()
  await expect(newOption(page)).toHaveCount(0)
  await box(page).fill('/new')
  await box(page).press('Enter')
  expect(await cleared(page)).toEqual([])
  // A host whose button works mid-run says so.
  await showComposer(page, { running: true, chats: { disabled: false } })
  await box(page).fill('/new')
  await newOption(page).click()
  expect(await cleared(page)).toEqual(['new-chat'])
  // And one whose button is off while idle.
  await showComposer(page, { chats: { disabled: true } })
  await box(page).fill('/')
  await expect(others).toBeVisible()
  await expect(newOption(page)).toHaveCount(0)
})
