// One call is one transaction: all of it or none, one writer at a time per store, and a notice only
// after the commit.
import { expect, test } from './helpers.ts'

test('a crash before any row of a multi-row write leaves nothing and tells nobody', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('crash')
    const call = (op: string, args: object) => __lib.t.attempt(() => s.call(op, args))
    await call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    const { sha256 } = await s.call('blobs.put', { data: 'AQID' })
    await s.call('conformance.drainNotices', {})
    const before = await s.call('conformance.dump', {})
    const results: unknown[] = []
    // The write below counts rows: the message, its reference to the blob, the header. Dying
    // before any of them (0, 1, 2) leaves the store as it was.
    for (let rows = 0; rows < 6; rows += 1) {
      await s.call('conformance.crashAfter', { rows })
      const r = await call('messages.put', {
        chatId: 'c',
        msgId: 'm',
        ord: 1,
        json: { id: 'm', role: 'user', content: 'x' },
        contentAt: 5,
        blobRefs: [sha256],
      })
      const after = await s.call('conformance.dump', {})
      const notices = (await s.call('conformance.drainNotices', {})).notices
      results.push({
        rows,
        code: r.error?.code ?? 'ok',
        same: JSON.stringify(after) === JSON.stringify(before),
        notices: notices.length,
      })
      if (r.ok) break
    }
    await s.close()
    return results
  })
  const failures = out.filter((r: any) => r.code === 'crashed')
  expect(failures.length).toBe(3)
  for (const r of failures as any[]) {
    expect(r.same, `a crash before row ${r.rows + 1} changed the store`).toBe(true)
    expect(r.notices).toBe(0)
  }
  // When the armed row is past the last one the write simply succeeds.
  expect((out.at(-1) as any).code).toBe('ok')
})

test('a transaction the browser fails at the commit leaves nothing and tells nobody', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('commit-fails')
    const heard: unknown[] = []
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    await s.call('conformance.drainNotices', {})
    const before = JSON.stringify(await s.call('conformance.dump', {}))
    s.core.abortBeforeCommit = true
    const r = await __lib.t.attempt(() => s.call('chats.rename', { id: 'c', title: 'changed' }))
    const after = JSON.stringify(await s.call('conformance.dump', {}))
    heard.push(...(await s.call('conformance.drainNotices', {})).notices)
    // The next call is not affected by the one before it.
    const next = await __lib.t.attempt(() => s.call('chats.rename', { id: 'c', title: 'again' }))
    await s.close()
    return { r, same: before === after, heard, next: next.ok?.title }
  })
  expect(out.r.error).toBeTruthy()
  expect(out.r.error.code).not.toBe('crashed')
  expect(out.same).toBe(true)
  expect(out.heard).toEqual([])
  expect(out.next).toBe('again')
})

test('instances that write at once never take one change number twice', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const open = () => __lib.IndexedDbStorage.open('race', { broadcast: false })
    const [a, b, c] = [await open(), await open(), await open()]
    const writes: Promise<{ changeSeq: number }>[] = []
    for (let i = 0; i < 40; i += 1) {
      for (const [n, s] of [a, b, c].entries()) {
        writes.push(s.call('kv.put', { ns: 'race', key: `k${n}-${i}`, json: i }))
      }
    }
    const seqs = (await Promise.all(writes)).map((w) => w.changeSeq)
    const list = await a.call('kv.list', { ns: 'race', limit: 500 })
    await Promise.all([a.close(), b.close(), c.close()])
    return { seqs, rows: list.items.length }
  })
  expect(out.rows).toBe(120)
  // 1..120, each once: the counter is read and bumped inside the writing transaction.
  expect([...out.seqs].sort((x: number, y: number) => x - y)).toEqual(
    Array.from({ length: 120 }, (_, i) => i + 1),
  )
})

test('a read sees one snapshot: a dump taken while writers run is never half of a write', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('snapshot')
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    let stop = false
    const writer = (async () => {
      for (let i = 1; !stop; i += 1) {
        await s.call('messages.put', {
          chatId: 'c',
          msgId: `m${i}`,
          ord: i,
          json: { id: `m${i}`, role: 'user', content: 'x' },
          contentAt: i,
        })
      }
    })()
    const torn: string[] = []
    for (let n = 0; n < 25; n += 1) {
      const dump = (await s.call('conformance.dump', { tables: ['chats', 'messages'] })).tables
      // The header's content time is the newest message's position: a message and its header
      // are written together, so a snapshot never shows one without the other.
      const top = Math.max(0, ...dump.messages.map((m: { ord: number }) => m.ord))
      if (dump.chats[0].contentAt !== Math.max(1, top))
        torn.push(`${dump.chats[0].contentAt}/${top}`)
    }
    stop = true
    await writer
    await s.close()
    return torn
  })
  expect(out).toEqual([])
})
