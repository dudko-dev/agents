/**
 * A page older than the data on the device (`state/outdated.ts`, `ui/OutdatedPage.tsx`): every
 * database is raised by one, as a newer build does when it takes them over. The page says so,
 * offers "Reload" and nothing else, and writes nothing. With a real service worker that holds this
 * build: "Reload" takes the new one.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, sidewaysScroll } from './providers.ts'
import { expect, test } from './test.ts'
import { MOVES } from './saved.ts'

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const firstRun = (page: Page) =>
  page.getByRole('heading', { name: 'Your assistant, in this browser' })
const screen = (page: Page) => page.getByTestId('outdated')
const reload = (page: Page) => screen(page).getByRole('button', { name: 'Reload' })

/** Connected, one chat with an answer. */
const start = async (page: Page) => {
  await mockGemini(page)
  await page.goto(page.url().startsWith('http') ? page.url() : './')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await box(page).fill('Keep this: the gate code is by the shed.')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toHaveText('Hello.')
}

/** Every database of the origin one up, from a document that runs nothing of the app. */
const raise = (page: Page) =>
  page.evaluate(async () => {
    for (const { name, version } of await indexedDB.databases()) {
      await new Promise<void>((ok, ko) => {
        const r = indexedDB.open(name!, version! + 1)
        r.onsuccess = () => {
          r.result.close()
          ok()
        }
        r.onerror = () => ko(r.error)
      })
    }
  })

/** What the device holds: every database's version and keys, and localStorage. */
const holds = (page: Page) =>
  page.evaluate(async () => {
    const out: Record<string, unknown> = {}
    for (const { name, version } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(name!)
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
      const stores: Record<string, string> = {}
      for (const store of db.objectStoreNames) {
        stores[store] = await new Promise<string>((ok) => {
          const r = db.transaction(store).objectStore(store).getAllKeys()
          r.onsuccess = () => ok(JSON.stringify(r.result))
        })
      }
      db.close()
      out[name!] = { version, stores }
    }
    return { databases: out, local: { ...localStorage } }
  })

/**
 * The screen in the standard look (dark) and in a light one, at a desktop's and a phone's size: the
 * person's saved look holds here too. `OUTDATED_RENDERS=<dir>` keeps the pictures.
 */
const render = async (page: Page, other: Page, name: string) => {
  const dir = process.env.OUTDATED_RENDERS
  for (const look of ['standard', 'paper'] as const) {
    await other.evaluate((appearance) => {
      const key = 'agent-app:settings'
      const kept = JSON.parse(localStorage.getItem(key) ?? '{}') as object
      localStorage.setItem(key, JSON.stringify({ ...kept, appearance }))
    }, look)
    await page.reload()
    await expect(screen(page)).toBeVisible()
    for (const [kind, width, height] of [
      ['desktop', 1280, 800],
      ['phone', 390, 760],
    ] as const) {
      await page.setViewportSize({ width, height })
      expect(await sidewaysScroll(page)).toBe(0)
      const button = (await reload(page).boundingBox())!
      expect(button.y + button.height).toBeLessThanOrEqual(height)
      expect(button.height).toBeGreaterThanOrEqual(kind === 'phone' ? 40 : 24)
      if (!dir) continue
      mkdirSync(dir, { recursive: true })
      const theme = look === 'standard' ? 'dark' : 'light'
      await page.screenshot({ path: join(dir, `${name}-${kind}-${theme}.png`) })
    }
  }
}

// With the storage switch a start chooses its side before it draws, and reads none of the person's
// data for that: the new store's two marks, how many records each old database holds (opened
// without a version, never read), the keys' database at the version the move left it, and the app's
// own settings, which say how to draw. Without the switch: nothing at all.
const OLD_STORES: [string, string[]][] = [
  ['agent-app', ['sessions', 'runs', 'files', 'secrets']],
  ['agent-app-files', ['files']],
  ['agent-app-lessons', ['files']],
  ['agent-app-skills', ['files']],
  ['agent-app-chats', ['chats']],
  ['agent-app-models', ['models']],
  ['agent-app-memory', ['facts']],
  ['agent-app-voices', ['clips']],
  ['agent-app-knowledge', ['vectors']],
]
const CHOOSING = MOVES
  ? [
      'open agent-app-store 1',
      'get agent-app-store/meta ["schema_version"]',
      'get agent-app-store/import_state ["idb:@complete"]',
      ...OLD_STORES.flatMap(([db, stores]) => [
        `open ${db} null`,
        ...stores.map((store) => `count ${db}/${store} null`),
      ]),
      'open agent-app 4',
      ...['app', 'last-backup', 'previous-window'].map(
        (key) => `get agent-app-store/kv ["local","settings","${key}"]`,
      ),
    ]
  : []
/** Out of date: not even that much once it knows. */
const OVERTAKEN: string[] = []

test('every database raised: the open window says it is out of date, offers Reload and writes nothing', async ({
  page,
  context,
}) => {
  await start(page)
  const other = await context.newPage()
  await other.goto('./favicon.svg')
  await raise(other)

  // It heard of the raise, started again, and found itself older than the data.
  await expect(screen(page)).toBeVisible()
  await expect(screen(page).getByRole('heading', { level: 1 })).toHaveText(
    'This page is out of date.',
  )
  await expect(screen(page)).toContainText('Your data is still here, on this device.')
  await expect(screen(page).getByRole('status')).toHaveText('')
  await expect(firstRun(page)).toHaveCount(0)
  await expect(page.getByRole('button')).toHaveCount(1)

  const before = await holds(other)
  expect(Object.keys(before.databases).length).toBeGreaterThan(2)

  // Loaded again it says the same; "Reload" brings the same build back, and then it says what else
  // to do, without going round.
  await page.reload()
  await expect(screen(page)).toBeVisible()
  await expect(screen(page).getByRole('status')).toHaveText('')
  let loads = 0
  page.on('load', () => loads++)
  await reload(page).click()
  await expect(screen(page).getByRole('status')).toContainText('This is still the older version.')
  await page.waitForTimeout(3000)
  expect(loads).toBe(1)
  expect(await holds(other)).toEqual(before)

  await render(page, other, 'outdated-still')
  await page.evaluate(() => sessionStorage.clear())
  await render(page, other, 'outdated')
})

