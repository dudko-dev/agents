// The app's chat history on the storage ports (`apps/app/src/storage/chats.ts`) against the store it
// stands for (`ChatHistoryStore` of `@dudko.dev/agent-web-ui`), in a real browser: the same calls go
// to both, and what each answers (values, errors, the order), what other tabs hear (the change
// notices) and what two tabs make of one chat is compared. Where the two differ ON PURPOSE, the
// difference has a test of its own, so that it is listed and cannot grow.
//
// The intended differences (each is a test below, and a line of the pull request):
//  - "saved since" is the store's counter, not the time a write says: a write that says the very
//    time the reader saw (a window of an earlier release, a plain `put`) loses no turn;
//  - over a stored chat the old class writes a time later than it, the ports the greater of the
//    stored one and the view's;
//  - messages are stored as JSON with the store's own encoding (`encoding.ts`): an `undefined`
//    field is gone and `-0` is `0`; everything else a clone holds comes back;
//  - a turn followed from another window (`remote`) is not written, also by `put`;
//  - a field a record has beyond `ChatRecord`'s (and `source`) is not kept;
//  - a message with no id comes back with `legacy-…`, a repeated one as `<id>~2`; one whose id the
//    contract refuses (empty, a NUL) is stored under its encoding and comes back with its own;
//  - times are whole numbers from 0.
import { expect, test } from './helpers.ts'

