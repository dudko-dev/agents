/**
 * The new store deleted or upgraded from outside while a page runs on it. The store refuses every
 * call from then on (`IndexedDbStorage.onDetached`); the page has to say and do what the build
 * without the switch does for a database of its own.
 */
import { expect, test } from '../e2e/test.ts'
import type { BrowserContext, Page } from '@playwright/test'
import { mockGemini, type GeminiCall, type GeminiReply } from '../e2e/providers.ts'
import { deaf, hold } from '../e2e/tabs.ts'
import { answers, begin, box, everything, saved, script, send } from './app.ts'

const WIPED =
  'Everything on this device was deleted in another tab of the app, so this one started again.'

/** Longer than a page that may be loaded again waits to be: past a run's grace for its save. */
const PAST_WAITING = 9000

/** A run about "bravo" stays in its step until the gate is opened. */
const held = () => {
  const gate = hold()
  const reply = (c: GeminiCall): GeminiReply =>
    c.stage === 'executor' && /bravo/.test(c.user)
      ? { text: 'Step done.', waitFor: gate.opened }
      : script(c)
  return { gate, reply }
}

const startRun = async (page: Page) => {
  await box(page).fill('Tell me about bravo')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
}

const mark = (page: Page) => page.evaluate(() => Object.assign(window, { stale: true }))
/** Whether the page is still the one marked. */
const stale = (page: Page) => page.evaluate(() => 'stale' in window).catch(() => false)

/** "Delete everything on this device", in another tab of the app. */
const deleteInAnotherTab = async (context: BrowserContext) => {
  const other = await context.newPage()
  await mockGemini(other, script)
  await other.goto('./')
  await other.getByRole('button', { name: 'Settings' }).click()
  await other.getByRole('tab', { name: 'App and data' }).click()
  await other.getByRole('button', { name: 'Delete everything on this device' }).click()
  await other
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(
    other.getByRole('heading', { name: 'Your assistant, in this browser' }),
  ).toBeVisible()
}

/** A newer build's store: one version up, its upgrade taking `ms`. */
const upgradeElsewhere = async (context: BrowserContext, ms = 0) => {
  const other = await context.newPage()
  await other.goto('./favicon.svg')
  await other.evaluate(async (ms) => {
    const name = 'agent-app-store'
    const found = (await indexedDB.databases()).find((d) => d.name === name)!
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open(name, found.version! + 1)
      r.onupgradeneeded = () => {
        const end = Date.now() + ms
        const rows = r.transaction!.objectStore('kv')
        const spin = () => {
          if (Date.now() < end) rows.count().onsuccess = spin
        }
        spin()
      }
      r.onsuccess = () => {
        r.result.close()
        resolve()
      }
      r.onerror = () => reject(r.error)
    })
  }, ms)
}

for (const during of ['a run', 'unsent text'] as const) {
  test(`the store deleted by another tab, with ${during}: the page starts again, says so, and writes nothing back`, async ({
    page,
    context,
  }) => {
    const { gate, reply } = held()
    // No channel between the tabs: the database's own signal is all this one hears.
    await deaf(page)
    await mockGemini(page, reply)
    await begin(page)
    await send(page, 'alpha')
    if (during === 'a run') await startRun(page)
    else await box(page).fill('half a thought')

    await deleteInAnotherTab(context)
    await expect(page.getByTestId('replaced-note')).toContainText(WIPED)
    await expect(
      page.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
    gate.open()
    await page.waitForTimeout(1500)
    const kept = await everything(page, 'agent-app-store')
    expect(kept).not.toContain('alpha')
    expect(kept).not.toContain('bravo')
    expect(kept).not.toContain('half a thought')
  })
}

test('the store upgraded by a newer build while a run goes: the page stays, says the chat is not saved and offers a copy', async ({
  page,
  context,
}) => {
  const { gate, reply } = held()
  await mockGemini(page, reply)
  await begin(page)
  await send(page, 'alpha')
  await startRun(page)
  await saved(page, 'agent-app-store', 'Tell me about bravo')
  await mark(page)

  await upgradeElsewhere(context)
  gate.open()
  await expect(answers(page).last()).toContainText('About bravo.')
  const line = page.locator('.awr-unsaved')
  await expect(line).toHaveAttribute('data-reason', 'outdated')
  await expect(line.getByRole('button', { name: 'Copy chat' })).toBeVisible()
  // The run is over, and the chat still counts as not saved: nothing loads the page again.
  await page.waitForTimeout(PAST_WAITING)
  expect(await stale(page)).toBe(true)
  await expect(answers(page).last()).toContainText('About bravo.')
})

test('the store upgraded by a newer build with unsent text: the page stays for it, then says it is out of date', async ({
  page,
  context,
}) => {
  await mockGemini(page, script)
  await begin(page)
  await box(page).fill('half a thought')
  await mark(page)

  await upgradeElsewhere(context)
  await page.waitForTimeout(3000)
  expect(await stale(page)).toBe(true)
  await expect(box(page)).toHaveValue('half a thought')

  await box(page).fill('')
  await expect(page.getByTestId('outdated')).toBeVisible()
})

test('the upgrade of a newer build takes a while: the page waits for it, and then says it is out of date', async ({
  page,
  context,
}) => {
  await mockGemini(page, script)
  await begin(page)
  await upgradeElsewhere(context, 4000)
  await expect(page.getByTestId('outdated')).toBeVisible()
})
