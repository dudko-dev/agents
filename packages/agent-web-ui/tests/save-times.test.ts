import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeChatRecord, type ChatMessage, type ChatRecord } from '../dist/index.js'

// `ChatBase.updatedAt` against a stored record's: how `mergeChatRecord` tells that a chat was
// written since a window last read or wrote it, and what time it writes.

const msg = (id: string, content: string): ChatMessage => ({
  id,
  role: 'user',
  content,
  pending: false,
})
const record = (updatedAt: number, ...messages: ChatMessage[]): ChatRecord => ({
  id: 'c',
  title: 'c',
  createdAt: 1,
  updatedAt,
  messages,
})
const first = msg('msg-0', 'hello')
const mine = msg('msg-1', 'mine')

test('save times: a record written over another says a later time than it, merged or not', () => {
  // The stored time lies ahead of this window's clock.
  const stored = record(10_000, first)
  const view = record(100, first, mine)
  const alone = mergeChatRecord(view, stored, { known: new Set([first]), updatedAt: 10_000 })
  assert.equal(alone.merged, false)
  assert.equal(alone.record.updatedAt, 10_001)
  const other = mergeChatRecord(view, stored, { known: new Set([first]), updatedAt: 9000 })
  assert.equal(other.merged, true)
  assert.equal(other.record.updatedAt, 10_001)
  // Never read here at all.
  assert.equal(mergeChatRecord(view, stored, undefined).record.updatedAt, 10_001)
  // A clock that is ahead writes its own time.
  assert.equal(mergeChatRecord(record(20_000, mine), stored, undefined).record.updatedAt, 20_000)
  // Nothing stored, or nothing to tell from: the view's.
  assert.equal(mergeChatRecord(view, undefined, undefined).record.updatedAt, 100)
  const untimed = record(Number.NaN, first)
  assert.equal(mergeChatRecord(view, untimed, undefined).record.updatedAt, 100)
})

test('save times: any other time than the one a window saw is a write since, an earlier one too', () => {
  const theirs = msg('msg-7', 'theirs')
  const view = record(2000, first, mine)
  const base = { known: new Set([first]), updatedAt: 1000 }
  for (const written of [999, 1001]) {
    const out = mergeChatRecord(view, record(written, first, theirs), base)
    assert.equal(out.merged, true, `stored at ${written}`)
    assert.deepEqual(
      out.record.messages.map((m) => m.content),
      ['hello', 'theirs', 'mine'],
    )
  }
  assert.equal(mergeChatRecord(view, record(1000, first), base).merged, false)
})
