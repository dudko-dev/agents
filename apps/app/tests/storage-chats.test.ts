// The saved chats on the storage ports (`src/storage/chats.ts`) over the reference backend of the
// contract: the rules it keeps on its own - which counter a window's base stands for, a read that
// another tab got in the way of, `put` / `putMerged`, the key rule, `Blob`s. What it does the SAME
// as `ChatHistoryStore` is held by the differential test in
// `packages/agent-store-indexeddb/e2e/adapters-chats.spec.ts`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ChatBase, ChatMessage, ChatRecord } from '@dudko.dev/agent-web-ui'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { PortChatHistory } from '../src/storage/chats.ts'
import type { PortBackend } from '../src/storage/ports.ts'

const msg = (n: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `msg-${n}`,
  role: n % 2 === 0 ? 'user' : 'assistant',
  content: `message ${n}`,
  pending: false,
  startedAt: 100 + n,
  ...over,
})
const many = (n: number) => Array.from({ length: n }, (_, i) => msg(i))
const record = (messages: ChatMessage[], over: Partial<ChatRecord> = {}): ChatRecord => ({
  id: 'chat',
  title: 'a chat',
  createdAt: 10,
  updatedAt: 1000,
  messages,
  ...over,
})
const baseOf = (r: ChatRecord): ChatBase => ({
  known: new Set(r.messages),
  updatedAt: r.updatedAt,
})
const said = (r: ChatRecord | undefined) => r?.messages.map((m) => m.content)

/** A backend that runs `hook` before a call, to put another tab's write between two of a store's. */
const between = (backend: PortBackend) => {
  const calls: string[] = []
  const self = {
    calls,
    hook: undefined as ((op: string) => Promise<void>) | undefined,
    async call(op: string, args: Record<string, unknown>) {
      calls.push(op)
      await self.hook?.(op)
      return backend.call(op, args)
    },
  }
  return self
}

