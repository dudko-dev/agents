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
  const later = () => void (skew += 61_000)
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
    __full: { text, data, code, fill, rows, marks, now, later, room },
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
      kept: (await store.call('chats.get', { id: 'kept' })) !== null,
      keptMessages: await messages('kept'),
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
    expect((await left(page, sha)).goneMessages).toBe(30)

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
      const store = await __lib.StoreCore.open('full')
      ;(globalThis as any).__store = store
      await __full.fill(store)
    })
    await overfull(page, limit)
    const out = await page.evaluate(async () => {
      // The store opens, and the scrub it runs on its own is refused and stops.
      const store = await __lib.IndexedDbStorage.open('full', { scrubAfter: 0 })
      await __lib.t.sleep(500)
      const said = await __full.code(() => store.scrubTombstones())
      const rows = await __full.rows('full')
      await store.close()
      return {
        said,
        rows: rows.files.filter((r: any) => r.inline?.byteLength > 0).length,
        marks: __full.marks(),
      }
    })
    expect(out).toEqual({ said: 'quota_exceeded', rows: 60, marks: [] })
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
