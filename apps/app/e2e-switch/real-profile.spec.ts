/**
 * The switch over ONE profile that the release before wrote through its own screens
 * (`profile.ts`), copied for each test and run in a browser of its own: the move compared old
 * against new on the screens and in the backup, then the move interrupted at each kind of point
 * and started again, to the same end with the old data as it was.
 */
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, readlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserContext, Page, PlaywrightWorkerArgs } from '@playwright/test'
import { isOutdated } from '../src/models/tiers.ts'
import { comparable, listsRead, modelLists, type ModelList } from '../e2e/model-lists.ts'
import { mockGemini } from '../e2e/providers.ts'
import { startLocalMcpServer, type LocalMcpServer } from '../e2e/servers.ts'
import { expect, test } from '../e2e/test.ts'
import { answers, box } from './app.ts'
import { oldBuild } from './builds.ts'
import {
  MCP_HEADER,
  OLD,
  asBackedUpNow,
  asReadNow,
  backup,
  openChat,
  profileScript,
  records,
  screens,
  writeProfile,
} from './profile.ts'

const PREINSTALLED = '/opt/pw-browsers/chromium'
// Chromium's full build, not the headless shell a launch gets by default: the shell writes no
// lock file naming its process, which the kills below read.
const BUILD = existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : { channel: 'chromium' }

type Playwright = PlaywrightWorkerArgs['playwright']

test.skip(({ browserName }) => browserName !== 'chromium', 'profiles on disk, and processes killed')

let root = ''
let mcp: LocalMcpServer
/** The old data as the release left it. */
let before: Record<string, unknown> = {}
let shown: Record<string, unknown> = {}
let backedUp: Awaited<ReturnType<typeof backup>> = { entries: {}, times: [] }
/** The new store after a move nothing got in the way of. */
let reference: Record<string, unknown> = {}

/** A browser over a profile directory, closed after `use` (unless it was killed meanwhile). */
const browse = async <T>(
  playwright: Playwright,
  dir: string,
  baseURL: string,
  use: (context: BrowserContext) => Promise<T>,
): Promise<T> => {
  const context = await playwright.chromium.launchPersistentContext(dir, {
    ...BUILD,
    baseURL,
    serviceWorkers: 'block',
    locale: 'en-US',
  })
  try {
    return await use(context)
  } finally {
    await context.close().catch(() => {})
  }
}

/** A page of the origin that runs no code of the app, to read what the profile holds. */
const atRest = async (context: BrowserContext) => {
  const page = await context.newPage()
  await page.goto('favicon.svg')
  return page
}

const appPage = async (context: BrowserContext) => {
  const page = await context.newPage()
  await mockGemini(page, profileScript)
  return page
}

const note = (page: Page) => page.evaluate(() => localStorage.getItem('agent-app:storage'))

/** The build with the switch opened, and its move at its end. */
const moved = async (context: BrowserContext) => {
  const page = await appPage(context)
  await page.goto('./')
  await expect.poll(() => note(page), { timeout: 30_000 }).toBe('moved')
  await expect(box(page)).toBeVisible()
  await listsRead(() => records(page, ['agent-app-store']))
  return page
}

/** The new store's rows, to compare (`model-lists.ts`). */
const rows = async (page: Page) => comparable(await records(page, ['agent-app-store']))

/** The same rows but the model lists', which a test compares by themselves. */
const withoutLists = (all: Record<string, unknown>) => ({
  ...all,
  'agent-app-store.kv': (all['agent-app-store.kv'] as [unknown, { ns: string }][]).filter(
    ([, row]) => row.ns !== 'models',
  ),
})

/** What the app asks Google for its model list. */
const MODEL_LIST = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'

test.beforeAll(async ({ playwright, baseURL }) => {
  test.setTimeout(180_000)
  root = mkdtempSync(join(tmpdir(), 'switch-profile-'))
  mcp = await startLocalMcpServer({ cors: '*', requireAuth: true })
  mcp.validTokens.add(MCP_HEADER)
  const template = join(root, 'written')
  await browse(playwright, template, baseURL!, async (context) => {
    // A page the test serves from disk has no address of its own: to reach the MCP server on
    // this machine it is asked for the permission a public page would be.
    await context.grantPermissions(['local-network-access'])
    const page = await context.newPage()
    await oldBuild(page)
    await writeProfile(page, mcp.url)
    await page.reload()
    shown = await screens(page)
    backedUp = await backup(page)
  })
  await browse(playwright, template, baseURL!, async (context) => {
    before = await records(await atRest(context), OLD)
  })
  cpSync(template, join(root, 'reference'), { recursive: true })
  await browse(playwright, join(root, 'reference'), baseURL!, async (context) => {
    await (await moved(context)).close()
    reference = await rows(await atRest(context))
  })
})

