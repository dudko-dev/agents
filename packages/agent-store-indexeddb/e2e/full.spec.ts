// Deletes on a full store, in a real Chromium at its quota (`Storage.overrideQuotaForOrigin`, set
// before anything is written: set later, the browser does not hold IndexedDB to it, and it is not
// enforced in the in-memory context of the other tests). At the quota every transaction that puts
// something is refused and one that only removes is taken: what a delete has to live with (full.ts).
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORIGIN, serve } from '../tool/serve.ts'

const PREINSTALLED = '/opt/pw-browsers/chromium'
const executablePath =
  process.env.DUDKO_STORE_CHROME || (existsSync(PREINSTALLED) ? PREINSTALLED : undefined)

const QUOTA = 40_000_000

interface Device {
  /** A page of the origin: a tab. */
  tab: () => Promise<Page>
  /** The quota from now on; a new value is seen by writes a little later. */
  limit: (bytes: number) => Promise<void>
}

/** A browser with a profile on disk whose origin has `QUOTA` bytes. */
const onDevice = async (body: (d: Device) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'full-'))
  let context: BrowserContext | undefined
  const errors: string[] = []
  try {
    const opened = await chromium.launchPersistentContext(dir, {
      ...(executablePath ? { executablePath } : {}),
      args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    })
    context = opened
    await serve(opened)
    // The override lasts as long as the session that set it: a page no test closes holds it.
    const holder = await opened.newPage()
    const cdp = await opened.newCDPSession(holder)
    const limit = async (bytes: number) => {
      await cdp.send('Storage.overrideQuotaForOrigin', { origin: ORIGIN, quotaSize: bytes })
    }
    await limit(QUOTA)
    const load = async (page: Page) => {
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(`${ORIGIN}/`)
      await page.waitForFunction(() => (globalThis as { __ready?: boolean }).__ready === true)
      await page.evaluate(inPage)
      return page
    }
    const tab = async () => load(await opened.newPage())
    await body({ tab, limit })
    expect(errors, 'errors in the page').toEqual([])
  } finally {
    await context?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The quota well below what is used: whatever a delete frees, nothing that puts goes in, as when
 * other tabs take the room at once. The browser keeps the room it saw for a few seconds.
 */
const overfull = async (page: Page, limit: Device['limit']): Promise<void> => {
  const used = await page.evaluate(async () => (await navigator.storage.estimate()).usage!)
  await limit(used - 5_000_000)
  await expect
    .poll(() => call(page, 'kv.put', { ns: 'n', key: 'probe', json: 'x' }))
    .toBe('quota_exceeded')
}

/** What the tests use in the page, on `globalThis.__full`. */
function inPage(): void {
  const text = (n: number): string => {
    const raw = new Uint8Array(n)
    for (let i = 0; i < n; i += 65_536) {
      crypto.getRandomValues(raw.subarray(i, Math.min(n, i + 65_536)))
    }
    return __lib.t.b64(raw).slice(0, n)
  }
  const data = (n: number): string => {
    const raw = new Uint8Array(n)
    for (let i = 0; i < n; i += 65_536) {
      crypto.getRandomValues(raw.subarray(i, Math.min(n, i + 65_536)))
    }
    return __lib.t.b64(raw)
  }
  const code = async (run: () => Promise<unknown>): Promise<string> => {
    const out = await __lib.t.attempt(run)
    return out.error ? out.error.code : 'ok'
  }
  /** Fills the origin until not even a small write goes in. */
  const fill = async (store: any): Promise<void> => {
    for (const size of [1_000_000, 200_000, 20_000]) {
      while ((await code(() => store.call('blobs.put', { data: data(size) }))) === 'ok');
    }
    let n = 0
    for (const size of [2_000, 200, 1]) {
      while (
        (await code(() =>
          store.call('kv.put', { ns: 'fill', key: `${size}-${n++}`, json: text(size) }),
        )) === 'ok'
      );
    }
  }
  /** Every row of the synced tables as the database holds it. */
  const rows = async (name: string): Promise<Record<string, any[]>> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const out: Record<string, any[]> = {}
    for (const t of ['chats', 'messages', 'runs', 'files', 'skills', 'memory_facts', 'kv']) {
      out[t] = await new Promise((resolve, reject) => {
        const r = db.transaction(t, 'readonly').objectStore(t).getAll()
        r.onsuccess = () => resolve(r.result.filter((row: any) => row.ns !== 'fill'))
        r.onerror = () => reject(r.error)
      })
    }
    db.close()
    return out
  }
  const marks = (): string[] => Object.keys(localStorage).filter((k) => k.includes(':mark:'))
  /** The clock of the store `seed` opens: `later` moves it past the minute a full store waits. */
  let skew = 0
  const now = () => Date.now() + skew
  const later = (ms = 61_000) => void (skew += ms)
  const lists = (): string[] => Object.keys(localStorage).filter((k) => k.includes(':free:'))
  /** Waits until the origin takes a write again (the browser keeps the room it saw a while). */
  const room = async (): Promise<void> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('room')
      r.onupgradeneeded = () => r.result.createObjectStore('room')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const puts = () =>
      new Promise<boolean>((resolve) => {
        const tx = db.transaction('room', 'readwrite')
        tx.objectStore('room').put('x', 'x')
        tx.oncomplete = () => resolve(true)
        tx.onabort = () => resolve(false)
      })
    while (!(await puts())) await __lib.t.sleep(200)
    db.close()
  }

  Object.assign(globalThis, {
    __full: { text, data, code, fill, rows, marks, lists, now, later, room },
  })
}

