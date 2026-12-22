// `messages.patchChat` and the batches of a long save on IndexedDB: the rows a save of the whole
// view would leave, and nothing at all of a save that died half way.
import { expect, test } from './helpers.ts'

test('a save by what changed leaves the rows a save of the whole view leaves', async ({ app }) => {
  test.setTimeout(10 * 60_000)
  const got = await app.evaluate(async () => {
    const total = { patched: 0, stale: 0, whole: 0, failures: [] as string[] }
    for (let seed = 1; seed <= 25 && total.failures.length === 0; seed += 1) {
      let n = 0
      const make = () => __lib.ConformanceStore.open(`patch-${seed}-${(n += 1)}`)
      const one = await __lib.patchEquivalence(make, seed, 30)
      total.patched += one.patched
      total.stale += one.stale
      total.whole += one.whole
      total.failures.push(...one.failures)
    }
    return total
  })
  expect(got.failures).toEqual([])
  expect(got.patched).toBeGreaterThan(400)
  expect(got.stale).toBeGreaterThan(30)
  expect(got.whole).toBeGreaterThan(3)
})

test('a long save or a patch that dies half way leaves nothing of itself', async ({ app }) => {
  const got = await app.evaluate(async () => {
    const store = await __lib.ConformanceStore.open('patch-crash')
    await store.call('clock.set', { now: 1000 })
    const message = (i: number, content = 'text') => ({
      json: { id: `m${i}`, role: 'user', content, startedAt: i },
    })
    const state = async () =>
      JSON.stringify([
        await store.call('conformance.dump', {}),
        await store.call('conformance.drainNotices', {}),
      ])
    const chat = { id: 'c', title: 't', createdAt: 1000, contentAt: 1000 }
    const many = Array.from({ length: 200 }, (_, i) => message(i))
    const died: string[] = []
    const dies = async (rows: number, op: string, args: Record<string, unknown>) => {
      const before = await state()
      await store.call('conformance.crashAfter', { rows })
      const code = await store.call(op, args).then(
        () => 'written',
        (e: { code: string }) => e.code,
      )
      died.push(
        code === 'crashed' && (await state()) === before ? 'clean' : `${op} ${rows}: ${code}`,
      )
    }
    // 200 messages and the header: before the first, in the middle, at the header.
    for (const rows of [0, 1, 100, 199, 200]) {
      await dies(rows, 'messages.saveChat', { ...chat, messages: many })
    }
    const saved = (await store.call('messages.saveChat', { ...chat, messages: many })) as any
    await store.call('conformance.drainNotices', {})
    const patch = {
      ...chat,
      since: saved.chat.changeSeq,
      contentAt: 2000,
      put: [
        { ...message(3, 'new'), after: 'm2' },
        ...Array.from({ length: 50 }, (_, i) => ({
          ...message(200 + i),
          after: i === 0 ? 'm199' : `m${199 + i}`,
        })),
      ],
      remove: ['m0', 'm1'].filter((m) => m !== 'm2'),
    }
    for (const rows of [0, 1, 2, 3, 30]) await dies(rows, 'messages.patchChat', patch)
    const answer = (await store.call('messages.patchChat', patch)) as any
    return {
      died,
      // No counter value was used by the calls that died.
      first: saved.chat.changeSeq,
      stale: answer.stale,
      count: ((await store.call('chats.get', { id: chat.id })) as any).messageCount,
    }
  })
  expect(got.died).toEqual(Array(10).fill('clean'))
  expect(got).toMatchObject({ first: 201, stale: false, count: 248 })
})
