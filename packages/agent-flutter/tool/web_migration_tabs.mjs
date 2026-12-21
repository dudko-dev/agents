// The move of the old database with REAL tabs: a tab of the previous release (sembast_web, as
// `openAgentDatabase` opens it) that is open and writing, and tabs of the new release that move its
// data onto the storage ports over IndexedDB.
//
//   dart compile js -O1 tool/web/old_tab.dart -o build/old_tab.js
//   dart compile js -O1 tool/web/new_tab.dart -o build/new_tab.js
//   node tool/web_migration_tabs.mjs
//
// Each scenario is a fresh Chromium context (its own IndexedDB and Web Locks); the tabs are its
// pages, as the tabs of one user's browser are. `DUDKO_MIGRATION_OLD_TAB` / `..._NEW_TAB` name other
// bundles, `DUDKO_STORE_CHROME` another Chrome. Playwright is the monorepo's (`agent-web-react`).
//
// What it shows, in a browser, about sembast_web and the move (documented in
// `src/store/migration/legacy_idb_web.dart`):
//
// 1. sembast_web does NOT close its connection when another tab asks for a newer version: the new
//    tab's open waits ("blocked") for as long as the old tab is open, and the old tab goes on
//    writing meanwhile - those writes are in what is moved, because the move reads after the wait.
// 2. A tab of the previous release that opens the database while the new tab waits is queued
//    behind it, and when the new tab is through, fails with `VersionError`: it can never write to
//    the old database again.
// 3. Two windows of the new release started together: one moves, the other waits for the lock and
//    finds the move done. A window that is closed while it holds the lock frees it.
// 4. No old database, nothing made.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const oldBundle = process.env.DUDKO_MIGRATION_OLD_TAB ?? join(here, '..', 'build', 'old_tab.js')
const newBundle = process.env.DUDKO_MIGRATION_NEW_TAB ?? join(here, '..', 'build', 'new_tab.js')
const requireFromReact = createRequire(join(here, '..', '..', 'agent-web-react', 'package.json'))
const { chromium } = requireFromReact('@playwright/test')

const ORIGIN = 'https://dudko-migration.test'

