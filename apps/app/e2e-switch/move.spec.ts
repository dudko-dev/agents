import { expect, test } from '../e2e/test.ts'
import type { BrowserContext, Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from '../e2e/providers.ts'
import {
  MOVED,
  answers,
  begin,
  box,
  device,
  everything,
  saved,
  script,
  send,
  shows,
  staysOpen,
  texts,
} from './app.ts'
import { newBuild, oldBuild } from './builds.ts'

/**
 * The storage switch over the BUILT app: what the release before it wrote is moved and shown by the
 * build with it, what stands in the way of the move, and the questions a start asks.
 */

test('a new install is on the new store from its first start', async ({ page }) => {
  await mockGemini(page, script)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-store', 'About alpha.')
  await page.reload()
  await shows(page, ['Tell me about alpha', 'About alpha.'])
  const found = await device(page)
  expect(found.note).toBe('moved')
  expect(found.databases).toMatchObject(MOVED)
})

test('what the release before wrote is moved, shown, and gone on with', async ({ page }) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await send(page, 'bravo')
  await saved(page, 'agent-app-chats', 'About bravo.')
  expect((await device(page)).databases['agent-app-store']).toBeUndefined()

  await newBuild(page)
  await page.reload()
  await shows(page, texts)
  await expect(page.getByTestId('storage-note')).toHaveCount(0)
  const found = await device(page)
  expect(found.note).toBe('moved')
  expect(found.databases).toMatchObject(MOVED)
  // The key still answers, and the chat goes on in the new store, not in the old one.
  await send(page, 'charlie')
  await saved(page, 'agent-app-store', 'About charlie.')
  await page.reload()
  await shows(page, [...texts, 'About charlie.'])
  const old = await everything(page, 'agent-app-chats')
  expect(old).toContain('About bravo.')
  expect(old).not.toContain('About charlie.')
})

test('an answer being written is waited for; "Not now" stays on the old data', async ({
  context,
  page,
}) => {
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.fallback()
  })
  await box(page).fill('Tell me about bravo')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(1)

  const second = await context.newPage()
  await mockGemini(second, script)
  await second.goto('./')
  await expect(second.getByTestId('switch-waiting-run')).toBeVisible()
  expect((await device(second)).databases['agent-app-chats']).toBe(1)
  await second.getByRole('button', { name: 'Not now' }).click()
  await shows(second, ['Tell me about alpha'])
  expect((await device(second)).databases['agent-app-chats']).toBe(1)

  // The second tab is on the old data: a third one cannot move under it.
  const third = await context.newPage()
  await mockGemini(third, script)
  answer()
  await expect(answers(page).last()).toContainText('About bravo.')
  await saved(page, 'agent-app-chats', 'About bravo.')
  await third.goto('./')
  await expect(third.getByTestId('storage-note')).toContainText("Close the app's other tabs")
  expect((await device(third)).databases['agent-app-chats']).toBe(1)

  // With it closed, the next start moves: what was answered meanwhile too.
  await second.close()
  await page.close()
  await third.reload()
  await shows(third, texts)
  await expect(third.getByTestId('storage-note')).toHaveCount(0)
  expect((await device(third)).databases).toMatchObject(MOVED)
})

/** A moved device with one chat, on the new build. */
const moved = async (page: Page) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await newBuild(page)
  await page.reload()
  await shows(page, ['About alpha.'])
}

/** Databases deleted from a page of the origin that holds none of them open. */
const remove = async (page: Page, names: string[], note: 'keep' | 'forget' = 'keep') => {
  // The app is being left. A change of address it has still to make (an effect of the screen just
  // shown) is waited out and no further one is made: one during the next navigation cuts it short
  // in Firefox (NS_BINDING_ABORTED).
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            history.pushState = history.replaceState = () => {}
            done()
          }),
        ),
      ),
  )
  await page.goto('/app/favicon.svg')
  await page.evaluate(
    async ([which, forget]) => {
      for (const name of which as string[])
        await new Promise((resolve) => {
          const r = indexedDB.deleteDatabase(name)
          r.onsuccess = resolve
        })
      if (forget) localStorage.clear()
    },
    [names, note === 'forget'] as const,
  )
}

test('the new store lost, the old copy here: asked, and brought back', async ({ page }) => {
  await moved(page)
  await remove(page, ['agent-app-store'])
  await page.goto('./')
  await expect(page.getByTestId('switch-ask-copy')).toBeVisible()
  await page.getByRole('button', { name: 'Bring it back' }).click()
  await shows(page, ['Tell me about alpha', 'About alpha.'])
  expect((await device(page)).databases).toMatchObject(MOVED)
})

