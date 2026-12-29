// The saved chats on the storage ports (`src/storage/chats.ts`) over the reference backend of the
// contract: the rules it keeps on its own - which counter a window's base stands for, a read that
// another tab got in the way of, `put` / `putMerged`, the key rule, `Blob`s. What it does the SAME
// as `ChatHistoryStore` is held by the differential test in
// `packages/agent-store-indexeddb/e2e/adapters-chats.spec.ts`.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { describe, test } from 'node:test'
import { onStorageChange, type StorageChange } from '@dudko.dev/agent-web'
import {
  CHAT_DRAFT_NOTICE,
  type ChatBase,
  type ChatMark,
  type ChatMessage,
  type ChatRecord,
} from '@dudko.dev/agent-web-ui'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { PortChatHistory } from '../src/storage/chats.ts'
import { unknownOp, type PortBackend } from '../src/storage/ports.ts'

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
/** What a window saves from after taking `r`, as `useChatHistory`: the mark of a `get` with it. */
const baseOf = (r: ChatRecord & { mark?: ChatMark }): ChatBase => ({
  known: new Set(r.messages),
  updatedAt: r.updatedAt,
  mark: r.mark,
})
const said = (r: ChatRecord | undefined) => r?.messages.map((m) => m.content)

/** A backend whose headers do not say how many messages a chat has, as the contract lets one. */
const uncounted = (backend: PortBackend): PortBackend => {
  const bare = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(bare)
    if (typeof v !== 'object' || v === null) return v
    const { messageCount: _, ...rest } = v as Record<string, unknown>
    return 'items' in rest ? { ...rest, items: bare(rest.items) } : rest
  }
  return {
    call: async (op, args) => {
      const out = await backend.call(op, args)
      if (op.startsWith('chats.')) return bare(out)
      const chat = (out as { chat?: unknown } | null)?.chat
      return chat ? { ...(out as object), chat: bare(chat) } : out
    },
  }
}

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
  test('peek: the record of get with no mark made for it (the search reads every chat)', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    await store.put(record(many(3)))
    const got = await store.get('chat')
    const peeked = await store.peek('chat')
    assert.deepEqual(said(peeked), said(got))
    assert.equal(typeof (got as { mark?: ChatMark }).mark, 'string')
    assert.equal(Object.getOwnPropertyNames(peeked!).includes('mark'), false)
    assert.equal(await store.peek('nobody'), undefined)
  })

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

  test('a base of several moments stands for the oldest; an older one of unknown objects deletes nothing', async () => {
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
    // At the stored chat's time: the counters alone decide.
    const mixed: ChatBase = {
      known: new Set([late.messages[0]!, old.messages[1]!]),
      updatedAt: 1000,
    }
    // By the newer counter this view would be saved as it is, and "theirs" would be gone.
    const out = await a.save(record([late.messages[0]!, old.messages[1]!]), mixed)
    assert.equal(out.merged, true)
    assert.deepEqual(said(out.record), ['message 0', 'message 1', 'theirs'])
    // A base of objects no store read (a page that was reloaded in part), older than the chat.
    const strangers = record(structuredClone(out.record.messages.slice(0, 1)), { updatedAt: 999 })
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

  test('a turn saved while it was answered is replaced, not added again, whoever saved since', async () => {
    const backend = createMemoryBackend()
    const a = new PortChatHistory(backend)
    const b = new PortChatHistory(backend)
    const q = msg(0, { content: 'q' })
    const half = msg(1, { content: 'half', pending: true })
    const first = await a.save(record([q, half]), undefined)
    const drafts = new Map(first.record.messages.map((m) => [m.id, m.id]))
    const theirs = (await b.get('chat'))!
    const later = [msg(2, { content: 'their q' }), msg(3, { content: 'their a' })]
    await b.save(record([...theirs.messages, ...later], { updatedAt: 1001 }), baseOf(theirs))
    // As the hook saves it: nothing of it is `known`, the mark is of the unfinished write.
    const base = { known: new Set<ChatMessage>(), updatedAt: 1000, mark: first.mark, drafts }
    const whole = { ...half, content: 'whole', pending: false }
    const out = await a.save(record([q, whole], { updatedAt: 1002 }), base)
    assert.equal(out.merged, true)
    assert.deepEqual(said(await b.get('chat')), ['q', 'whole', 'their q', 'their a'])
  })

  test('a turn saved while it was answered and then whole, nobody else writing, is no merge', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const q = msg(0, { content: 'q', runId: 'r1' })
    const half = msg(1, { content: 'half', pending: true, runId: 'r1' })
    const first = await store.save(record([q, half]), undefined)
    const drafts = new Map(first.record.messages.map((m) => [m.id, m.id]))
    // With no mark: the store's time says nobody wrote since.
    const base = { known: new Set<ChatMessage>(), updatedAt: first.record.updatedAt, drafts }
    const whole = { ...half, content: 'whole', pending: false }
    const out = await store.save(record([q, whole], { updatedAt: 1002 }), base)
    assert.equal(out.merged, false)
    assert.deepEqual(said(await store.get('chat')), ['q', 'whole'])
  })

  test('a turn saved while it was answered, with no mark left: another window’s turn stays', async () => {
    const memory = createMemoryBackend()
    const a = new PortChatHistory(memory)
    const b = new PortChatHistory(memory)
    const q = msg(0, { content: 'q', runId: 'r1' })
    const half = msg(1, { content: 'half', pending: true, runId: 'r1' })
    const first = await a.save(record([q, half]), undefined)
    const drafts = new Map(first.record.messages.map((m) => [m.id, m.id]))
    const theirs = (await b.get('chat'))!
    const later = [msg(2, { content: 'their q' }), msg(3, { content: 'their a' })]
    await b.save(record([...theirs.messages, ...later], { updatedAt: 1001 }), baseOf(theirs))
    // This window's write after theirs was a merge: it has no mark, and the time of before.
    const base = { known: new Set<ChatMessage>(), updatedAt: 1000, drafts }
    const whole = { ...half, content: 'whole', pending: false }
    const out = await a.save(record([q, whole], { updatedAt: 1002 }), base)
    assert.equal(out.merged, true)
    assert.deepEqual(said(await b.get('chat')), ['q', 'whole', 'their q', 'their a'])
  })

  test('what is stored of a followed run stays when this window writes a turn', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    const q = msg(0, { content: 'q', runId: 'r1' })
    const half = msg(1, { content: 'half', pending: true, runId: 'r1' })
    await store.save(record([q, half]), undefined)
    const read = (await store.get('chat'))!
    // The run followed: its turn took the place of the copy read; then this window's own turn.
    const view = record(
      [
        { ...q, id: 'msg-2', remote: true },
        { ...half, id: 'msg-3', remote: true },
        msg(4, { content: 'q2', runId: 'r2' }),
        msg(5, { content: 'a2', runId: 'r2' }),
      ],
      { updatedAt: 1001 },
    )
    await store.save(view, baseOf(read))
    assert.deepEqual(said(await store.get('chat')), ['q', 'half', 'q2', 'a2'])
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

  test('a list counts no messages of a backend whose headers say how many there are', async () => {
    const backend = between(createMemoryBackend())
    const store = new PortChatHistory(backend)
    await store.save(record(many(1001)), undefined)
    await backend.call('messages.put', {
      chatId: 'chat',
      msgId: 'theirs',
      ord: 2000,
      json: msg(2, { id: 'theirs' }),
      contentAt: 2000,
    })
    backend.calls.length = 0
    assert.equal((await store.list())[0]!.messageCount, 1002)
    assert.deepEqual(backend.calls, ['chats.list'])
  })

  test('a list after a save reads no messages; a change made elsewhere is counted once', async () => {
    // A backend may leave the count out of a header.
    const backend = between(uncounted(createMemoryBackend()))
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
    // An id the contract does not take is stored under its encoding and read back as it was.
    const ids = [
      generatedMessageId('chat', 0),
      '',
      '',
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
    const kept = (await rows()) as { items: { msgId: string }[] }
    assert.equal(new Set(kept.items.map((r) => r.msgId)).size, all.length)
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

  for (const marks of [true, false]) {
    test(`two saves made without waiting, on the one base, keep each message once (marks: ${marks})`, async () => {
      const store = new PortChatHistory(createMemoryBackend())
      await store.save(record([msg(0)]), undefined)
      const read = (await store.get('chat'))!
      const base = { ...baseOf(read), ...(marks ? {} : { mark: undefined }) }
      const next = [...read.messages, msg(1)]
      const [first, second] = await Promise.all([
        store.save(record(next, { updatedAt: 1001 }), base),
        store.save(record([...next, msg(2)], { updatedAt: 1002 }), base),
      ])
      assert.deepEqual([first.merged, second.merged], [false, false])
      assert.deepEqual(said(await store.get('chat')), ['message 0', 'message 1', 'message 2'])
    })
  }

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
    // A message whose id the contract refuses is stored under its encoding, and read as it was.
    await store.save(record([msg(0, { id: '' })]), undefined)
    const odd = (await store.get('chat'))!
    assert.equal(odd.messages[0]!.id, '')
    assert.ok(await backend.call('messages.get', { chatId: 'chat', msgId: '%' }))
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

describe('PortChatHistory: what a write tells the other tabs', () => {
  test('a save of an answer still written is a draft, on every way of writing it', async (t) => {
    // Two "tabs" in one process: the core's test seam names the tab a caller is in.
    const tabs = new AsyncLocalStorage<string>()
    const seam = Symbol.for('@dudko.dev/agent-web:tab-test')
    ;(globalThis as Record<symbol, unknown>)[seam] = () => tabs.getStore()
    t.after(() => delete (globalThis as Record<symbol, unknown>)[seam])
    const dbName = `drafts-${process.pid}`
    const heard: StorageChange[] = []
    const off = tabs.run('B', () => onStorageChange(dbName, (c) => heard.push(c)))
    t.after(off)
    for (const way of ['patchChat', 'saveChat'] as const) {
      const memory = createMemoryBackend()
      const backend = way === 'patchChat' ? memory : without(memory, 'not implemented')
      const store = tabs.run('A', () => new PortChatHistory(backend, { dbName }))
      const told = async (write: () => Promise<unknown>) => {
        const before = heard.length
        await tabs.run('A', write)
        while (heard.length === before) await new Promise((done) => setTimeout(done, 5))
        return heard.slice(before).map((c) => [c.kind, c.namespace, c.key])
      }
      const draft = [['host', CHAT_DRAFT_NOTICE, 'chat']]
      const whole = [['chats', undefined, 'chat']]
      const half = msg(1, { pending: true })
      assert.deepEqual(await told(() => store.save(record([msg(0), half]), undefined)), draft)
      let base = baseOf((await store.get('chat'))!)
      const more = { ...half, content: 'more of it' }
      const next = () => store.save(record([...base.known, more]), base)
      assert.deepEqual(await told(next), draft, way)
      base = baseOf((await store.get('chat'))!)
      const done = { ...more, pending: false }
      assert.deepEqual(await told(() => store.save(record([msg(0), done]), base)), whole, way)
      // The chat another window wrote since this one's drafts were saved: the whole is merged.
      const mine = { ...msg(3), pending: true }
      await told(() => store.save(record([msg(0), done, msg(2), mine]), undefined))
      const stored = (await store.get('chat'))!
      const drafts = {
        ...baseOf(stored),
        updatedAt: 0,
        mark: undefined,
        drafts: new Map([['x', 'msg-3']]),
      }
      assert.deepEqual(
        await told(() => store.save(record([{ ...mine, id: 'x' }]), drafts)),
        draft,
        way,
      )
      await told(() => store.delete('chat'))
    }
  })
})

/** The ids and texts a chat holds, whoever saved them. */
const held = async (backend: PortBackend) => said(await new PortChatHistory(backend).get('chat'))
/** A window that read the chat: what it shows and the base it saves from. */
const windowOn = async (store: PortChatHistory, marks = true) => {
  const read = (await store.get('chat'))!
  const base = baseOf(read)
  return { messages: read.messages, base: marks ? base : { ...base, mark: undefined } }
}
const lost = () => Object.assign(new Error('the answer was lost'), { code: 'internal' })

/** A backend that commits the next call of `op` and loses its answer, or fails before it. */
const lossy = (backend: PortBackend) => {
  const calls: string[] = []
  const self = {
    calls,
    lose: undefined as 'after' | 'before' | undefined,
    async call(op: string, args: Record<string, unknown>) {
      calls.push(op)
      const fail = /^messages\.(saveChat|patchChat)$/.test(op) ? self.lose : undefined
      if (fail) self.lose = undefined
      if (fail === 'before') throw lost()
      const out = await backend.call(op, args)
      if (fail) throw lost()
      return out
    },
  }
  return self
}

/** A backend with no `messages.patchChat`, saying so as `way` says it. */
const without = (backend: PortBackend, way: string): PortBackend => ({
  call: (op, args) =>
    op === 'messages.patchChat'
      ? Promise.reject(Object.assign(new Error(`${way}: ${op}`), { code: 'invalid_argument' }))
      : backend.call(op, args),
})

describe('PortChatHistory: a turn by what changed', () => {
  test('a further turn sends what is new and the last few, not the chat', async () => {
    const sent: { op: string; args: Record<string, any> }[] = []
    const memory = createMemoryBackend()
    const store = new PortChatHistory({
      call: (op, args) => {
        sent.push({ op, args })
        return memory.call(op, args)
      },
    })
    await store.save(record(many(500)), undefined)
    const view = await windowOn(store)
    sent.length = 0
    const next = [...view.messages, msg(500), msg(501)]
    next[3] = { ...next[3]!, content: 'edited' }
    next.splice(7, 1)
    const out = await store.save(record(next, { updatedAt: 1001 }), view.base)
    assert.deepEqual(
      sent.map((c) => c.op),
      ['messages.patchChat'],
    )
    assert.deepEqual(
      sent[0]!.args.put.map((p: any) => [p.json.id, p.after]),
      [
        ['msg-3', 'msg-2'],
        ['msg-498', 'msg-497'],
        ['msg-499', 'msg-498'],
        ['msg-500', 'msg-499'],
        ['msg-501', 'msg-500'],
      ],
    )
    assert.deepEqual(sent[0]!.args.remove, ['msg-7'])
    assert.deepEqual(out.merged, false)
    assert.equal(out.record.messages.length, 501)
    assert.deepEqual(await held(memory), said(record(next)))
  })

  test('a field written in place, and a message still being written, are sent', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    const messages = many(20)
    messages[2] = msg(2, { pending: true })
    await store.save(record(messages), undefined)
    // Against the rule of a new object for every change: caught by the fields all the same.
    messages[5]!.content = 'written in place'
    const view = await windowOn(store)
    view.messages[6]!.content = 'read, then written in place'
    await store.save(record(view.messages, { updatedAt: 1001 }), view.base)
    const now = (await held(memory))!
    assert.equal(now[6], 'read, then written in place')
  })

  test('messages put in another order are saved in that order: a patch cannot say a move', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    await store.save(record(many(10)), undefined)
    const view = await windowOn(store)
    const moved = [...view.messages]
    ;[moved[1], moved[2]] = [moved[2]!, moved[1]!]
    await store.save(record(moved, { updatedAt: 1001 }), view.base)
    assert.deepEqual(await held(memory), said(record(moved)))
  })

  test('a chat saved since is saved whole, and merged', async () => {
    const memory = createMemoryBackend()
    const backend = between(memory)
    const store = new PortChatHistory(backend)
    await store.save(record(many(2)), undefined)
    const a = await windowOn(store)
    // Another tab: its own store over the same database.
    const other = new PortChatHistory({ call: (op, args) => memory.call(op, args) })
    const b = await windowOn(other)
    await other.save(record([...b.messages, msg(2)], { updatedAt: 1001 }), b.base)
    backend.calls.length = 0
    const out = await store.save(record([...a.messages, msg(3)], { updatedAt: 1002 }), a.base)
    assert.equal(out.merged, true)
    assert.deepEqual(backend.calls, ['messages.patchChat', 'messages.saveChat'])
    assert.deepEqual(await held(memory), ['message 0', 'message 1', 'message 2', 'message 3'])
  })

  test('a backend without the patch is asked once; any other refusal reaches the caller', async () => {
    const memory = createMemoryBackend()
    let answer = 'not implemented: messages.patchChat'
    const calls: string[] = []
    const backend: PortBackend = {
      call: (op, args) => {
        calls.push(op)
        if (op !== 'messages.patchChat') return memory.call(op, args)
        return Promise.reject(Object.assign(new Error(answer), { code: 'invalid_argument' }))
      },
    }
    const store = new PortChatHistory(backend)
    await store.save(record(many(2)), undefined)
    let view = await windowOn(store)
    calls.length = 0
    for (let n = 2; n < 4; n += 1) {
      const out = await store.save(
        record([...view.messages, msg(n)], { updatedAt: 1000 + n }),
        view.base,
      )
      view = { messages: out.record.messages, base: { ...baseOf(out.record), mark: out.mark } }
    }
    assert.deepEqual(calls, ['messages.patchChat', 'messages.saveChat', 'messages.saveChat'])
    assert.equal((await held(memory))!.length, 4)

    // Another store's backend object, so nothing is remembered of this one.
    answer = 'remove: not an array'
    const second = new PortChatHistory({ call: (op, args) => backend.call(op, args) })
    const window = await windowOn(second)
    calls.length = 0
    await assert.rejects(
      second.save(record([...window.messages, msg(4)], { updatedAt: 1004 }), window.base),
      /remove: not an array/,
    )
    assert.deepEqual(calls, ['messages.patchChat'])
    assert.equal((await held(memory))!.length, 4)
  })

  for (const [when, marks] of [
    ['after', true],
    ['before', true],
    ['after', false],
    ['before', false],
  ] as const) {
    const committed = `${when === 'after' ? 'was written' : 'never was'}, marks: ${marks}`

    test(`a turn whose answer did not come and that ${committed} is saved once`, async () => {
      const memory = createMemoryBackend()
      const backend = lossy(memory)
      const store = new PortChatHistory(backend)
      await store.save(record(many(2)), undefined)
      const view = await windowOn(store, marks)
      backend.lose = when
      const turn = [...view.messages, msg(2), msg(3)]
      await assert.rejects(store.save(record(turn, { updatedAt: 1001 }), view.base), /lost/)
      // The window goes on, on the same base.
      const out = await store.save(record([...turn, msg(4)], { updatedAt: 1002 }), view.base)
      assert.equal(out.merged, false)
      assert.deepEqual(await held(memory), said(record([...turn, msg(4)])))
    })

    test(`an answer lost and then taken back, on a save that ${committed}`, async () => {
      const memory = createMemoryBackend()
      const backend = lossy(memory)
      const store = new PortChatHistory(backend)
      await store.save(record(many(2)), undefined)
      const view = await windowOn(store, marks)
      backend.lose = when
      await assert.rejects(
        store.save(record([...view.messages, msg(2), msg(3)], { updatedAt: 1001 }), view.base),
        /lost/,
      )
      // The answer is made again: the last message is another one.
      const again = [...view.messages, msg(2), msg(3, { content: 'again', startedAt: 500 })]
      await store.save(record(again, { updatedAt: 1002 }), view.base)
      assert.deepEqual(await held(memory), ['message 0', 'message 1', 'message 2', 'again'])
    })

    test(`another tab writes between a lost answer (${committed}) and the next save`, async () => {
      const memory = createMemoryBackend()
      const backend = lossy(memory)
      const store = new PortChatHistory(backend)
      await store.save(record(many(2)), undefined)
      const view = await windowOn(store, marks)
      backend.lose = when
      const turn = [...view.messages, msg(2), msg(3)]
      await assert.rejects(store.save(record(turn, { updatedAt: 1001 }), view.base), /lost/)
      const other = new PortChatHistory({ call: (op, args) => memory.call(op, args) })
      const theirs = await windowOn(other, marks)
      await other.save(
        record([...theirs.messages, msg(9, { startedAt: 900 })], { updatedAt: 1002 }),
        theirs.base,
      )
      const out = await store.save(record([...turn, msg(4)], { updatedAt: 1003 }), view.base)
      assert.equal(out.merged, true)
      assert.deepEqual([...(await held(memory))!].sort(), [
        'message 0',
        'message 1',
        'message 2',
        'message 3',
        'message 4',
        'message 9',
      ])
    })

    test(`two saves not waited for, the first one's answer lost and it ${committed}`, async () => {
      const memory = createMemoryBackend()
      const backend = lossy(memory)
      const store = new PortChatHistory(backend)
      await store.save(record(many(2)), undefined)
      const view = await windowOn(store, marks)
      backend.lose = when
      const turn = [...view.messages, msg(2)]
      const more = [...turn, msg(3)]
      const first = store.save(record(turn, { updatedAt: 1001 }), view.base)
      const second = store.save(record(more, { updatedAt: 1002 }), view.base)
      await assert.rejects(first, /lost/)
      await second
      assert.deepEqual(await held(memory), said(record(more)))
    })

    test(`a first save whose answer did not come and that ${committed} is saved once`, async () => {
      const memory = createMemoryBackend()
      const backend = lossy(memory)
      const store = new PortChatHistory(backend)
      const first = [msg(0), msg(1)]
      backend.lose = when
      await assert.rejects(store.save(record(first), undefined), /lost/)
      await store.save(record([...first, msg(2)], { updatedAt: 1001 }), undefined)
      assert.deepEqual(await held(memory), ['message 0', 'message 1', 'message 2'])
    })
  }

  test('a list right after a turn says what a fresh count says, with no count in the headers', async () => {
    const memory = createMemoryBackend()
    const backend = uncounted(memory)
    const calls: string[] = []
    const store = new PortChatHistory({
      call: (op, args) => {
        calls.push(op)
        return backend.call(op, args)
      },
    })
    await store.save(record(many(12)), undefined)
    const view = await windowOn(store)
    // Three go, one comes, and one of another window that is not stored.
    const next = [...view.messages, msg(12), msg(13, { remote: true })]
    next.splice(2, 3)
    calls.length = 0
    await store.save(record(next, { updatedAt: 1001 }), view.base)
    const listed = (await store.list())[0]!.messageCount
    // The store's own number: nothing was read for it.
    assert.deepEqual(calls, ['messages.patchChat', 'chats.list'])
    const fresh = await new PortChatHistory(uncounted(memory)).list()
    assert.deepEqual([listed, fresh[0]!.messageCount], [10, 10])
  })

  test('a list says as many messages as a read gives: after a merge, after another tab trims', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    const other = new PortChatHistory({ call: (op, args) => memory.call(op, args) })
    const counts = async () => [
      (await store.list())[0]!.messageCount,
      (await store.get('chat'))!.messages.length,
    ]
    await store.save(record(many(3)), undefined)
    const a = await windowOn(store)
    const b = await windowOn(other)
    await other.save(record([...b.messages, msg(3)], { updatedAt: 1001 }), b.base)
    assert.deepEqual(await counts(), [4, 4])
    const out = await store.save(record([...a.messages, msg(4)], { updatedAt: 1002 }), a.base)
    assert.equal(out.merged, true)
    assert.deepEqual(await counts(), [5, 5])
    const c = await windowOn(other)
    await other.save(record(c.messages.slice(0, 2), { updatedAt: 1003 }), c.base)
    assert.deepEqual(await counts(), [2, 2])
  })

  test('a turn that says what one already stored says is not taken for it', async () => {
    const memory = createMemoryBackend()
    const backend = lossy(memory)
    const store = new PortChatHistory(backend)
    const twin = { content: 'yes', role: 'user' as const, startedAt: 100 }
    await store.save(record([msg(0, twin)]), undefined)
    const view = await windowOn(store)
    backend.lose = 'before'
    const turn = [...view.messages, msg(1, twin)]
    await assert.rejects(store.save(record(turn, { updatedAt: 1001 }), view.base), /lost/)
    await store.save(record(turn, { updatedAt: 1002 }), view.base)
    assert.deepEqual(await held(memory), ['yes', 'yes'])
  })

  for (const [patchless, marks] of [
    [false, true],
    [false, false],
    [true, true],
    [true, false],
  ] as const) {
    test(`two views of one page that share messages lose no turn (patch: ${!patchless}, marks: ${marks})`, async () => {
      const memory = createMemoryBackend()
      const store = new PortChatHistory(patchless ? without(memory, 'not implemented') : memory)
      await store.save(record(many(2)), undefined)
      const a = await windowOn(store)
      // The second view shows the very objects of the first, under a base of its own.
      const b = {
        messages: a.messages,
        base: {
          known: new Set(a.base.known),
          updatedAt: a.base.updatedAt,
          mark: marks ? a.base.mark : undefined,
        },
      }
      const fromA = msg(2, { content: 'from A', startedAt: 300 })
      const base = marks ? a.base : { ...a.base, mark: undefined }
      await store.save(record([...a.messages, fromA], { updatedAt: 1001 }), base)
      const fromB = msg(2, { content: 'from B', startedAt: 400 })
      const out = await store.save(record([...b.messages, fromB], { updatedAt: 1002 }), b.base)
      assert.equal(out.merged, true)
      assert.deepEqual(await held(memory), ['message 0', 'message 1', 'from A', 'from B'])
    })
  }

  // The mark is what tells two such views apart when the clock cannot.
  test('views that share messages and save within one millisecond lose no turn, by their marks', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    await store.save(record(many(2)), undefined)
    const a = await windowOn(store)
    const b = { messages: a.messages, base: { ...a.base, known: new Set(a.base.known) } }
    await store.save(record([...a.messages, msg(2, { content: 'from A' })]), a.base)
    const out = await store.save(record([...b.messages, msg(2, { content: 'from B' })]), b.base)
    assert.equal(out.merged, true)
    assert.deepEqual([...(await held(memory))!].sort(), [
      'from A',
      'from B',
      'message 0',
      'message 1',
    ])
  })

  // A change of the usage alone leaves the chat's time and its message objects as they were.
  for (const [patchless, marks] of [
    [false, true],
    [false, false],
    [true, true],
    [true, false],
  ] as const) {
    test(`a turn finished or regenerated after a save that moved no time (patch: ${!patchless}, marks: ${marks})`, async () => {
      const usage = { inputTokens: 5, outputTokens: 1, totalTokens: 6 }
      for (const times of [
        [300, 250, 260],
        [300, 300, 300],
        [300, 301, 302],
      ]) {
        for (const again of [false, true]) {
          const memory = createMemoryBackend()
          const store = new PortChatHistory(patchless ? without(memory, 'not implemented') : memory)
          let base: ChatBase | undefined
          const save = async (
            messages: ChatMessage[],
            updatedAt: number,
            totalUsage?: ChatRecord['totalUsage'],
          ) => {
            const view = record(messages, { updatedAt, ...(totalUsage ? { totalUsage } : {}) })
            const out = await store.save(view, base)
            assert.equal(out.merged, false, `${times} ${again}`)
            base = {
              known: new Set(messages),
              updatedAt: out.record.updatedAt,
              mark: marks ? out.mark : undefined,
            }
          }
          const answer = msg(1, { content: '', pending: true })
          const shown = [msg(0), answer]
          await save(shown, times[0]!)
          await save(shown, times[1]!, usage)
          const last = again
            ? msg(3, { content: 'again' })
            : { ...answer, content: 'answer', pending: false }
          await save([shown[0]!, last], times[2]!, usage)
          const expected = ['message 0', again ? 'again' : 'answer']
          assert.deepEqual(await held(memory), expected, `${times} ${again}`)
        }
      }
    })
  }

  test('a mark this store never handed out, or one of another chat, is no mark', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    await store.save(record(many(3)), undefined)
    const view = await windowOn(store)
    await new PortChatHistory({ call: (op, args) => memory.call(op, args) }).save(
      record([...view.messages, msg(3, { content: 'theirs' })]),
      undefined,
    )
    // Handed out after that save: taken for this chat's, it would say the view had seen it.
    const other = await store.save(record(many(2), { id: 'other' }), undefined)
    for (const mark of ['never handed out', other.mark]) {
      const out = await store.save(record(view.messages.slice(0, 2)), { ...view.base, mark })
      // The view saw no more than its messages say: nothing is taken for removed.
      assert.equal(out.merged, true)
      assert.equal((await held(memory))!.includes('theirs'), true)
    }
  })

  test('a copy of a record saved with no mark, where no message is known: the time decides', async () => {
    for (const theirs of [false, true]) {
      const memory = createMemoryBackend()
      const store = new PortChatHistory(memory)
      await store.save(record(many(3)), undefined)
      const read = (await store.get('chat'))!
      const copy = structuredClone(read)
      if (theirs) {
        await new PortChatHistory({ call: (op, args) => memory.call(op, args) }).save(
          record([...read.messages, msg(3, { content: 'theirs' })], { updatedAt: 1001 }),
          { ...baseOf(read), mark: undefined },
        )
      }
      const out = await store.save(
        record([copy.messages[0]!, { ...copy.messages[2]!, content: 'edit' }], { updatedAt: 1002 }),
        { known: new Set(copy.messages), updatedAt: copy.updatedAt },
      )
      assert.equal(out.merged, theirs)
      const stored = (await held(memory))!
      assert.equal(stored.includes('theirs'), theirs)
      if (!theirs) assert.deepEqual(stored, ['message 0', 'edit'])
    }
  })

  test('the mark on a record read is not enumerable, and can be written over', async () => {
    const store = new PortChatHistory(createMemoryBackend())
    await store.save(record(many(1)), undefined)
    const read = (await store.get('chat'))!
    assert.equal(typeof read.mark, 'string')
    assert.equal(Object.keys(read).includes('mark'), false)
    Object.assign(read, { mark: 'mine' })
    assert.equal(read.mark, 'mine')
    delete read.mark
    assert.equal(read.mark, undefined)
  })

  test('two views that share one base lose no turn', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    await store.save(record(many(2)), undefined)
    const view = await windowOn(store)
    const save = (content: string, startedAt: number) =>
      store.save(record([...view.messages, msg(2, { content, startedAt })]), view.base)
    await save('from A', 300)
    assert.equal((await save('from B', 400)).merged, true)
    assert.deepEqual(await held(memory), ['message 0', 'message 1', 'from A', 'from B'])
  })

  test('two views that share one base and have no mark lose no turn', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    await store.save(record(many(2)), undefined)
    const read = (await store.get('chat'))!
    const base = { ...baseOf(read), mark: undefined }
    for (const [i, content] of ['from A', 'from B', 'from C'].entries()) {
      const turn = msg(2, { content, startedAt: 300 + i * 100 })
      await store.save(record([...read.messages, turn], { updatedAt: 1001 + i }), base)
    }
    assert.deepEqual(await held(memory), ['message 0', 'message 1', 'from A', 'from B', 'from C'])
  })

  // The other view's save writes over the counters of the messages both show.
  test('a base used again after a view that shares its messages saved: the turn is kept', async () => {
    for (const patchless of [false, true]) {
      const memory = createMemoryBackend()
      const store = new PortChatHistory(patchless ? without(memory, 'not implemented') : memory)
      await store.save(record(many(1)), undefined)
      const read = (await store.get('chat'))!
      const one: ChatBase = { known: new Set(read.messages), updatedAt: read.updatedAt }
      const two: ChatBase = { ...one }
      const save = (base: ChatBase, ...turn: ChatMessage[]) =>
        store.save(record([...read.messages, ...turn]), base)
      await save(two)
      await save(one, msg(1, { content: 'of one' }))
      const out = await save(two, msg(2, { content: 'of two' }))
      assert.equal(out.merged, true)
      assert.deepEqual(await held(memory), ['message 0', 'of one', 'of two'])
    }
  })

  test('the marks of the views used last are kept, and of the chats used last', async () => {
    const sent: string[] = []
    const memory = createMemoryBackend()
    const store = new PortChatHistory({
      call: (op, args) => {
        sent.push(op)
        return memory.call(op, args)
      },
    })
    await store.save(record(many(2)), undefined)
    // From a base of its own each time, so that only the mark says what the view saw.
    const patches = async (view: Awaited<ReturnType<typeof windowOn>>) => {
      sent.length = 0
      await store.save(record(view.messages, { updatedAt: 1001 }), { ...view.base })
      return sent.includes('messages.patchChat')
    }
    const first = await windowOn(store)
    const second = await windowOn(store)
    for (let n = 0; n < 6; n += 1) await windowOn(store)
    // Eight are kept. `first` is used again, and the mark its save hands out puts out the one
    // longest unused: `second`'s.
    assert.equal(await patches(first), true)
    assert.equal(await patches(second), false)
    assert.equal(await patches(first), true)
    const last = await windowOn(store)
    for (let n = 0; n < 8; n += 1) {
      await store.save(record(many(1), { id: `chat-${n}` }), undefined)
    }
    assert.equal(await patches(last), false)
  })

  test('each operation a backend can be without is known by every way of saying so', () => {
    const refusal = (message: string, code = 'invalid_argument') =>
      Object.assign(new Error(message), { code })
    const op = 'messages.patchChat'
    assert.equal(unknownOp(refusal(`not implemented: ${op}`), op), true)
    assert.equal(unknownOp(refusal(`no such operation: ${op}`), op), true)
    assert.equal(unknownOp(refusal(`no such operation: ${op}`, 'internal'), op), false)
    assert.equal(unknownOp(refusal('no such operation: messages.other'), op), false)
    assert.equal(unknownOp(refusal('remove: not an array'), op), false)
    assert.equal(unknownOp(undefined, op), false)
  })

  test('the refusal the reference backend makes of a name it does not have is one of them', async () => {
    const op = 'messages.noSuchThing'
    const refused = await createMemoryBackend()
      .call(op, {})
      .then(
        () => assert.fail('taken'),
        (e) => e,
      )
    assert.equal(unknownOp(refused, op), true, String(refused))
  })

  for (const way of ['not implemented', 'no such operation'] as const) {
    test(`a backend without the patch ("${way}") saves every turn whole`, async () => {
      const memory = createMemoryBackend()
      const store = new PortChatHistory(without(memory, way))
      await store.save(record(many(2)), undefined)
      const view = await windowOn(store)
      await store.save(record([...view.messages, msg(2)], { updatedAt: 1001 }), view.base)
      assert.deepEqual(await held(memory), ['message 0', 'message 1', 'message 2'])
    })
  }

  test('a valid id is not renamed for one that had to be encoded, and both come back', async () => {
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    const ids = ['%', '', 'a\u0001', 'a%01', 'x', 'x~2', 'x']
    await store.save(record(ids.map((id, i) => msg(i, { id }))), undefined)
    const back = ['%', '', 'a\u0001', 'a%01', 'x', 'x~2', 'x~3']
    const view = await windowOn(store)
    assert.deepEqual(
      view.messages.map((m) => m.id),
      back,
    )
    await store.save(record([...view.messages, msg(7)], { updatedAt: 1001 }), view.base)
    assert.deepEqual(
      (await store.get('chat'))!.messages.map((m) => m.id),
      [...back, 'msg-7'],
    )
  })

  test('a message without an id is numbered by its place in the whole list, as the move does', async () => {
    const { generatedMessageId } = await import('@dudko.dev/agent-store-indexeddb')
    const memory = createMemoryBackend()
    const store = new PortChatHistory(memory)
    const none = { id: undefined as never }
    await store.save(
      record([msg(0, { remote: true }), msg(1, none), msg(2, { remote: true }), msg(3, none)]),
      undefined,
    )
    assert.deepEqual(
      (await store.get('chat'))!.messages.map((m) => m.id),
      [generatedMessageId('chat', 1), generatedMessageId('chat', 3)],
    )
  })
})