test.afterAll(async () => {
  await mcp?.close()
  if (root) rmSync(root, { recursive: true, force: true })
})

/**
 * The old data as the release left it, record for record. A database it never made (no voice was
 * ever cloned) is made by the move's raise, and is empty.
 */
const oldAsLeft = (now: Record<string, unknown>, left = before) => {
  const made = Object.keys(now).filter((store) => !(store in left))
  for (const store of made) expect(now[store], store).toEqual([])
  expect(Object.fromEntries(Object.entries(now).filter(([store]) => store in left))).toEqual(left)
}

const copy = (name: string) => {
  const dir = join(root, name)
  cpSync(join(root, 'written'), dir, { recursive: true })
  return dir
}

test('what the release before wrote reads the same after the move, on the screens and in the backup', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(180_000)
  // Every kind of record is there to be compared. (The app keeps no run records and, here, no
  // voice: those two stores of the move are the package's tests' alone.)
  for (const store of [
    'agent-app-chats.chats',
    'agent-app.keys',
    'agent-app.secrets',
    'agent-app.sessions',
    'agent-app-files.files',
    'agent-app-lessons.files',
    'agent-app-skills.files',
    'agent-app-memory.facts',
    'agent-app-models.models',
    'agent-app-knowledge.vectors',
  ])
    expect((before[store] as unknown[] | undefined)?.length, store).toBeGreaterThan(0)
  await browse(playwright, copy('compared'), baseURL!, async (context) => {
    const page = await moved(context)
    await expect(page.getByTestId('storage-note')).toHaveCount(0)
    expect(await screens(page)).toEqual(asReadNow(shown))
    const after = await backup(page)
    expect(after.entries).toEqual(asBackedUpNow(backedUp.entries))
    // The one difference (the package's README): the new store stamps a file's time itself, so a
    // moved file says the day of the move. The old time is kept beside it.
    expect(after.times).toHaveLength(5)
    expect(Math.min(...after.times)).toBeGreaterThan(Math.max(...backedUp.times))
    // The conversation goes on where it was: the model is given what was said before the move.
    const gemini = await mockGemini(page, profileScript)
    await openChat(page, 'Tell me about alpha')
    await box(page).fill('And what did I ask first?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(answers(page).last()).toContainText('Answer to: And what did I ask first?.')
    expect(JSON.stringify(gemini.calls.map((c) => c.user))).toContain('Tell me about alpha')
    await page.close()
    oldAsLeft(await records(await atRest(context), OLD))
  })
})

// ── interrupted ─────────────────────────────────────────────────────────────

/** Where the move is when the page stops dead: what it is about to write. */
const POINTS = [
  'the note that it is moving, before a version is raised',
  'the first chat',
  'the second file',
  'between the settings and the text they are compared with',
  'the marker that it is complete',
  'the note that it moved, after the marker',
] as const
type Point = (typeof POINTS)[number]

/** The page hangs at `point`, for good; resolves once it has. */
const stopAt = async (page: Page, point: Point) => {
  const stopped = page.waitForEvent('console', {
    predicate: (m) => m.text() === 'test: stopped',
    timeout: 45_000,
  })
  await page.addInitScript((at) => {
    const halt = () => {
      console.log('test: stopped')
      for (;;) {
        // Until the tab or the browser is gone.
      }
    }
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      set.call(this, key, value)
      if (key !== 'agent-app:storage') return
      if (at === 'the note that it is moving, before a version is raised' && value === 'moving')
        halt()
    }
    if (at === 'the note that it moved, after the marker') {
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'agent-app:storage' && value === 'moved') halt()
        set.call(this, key, value)
      }
    }
    let files = 0
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.transaction.db.name === 'agent-app-store') {
        const row = value as Record<string, unknown>
        const text = JSON.stringify(row)
        if (at === 'the first chat' && this.name === 'chats') halt()
        if (at === 'the second file' && this.name === 'files' && ++files === 2) halt()
        if (
          at === 'between the settings and the text they are compared with' &&
          this.name === 'kv' &&
          text.includes('"previous-window"')
        )
          halt()
        if (at === 'the marker that it is complete' && text.includes('idb:@complete')) halt()
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key)
    }
  }, point)
  return () => stopped
}

