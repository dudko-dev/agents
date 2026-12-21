// The order of ids, paths and keys is the contract's (Unicode code point) although IndexedDB's own
// is by UTF-16 code unit: the characters where the two disagree, listed through the real thing.
import { expect, test } from './helpers.ts'

const byBytes = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

// U+D7FF and U+E000 sit either side of the surrogates; U+FFFF is the last unit; the rest is above.
const AWKWARD = [
  'a',
  '\ud7ff',
  '\ue000',
  '\uf8ff',
  '\uffff',
  '\u{10000}',
  '\u{1f600}',
  '\u{10ffff}',
  'b',
]

test('a listing by key is in code point order for ids IndexedDB would put elsewhere', async ({
  app,
}) => {
  const listed = await app.evaluate(async (keys) => {
    const s = await __lib.IndexedDbStorage.open('keys', { broadcast: false })
    for (const key of [...keys].reverse()) await s.call('kv.put', { ns: 'n', key, json: 1 })
    const out: string[] = []
    let cursor: string | undefined
    do {
      const page = await s.call('kv.list', { ns: 'n', limit: 3, ...(cursor ? { cursor } : {}) })
      out.push(...page.items.map((i: { key: string }) => i.key))
      cursor = page.next
    } while (cursor)
    await s.close()
    return out
  }, AWKWARD)
  expect(listed).toEqual([...AWKWARD].sort(byBytes))
  // The raw JavaScript order is NOT this one: the test would pass for nothing otherwise.
  expect([...AWKWARD].sort()).not.toEqual([...AWKWARD].sort(byBytes))
})

test('a prefix lists what starts with it and nothing that merely sorts near it', async ({
  app,
}) => {
  const paths = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('prefix', { broadcast: false })
    const all = [
      '\u{1f600}',
      '\u{1f600}/a',
      '\u{1f600}x',
      '\u{1f601}',
      '\ue000',
      '\uffff',
      '\uffffz',
      'plain',
      'plain/%',
      'plain_',
      'plain\\',
    ]
    for (const path of all) {
      await s.call('files.put', { ns: 'f', path, inline: 'AA==', mime: 'text/plain' })
    }
    const list = async (prefix: string) => {
      const page = await s.call('files.list', { ns: 'f', prefix })
      return page.items.map((i: { path: string }) => i.path)
    }
    const out = {
      emoji: await list('\u{1f600}'),
      bmp: await list('\uffff'),
      plain: await list('plain'),
      percent: await list('%'),
      slash: await list('plain/'),
      none: await list('zzz'),
    }
    await s.close()
    return out
  })
  expect(paths.emoji).toEqual(['\u{1f600}', '\u{1f600}/a', '\u{1f600}x'])
  expect(paths.bmp).toEqual(['\uffff', '\uffffz'])
  expect(paths.plain).toEqual(['plain', 'plain/%', 'plain_', 'plain\\'].sort(byBytes))
  // `%` and `_` are characters, not wildcards.
  expect(paths.percent).toEqual([])
  expect(paths.slash).toEqual(['plain/%'])
  expect(paths.none).toEqual([])
})

test('chats of one time are listed by id in code point order, newest first across times', async ({
  app,
}) => {
  const ids = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('chats', { broadcast: false })
    for (const id of ['\u{1f600}', '\uffff', 'a', '\ue000']) {
      await s.call('chats.put', { id, title: id, createdAt: 5, contentAt: 5 })
    }
    await s.call('chats.put', { id: 'old', title: 'old', createdAt: 1, contentAt: 1 })
    await s.call('chats.put', { id: 'new', title: 'new', createdAt: 9, contentAt: 9 })
    await s.call('chats.put', { id: 'zero', title: 'zero', createdAt: 0, contentAt: 0 })
    const out: string[] = []
    let cursor: string | undefined
    do {
      const page = await s.call('chats.list', { limit: 2, ...(cursor ? { cursor } : {}) })
      out.push(...page.items.map((c: { id: string }) => c.id))
      cursor = page.next
    } while (cursor)
    await s.close()
    return out
  })
  expect(ids).toEqual(['new', 'a', '\ue000', '\uffff', '\u{1f600}', 'old', 'zero'])
})

test('message positions: negatives, zero and fractions are in numeric order, and the bounds hold', async ({
  app,
}) => {
  const got = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('ords', { broadcast: false })
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    const ords = [10, -1.5, 0, 2, -10, 0.25, 1e9, -1e9]
    for (const [i, ord] of ords.entries()) {
      await s.call('messages.put', {
        chatId: 'c',
        msgId: `m${i}`,
        ord,
        json: { id: `m${i}`, role: 'user', content: 'x' },
        contentAt: 1,
      })
    }
    const list = async (a: object) =>
      (await s.call('messages.list', { chatId: 'c', ...a })).items.map(
        (m: { ord: number }) => m.ord,
      )
    const out = {
      all: await list({}),
      from: await list({ fromOrd: 0 }),
      to: await list({ toOrd: 0 }),
      between: await list({ fromOrd: -1.5, toOrd: 2 }),
      empty: await list({ fromOrd: 5, toOrd: 3 }),
      same: await list({ fromOrd: 2, toOrd: 2 }),
    }
    await s.close()
    return out
  })
  expect(got.all).toEqual([-1e9, -10, -1.5, 0, 0.25, 2, 10, 1e9])
  expect(got.from).toEqual([0, 0.25, 2, 10, 1e9])
  expect(got.to).toEqual([-1e9, -10, -1.5])
  expect(got.between).toEqual([-1.5, 0, 0.25])
  expect(got.empty).toEqual([])
  expect(got.same).toEqual([])
})
