import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * A chat the browser does not save is said, over the BUILT app: a line above the message box for as
 * long as it is not saved, with why (no room, a page out of date), a copy of the text and the way
 * on; leaving the page asks first; a delete wins over what is held. The browser's own refusal is
 * stood in for at `IDBObjectStore`, except in one test that fills a real quota; the newer version
 * of the database is a real one. `UNSAVED_RENDERS=<dir>` writes renders of the line.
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

const start = async (page: Page, answer: typeof script = script) => {
  await page.addInitScript(refusals)
  await mockGemini(page, answer)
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
  await expect(line(page).getByRole('alert')).toContainText('The storage is full')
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

/**
 * Make the chats store slow: what is asked of it from now on waits behind a transaction of the
 * test's own, in the order asked, until the returned function lets go.
 */
const holdChats = async (page: Page) => {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-chats')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const chats = db.transaction('chats', 'readwrite').objectStore('chats')
    let held = true
    Object.assign(window, {
      letGo: () => {
        held = false
        db.close()
      },
    })
    const again = () => {
      if (held) chats.get('nothing').onsuccess = again
    }
    again()
  })
  return () => page.evaluate(() => (window as unknown as { letGo: () => void }).letGo())
}

const deleteAlpha = async (page: Page) => {
  const remove = page.getByRole('button', { name: 'Delete the chat: Tell me about alpha' })
  if (!(await remove.isVisible())) await page.getByRole('button', { name: 'Show chats' }).click()
  await remove.click()
}

/** Another tab of the app, with its latest chat shown. */
const secondTab = async (page: Page) => {
  const other = await page.context().newPage()
  await other.goto('./')
  await expect(answers(other).first()).toBeVisible()
  return other
}

/** The dialogs the page raises, each answered "stay". */
const stayOnDialogs = (page: Page) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  })
  return dialogs
}

/** Ask the page to reload, as F5 does: the call returns, the browser then asks or goes. */
const askToReload = (page: Page) => page.evaluate(() => void setTimeout(() => location.reload()))

const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('.screenhead__title')).toHaveText('Settings')
}
const backToChat = async (page: Page) => {
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(box(page)).toBeVisible()
}

test('closing or reloading asks first while a chat is unsaved, from any screen, and only then', async ({
  page,
}) => {
  await start(page)
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toHaveLength(1)
  const dialogs = stayOnDialogs(page)
  await refuse(page, 'refusePut', true)
  await send(page, 'bravo')
  await expect(line(page)).toBeVisible()

  await askToReload(page)
  await expect.poll(() => dialogs).toEqual(['beforeunload'])
  await expect(answers(page)).toHaveCount(2)
  // Also with the chat's screen not there at all.
  await openSettings(page)
  await askToReload(page)
  await expect.poll(() => dialogs).toEqual(['beforeunload', 'beforeunload'])
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => dialogs).toHaveLength(3)
  expect(page.isClosed()).toBe(false)

  // Back: the line is there at once, and what was held is what is saved once there is room.
  await backToChat(page)
  await expect(line(page)).toContainText('The storage is full')
  await expect(answers(page)).toHaveCount(2)
  await refuse(page, 'refusePut', false)
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page)).toHaveCount(0)
  expect(await saved(page)).toEqual([whole])
  await page.reload()
  await expect(answers(page).last()).toContainText('About bravo.')
  expect(dialogs).toHaveLength(3)
})

test('"Try again" that fails says so, and a clipboard that refuses says where the copy went', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused by the test'))
  })
  await start(page)
  await send(page, 'alpha')
  await refuse(page, 'refusePut', true)
  await send(page, 'bravo')
  const status = line(page).getByRole('status')
  await expect(status).toHaveText('')
  // The hook's own try says nothing.
  await page.waitForTimeout(6000)
  await expect(status).toHaveText('')
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(status).toHaveText('Still not saved. The storage is full.')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    line(page).getByRole('button', { name: 'Copy chat' }).click(),
  ])
  expect(file.suggestedFilename()).toBe('chat.txt')
  await expect(status).toHaveText('The chat was saved to the file chat.txt.')
})