describe('PortChatHistory: a turn saved while it was answered', () => {
  // What `useChatHistory` writes of an answer that is not over, and reads back (`asLoaded`).
  const half = msg(1, {
    pending: true,
    content: '',
    runId: 'r1',
    queued: [{ id: 'msg-9', text: 'and this too' }],
    approvals: [{ id: 'a1', name: 'write', input: { n: 1 }, readOnly: false, status: 'pending' }],
  })
  const read = msg(1, {
    pending: false,
    content: '',
    runId: 'r1',
    interrupted: true,
    queued: half.queued,
    approvals: [{ ...half.approvals![0]!, status: 'denied', automatic: true, unanswered: true }],
    steps: [
      {
        id: 's1',
        index: 1,
        total: 1,
        step: { id: 's1', description: 'do it' },
        text: '',
        reasoning: '',
        status: 'done',
        blocked: true,
        toolCalls: [{ name: 'write', input: {}, status: 'done', ok: false, unfinished: true }],
      },
    ],
  })

  test('every field of it is read back as written, by every way of writing', async () => {
    for (const way of ['patchChat', 'saveChat'] as const) {
      const memory = createMemoryBackend()
      const backend = way === 'patchChat' ? memory : without(memory, 'not implemented')
      const store = new PortChatHistory(backend)
      const user = msg(0)
      await store.save(record([user, half]), undefined)
      const stored = (await store.get('chat'))!
      assert.deepEqual(stored.messages, [user, half], way)
      await store.save(record([...stored.messages.slice(0, 1), read]), baseOf(stored))
      assert.deepEqual((await store.get('chat'))!.messages, [user, read], way)
    }
  })
})