declare const __full: any

/** Chats, files (inline, a blob, a blob two things hold) and one of each other record. */
const seed = (page: Page, name: string) =>
  page.evaluate(async (name) => {
    const store = await __lib.StoreCore.open(name, { recordNotices: true, clock: __full.now })
    ;(globalThis as any).__store = store
    const big = (await store.call('blobs.put', { data: __full.data(2_000_000) })).sha256
    const shared = (await store.call('blobs.put', { data: __full.data(300_000) })).sha256
    for (const [chat, n] of [
      ['gone', 30],
      ['kept', 3],
    ] as const) {
      await store.call('messages.saveChat', {
        id: chat,
        title: `the ${chat} chat`,
        createdAt: 1,
        contentAt: 2,
        messages: Array.from({ length: n }, (_, i) => ({
          json: { id: `${chat}-${i}`, role: 'user', text: __full.text(3_000) },
          blobRefs: i === 1 ? [shared] : [],
        })),
      })
    }
    for (const chat of ['gone', 'kept']) {
      await store.call('session.append', {
        sessionId: chat,
        items: [{ text: __full.text(3_000) }, { text: __full.text(3_000) }],
      })
    }
    await store.call('files.put', { ns: 'w', path: 'small.bin', inline: __full.data(60_000) })
    await store.call('files.put', { ns: 'w', path: 'big.bin', sha256: big })
    await store.call('files.put', { ns: 'w', path: 'shared.bin', sha256: shared })
    await store.call('kv.put', { ns: 'n', key: 'setting', json: __full.text(20_000) })
    await store.call('memory.put', { id: 'fact', json: { text: __full.text(2_000) } })
    await store.call('skills.put', { id: 'skill', json: { body: __full.text(2_000) } })
    await store.call('runs.save', {
      runId: 'run',
      sessionId: 's',
      status: 'done',
      resumable: false,
      snapshot: { goal: __full.text(2_000) },
    })
    return { big, shared }
  }, name)

/** What is left of what `seed` wrote, asked through the ports. */
const left = (page: Page, sha: { big: string; shared: string }) =>
  page.evaluate(async ({ big, shared }) => {
    const store = (globalThis as any).__store
    const messages = async (chatId: string) =>
      (await store.call('messages.list', { chatId, limit: 500 })).items.length
    return {
      gone: (await store.call('chats.get', { id: 'gone' })) !== null,
      goneMessages: await messages('gone'),
      goneSession: (await store.call('session.read', { sessionId: 'gone' })).items.length,
      kept: (await store.call('chats.get', { id: 'kept' })) !== null,
      keptMessages: await messages('kept'),
      keptSession: (await store.call('session.read', { sessionId: 'kept' })).items.length,
      small: (await store.call('files.get', { ns: 'w', path: 'small.bin' })) !== null,
      big: (await store.call('files.get', { ns: 'w', path: 'big.bin' })) !== null,
      sharedFile: (await store.call('files.get', { ns: 'w', path: 'shared.bin' })) !== null,
      bigBytes: (await store.call('blobs.has', { sha256: big })).exists,
      sharedBytes: (await store.call('blobs.has', { sha256: shared })).exists,
      setting: (await store.call('kv.get', { ns: 'n', key: 'setting' })) !== null,
      fact: (await store.call('memory.get', { id: 'fact' })) !== null,
      skill: (await store.call('skills.get', { id: 'skill' })) !== null,
      run: (await store.call('runs.get', { runId: 'run' })) !== null,
    }
  }, sha)

const DELETES: [string, Record<string, unknown>][] = [
  ['files.delete', { ns: 'w', path: 'small.bin' }],
  ['files.delete', { ns: 'w', path: 'big.bin' }],
  ['chats.delete', { id: 'gone' }],
  ['kv.delete', { ns: 'n', key: 'setting' }],
  ['memory.delete', { id: 'fact' }],
  ['skills.delete', { id: 'skill' }],
  ['runs.delete', { runId: 'run' }],
]