test('the new store lost, the old copy here: asked, and started empty', async ({ page }) => {
  await moved(page)
  await remove(page, ['agent-app-store'])
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await expect(box(page)).toBeVisible()
  await expect(page.getByText('About alpha.')).toHaveCount(0)
  expect((await device(page)).note).toBe('moved')
})

test('another version deleted everything: asked, and kept', async ({ page }) => {
  await moved(page)
  // What the release before does for "Delete everything": its databases and its keys, not the new
  // store it does not know of.
  const old = Object.keys((await device(page)).databases).filter((n) => n !== 'agent-app-store')
  await remove(page, old, 'forget')
  await page.goto('./')
  await expect(page.getByTestId('switch-ask-wiped')).toBeVisible()
  await page.getByRole('button', { name: 'Keep it' }).click()
  await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('switch-ask-wiped')).toHaveCount(0)
})

test('another version deleted everything: asked, and the rest deleted', async ({ page }) => {
  await moved(page)
  const old = Object.keys((await device(page)).databases).filter((n) => n !== 'agent-app-store')
  await remove(page, old, 'forget')
  await page.goto('./')
  await page.getByRole('button', { name: 'Delete the rest' }).click()
  await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('switch-ask-wiped')).toHaveCount(0)
})

/** What the index's database holds: its documents' keys. */
const indexed = (page: Page, database: string) =>
  page.evaluate(async (name) => {
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return []
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const keys = db.objectStoreNames.contains('docs')
      ? await new Promise<IDBValidKey[]>((resolve, reject) => {
          const r = db.transaction('docs').objectStore('docs').getAllKeys()
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
      : []
    db.close()
    return keys.map(String)
  }, database)

const openSettings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}

test('the moved app indexes its chats in the index of the new store, and drops it when told', async ({
  page,
}) => {
  await moved(page)
  await expect.poll(() => indexed(page, 'agent-app-search')).not.toEqual([])
  await openSettings(page, 'Memory')
  await page.getByRole('switch', { name: 'Search my files and chats' }).uncheck()
  await expect
    .poll(async () => Object.keys((await device(page)).databases))
    .not.toContain('agent-app-search')
  // The old index stays, raised, with the rest of the old data.
  expect((await device(page)).databases['agent-app-knowledge']).toBe(3)
})

test('"Delete everything" on the new store: the app starts over, with no question', async ({
  page,
}) => {
  await moved(page)
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  const first = page.getByRole('button', { name: /^Google AI/ })
  await expect(first).toBeVisible()
  await page.reload()
  await expect(first).toBeVisible()
  expect((await device(page)).note).toBe('moved')
  await begin(page)
  await expect(page.getByText('About alpha.')).toHaveCount(0)
})

test('a backup of the moved app, everything deleted, restored: the chats are back', async ({
  page,
}) => {
  await moved(page)
  await send(page, 'bravo')
  await saved(page, 'agent-app-store', 'About bravo.')
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  const backup = page.getByTestId('backup-dialog')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    backup.getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const file = await download.path()
  await backup.getByRole('button', { name: 'Close' }).last().click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  const restore = page.getByTestId('restore-dialog')
  await restore.getByTestId('restore-file').setInputFiles(file!)
  await expect(restore.locator('[data-part="chats"]')).toContainText('Chats: 1')
  await restore.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(restore.getByText('Restored. Restart the app to see everything.')).toBeVisible()
  await saved(page, 'agent-app-store', 'About bravo.')
  await page.reload()
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await shows(page, ['Tell me about alpha', 'About alpha.', 'About bravo.'])
})

/** Plans one step that asks for consent. */
const asks = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Add them up')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { call: { name: 'run_js', args: { code: '1 + 2' } } }
}

/**
 * Asked for consent, then told something more while it waits: what the chat holds of that, when
 * the page is reloaded with the request unanswered.
 */
const leftWaiting = async (page: Page, database: 'agent-app-chats' | 'agent-app-store') => {
  await box(page).fill('Add one and two')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.awr-approval').first()).toContainText('run_js')
  await box(page).fill('Only the even ones')
  await page.getByRole('button', { name: 'Send to the assistant' }).click()
  await saved(page, database, 'Only the even ones')
  await saved(page, database, 'pending')
}