/** The browser over `dir` ended as a crash ends it: every process of its group, at once. */
const kill = async (context: BrowserContext, dir: string) => {
  const gone = new Promise<void>((resolve) => context.once('close', () => resolve()))
  const pid = Number(readlinkSync(join(dir, 'SingletonLock')).split('-').pop())
  expect(pid).toBeGreaterThan(1)
  process.kill(-pid, 'SIGKILL')
  await gone
}

/** A later start over the same profile: moved, to what an uninterrupted move gives. */
const sameEnd = (playwright: Playwright, dir: string, baseURL: string) =>
  browse(playwright, dir, baseURL, async (context) => {
    const page = await moved(context)
    await expect(page.getByTestId('storage-note')).toHaveCount(0)
    await page.close()
    const rest = await atRest(context)
    expect(await rows(rest)).toEqual(reference)
    oldAsLeft(await records(rest, OLD))
  })

for (const point of POINTS) {
  test(`the browser killed at ${point}: started again, the same end`, async ({
    playwright,
    baseURL,
  }) => {
    test.setTimeout(120_000)
    const dir = copy(`killed-${POINTS.indexOf(point)}`)
    await browse(playwright, dir, baseURL!, async (context) => {
      const page = await appPage(context)
      const stopped = await stopAt(page, point)
      await page.goto('./', { waitUntil: 'commit' })
      await stopped()
      await kill(context, dir)
    })
    await sameEnd(playwright, dir, baseURL!)
  })
}

test('the tab closed in the middle of the files: opened again, the same end', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000)
  const dir = copy('closed')
  await browse(playwright, dir, baseURL!, async (context) => {
    // Another page keeps the browser while the tab goes.
    await atRest(context)
    const page = await appPage(context)
    const stopped = await stopAt(page, 'the second file')
    await page.goto('./', { waitUntil: 'commit' })
    await stopped()
    await page.close()
    const next = await moved(context)
    await next.close()
    const rest = await atRest(context)
    expect(await rows(rest)).toEqual(reference)
    oldAsLeft(await records(rest, OLD))
  })
})

test('offline from the first byte of the move to its end: moved, nothing asked of the network', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000)
  const dir = copy('offline')
  await browse(playwright, dir, baseURL!, async (context) => {
    const asked: string[] = []
    const origin = new URL(baseURL!).origin
    context.on('request', (r) => {
      if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) asked.push(r.url())
    })
    const page = await context.newPage()
    // The app's own files come from the test (no service worker here); nothing else comes at all.
    await page.route(`${origin}/**`, async (route) => {
      const response = await fetch(route.request().url())
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      })
    })
    await context.setOffline(true)
    await page.goto('./')
    await expect.poll(() => note(page), { timeout: 30_000 }).toBe('moved')
    await expect(box(page)).toBeVisible()
    expect(await page.evaluate(() => navigator.onLine)).toBe(false)
    // The move asks for nothing. A list the release stored under an earlier schema is asked for
    // again once the app is open: the one request that may be tried, and only then.
    const released = (before['agent-app-models.models'] as [unknown, ModelList][]).map(
      ([, record]) => record,
    )
    const again = released.some((r) => isOutdated(r.listing)) ? [MODEL_LIST] : []
    expect(asked.filter((url) => !url.startsWith(mcp.url) && !again.includes(url))).toEqual([])
    await page.close()
    await context.setOffline(false)
    const rest = await atRest(context)
    // Nothing could be read again: the new store has the release's list as it was, to its time.
    const stored = await records(rest, ['agent-app-store'])
    expect(modelLists(stored)).toEqual(released)
    expect(withoutLists(comparable(stored))).toEqual(withoutLists(reference))
    oldAsLeft(await records(rest, OLD))
  })
})