const call = (page: Page, op: string, args: Record<string, unknown>): Promise<string> =>
  page.evaluate(([op, args]) => __full.code(() => (globalThis as any).__store.call(op, args)), [
    op,
    args,
  ] as const)

/** The tombstones of the rows `seed` wrote and `DELETES` removes: `table` to how many. */
const tombstones = (page: Page, name: string) =>
  page.evaluate(async (name) => {
    const rows = await __full.rows(name)
    return Object.fromEntries(
      Object.entries(rows).map(([t, list]: [string, any]) => [
        t,
        list.filter((r: any) => r.deleted_at != null).length,
      ]),
    )
  }, name)

const ALL_TOMBSTONES = {
  chats: 1,
  messages: 30,
  runs: 1,
  files: 2,
  skills: 1,
  memory_facts: 1,
  kv: 1,
}

const KEPT = {
  gone: false,
  goneMessages: 0,
  goneSession: 0,
  kept: true,
  keptMessages: 3,
  keptSession: 2,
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

test('a full store takes every delete, frees the bytes, and writes the tombstones', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    // Bytes stored again after the file that holds them was written: somebody may be about to
    // hold them, so they stay when the file goes.
    const again = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const data = __full.data(300_000)
      const { sha256 } = await store.call('blobs.put', { data })
      await store.call('files.put', { ns: 'w', path: 'again.bin', sha256 })
      await __lib.t.sleep(20)
      await store.call('blobs.put', { data })
      return sha256
    })
    await page.evaluate(() => __full.later())
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    const before = await page.evaluate(async () => (await navigator.storage.estimate()).usage!)
    // Full: nothing new goes in.
    expect(await call(page, 'kv.put', { ns: 'n', key: 'new', json: 'x' })).toBe('quota_exceeded')
    // First, while there is no room at all: the refused way, and the bytes stay.
    expect(await call(page, 'files.delete', { ns: 'w', path: 'again.bin' })).toBe('ok')
    expect(
      await page.evaluate(
        async (sha256) => (await (globalThis as any).__store.call('blobs.has', { sha256 })).exists,
        again,
      ),
    ).toBe(true)

    for (const [op, args] of DELETES) {
      expect(await call(page, op, args), `${op} ${JSON.stringify(args)}`).toBe('ok')
    }

    expect(await left(page, sha)).toEqual(KEPT)
    expect(await tombstones(page, 'full')).toEqual({ ...ALL_TOMBSTONES, files: 3 })
    expect(await page.evaluate(() => __full.marks())).toEqual([])
    // The bytes of big.bin, two megabytes, are free now, not after the collector's grace.
    const after = await page.evaluate(async () => (await navigator.storage.estimate()).usage!)
    expect(before - after).toBeGreaterThan(1_500_000)
    expect(await call(page, 'kv.put', { ns: 'n', key: 'new', json: 'x' })).toBe('ok')
  })
})

test('a death between the two steps leaves the chat gone, and the next opening its tombstones', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await page.evaluate(() => __full.later())
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)
    for (const [op, args] of DELETES) {
      const said = await page.evaluate(
        ([op, args]) => {
          const store = (globalThis as any).__store
          store.afterRemoveOnly = () => {
            throw new Error('the page dies here')
          }
          return __full.code(() => store.call(op, args))
        },
        [op, args] as const,
      )
      expect(said, op).toBe('internal')
    }
    // Gone for the person, no tombstone yet, and a mark for every delete.
    expect(await left(page, sha)).toEqual(KEPT)
    expect(await tombstones(page, 'full')).toEqual({
      chats: 0,
      messages: 0,
      runs: 0,
      files: 0,
      skills: 0,
      memory_facts: 0,
      kv: 0,
    })
    const held: string[] = await page.evaluate(() =>
      __full.marks().map((k: string) => localStorage.getItem(k)),
    )
    expect(held).toHaveLength(DELETES.length)
    // Keys and times: nothing of what was deleted.
    expect(held.join('')).not.toContain('the gone chat')
    expect(held.join('').length).toBeLessThan(5_000)

    await page.close()
    // Still no room: the opening succeeds, and the marks wait.
    const next = await tab()
    await next.evaluate(async () => {
      ;(globalThis as any).__store = await __lib.StoreCore.open('full')
    })
    expect(await left(next, sha)).toEqual(KEPT)
    expect(await next.evaluate(() => __full.marks())).toHaveLength(DELETES.length)
    // Room again: the next opening writes them.
    await limit(QUOTA * 2)
    await expect
      .poll(() =>
        next.evaluate(async () => {
          await (globalThis as any).__store.reopen()
          return __full.marks().length
        }),
      )
      .toBe(0)
    expect(await tombstones(next, 'full')).toEqual(ALL_TOMBSTONES)
    expect(await left(next, sha)).toEqual(KEPT)
  })
})

