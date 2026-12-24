/**
 * The move of the panel's data to the new storage, in a real Chromium with the unpacked extension:
 * one profile that the extension before the switch wrote through its own screens, then the build
 * with the switch in its folder (`install.ts`).
 */
import { expect, test, type Page } from '@playwright/test'
import type { Extension } from './extension.ts'
import {
  PREVIOUS,
  RELEASED,
  SWITCH,
  atRest,
  box,
  device,
  install,
  records,
  say,
  shown,
  writeData,
  type Install,
} from './install.ts'
import { openPanel, openSettings, panelPage } from './panel.ts'

test.describe.configure({ mode: 'default' })

let installed: Install
/** What the screens showed, and the old databases as they were left. */
let before: Record<string, unknown> = {}
let old: Record<string, unknown[]> = {}
let oldNames: string[] = []
/** The new storage after a move nothing got in the way of. */
let reference: Record<string, unknown> = {}

const MOVED = { 'agent-app': 4, 'agent-app-chats': 2, 'agent-app-store': 1 }

/** The new storage's rows, without what says when a row was written. */
const rows = async (page: Page) =>
  JSON.parse(
    JSON.stringify(await records(page, ['agent-app-store']), (name, value: unknown) =>
      name === 'updated_at' || name === 'change_seq' || name === '_i_touched' ? undefined : value,
    ),
  ) as Record<string, unknown>

const note = (page: Page) => page.evaluate(() => localStorage.getItem('agent-app:storage'))

/** A panel on the moved data: the move is over, nothing said about it. */
const movedPanel = async (ext: Extension) => {
  const panel = await panelPage(ext)
  await expect(box(panel)).toBeVisible({ timeout: 45_000 })
  expect(await note(panel)).toBe('moved')
  await expect(panel.getByTestId('storage-note')).toHaveCount(0)
  return panel
}

/** With every panel closed: moved, once, and the old databases as the old build left them. */
const moved = async (ext: Extension) => {
  for (const page of ext.context.pages())
    if (page.url().includes('/app/index.html')) await page.close()
  const rest = await atRest(ext)
  expect((await device(rest)).databases).toMatchObject(MOVED)
  expect(await records(rest, oldNames)).toEqual(old)
  expect(await rows(rest)).toEqual(reference)
  await rest.close()
}

/**
 * A panel whose move waits at its second file, with the page still answering: a transaction of the
 * test's own, taken in the middle of the move's, holds the files until `__release`.
 */
const heldPanel = async (ext: Extension) => {
  const panel = await ext.context.newPage()
  await panel.addInitScript(() => {
    let files = 0
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const db = this.transaction.db
      if (db.name === 'agent-app-store' && this.name === 'files' && ++files === 2) {
        const held = db.transaction(['files'], 'readwrite').objectStore('files')
        const spin = () => {
          held.count().onsuccess = () => {
            if (!(window as { __release?: boolean }).__release) spin()
          }
        }
        spin()
        console.log('test: held')
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key)
    }
  })
  const held = panel.waitForEvent('console', {
    predicate: (m) => m.text() === 'test: held',
    timeout: 45_000,
  })
  await panel.goto(ext.url('app/index.html'), { waitUntil: 'commit' })
  await held
  expect(await note(panel)).toBe('moving')
  return panel
}

