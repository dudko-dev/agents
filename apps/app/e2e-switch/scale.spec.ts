/**
 * The move of a large profile, measured by hand: `pnpm --filter app run measure:move` (after the
 * app's build and `dist-switch`). Skipped otherwise.
 *
 * The profile of the release before - `SWITCH_SCALE_CHATS` chats with their transcripts and about
 * `SWITCH_SCALE_MB` MB of files that do not compress - is made once under `SWITCH_SCALE_DIR` and
 * kept; each run moves a copy of it. Printed: how long, what the person sees meanwhile, the
 * memory of the browser and what the origin stores.
 */
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../e2e/test.ts'
import { mockGemini } from '../e2e/providers.ts'
import { begin, device, saved, script, send } from './app.ts'
import { oldBuild } from './builds.ts'

const PREINSTALLED = '/opt/pw-browsers/chromium'
const DIR = process.env.SWITCH_SCALE_DIR ?? join(tmpdir(), 'agent-app-move-scale')
const CHATS = Number(process.env.SWITCH_SCALE_CHATS ?? 2000)
const FILES_MB = Number(process.env.SWITCH_SCALE_MB ?? 960)
const MINUTES = 60_000

/** 2000 chats of 16 messages, their transcripts and the files, written as the release before. */
const seed = (page: Page, size: { chats: number; mb: number }) =>
  page.evaluate(async ({ chats, mb }) => {
    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const write = (db: IDBDatabase, store: string, rows: [IDBValidKey | undefined, unknown][]) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(store, 'readwrite')
        for (const [key, value] of rows) t.objectStore(store).put(value, key)
        t.oncomplete = () => resolve()
        t.onerror = () => reject(t.error)
      })
    const words = 'the move takes what the release before wrote into the new store and checks it '
    const text = (n: number) => words.repeat(Math.ceil(n / words.length)).slice(0, n)
    const chatDb = await open('agent-app-chats')
    const coreDb = await open('agent-app')
    for (let from = 0; from < chats; from += 100) {
      const some = Array.from({ length: Math.min(100, chats - from) }, (_, i) => from + i)
      const messages = (n: number) =>
        Array.from({ length: 16 }, (_, m) => ({
          id: `m${n}-${m}`,
          role: m % 2 === 0 ? 'user' : 'assistant',
          content: `chat ${n}, message ${m}: ${text(m % 2 === 0 ? 200 : 1800)}`,
          pending: false,
        }))
      await write(
        chatDb,
        'chats',
        some.map((n) => [
          undefined,
          {
            id: `scale-${n}`,
            title: `Chat number ${n}`,
            createdAt: 1_700_000_000_000 + n,
            updatedAt: 1_700_000_000_000 + n,
            messages: messages(n),
          },
        ]),
      )
      await write(
        coreDb,
        'sessions',
        some.map((n) => [
          `scale-${n}`,
          messages(n).map((m, i) => ({ role: m.role, content: m.content, ts: i })),
        ]),
      )
    }
    chatDb.close()
    coreDb.close()
    const fileDb = await open('agent-app-files')
    const chunk = new Uint8Array(60_000)
    const files = Math.ceil(mb / 8)
    for (let n = 0; n < files; n += 1) {
      const parts: string[] = []
      // 6 MB of random bytes: 8 MB as the base64 text the record holds.
      for (let b = 0; b < 6 * 1024 * 1024; b += chunk.length) {
        crypto.getRandomValues(chunk)
        parts.push(btoa(String.fromCharCode(...chunk)))
      }
      const content = parts.join('')
      await write(fileDb, 'files', [
        [
          `default:/data/${n}.bin`,
          {
            path: `/data/${n}.bin`,
            content,
            encoding: 'base64',
            mimeType: 'application/octet-stream',
            size: (content.length / 4) * 3,
            updatedAt: 1_700_000_000_000 + n,
          },
        ],
      ])
    }
    fileDb.close()
  }, size)

/** The resident memory of the browser over `profile`, in MB: all of it, and its largest renderer. */
const memory = (profile: string): { all: number; renderer: number } => {
  const processes = readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .flatMap((pid) => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
        const parent = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]!
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ')
        const rss = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
        return [{ pid, parent, cmd, mb: rss ? Number(rss[1]) / 1024 : 0 }]
      } catch {
        return []
      }
    })
  const ours = new Set(
    processes.filter((p) => p.cmd.includes(`--user-data-dir=${profile}`)).map((p) => p.pid),
  )
  for (let grew = true; grew;) {
    grew = false
    for (const p of processes)
      if (!ours.has(p.pid) && ours.has(p.parent)) {
        ours.add(p.pid)
        grew = true
      }
  }
  const mine = processes.filter((p) => ours.has(p.pid))
  return {
    all: mine.reduce((n, p) => n + p.mb, 0),
    renderer: Math.max(
      0,
      ...mine.filter((p) => p.cmd.includes('--type=renderer')).map((p) => p.mb),
    ),
  }
}