test('a mark writes nothing where there is a row: the delete that failed, the key made again', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)

    // The transaction that only removes fails after the mark is held: nothing is deleted, and the
    // mark is not kept.
    const failed = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const set = Storage.prototype.setItem
      let held = 0
      Storage.prototype.setItem = function (key: string, value: string) {
        set.call(this, key, value)
        held += 1
        store.abortBeforeCommit = true
      }
      const said = await __full.code(() => store.call('chats.delete', { id: 'gone' }))
      Storage.prototype.setItem = set
      return { said, held, marks: __full.marks() }
    })
    expect(failed).toEqual({ said: 'internal', held: 1, marks: [] })
    expect(await left(page, sha)).toMatchObject({ goneMessages: 30, goneSession: 2 })

    // The page dies instead, so the mark stays: the next opening finds the row and drops it.
    const died = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const set = Storage.prototype.setItem
      let entry = ['', '']
      Storage.prototype.setItem = function (key: string, value: string) {
        set.call(this, key, value)
        entry = [key, value]
        store.abortBeforeCommit = true
      }
      await __full.code(() => store.call('chats.delete', { id: 'gone' }))
      Storage.prototype.setItem = set
      localStorage.setItem(entry[0]!, entry[1]!)
      await store.reopen()
      return { marks: __full.marks() }
    })
    expect(died.marks).toEqual([])
    expect((await left(page, sha)).goneMessages).toBe(30)

    // A file deleted with its tombstone still a mark, and made again at the same path by a build
    // that knows nothing of marks: it stays.
    await page.evaluate(async () => {
      const store = (globalThis as any).__store
      store.afterRemoveOnly = () => {
        throw new Error('the page dies here')
      }
      await __full.code(() => store.call('files.delete', { ns: 'w', path: 'small.bin' }))
      store.afterRemoveOnly = null
    })
    const [key, value] = await page.evaluate(() => {
      const key = __full.marks()[0]!
      return [key, localStorage.getItem(key)!] as const
    })
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    const again = await page.evaluate(
      async ([key, value]) => {
        const store = (globalThis as any).__store
        await store.call('files.put', {
          ns: 'w',
          path: 'small.bin',
          inline: 'bmV3',
          mime: 'text/new',
        })
        localStorage.setItem(key, value)
        await store.reopen()
        const file = await store.call('files.get', { ns: 'w', path: 'small.bin' })
        return { inline: file?.inline, mime: file?.mime, marks: __full.marks() }
      },
      [key, value] as const,
    )
    expect(again).toEqual({ inline: 'bmV3', mime: 'text/new', marks: [] })
  })
})

test('a key made again while its mark waits keeps the spelling the old store had', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    await seed(page, 'full')
    await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const file = { ns: 'w', path: 'a%09b', inline: 'b2xk', legacyKey: 'a\tb' }
      await store.call('files.put', file)
      await __full.fill(store)
    })
    await overfull(page, limit)
    expect(await call(page, 'files.delete', { ns: 'w', path: 'a%09b' })).toBe('ok')
    expect(await page.evaluate(() => __full.marks())).toHaveLength(1)
    // Room again, and the next thing the store is asked is to make the same key: no opening and
    // no other delete between.
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    const again = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      await store.call('files.put', { ns: 'w', path: 'a%09b', inline: 'bmV3' })
      const file = await store.call('files.get', { ns: 'w', path: 'a%09b' })
      return { inline: file.inline, legacyKey: file.legacyKey, marks: __full.marks() }
    })
    expect(again).toEqual({ inline: 'bmV3', legacyKey: 'a\tb', marks: [] })
  })
})

test('bytes another tab stored a moment ago are not taken with the delete that released them', async () => {
  await onDevice(async ({ tab, limit }) => {
    const one = await tab()
    await seed(one, 'full')
    const two = await tab()
    // The other tab stores the bytes, this one writes a file of them, the other has not yet.
    const sha256: string = await two.evaluate(async () => {
      const store = await __lib.StoreCore.open('full')
      ;(globalThis as any).__store = store
      return (await store.call('blobs.put', { data: __full.data(400_000) })).sha256
    })
    await one.evaluate(async (sha256) => {
      const store = (globalThis as any).__store
      await store.call('files.put', { ns: 'w', path: 'mine.bin', sha256 })
      await __full.fill(store)
    }, sha256)
    await overfull(one, limit)
    expect(await call(one, 'files.delete', { ns: 'w', path: 'mine.bin' })).toBe('ok')
    await limit(QUOTA * 2)
    await two.evaluate(() => __full.room())
    expect(await call(two, 'files.put', { ns: 'w', path: 'theirs.bin', sha256 })).toBe('ok')
  })
})