test('two chats held: how many, each with its copy, and the way to each', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page)
  await refuse(page, 'refusePut', true)
  await send(page, 'alpha')
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(answers(page)).toHaveCount(0)
  await send(page, 'charlie')
  await expect(line(page)).toContainText('Chats with changes that weren’t saved: 2.')
  const item = (word: string) => line(page).locator('li', { hasText: word })
  await item('alpha').getByRole('button', { name: 'Copy chat' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('About alpha.')
  await item('alpha').getByRole('button', { name: 'Open' }).click()
  await expect(answers(page).last()).toContainText('About alpha.')
  await item('charlie').getByRole('button', { name: 'Open' }).click()
  await expect(answers(page).last()).toContainText('About charlie.')
  await refuse(page, 'refusePut', false)
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page)).toHaveCount(0)
  await expect.poll(() => saved(page)).toHaveLength(2)
})

test('a chat that was never saved is there again after Settings', async ({ page }) => {
  await start(page)
  await refuse(page, 'refusePut', true)
  await send(page, 'alpha')
  await expect(line(page)).toBeVisible()
  await openSettings(page)
  await backToChat(page)
  await expect(answers(page).last()).toContainText('About alpha.')
  await expect(line(page)).toContainText('The storage is full')
})

const appData = async (page: Page) => {
  await openSettings(page)
  await page.getByRole('tab', { name: 'App and data' }).click()
}

test('"Delete everything" takes what was held with it, and asks nothing', async ({ page }) => {
  await start(page)
  await send(page, 'alpha')
  await refuse(page, 'refusePut', true)
  await send(page, 'bravo')
  await expect(line(page)).toBeVisible()
  const dialogs = stayOnDialogs(page)
  await appData(page)
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  expect(dialogs).toEqual([])
})

// A restore merges by chat, so what is held is in no backup's gift: it waits while the chats are
// written, is tried once more before the app starts again, and the restart asks while it is unsaved.
type RestoreCase = {
  name: string
  /** When the storage takes writes again. */
  room: 'before the restore' | 'before the restart' | 'after a first restart'
  /** The held turn is of the chat the backup has, or of a new one. */
  held?: 'a new chat'
  untick?: boolean
}
const RESTORES: RestoreCase[] = [
  { name: 'the chats restored', room: 'before the restore' },
  { name: 'the chats not ticked', room: 'before the restore', untick: true },
  { name: 'the chats refused', room: 'before the restart' },
  { name: 'still no room at the restart', room: 'after a first restart' },
  { name: 'a chat the backup does not have', room: 'before the restore', held: 'a new chat' },
]
for (const { name, room, held, untick } of RESTORES) {
  test(`a restore while a chat is held: ${name}`, async ({ page }) => {
    await start(page)
    await send(page, 'alpha')
    await expect.poll(() => saved(page)).toHaveLength(1)
    await appData(page)
    await page.getByRole('button', { name: 'Back up', exact: true }).click()
    const backup = page.getByTestId('backup-dialog')
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      backup.getByRole('button', { name: 'Download the backup' }).click(),
    ])
    const bytes = readFileSync((await file.path())!)
    await backup.getByRole('button', { name: 'Close' }).last().click()
    await backToChat(page)

    if (held) {
      await page.getByRole('button', { name: 'New chat' }).click()
      await expect(answers(page)).toHaveCount(0)
    }
    await refuse(page, 'refusePut', true)
    await send(page, 'bravo')
    await expect(line(page)).toBeVisible()
    const dialogs = stayOnDialogs(page)
    await appData(page)
    if (room === 'before the restore') await refuse(page, 'refusePut', false)
    await page.getByRole('button', { name: 'Restore from a backup' }).click()
    const dialog = page.getByTestId('restore-dialog')
    await dialog
      .getByTestId('restore-file')
      .setInputFiles({ name: 'agent-backup.zip', mimeType: 'application/zip', buffer: bytes })
    if (untick) await dialog.locator('[data-part="chats"] input').uncheck()
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
    const restart = dialog.getByRole('button', { name: 'Restart the app' })
    if (room === 'before the restart') await refuse(page, 'refusePut', false)
    if (room === 'after a first restart') {
      await restart.click()
      // Asked, and the person stays: what was not saved is still here.
      await expect.poll(() => dialogs).toEqual(['beforeunload'])
      await refuse(page, 'refusePut', false)
      dialogs.length = 0
    }
    await restart.click()
    // The page starts again, and is not asked whether to.
    await expect
      .poll(async () => dialogs.length > 0 || (await dialog.count().catch(() => 0)) === 0)
      .toBe(true)
    expect(dialogs).toEqual([])
    await expect(box(page)).toBeVisible()
    await expect
      .poll(async () => (await saved(page)).sort((a, b) => a[0]!.localeCompare(b[0]!)))
      .toEqual(held ? [whole.slice(0, 2), whole.slice(2)] : [whole])
  })
}

