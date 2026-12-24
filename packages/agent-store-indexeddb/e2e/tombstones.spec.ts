// What the store does with tombstones written before a delete blanked them (or by an older build
// in another tab): the opening scrubs them a while later, and no live row is ever touched.
import { expect, test } from './helpers.ts'

test.beforeEach(async ({ app }) => {
  await app.evaluate(() => {
    const at = (changeSeq: number, dead: boolean, ownerId = 'local') => ({
      ownerId,
      changeSeq,
      updatedAt: dead ? 900 : 500,
      deletedAt: dead ? 900 : null,
    })
    Object.assign(globalThis, {
      /** A store of `n` messages of each kind, live and deleted-the-old-way, two owners. */
      __old: async (name: string, n: number) => {
        const chat = (ownerId: string, seq: number) => ({
          id: 'c',
          title: 'Live chat',
          createdAt: 1,
          contentAt: 2,
          usage: { inputTokens: 1 },
          source: 'https://agent.example',
          legacyKey: null,
          ...at(seq, false, ownerId),
        })
        const messages = Array.from({ length: n }, (_, i) => [
          {
            chatId: 'c',
            msgId: `dead${i}`,
            ord: i,
            json: { text: `deleted ${i}` },
            legacyKey: null,
            ...at(10 + 2 * i, true),
          },
          {
            chatId: 'c',
            msgId: `live${i}`,
            ord: i + 0.5,
            json: { text: `kept ${i}` },
            legacyKey: null,
            ...at(11 + 2 * i, false),
          },
        ]).flat()
        const file = (path: string, seq: number, dead: boolean, ownerId = 'local') => ({
          ns: 'w',
          path,
          size: 7,
          mime: 'text/plain',
          encoding: 'utf8',
          sha256: null,
          inline: 'cHJpdmF0ZQ==',
          legacyKey: null,
          ...at(seq, dead, ownerId),
        })
        const s = await __lib.ConformanceStore.open(name)
        await s.call('conformance.load', {
          tables: {
            chats: [chat('local', 1), chat('other', 1)],
            messages,
            files: [
              file('gone', 2, true),
              file('kept', 3, false),
              file('hers', 2, true, 'other'),
              file('hers-kept', 3, false, 'other'),
            ],
            kv: [{ ns: 'n', key: 'gone', json: 'private', legacyKey: null, ...at(4, true) }],
            owner_state: [
              { ownerId: 'local', changeSeq: 11 + 2 * n, vectorsModel: null },
              { ownerId: 'other', changeSeq: 3, vectorsModel: null },
            ],
            meta: [{ key: 'schema_version', value: '1' }],
          },
        })
        await s.close()
      },
      __dump: async (name: string) => {
        const s = await __lib.ConformanceStore.open(name, false)
        const { tables } = await s.call('conformance.dump', {})
        await s.close()
        return tables
      },
      /** The deleted rows that still hold something. */
      __held: (tables: any): number =>
        [
          ...tables.messages.filter((r: any) => r.deletedAt !== null && r.json !== null),
          ...tables.files.filter((r: any) => r.deletedAt !== null && r.inline !== ''),
          ...tables.kv.filter((r: any) => r.deletedAt !== null && r.json !== null),
        ].length,
    })
  })
})

test('the opening blanks old tombstones after its delay, and leaves every live row as it was', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const g = globalThis as any
    await g.__old('later', 700)
    const before = await g.__dump('later')
    const s = await __lib.IndexedDbStorage.open('later', { broadcast: false, scrubAfter: 300 })
    const notices: unknown[] = []
    s.onNotice((n: unknown) => notices.push(n))
    // At once: the opening waits for nothing and has touched nothing.
    const atOnce = g.__held(await g.__dump('later'))
    let after = await g.__dump('later')
    for (let i = 0; i < 200 && g.__held(after) > 0; i += 1) {
      await new Promise((go) => setTimeout(go, 50))
      after = await g.__dump('later')
    }
    await s.close()
    return { before, after, atOnce, notices }
  })
  expect(out.atOnce).toBe(703)
  expect(out.notices).toEqual([])
  for (const [name, rows] of Object.entries(out.before as Record<string, any[]>)) {
    const now = (out.after as Record<string, any[]>)[name]!
    // Live rows: every column as it was.
    const live = (r: any) => r.deletedAt === undefined || r.deletedAt === null
    expect(now.filter(live), name).toEqual(rows.filter(live))
    // Tombstones: the same rows, numbers and times.
    const marks = (r: any) => [r.ownerId, r.msgId ?? r.path ?? r.key, r.changeSeq, r.updatedAt]
    expect(now.filter((r) => !live(r)).map(marks), name).toEqual(
      rows.filter((r) => !live(r)).map(marks),
    )
  }
  const dead = out.after.messages.filter((r: any) => r.deletedAt !== null)
  expect(dead).toHaveLength(700)
  expect(dead.every((r: any) => r.json === null && r.ord === 0)).toBe(true)
  expect(out.after.files.filter((r: any) => r.deletedAt !== null)).toMatchObject([
    { path: 'gone', size: 0, mime: null, inline: '' },
    { path: 'hers', size: 0, mime: null, inline: '' },
  ])
  expect(out.after.kv).toMatchObject([{ key: 'gone', json: null }])
})