test('the marks of one database take a bounded room: above it a delete fails as it did', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)
    await page.evaluate(() => {
      // What is held already, this database's and another's.
      localStorage.setItem('dudko-agent-store:full:mark:held', 'x'.repeat(998_500))
      localStorage.setItem('dudko-agent-store:full-2:mark:held', 'x'.repeat(999_000))
    })
    // A small delete still fits; the chat's thirty messages do not, and none of it goes.
    expect(await call(page, 'kv.delete', { ns: 'n', key: 'setting' })).toBe('ok')
    expect(await call(page, 'chats.delete', { id: 'gone' })).toBe('quota_exceeded')
    expect(await left(page, sha)).toMatchObject({ gone: true, goneMessages: 30, setting: false })
    expect(await page.evaluate(() => __full.marks().length)).toBe(3)
    await page.evaluate(() => localStorage.removeItem('dudko-agent-store:full:mark:held'))
    expect(await call(page, 'chats.delete', { id: 'gone' })).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ gone: false, goneMessages: 0 })
  })
})

test('a chat of several thousand messages goes whole, in one transaction', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    await page.evaluate(async () => {
      const store = await __lib.StoreCore.open('full')
      ;(globalThis as any).__store = store
      await store.call('messages.saveChat', {
        id: 'long',
        title: 'long',
        createdAt: 1,
        contentAt: 2,
        messages: Array.from({ length: 4_000 }, (_, i) => ({
          json: { id: `m${i}`, role: 'user', text: __full.text(400) },
          blobRefs: [],
        })),
      })
      await __full.fill(store)
    })
    await overfull(page, limit)
    // The page dies after the one transaction that removes: all of the chat is gone, none is left.
    const after = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      store.afterRemoveOnly = () => {
        throw new Error('the page dies here')
      }
      await __full.code(() => store.call('chats.delete', { id: 'long' }))
      const rows = await __full.rows('full')
      return { chats: rows.chats.length, messages: rows.messages.length }
    })
    expect(after).toEqual({ chats: 0, messages: 0 })
    await page.close()
    await limit(QUOTA * 2)
    const next = await tab()
    await next.evaluate(async () => {
      ;(globalThis as any).__store = await __lib.StoreCore.open('full')
    })
    await expect
      .poll(() =>
        next.evaluate(async () => {
          await (globalThis as any).__store.reopen()
          return __full.marks().length
        }),
      )
      .toBe(0)
    expect(await tombstones(next, 'full')).toMatchObject({ chats: 1, messages: 4_000 })
    expect(await next.evaluate(() => __full.marks())).toEqual([])
  })
})

test('two tabs deleting at once lose no mark', async () => {
  await onDevice(async ({ tab, limit }) => {
    const one = await tab()
    await seed(one, 'full')
    await one.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(one, limit)
    const two = await tab()
    await two.evaluate(async () => {
      ;(globalThis as any).__store = await __lib.StoreCore.open('full')
    })
    const dying = (page: Page, deletes: typeof DELETES) =>
      page.evaluate(async (deletes) => {
        const store = (globalThis as any).__store
        store.afterRemoveOnly = () => {
          throw new Error('the page dies here')
        }
        await Promise.all(deletes.map(([op, args]) => __full.code(() => store.call(op, args))))
      }, deletes)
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
    expect(await one.evaluate(() => __full.marks())).toHaveLength(DELETES.length)
    await limit(QUOTA * 2)
    await expect
      .poll(() =>
        one.evaluate(async () => {
          await (globalThis as any).__store.reopen()
          return __full.marks().length
        }),
      )
      .toBe(0)
    expect(await tombstones(one, 'full')).toEqual(ALL_TOMBSTONES)
  })
})

test('without localStorage a delete on a full store fails as it did, and takes nothing', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)
    await page.evaluate(() => {
      // A worker has none; a browser that refuses storage throws at the property.
      Object.defineProperty(window, 'localStorage', {
        get: () => {
          throw new DOMException('refused', 'SecurityError')
        },
      })
    })
    for (const [op, args] of DELETES) {
      expect(await call(page, op, args), op).toBe('quota_exceeded')
    }
    expect(await left(page, sha)).toMatchObject({
      gone: true,
      goneMessages: 30,
      small: true,
      big: true,
      bigBytes: true,
      setting: true,
      fact: true,
      skill: true,
      run: true,
    })
  })
})

test('a damaged mark is no error at the start, and deleting the database takes the marks', async () => {
  await onDevice(async ({ tab }) => {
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
      const store = await __lib.IndexedDbStorage.open('full', { scrubAfter: false })
      const rows = await __full.rows('full')
      await store.close()
      await __lib.IndexedDbStorage.deleteDatabase('full')
      return { chats: rows.chats.length, left: __full.marks() }
    })
    expect(out).toEqual({ chats: 0, left: ['dudko-agent-store:full-2:mark:x'] })
  })
})