test('a chat left unsaved and deleted in another tab does not come back', async ({ page }) => {
  await start(page)
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toHaveLength(1)
  await refuse(page, 'refusePut', true)
  await send(page, 'bravo')
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(line(page)).toContainText('“Tell me about alpha” has changes that weren’t saved.')

  const other = await secondTab(page)
  const remove = other.getByRole('button', { name: 'Delete the chat: Tell me about alpha' })
  if (!(await remove.isVisible())) await other.getByRole('button', { name: 'Show chats' }).click()
  await remove.click()
  await expect.poll(() => saved(other)).toEqual([])

  // Told of it, this tab lets go of the chat: nothing is left to say, or to ask about.
  await expect(line(page)).toHaveCount(0)
  await refuse(page, 'refusePut', false)
  await page.waitForTimeout(6000)
  expect(await saved(page)).toEqual([])
})

// The browser's own order of transactions, with the app's store: a delete wins either way.
for (const first of ['save', 'delete'] as const) {
  test(`a slow save and a delete, the ${first} made first: the chat stays deleted`, async ({
    page,
  }) => {
    await start(page)
    await send(page, 'alpha')
    await expect.poll(() => saved(page)).toHaveLength(1)
    const letGo = await holdChats(page)
    if (first === 'save') await send(page, 'bravo')
    await deleteAlpha(page)
    // A delete waits this long for a save under way, and holds new ones back no longer.
    await page.waitForTimeout(4500)
    if (first === 'delete') await send(page, 'bravo')
    await letGo()
    await expect(answers(page)).toHaveCount(0)
    await page.waitForTimeout(1000)
    expect(await saved(page)).toEqual([])
    await expect(line(page)).toHaveCount(0)
  })
}