test.describe('chats: the same calls, the same answers', () => {
  test('chats begun, continued, edited, trimmed, listed, deleted and written back, under odd ids', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('life')
      return { old: await __ad.chatScript(p.old), port: await __ad.chatScript(p.port) }
    })
    expect(out.port).toEqual(out.old)
    // The script means something.
    expect(out.old.length).toBeGreaterThan(75)
    expect(JSON.stringify(out.old)).toContain('edited')
    const errors = out.old.filter(([, o]: any) => 'error' in o).map(([label]: any) => label)
    expect(errors).toEqual(['putMerged whose function fails'])
  })

  test('two tabs, one chat: a turn saved on a stale view is merged in by when it began', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const run = async (side: 'old' | 'port') => {
      const open = (page: typeof adapters) =>
        page.evaluate(async (side) => {
          const p = await __ad.chatPair(`merge-${side}`)
          ;(globalThis as any).w = __ad.chatWindow(p[side], 'chat')
          ;(globalThis as any).store = p[side]
          await (globalThis as any).w.read()
        }, side)
      const turn = (page: typeof adapters, n: number, startedAt: number, at: number) =>
        page.evaluate(
          async ({ n, startedAt, at }) => {
            const w = (globalThis as any).w
            const q = __ad.said(n, startedAt, { content: `question at ${startedAt}` })
            const a = __ad.said(n + 1, startedAt, { content: `answer at ${startedAt}` })
            const { merged, record } = await w.save([...w.messages, q, a], at)
            return { merged, record }
          },
          { n, startedAt, at },
        )
      await open(adapters)
      await turn(adapters, 0, 100, 1000)
      await open(other)
      await turn(adapters, 2, 300, 1001)
      // The other tab's turn began before this one and is saved after it, from a view without it.
      const late = await turn(other, 2, 200, 1002)
      // Its merged record is what it shows now; it goes on from there.
      const next = await turn(other, 6, 400, 1003)
      // The first tab, still on its old view, saves once more.
      const last = await turn(adapters, 4, 500, 1004)
      const stored = await adapters.evaluate(async () => (globalThis as any).store.get('chat'))
      return { late, next, last, stored }
    }
    const old = await run('old')
    const port = await run('port')
    expect(port).toEqual(old)
    expect(old.late.merged).toBe(true)
    expect(old.next.merged).toBe(false)
    expect(old.last.merged).toBe(true)
    expect(old.stored.messages.map((m: any) => m.startedAt)).toEqual([
      100, 100, 200, 200, 300, 300, 400, 400, 500, 500,
    ])
    expect(new Set(old.stored.messages.map((m: any) => m.id)).size).toBe(10)
  })

  // Not differential: the old store orders saves by the windows' clocks, not by which was written
  // first, and loses a turn in some runs of this (it did in one here) - the difference below.
  test('two tabs save one chat at once, again and again: every turn of both is kept once', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const write = (page: typeof adapters, tag: string) =>
      page.evaluate(async (tag) => {
        const p = await __ad.chatPair('race')
        const w = __ad.chatWindow(p.port, 'chat')
        await w.read()
        for (let i = 0; i < 25; i += 1) {
          // A turn begins when it is made: after whatever its window shows.
          const next = __ad.said(1000 + w.messages.length, Date.now(), { content: `${tag}${i}` })
          await w.save([...w.messages, next], Date.now())
        }
      }, tag)
    // One turn first, so that neither tab starts the chat over the other.
    await adapters.evaluate(async () => {
      const p = await __ad.chatPair('race')
      await __ad.chatWindow(p.port, 'chat').save([__ad.said(0, 1, { content: 'first' })], 1)
    })
    await Promise.all([write(adapters, 'a'), write(other, 'b')])
    const all: [string, string][] = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('race')
      const record = await p.port.get('chat')
      return record!.messages.map((m: any) => [m.id, m.content] as [string, string])
    })
    expect(new Set(all.map(([id]) => id)).size).toBe(51)
    const contents = all.map(([, content]) => content)
    expect(contents).toHaveLength(51)
    for (const tag of ['a', 'b']) {
      const mine = contents.filter((c) => c.startsWith(tag))
      expect(mine, tag).toEqual(Array.from({ length: 25 }, (_, i) => `${tag}${i}`))
    }
  })

  for (const marks of [true, false]) {
    test(`two views of one page that share message objects: neither save takes the other’s turn (marks: ${marks})`, async ({
      adapters,
    }) => {
      const out = await adapters.evaluate(async (marks) => {
        const p = await __ad.chatPair(`views-${marks}`)
        const out: any = {}
        for (const side of ['old', 'port'] as const) {
          const store = p[side]
          await __ad.chatWindow(store, 'c').save([__ad.said(0), __ad.said(1)], 1000)
          const read = (await store.get('c'))! as any
          // Each view has its own base; the message objects, and the mark with them, are the same.
          const base = () => ({
            known: new Set(read.messages),
            updatedAt: read.updatedAt,
            ...(marks ? { mark: read.mark } : {}),
          })
          const save = (content: string, began: number, at: number) =>
            store.save(
              {
                ...read,
                updatedAt: at,
                messages: [...read.messages, __ad.said(2, began, { content })],
              },
              base(),
            )
          await save('from A', 300, 1001)
          const b = await save('from B', 400, 1002)
          out[side] = {
            merged: b.merged,
            stored: (await store.get('c'))!.messages.map((m: any) => [m.id, m.content]),
          }
        }
        return out
      }, marks)
      expect(out.port).toEqual(out.old)
      expect(out.old.merged).toBe(true)
      expect(out.old.stored.map((m: any) => m[1])).toEqual([
        'message 0',
        'message 1',
        'from A',
        'from B',
      ])
    })
  }

  // A save that changes the usage alone leaves the chat's time and its message objects as they
  // were: nothing but the mark tells the view before it from the view after it.
  for (const marks of [true, false]) {
    test(`a turn finished or regenerated after a save that moved no time (marks: ${marks})`, async ({
      adapters,
    }) => {
      const out = await adapters.evaluate(async (marks) => {
        const out: any[] = []
        const clocks = {
          behind: [300, 250, 260],
          'one millisecond': [300, 300, 300],
          ahead: [300, 301, 302],
        }
        for (const [clock, [first, second, third]] of Object.entries(clocks)) {
          for (const turn of ['finished', 'regenerated']) {
            const p = await __ad.chatPair(`still-${marks}-${turn}-${first}-${second}`)
            const sides: any = {}
            for (const side of ['old', 'port'] as const) {
              const w = __ad.chatWindow(p[side], 'c', { marks })
              const answer = __ad.said(1, 101, { content: '', pending: true })
              const shown = [__ad.said(0), answer]
              await w.save(shown, first!)
              await w.save(shown, second!, { inputTokens: 5, outputTokens: 1, totalTokens: 6 })
              const last =
                turn === 'finished'
                  ? { ...answer, content: 'answer', pending: false }
                  : __ad.said(3, 103, { content: 'again' })
              const { merged } = await w.save([shown[0]!, last], third!)
              const stored = (await p[side].get('c'))!.messages
              sides[side] = { merged, stored: stored.map((m: any) => [m.id, m.content]) }
            }
            out.push({ clock, turn, ...sides })
          }
        }
        return out
      }, marks)
      expect(out).toHaveLength(6)
      for (const { clock, turn, old, port } of out) {
        expect({ clock, turn, ...port }).toEqual({ clock, turn, ...old })
        expect(old.merged).toBe(false)
        expect(old.stored.map((m: any) => m[1])).toEqual([
          'message 0',
          turn === 'finished' ? 'answer' : 'again',
        ])
      }
    })
  }

  // One window, whatever it does: a turn begun and finished, regenerated, edited, trimmed, the
  // usage alone, read again - by a clock that often stands still or goes back.
  test('one window at random, by a clock that stands still and goes back: as the old history after every step', async ({
    adapters,
  }) => {
    test.setTimeout(180_000)
    const out = await adapters.evaluate(async () => {
      const run = async (side: 'old' | 'port', seed: number, marks: boolean) => {
        const p = await __ad.chatPair(`still-${seed}-${marks}`)
        let state = seed * 7919 + 1
        const random = (n: number) => (state = (state * 48271) % 2147483647) % n
        const w = __ad.chatWindow(p[side], 'c', { marks })
        const log: unknown[] = []
        let made = 0
        let at = 1000
        let used = 0
        const turn = (over: Record<string, unknown> = {}) => {
          made += 1
          return __ad.said(made, 100 + made, { id: `n${made}`, content: `turn ${made}`, ...over })
        }
        const usage = () => ({ inputTokens: used, outputTokens: 0, totalTokens: used })
        await w.save([turn(), turn()], at, usage())
        for (let step = 0; step < 50; step += 1) {
          at += [0, 0, 1, -5][random(4)]!
          const kind = random(8)
          if (kind === 0) {
            await w.read()
          } else {
            const shown = [...w.messages]
            const last = shown.length - 1
            if (kind === 1 && last >= 0) {
              shown[last] = { ...shown[last]!, content: `done ${step}`, pending: false }
            } else if (kind === 2 && last >= 0) {
              shown[last] = turn()
            } else if (kind === 3 && last >= 0) {
              const i = random(shown.length)
              shown[i] = { ...shown[i]!, content: `edit ${step}` }
            } else if (kind === 4 && shown.length > 1) {
              shown.splice(random(shown.length), 1)
            } else if (kind === 5) {
              used += 1
            } else {
              shown.push(turn(), turn({ content: '', pending: true }))
            }
            const { merged } = await w.save(shown, at, usage())
            log.push([step, kind, merged])
          }
          const record = (await p[side].get('c'))!
          log.push([
            record.messages.map((m: any) => [m.id, m.content, m.pending]),
            record.totalUsage,
          ])
        }
        return log
      }
      const differing: unknown[] = []
      let saves = 0
      for (let seed = 1; seed <= 6; seed += 1) {
        for (const marks of [true, false]) {
          const old = await run('old', seed, marks)
          const port = await run('port', seed, marks)
          saves += old.filter((e: any) => e.length === 3).length
          const at = old.findIndex((e, i) => JSON.stringify(e) !== JSON.stringify(port[i]))
          if (at >= 0 || old.length !== port.length) {
            const around = (log: unknown[]) => log.slice(Math.max(0, at - 2), at + 1)
            differing.push({ seed, marks, at, old: around(old), port: around(port) })
          }
        }
      }
      return { differing, saves }
    })
    expect(out.differing).toEqual([])
    expect(out.saves).toBeGreaterThan(400)
  })

  // Deterministic, so that both stores see the same order of saves. Turn times are any: a turn
  // may have begun before turns its window already shows.
  test('two windows taking turns at random: turns, edits, trims and reads, the same after every step', async ({
    adapters,
  }) => {
    test.setTimeout(120_000)
    const out = await adapters.evaluate(async () => {
      const run = async (side: 'old' | 'port', seed: number) => {
        const p = await __ad.chatPair(`turns-${seed}`)
        let state = seed * 7919 + 1
        const random = (n: number) => (state = (state * 48271) % 2147483647) % n
        const windows = [__ad.chatWindow(p[side], 'c'), __ad.chatWindow(p[side], 'c')]
        const log: unknown[] = []
        let made = 0
        let at = 1000
        const turn = (content?: string) => {
          made += 1
          return __ad.said(made, 100 + random(40), {
            id: `n${made}`,
            content: content ?? `turn ${made}`,
          })
        }
        await windows[0]!.save([turn(), turn()], (at += 1))
        await windows[1]!.read()
        for (let step = 0; step < 40; step += 1) {
          const which = random(3) === 0 ? 1 : 0
          const w = windows[which]!
          const kind = random(8)
          if (kind === 0) {
            await w.read()
          } else {
            const shown = [...w.messages]
            if (kind === 1 && shown.length > 0) {
              const i = random(shown.length)
              shown[i] = { ...shown[i]!, content: `edit ${step}` }
            } else if (kind === 2 && shown.length > 1) {
              shown.splice(random(shown.length), 1)
            } else if (kind === 3 && shown.length > 1) {
              shown.pop()
              shown.push(turn())
            } else {
              shown.push(turn(), ...(random(2) ? [turn()] : []))
            }
            const { merged } = await w.save(shown, (at += 1))
            log.push([step, which, kind, merged])
          }
          const record = await p[side].get('c')
          log.push(record!.messages.map((m: any) => [m.id, m.content, m.startedAt]))
        }
        return log
      }
      const differing: unknown[] = []
      let merges = 0
      for (let seed = 1; seed <= 12; seed += 1) {
        const old = await run('old', seed)
        const port = await run('port', seed)
        merges += old.filter((e: any) => e.length === 4 && e[3] === true).length
        const at = old.findIndex((e, i) => JSON.stringify(e) !== JSON.stringify(port[i]))
        if (at >= 0 || old.length !== port.length) {
          differing.push({
            seed,
            at,
            old: old.slice(at - 1, at + 1),
            port: port.slice(at - 1, at + 1),
          })
        }
      }
      return { differing, merges }
    })
    expect(out.differing).toEqual([])
    expect(out.merges).toBeGreaterThan(40)
  })

  test('a chat deleted in one tab and saved again by a tab that still shows it is back, as that tab shows it', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const run = async (side: 'old' | 'port') => {
      await adapters.evaluate(async (side) => {
        const p = await __ad.chatPair(`gone-${side}`)
        const w = __ad.chatWindow(p[side], 'chat')
        await w.save([__ad.said(0), __ad.said(1)], 1000)
        ;(globalThis as any).w = w
        ;(globalThis as any).store = p[side]
      }, side)
      const gone = await other.evaluate(async (side) => {
        const p = await __ad.chatPair(`gone-${side}`)
        await p[side].delete('chat')
        return [(await p[side].get('chat')) ?? null, await p[side].list()]
      }, side)
      const back = await adapters.evaluate(async () => {
        const w = (globalThis as any).w
        const { merged } = await w.save([...w.messages, __ad.said(2)], 1001)
        const store = (globalThis as any).store
        return { merged, record: await store.get('chat'), list: await store.list() }
      })
      return { gone, back }
    }
    const old = await run('old')
    const port = await run('port')
    expect(port).toEqual(old)
    expect(old.gone).toEqual([null, []])
    expect(old.back.merged).toBe(false)
    expect(old.back.record.messages).toHaveLength(3)
  })

  test('the other tabs hear the same notices: that a chat changed and which - never a message', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await other.evaluate(() => {
      __ad.hear('old-said')
      __ad.hear('port-said')
    })
    await adapters.evaluate(async () => {
      const p = await __ad.chatPair('said')
      for (const store of [p.old, p.port]) {
        const w = __ad.chatWindow(store, 'chat')
        await w.save([__ad.said(0)], 1000)
        await w.save([...w.messages, __ad.said(1)], 1001)
        await store.get('chat')
        await store.list()
        await store.put({ id: 'p', title: 't', createdAt: 1, updatedAt: 2, messages: [] })
        await store.putMerged('p', (stored: any) => stored)
        await store
          .putMerged('p', () => {
            throw new Error('no')
          })
          .catch(() => {})
        await store.delete('chat')
        await store.delete('never-there')
        await store.put({ id: 'last', title: 't', createdAt: 1, updatedAt: 2, messages: [] })
      }
    })
    const last = (name: string) => __ad.heardOf(name).some((c: any) => c.key === 'last')
    await other.waitForFunction(last, 'old-said')
    await other.waitForFunction(last, 'port-said')
    const heard = await other.evaluate(() => [__ad.heardOf('old-said'), __ad.heardOf('port-said')])
    expect(heard[1]).toEqual(heard[0])
    expect(heard[0]).toEqual([
      { kind: 'chats', op: 'put', key: 'chat' },
      { kind: 'chats', op: 'put', key: 'chat' },
      { kind: 'chats', op: 'put', key: 'p' },
      { kind: 'chats', op: 'put', key: 'p' },
      { kind: 'chats', op: 'delete', key: 'chat' },
      { kind: 'chats', op: 'delete', key: 'never-there' },
      { kind: 'chats', op: 'put', key: 'last' },
    ])
  })

  test('a save that fails is announced to nobody, and changes nothing', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await other.evaluate(() => __ad.hear('chats-failing'))
    const out = await adapters.evaluate(async () => {
      const real = await __ad.IndexedDbStorage.open('store-chats-failing', { broadcast: false })
      let fail = false
      const backend = {
        call: async (op: string, args: any) => {
          if (fail && /put|save|patch|delete/.test(op)) throw new Error('no room')
          return real.call(op, args)
        },
      }
      const store = new __ad.PortChatHistory(backend, { dbName: 'chats-failing' })
      const w = __ad.chatWindow(store, 'chat')
      await w.save([__ad.said(0)], 1000)
      fail = true
      const errors = []
      for (const write of [
        () => w.save([...w.messages, __ad.said(1)], 1001),
        () => store.put({ id: 'chat', title: 't', createdAt: 1, updatedAt: 2, messages: [] }),
        () => store.delete('chat'),
      ]) {
        errors.push(
          await write().then(
            () => 'none',
            (e: Error) => e.message,
          ),
        )
      }
      fail = false
      await store.put({ id: 'marker', title: 't', createdAt: 1, updatedAt: 2, messages: [] })
      return { errors, chat: await store.get('chat') }
    })
    expect(out.errors).toEqual(['no room', 'no room', 'no room'])
    expect(out.chat.messages).toHaveLength(1)
    await other.waitForFunction(() =>
      __ad.heardOf('chats-failing').some((c: any) => c.key === 'marker'),
    )
    expect(await other.evaluate(() => __ad.heardOf('chats-failing'))).toEqual([
      { kind: 'chats', op: 'put', key: 'chat' },
      { kind: 'chats', op: 'put', key: 'marker' },
    ])
  })

  test('attachments: a data URL, a Blob and a File come back as they were, also to a page opened later', async ({
    adapters,
    adaptersTab,
  }) => {
    await adapters.evaluate(async () => {
      const bytes = new Uint8Array(200_000).map((_, i) => (i * 31) % 256)
      const attachments = [
        {
          name: 'pic.png',
          mediaType: 'image/png',
          dataUrl: `data:image/png;base64,${'A'.repeat(3e6)}`,
        },
        { name: 'clip', mediaType: 'audio/webm', blob: new Blob([bytes], { type: 'audio/webm' }) },
        {
          name: 'a.bin',
          mediaType: 'application/x-a',
          file: new File([bytes], 'a.bin', { type: 'application/x-a', lastModified: 7 }),
        },
      ]
      const p = await __ad.chatPair('files')
      for (const store of [p.old, p.port]) {
        const w = __ad.chatWindow(store, 'chat')
        await w.save([__ad.said(0, 100, { attachments })], 1000)
        await w.read()
        // A turn more, saved from the record that was read.
        await w.save([...w.messages, __ad.said(1)], 1001)
      }
    })
    const later = await adaptersTab()
    const out = await later.evaluate(async () => {
      const p = await __ad.chatPair('files')
      const look = async (store: any) => {
        const record = await store.get('chat')
        const [url, blob, file] = record.messages[0].attachments
        const sum = async (b: Blob) =>
          new Uint8Array(await b.arrayBuffer()).reduce((n, x, i) => (n * 31 + x + i) % 1e9, 0)
        return {
          url: [url.dataUrl.length, url.dataUrl.slice(0, 30)],
          blob: [blob.blob instanceof Blob, blob.blob.type, blob.blob.size, await sum(blob.blob)],
          file: [
            file.file instanceof File,
            file.file.name,
            file.file.type,
            file.file.lastModified,
            await sum(file.file),
          ],
          count: record.messages.length,
        }
      }
      return { old: await look(p.old), port: await look(p.port) }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old.blob.slice(0, 3)).toEqual([true, 'audio/webm', 200_000])
    expect(out.old.file.slice(0, 4)).toEqual([true, 'a.bin', 'application/x-a', 7])
  })

  test('a very long chat: read and saved alike; a further turn writes only that turn', async ({
    adapters,
  }, info) => {
    const out = await adapters.evaluate(async () => {
      const N = 3000
      const long = Array.from({ length: N }, (_, i) =>
        __ad.said(i, 100 + i, {
          content: `message ${i} ${'lorem ipsum dolor sit amet '.repeat(12)}`,
          ...(i % 2 === 0
            ? {}
            : {
                steps: [{ id: `s${i}`, title: 'a step', status: 'done', toolCalls: [] }],
                usage: { inputTokens: i, outputTokens: 10, totalTokens: i + 10 },
              }),
        }),
      )
      const p = await __ad.chatPair('very-long')
      const times: Record<string, Record<string, number>> = {}
      const reads: Record<string, unknown> = {}
      for (const side of ['old', 'port'] as const) {
        const store = p[side]
        const t: Record<string, number> = {}
        const timed = async <T>(name: string, f: () => Promise<T>): Promise<T> => {
          const from = performance.now()
          const value = await f()
          t[name] = Math.round(performance.now() - from)
          return value
        }
        const w = __ad.chatWindow(store, 'chat')
        await timed('first save', () => w.save(long, 5000))
        await timed('open', () => w.read())
        const before = side === 'port' ? await counters() : []
        // The median of five further turns.
        const turns: number[] = []
        for (let k = 0; k < 5; k += 1) {
          const next = [...w.messages, __ad.said(N + 2 * k), __ad.said(N + 2 * k + 1)]
          const from = performance.now()
          await w.save(next, 6000 + k)
          turns.push(performance.now() - from)
        }
        t['a further turn'] = Math.round(turns.sort((a, b) => a - b)[2]!)
        await timed('list, the first', () => store.list())
        await timed('list, again', () => store.list())
        const record = await store.get('chat')
        reads[side] = [record.messages.length, record.updatedAt, JSON.stringify(record.messages)]
        if (side === 'port') {
          const after = await counters()
          reads.rows = {
            before: before.length,
            after: after.length,
            rewritten: before.filter((n, i) => after[i] !== n).length,
          }
        }
        times[side] = t
      }
      return { times, reads }

      async function counters(): Promise<number[]> {
        const out: number[] = []
        let cursor: string | undefined
        do {
          const page: any = await p.backend.call('messages.list', {
            chatId: 'chat',
            limit: 500,
            ...(cursor === undefined ? {} : { cursor }),
          })
          out.push(...page.items.map((r: any) => r.changeSeq))
          cursor = page.next
        } while (cursor !== undefined)
        return out
      }
    })
    const [old, port] = [out.reads.old as unknown[], out.reads.port as unknown[]]
    expect(port).toEqual(old)
    expect(old[0]).toBe(3010)
    // Rows: the old store keeps the chat as one record; the ports a header and a row a message.
    expect(out.reads.rows).toEqual({ before: 3000, after: 3010, rewritten: 0 })
    console.log(`very long chat (3000 messages), ms: ${JSON.stringify(out.times)}`)
    info.annotations.push({ type: 'times', description: JSON.stringify(out.times) })
  })
})