test('the scrub of earlier deletes takes nothing on a full store, and goes on when there is room', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    await page.evaluate(async () => {
      // As an older build left them: tombstones that hold all they held.
      const loaded = await __lib.ConformanceStore.open('full')
      const at = { legacyKey: null, updatedAt: 900, deletedAt: 900 }
      await loaded.call('conformance.load', {
        tables: {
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
        },
      })
      // A clock two hours behind: to the wall's, the bytes nothing holds are old enough for a
      // refused write to take them.
      const store = await __lib.StoreCore.open('full', { clock: () => Date.now() - 7_200_000 })
      ;(globalThis as any).__store = store
      const { sha256 } = await store.call('blobs.put', { data: __full.data(200_000) })
      localStorage.setItem('old', sha256)
      await __full.fill(store)
    })
    await overfull(page, limit)
    const out = await page.evaluate(async () => {
      // The store opens, and the scrub it runs on its own is refused and stops.
      const store = await __lib.IndexedDbStorage.open('full', { scrubAfter: 0 })
      await __lib.t.sleep(500)
      const said = await __full.code(() => store.scrubTombstones())
      const rows = await __full.rows('full')
      const old = await store.call('blobs.has', { sha256: localStorage.getItem('old') })
      await store.close()
      return {
        said,
        old: old.exists,
        rows: rows.files.filter((r: any) => r.inline?.byteLength > 0).length,
        marks: __full.marks(),
      }
    })
    expect(out).toEqual({ said: 'quota_exceeded', old: true, rows: 60, marks: [] })
    await limit(QUOTA * 2)
    await page.evaluate(() => __full.room())
    await page.evaluate(async () => {
      ;(globalThis as any).__open = await __lib.IndexedDbStorage.open('full', { scrubAfter: 0 })
    })
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await __full.rows('full')).files.filter((r: any) => r.inline?.byteLength > 0).length,
        ),
      )
      .toBe(0)
    const rows = await page.evaluate(async () =>
      (await __full.rows('full')).files.map((r: any) => ({
        stamps: [r.change_seq, r.updated_at, r.deleted_at],
        size: r.size,
      })),
    )
    expect(rows).toHaveLength(60)
    expect(rows.every((r: any) => r.size === 0)).toBe(true)
    // The stamps are the ones the delete gave, not new ones.
    expect(
      rows.map((r: any) => r.stamps).sort((a: number[], b: number[]) => a[0]! - b[0]!),
    ).toEqual(Array.from({ length: 60 }, (_, i) => [i + 1, 900, 900]))
    expect(await page.evaluate(() => __full.marks())).toEqual([])
  })
})

/** Deletes `big.bin` twenty seconds after `seed` put it, with room, and fills the origin. */
const releasedThenFull = async (page: Page): Promise<void> => {
  await page.evaluate(() => __full.later(20_000))
  expect(await call(page, 'files.delete', { ns: 'w', path: 'big.bin' })).toBe('ok')
  await page.evaluate(() => __full.fill((globalThis as any).__store))
}

/** How many blobs the database holds. */
const blobCount = (page: Page, name: string): Promise<number> =>
  page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const n = await new Promise<number>((resolve, reject) => {
      const r = db.transaction('blobs', 'readonly').objectStore('blobs').count()
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    db.close()
    return n
  }, name)

/** A write that needs some hundred kilobytes: what `big.bin` held is room for it. */
const WRITE: [string, Record<string, unknown>] = [
  'kv.put',
  { ns: 'n', key: 'after', json: 'x'.repeat(100_000) },
]

test('a write refused for room takes the bytes a delete released, once they are a minute old', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    // Released too, but the chat's message still holds these.
    expect(await call(page, 'files.delete', { ns: 'w', path: 'shared.bin' })).toBe('ok')
    await releasedThenFull(page)
    expect(await left(page, sha)).toMatchObject({ big: false, bigBytes: true })
    expect(await call(page, ...WRITE)).toBe('quota_exceeded')
    expect(await left(page, sha)).toMatchObject({ bigBytes: true })
    expect(await page.evaluate(() => __full.lists())).toHaveLength(1)
    // A minute after they were put, not after they were released.
    await page.evaluate(() => __full.later(41_000))
    expect(await call(page, ...WRITE)).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ bigBytes: false, sharedBytes: true })
    expect(await page.evaluate(() => __full.lists())).toEqual([])
  })
})

test('bytes a delete on a full store leaves are listed, and go a minute on', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    await seed(page, 'full')
    const sha256 = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const sha256 = (await store.call('blobs.put', { data: __full.data(2_000_000) })).sha256
      await store.call('files.put', { ns: 'w', path: 'young.bin', sha256 })
      await __full.fill(store)
      return sha256
    })
    // Too young for the delete itself to take them.
    expect(await call(page, 'files.delete', { ns: 'w', path: 'young.bin' })).toBe('ok')
    expect(await call(page, ...WRITE)).toBe('quota_exceeded')
    await page.evaluate(() => __full.later())
    expect(await call(page, ...WRITE)).toBe('ok')
    expect(await call(page, 'files.put', { ns: 'w', path: 'gone.bin', sha256 })).toBe(
      'blob_missing',
    )
  })
})