test('the move of a large profile', async ({ baseURL }) => {
  test.skip(!process.env.SWITCH_SCALE, 'a measurement: pnpm --filter app run measure:move')
  test.setTimeout(90 * MINUTES)
  const origin = new URL(baseURL!).origin
  const made = join(DIR, 'profile')
  const run = join(DIR, 'run')
  const launch = async (profile: string) => {
    const context = await chromium.launchPersistentContext(profile, {
      ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
      baseURL,
      serviceWorkers: 'block',
      locale: 'en-US',
    })
    const page = await context.newPage()
    await mockGemini(page, script)
    return { context, page }
  }
  const stored = async (context: BrowserContext, page: Page) => {
    const cdp = await context.newCDPSession(page)
    const { usage, quota } = await cdp.send('Storage.getUsageAndQuota', { origin })
    return { usedMB: Math.round(usage / 1e6), quotaMB: Math.round(quota / 1e6) }
  }

  // The profile: once.
  const done = join(made, '.made')
  const shape = JSON.stringify({ CHATS, FILES_MB, port: new URL(baseURL!).port })
  if (!existsSync(done) || readFileSync(done, 'utf8') !== shape) {
    rmSync(made, { recursive: true, force: true })
    mkdirSync(made, { recursive: true })
    const started = Date.now()
    const { context, page } = await launch(made)
    await oldBuild(page)
    await begin(page)
    await send(page, 'alpha')
    await saved(page, 'agent-app-chats', 'About alpha.')
    // A page of the origin that runs no code of the app, so that nothing indexes what is written.
    await page.goto('favicon.svg')
    await seed(page, { chats: CHATS, mb: FILES_MB })
    console.log('profile made', { seconds: (Date.now() - started) / 1000 })
    console.log('stored before', await stored(context, page))
    await context.close()
    writeFileSync(done, shape)
  }

  rmSync(run, { recursive: true, force: true })
  cpSync(made, run, { recursive: true })
  const { context, page } = await launch(run)
  await page.goto('favicon.svg')
  console.log('before the move', { ...(await stored(context, page)), memory: memory(run) })

  const seen: string[] = []
  const peak = { all: 0, renderer: 0, heapMB: 0 }
  const cdp = await context.newCDPSession(page)
  const started = Date.now()
  const at = () => `${((Date.now() - started) / 1000).toFixed(1)} s`
  await page.goto('./')
  const app = page.getByRole('textbox', { name: 'Message' })
  let said = ''
  while (!(await app.isVisible())) {
    const now = memory(run)
    peak.all = Math.max(peak.all, now.all)
    peak.renderer = Math.max(peak.renderer, now.renderer)
    // Not waited for: a page busy with the move answers late.
    const heap = await Promise.race([
      cdp.send('Runtime.getHeapUsage'),
      new Promise<undefined>((resolve) => setTimeout(resolve, 500)),
    ])
    if (heap) peak.heapMB = Math.max(peak.heapMB, heap.usedSize / 1e6)
    const screen = await page
      .evaluate(() => {
        const at = document.querySelector('[data-testid^="switch-"]')
        const bar = at?.querySelector('progress')
        return at
          ? `${at.getAttribute('data-testid')} ${bar ? Math.round(bar.value * 100) : ''}% ${at.textContent}`
          : ''
      })
      .catch(() => '')
    if (screen && screen !== said) {
      said = screen
      seen.push(`${at()}  ${screen}`)
    }
    if (Date.now() - started > 60 * MINUTES) throw new Error(`not moved in an hour: ${said}`)
    await page.waitForTimeout(500)
  }
  const moved = (Date.now() - started) / 1000
  console.log('what the person saw:\n' + seen.join('\n'))
  console.log('the app is there', {
    seconds: moved,
    peakMB: {
      browser: Math.round(peak.all),
      renderer: Math.round(peak.renderer),
      jsHeap: Math.round(peak.heapMB),
    },
  })
  console.log('after the move', await stored(context, page))
  const found = await device(page)
  expect(found.note).toBe('moved')
  await expect(page.getByTestId('storage-note')).toHaveCount(0)
  const counts = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-store')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const out: Record<string, number> = {}
    for (const store of db.objectStoreNames)
      out[store] = await new Promise<number>((resolve, reject) => {
        const r = db.transaction(store).objectStore(store).count()
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    db.close()
    return out
  })
  console.log('rows of the new store', counts)

  const again = Date.now()
  await page.reload()
  await expect(app).toBeVisible({ timeout: 5 * MINUTES })
  console.log('the next start', { seconds: (Date.now() - again) / 1000 })
  await context.close()
  rmSync(run, { recursive: true, force: true })
})
