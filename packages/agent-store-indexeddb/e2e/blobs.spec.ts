// Blobs of megabytes in parts, in the real browser: the commit verifies the set inside one
// transaction (so the hash cannot wait for `crypto.subtle`), a damaged set is never read as whole,
// and what was never finished is collected with its parts.
import { expect, test } from './helpers.ts'

test('blobs of 1, 2.5 and 4 MiB go up in parts (in any order) and come back whole and by range', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const MIB = 1024 * 1024
    const s = await __lib.ConformanceStore.open('blobs')
    const t = __lib.t
    const results: Record<string, unknown>[] = []
    for (const [n, part] of [
      [MIB, MIB / 2],
      [2.5 * MIB, MIB],
      [4 * MIB, MIB],
      [4 * MIB + 3, 1_000_003],
    ] as const) {
      const bytes: Uint8Array = t.bytes(n, n)
      const sha = t.hex(bytes)
      const subtle = await t.subtleHex(bytes)
      const begun = await s.call('blobs.begin', { sha256: sha, size: n })
      const count = Math.ceil(n / part)
      // Last part first: the order of arrival is not the order of the bytes.
      for (let i = count - 1; i >= 0; i -= 1) {
        await s.call('blobs.putPart', {
          sha256: sha,
          index: i,
          data: t.b64(bytes.subarray(i * part, (i + 1) * part)),
        })
      }
      const hiddenBefore = (await s.call('blobs.has', { sha256: sha })).exists
      const gotBefore = await s.call('blobs.get', { sha256: sha })
      const committed = await s.call('blobs.commit', { sha256: sha })
      const whole = await s.call('blobs.get', { sha256: sha })
      const ranges: boolean[] = []
      for (const [offset, length] of [
        [0, 10],
        [part - 5, 10],
        [part, part],
        [n - 3, 100],
        [n - 1, 1],
        [3, n],
        [n, 5],
        [n + 100, 5],
      ] as [number, number][]) {
        const r = await s.call('blobs.get', { sha256: sha, offset, length })
        const from = Math.min(offset, n)
        const to = Math.min(from + length, n)
        ranges.push(t.equal(t.fromB64(r.data), bytes.subarray(from, to)) && r.size === n)
      }
      results.push({
        n,
        agrees: sha === subtle,
        state: begun.state,
        hiddenBefore,
        gotBefore,
        committed: committed.size,
        wholeSame: t.equal(t.fromB64(whole.data), bytes),
        ranges,
      })
    }
    await s.close()
    return results
  })
  for (const r of out) {
    expect(r.agrees, `the page's SHA-256 is the browser's, ${r.n} bytes`).toBe(true)
    expect(r.state).toBe('new')
    expect(r.hiddenBefore, 'an unfinished blob is invisible').toBe(false)
    expect(r.gotBefore).toBeNull()
    expect(r.committed).toBe(r.n)
    expect(r.wholeSame).toBe(true)
    expect(r.ranges).toEqual(Array(8).fill(true))
  }
})

test('blobs.put takes a blob of 4 MiB in one call, and its name is the SHA-256 of its bytes', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('put', { broadcast: false })
    const t = __lib.t
    const bytes: Uint8Array = t.bytes(4 * 1024 * 1024, 5)
    const put = await s.call('blobs.put', { data: t.b64(bytes) })
    const again = await s.call('blobs.put', { data: t.b64(bytes) })
    const got = await s.call('blobs.get', { sha256: put.sha256 })
    await s.close()
    return {
      sha: put.sha256,
      expected: await t.subtleHex(bytes),
      again: again.sha256,
      same: t.equal(t.fromB64(got.data), bytes),
    }
  })
  expect(out.sha).toBe(out.expected)
  expect(out.again).toBe(out.expected)
  expect(out.same).toBe(true)
})