test('two writes refused beside each other both take the room one of them made', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    await seed(page, 'full')
    await releasedThenFull(page)
    await page.evaluate(() => __full.later(41_000))
    const said = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const put = (key: string) =>
        __full.code(() => store.call('kv.put', { ns: 'n', key, json: 'x'.repeat(100_000) }))
      return Promise.all([put('one'), put('two')])
    })
    expect(said).toEqual(['ok', 'ok'])
  })
})

test('a refused write takes at most a hundred blobs, the released ones first', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await page.evaluate(() => __full.later(20_000))
    expect(await call(page, 'files.delete', { ns: 'w', path: 'big.bin' })).toBe('ok')
    await page.evaluate(async () => {
      const store = (globalThis as any).__store
      // Touched later than the released bytes: newest first, they would use the pass up.
      for (let i = 0; i < 120; i += 1) await store.call('blobs.put', { data: __full.data(100) })
      await __full.fill(store)
      __full.later(3_700_000)
    })
    const before = await blobCount(page, 'full')
    expect(await call(page, ...WRITE)).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ bigBytes: false, sharedBytes: true })
    expect(before - (await blobCount(page, 'full'))).toBe(100)
  })
})

test('where no release is listed, bytes nobody has touched for an hour make the room', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await releasedThenFull(page)
    await page.evaluate(() => {
      for (const key of __full.lists()) localStorage.removeItem(key)
    })
    await page.evaluate(() => __full.later(3_500_000))
    expect(await call(page, ...WRITE)).toBe('quota_exceeded')
    expect(await left(page, sha)).toMatchObject({ bigBytes: true })
    await page.evaluate(() => __full.later(200_000))
    expect(await call(page, ...WRITE)).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ bigBytes: false, sharedBytes: true })
  })
})

test('the bytes of a flow that is still running all come through a refusal in its middle', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    await seed(page, 'full')
    // Bytes a delete released, that the flow below puts again.
    const again = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const data = __full.data(500_000)
      const sha256 = (await store.call('blobs.put', { data })).sha256
      await store.call('files.put', { ns: 'w', path: 'again.bin', sha256 })
      return { data, sha256 }
    })
    await page.evaluate(() => __full.later())
    expect(await call(page, 'files.delete', { ns: 'w', path: 'again.bin' })).toBe('ok')
    const first = await page.evaluate(async ({ data }) => {
      const store = (globalThis as any).__store
      const put = async (data: string) => (await store.call('blobs.put', { data })).sha256
      await put(data)
      return put(__full.data(400_000))
    }, again)
    // Another delete's release, a minute old only when the flow finds no room.
    const other = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const sha256 = (await store.call('blobs.put', { data: __full.data(2_000_000) })).sha256
      await store.call('files.put', { ns: 'w', path: 'other.bin', sha256 })
      return sha256
    })
    expect(await call(page, 'files.delete', { ns: 'w', path: 'other.bin' })).toBe('ok')
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await page.evaluate(() => __full.later())
    const out = await page.evaluate(
      async ({ first, again }) => {
        const store = (globalThis as any).__store
        const second = (await store.call('blobs.put', { data: __full.data(400_000) })).sha256
        const third = (await store.call('blobs.put', { data: __full.data(400_000) })).sha256
        await store.call('messages.saveChat', {
          id: 'flow',
          title: 'flow',
          createdAt: 1,
          contentAt: 2,
          messages: [{ json: { id: 'f', role: 'user' }, blobRefs: [first, second, third, again] }],
        })
        return Promise.all(
          [first, second, third, again].map(
            async (sha256) => (await store.call('blobs.has', { sha256 })).exists,
          ),
        )
      },
      { first, again: again.sha256 },
    )
    expect(out).toEqual([true, true, true, true])
    expect(
      await page.evaluate(
        (sha256) => (globalThis as any).__store.call('blobs.has', { sha256 }),
        other,
      ),
    ).toEqual({ exists: false })
  })
})

test('a refused write never takes the bytes it names', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await releasedThenFull(page)
    await page.evaluate(() => __full.later(3_700_000))
    // The fill's own bytes are as old: they go first, being touched last.
    const named = ['files.put', { ns: 'w', path: 'named.bin', sha256: sha.big }] as const
    expect(await call(page, ...named)).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ bigBytes: true })
  })
})