test('a start opens no database before it draws, and a busy "Reload" keeps the focus', async ({
  page,
  context,
}) => {
  // Every open and every read asked while the page's own HTML still stands: nothing of the app is
  // drawn yet. An open at a number there would stand in line before the app's own, which then hears
  // nothing of another tab holding a database (e2e/semantic-search.spec.ts).
  await page.addInitScript(() => {
    const early: string[] = []
    Object.assign(window, { early })
    const drawing = () => document.querySelector('#root .app-intro') !== null
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name: string, version?: number) {
      if (drawing()) early.push(`open ${name} ${version ?? null}`)
      return version === undefined ? open.call(this, name) : open.call(this, name, version)
    }
    type Read = (this: IDBObjectStore | IDBIndex, ...args: unknown[]) => IDBRequest
    for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      const methods = proto as unknown as Record<string, Read>
      for (const read of ['get', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count']) {
        const real = methods[read]!
        methods[read] = function (this: IDBObjectStore | IDBIndex, ...args: unknown[]) {
          const store = this instanceof IDBIndex ? this.objectStore : this
          if (drawing()) {
            const key = args[0] === undefined ? null : args[0]
            early.push(`${read} ${store.transaction.db.name}/${store.name} ${JSON.stringify(key)}`)
          }
          return real.apply(this, args)
        }
      }
    }
  })
  const early = () => page.evaluate(() => (window as unknown as { early: string[] }).early)
  await start(page)
  await page.reload()
  await expect(box(page)).toBeVisible()
  expect(await early()).toEqual(CHOOSING)

  const other = await context.newPage()
  await other.goto('./favicon.svg')
  await raise(other)
  await expect(screen(page)).toBeVisible()
  expect(await early()).toEqual(OVERTAKEN)
  // The update never answers: the button stays busy, focused, and a second press does nothing.
  await page.evaluate(() => {
    let asked = 0
    navigator.serviceWorker.getRegistration = () => {
      Object.assign(window, { asked: ++asked })
      return new Promise(() => {})
    }
  })
  await reload(page).focus()
  await page.keyboard.press('Enter')
  await expect(reload(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(reload(page)).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1)
})

/** The built app under /app/, as three servers in turn: this build, none, a newer build. */
const serve = async (mode: () => 'old' | 'down' | 'new') => {
  const dist = resolve(import.meta.dirname, '..', 'dist')
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
    '.gz': 'application/gzip',
  }
  const server: Server = createServer((req, res) => {
    if (mode() === 'down') return void req.socket.destroy()
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname)
    let file = join(dist, path.replace(/^\/app\/?/, ''))
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory())
      file = join(dist, 'index.html')
    const headers = {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    }
    res.writeHead(200, headers)
    if (mode() === 'new' && file.endsWith('index.html'))
      return void res.end(
        readFileSync(file, 'utf8').replace(
          '</head>',
          '<meta name="e2e-build" content="new"></head>',
        ),
      )
    if (mode() === 'new' && file.endsWith('sw.js'))
      return void res.end(readFileSync(file, 'utf8').replace(versionOf(dist), NEXT))
    createReadStream(file).pipe(res)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`
  return { url, server, version: versionOf(dist) }
}

const NEXT = '0123456789abcdef'
/** The plan's version as `sw.js` carries it (the name of the shell's cache). */
const versionOf = (dist: string): string =>
  /"version":"([0-9a-f]{16})"/.exec(readFileSync(join(dist, 'sw.js'), 'utf8'))![1]!

test.describe('with the service worker holding this build', () => {
  test.use({ serviceWorkers: 'allow' })

  test('out of date and offline it says what to do; with a newer build there, Reload takes it, worker and all', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    let mode: 'old' | 'down' | 'new' = 'old'
    const { url, server, version } = await serve(() => mode)
    try {
      await page.goto(url)
      await page.evaluate(() => navigator.serviceWorker.ready)
      await start(page)
      await expect
        .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
        .toBe(true)
      const other = await context.newPage()
      await other.goto(`${url}favicon.svg`)
      await raise(other)
      await other.close()
      await expect(screen(page)).toBeVisible()

      // No server: the page comes from the worker's copy of this build.
      mode = 'down'
      await page.reload()
      await expect(screen(page)).toBeVisible()
      await reload(page).click()
      await expect(screen(page).getByRole('status')).toContainText('make sure you are online')

      // A newer build is there. "Reload" lets its worker take over, so the old copy is gone:
      // with the server away again, it is the newer page that comes.
      mode = 'new'
      const loaded = page.waitForEvent('load')
      await reload(page).click()
      await loaded
      await expect(page.locator('meta[name="e2e-build"]')).toHaveCount(1)
      await expect
        .poll(() => page.evaluate(() => caches.keys()))
        .toEqual([`agent-app-shell-${NEXT}`])
      expect(version).not.toBe(NEXT)
      mode = 'down'
      await page.reload()
      await expect(page.locator('meta[name="e2e-build"]')).toHaveCount(1)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})