test('a tab of the release before left open with a draft, the browser killed mid-move: the same end', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(150_000)
  const dir = copy('old-tab')
  await browse(playwright, dir, baseURL!, async (context) => {
    const old = await appPage(context)
    await oldBuild(old)
    await old.goto('./')
    await box(old).fill('half a thought')
    const page = await appPage(context)
    const stopped = await stopAt(page, 'the second file')
    await page.goto('./', { waitUntil: 'commit' })
    await stopped()
    await kill(context, dir)
  })
  await sameEnd(playwright, dir, baseURL!)
})

test('an answer being written in a tab of the release before, the browser killed while the move waits: moved at the next start, the turn kept', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(150_000)
  const dir = copy('run')
  await browse(playwright, dir, baseURL!, async (context) => {
    const old = await appPage(context)
    await oldBuild(old)
    await old.goto('./')
    await openChat(old, 'Tell me about alpha')
    await old.route('https://generativelanguage.googleapis.com/**', async (route) => {
      if (route.request().method() === 'POST') return
      await route.fallback()
    })
    await box(old).fill('And what did I ask first?')
    await old.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(old.locator('.awr-msg.is-pending')).toHaveCount(1)
    const page = await appPage(context)
    await page.goto('./')
    await expect(page.getByTestId('switch-waiting-run')).toBeVisible()
    // The release saves the turn while it is answered: then the crash.
    await expect
      .poll(async () => JSON.stringify(await records(old, ['agent-app-chats'])))
      .toContain('And what did I ask first?')
    await kill(context, dir)
  })
  let left: Record<string, unknown> = {}
  await browse(playwright, dir, baseURL!, async (context) => {
    left = await records(await atRest(context), OLD)
  })
  await browse(playwright, dir, baseURL!, async (context) => {
    const page = await moved(context)
    await openChat(page, 'Tell me about alpha')
    await expect(page.getByText('And what did I ask first?')).toBeVisible()
    await expect(page.locator('.awr-msg__interrupted')).toHaveCount(1)
    await page.close()
    oldAsLeft(await records(await atRest(context), OLD), left)
  })
})

// ── the way forward ─────────────────────────────────────────────────────────

interface Lacking {
  id: string
  store: string
  label: string
  deleted: boolean
}

/** The script of the recovery plan (MAINTAINERS.md), built as the plan says. */
const recoveryScript = () => {
  execSync('pnpm run build:recovery', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'pipe',
  })
  return readFileSync(new URL('../dist-recovery/recovery.js', import.meta.url), 'utf8')
}

/** Rows gone from the new store with no trace left of them: a loss of each kind of record. */
const lose = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-store')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const gone: Record<string, number> = {}
    const drop = (store: string, which: (row: Record<string, unknown>, text: string) => boolean) =>
      new Promise<unknown[]>((resolve, reject) => {
        const rows: unknown[] = []
        const t = db.transaction(store, 'readwrite')
        t.objectStore(store).openCursor().onsuccess = (e) => {
          const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!cursor) return
          const row = cursor.value as Record<string, unknown>
          if (which(row, JSON.stringify(row))) {
            cursor.delete()
            rows.push(row)
            gone[store] = (gone[store] ?? 0) + 1
          }
          cursor.continue()
        }
        t.oncomplete = () => resolve(rows)
        t.onerror = () => reject(t.error)
      })
    const [chat] = (await drop('chats', (_, text) => text.includes('Write down the seeds'))) as {
      id: string
    }[]
    await drop('messages', (row) => row['chat_id'] === chat!.id)
    await drop('session_messages', (row) => row['session_id'] === chat!.id)
    await drop('messages', (_, text) => text.includes('Answer to: Tell me about bravo.'))
    await drop('files', (row) => row['path'] === '/uploads/notes.md')
    await drop('skills', (row) => row['id'] === 'house-style')
    await drop('lessons', (row) => row['id'] === 'watering-days')
    await drop('memory_facts', (_, text) => text.includes('Grows tomatoes'))
    db.close()
    return gone
  })