/** The turn as it reads once its run is gone. */
const readsAsLeft = async (page: Page) => {
  await expect(page.locator('.awr-msg__interrupted')).toHaveCount(1)
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  await page.locator('.awr-activity__summary').last().click()
  await expect(page.locator('.awr-tool--approval-unanswered')).toContainText('not answered')
  await expect(page.locator('.awr-queued__item--undelivered')).toContainText('Only the even ones')
  await expect(page.getByText('Only the even ones')).toHaveCount(1)
}

test('a turn left unfinished before the switch is moved, and reads the same', async ({ page }) => {
  await mockGemini(page, asks)
  await oldBuild(page)
  await begin(page)
  await leftWaiting(page, 'agent-app-chats')

  await newBuild(page)
  await page.reload()
  await shows(page, ['Add one and two'])
  await expect(page.getByTestId('storage-note')).toHaveCount(0)
  expect((await device(page)).note).toBe('moved')
  await readsAsLeft(page)
})

test('on the new store a turn is saved while it is answered, and reads the same', async ({
  page,
}) => {
  await mockGemini(page, asks)
  await begin(page)
  await leftWaiting(page, 'agent-app-store')
  await page.reload()
  await shows(page, ['Add one and two'])
  await readsAsLeft(page)
  // Nothing of it went to the old database (there, raised and empty, or not at all).
  if ((await device(page)).databases['agent-app-chats'] !== undefined)
    expect(await everything(page, 'agent-app-chats')).not.toContain('Add one and two')
})

test('no room for a second copy: said, nothing raised, the app on its data; moved once there is room', async ({
  page,
}) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  const before = (await device(page)).databases

  await newBuild(page)
  // A browser whose quota is taken up: what `estimate` says is all the room check has. Set on
  // the prototype: WebKit does not keep what is set on `navigator.storage` itself.
  await page.addInitScript(() => {
    if (localStorage.getItem('zz-full') !== null)
      StorageManager.prototype.estimate = async () => ({ usage: 900, quota: 1000 })
  })
  await page.evaluate(() => localStorage.setItem('zz-full', '1'))
  await page.reload()
  await shows(page, ['Tell me about alpha', 'About alpha.'])
  await expect(page.getByTestId('storage-note')).toBeVisible()
  const found = await device(page)
  for (const [name, version] of Object.entries(before)) expect(found.databases[name]).toBe(version)
  // The old data is gone on with.
  await send(page, 'bravo')
  await saved(page, 'agent-app-chats', 'About bravo.')

  await page.evaluate(() => localStorage.removeItem('zz-full'))
  await page.reload()
  await shows(page, texts)
  await expect(page.getByTestId('storage-note')).toHaveCount(0)
  expect((await device(page)).databases).toMatchObject(MOVED)
})

test('room that runs out part way: said, not tried again by itself, the app on its data; "Try again" moves', async ({
  page,
}) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await newBuild(page)
  // The browser's estimate says there is room and there is none: the new store takes no message,
  // as at a full quota.
  await page.addInitScript(() => {
    const w = window as unknown as { refused: number }
    w.refused = 0
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: [unknown]) {
      const full = localStorage.getItem('zz-full') !== null
      if (full && this.name === 'messages' && this.transaction.db.name === 'agent-app-store') {
        w.refused += 1
        throw new DOMException('full, says the test', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  const refused = () => page.evaluate(() => (window as unknown as { refused: number }).refused)
  await page.evaluate(() => localStorage.setItem('zz-full', '1'))
  await page.reload()
  await shows(page, ['Tell me about alpha', 'About alpha.'])
  await expect(page.getByTestId('storage-note')).toContainText('not enough free space')
  expect(await refused()).toBeGreaterThan(0)

  // The next start does not move by itself: it would end the same way, after as long.
  await page.reload()
  await shows(page, ['Tell me about alpha', 'About alpha.'])
  await expect(page.getByTestId('storage-note')).toContainText('not enough free space')
  expect(await refused()).toBe(0)
  // The app goes on with the data.
  await send(page, 'bravo')
  await saved(page, 'agent-app-chats', 'About bravo.')

  await page.evaluate(() => localStorage.removeItem('zz-full'))
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('storage-note')).toHaveCount(0)
  await shows(page, texts)
  expect((await device(page)).databases).toMatchObject(MOVED)
})

test('"Try again" beside another tab on the old data: it lets go where nothing is lost, and both are moved', async ({
  context,
  page,
}) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await newBuild(page)
  // No room for the copy: both tabs end up on the old data, each holding a share of it.
  await context.addInitScript(() => {
    if (localStorage.getItem('zz-full') !== null)
      StorageManager.prototype.estimate = async () => ({ usage: 900, quota: 1000 })
  })
  await page.evaluate(() => localStorage.setItem('zz-full', '1'))
  await page.reload()
  await expect(page.getByTestId('storage-note')).toBeVisible()
  const other = await context.newPage()
  await mockGemini(other, script)
  await other.goto('./')
  await expect(other.getByTestId('storage-note')).toBeVisible()
  const unsent = other.getByRole('textbox').first()
  await unsent.fill('not sent yet')
  await page.evaluate(() => localStorage.removeItem('zz-full'))

  // With something unsent the other tab stays as it is, and keeps its share.
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('storage-note')).toContainText("Close the app's other tabs")
  await expect(unsent).toHaveValue('not sent yet')

  await unsent.fill('')
  await page.getByRole('button', { name: 'Try again' }).click()
  for (const tab of [page, other]) {
    await shows(tab, ['Tell me about alpha', 'About alpha.'])
    await expect(tab.getByTestId('storage-note')).toHaveCount(0)
  }
  expect((await device(page)).databases).toMatchObject(MOVED)
})