describe('PortChatHistory', () => {
  test('saved, read back, listed newest first with the number of messages, deleted', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    assert.deepEqual(await store.list(), [])
    assert.equal(await store.get('chat'), undefined)
    const usage = { inputTokens: 1, outputTokens: 2, totalTokens: 3 }
    const view = record([msg(0), msg(1)], { totalUsage: usage })
    const out = await store.save(view, undefined)
    assert.equal(out.merged, false, 'nothing stored: the view as it is')
    await store.save(record([msg(0)], { id: 'other', updatedAt: 2000 }), undefined)
    assert.deepEqual(await store.get('chat'), view)
    assert.deepEqual(await store.list(), [
      { id: 'other', title: 'a chat', createdAt: 10, updatedAt: 2000, messageCount: 1 },
      {
        id: 'chat',
        title: 'a chat',
        createdAt: 10,
        updatedAt: 1000,
        totalUsage: usage,
        messageCount: 2,
      },
    ])
    await store.delete('chat')
    await store.delete('never')
    assert.equal(await store.get('chat'), undefined)
    assert.deepEqual(
      (await store.list()).map((c) => c.id),
      ['other'],
    )
  })

  test('what a window saved of its own base is saved as it shows it: an edit and a trim too', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const first = record([msg(0), msg(1), msg(2)])
    await store.save(first, undefined)
    const read = (await store.get('chat'))!
    const view = record([read.messages[0]!, { ...read.messages[1]!, content: 'edited' }], {
      updatedAt: 1001,
    })
    const out = await store.save(view, baseOf(read))
    assert.equal(out.merged, false)
    assert.equal(out.record.messages[0], view.messages[0], 'the very objects of the view')
    assert.deepEqual(said(await store.get('chat')), ['message 0', 'edited'])
    // And again, with a base of the view's own objects.
    const next = record([...view.messages, msg(3)], { updatedAt: 1002 })
    assert.equal((await store.save(next, baseOf(view))).merged, false)
    assert.deepEqual(said(await store.get('chat')), ['message 0', 'edited', 'message 3'])
  })

  test('two windows: a save on a stale base adds its own turn, by when it began', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    const b = new PortChatHistory(backend)
    await a.save(record([msg(0), msg(1)]), undefined)
    const seenByA = (await a.get('chat'))!
    const seenByB = (await b.get('chat'))!
    const turnA = record([...seenByA.messages, msg(2, { content: 'A', startedAt: 500 })], {
      updatedAt: 1001,
    })
    await a.save(turnA, baseOf(seenByA))
    // B's turn began before A's and is saved after it.
    const turnB = record([...seenByB.messages, msg(2, { content: 'B', startedAt: 400 })], {
      updatedAt: 999,
    })
    const out = await b.save(turnB, baseOf(seenByB))
    assert.equal(out.merged, true)
    assert.deepEqual(said(out.record), ['message 0', 'message 1', 'B', 'A'])
    assert.equal(out.record.updatedAt, 1001, 'a clock that is behind does not move the chat back')
    assert.deepEqual(await a.get('chat'), out.record)
    // The merged record is B's base now: its next save is its view.
    const trimmed = record(out.record.messages.slice(0, 3), { updatedAt: 1002 })
    assert.equal((await b.save(trimmed, baseOf(out.record))).merged, false)
    assert.deepEqual(said(await a.get('chat')), ['message 0', 'message 1', 'B'])
  })

  test('a read the window did not take as its base does not move what its base stands for', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    const b = new PortChatHistory(backend)
    const view = record([msg(0)])
    await a.save(view, undefined)
    const seen = (await b.get('chat'))!
    await b.save(record([...seen.messages, msg(1, { content: 'B' })]), baseOf(seen))
    // A reads the chat (a re-read that found the page busy) and keeps its old base.
    await a.get('chat')
    await a.list()
    const out = await a.save(record([...view.messages, msg(1, { content: 'A' })]), baseOf(view))
    assert.equal(out.merged, true)
    assert.deepEqual(said(out.record), ['message 0', 'B', 'A'])
  })

  test('a base of several moments stands for the oldest; one of unknown objects deletes nothing', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    await a.save(record([msg(0), msg(1)]), undefined)
    const old = (await a.get('chat'))!
    const other = (await a.get('chat'))!
    await new PortChatHistory(backend).save(
      record([...other.messages, msg(2, { content: 'theirs' })]),
      baseOf(other),
    )
    const late = (await a.get('chat'))!
    const mixed: ChatBase = { known: new Set([late.messages[0]!, old.messages[1]!]), updatedAt: 1 }
    // By the newer counter this view would be saved as it is, and "theirs" would be gone.
    const out = await a.save(record([late.messages[0]!, old.messages[1]!]), mixed)
    assert.equal(out.merged, true)
    assert.deepEqual(said(out.record), ['message 0', 'message 1', 'theirs'])
    // A base of objects no store read (a page that was reloaded in part).
    const strangers = record(structuredClone(out.record.messages.slice(0, 1)))
    const merged = await a.save(strangers, baseOf(strangers))
    assert.equal(merged.merged, true)
    assert.deepEqual(said(merged.record), ['message 0', 'message 1', 'theirs'])
  })

  test('a chat deleted elsewhere and saved again by a window that still shows it is back', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    await a.save(record([msg(0), msg(1)]), undefined)
    const seen = (await a.get('chat'))!
    await new PortChatHistory(backend).delete('chat')
    const view = record([...seen.messages, msg(2)], { updatedAt: 1001 })
    const out = await a.save(view, baseOf(seen))
    assert.equal(out.merged, false)
    assert.deepEqual(await a.get('chat'), view)
  })

  test('turns of another window shown here (`remote`) are not saved from here', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const view = record([msg(0), msg(1, { remote: true })])
    const out = await store.save(view, undefined)
    assert.deepEqual(said(out.record), ['message 0'])
    assert.deepEqual(said(await store.get('chat')), ['message 0'])
    const again = await store.save(record([...out.record.messages, view.messages[1]!]), {
      known: new Set(out.record.messages),
      updatedAt: 1000,
    })
    assert.deepEqual(said(again.record), ['message 0'])
  })

  test('a remote turn before a known one does not shift what the base knows', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    const b = new PortChatHistory(backend)
    await a.save(record([msg(0)]), undefined)
    const seen = (await a.get('chat'))!
    const theirs = (await b.get('chat'))!
    await b.save(record([...theirs.messages, msg(1)], { updatedAt: 1001 }), baseOf(theirs))
    const view = record([msg(9, { remote: true }), ...seen.messages, msg(2)], { updatedAt: 1002 })
    const out = await a.save(view, baseOf(seen))
    assert.equal(out.merged, true)
    assert.deepEqual(said(out.record), ['message 0', 'message 1', 'message 2'])
  })

  test('the source a record carries is kept, the words of a title given, a time made whole', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const sourced = { ...record([msg(0)], { updatedAt: 1000.9, createdAt: -5 }), source: 'app' }
    await store.put(sourced)
    const read = (await store.get('chat'))!
    assert.deepEqual(read, { ...sourced, updatedAt: 1000, createdAt: 0 })
    assert.equal((await store.list())[0]!.messageCount, 1)
    const voice = msg(0, {
      content: '',
      attachments: [{ name: 'v.webm', mediaType: 'audio/webm' }],
    })
    const out = await store.save(record([voice], { id: 'v' }), undefined, {
      voiceMessage: 'Sprachnachricht',
    })
    const merged = await store.save(record([msg(2)], { id: 'v' }), undefined, {
      voiceMessage: 'Sprachnachricht',
    })
    assert.equal(out.record.messages.length, 1)
    assert.equal(merged.record.title, 'Sprachnachricht')
  })

  test('put writes the record as it is: what it does not hold is gone, and time may go back', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    await store.save(record([msg(0), msg(1), msg(2)], { updatedAt: 5000 }), undefined)
    const older = record([msg(0, { content: 'was' })], { title: 'before', updatedAt: 400 })
    await store.put(older)
    assert.deepEqual(await store.get('chat'), older)
    const fresh = record([msg(0), msg(1)], { id: 'new', totalUsage: undefined })
    await store.put(fresh)
    assert.deepEqual(said(await store.get('new')), ['message 0', 'message 1'])
    await store.delete('new')
    await store.put(older)
    assert.deepEqual(await store.get('chat'), older)
  })

  test('putMerged writes what the function makes of the stored record, or nothing', async () => {
    const backend = between(createMemoryBackend())
    const store = new PortChatHistory(backend)
    const made = record([msg(0)])
    const asked: (ChatRecord | undefined)[] = []
    assert.equal(
      await store.putMerged('chat', (stored) => {
        asked.push(stored)
        return made
      }),
      made,
    )
    assert.deepEqual(asked, [undefined])
    backend.calls.length = 0
    const kept = await store.putMerged('chat', (stored) => stored!)
    assert.deepEqual(kept, made)
    assert.ok(!backend.calls.includes('messages.saveChat'), 'nothing to write')
  })

  test('putMerged loses no save made between its read and its write: it asks again', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    await store.save(record([msg(0)]), undefined)
    let saves = 0
    backend.hook = async (op) => {
      if (op !== 'messages.saveChat' || saves > 0) return
      saves += 1
      const seen = (await other.get('chat'))!
      await other.save(
        record([...seen.messages, msg(1, { content: 'theirs' })], { updatedAt: 1001 }),
        baseOf(seen),
      )
    }
    const seenByMerge: (string[] | undefined)[] = []
    await store.putMerged('chat', (stored) => {
      seenByMerge.push(said(stored))
      return { ...stored!, messages: [...stored!.messages, msg(5, { content: 'mine' })] }
    })
    assert.deepEqual(seenByMerge, [['message 0'], ['message 0', 'theirs']])
    assert.deepEqual(said(await store.get('chat')), ['message 0', 'theirs', 'mine'])
  })

  test('put and putMerged give up on a chat that will not keep still, and say so', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    await store.save(record([msg(0)]), undefined)
    let n = 0
    backend.hook = async (op) => {
      if (op !== 'messages.saveChat') return
      const seen = (await other.get('chat'))!
      n += 1
      await other.save(record([...seen.messages, msg(10 + n)]), baseOf(seen))
    }
    await assert.rejects(store.put(record([])), /kept changing while it was written/)
    await assert.rejects(
      store.putMerged('chat', () => record([])),
      /kept changing while it was written/,
    )
    assert.equal(said(await other.get('chat'))!.length, 1 + 6, 'every turn of the other is there')
  })

  test('a long chat another tab writes into while it is read is read again', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    await store.save(record(many(501)), undefined)
    let lists = 0
    // Between the two pages of the messages, another tab drops the first one.
    backend.hook = async (op) => {
      if (op !== 'messages.list' || (lists += 1) !== 2) return
      const seen = (await other.get('chat'))!
      await other.save(record(seen.messages.slice(1)), baseOf(seen))
    }
    const read = (await store.get('chat'))!
    assert.deepEqual(said(read), said(record(many(501).slice(1))))
    assert.equal(lists, 3, 'two pages, then the chat of one page that is left')
  })

  test('a chat that never keeps still is still read: each message once, the base safe', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    await store.save(record(many(501)), undefined)
    let n = 0
    // Before every page, another tab moves the first message to the end.
    backend.hook = async (op) => {
      if (op !== 'messages.list') return
      const seen = (await other.get('chat'))!
      n += 1
      const [first, ...rest] = seen.messages
      await other.put(record([...rest, { ...first! }], { updatedAt: 1000 + n }))
    }
    const read = (await store.get('chat'))!
    backend.hook = undefined
    assert.equal(new Set(read.messages.map((m) => m.id)).size, read.messages.length)
    assert.ok(read.messages.length >= 500)
    // What it saves next from this deletes nothing of the other's.
    const out = await store.save(record(read.messages.slice(0, 2)), baseOf(read))
    assert.equal(out.merged, true)
    assert.equal((await other.get('chat'))!.messages.length, 501)
  })

  test('a chat of one page is one read, whatever is written beside it; one deleted meanwhile is gone', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    await store.save(record([msg(0)]), undefined)
    backend.hook = async (op) => {
      if (op !== 'messages.list') return
      const seen = (await other.get('chat'))!
      await other.save(record([...seen.messages, msg(seen.messages.length)]), baseOf(seen))
    }
    backend.calls.length = 0
    const read = (await store.get('chat'))!
    assert.deepEqual(backend.calls, ['chats.get', 'messages.list'])
    assert.equal(read.messages.length, 2)
    // Its base is the header read before the write: the next save merges.
    backend.hook = undefined
    assert.equal((await store.save(record(read.messages), baseOf(read))).merged, true)
    backend.hook = async (op) => {
      if (op === 'messages.list') await other.delete('chat')
    }
    assert.equal(await store.get('chat'), undefined)
    backend.hook = undefined
    await store.put(record([], { id: 'empty' }))
    assert.deepEqual((await store.get('empty'))!.messages, [])
  })

  test('a list after a save reads no messages; a change made elsewhere is counted once', async () => {
    const backend = between(createMemoryBackend())
    const store = new PortChatHistory(backend)
    const counted = () => backend.calls.filter((op) => op === 'messages.list').length
    const listed = async () => (await store.list())[0]!.messageCount
    await store.save(record(many(1001)), undefined)
    assert.equal(await listed(), 1001)
    const read = (await store.get('chat'))!
    await store.save(record([...read.messages, msg(1001)]), baseOf(read))
    backend.calls.length = 0
    assert.equal(await listed(), 1002)
    assert.equal(counted(), 0, 'the save answered what the chat has')
    // A save that merges, and a record written as it is, answer it too.
    await store.save(record([msg(5000)]), undefined)
    assert.equal(await listed(), 1003)
    await store.put(record([msg(0), msg(1)], { updatedAt: 2000 }))
    assert.equal(await listed(), 2)
    assert.equal(counted(), 0)
    // Another tab's write is found by the header's counter.
    await backend.call('messages.put', {
      chatId: 'chat',
      msgId: 'theirs',
      ord: 100,
      json: msg(2, { id: 'theirs' }),
      contentAt: 2000,
    })
    assert.equal(await listed(), 3)
    assert.equal(counted(), 1)
    assert.equal((await new PortChatHistory(backend).list())[0]!.messageCount, 3)
    assert.equal(counted(), 1, 'not counted again')
  })

  test('messages with no id, an empty one or a repeated one are saved under the move’s ids', async () => {
    const { generatedMessageId } = await import('@dudko.dev/agent-store-indexeddb')
    const backend = between(createMemoryBackend())
    const store = new PortChatHistory(backend)
    const none = (n: number) => msg(n, { id: undefined as never })
    const view = record([
      none(0),
      msg(1, { id: '' }),
      msg(2, { id: '' }),
      msg(3, { id: 'x' }),
      msg(4, { id: 'x' }),
      msg(5, { id: 'x~2' }),
      msg(6, { id: 'p%q' }),
      msg(7, { id: 7 as never }),
    ])
    const ids = [
      generatedMessageId('chat', 0),
      '%',
      '%~2',
      'x',
      'x~3',
      'x~2',
      'p%q',
      generatedMessageId('chat', 7),
    ]
    const first = await store.save(view, undefined)
    const read = (await store.get('chat'))!
    assert.deepEqual(
      read.messages.map((m) => m.id),
      ids,
    )
    assert.deepEqual(said(read), said(view))
    const rows = async () => (await backend.call('messages.list', { chatId: 'chat' })) as unknown
    const stored = await rows()
    // The same view again, on what the window took as its base: nothing is added or rewritten.
    await store.save(view, baseOf(first.record))
    assert.deepEqual(await rows(), stored)
    // What was read, saved back: the ids do not drift.
    const next = await store.get('chat')
    await store.save(record(next!.messages), baseOf(next!))
    assert.deepEqual(await rows(), stored)
    // And written as they are, the same.
    await store.put(view)
    assert.deepEqual(await rows(), stored)
    await store.putMerged('chat', () => view)
    assert.deepEqual(await rows(), stored)
    // On a base that another tab's save made old, only the window's new turn is added.
    const mine = await store.save(view, baseOf(first.record))
    await new PortChatHistory(backend).save(record([...read.messages, msg(8)]), baseOf(read))
    await store.save(record([...view.messages, none(9)]), baseOf(mine.record))
    const all = (await store.get('chat'))!.messages
    assert.equal(all.length, ids.length + 2)
    assert.equal(new Set(all.map((m) => m.id)).size, all.length)
  })

  test('a field the contract would refuse is kept aside and comes back; no chat is refused', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const odd = [
      msg(0, { usage: { inputTokens: NaN, outputTokens: 1 } as never }),
      msg(1, { usage: null as never }),
      msg(2, { content: null as never }),
      msg(3, { role: undefined as never }),
      msg(4, { attachments: [{ name: null, mediaType: 7 }] as never }),
      msg(5, { attachments: {} as never }),
      msg(6, { transcripts: [{ source: 1 }] as never }),
      msg(7, { remote: 0 as never }),
      msg(8, { '@aside': 'a field of that name', '@@more': 1 } as never),
    ]
    // (A clone would hold an `undefined` role; JSON does not.)
    const kept = odd.map((m) =>
      Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)),
    )
    const view = record(odd, { title: undefined as never, source: 3 as never } as never)
    await store.save(view, undefined)
    const read = (await store.get('chat'))!
    assert.deepEqual(read.messages, kept)
    assert.equal(read.title, 'New chat')
    assert.equal('source' in read, false)
    // A merge takes such a field for absent and keeps it.
    const other = (await store.get('chat'))!
    await new PortChatHistory(backend).save(record([...other.messages, msg(9)]), baseOf(other))
    const merged = await store.save(record([...read.messages, msg(10)]), baseOf(read))
    assert.equal(merged.merged, true)
    assert.deepEqual(merged.record.messages.slice(0, odd.length), kept)
    assert.equal(merged.record.messages.length, odd.length + 2)
  })

  test('a very long chat: a save of one more turn writes that turn, not the chat', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    await store.save(record(many(3000)), undefined)
    const read = (await store.get('chat'))!
    assert.equal(read.messages.length, 3000)
    const counters = async () => {
      const rows: number[] = []
      let cursor: string | undefined
      do {
        const page = (await backend.call('messages.list', {
          chatId: 'chat',
          limit: 500,
          ...(cursor === undefined ? {} : { cursor }),
        })) as { items: { changeSeq: number }[]; next?: string }
        rows.push(...page.items.map((r) => r.changeSeq))
        cursor = page.next
      } while (cursor !== undefined)
      return rows
    }
    const before = await counters()
    await store.save(record([...read.messages, msg(3000)], { updatedAt: 1001 }), baseOf(read))
    const after = await counters()
    assert.equal(after.length, 3001)
    assert.deepEqual(after.slice(0, 3000), before)
  })

  // A `File` is held by the browser test: the structured clone of Node makes one a `Blob`.
  test('a Blob, bytes and a date in a message come back as they were, and are not rewritten', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252])
    const given = msg(0, {
      attachments: [
        { name: 'a.bin', mediaType: 'application/x-a', dataUrl: 'data:,x' },
        { name: 'b', mediaType: 'text/plain', blob: new Blob(['hi'], { type: 'text/plain' }) },
        { name: 'c', mediaType: 'application/x-c', data: bytes, at: new Date(5) },
      ] as never,
    })
    await store.save(record([given]), undefined)
    const read = (await store.get('chat'))!
    const [url, blob, data] = read.messages[0]!.attachments as unknown as [
      { dataUrl: string },
      { blob: Blob },
      { data: Uint8Array; at: Date },
    ]
    assert.equal(url.dataUrl, 'data:,x')
    assert.equal(blob.blob.type, 'text/plain')
    assert.equal(await blob.blob.text(), 'hi')
    assert.deepEqual(data.data, bytes)
    assert.deepEqual(data.at, new Date(5))
    const row = () =>
      backend.call('messages.get', { chatId: 'chat', msgId: 'msg-0' }) as Promise<{
        changeSeq: number
      }>
    const at = (await row()).changeSeq
    await store.save(record([...read.messages, msg(1)]), baseOf(read))
    assert.equal((await row()).changeSeq, at)
    assert.ok(given.attachments![1]!.hasOwnProperty('blob'), 'the message given is not changed')
  })

  test('a record is taken as it is at the call, and calls made without waiting land in order', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(backend)
    const big = msg(0, { clip: new Blob(['x'.repeat(100_000)]) } as never)
    const view = record([big])
    const first = store.save(view, undefined)
    // Changed after the call: not part of it.
    big.content = 'changed later'
    view.title = 'renamed later'
    // Not waited for: another store of the same backend reads and writes after the first.
    const read = other.get('chat')
    const listed = other.list()
    const second = other.put(record([msg(1)], { title: 'second' }))
    assert.equal((await read)!.messages[0]!.content, 'message 0')
    assert.equal((await read)!.title, 'a chat')
    assert.equal((await listed)[0]!.messageCount, 1)
    await Promise.all([first, second])
    assert.equal((await store.get('chat'))!.title, 'second')
    const saved = store.save(record([big], { id: 'gone' }), undefined)
    const removed = store.delete('gone')
    await Promise.all([saved, removed])
    assert.equal(await store.get('gone'), undefined)
  })

  test('two saves made without waiting, on the one base, keep each message once', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    await store.save(record([msg(0)]), undefined)
    const read = (await store.get('chat'))!
    const base = baseOf(read)
    const next = [...read.messages, msg(1)]
    const [first, second] = await Promise.all([
      store.save(record(next, { updatedAt: 1001 }), base),
      store.save(record([...next, msg(2)], { updatedAt: 1002 }), base),
    ])
    assert.deepEqual([first.merged, second.merged], [false, false])
    assert.deepEqual(said(await store.get('chat')), ['message 0', 'message 1', 'message 2'])
  })

  test('a message a put would refuse fails the call, writes nothing and holds nothing up', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const odd = msg(0, { note: () => 1 } as never)
    await assert.rejects(store.save(record([odd]), undefined), { name: 'DataCloneError' })
    await assert.rejects(store.put(record([odd])), { name: 'DataCloneError' })
    await assert.rejects(
      store.putMerged('chat', () => record([odd])),
      { name: 'DataCloneError' },
    )
    assert.equal(await store.get('chat'), undefined)
    await store.put(record([msg(1)]))
    assert.deepEqual(said(await store.get('chat')), ['message 1'])
  })

  test('a refused message behind a write that takes its time fails its own call, and only then', async () => {
    const backend = between(createMemoryBackend())
    const store = new PortChatHistory(backend)
    backend.hook = () => new Promise((resolve) => setTimeout(resolve, 20))
    const first = store.put(record([msg(1)]))
    const refused = assert.rejects(
      store.save(record([msg(0, { note: () => 1 } as never)]), undefined),
      {
        name: 'DataCloneError',
      },
    )
    await Promise.all([first, refused])
    assert.deepEqual(said(await store.get('chat')), ['message 1'])
  })

  test('an object that only looks like a Blob stays an object', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const odd = [
      { '@Blob': 'aGk=', type: 'text/plain', more: 1 },
      { '@Blob': 'not base64!', type: 'text/plain' },
      { '@Blob': 'aGk=' },
    ]
    await store.save(record([msg(0, { steps: odd as never })]), undefined)
    assert.deepEqual((await store.get('chat'))!.messages[0]!.steps, odd)
  })

  test('ids the contract does not allow go through the key rule, and come back', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const id = 'a\u0000chat'
    await store.save(record([msg(0)], { id }), undefined)
    const read = (await store.get(id))!
    assert.equal(read.id, id)
    assert.deepEqual(
      (await store.list()).map((c) => c.id),
      [id],
    )
    await store.save(record([...read.messages, msg(1)], { id }), baseOf(read))
    assert.deepEqual(said(await store.get(id)), ['message 0', 'message 1'])
    await store.put(record([msg(0)], { id }))
    assert.deepEqual(said(await store.get(id)), ['message 0'])
    await store.delete(id)
    assert.equal(await store.get(id), undefined)
    // A message whose id the contract refuses is stored under its encoding.
    await store.save(record([msg(0, { id: '' })]), undefined)
    const odd = (await store.get('chat'))!
    assert.notEqual(odd.messages[0]!.id, '')
    await store.save(record([...odd.messages, msg(1)]), baseOf(odd))
    assert.equal((await store.get('chat'))!.messages.length, 2)
  })

  test('a chat as the move wrote it: a message keeps the id it had, and its row is not rewritten', async () => {
    const backend = createMemoryBackend()
    const store = new PortChatHistory(backend)
    const { legacyId } = await import('@dudko.dev/agent-store-indexeddb')
    const had = 'msg\u00000'
    await backend.call('chats.put', { id: 'chat', title: 't', createdAt: 1, contentAt: 2 })
    await backend.call('messages.put', {
      chatId: 'chat',
      msgId: legacyId(had),
      legacyKey: had,
      ord: 1,
      json: msg(0, { id: legacyId(had) }),
      contentAt: 2,
    })
    const read = (await store.get('chat'))!
    assert.equal(read.messages[0]!.id, had)
    const row = () =>
      backend.call('messages.get', { chatId: 'chat', msgId: legacyId(had) }) as Promise<{
        changeSeq: number
        legacyKey: string
      }>
    const before = await row()
    await store.save(record([...read.messages, msg(1)]), baseOf(read))
    assert.deepEqual(await row(), before)
    assert.equal((await store.get('chat'))!.messages[0]!.id, had)
  })

  test('a chat of an odd id is begun as any other: the view as it is, no usage made up', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const view = record([msg(5), msg(6)], { id: '' })
    const out = await store.save(view, undefined)
    assert.equal(out.merged, false)
    assert.deepEqual(await store.get(''), view)
  })

  test('a chat of an odd id that another tab began in between is merged into', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    const other = new PortChatHistory(memory)
    const id = ''
    backend.hook = async (op) => {
      if (op !== 'chats.put') return
      backend.hook = undefined
      await other.save(record([msg(0, { content: 'theirs' })], { id }), undefined)
    }
    const out = await store.save(record([msg(0, { content: 'mine' })], { id }), undefined)
    assert.equal(out.merged, true)
    assert.deepEqual(said(await other.get(id)), ['theirs', 'mine'])
  })

  test('a chat of an odd id, deleted and saved again by a window that shows it, loses nothing', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    const id = 'a\u0000chat'
    await a.save(record([msg(0), msg(1)], { id }), undefined)
    const seen = (await a.get(id))!
    await new PortChatHistory(backend).delete(id)
    await a.save(record([...seen.messages, msg(2)], { id }), baseOf(seen))
    assert.deepEqual(said(await a.get(id)), ['message 0', 'message 1', 'message 2'])
  })
})