/** `chrome.runtime.reload()`, as an update does: the unpacked folder is read again. */
const reloadExtension = async (ext: Extension, panel: Page) => {
  // An unpacked extension that reloads itself comes back only in developer mode.
  const manage = await ext.context.newPage()
  await manage.goto('chrome://extensions')
  await manage.evaluate(() =>
    (
      chrome as unknown as {
        developerPrivate: { updateProfileConfiguration: (o: object) => Promise<void> }
      }
    ).developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
  )
  const closed = panel.waitForEvent('close')
  await panel.evaluate(() => chrome.runtime.reload()).catch(() => {})
  await closed
  await expect(async () => {
    await manage.goto(ext.url('mic.html'), { timeout: 2_000 })
    await expect(manage.locator('#mic-allow')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await manage.close()
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  installed = install()
  installed.put(RELEASED)
  let ext = await installed.start()
  const panel = await openPanel(ext)
  await writeData(panel)
  before = await shown(panel)
  await panel.close()
  const rest = await atRest(ext)
  old = await records(rest)
  oldNames = Object.keys((await device(rest)).databases)
  expect((await device(rest)).databases['agent-app-store']).toBeUndefined()
  await rest.close()
  await installed.keep()

  installed.put(SWITCH)
  await installed.restore()
  ext = await installed.start()
  await (await movedPanel(ext)).close()
  reference = await rows(await atRest(ext))
  await installed.stop()
})

test.afterAll(async () => {
  await installed?.remove()
})

test.beforeEach(async () => {
  test.setTimeout(120_000)
  await installed.restore()
  installed.put(SWITCH)
})

test('what the extension before the switch wrote is moved, shown the same, and gone on with', async () => {
  const ext = await installed.start()
  const panel = await movedPanel(ext)
  expect(await shown(panel)).toEqual(before)
  await panel.close()
  await moved(ext)
  // The conversation goes on where it was, with the key in the vault where it was.
  const next = await movedPanel(ext)
  await say(next, 'alpha')
  expect(JSON.stringify(installed.calls().map((c) => c.user))).toContain('Tell me about charlie')
})

for (const stop of ['the panel is closed', 'the browser is killed', 'the extension is reloaded']) {
  test(`${stop} in the middle of the move: the next start ends the same`, async () => {
    let ext = await installed.start()
    const panel = await heldPanel(ext)
    if (stop === 'the panel is closed') await panel.close()
    else if (stop === 'the extension is reloaded') await reloadExtension(ext, panel)
    else {
      await installed.kill()
      ext = await installed.start()
    }
    const next = await movedPanel(ext)
    expect(await shown(next)).toEqual(before)
    await moved(ext)
  })
}

test('two panels at once: one moves, the other waits for it, and the data is there once', async () => {
  const ext = await installed.start()
  const first = await heldPanel(ext)
  const second = await panelPage(ext)
  await expect(second.getByText('Another tab of the app is working on your data')).toBeVisible()
  // Nothing to write with beside a move: no message box, and no "Not now" past the old data.
  await expect(box(second)).toHaveCount(0)
  await expect(second.getByRole('button', { name: 'Not now' })).toHaveCount(0)
  await first.evaluate(() => ((window as { __release?: boolean }).__release = true))
  await expect(box(first)).toBeVisible({ timeout: 45_000 })
  await expect(box(second)).toBeVisible({ timeout: 45_000 })
  expect(await shown(second)).toEqual(before)
  await moved(ext)
})

test('updated while a panel of the old build is open: Chrome closes it, and the next one moves', async () => {
  installed.put(RELEASED)
  const ext = await installed.start()
  const open = await panelPage(ext)
  await expect(box(open)).toBeVisible()
  await say(open, 'bravo')
  // The new build in the extension's folder, then the reload an update does.
  installed.put(SWITCH)
  await reloadExtension(ext, open)
  expect(open.isClosed()).toBe(true)
  const next = await movedPanel(ext)
  const chats = await shown(next)
  expect(chats['chats']).toEqual(before['chats'])
  expect(JSON.stringify(chats)).toContain('About bravo.')
  const rest = await atRest(ext)
  expect((await device(rest)).databases).toMatchObject(MOVED)
})

test('a build without the switch over moved data says so, and writes nothing', async () => {
  let ext = await installed.start()
  await (await movedPanel(ext)).close()
  const rest = await atRest(ext)
  const newSide = await rows(rest)
  const oldSide = await records(rest, oldNames)
  // What the rule "once on, on in every later release" is about: the switch left out again.
  installed.put(PREVIOUS)
  ext = await installed.start()
  const panel = await panelPage(ext)
  await expect(panel.getByTestId('outdated')).toBeVisible()
  await expect(box(panel)).toHaveCount(0)
  // Its button loads the panel again (no address to go to here), and it says the same.
  await panel.getByTestId('outdated').getByRole('button', { name: 'Reload' }).click()
  await expect(panel.getByText('This is still the older version')).toBeVisible()
  expect(panel.url()).toBe(ext.url('app/index.html'))
  await panel.close()
  const after = await atRest(ext)
  expect(await rows(after)).toEqual(newSide)
  expect(await records(after, oldNames)).toEqual(oldSide)
})

test('"Delete everything" on the new storage: the panel starts over', async () => {
  const ext = await installed.start()
  const panel = await movedPanel(ext)
  await openSettings(panel, 'App and data')
  await panel.getByRole('button', { name: 'Delete everything on this device' }).click()
  await panel
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything' })
    .click()
  await expect(
    panel.getByRole('heading', { name: 'Your assistant, in this browser' }),
  ).toBeVisible()
  expect(panel.url()).toBe(ext.url('app/index.html'))
  await panel.close()
  const rest = await atRest(ext)
  expect(JSON.stringify(await records(rest))).not.toContain('Tell me about')
})