/** A tab of an earlier release that never lets a database go. */
const holdsOn = () => {
  Object.defineProperty(IDBDatabase.prototype, 'onversionchange', {
    configurable: true,
    get: () => null,
    set() {},
  })
  IDBDatabase.prototype.close = () => {}
}

test('an old tab that will not let go: said in every new tab, and moved once it closes', async ({
  context,
  page,
}) => {
  await mockGemini(page, script)
  await page.addInitScript(holdsOn)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')

  const next = await context.newPage()
  await mockGemini(next, script)
  await next.goto('./')
  await expect(next.getByTestId('switch-close-tabs')).toBeVisible()
  // The upgrade asked for stands in line: there is no going round it, and none is offered.
  await expect(next.getByRole('button')).toHaveCount(0)
  // A tab opened meanwhile says that it waits, not a blank page.
  const third = await context.newPage()
  await mockGemini(third, script)
  await third.goto('./')
  await expect(third.getByTestId('switch-waiting-tab')).toBeVisible()
  await expect(third.getByRole('button', { name: 'Not now' })).toHaveCount(0)

  await page.close()
  for (const tab of [next, third]) await shows(tab, ['Tell me about alpha', 'About alpha.'])
  expect((await device(next)).databases).toMatchObject(MOVED)
})

test('"Delete everything" with a second tab open: neither side makes a database again', async ({
  context,
  page,
}) => {
  await moved(page)
  const other = await context.newPage()
  await mockGemini(other, script)
  await other.goto('./')
  await shows(other, ['About alpha.'])

  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  const first = page.getByRole('button', { name: /^Google AI/ })
  await expect(first).toBeVisible()
  await expect(other.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  for (const tab of [page, other]) {
    await tab.reload()
    await expect(tab.getByRole('button', { name: /^Google AI/ })).toBeVisible()
    await expect(tab.locator('[data-testid^="switch-"]')).toHaveCount(0)
  }
  // Nothing of the old data came back: no database of it at the version before the move's.
  const { databases } = await device(page)
  expect(databases['agent-app-chats'] ?? 0).not.toBe(1)
  expect(await everything(page, 'agent-app-store')).not.toContain('About alpha.')
})

test('"Delete everything" on the old side with a second tab: the start after it asks nothing', async ({
  context,
  page,
}) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await newBuild(page)
  // No room: both tabs of the build with the switch stay on the old data.
  const full = () => {
    StorageManager.prototype.estimate = async () => ({ usage: 900, quota: 1000 })
  }
  await context.addInitScript(full)
  await page.addInitScript(full)
  await page.reload()
  await shows(page, ['About alpha.'])
  const other = await context.newPage()
  await mockGemini(other, script)
  await other.goto('./')
  await shows(other, ['About alpha.'])

  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  const first = page.getByRole('button', { name: /^Google AI/ })
  await expect(first).toBeVisible()
  await expect(other.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  for (const tab of [other, page]) {
    await tab.reload()
    await expect(tab.getByRole('button', { name: /^Google AI/ })).toBeVisible()
    await expect(tab.locator('[data-testid^="switch-"]')).toHaveCount(0)
  }
})

/**
 * This page is held at its first look at an old database, after it has read the app's note and the
 * new store's marker, until `window.__lookOn()`.
 */
const holdsAtTheOldData = () => {
  const open = IDBFactory.prototype.open
  let held = false
  IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
    // The first open of an old database that asks for no version: the start's look.
    if (held || version !== undefined || name !== 'agent-app') return open.call(this, name, version)
    held = true
    const factory = this
    const stand: Record<string, unknown> = {}
    ;(window as unknown as { __lookOn: () => void }).__lookOn = () => {
      const request = open.call(factory, name)
      for (const event of ['onupgradeneeded', 'onsuccess', 'onerror'] as const)
        request[event] = (e: Event) => {
          stand['transaction'] = request.transaction
          if (request.readyState === 'done') {
            stand['error'] = request.error
            if (!request.error) stand['result'] = request.result
          }
          ;(stand[event] as ((e: Event) => void) | undefined)?.(e)
        }
    }
    return stand as unknown as IDBOpenDBRequest
  }
}

