// What the specs of the switch do with the app: a first run, a message, and what the device holds.
import { expect } from '../e2e/test.ts'
import type { Page } from '@playwright/test'
import { connectGoogle, plan, type GeminiCall } from '../e2e/providers.ts'

export const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  const asked = /(alpha|bravo|charlie)/i.exec(c.user)?.[1]?.toLowerCase() ?? 'something'
  return { text: `About ${asked}.` }
}

export const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
export const answers = (page: Page) => page.locator('.awr-msg--assistant')

export const send = async (page: Page, word: string) => {
  await box(page).fill(`Tell me about ${word}`)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(answers(page).last()).toContainText(`About ${word}.`)
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

/** A first run: a provider connected, into the chat. */
export const begin = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

/** Every database with its version, and the start's note. */
export const device = (page: Page) =>
  page.evaluate(async () => ({
    databases: Object.fromEntries((await indexedDB.databases()).map((d) => [d.name!, d.version!])),
    note: localStorage.getItem('agent-app:storage'),
  }))

/** Every record of a database, as text: what was saved there. */
export const everything = (page: Page, name: string) =>
  page.evaluate(async (database) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(database)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const rows: unknown[] = []
    for (const store of db.objectStoreNames)
      rows.push(
        await new Promise<unknown[]>((resolve, reject) => {
          const r = db.transaction(store).objectStore(store).getAll()
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        }),
      )
    db.close()
    return JSON.stringify(rows)
  }, name)

/** Waits until the database holds what says `text`: a chat is saved after its answer is shown. */
export const saved = (
  page: Page,
  database: 'agent-app' | 'agent-app-chats' | 'agent-app-store',
  text: string,
) => expect.poll(() => everything(page, database)).toContain(text)

export const MOVED = { 'agent-app': 4, 'agent-app-chats': 2, 'agent-app-store': 1 }

export const texts = ['Tell me about alpha', 'About alpha.', 'Tell me about bravo', 'About bravo.']

export const shows = async (page: Page, expected: string[]) => {
  for (const text of expected) await expect(page.getByText(text).first()).toBeVisible()
}

/** A window that does not load itself again when its databases are raised: it only lets them go. */
export const staysOpen = () => {
  Object.defineProperty(IDBDatabase.prototype, 'onversionchange', {
    configurable: true,
    get: () => null,
    set(this: IDBDatabase) {
      this.addEventListener('versionchange', () => this.close())
    },
  })
}
