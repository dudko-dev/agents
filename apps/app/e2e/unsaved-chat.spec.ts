import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * A chat the browser does not save is said, over the BUILT app: a line above the message box for as
 * long as it is not saved, with why (no room, a page out of date), a copy of the text and the way
 * on. The browser's own refusal is stood in for at `IDBObjectStore`; the newer version of the
 * database is a real one. `UNSAVED_RENDERS=<dir>` writes renders of the line.
 */

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  const asked = /(alpha|bravo|charlie)/i.exec(c.user)?.[1]?.toLowerCase() ?? 'something'
  return { text: `About ${asked}.` }
}

/** Refuse the chats database's `put` / `delete` while the page's flag says so. */
const refusals = () => {
  const flags = window as unknown as { refusePut?: boolean; refuseDelete?: boolean }
  for (const [op, flag] of [
    ['put', 'refusePut'],
    ['delete', 'refuseDelete'],
  ] as const) {
    const real = IDBObjectStore.prototype[op] as (...args: unknown[]) => IDBRequest
    IDBObjectStore.prototype[op] = function (this: IDBObjectStore, ...args: unknown[]) {
      if (flags[flag] && this.transaction.db.name === 'agent-app-chats')
        throw new DOMException('refused by the test', 'QuotaExceededError')
      return real.apply(this, args)
    } as never
  }
}

const refuse = (page: Page, what: 'refusePut' | 'refuseDelete', on: boolean) =>
  page.evaluate(([key, value]) => Object.assign(window, { [key as string]: value }), [what, on])

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const line = (page: Page) => page.locator('.awr-unsaved')
const answers = (page: Page) => page.locator('.awr-msg--assistant')

const send = async (page: Page, word: string) => {
  await box(page).fill(`Tell me about ${word}`)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(answers(page).last()).toContainText(`About ${word}.`)
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

const start = async (page: Page) => {
  await page.addInitScript(refusals)
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

/** The saved chats, as their messages' texts. */
const saved = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-chats')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const all = await new Promise<{ messages: { content: string }[] }[]>((resolve, reject) => {
      const r = db.transaction('chats').objectStore('chats').getAll()
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    db.close()
    return all.map((chat) => chat.messages.map((m) => m.content))
  })

const whole = ['Tell me about alpha', 'About alpha.', 'Tell me about bravo', 'About bravo.']

test('a chat there is no room for is said, copied, kept when left, and saved when there is', async ({
  page,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page)
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toEqual([whole.slice(0, 2)])
  await expect(line(page)).toHaveCount(0)

  await refuse(page, 'refusePut', true)
  await send(page, 'bravo')
  await expect(line(page)).toHaveAttribute('data-reason', 'full')
  await expect(line(page)).toContainText('The storage is full')
  await expect(line(page)).toHaveAttribute('role', 'alert')
  // Nothing was written, and the line stays after the hook's own try.
  await page.waitForTimeout(6000)
  await expect(line(page)).toBeVisible()
  expect(await saved(page)).toEqual([whole.slice(0, 2)])

  await line(page).getByRole('button', { name: 'Copy chat' }).click()
  await expect(line(page).getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'You:\nTell me about alpha\n\nAssistant:\nAbout alpha.\n\nYou:\nTell me about bravo\n\nAssistant:\nAbout bravo.',
  )

  // Left for a new chat: the line names it, and "Open" shows what was not saved.
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(answers(page)).toHaveCount(0)
  await expect(line(page)).toContainText('“Tell me about alpha” has changes that weren’t saved.')
  await line(page).getByRole('button', { name: 'Open' }).click()
  await expect(answers(page)).toHaveCount(2)
  await expect(answers(page).last()).toContainText('About bravo.')
  await expect(line(page)).toContainText('The storage is full')

  await refuse(page, 'refusePut', false)
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page)).toHaveCount(0)
  expect(await saved(page)).toEqual([whole])
  await page.reload()
  await expect(answers(page).last()).toContainText('About bravo.')
})

test('a page a newer version has overtaken says so, with Reload', async ({ page }) => {
  await start(page)
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toHaveLength(1)
  // A newer build's database: this page's connection is closed and it cannot open it again.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.open('agent-app-chats', 99)
        r.onsuccess = () => resolve()
        r.onerror = () => reject(r.error)
      }),
  )
  await send(page, 'bravo')
  await expect(line(page)).toHaveAttribute('data-reason', 'outdated')
  await expect(line(page)).toContainText('This page is out of date')
  await expect(line(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(line(page).getByRole('button', { name: 'Copy chat' })).toBeVisible()
  await Promise.all([
    page.waitForEvent('load'),
    line(page).getByRole('button', { name: 'Reload' }).click(),
  ])
})

test('a chat that could not be deleted is said, and stays', async ({ page }) => {
  await start(page)
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toHaveLength(1)
  await refuse(page, 'refuseDelete', true)
  const open = page.locator('.awr-history__open').first()
  if (!(await open.isVisible())) await page.getByRole('button', { name: 'Show chats' }).click()
  await page.getByRole('button', { name: 'Delete the chat: Tell me about alpha' }).click()
  await expect(line(page)).toContainText('“Tell me about alpha” could not be deleted.')
  await expect(page.locator('.awr-history__title')).toHaveText(['Tell me about alpha'])
  await line(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(line(page)).toHaveCount(0)
})

const RENDERS = process.env.UNSAVED_RENDERS
// The app is dark; its light looks are presets ("Paper").
for (const scheme of ['light', 'dark'] as const) {
  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`renders: the line, ${scheme}, ${name}`, async ({ page }) => {
      test.skip(!RENDERS, 'UNSAVED_RENDERS=<dir> writes the renders')
      mkdirSync(RENDERS!, { recursive: true })
      if (scheme === 'light')
        await page.addInitScript(() => {
          if (!localStorage.getItem('agent-app:settings'))
            localStorage.setItem('agent-app:settings', JSON.stringify({ appearance: 'paper' }))
        })
      await page.setViewportSize(size)
      await start(page)
      await send(page, 'alpha')
      await expect.poll(() => saved(page)).toHaveLength(1)
      await refuse(page, 'refusePut', true)
      await send(page, 'bravo')
      await expect(line(page)).toBeVisible()
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${RENDERS}/unsaved-full-${scheme}-${name}.png` })
      const fresh = page.getByRole('button', { name: 'New chat' })
      if (!(await fresh.isVisible())) await page.getByRole('button', { name: 'Show chats' }).click()
      await fresh.click()
      await expect(answers(page)).toHaveCount(0)
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${RENDERS}/unsaved-elsewhere-${scheme}-${name}.png` })
    })
  }
}