test('the way forward: what was lost from a moved profile is listed apart from what was deleted, and comes back', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(240_000)
  const recovery = recoveryScript()
  const run = <T>(page: Page, call: string) =>
    page.evaluate(`window.agentAppRecovery.${call}`) as Promise<T>
  await browse(playwright, copy('recovered'), baseURL!, async (context) => {
    const page = await moved(context)
    // The person deletes a chat, a file and a note: these are not losses.
    await page.getByRole('button', { name: 'Delete the chat: Add one and two' }).click()
    const confirm = page.getByRole('button', { name: 'Delete', exact: true })
    if (await confirm.isVisible()) await confirm.click()
    await expect(page.locator('.awr-history__title')).toHaveCount(4)
    await page.getByRole('button', { name: 'Show files' }).click()
    await page.getByRole('button', { name: 'Delete /uploads/photo.png' }).click()
    if (await confirm.isVisible()) await confirm.click()
    await expect(page.locator('.awr-filelist__path')).toHaveCount(4)
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Memory' }).click()
    await page.getByRole('button', { name: 'Delete: The garden project is due in May' }).click()
    if (await confirm.isVisible()) await confirm.click()
    await expect(page.getByTestId('memory-count')).toContainText('Notes: 1 of')
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await page.reload()
    const wanted = { screens: await screens(page), backup: (await backup(page)).entries }
    await page.close()

    const rest = await atRest(context)
    expect(await lose(rest)).toEqual({
      chats: 1,
      messages: 3,
      session_messages: 2,
      files: 1,
      skills: 1,
      lessons: 1,
      memory_facts: 1,
    })
    await rest.close()

    const again = await moved(context)
    await again.evaluate(recovery)
    const listed = await run<Lacking[]>(again, 'list()')
    const chat = listed.find((l) => l.label === 'Write down the seeds')!
    const id = (JSON.parse(chat.id) as string[])[1]!
    expect(listed.map((l) => [l.store, l.label, l.deleted]).sort()).toEqual([
      ['agent-app-chats.chats', 'Add one and two', true],
      [
        'agent-app-chats.chats',
        'Tell me about alpha: assistant: Answer to: Tell me about bravo.',
        false,
      ],
      ['agent-app-chats.chats', 'Write down the seeds', false],
      ['agent-app-files.files', '/uploads/notes.md', false],
      ['agent-app-files.files', '/uploads/photo.png', true],
      ['agent-app-lessons.files', '/lessons/watering-days/SKILL.md', false],
      ['agent-app-memory.facts', 'Grows tomatoes', false],
      ['agent-app-memory.facts', 'The garden project is due in May', true],
      ['agent-app-skills.files', '/house-style/SKILL.md', false],
      // A transcript is told by its chat's id.
      ['agent-app.sessions', id, false],
    ])
    const picked = listed.filter((l) => !l.deleted).map((l) => l.id)
    const done = await run<{ restored: string[]; failed: unknown[] }>(
      again,
      `restore(${JSON.stringify(picked)})`,
    )
    expect(done).toEqual({ restored: picked, failed: [] })
    await again.reload()
    expect(await screens(again)).toEqual(wanted.screens)
    expect((await backup(again)).entries).toEqual(wanted.backup)
    await again.evaluate(recovery)
    expect((await run<Lacking[]>(again, 'list()')).filter((l) => !l.deleted)).toEqual([])
    await again.close()
    oldAsLeft(await records(await atRest(context), OLD))
  })
})

// ── the other apps of the origin ────────────────────────────────────────────

/** The databases, keys and caches of /demo/, /studio/ and /app-flutter/, by their names. */
const OTHER_DATABASES = [
  'agent-web',
  'agent-web-demo-chats-notes',
  'agent-web-demo-chats-mcp',
  'agent-web-react',
  'agent-studio',
  'agent-studio-files',
  'agent-studio-local',
  'dudko-agent-demo.db',
  'dudko-agent-demo-store',
  'dudko-agent-demo-vault',
  'dudko-agent-demo-mcp-vault',
]
const OTHER_KEYS = [
  'agent-web-demo:settings',
  'agent-studio:settings',
  'agent-studio:last-project',
  'flutter.dudko-agent-demo',
]
const OTHER_CACHES = ['dudko-agent-demo-device-models', 'webllm/model', 'transformers-cache']