// What a host that keeps no mark does with what it was given: the old class and the port answer alike.
test.describe('chats: a save with no mark', () => {
  test('of a copy of a record, where no message is one the store knows: as the old class', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const m = (n: number, over: object = {}) => ({
        id: `m${n}`,
        role: 'user' as const,
        content: `c${n}`,
        pending: false,
        startedAt: n,
        ...over,
      })
      const view = (messages: any[], updatedAt: number) => ({
        id: 'c',
        title: 't',
        createdAt: 1,
        updatedAt,
        messages,
      })
      const copies = {
        structuredClone: (v: any) => structuredClone(v),
        json: (v: any) => JSON.parse(JSON.stringify(v)),
      }
      const run = async (store: any, copy: (v: any) => any, between: boolean) => {
        await store.save(view([m(0), m(1), m(2)], 10), undefined)
        const g = copy(await store.get('c'))
        if (between) {
          const theirs = await store.get('c')
          await store.save(view([...theirs.messages, m(5, { content: 'theirs' })], 15), {
            known: new Set(theirs.messages),
            updatedAt: theirs.updatedAt,
          })
        }
        // A message removed and one edited; then a turn on what that save answered.
        const messages = [g.messages[0], { ...g.messages[2], content: 'EDIT' }]
        const first = await store.save(view(messages, 20), {
          known: new Set(g.messages),
          updatedAt: g.updatedAt,
        })
        const took = first.merged ? first.record.messages : messages
        const second = await store.save(view([...took, m(4)], 30), {
          known: new Set(took),
          updatedAt: first.record.updatedAt,
        })
        const stored = (await store.get('c')).messages.map((x: any) => x.content)
        return { merged: [first.merged, second.merged], stored: stored.join() }
      }
      const said: Record<string, unknown> = {}
      let n = 0
      for (const [how, copy] of Object.entries(copies)) {
        for (const between of [false, true]) {
          n += 1
          const backend = await __ad.IndexedDbStorage.open(`copy-${n}`, { broadcast: false })
          said[`${how} ${between}`] = {
            old: await run(new __ad.ChatHistoryStore({ dbName: `copy-old-${n}` }), copy, between),
            port: await run(new __ad.PortChatHistory(backend), copy, between),
          }
        }
      }
      return said
    })
    for (const [name, { old, port }] of Object.entries(out) as any) {
      expect(port.merged, name).toEqual(old.merged)
      if (name.endsWith('false')) {
        expect(port, name).toEqual(old)
        expect(old.stored, name).toBe('c0,EDIT,c4')
      } else {
        // Another window's turn in between: merged by both, and kept by both.
        expect(port.merged[0], name).toBe(true)
        expect(port.stored.split(',').includes('theirs'), name).toBe(true)
        expect(old.stored.split(',').includes('theirs'), name).toBe(true)
      }
    }
  })

  test('one base for two views that build on what was read: as the old class', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const m = (n: number, content: string) => ({
        id: `m${n}`,
        role: 'user' as const,
        content,
        pending: false,
        startedAt: n,
      })
      const run = async (store: any) => {
        const view = (messages: any[], updatedAt: number) => ({
          id: 'c',
          title: 't',
          createdAt: 1,
          updatedAt,
          messages,
        })
        await store.save(view([m(0, 'c0')], 10), undefined)
        const g = await store.get('c')
        const base = { known: new Set(g.messages), updatedAt: g.updatedAt }
        const merged: boolean[] = []
        for (let k = 1; k <= 3; k += 1) {
          const out = await store.save(view([...g.messages, m(k, `turn ${k}`)], 10 + k), base)
          merged.push(out.merged)
        }
        const stored = (await store.get('c')).messages.map((x: any) => x.content)
        return { merged, stored: stored.join() }
      }
      const backend = await __ad.IndexedDbStorage.open('one-base', { broadcast: false })
      return {
        old: await run(new __ad.ChatHistoryStore({ dbName: 'one-base-old' })),
        port: await run(new __ad.PortChatHistory(backend)),
      }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old.stored).toBe('c0,turn 1,turn 2,turn 3')
  })

  test('of two views that share messages, one base used again: the same turns as the old class', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const m = (n: number, content: string) => ({
        id: `m${n}`,
        role: 'user' as const,
        content,
        pending: false,
        startedAt: n,
      })
      const run = async (store: any, times: number[]) => {
        const view = (messages: any[], updatedAt: number) => ({
          id: 'c',
          title: 't',
          createdAt: 1,
          updatedAt,
          messages,
        })
        await store.save(view([m(0, 'c0')], 10), undefined)
        const g = await store.get('c')
        const one = { known: new Set(g.messages), updatedAt: g.updatedAt }
        const two = { known: new Set(g.messages), updatedAt: g.updatedAt }
        const a = await store.save(view([...g.messages], times[0]!), two)
        const b = await store.save(view([...g.messages, m(1, 'of one')], times[1]!), one)
        const c = await store.save(view([...g.messages, m(2, 'of two')], times[2]!), two)
        const stored = (await store.get('c')).messages.map((x: any) => x.content)
        return { merged: [a.merged, b.merged, c.merged], stored: stored.join() }
      }
      const said: unknown[] = []
      let n = 0
      for (const times of [
        [11, 12, 13],
        [10, 12, 13],
        [10, 11, 11],
      ]) {
        n += 1
        const backend = await __ad.IndexedDbStorage.open(`reused-${n}`, { broadcast: false })
        said.push({
          old: await run(new __ad.ChatHistoryStore({ dbName: `reused-old-${n}` }), times),
          port: await run(new __ad.PortChatHistory(backend), times),
        })
      }
      return said
    })
    for (const [i, { old, port }] of (out as any[]).entries()) {
      expect(port.stored).toBe(old.stored)
      expect(old.stored).toBe('c0,of one,of two')
      // Saved again unchanged and at no later time (the last two): the old class writes a later
      // time all the same, so the next view merges; the ports write nothing.
      expect(old.merged).toEqual([false, true, true])
      expect(port.merged).toEqual(i === 0 ? old.merged : [false, false, true])
    }
  })

  test('a clock that is behind, and two saves of one millisecond: every turn is kept by both', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('clocks')
      const run = async (store: any, id: string, aClock: number) => {
        const b = __ad.chatWindow(store, id)
        await b.save([__ad.said(0)], 500)
        const a = __ad.chatWindow(store, id)
        await a.read()
        await b.save([...b.messages, __ad.said(1, 200, { content: 'B' })], 500)
        // A saves from a view without B's turn, at a clock that is not later.
        await a.save([...a.messages, __ad.said(1, 300, { content: 'A' })], aClock)
        await b.save([...b.messages, __ad.said(2, 400, { content: 'B again' })], 500)
        return (await store.get(id)).messages.map((m: any) => m.content)
      }
      // And a window that moved messages, saving onto a turn its clock hides.
      const moved = async (store: any) => {
        const a = __ad.chatWindow(store, 'moved')
        await a.save([__ad.said(0), __ad.said(1), __ad.said(2)], 500)
        const b = __ad.chatWindow(store, 'moved')
        await b.read()
        await b.save([...b.messages, __ad.said(3)], 500)
        const [first, second, third] = a.messages
        await a.save([first!, third!, second!], 500)
        return (await store.get('moved')).messages.map((m: any) => m.id)
      }
      const all = async (store: any) => [
        await run(store, 'behind', 300),
        await run(store, 'same', 500),
        await moved(store),
      ]
      return { old: await all(p.old), port: await all(p.port) }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old).toEqual([
      ['message 0', 'B', 'A', 'B again'],
      ['message 0', 'B', 'A', 'B again'],
      ['msg-0', 'msg-1', 'msg-2', 'msg-3'],
    ])
  })
})

