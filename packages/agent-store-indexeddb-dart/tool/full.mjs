// Deletes on a FULL store, in a real Chromium at its quota: the Dart engine (`web/full_page.dart`,
// compiled to `build/full.js`, or `DUDKO_STORE_FULL_PAGE`).
//
//   node tool/full.mjs
//
// At the quota every transaction that puts something is refused and one that only removes is taken:
// what a delete has to live with (`lib/src/full.dart`). The quota is set with
// `Storage.overrideQuotaForOrigin` before anything is written (set later, the browser does not hold
// IndexedDB to it), in a persistent context (the default one keeps IndexedDB in memory and does not
// enforce it). The scenarios are those of the JS package (`agent-store-indexeddb/e2e/full.spec.ts`).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
const bundle = process.env.DUDKO_STORE_FULL_PAGE ?? join(here, '..', 'build', 'full.js')
const requireFromReact = createRequire(join(here, '..', '..', 'agent-web-react', 'package.json'))
const { chromium } = requireFromReact('@playwright/test')

const ORIGIN = 'https://dudko-store.test'
const QUOTA = 40_000_000

const same = (got, want, what) => {
  if (!isDeepStrictEqual(got, want)) {
    throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Until `read` answers `want`: the browser sees a new quota a little later. */
const until = async (read, want, what) => {
  let got
  for (let i = 0; i < 150; i++) {
    got = await read()
    if (isDeepStrictEqual(got, want)) return
    await sleep(200)
  }
  same(got, want, what)
}

/** What the scenarios use in the page (serialised into it: no closures). */
function inPage() {
  const b64 = (raw) => {
    let s = ''
    for (let i = 0; i < raw.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, raw.subarray(i, i + 0x8000))
    }
    return btoa(s)
  }
  const data = (n) => {
    const raw = new Uint8Array(n)
    for (let i = 0; i < n; i += 65_536) {
      crypto.getRandomValues(raw.subarray(i, Math.min(n, i + 65_536)))
    }
    return b64(raw)
  }
  const text = (n) => data(n).slice(0, n)
  const answer = async (promise) => JSON.parse(await promise)
  const must = async (promise) => {
    const a = await answer(promise)
    if (a.error) throw new Error(`${a.error.code}: ${a.error.message}`)
    return a.result
  }
  const call = (op, args = {}) => must(globalThis.__dart.call(op, JSON.stringify(args)))
  const code = async (op, args = {}) =>
    (await answer(globalThis.__dart.call(op, JSON.stringify(args)))).error?.code ?? 'ok'
  /** Fills the origin until not even a small write goes in. */
  const fill = async () => {
    for (const size of [1_000_000, 200_000, 20_000]) {
      while ((await code('blobs.put', { data: data(size) })) === 'ok');
    }
    let n = 0
    for (const size of [2_000, 200, 1]) {
      while ((await code('kv.put', { ns: 'fill', key: `${size}-${n++}`, json: text(size) })) === 'ok');
    }
  }
  /** Every row of the synced tables as the database holds it. */
  const rows = async (name) => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const out = {}
    for (const t of ['chats', 'messages', 'runs', 'files', 'skills', 'memory_facts', 'kv']) {
      out[t] = await new Promise((resolve, reject) => {
        const r = db.transaction(t, 'readonly').objectStore(t).getAll()
        r.onsuccess = () => resolve(r.result.filter((row) => row.ns !== 'fill'))
        r.onerror = () => reject(r.error)
      })
    }
    db.close()
    return out
  }
  const marks = () => Object.keys(localStorage).filter((k) => k.includes(':mark:'))
  /** Waits until the origin takes a write again (the browser keeps the room it saw a while). */
  const room = async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('room')
      r.onupgradeneeded = () => r.result.createObjectStore('room')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const puts = () =>
      new Promise((resolve) => {
        const tx = db.transaction('room', 'readwrite')
        tx.objectStore('room').put('x', 'x')
        tx.oncomplete = () => resolve(true)
        tx.onabort = () => resolve(false)
      })
    for (let i = 0; !(await puts()); i++) {
      if (i === 150) throw new Error('no room after half a minute')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    db.close()
  }
  globalThis.__full = { data, text, answer, must, call, code, fill, rows, marks, room }
}