test('`scrubAfter: false` leaves them to `scrubTombstones`, which also takes what an older build deletes beside', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const g = globalThis as any
    await g.__old('asked', 3)
    const s = await __lib.IndexedDbStorage.open('asked', { broadcast: false, scrubAfter: false })
    await new Promise((go) => setTimeout(go, 100))
    const untouched = g.__held(await g.__dump('asked'))
    const first = await s.scrubTombstones()
    const second = await s.scrubTombstones()
    // An older build marks a row deleted and keeps what it held.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('asked')
      open.onsuccess = () => {
        const tx = open.result.transaction(['kv'], 'readwrite')
        tx.objectStore('kv').openCursor().onsuccess = (e: any) => {
          const cursor = e.target.result
          if (!cursor) return
          cursor.update({ ...cursor.value, json: '"private again"' })
          cursor.continue()
        }
        tx.oncomplete = () => {
          open.result.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
    })
    const third = await s.scrubTombstones()
    const held = g.__held(await g.__dump('asked'))
    await s.close()
    return { untouched, first, second, third, held }
  })
  expect(out).toEqual({ untouched: 6, first: 6, second: 0, third: 1, held: 0 })
})

test('rows revived while the scrub runs keep what was written to them', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const g = globalThis as any
    await g.__old('beside', 1500)
    const s = await __lib.IndexedDbStorage.open('beside', { broadcast: false, scrubAfter: false })
    let done = false
    const scrub = s.scrubTombstones().then((n: number) => {
      done = true
      return n
    })
    // From the far end towards the scrub, and writes of live rows among them.
    const revived: number[] = []
    let during = 0
    for (let i = 1499; i >= 0; i -= 7) {
      for (const msgId of [`dead${i}`, `live${i}`]) {
        await s.call('messages.put', {
          chatId: 'c',
          msgId,
          ord: i,
          json: { text: `new ${msgId}` },
          contentAt: 3,
        })
      }
      revived.push(i)
      if (!done) during += 1
    }
    const scrubbed = await scrub
    const tables = await g.__dump('beside')
    await s.close()
    const by = new Map(tables.messages.map((r: any) => [r.msgId, r]))
    const wrong = revived.flatMap((i) =>
      [`dead${i}`, `live${i}`].filter((id) => (by.get(id) as any).json?.text !== `new ${id}`),
    )
    const others = tables.messages.filter(
      (r: any) => r.msgId.startsWith('live') && !revived.includes(Number(r.msgId.slice(4))),
    )
    return {
      wrong,
      during,
      scrubbed,
      held: g.__held(tables),
      kept: others.every((r: any) => r.json.text === `kept ${r.msgId.slice(4)}`),
    }
  })
  expect(out.wrong).toEqual([])
  expect(out.kept).toBe(true)
  expect(out.held).toBe(0)
  // Some of the writes really ran while the scrub did.
  expect(out.during).toBeGreaterThan(0)
  expect(out.scrubbed).toBeGreaterThan(1000)
})

test('a store closed in the middle leaves the rest for the next opening, and a timer for nobody', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const g = globalThis as any
    await g.__old('half', 500)
    const s = await __lib.IndexedDbStorage.open('half', { broadcast: false, scrubAfter: false })
    const run = s.scrubTombstones().catch(() => 'stopped')
    await s.close()
    await run
    const left = g.__held(await g.__dump('half'))
    // Closed before its delay is over: nothing runs.
    const early = await __lib.IndexedDbStorage.open('half', { broadcast: false, scrubAfter: 50 })
    await early.close()
    await new Promise((go) => setTimeout(go, 200))
    const still = g.__held(await g.__dump('half'))
    const again = await __lib.IndexedDbStorage.open('half', { broadcast: false, scrubAfter: 0 })
    let held = still
    for (let i = 0; i < 200 && held > 0; i += 1) {
      await new Promise((go) => setTimeout(go, 50))
      held = g.__held(await g.__dump('half'))
    }
    await again.close()
    return { left, still, held }
  })
  expect(out.left).toBeGreaterThan(0)
  expect(out.left).toBeLessThanOrEqual(503)
  expect(out.still).toBe(out.left)
  expect(out.held).toBe(0)
})