test.describe('chats: where the two differ on purpose', () => {
  test('a write that says the very time the reader saw: the old class loses a turn, the ports none', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('same-time')
      const run = async (store: any) => {
        await __ad.chatWindow(store, 'c').save([__ad.said(0)], 500)
        const a = __ad.chatWindow(store, 'c')
        await a.read()
        // Written from outside, under the time the chat already says.
        const stored = await store.get('c')
        const b = __ad.said(1, 200, { content: 'B' })
        await store.put({ ...stored, messages: [...stored.messages, b] })
        await a.save([...a.messages, __ad.said(1, 300, { content: 'A' })], 600)
        return (await store.get('c')).messages.map((m: any) => m.content)
      }
      return { old: await run(p.old), port: await run(p.port) }
    })
    expect(out.port).toEqual(['message 0', 'B', 'A'])
    expect(out.old).toEqual(['message 0', 'A'])
  })

  test('a save at no later time than the stored one: the old class writes a later one', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('times')
      const run = async (store: any) => {
        const w = __ad.chatWindow(store, 'c')
        await w.save([__ad.said(0)], 500)
        await w.save([...w.messages, __ad.said(1)], 500)
        await w.save([...w.messages, __ad.said(2)], 300)
        return (await store.get('c')).updatedAt
      }
      return { old: await run(p.old), port: await run(p.port) }
    })
    expect(out).toEqual({ old: 502, port: 500 })
  })

  test('an undefined field is gone, where the clone kept it; a function is refused by both', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('json')
      const record = (over: object) => ({
        id: 'c',
        title: 't',
        createdAt: 1,
        updatedAt: 2,
        messages: [__ad.said(0, 1, over)],
      })
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        const store = p[side]
        await store.put(record({ skills: undefined }))
        const undefinedKept = 'skills' in (await store.get('c')).messages[0]
        const failed = await __ad.outcome(() => store.put(record({ note: () => 1 })))
        out[side] = { undefinedKept, failed }
      }
      return out
    })
    const failed = { error: 'DataCloneError' }
    expect(out.old).toEqual({ undefinedKept: true, failed })
    expect(out.port).toEqual({ undefinedKept: false, failed })
  })

  test('a turn followed from another window: put wrote it, the ports do not', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('remote')
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        const messages = [__ad.said(0), __ad.said(1, 101, { remote: true })]
        await p[side].put({ id: 'c', title: 't', createdAt: 1, updatedAt: 2, messages })
        out[side] = (await p[side].get('c')).messages.map((m: any) => m.id)
      }
      return out
    })
    expect(out).toEqual({ old: ['msg-0', 'msg-1'], port: ['msg-0'] })
  })

  test('a field of a record beyond a chat’s is not kept; times are whole; a refused message id comes back', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('extra')
      const record = {
        id: 'c',
        title: 't',
        createdAt: 1.5,
        updatedAt: 2.5,
        pinned: true,
        source: 'kept',
        messages: [__ad.said(0, 1, { id: 'a\u0000b' })],
      }
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        await p[side].put(record)
        const got = await p[side].get('c')
        out[side] = {
          pinned: got.pinned ?? null,
          source: got.source,
          times: [got.createdAt, got.updatedAt],
          idKept: got.messages[0].id === 'a\u0000b',
          content: got.messages[0].content,
        }
      }
      return out
    })
    const both = { source: 'kept', content: 'message 0' }
    expect(out.old).toEqual({ ...both, pinned: true, times: [1.5, 2.5], idKept: true })
    expect(out.port).toEqual({ ...both, pinned: null, times: [1, 2], idKept: true })
  })
})