/** A browser with a profile on disk whose origin has `QUOTA` bytes. */
async function onDevice(body) {
  const dir = mkdtempSync(join(tmpdir(), 'dudko_idb_full_'))
  let context
  const errors = []
  try {
    context = await chromium.launchPersistentContext(dir, {
      executablePath: process.env.DUDKO_STORE_CHROME || undefined,
      args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    })
    await context.route(`${ORIGIN}/**`, (route) => {
      if (new URL(route.request().url()).pathname === '/full.js') {
        return route.fulfill({
          status: 200,
          contentType: 'text/javascript',
          body: readFileSync(bundle),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><script src="/full.js"></script>',
      })
    })
    // The override lasts as long as the session that set it: a page no scenario closes holds it.
    const holder = await context.newPage()
    const cdp = await context.newCDPSession(holder)
    const limit = (bytes) =>
      cdp.send('Storage.overrideQuotaForOrigin', { origin: ORIGIN, quotaSize: bytes })
    await limit(QUOTA)
    const tab = async () => {
      const page = await context.newPage()
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(`${ORIGIN}/`)
      await page.waitForFunction(() => globalThis.__ready === true, null, { timeout: 30_000 })
      await page.evaluate(inPage)
      return page
    }
    await body({ tab, limit })
    same(errors, [], 'errors in the page')
  } finally {
    await context?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

const open = (page, name = 'full') =>
  page.evaluate((name) => __full.must(__dart.open(name)), name)
const code = (page, op, args) =>
  page.evaluate(([op, args]) => __full.code(op, args), [op, args])
const rows = (page, name = 'full') => page.evaluate((name) => __full.rows(name), name)
const marks = (page) => page.evaluate(() => __full.marks())
const usage = (page) => page.evaluate(async () => (await navigator.storage.estimate()).usage)
const die = (page, on) => page.evaluate((on) => __dart.die(on), on)

/** The marks left after another opening, which writes what it can. */
const marksAfterReopen = async (page) => {
  await page.evaluate(() => __full.call('store.reopen'))
  return (await marks(page)).length
}

/** The quota well below what is used: whatever a delete frees, nothing that puts goes in. */
const overfull = async (page, limit) => {
  await limit((await usage(page)) - 5_000_000)
  await until(
    () => code(page, 'kv.put', { ns: 'n', key: 'probe', json: 'x' }),
    'quota_exceeded',
    'the store is full',
  )
}

/** Chats, files (inline, a blob, a blob two things hold) and one of each other record. */
const seed = async (page) => {
  await open(page)
  return page.evaluate(async () => {
    const { call, data, text } = __full
    const big = (await call('blobs.put', { data: data(2_000_000) })).sha256
    const shared = (await call('blobs.put', { data: data(300_000) })).sha256
    for (const [chat, n] of [
      ['gone', 30],
      ['kept', 3],
    ]) {
      await call('messages.saveChat', {
        id: chat,
        title: `the ${chat} chat`,
        createdAt: 1,
        contentAt: 2,
        messages: Array.from({ length: n }, (_, i) => ({
          json: { id: `${chat}-${i}`, role: 'user', text: text(3_000) },
          blobRefs: i === 1 ? [shared] : [],
        })),
      })
    }
    await call('files.put', { ns: 'w', path: 'small.bin', inline: data(60_000) })
    await call('files.put', { ns: 'w', path: 'big.bin', sha256: big })
    await call('files.put', { ns: 'w', path: 'shared.bin', sha256: shared })
    await call('kv.put', { ns: 'n', key: 'setting', json: text(20_000) })
    await call('memory.put', { id: 'fact', json: { text: text(2_000) } })
    await call('skills.put', { id: 'skill', json: { body: text(2_000) } })
    await call('runs.save', {
      runId: 'run',
      sessionId: 's',
      status: 'done',
      resumable: false,
      snapshot: { goal: text(2_000) },
    })
    return { big, shared }
  })
}

/** What is left of what `seed` wrote, asked through the ports. */
const left = (page, sha) =>
  page.evaluate(async ({ big, shared }) => {
    const { call } = __full
    const messages = async (chatId) =>
      (await call('messages.list', { chatId, limit: 500 })).items.length
    return {
      gone: (await call('chats.get', { id: 'gone' })) !== null,
      goneMessages: await messages('gone'),
      kept: (await call('chats.get', { id: 'kept' })) !== null,
      keptMessages: await messages('kept'),
      small: (await call('files.get', { ns: 'w', path: 'small.bin' })) !== null,
      big: (await call('files.get', { ns: 'w', path: 'big.bin' })) !== null,
      sharedFile: (await call('files.get', { ns: 'w', path: 'shared.bin' })) !== null,
      bigBytes: (await call('blobs.has', { sha256: big })).exists,
      sharedBytes: (await call('blobs.has', { sha256: shared })).exists,
      setting: (await call('kv.get', { ns: 'n', key: 'setting' })) !== null,
      fact: (await call('memory.get', { id: 'fact' })) !== null,
      skill: (await call('skills.get', { id: 'skill' })) !== null,
      run: (await call('runs.get', { runId: 'run' })) !== null,
    }
  }, sha)

const DELETES = [
  ['files.delete', { ns: 'w', path: 'small.bin' }],
  ['files.delete', { ns: 'w', path: 'big.bin' }],
  ['chats.delete', { id: 'gone' }],
  ['kv.delete', { ns: 'n', key: 'setting' }],
  ['memory.delete', { id: 'fact' }],
  ['skills.delete', { id: 'skill' }],
  ['runs.delete', { runId: 'run' }],
]

/** The tombstones: table to how many. */
const tombstones = async (page) =>
  Object.fromEntries(
    Object.entries(await rows(page)).map(([t, list]) => [
      t,
      list.filter((r) => r.deleted_at != null).length,
    ]),
  )

const ALL_TOMBSTONES = {
  chats: 1,
  messages: 30,
  runs: 1,
  files: 2,
  skills: 1,
  memory_facts: 1,
  kv: 1,
}

const NO_TOMBSTONES = Object.fromEntries(Object.keys(ALL_TOMBSTONES).map((t) => [t, 0]))

const KEPT = {
  gone: false,
  goneMessages: 0,
  kept: true,
  keptMessages: 3,
  small: false,
  big: false,
  sharedFile: true,
  bigBytes: false,
  sharedBytes: true,
  setting: false,
  fact: false,
  skill: false,
  run: false,
}

const scenarios = {
  'a full store takes every delete, frees the bytes, and writes the tombstones': async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page)
    // Bytes stored again after the file that holds them was written: somebody may be about to hold
    // them, so they stay when the file goes.
    const again = await page.evaluate(async () => {
      const { call, data } = __full
      const bytes = data(300_000)
      const { sha256 } = await call('blobs.put', { data: bytes })
      await call('files.put', { ns: 'w', path: 'again.bin', sha256 })
      await new Promise((resolve) => setTimeout(resolve, 20))
      await call('blobs.put', { data: bytes })
      return sha256
    })
    await page.evaluate(() => __dart.later())
    await page.evaluate(() => __full.fill())
    const before = await usage(page)
    same(await code(page, 'kv.put', { ns: 'n', key: 'new', json: 'x' }), 'quota_exceeded', 'full')
    // First, while there is no room at all: the refused way, and the bytes stay.
    same(await code(page, 'files.delete', { ns: 'w', path: 'again.bin' }), 'ok', 'again.bin')
    same(
      (await page.evaluate((sha256) => __full.call('blobs.has', { sha256 }), again)).exists,
      true,
      'bytes stored again stay',
    )
    for (const [op, args] of DELETES) {
      same(await code(page, op, args), 'ok', `${op} ${JSON.stringify(args)}`)
    }
    same(await left(page, sha), KEPT, 'what is left')
    same(await tombstones(page), { ...ALL_TOMBSTONES, files: 3 }, 'tombstones')
    same(await marks(page), [], 'marks')
    // The bytes of big.bin, two megabytes, are free now, not after the collector's grace.
    const freed = before - (await usage(page))
    if (!(freed > 1_500_000)) throw new Error(`freed ${freed} bytes`)
    same(await code(page, 'kv.put', { ns: 'n', key: 'new', json: 'x' }), 'ok', 'room again')
  },

  'a death between the two steps leaves the chat gone, and the next opening its tombstones':
    async ({ tab, limit }) => {
      const page = await tab()
      const sha = await seed(page)
      await page.evaluate(() => __dart.later())
      await page.evaluate(() => __full.fill())
      await overfull(page, limit)
      await die(page, true)
      for (const [op, args] of DELETES) same(await code(page, op, args), 'internal', op)
      // Gone for the person, no tombstone yet, and a mark for every delete.
      same(await left(page, sha), KEPT, 'what is left')
      same(await tombstones(page), NO_TOMBSTONES, 'tombstones')
      const held = await page.evaluate(() => __full.marks().map((k) => localStorage.getItem(k)))
      same(held.length, DELETES.length, 'marks')
      // Keys and times: nothing of what was deleted.
      if (held.join('').includes('the gone chat') || held.join('').length >= 5_000) {
        throw new Error(`the marks hold content: ${held.join('').slice(0, 500)}`)
      }
      await page.close()
      // Still no room: the opening succeeds, and the marks wait.
      const next = await tab()
      await open(next)
      same(await left(next, sha), KEPT, 'after the opening')
      same((await marks(next)).length, DELETES.length, 'marks wait')
      // Room again: the next opening writes them.
      await limit(QUOTA * 2)
      await until(() => marksAfterReopen(next), 0, 'marks written')
      same(await tombstones(next), ALL_TOMBSTONES, 'tombstones')
      same(await left(next, sha), KEPT, 'what is left at the end')
    },

  'a mark writes nothing where there is a row: the delete that failed, the key made again': async ({
    tab,
    limit,
  }) => {
    const page = await tab()
    const sha = await seed(page)
    await page.evaluate(() => __full.fill())
    await overfull(page, limit)

    // The transaction that only removes fails after the mark is held: nothing is deleted, and the
    // mark is not kept.
    const failed = await page.evaluate(async () => {
      const set = Storage.prototype.setItem
      let held = 0
      Storage.prototype.setItem = function (key, value) {
        set.call(this, key, value)
        held += 1
        __dart.abort()
      }
      const said = await __full.code('chats.delete', { id: 'gone' })
      Storage.prototype.setItem = set
      return { said, held, marks: __full.marks() }
    })
    same(failed, { said: 'internal', held: 1, marks: [] }, 'the failed delete')
    same((await left(page, sha)).goneMessages, 30, 'nothing is deleted')

    // The page dies instead, so the mark stays: the next opening finds the row and drops it.
    const died = await page.evaluate(async () => {
      const set = Storage.prototype.setItem
      let entry = ['', '']
      Storage.prototype.setItem = function (key, value) {
        set.call(this, key, value)
        entry = [key, value]
        __dart.abort()
      }
      await __full.code('chats.delete', { id: 'gone' })
      Storage.prototype.setItem = set
      localStorage.setItem(entry[0], entry[1])
      await __full.call('store.reopen')
      return { marks: __full.marks() }
    })
    same(died.marks, [], 'the mark of a row that is there is dropped')
    same((await left(page, sha)).goneMessages, 30, 'the rows stay')

    // A file deleted with its tombstone still a mark, and made again at the same path by a build
    // that knows nothing of marks: it stays.
    await die(page, true)
    await code(page, 'files.delete', { ns: 'w', path: 'small.bin' })
    await die(page, false)
    const [key, value] = await page.evaluate(() => {
      const key = __full.marks()[0]
      return [key, localStorage.getItem(key)]
    })
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    const again = await page.evaluate(
      async ([key, value]) => {
        await __full.call('files.put', { ns: 'w', path: 'small.bin', inline: 'bmV3', mime: 'text/new' })
        localStorage.setItem(key, value)
        await __full.call('store.reopen')
        const file = await __full.call('files.get', { ns: 'w', path: 'small.bin' })
        return { inline: file?.inline, mime: file?.mime, marks: __full.marks() }
      },
      [key, value],
    )
    same(again, { inline: 'bmV3', mime: 'text/new', marks: [] }, 'the new file stays')
  },

  'a key made again while its mark waits keeps the spelling the old store had': async ({
    tab,
    limit,
  }) => {
    const page = await tab()
    await seed(page)
    await page.evaluate(async () => {
      const file = { ns: 'w', path: 'a%09b', inline: 'b2xk', legacyKey: 'a\tb' }
      await __full.call('files.put', file)
      await __full.fill()
    })
    await overfull(page, limit)
    same(await code(page, 'files.delete', { ns: 'w', path: 'a%09b' }), 'ok', 'the delete')
    same((await marks(page)).length, 1, 'one mark')
    // Room again, and the next thing the store is asked is to make the same key: no opening and
    // no other delete between.
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    const again = await page.evaluate(async () => {
      await __full.call('files.put', { ns: 'w', path: 'a%09b', inline: 'bmV3' })
      const file = await __full.call('files.get', { ns: 'w', path: 'a%09b' })
      return { inline: file.inline, legacyKey: file.legacyKey, marks: __full.marks() }
    })
    same(again, { inline: 'bmV3', legacyKey: 'a\tb', marks: [] }, 'made again')
  },

  'bytes another tab stored a moment ago are not taken with the delete that released them': async ({
    tab,
    limit,
  }) => {
    const one = await tab()
    await seed(one)
    const two = await tab()
    // The other tab stores the bytes, this one writes a file of them, the other has not yet.
    await open(two)
    const sha256 = await two.evaluate(
      async () => (await __full.call('blobs.put', { data: __full.data(400_000) })).sha256,
    )
    await one.evaluate(async (sha256) => {
      await __full.call('files.put', { ns: 'w', path: 'mine.bin', sha256 })
      await __full.fill()
    }, sha256)
    await overfull(one, limit)
    same(await code(one, 'files.delete', { ns: 'w', path: 'mine.bin' }), 'ok', 'the delete')
    await limit(QUOTA * 2)
    await two.evaluate(() => __full.room())
    same(await code(two, 'files.put', { ns: 'w', path: 'theirs.bin', sha256 }), 'ok', 'the other put')
  },

  'the marks of one database take a bounded room: above it a delete fails as it did': async ({
    tab,
    limit,
  }) => {
    const page = await tab()
    const sha = await seed(page)
    await page.evaluate(() => __full.fill())
    await overfull(page, limit)
    await page.evaluate(() => {
      // What is held already, this database's and another's.
      localStorage.setItem('dudko-agent-store:full:mark:held', 'x'.repeat(998_500))
      localStorage.setItem('dudko-agent-store:full-2:mark:held', 'x'.repeat(999_000))
    })
    // A small delete still fits; the chat's thirty messages do not, and none of it goes.
    same(await code(page, 'kv.delete', { ns: 'n', key: 'setting' }), 'ok', 'a small delete')
    same(await code(page, 'chats.delete', { id: 'gone' }), 'quota_exceeded', 'the chat')
    const whole = await left(page, sha)
    same([whole.gone, whole.goneMessages, whole.setting], [true, 30, false], 'what is left')
    same((await marks(page)).length, 3, 'no mark of the chat')
    await page.evaluate(() => localStorage.removeItem('dudko-agent-store:full:mark:held'))
    same(await code(page, 'chats.delete', { id: 'gone' }), 'ok', 'the chat, with room for marks')
    const after = await left(page, sha)
    same([after.gone, after.goneMessages], [false, 0], 'the chat is gone')
  },

  'a chat of several thousand messages goes whole, in one transaction': async ({ tab, limit }) => {
    const page = await tab()
    await open(page)
    await page.evaluate(async () => {
      await __full.call('messages.saveChat', {
        id: 'long',
        title: 'long',
        createdAt: 1,
        contentAt: 2,
        messages: Array.from({ length: 4_000 }, (_, i) => ({
          json: { id: `m${i}`, role: 'user', text: __full.text(400) },
          blobRefs: [],
        })),
      })
      await __full.fill()
    })
    await overfull(page, limit)
    // The page dies after the one transaction that removes: all of the chat is gone, none is left.
    await die(page, true)
    await code(page, 'chats.delete', { id: 'long' })
    const after = await rows(page)
    same({ chats: after.chats.length, messages: after.messages.length }, { chats: 0, messages: 0 }, 'gone')
    await page.close()
    await limit(QUOTA * 2)
    const next = await tab()
    await open(next)
    await until(() => marksAfterReopen(next), 0, 'marks written')
    const written = await tombstones(next)
    same([written.chats, written.messages], [1, 4_000], 'tombstones')
  },

  'two tabs deleting at once lose no mark': async ({ tab, limit }) => {
    const one = await tab()
    await seed(one)
    await one.evaluate(() => __full.fill())
    await overfull(one, limit)
    const two = await tab()
    await open(two)
    const dying = async (page, deletes) => {
      await die(page, true)
      await page.evaluate(
        (deletes) => Promise.all(deletes.map(([op, args]) => __full.code(op, args))),
        deletes,
      )
    }
    await Promise.all([
      dying(
        one,
        DELETES.filter((_, i) => i % 2 === 0),
      ),
      dying(
        two,
        DELETES.filter((_, i) => i % 2 === 1),
      ),
    ])
    same((await marks(one)).length, DELETES.length, 'a mark for every delete')
    await limit(QUOTA * 2)
    await until(() => marksAfterReopen(one), 0, 'marks written')
    same(await tombstones(one), ALL_TOMBSTONES, 'tombstones')
  },

  'without localStorage a delete on a full store fails as it did, and takes nothing': async ({
    tab,
    limit,
  }) => {
    const page = await tab()
    const sha = await seed(page)
    await page.evaluate(() => __full.fill())
    await overfull(page, limit)
    await page.evaluate(() => {
      // A worker has none; a browser that refuses storage throws at the property.
      Object.defineProperty(window, 'localStorage', {
        get: () => {
          throw new DOMException('refused', 'SecurityError')
        },
      })
    })
    for (const [op, args] of DELETES) same(await code(page, op, args), 'quota_exceeded', op)
    same(
      await left(page, sha),
      {
        ...KEPT,
        gone: true,
        goneMessages: 30,
        small: true,
        big: true,
        bigBytes: true,
        setting: true,
        fact: true,
        skill: true,
        run: true,
      },
      'nothing is taken',
    )
  },

  'a damaged mark is no error at the start, and deleting the database takes the marks': async ({
    tab,
  }) => {
    const page = await tab()
    const out = await page.evaluate(async () => {
      const prefix = 'dudko-agent-store:full:mark:'
      const bad = [
        'not json',
        'null',
        '{}',
        '{"v":1,"database":"full","counters":[],"lines":[["nothing",[],1,1,null,null]]}',
        '{"v":1,"database":"full","counters":[],"lines":[["chats",["local"],1,1,null,null]]}',
        '{"v":1,"database":"other","counters":[],"lines":[["chats",["local","x"],1,1,null,null]]}',
      ]
      bad.forEach((value, i) => localStorage.setItem(`${prefix}${i}`, value))
      localStorage.setItem('dudko-agent-store:full-2:mark:x', 'of another database')
      await __full.must(__dart.open('full'))
      const rows = await __full.rows('full')
      await __full.must(__dart.close())
      await __full.must(__dart.openAndDelete('full'))
      return { chats: rows.chats.length, left: __full.marks() }
    })
    same(out, { chats: 0, left: ['dudko-agent-store:full-2:mark:x'] }, 'damaged marks')
  },

  'the scrub of earlier deletes takes nothing on a full store, and goes on when there is room': async ({
    tab,
    limit,
  }) => {
    const page = await tab()
    await page.evaluate(async () => {
      // As an older build left them: tombstones that hold all they held.
      const at = { legacyKey: null, updatedAt: 900, deletedAt: 900 }
      await __full.must(
        __dart.load(
          'full',
          JSON.stringify({
            meta: [{ key: 'schema_version', value: '1' }],
            owner_state: [{ ownerId: 'local', changeSeq: 100, vectorsModel: null }],
            files: Array.from({ length: 60 }, (_, i) => ({
              ownerId: 'local',
              ns: 'w',
              path: `old-${i}`,
              size: 45_000,
              mime: 'text/plain',
              encoding: 'base64',
              sha256: null,
              inline: __full.data(45_000),
              changeSeq: i + 1,
              ...at,
            })),
          }),
        ),
      )
      await __full.must(__dart.open('full'))
      await __full.fill()
    })
    await overfull(page, limit)
    // The store opens, and the scrub it runs on its own is refused and stops.
    await page.evaluate(() => __full.must(__dart.openAuto('full')))
    await sleep(500)
    const said = await page.evaluate(async () => (await __full.answer(__dart.scrub('full'))).error?.code)
    same(said, 'quota_exceeded', 'the scrub on a full store')
    const held = (await rows(page)).files.filter((r) => r.deleted_at != null && r.size > 0).length
    same([held, await marks(page)], [60, []], 'nothing is taken')
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    await page.evaluate(() => __full.must(__dart.openAuto('full')))
    await until(
      async () => (await rows(page)).files.filter((r) => r.size > 0).length,
      0,
      'the next opening scrubs',
    )
    const files = await page.evaluate(async () =>
      (await __full.rows('full')).files.map((r) => ({
        stamps: [r.change_seq, r.updated_at, r.deleted_at],
        size: r.size,
      })),
    )
    same(files.length, 60, 'tombstones')
    same(files.every((r) => r.size === 0), true, 'blank')
    // The stamps are the ones the delete gave, not new ones.
    same(
      files.map((r) => r.stamps).sort((a, b) => a[0] - b[0]),
      Array.from({ length: 60 }, (_, i) => [i + 1, 900, 900]),
      'stamps',
    )
    same(await marks(page), [], 'no mark')
  },
}

const wanted = process.argv[2]
const names = Object.keys(scenarios).filter((n) => !wanted || n.includes(wanted))
let failed = 0
for (const name of names) {
  try {
    await onDevice(scenarios[name])
    console.log(`ok   ${name}`)
  } catch (e) {
    failed += 1
    console.log(`FAIL ${name}\n       ${String(e?.stack ?? e).split('\n').slice(0, 6).join('\n       ')}`)
  }
}
console.log(`${names.length - failed}/${names.length} full-store scenarios passed`)
process.exit(failed === 0 ? 0 : 1)