test('a list of releases lasts a day, a damaged one goes, the database takes them along', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    await releasedThenFull(page)
    await page.evaluate(() => {
      localStorage.setItem('dudko-agent-store:full:free:cut', '{')
      localStorage.setItem(
        'dudko-agent-store:full:free:odd',
        '{"v":1,"database":"full","releases":[[1]]}',
      )
      // Another owner's: no write here takes it, so only its age can.
      const releases = [['someone', '0'.repeat(64), 0, __full.now()]]
      localStorage.setItem(
        'dudko-agent-store:full:free:else',
        JSON.stringify({ v: 1, database: 'full', releases }),
      )
      __full.later(41_000)
    })
    expect(await call(page, ...WRITE)).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ bigBytes: false })
    expect(await call(page, 'files.delete', { ns: 'w', path: 'shared.bin' })).toBe('ok')
    // The damaged two went with that look; the other owner's and the new one are there.
    expect(await page.evaluate(() => __full.lists())).toHaveLength(2)
    await page.evaluate(() => __full.later(86_400_000))
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await call(page, 'kv.put', { ns: 'n', key: 'last', json: 'x'.repeat(100_000) })
    expect(await page.evaluate(() => __full.lists())).toEqual([])
    await page.evaluate(async () => {
      localStorage.setItem('dudko-agent-store:full:free:cut', '{')
      await (globalThis as any).__store.close()
      await __lib.IndexedDbStorage.deleteDatabase('full')
    })
    expect(await page.evaluate(() => __full.lists())).toEqual([])
  })
})

test('a store that never fills up keeps no old or damaged release: opening and collect', async () => {
  await onDevice(async ({ tab }) => {
    const page = await tab()
    await seed(page, 'full')
    const damaged = () =>
      page.evaluate(() => localStorage.setItem('dudko-agent-store:full:free:cut', '{'))
    const lists = async () => (await page.evaluate(() => __full.lists())).length
    const remove = (path: string) => call(page, 'files.delete', { ns: 'w', path })
    const aDayOn = () => page.evaluate(() => __full.later(86_400_000))
    const reopen = () =>
      page.evaluate(async () => {
        await (globalThis as any).__store.close()
        ;(globalThis as any).__store = await __lib.StoreCore.open('full', { clock: __full.now })
      })

    expect(await remove('big.bin')).toBe('ok')
    await damaged()
    await reopen()
    // The release of a moment ago stays.
    expect(await lists()).toBe(1)
    await aDayOn()
    await reopen()
    expect(await lists()).toBe(0)

    expect(await remove('shared.bin')).toBe('ok')
    await aDayOn()
    await damaged()
    expect(await lists()).toBe(2)
    expect(await call(page, 'blobs.collect', {})).toBe('ok')
    expect(await lists()).toBe(0)
  })
})

test('bytes a delete on a full store takes itself leave no release listed', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    await seed(page, 'full')
    const sha = await page.evaluate(async () => {
      const store = (globalThis as any).__store
      const sha = (await store.call('blobs.put', { data: __full.data(10_000) })).sha256
      await store.call('messages.saveChat', {
        id: 'twice',
        title: 'twice',
        createdAt: 1,
        contentAt: 2,
        messages: [0, 1].map((i) => ({
          json: { id: `twice-${i}`, role: 'user' },
          blobRefs: [sha],
        })),
      })
      return sha as string
    })
    await page.evaluate(() => __full.later())
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)
    expect(await call(page, 'chats.delete', { id: 'twice' })).toBe('ok')
    const has = await page.evaluate(
      (sha) => (globalThis as any).__store.call('blobs.has', { sha256: sha }),
      sha,
    )
    expect(has).toEqual({ exists: false })
    expect(await page.evaluate(() => __full.lists())).toEqual([])
  })
})

test('a list of releases takes the room of the marks only where they leave it', async () => {
  await onDevice(async ({ tab, limit }) => {
    const page = await tab()
    const sha = await seed(page, 'full')
    // No room for one more list: the delete goes as ever.
    await page.evaluate(() => {
      localStorage.setItem('dudko-agent-store:full:mark:held', 'x'.repeat(999_900))
    })
    expect(await call(page, 'files.delete', { ns: 'w', path: 'big.bin' })).toBe('ok')
    expect(await page.evaluate(() => __full.lists())).toEqual([])
    // Lists that fill the room give way to the marks of a delete.
    await page.evaluate(() => {
      localStorage.removeItem('dudko-agent-store:full:mark:held')
      localStorage.setItem('dudko-agent-store:full:free:held', 'x'.repeat(999_900))
    })
    await page.evaluate(() => __full.fill((globalThis as any).__store))
    await overfull(page, limit)
    expect(await call(page, 'chats.delete', { id: 'gone' })).toBe('ok')
    expect(await left(page, sha)).toMatchObject({ gone: false, goneMessages: 0 })
    expect(await page.evaluate(() => __full.lists())).not.toContain(
      'dudko-agent-store:full:free:held',
    )
  })
})