test.describe('chats: what the ports cannot hold as it is', () => {
  test('messages with no id, an empty or a repeated one are saved by both, under the ids the move gives', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const messages = () => [
        __ad.said(0, 1, { id: undefined }),
        __ad.said(1, 2, { id: '' }),
        __ad.said(2, 3, { id: '' }),
        __ad.said(3, 4, { id: 'x' }),
        __ad.said(4, 5, { id: 'x' }),
        __ad.said(5, 6, { id: 'a\u0000b' }),
        __ad.said(6, 7, { id: 'p%q', usage: null, attachments: null }),
      ]
      const p = await __ad.chatPair('odd-ids')
      const ids = async (backend: any) =>
        ((await backend.call('messages.list', { chatId: 'c' })) as any).items.map(
          (r: any) => r.msgId,
        )
      const out: any = {}
      for (const side of ['old', 'port'] as const) {
        const w = __ad.chatWindow(p[side], 'c')
        await w.save(messages(), 10)
        // The same view again, then a turn more: nothing is doubled.
        await w.save([...w.messages], 11)
        await w.save([...w.messages, __ad.said(8, 9)], 12)
        const got = (await p[side].get('c'))!
        out[side] = got.messages.map((m: any) => [m.content, m.usage, m.attachments])
      }
      out.saved = await ids(p.backend)

      // The same record as the previous release wrote it, moved.
      const old = new __ad.ChatHistoryStore({ dbName: 'agent-app-chats' })
      await old.put({
        id: 'c',
        title: 't',
        createdAt: 1,
        updatedAt: 2,
        messages: [...messages(), __ad.said(8, 9)] as never,
      })
      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })
      out.moved = await ids(backend)
      // What was moved, read and saved back: the same messages, and nothing written but the row
      // whose `null` fields the save cannot take as they are (once).
      const port = new __ad.PortChatHistory(backend)
      const rows = async () =>
        ((await backend.call('messages.list', { chatId: 'c' })) as any).items as any[]
      const turn = async () => {
        const read = (await port.get('c'))!
        const shown = read.messages.map((m: any) => [m.id, m.content, m.usage, m.attachments])
        await port.save(read, { known: new Set(read.messages), updatedAt: read.updatedAt })
        return { shown: JSON.stringify(shown), rows: await rows() }
      }
      const before = await rows()
      const once = await turn()
      const twice = await turn()
      const changed = (from: any[], to: any[]) =>
        to.filter((r, i) => r.changeSeq !== from[i]!.changeSeq).map((r) => r.msgId)
      out.rewritten = [changed(before, once.rows), changed(once.rows, twice.rows)]
      out.same = once.shown === twice.shown
      return out
    })
    expect(out.port).toEqual(out.old)
    expect(out.old).toHaveLength(8)
    expect(out.saved).toEqual(out.moved)
    expect(out.saved.slice(1)).toEqual(['%', '%~2', 'x', 'x~2', 'a%00b', 'p%q', 'msg-8'])
    expect(out.saved[0]).toMatch(/^legacy-[a-z2-7]{52}$/)
    expect(out.rewritten).toEqual([['p%q'], []])
    expect(out.same).toBe(true)
  })
})

