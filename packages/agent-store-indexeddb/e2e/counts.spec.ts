// The number of messages a chat's header carries is remembered per chat and `changeSeq`
// (`core.ts`, `Counts`): counting walks the chat's whole range. A remembered number must be the
// one a count would give.
import { expect, test } from './helpers.ts'

test('a transaction that was rolled back leaves no number behind', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('counts-rollback')
    const json = (id: string) => ({ id, role: 'user', content: id })
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    for (const [ord, id] of ['a', 'b'].entries()) {
      await s.call('messages.put', { chatId: 'c', msgId: id, ord, json: json(id), contentAt: 1 })
    }
    const before = ((await s.call('chats.get', { id: 'c' })) as any).changeSeq
    // One more message, saved whole: counted three at the counter the chat would have had.
    s.core.abortBeforeCommit = true
    const save = await __lib.t.attempt(() =>
      s.call('messages.saveChat', {
        id: 'c',
        title: 't',
        createdAt: 1,
        contentAt: 1,
        messages: ['a', 'b', 'x'].map((id) => ({ json: json(id) })),
        base: { contentAt: 1, changeSeq: before, known: [0, 1] },
      }),
    )
    // The counter goes on from where it was, so this write gives the chat that very number.
    await s.call('messages.delete', { chatId: 'c', msgId: 'a', contentAt: 1 })
    const after = (await s.call('chats.get', { id: 'c' })) as any
    // A call that counts inside its write leaves nothing either.
    await s.core.reopen()
    s.core.abortBeforeCommit = true
    const rename = await __lib.t.attempt(() => s.call('chats.rename', { id: 'c', title: 'u' }))
    const held = s.core.counts.size
    await s.close()
    return {
      failed: [!!save.error, !!rename.error],
      moved: after.changeSeq - before,
      count: after.messageCount,
      held,
    }
  })
  expect(out).toEqual({ failed: [true, true], moved: 2, count: 1, held: 0 })
})

test('no more than so many chats are remembered; a reopened or a loaded store knows none', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.ConformanceStore.open('counts-bounded')
    const counts = s.core.counts
    for (let i = 0; i < counts.max + 20; i += 1) {
      await s.call('chats.put', { id: `c${i}`, title: 't', createdAt: 1, contentAt: i })
    }
    const full = counts.size
    // Every chat is counted right, remembered or not.
    const listed = (await s.call('chats.list', { limit: 500 })) as any
    const zero = listed.items.every((c: any) => c.messageCount === 0)
    const afterList = counts.size
    await s.call('chats.delete', { id: 'c0' })
    await s.call('chats.get', { id: 'c1' })
    const held = counts.size
    await s.call('chats.delete', { id: 'c1' })
    const dropped = held - counts.size
    await s.core.reopen()
    const reopened = counts.size
    await s.call('chats.get', { id: 'c2' })
    const one = counts.size
    await s.call('conformance.load', { tables: {} })
    const loaded = counts.size
    await s.close()
    return { max: counts.max, full, zero, afterList, dropped, reopened, one, loaded }
  })
  expect(out).toEqual({
    max: out.max,
    full: out.max,
    zero: true,
    afterList: out.max,
    dropped: 1,
    reopened: 0,
    one: 1,
    loaded: 0,
  })
})

test('what another connection writes, deletes and makes again is counted afresh', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const open = () => __lib.IndexedDbStorage.open('counts-two', { broadcast: false })
    const [here, there] = [await open(), await open()]
    const chat = { id: 'c', title: 't', createdAt: 1, contentAt: 1 }
    const put = (s: typeof here, id: string, ord: number) =>
      s.call('messages.put', {
        chatId: 'c',
        msgId: id,
        ord,
        json: { id, role: 'user', content: id },
        contentAt: 1,
      })
    const seen: [number, number][] = []
    const look = async () => {
      const head = (await here.call('chats.get', { id: 'c' })) as any
      const rows = (await here.call('messages.list', { chatId: 'c' })) as any
      seen.push([head.messageCount, rows.items.length])
      return head.changeSeq as number
    }
    const counters: number[] = []
    await here.call('chats.put', chat)
    await put(here, 'a', 1)
    counters.push(await look())
    await put(there, 'b', 2)
    counters.push(await look())
    await there.call('messages.delete', { chatId: 'c', msgId: 'a', contentAt: 1 })
    counters.push(await look())
    await there.call('chats.delete', { id: 'c' })
    const gone = await here.call('chats.get', { id: 'c' })
    await there.call('chats.put', chat)
    counters.push(await look())
    for (const id of ['x', 'y', 'z']) await put(there, id, id.charCodeAt(0))
    counters.push(await look())
    await Promise.all([here.close(), there.close()])
    return { seen, gone, rising: counters.every((n, i) => i === 0 || n > counters[i - 1]!) }
  })
  expect(out.gone).toBeNull()
  expect(out.rising).toBe(true)
  expect(out.seen).toEqual([
    [1, 1],
    [2, 2],
    [1, 1],
    [0, 0],
    [3, 3],
  ])
})