test('a real full quota: the line, Settings and back, a file deleted, saved', async ({ page }) => {
  test.slow()
  // The browser's own quota, set before the app writes anything (set later, Chromium does not
  // hold IndexedDB to it).
  const QUOTA = 40_000_000
  const cdp = await page.context().newCDPSession(page)
  const origin = new URL(test.info().project.use.baseURL!).origin
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: QUOTA })
  // An answer too large for what will be left, and one that compression does not shrink.
  const long = randomBytes(300_000).toString('base64').replace(/.{80}/g, '$& ')
  await start(page, (c) =>
    c.stage !== 'planner' && c.stage !== 'replanner' && /bravo/.test(c.user)
      ? { text: `About bravo. ${long}` }
      : script(c),
  )
  await send(page, 'alpha')
  await expect.poll(() => saved(page)).toHaveLength(1)

  // Fill the browser through the Files panel: each size for as long as the browser takes it.
  const rows = page.locator('.awr-filelist__path')
  let files = 0
  /** False when the browser had no room for it, as the panel says. */
  const add = async (name: string, size: number) => {
    await page
      .getByTestId('workspace-upload')
      .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: randomBytes(size) })
    const refused = page.getByRole('alert').filter({ hasText: name })
    await expect
      .poll(async () => (await rows.count()) > files || (await refused.count()) > 0)
      .toBe(true)
    const taken = (await rows.count()) > files
    if (taken) files += 1
    return taken
  }
  await page.getByRole('button', { name: 'Show files' }).click()
  expect(await add('big.bin', 9_000_000)).toBe(true)
  expect(await add('spare.bin', 300_000)).toBe(true)
  for (const size of [8_000_000, 2_000_000, 500_000, 100_000]) {
    let n = 0
    while (n < 8 && (await add(`fill-${size}-${n}.bin`, size))) n += 1
  }
  // Room for the message as it is sent, never for the answer: full to the last byte, a write of
  // a kilobyte goes in or not by when the browser last tidied its files.
  await page.getByRole('button', { name: 'Delete /uploads/spare.bin' }).click()
  files -= 1
  await expect(rows).toHaveCount(files)

  await send(page, 'bravo')
  await expect(line(page)).toHaveAttribute('data-reason', 'full')
  await openSettings(page)
  await backToChat(page)
  await expect(line(page)).toHaveAttribute('data-reason', 'full')
  await expect(answers(page)).toHaveCount(2)
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page).getByRole('status')).toHaveText('Still not saved. The storage is full.')
  // The message was kept as it was sent; its answer did not fit.
  expect((await saved(page))[0]).toEqual([...whole.slice(0, 3), ''])

  // Room is made while this tab is in Settings: a file is deleted (in another tab: the files are
  // on the chat's screen).
  await openSettings(page)
  const other = await secondTab(page)
  await other.getByRole('button', { name: 'Show files' }).click()
  await other.getByRole('button', { name: 'Delete /uploads/big.bin' }).click()
  await expect(other.locator('.awr-filelist__path')).toHaveCount(files - 1)
  await other.close()

  // Back: it is tried once by itself - whole, and once.
  await backToChat(page)
  await expect(line(page)).toHaveCount(0)
  const chats = await saved(page)
  expect(chats).toHaveLength(1)
  expect(chats[0]!.slice(0, 3)).toEqual(whole.slice(0, 3))
  expect(chats[0]).toHaveLength(4)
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
  await expect(line(page)).not.toContainText('Reloading the page')
  // Left for a new chat, the line says what a reload would cost, with the copy before it.
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(line(page)).toContainText('Reloading the page loses them')
  await expect(line(page).getByRole('button')).toHaveText(['Open', 'Copy chat', 'Reload'])
  // "Reload" asks too.
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.accept()
  })
  await Promise.all([
    page.waitForEvent('load'),
    line(page).getByRole('button', { name: 'Reload' }).click(),
  ])
  expect(asked).toEqual(['beforeunload'])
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
      // A second one held, and a "Try again" that fails.
      await send(page, 'charlie')
      await line(page).getByRole('button', { name: 'Try again' }).click()
      await expect(line(page).getByRole('status')).toContainText('Still not saved.')
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${RENDERS}/unsaved-many-${scheme}-${name}.png` })
    })
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`renders: a chat left on a page out of date, ${scheme}, ${name}`, async ({ page }) => {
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
      await page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const r = indexedDB.open('agent-app-chats', 99)
            r.onsuccess = () => resolve()
            r.onerror = () => reject(r.error)
          }),
      )
      await send(page, 'bravo')
      const fresh = page.getByRole('button', { name: 'New chat' })
      if (!(await fresh.isVisible())) await page.getByRole('button', { name: 'Show chats' }).click()
      await fresh.click()
      await expect(line(page)).toContainText('Reloading the page loses them')
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${RENDERS}/unsaved-outdated-left-${scheme}-${name}.png` })
    })
  }
}