test.describe('chats: values JSON has no word for', () => {
  test('written through each store, they read back the same: every kind, and keys that look like tags', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.chatPair('exotic')
      const messages = () => __ad.exoticChat() as any[]
      const read = async (side: 'old' | 'port') => {
        const record = { id: 'r', title: 't', createdAt: 1, updatedAt: 2, messages: messages() }
        await p[side].put(record)
        const w = __ad.chatWindow(p[side], 'w')
        for (const m of messages()) await w.save([...w.messages, m], 3)
        return __ad.describeValue({
          put: (await p[side].get('r'))!.messages,
          saved: (await p[side].get('w'))!.messages,
        })
      }
      return {
        old: await read('old'),
        port: await read('port'),
        written: await __ad.describeValue(messages()),
      }
    })
    expect(out.port).toEqual(out.old)
    // What was compared holds the values, not husks of them.
    const text = (v: unknown) => JSON.stringify(v)
    const put = (out.old as any).find((e: any) => e[0] === 'put')[1]
    expect(text(put)).toBe(text(out.written))
    for (const kind of ['Date', 'Blob', 'File', 'Map', 'Set', 'RegExp', 'Error', 'cycle']) {
      expect(text(out.port), kind).toContain(`["${kind}",`)
    }
  })

  test('the previous release wrote them and the move carried them: the port-backed history reads what the old one did', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      // The previous release's history, in the app's own database.
      const old = new __ad.ChatHistoryStore({ dbName: 'agent-app-chats' })
      const messages = __ad.exoticChat()
      await old.put({
        id: 'chat-x',
        title: 't',
        createdAt: 1,
        updatedAt: 2,
        messages: messages as never,
      })
      const before = await __ad.describeValue((await old.get('chat-x'))!.messages)

      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })

      const port = new __ad.PortChatHistory(backend)
      const read = (await port.get('chat-x'))!
      const after = await __ad.describeValue(read.messages)
      // And a turn saved on what was read sits beside what was moved, which is not rewritten.
      const saved = await port.save(
        { ...read, updatedAt: 3, messages: [...read.messages, __ad.said(1) as never] },
        { known: new Set(read.messages), updatedAt: read.updatedAt },
      )
      return {
        before,
        after,
        unreadable: report.unreadable.total,
        merged: saved.merged,
        again: await __ad.describeValue((await port.get('chat-x'))!.messages.slice(0, -1)),
        count: (await port.get('chat-x'))!.messages.length,
      }
    })
    expect(out.after).toEqual(out.before)
    expect(out.again).toEqual(out.before)
    expect(out).toMatchObject({ unreadable: 0, merged: false, count: 5 })
  })
})