const browser = await chromium.launch({
  executablePath: process.env.DUDKO_STORE_CHROME || undefined,
  args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
function check(ok, what) {
  if (!ok) {
    failures++
    process.stdout.write(`    FAIL: ${what}\n`)
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

async function scenario(title, body) {
  process.stdout.write(`${title}\n`)
  const context = await browser.newContext()
  await context.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/old.js') {
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: readFileSync(oldBundle),
      })
    }
    if (path === '/new.js') {
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: readFileSync(newBundle),
      })
    }
    const which = path === '/new' ? 'new' : 'old'
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><script src="/${which}.js"></script>`,
    })
  })
  const tab = async (kind) => {
    const page = await context.newPage()
    page.on('pageerror', (e) => process.stderr.write(`${kind} tab page error: ${e}\n`))
    await page.goto(`${ORIGIN}/${kind}`)
    const global = kind === 'old' ? '__oldTab' : '__newTab'
    await page.waitForFunction((g) => !!globalThis[g], global, { timeout: 30_000 })
    // A call that answers {ok} or {error}; `start` returns the pending answer without waiting.
    const start = (fn, ...args) =>
      page
        .evaluate(([g, f, a]) => globalThis[g][f](...a), [global, fn, args])
        .then((s) => JSON.parse(s))
    const call = async (fn, ...args) => {
      const a = await start(fn, ...args)
      if (a.error) throw new Error(`${kind}.${fn}: ${a.error}`)
      return a.ok
    }
    const events = async () =>
      JSON.parse(await page.evaluate((g) => globalThis[g].events(), global))
    return { page, start, call, events }
  }
  try {
    await body({ tab, context })
  } finally {
    await context.close()
  }
}

// A promise's state without waiting for it.
function watch(promise) {
  const s = { done: false }
  promise.then((v) => {
    s.done = true
    s.value = v
  })
  return s
}

let n = 0
const names = () => ({ old: `legacy-${Date.now()}-${n}.db`, fresh: `ports-${Date.now()}-${n++}` })

await scenario(
  '1. an old tab that stays open holds the move back, and what it writes is moved',
  async ({ tab }) => {
    const { old, fresh } = names()
    const a = await tab('old')
    await a.call('open', old)
    await a.call('write', 'a', 0, 10)
    const t = await tab('new')
    const move = watch(t.start('move', old, fresh))
    await sleep(1500)
    check(!move.done, 'the move is waiting for the old tab')
    const events = await t.events()
    check(events.includes('waiting for the other windows'), `told that it waits: ${events}`)
    check(
      !events.includes('old database open'),
      'the old database is not read while the old tab holds it',
    )
    // The old tab is not held up, and its writes are not refused: IndexedDB lets it write.
    const count = await a.call('write', 'late', 0, 5)
    check(count === 15, `the old tab wrote while the new tab waited (${count} chats)`)
    await a.call('close')
    await sleep(1500)
    check(move.done, 'the move went on once the old tab closed it')
    const r = move.value ?? {}
    check(
      r.ok?.moved === true && r.ok?.ok === true,
      `moved and reconciled: ${JSON.stringify(move.value)}`,
    )
    check(
      r.ok?.chats === 15,
      `every chat the old tab wrote is moved, the late ones too: ${JSON.stringify(move.value)}`,
    )
    const seen = await t.call('chats', fresh)
    check(
      seen.chats === 15 && seen.complete === true,
      `the new store holds them: ${JSON.stringify(seen)}`,
    )
    check(
      Object.values(seen.messages).every((m) => m === 2),
      'every chat has its two messages',
    )
    check(
      same(await t.events(), [
        'lock?',
        'lock held',
        'waiting for the other windows',
        'old database open',
        'moved',
        'lock released',
      ]),
      `the order of what happened: ${await t.events()}`,
    )
    // 2. The previous release cannot come back.
    const b = await tab('old')
    const again = await b.start('open', old)
    check(
      again.error?.includes('VersionError'),
      `a tab of the previous release cannot open it now: ${JSON.stringify(again)}`,
    )
    const dbs = await t.call('databases')
    check(dbs.includes(`${old}@3`), `the old database is at version 3: ${dbs}`)
  },
)

await scenario(
  '2. a tab of the previous release that starts while the move waits is queued, then refused',
  async ({ tab }) => {
    const { old, fresh } = names()
    const a = await tab('old')
    await a.call('open', old)
    await a.call('write', 'a', 0, 3)
    const t = await tab('new')
    const move = watch(t.start('move', old, fresh))
    await sleep(1000)
    const b = await tab('old')
    const opening = watch(b.start('open', old))
    await sleep(1000)
    check(!opening.done, 'the second old tab is queued behind the new tab, not let in')
    await a.call('close')
    await sleep(1500)
    check(move.done && move.value.ok?.chats === 3, `the move: ${JSON.stringify(move.value)}`)
    check(
      opening.done && opening.value.error?.includes('VersionError'),
      `then refused: ${JSON.stringify(opening.value)}`,
    )
  },
)

await scenario(
  '3. two windows of the new release start together: one moves, the other finds it done',
  async ({ tab }) => {
    const { old, fresh } = names()
    const a = await tab('old')
    await a.call('open', old)
    await a.call('write', 'a', 0, 20)
    const t1 = await tab('new')
    const t2 = await tab('new')
    const m1 = watch(t1.start('move', old, fresh))
    await sleep(500)
    const m2 = watch(t2.start('move', old, fresh))
    await sleep(1500)
    const e1 = await t1.events()
    const e2 = await t2.events()
    check(
      e1.includes('lock held') && e1.includes('waiting for the other windows'),
      `window 1 holds the lock and waits for the old tab: ${e1}`,
    )
    check(
      same(e2, ['lock?']),
      `window 2 waits for the lock, and has not touched the old database: ${e2}`,
    )
    await a.call('close')
    await sleep(2500)
    check(m1.done && m2.done, 'both windows finished')
    const r1 = m1.value.ok
    const r2 = m2.value.ok
    check(r1?.moved === true && r1?.ok === true, `window 1 moved it: ${JSON.stringify(m1.value)}`)
    check(
      r2?.moved === false && r2?.chats === 0,
      `window 2 found it done: ${JSON.stringify(m2.value)}`,
    )
    const seen = await t2.call('chats', fresh)
    check(
      seen.chats === 20 && seen.complete === true,
      `one complete store of 20 chats: ${JSON.stringify(seen)}`,
    )
  },
)

await scenario(
  '4. a window that is closed while it holds the lock gives it up',
  async ({ tab }) => {
    const { old, fresh } = names()
    const a = await tab('old')
    await a.call('open', old)
    await a.call('write', 'a', 0, 4)
    const t1 = await tab('new')
    void t1.start('move', old, fresh).catch(() => {})
    await sleep(1000)
    check((await t1.events()).includes('lock held'), 'window 1 holds the lock')
    const t2 = await tab('new')
    const m2 = watch(t2.start('move', old, fresh))
    await sleep(800)
    check(same(await t2.events(), ['lock?']), 'window 2 waits for the lock')
    await t1.page.close()
    await sleep(1000)
    // The browser gave the lock to window 2 (it holds it, whatever it has told yet: its look at the
    // old database is queued behind the closed window's request until the old tab lets go).
    const held = await t2.page.evaluate(async () =>
      (await navigator.locks.query()).held.map((l) => l.name),
    )
    check(
      held.includes(`dudko-agent:migrate:${old}`),
      `the lock went to window 2 when window 1 was closed: ${held}`,
    )
    await a.call('close')
    await sleep(2500)
    check(m2.done && m2.value.ok?.chats === 4, `window 2 moved it: ${JSON.stringify(m2.value)}`)
  },
)

await scenario('5. no old database: nothing is moved and nothing is made', async ({ tab }) => {
  const { old, fresh } = names()
  const t = await tab('new')
  const r = await t.call('move', old, fresh)
  check(r.none === true, `nothing to move: ${JSON.stringify(r)}`)
  const dbs = await t.call('databases')
  check(!dbs.some((d) => d.startsWith(old)), `no old database was made: ${dbs}`)
  const seen = await t.call('chats', fresh)
  check(
    seen.chats === 0 && seen.complete === true,
    `the new store is complete and empty: ${JSON.stringify(seen)}`,
  )
})

await browser.close()
if (failures > 0) {
  process.stdout.write(`${failures} check(s) failed\n`)
  process.exit(1)
}
process.stdout.write('5/5 migration scenarios passed\n')