test('a commit is refused for a gap, then a wrong size, then a wrong hash, and the set can be finished', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('commit')
    const t = __lib.t
    const bytes: Uint8Array = t.bytes(300_000, 9)
    const sha = t.hex(bytes)
    const part = (i: number) => t.b64(bytes.subarray(i * 100_000, (i + 1) * 100_000))
    const call = (op: string, args: object) => t.attempt(() => s.call(op, args))
    await s.call('blobs.begin', { sha256: sha, size: bytes.length })
    await s.call('blobs.putPart', { sha256: sha, index: 0, data: part(0) })
    await s.call('blobs.putPart', { sha256: sha, index: 2, data: part(2) })
    const gap = await call('blobs.commit', { sha256: sha })
    await s.call('blobs.putPart', { sha256: sha, index: 1, data: t.b64(t.bytes(99_999, 1)) })
    const size = await call('blobs.commit', { sha256: sha })
    await s.call('blobs.putPart', { sha256: sha, index: 1, data: t.b64(t.bytes(100_000, 1)) })
    const hash = await call('blobs.commit', { sha256: sha })
    const visibleThen = (await s.call('blobs.has', { sha256: sha })).exists
    await s.call('blobs.putPart', { sha256: sha, index: 1, data: part(1) })
    const done = await call('blobs.commit', { sha256: sha })
    const again = await call('blobs.commit', { sha256: sha })
    const late = await call('blobs.putPart', { sha256: sha, index: 0, data: part(0) })
    await s.close()
    return { gap, size, hash, visibleThen, done, again, late }
  })
  expect(out.gap.error.code).toBe('blob_mismatch')
  expect(out.gap.error.message).toMatch(/gap/)
  expect(out.size.error.code).toBe('blob_mismatch')
  expect(out.size.error.message).toMatch(/bytes, declared 300000/)
  expect(out.hash.error.code).toBe('blob_mismatch')
  expect(out.hash.error.message).toMatch(/do not hash/)
  expect(out.visibleThen).toBe(false)
  expect(out.done.ok.size).toBe(300_000)
  expect(out.again.ok.size).toBe(300_000)
  expect(out.late.error.code).toBe('invalid_argument')
})

test('a complete blob that lost a part is never read as whole, and putting the bytes again heals it', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('damage')
    const t = __lib.t
    const MIB = 1024 * 1024
    const bytes: Uint8Array = t.bytes(3 * MIB, 3)
    const sha = t.hex(bytes)
    await s.call('blobs.begin', { sha256: sha, size: bytes.length })
    for (let i = 0; i < 3; i += 1) {
      await s.call('blobs.putPart', {
        sha256: sha,
        index: i,
        data: t.b64(bytes.subarray(i * MIB, (i + 1) * MIB)),
      })
    }
    await s.call('blobs.commit', { sha256: sha })
    await s.call('files.put', { ns: 'f', path: 'big', sha256: sha })
    // Another window's cleanup, a bug, a browser that lost a record: the middle part is gone.
    const db = s.core.rawDatabase
    await db.delete('blob_parts', ['local', sha, 1])
    const call = (op: string, args: object) => t.attempt(() => s.call(op, args))
    const get = await call('blobs.get', { sha256: sha })
    const range = await call('blobs.get', { sha256: sha, offset: 0, length: 10 })
    const middle = await call('blobs.get', { sha256: sha, offset: MIB + 1, length: 10 })
    const has = (await s.call('blobs.has', { sha256: sha })).exists
    const reference = await call('files.put', { ns: 'f', path: 'other', sha256: sha })
    // Begin again: the set starts from nothing; putting the same bytes heals it.
    const begun = await s.call('blobs.begin', { sha256: sha, size: bytes.length })
    const hasAfterBegin = (await s.call('blobs.has', { sha256: sha })).exists
    await s.call('blobs.put', { data: t.b64(bytes) })
    const healed = await call('blobs.get', { sha256: sha })
    await s.close()
    return {
      get,
      range,
      middle,
      has,
      reference,
      begun,
      hasAfterBegin,
      healed: healed.ok && t.equal(t.fromB64(healed.ok.data), bytes),
    }
  })
  expect(out.get.error.code).toBe('blob_missing')
  // The first part is still there, but the set is judged as a whole, not part by part.
  expect(out.range.error.code).toBe('blob_missing')
  expect(out.middle.error.code).toBe('blob_missing')
  expect(out.has).toBe(false)
  expect(out.reference.error.code).toBe('blob_missing')
  expect(out.begun).toEqual({ state: 'new', parts: 0 })
  expect(out.hasAfterBegin).toBe(false)
  expect(out.healed).toBe(true)
})