const writeOthers = (page: Page) =>
  page.evaluate(
    async ([databases, keys, caches_]) => {
      for (const name of databases!) {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open(name, 7)
          r.onupgradeneeded = () => r.result.createObjectStore('rows')
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
        await new Promise<void>((resolve, reject) => {
          const t = db.transaction('rows', 'readwrite')
          t.objectStore('rows').put({ of: name }, 'one')
          t.oncomplete = () => resolve()
          t.onerror = () => reject(t.error)
        })
        db.close()
      }
      for (const key of keys!) localStorage.setItem(key, `value of ${key}`)
      for (const name of caches_!)
        await (await caches.open(name)).put('/demo/kept', new Response(`bytes of ${name}`))
    },
    [OTHER_DATABASES, OTHER_KEYS, OTHER_CACHES],
  )

/** Everything on the origin that is not this app's. */
const others = async (page: Page) => ({
  ...(await page.evaluate(async () => {
    const mine = (name: string) => name.startsWith('agent-app')
    const stored: Record<string, string> = {}
    for (const name of await caches.keys()) {
      if (mine(name)) continue
      const cache = await caches.open(name)
      for (const request of await cache.keys())
        stored[`${name} ${new URL(request.url).pathname}`] = await (await cache.match(
          request,
        ))!.text()
    }
    return {
      databases: (await indexedDB.databases())
        .filter((d) => !mine(d.name!))
        .map((d) => `${d.name}@${d.version}`)
        .sort(),
      keys: Object.entries(localStorage)
        .filter(([key]) => !mine(key))
        .sort(),
      caches: stored,
    }
  })),
  records: await records(page, OTHER_DATABASES),
})

test('the data of /demo/, /studio/ and /app-flutter/ on the origin: untouched by the move and by "Delete everything"', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000)
  await browse(playwright, copy('others'), baseURL!, async (context) => {
    const rest = await atRest(context)
    await writeOthers(rest)
    const written = await others(rest)
    expect(written.databases).toHaveLength(OTHER_DATABASES.length)
    expect(Object.keys(written.caches)).toHaveLength(OTHER_CACHES.length)
    const page = await moved(context)
    expect(await others(rest)).toEqual(written)
    await page.evaluate(() => sessionStorage.setItem('demo:reloaded-for-chunks', '1'))
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'App and data' }).click()
    await page.getByRole('button', { name: 'Delete everything on this device' }).click()
    await page
      .getByTestId('delete-dialog')
      .getByRole('button', { name: 'Delete everything', exact: true })
      .click()
    await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
    expect(await page.evaluate(() => sessionStorage.getItem('demo:reloaded-for-chunks'))).toBe('1')
    expect(await others(rest)).toEqual(written)
  })
})

// ── storage refused ─────────────────────────────────────────────────────────

/** A browser that refuses the site its storage: every way in throws. */
const refuses = (what: string) => {
  const refuse = () => {
    throw new DOMException('storage refused', 'SecurityError')
  }
  IDBFactory.prototype.open = refuse as never
  if (what === 'IndexedDB') return
  for (const name of ['localStorage', 'sessionStorage'])
    Object.defineProperty(window, name, { get: refuse, configurable: true })
}

test('storage refused: what the release shows, and said; a moved profile is not taken for a new one, and keeps all of it', async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000)
  await browse(playwright, join(root, 'refused-new'), baseURL!, async (context) => {
    for (const build of ['before', 'switch'] as const) {
      const page = await appPage(context)
      if (build === 'before') await oldBuild(page)
      await page.addInitScript(refuses, 'all')
      await page.goto('./')
      await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
      await expect(page.getByTestId('storage-note')).toHaveCount(build === 'before' ? 0 : 1)
      await expect(page.locator('[data-testid^="switch-"]')).toHaveCount(0)
      await page.close()
    }
  })
  await browse(playwright, copy('refused-moved'), baseURL!, async (context) => {
    await (await moved(context)).close()
    const refused = await appPage(context)
    await refused.addInitScript(refuses, 'IndexedDB')
    await refused.goto('./')
    await expect(refused.getByTestId('switch-error')).toBeVisible()
    await refused.close()
    const back = await moved(context)
    await expect(back.locator('.awr-history__title')).toHaveCount(5)
    await back.close()
    const rest = await atRest(context)
    expect(await rows(rest)).toEqual(reference)
    oldAsLeft(await records(rest, OLD))
  })
})
