// The first start over what an older Studio kept (src/move.ts, src/studio-data.ts): its databases,
// written here as that build laid them out, are moved and shown; with no room, or while a run or
// another tab is in the way, the Studio says why and goes on with the old data.
import { readFileSync } from 'node:fs'
import { emptyPipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { expect, test, type Page } from './test.ts'
import { storedRows } from './stored.ts'

const ID = '00000000-0000-4000-8000-000000000001'
const NO_ROOM = 'e2e-no-room'

const BLANK = 'blank.html'
/** A page of the Studio's origin where nothing of the Studio runs. */
const blank = async (page: Page) => {
  await page.route(`**/studio/${BLANK}`, (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }),
  )
  await page.goto(BLANK)
}

/** `navigator.storage.estimate` says there is no room while the flag is set. */
const roomByFlag = (page: Page) =>
  page.addInitScript((flag) => {
    if (localStorage.getItem(flag)) {
      navigator.storage.estimate = async () => ({ usage: 0, quota: 10 })
    }
  }, NO_ROOM)

/** A pipeline with two versions, a run with a kept file, the workspace and a skill: version 3. */
const seed = async (page: Page, status: 'done' | 'running' = 'done') => {
  // Plain to Playwright's types: the document's own are too deep for them to follow.
  const document: unknown = { ...emptyPipelineDocument('kept'), title: 'Kept pipeline' }
  await blank(page)
  await page.evaluate(
    async ({ document, id, status }) => {
      const open = (name: string, upgrade: (db: IDBDatabase) => void) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open(name, 3)
          r.onupgradeneeded = () => upgrade(r.result)
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
      const put = (db: IDBDatabase, store: string, value: unknown, key?: string) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(store, 'readwrite')
          tx.objectStore(store).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const local = await open('agent-studio-local', (db) => {
        db.createObjectStore('pipelines', { keyPath: 'name' }).createIndex('id', 'id')
        db.createObjectStore('versions', { keyPath: ['name', 'version'] })
        db.createObjectStore('runs', { keyPath: 'runId' }).createIndex('pipeline', 'pipeline')
        db.createObjectStore('snapshots', { keyPath: ['runId', 'seq'] }).createIndex('run', 'runId')
        db.createObjectStore('blobs', { keyPath: 'hash' })
      })
      await put(local, 'pipelines', {
        name: 'kept',
        id,
        title: 'Kept pipeline',
        latestVersion: 2,
        createdAt: 1000,
        updatedAt: 2000,
      })
      for (const version of [1, 2]) {
        const at = version * 1000
        await put(local, 'versions', { name: 'kept', version, createdAt: at, document })
      }
      await put(local, 'runs', {
        runId: 'r-old',
        pipeline: 'kept',
        version: 2,
        input: 'An old request',
        status,
        createdAt: 3000,
        updatedAt: 3000,
        text: 'The old answer',
      })
      await put(local, 'snapshots', {
        runId: 'r-old',
        seq: 0,
        at: 3000,
        files: [{ path: '/old.txt', size: 3, mimeType: 'text/plain', updatedAt: 2900, hash: 'h1' }],
      })
      await put(local, 'blobs', {
        hash: 'h1',
        content: 'old',
        encoding: 'utf8',
        mimeType: 'text/plain',
      })
      local.close()
      const files = await open('agent-studio-files', (db) => {
        for (const name of ['keys', 'secrets', 'sessions', 'files', 'runs']) {
          db.createObjectStore(name)
        }
      })
      await put(
        files,
        'files',
        {
          path: '/old.txt',
          content: 'old',
          encoding: 'utf8',
          mimeType: 'text/plain',
          size: 3,
          updatedAt: 2900,
        },
        'studio:/old.txt',
      )
      files.close()
      localStorage.setItem(
        'agent-studio:skills',
        JSON.stringify([{ name: 'mine', description: 'My own', content: 'Do it my way.' }]),
      )
    },
    { document, id: ID, status },
  )
}

const versions = (page: Page) =>
  page.evaluate(async () =>
    Object.fromEntries((await indexedDB.databases()).map((d) => [d.name!, d.version!])),
  )

const banner = (page: Page) => page.getByRole('region', { name: 'Storage' })
const studio = (page: Page, version = 2) => page.goto(`pipeline/${ID}/v/${version}`)
const openRuns = async (page: Page) => {
  await page.getByRole('tab', { name: 'Runs' }).click()
  return page.locator('.st-table tbody tr').first()
}