test('a part cut short after the commit is never read as bytes, and a put heals it', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('cut')
    const t = __lib.t
    const bytes: Uint8Array = t.bytes(300_000, 5)
    const { sha256 } = await s.call('blobs.put', { data: t.b64(bytes) })
    const db = s.core.rawDatabase
    const row = await db.get('blob_parts', ['local', sha256, 0])
    row.data = row.data.slice(0, row.data.length - 1)
    await db.put('blob_parts', row)
    const call = (op: string, args: object) => t.attempt(() => s.call(op, args))
    const get = await call('blobs.get', { sha256 })
    const range = await call('blobs.get', { sha256, offset: 0, length: 10 })
    await s.call('blobs.put', { data: t.b64(bytes) })
    const healed = await call('blobs.get', { sha256 })
    await s.close()
    return { get, range, healed: healed.ok && t.equal(t.fromB64(healed.ok.data), bytes) }
  })
  expect(out.get.error.code).toBe('blob_missing')
  expect(out.range.error.code).toBe('blob_missing')
  expect(out.healed).toBe(true)
})

test('a complete blob whose parts are short is missing, never short, and a put heals it', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const t = __lib.t
    const s = await __lib.ConformanceStore.open('short')
    const png = new TextEncoder().encode('PNGDATA')
    const sha = t.hex(png)
    // A store written by something that lost bytes: the row says 7 bytes, the parts hold 3.
    await s.call('conformance.load', {
      tables: {
        blobs: [
          { ownerId: 'local', sha256: sha, size: 7, complete: true, createdAt: 1, lastTouched: 1 },
        ],
        blob_parts: [
          { ownerId: 'local', sha256: sha, idx: 0, data: t.b64(new TextEncoder().encode('abc')) },
        ],
      },
    })
    const call = (op: string, args: object) => t.attempt(() => s.call(op, args))
    const has = (await s.call('blobs.has', { sha256: sha })).exists
    const get = await call('blobs.get', { sha256: sha })
    const reference = await call('files.put', { ns: 'f', path: 'a', sha256: sha })
    await s.call('blobs.put', { data: t.b64(png) })
    const hasAfter = (await s.call('blobs.has', { sha256: sha })).exists
    const got = await call('blobs.get', { sha256: sha })
    await s.close()
    return {
      has,
      get,
      reference,
      hasAfter,
      text: got.ok && new TextDecoder().decode(t.fromB64(got.ok.data)),
    }
  })
  expect(out.has).toBe(false)
  expect(out.get.error.code).toBe('blob_missing')
  expect(out.reference.error.code).toBe('blob_missing')
  expect(out.hasAfter).toBe(true)
  expect(out.text).toBe('PNGDATA')
})

test('the collector removes what nobody finished, with its parts, only after more than the grace', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('collect')
    const t = __lib.t
    const bytes: Uint8Array = t.bytes(200_000, 4)
    const sha = t.hex(bytes)
    await s.call('clock.set', { now: 1_000_000 })
    await s.call('blobs.begin', { sha256: sha, size: bytes.length })
    await s.call('blobs.putPart', {
      sha256: sha,
      index: 0,
      data: t.b64(bytes.subarray(0, 100_000)),
    })
    const parts = async () =>
      (await s.call('conformance.dump', { tables: ['blob_parts'] })).tables.blob_parts.length
    const results: Record<string, unknown> = { before: await parts() }
    await s.call('clock.advance', { ms: 86_400_000 })
    results.atGrace = (await s.call('blobs.collect', {})).removed
    results.partsAtGrace = await parts()
    await s.call('clock.advance', { ms: 1 })
    results.pastGrace = (await s.call('blobs.collect', {})).removed
    results.partsAfter = await parts()
    results.rows = (await s.call('conformance.dump', { tables: ['blobs'] })).tables.blobs.length
    results.sha = sha
    await s.close()
    return results
  })
  expect(out.before).toBe(1)
  expect(out.atGrace).toEqual([])
  expect(out.partsAtGrace).toBe(1)
  expect(out.pastGrace).toEqual([out.sha])
  expect(out.partsAfter).toBe(0)
  expect(out.rows).toBe(0)
})

test('a referenced blob is not collected, and is once nothing references it', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('refs')
    const t = __lib.t
    const bytes: Uint8Array = t.bytes(150_000, 8)
    const { sha256 } = await s.call('blobs.put', { data: t.b64(bytes) })
    await s.call('files.put', { ns: 'f', path: 'a', sha256 })
    await s.call('files.put', { ns: 'f', path: 'b', sha256 })
    await s.call('clock.advance', { ms: 3 * 86_400_000 })
    const held = (await s.call('blobs.collect', {})).removed
    await s.call('files.delete', { ns: 'f', path: 'a' })
    const stillHeld = (await s.call('blobs.collect', {})).removed
    await s.call('files.delete', { ns: 'f', path: 'b' })
    // Releasing the last reference counts as a use: the grace starts again.
    const justReleased = (await s.call('blobs.collect', {})).removed
    await s.call('clock.advance', { ms: 86_400_001 })
    const released = (await s.call('blobs.collect', {})).removed
    await s.close()
    return { sha256, held, stillHeld, justReleased, released }
  })
  expect(out.held).toEqual([])
  expect(out.stillHeld).toEqual([])
  expect(out.justReleased).toEqual([])
  expect(out.released).toEqual([out.sha256])
})