/**
 * The tabs of an app load again together after "Delete everything", and one of them moves the empty
 * device, raising every old database, while another is between its read of the note and the marker
 * and its look at the old data. What that one finds - raised, empty, no note - is how lost data
 * looks, and is not.
 */
test("a tab whose look another tab's first start overtakes asks nothing", async ({
  context,
  page,
}) => {
  await page.addInitScript(holdsAtTheOldData)
  await page.goto('./')
  await page.waitForFunction(() => '__lookOn' in window)
  const other = await context.newPage()
  await other.goto('./')
  await expect(other.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  expect((await device(other)).databases).toMatchObject(MOVED)

  await page.evaluate(() => (window as unknown as { __lookOn: () => void }).__lookOn())
  await expect(
    page.getByRole('button', { name: /^Google AI/ }).or(page.locator('[data-testid^="switch-"]')),
  ).toBeVisible()
  await expect(page.locator('[data-testid^="switch-"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
})

/**
 * The move's last write (its marker) fails while the app's note says so: every old database has
 * been raised and copied by then.
 */
const noMarker = () => {
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
    if (
      localStorage.getItem('agent-app:zz-broken') !== null &&
      this.transaction.db.name === 'agent-app-store' &&
      JSON.stringify(args[0])?.includes('@complete')
    )
      throw new DOMException('broken for the test', 'UnknownError')
    return put.apply(this, args)
  }
}

/**
 * Both tabs on the old data with every database raised, the move having failed part way, the
 * second with the search index's worker running. `other` is the second.
 */
const raisedWithTwoTabs = async (context: BrowserContext, page: Page) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')
  await expect.poll(() => indexed(page, 'agent-app-knowledge')).not.toEqual([])
  await newBuild(page)
  // The move fails part way: both tabs stay on the old data, raised, the index's too.
  await context.addInitScript(noMarker)
  await page.addInitScript(noMarker)
  await page.evaluate(() => localStorage.setItem('agent-app:zz-broken', '1'))
  await page.reload()
  await shows(page, ['About alpha.'])
  await expect(page.getByTestId('storage-note')).toBeVisible()
  expect((await device(page)).databases['agent-app-knowledge']).toBe(3)

  const other = await context.newPage()
  await mockGemini(other, script)
  const searching = other.waitForEvent('worker', (w) => w.url().includes('knowledge'))
  await other.goto('./')
  await shows(other, ['About alpha.'])
  await searching
  return other
}

/** Settings → App and data → "Delete everything", confirmed. */
const deleteAll = async (page: Page) => {
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
}

/** Each tab is on an empty device, and stays so over a load: nothing came back. */
const bothEmpty = async (page: Page, other: Page) => {
  const first = page.getByRole('button', { name: /^Google AI/ })
  await expect(first).toBeVisible()
  await expect(other.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  for (const tab of [other, page]) {
    await tab.reload()
    await expect(tab.getByRole('button', { name: /^Google AI/ })).toBeVisible()
    await expect(tab.locator('[data-testid^="switch-"]')).toHaveCount(0)
  }
}

test('"Delete everything" with the old databases raised and the search index running elsewhere: no worker makes one again', async ({
  context,
  page,
}) => {
  const other = await raisedWithTwoTabs(context, page)
  await deleteAll(page)
  await bothEmpty(page, other)
})

/**
 * A browser that never says a deletion is kept waiting. Firefox does not, where one connection has
 * answered `versionchange` and stays and another closes after that: it looks whether all have
 * answered only when one says it stays, not when one closes.
 */
const neverSaysBlocked = () => {
  const remove = IDBFactory.prototype.deleteDatabase
  IDBFactory.prototype.deleteDatabase = function (this: IDBFactory, name: string) {
    const request = remove.call(this, name)
    Object.defineProperty(request, 'onblocked', { get: () => null, set: () => {} })
    return request
  }
}

test('"Delete everything" where the browser never says a deletion is kept waiting: no tab keeps a database, and it ends', async ({
  context,
  page,
}) => {
  await context.addInitScript(neverSaysBlocked)
  const other = await raisedWithTwoTabs(context, page)
  await deleteAll(page)
  await bothEmpty(page, other)
})

test('"Delete everything" while a tab keeps a database open: said in bounded time, and finished when that tab is closed', async ({
  context,
  page,
}) => {
  await mockGemini(page, script)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-store', 'About alpha.')
  // A page of the origin that never lets go: it does nothing about `versionchange`, as a tab of
  // another build may, or one the browser has stopped.
  const holder = await context.newPage()
  await holder.goto('/app/favicon.svg')
  await holder.evaluate(
    () =>
      new Promise<void>((done) => {
        const request = indexedDB.open('agent-app')
        request.onsuccess = () => {
          ;(window as unknown as { __held: IDBDatabase }).__held = request.result
          done()
        }
      }),
  )

  await deleteAll(page)
  const dialog = page.getByTestId('delete-dialog')
  await expect(dialog.getByRole('alert')).toContainText('Not everything is deleted yet')
  // Still held: asked again, said again.
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('alert')).toContainText('Not everything is deleted yet')

  await holder.close()
  const first = page.getByRole('button', { name: /^Google AI/ })
  await expect(first).toBeVisible()
  await page.reload()
  await expect(first).toBeVisible()
  await expect(page.locator('[data-testid^="switch-"]')).toHaveCount(0)
  expect(await everything(page, 'agent-app-store')).not.toContain('About alpha.')
})

/** The settings' row of the new store. */
const movedSettings = async (page: Page) => {
  const rows = JSON.parse(await everything(page, 'agent-app-store')) as unknown[][]
  const row = rows
    .flat()
    .find((r) => (r as { ns?: string }).ns === 'settings' && (r as { key?: string }).key === 'app')
  if (!row) return undefined
  // The store keeps the value as its JSON text.
  return JSON.parse((row as { json: string }).json) as { localSearch: boolean }
}

test('a window of the release before left open: what it makes stricter is taken over, after the move too', async ({
  context,
  page,
}) => {
  await mockGemini(page, script)
  await page.addInitScript(staysOpen)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await saved(page, 'agent-app-chats', 'About alpha.')

  const next = await context.newPage()
  await mockGemini(next, script)
  await next.goto('./')
  await shows(next, ['About alpha.'])
  expect((await movedSettings(next))?.localSearch).toBe(true)
  // The old window was not told that anything was deleted.
  await expect(page.getByTestId('replaced-note')).toHaveCount(0)

  // Switched off in the old window, whose settings are still where they were.
  await openSettings(page, 'Memory')
  await page.getByRole('switch', { name: 'Search my files and chats' }).uncheck()
  await expect.poll(async () => (await movedSettings(next))?.localSearch).toBe(false)
  await openSettings(next, 'Memory')
  const search = next.getByRole('switch', { name: 'Search my files and chats' })
  await expect(search).not.toBeChecked()

  // Switched on again in the app: the old window's "off" is not taken a second time.
  await search.check()
  await expect.poll(async () => (await movedSettings(next))?.localSearch).toBe(true)
  await next.reload()
  await shows(next, ['About alpha.'])
  await openSettings(next, 'Memory')
  await expect(search).toBeChecked()
  expect((await movedSettings(next))?.localSearch).toBe(true)

  // And nothing it makes looser is taken: off here, "on" there.
  await next.getByRole('switch', { name: 'Search my files and chats' }).uncheck()
  await expect.poll(async () => (await movedSettings(next))?.localSearch).toBe(false)
  await page.getByRole('switch', { name: 'Search my files and chats' }).check()
  await next.reload()
  await shows(next, ['About alpha.'])
  expect((await movedSettings(next))?.localSearch).toBe(false)

  // Changed there while no tab of the app is open: taken at its next start.
  await openSettings(next, 'Memory')
  await search.check()
  await expect.poll(async () => (await movedSettings(next))?.localSearch).toBe(true)
  await next.close()
  await page.getByRole('switch', { name: 'Search my files and chats' }).uncheck()
  const later = await context.newPage()
  await mockGemini(later, script)
  await later.goto('./')
  await shows(later, ['About alpha.'])
  await expect.poll(async () => (await movedSettings(later))?.localSearch).toBe(false)
})