test('what an older Studio kept is moved on the first start and shown', async ({ page }) => {
  await seed(page)
  await studio(page)
  await expect(page.getByLabel('Pipeline id')).toHaveValue('kept')
  await expect(banner(page)).toHaveCount(0)
  const row = await openRuns(page)
  await expect(row).toContainText('Done')
  await row.getByRole('button').click()
  await expect(page.getByTestId('run-answer')).toHaveText('The old answer')

  expect(await versions(page)).toMatchObject({
    'agent-studio-local': 5,
    'agent-studio-files': 4,
    'agent-studio-store': expect.any(Number),
  })
  const files = await storedRows(page, 'files')
  expect(files.filter((f) => f.ns === 'workspace.studio').map((f) => f.path)).toEqual(['/old.txt'])
  expect((await storedRows(page, 'skills')).map((s) => s.id)).toEqual(['mine'])
  // And it is all there after a reload.
  await page.reload()
  await expect(page.getByLabel('Pipeline id')).toHaveValue('kept')
})

test('no room: the Studio says so, works on the old data, and moves it later', async ({ page }) => {
  await roomByFlag(page)
  await seed(page)
  await page.evaluate((flag) => localStorage.setItem(flag, '1'), NO_ROOM)
  await studio(page)
  await expect(banner(page)).toContainText('MB free')
  await expect(banner(page)).toHaveAttribute('data-problem', 'no-room')
  // The old store opens its database after the page is drawn.
  await expect
    .poll(() => versions(page))
    .toMatchObject({ 'agent-studio-local': 4, 'agent-studio-files': 3 })
  expect((await versions(page))['agent-studio-store']).toBeUndefined()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    banner(page).getByRole('button', { name: 'Download my pipelines' }).click(),
  ])
  const json = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    pipelines: { name: string; versions: unknown[] }[]
  }
  expect(json.pipelines.map((p) => [p.name, p.versions.length])).toEqual([['kept', 2]])

  // An edit in the old data: a third version.
  await page.locator('.st-editor .awr-canvas__node .awr-pnode').first().click()
  await page.locator('.awr-pipeline__inspector textarea').first().fill('Written without room.')
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.locator('.st-notice')).toContainText('Saved kept v3')

  await page.evaluate((flag) => localStorage.removeItem(flag), NO_ROOM)
  await banner(page).getByRole('button', { name: 'Retry' }).click()
  await expect(banner(page)).toHaveCount(0)
  await expect(page.getByLabel('Pipeline id')).toBeVisible()
  const saved = (await storedRows(page, 'kv')).filter((r) => r.ns === 'pipelines.documents')
  expect(saved).toHaveLength(3)
  expect(saved.some((r) => String(r.json).includes('Written without room.'))).toBe(true)
})

test('a run another tab is going on with is waited for, then asked about', async ({
  page,
  context,
}) => {
  await seed(page, 'running')
  const other = await context.newPage()
  await blank(other)
  await other.evaluate(
    () =>
      new Promise<void>((held) => {
        void navigator.locks.request('agent-studio:run:r-old', () => {
          held()
          return new Promise<void>(() => {})
        })
      }),
  )
  await studio(page)
  await expect(banner(page)).toHaveAttribute('data-problem', 'run-live')
  await other.close()
  await banner(page).getByRole('button', { name: 'Retry' }).click()
  await expect(banner(page)).toHaveAttribute('data-problem', 'run-unsure')
  await banner(page)
    .getByRole('button', { name: /move now/ })
    .click()
  await expect(banner(page)).toHaveCount(0)
  await expect(await openRuns(page)).toContainText('Interrupted')
})

test('a tab on the old data keeps a second one off the move', async ({ page, context }) => {
  await roomByFlag(page)
  await seed(page)
  await page.evaluate((flag) => localStorage.setItem(flag, '1'), NO_ROOM)
  await studio(page)
  await expect(banner(page)).toHaveAttribute('data-problem', 'no-room')
  await page.evaluate((flag) => localStorage.removeItem(flag), NO_ROOM)

  const second = await context.newPage()
  await studio(second)
  await expect(banner(second)).toHaveAttribute('data-problem', 'other-tab')
  await expect(second.getByLabel('Pipeline id')).toHaveValue('kept')

  await page.close()
  await banner(second).getByRole('button', { name: 'Retry' }).click()
  await expect(banner(second)).toHaveCount(0)
  await expect(second.getByLabel('Pipeline id')).toHaveValue('kept')
})