test('a save of a chat reads what its messages reference at once: unchanged ones are not rewritten, under any ids', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('chat-refs')
    const t = __lib.t
    const put = async (seed: number) => {
      const bytes: Uint8Array = t.bytes(64, seed)
      return (await s.call('blobs.put', { data: t.b64(bytes) })).sha256 as string
    }
    const [one, two] = [await put(1), await put(2)]
    // Message ids at both ends of what a reference id can begin with, and chats whose ids begin
    // alike: `c`, `c0` and `c.` are each other's neighbours in the index.
    const ids = ['%09', '0', 'z', '~last']
    const messages = (refs: string[]) =>
      ids.map((id) => ({ json: { id, role: 'user', content: id }, blobRefs: refs }))
    // A tab that has seen the chat as it was last saved: it is written, not merged into.
    const seen = new Map<string, number>()
    const save = async (id: string, refs: string[]) => {
      const changeSeq = seen.get(id)
      const answer = await s.call('messages.saveChat', {
        id,
        title: id,
        createdAt: 1,
        contentAt: 1,
        messages: messages(refs),
        ...(changeSeq === undefined
          ? {}
          : { base: { contentAt: 1, changeSeq, known: ids.map((_, i) => i) } }),
      })
      seen.set(id, answer.chat.changeSeq)
      return answer
    }
    const counters = (answer: any) => answer.messages.map((m: any) => m.changeSeq)
    const held = async () =>
      (await s.call('conformance.dump', { tables: ['blob_refs'] })).tables.blob_refs
        .map((r: any) => `${r.refId} ${r.sha256 === one ? 'one' : 'two'}`)
        .sort()

    for (const id of ['c0', 'c.']) await save(id, [two])
    const first = counters(await save('c', [one, two]))
    const again = counters(await save('c', [one, two]))
    const afterSame = await held()
    const changed = counters(await save('c', [two]))
    const none = counters(await save('c', []))
    const afterNone = await held()
    const stillNone = counters(await save('c', []))
    await s.close()
    return { first, again, afterSame, changed, none, stillNone, afterNone }
  })
  expect(out.again).toEqual(out.first)
  expect(out.afterSame.filter((r: string) => r.startsWith('c/')).length).toBe(8)
  expect(out.changed.every((n: number, i: number) => n > out.first[i])).toBe(true)
  expect(out.none.every((n: number, i: number) => n > out.changed[i])).toBe(true)
  expect(out.stillNone).toEqual(out.none)
  // Released by the chat that was saved, and by it only.
  expect(out.afterNone.length).toBe(8)
  expect(out.afterNone.every((r: string) => /^(c0|c\.)\/.* two$/.test(r))).toBe(true)
})

test('a message that left a chat and is saved in it again keeps the key it had before', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('chat-legacy')
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    await s.call('messages.put', {
      chatId: 'c',
      msgId: 'x%09',
      legacyKey: 'x\t',
      ord: 1,
      json: { id: 'x%09', role: 'user', content: 'kept' },
      contentAt: 1,
    })
    const save = async (ids: string[]) => {
      const head = await s.call('chats.get', { id: 'c' })
      return s.call('messages.saveChat', {
        id: 'c',
        title: 't',
        createdAt: 1,
        contentAt: 1,
        messages: ids.map((id) => ({ json: { id, role: 'user', content: id } })),
        base: { contentAt: 1, changeSeq: head.changeSeq, known: ids.map((_, i) => i) },
      })
    }
    await save(['y'])
    const gone = await s.call('messages.get', { chatId: 'c', msgId: 'x%09' })
    const back = (await save(['y', 'x%09'])).messages[1]
    const stored = await s.call('messages.get', { chatId: 'c', msgId: 'x%09' })
    await s.close()
    return { gone, back: back.legacyKey, stored: stored.legacyKey }
  })
  expect(out).toEqual({ gone: null, back: 'x\t', stored: 'x\t' })
})
