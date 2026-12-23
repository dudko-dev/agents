import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentEvent, IUsage } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  asLoaded,
  createInitialAgentState,
  mergeChatRecord,
  type AgentUiState,
  type ChatMessage,
  type ChatRecord,
} from '../dist/index.js'

// A chat is saved while its answer is still written: what a reload shows of such a turn, how the
// run's own events take the place of a copy read back, and how a save puts this tab's finished
// turn where the unfinished one was stored.

const usage = (n: number): IUsage => ({
  inputTokens: n,
  outputTokens: 0,
  totalTokens: n,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
})

const msg = (
  id: string,
  role: 'user' | 'assistant',
  content: string,
  more: Partial<ChatMessage> = {},
): ChatMessage => ({ id, role, content, pending: false, ...more })

const record = (messages: ChatMessage[], updatedAt: number, total = 0): ChatRecord => ({
  id: 'c',
  title: 't',
  createdAt: 1,
  updatedAt,
  messages,
  totalUsage: usage(total),
})

const contents = (r: ChatRecord) => r.messages.map((m) => m.content)

test('drafts: an answer read back while unfinished is interrupted, and nothing of it goes on', () => {
  const saved = msg('msg-1', 'assistant', 'half', {
    pending: true,
    steps: [
      { id: 's1', description: 'a', status: 'done', text: '', toolCalls: [] },
      { id: 's2', description: 'b', status: 'running', text: '', toolCalls: [] },
    ] as unknown as ChatMessage['steps'],
    subagents: [
      { id: 'h', status: 'running' },
      { id: 'i', status: 'done' },
    ] as unknown as ChatMessage['subagents'],
  })
  const read = asLoaded(saved)
  assert.equal(read.pending, false)
  assert.equal(read.interrupted, true)
  assert.equal(read.content, 'half')
  assert.deepEqual(
    read.steps?.map((s) => [s.status, s.blocked ?? false]),
    [
      ['done', false],
      ['done', true],
    ],
  )
  assert.deepEqual(
    read.subagents?.map((s) => s.status),
    ['stopped', 'done'],
  )
  // A finished message is the very object it was; a user message is never "interrupted".
  const done = msg('msg-2', 'assistant', 'whole')
  assert.equal(asLoaded(done), done)
  assert.equal(asLoaded(msg('msg-0', 'user', 'q', { pending: true })).interrupted, undefined)
  const loaded = agentStateReducer(createInitialAgentState(), {
    type: 'load',
    messages: [msg('msg-0', 'user', 'q'), saved],
  })
  assert.equal(loaded.messages[1].interrupted, true)
})

test('drafts: the turn is named when it is sent, and a run takes the place of its saved copy', () => {
  const sent = agentStateReducer(createInitialAgentState(), {
    type: 'submitted',
    goal: 'q',
    runId: 'r1',
  })
  assert.deepEqual(
    sent.messages.map((m) => m.runId),
    ['r1', 'r1'],
  )
  const start: AgentEvent = { type: 'run.start', goal: 'q', runId: 'r1', seq: 1, attempt: 1 }
  const own = agentStateReducer(sent, { type: 'event', event: start, at: 1 })
  assert.deepEqual(
    own.messages.map((m) => [m.id, m.runId]),
    sent.messages.map((m) => [m.id, 'r1']),
  )
  // A tab that read the unfinished turn from the saved chat, then hears the run itself.
  const read: AgentUiState = agentStateReducer(createInitialAgentState(), {
    type: 'load',
    messages: [
      msg('msg-0', 'user', 'earlier', { runId: 'r0' }),
      msg('msg-1', 'assistant', 'yes', { runId: 'r0' }),
      msg('msg-2', 'user', 'q', { runId: 'r1' }),
      msg('msg-3', 'assistant', '', { runId: 'r1', pending: true }),
      msg('msg-4', 'user', 'no run id'),
    ],
  })
  const followed = agentStateReducer(read, { type: 'event', event: start, at: 1, remote: true })
  assert.deepEqual(
    followed.messages.map((m) => [m.content, m.remote ?? false]),
    [
      ['earlier', false],
      ['yes', false],
      ['no run id', false],
      ['q', true],
      ['', true],
    ],
  )
  assert.equal(followed.messages.at(-1)?.pending, true)
})

test('drafts: what this tab saved unfinished is replaced where it lies, not added again', () => {
  const known = msg('msg-0', 'user', 'earlier')
  // Stored: the known message, this tab's unfinished turn (renumbered by a merge), then another
  // tab's turn written after it.
  const stored = record(
    [
      known,
      msg('msg-4', 'user', 'mine'),
      msg('msg-5', 'assistant', 'ha', { pending: true, usage: usage(3) }),
      msg('msg-6', 'user', 'theirs'),
      msg('msg-7', 'assistant', 'their answer', { usage: usage(10) }),
    ],
    20,
    13,
  )
  const view = record(
    [
      known,
      msg('msg-1', 'user', 'mine'),
      msg('msg-2', 'assistant', 'half done', { usage: usage(8) }),
    ],
    30,
    8,
  )
  const base = {
    known: new Set([known]),
    updatedAt: 10,
    drafts: new Map([
      ['msg-1', 'msg-4'],
      ['msg-2', 'msg-5'],
    ]),
  }
  const { record: out, merged } = mergeChatRecord(view, stored, base)
  assert.equal(merged, true)
  assert.deepEqual(contents(out), ['earlier', 'mine', 'half done', 'theirs', 'their answer'])
  assert.deepEqual(
    out.messages.map((m) => m.id),
    ['msg-0', 'msg-4', 'msg-5', 'msg-6', 'msg-7'],
  )
  // The draft's usage is counted once, as it is now.
  assert.equal(out.totalUsage.totalTokens, 13 - 3 + 8)

  // A message taken back before its run began: its stored copy goes too.
  const taken = mergeChatRecord(record([known], 30), stored, base)
  assert.deepEqual(contents(taken.record), ['earlier', 'theirs', 'their answer'])
  assert.equal(taken.record.totalUsage.totalTokens, 10)
})

test('drafts: a followed run keeps what is stored of its turn, however old the record is', () => {
  const known = msg('msg-0', 'user', 'first', { runId: 'r1' })
  const stored = record(
    [known, msg('msg-1', 'assistant', 'half', { runId: 'r1', pending: true })],
    5,
  )
  // The tab read that record, followed the run (the copy gave way to the followed turn), the other
  // tab closed, and this one wrote a turn of its own.
  const view = record(
    [
      msg('msg-2', 'user', 'first', { runId: 'r1', remote: true }),
      msg('msg-3', 'assistant', 'half', { runId: 'r1', remote: true }),
      msg('msg-4', 'user', 'second', { runId: 'r2' }),
      msg('msg-5', 'assistant', 'answer', { runId: 'r2' }),
    ],
    9,
  )
  const base = { known: new Set([known, stored.messages[1]]), updatedAt: 5 }
  const { record: out, merged } = mergeChatRecord(view, stored, base)
  assert.equal(merged, true)
  assert.deepEqual(contents(out), ['first', 'half', 'second', 'answer'])
  // The same view without the followed turn's run in the store: saved as shown.
  const other = record([msg('msg-0', 'user', 'x', { runId: 'r9' })], 5)
  assert.equal(mergeChatRecord(view, other, base).merged, false)
})

test('drafts: a turn stored already is replaced, not added again, whatever this tab remembers of it', () => {
  // A write that happened and was never answered: the base still says nothing of it.
  const known = msg('msg-0', 'user', 'before')
  const stored = record(
    [
      known,
      msg('msg-1', 'user', 'q', { runId: 'r' }),
      msg('msg-2', 'assistant', 'whole', { runId: 'r' }),
      msg('msg-3', 'user', 'theirs', { runId: 't' }),
    ],
    20,
  )
  const view = record(
    [
      known,
      msg('msg-7', 'user', 'q', { runId: 'r' }),
      msg('msg-8', 'assistant', 'whole', { runId: 'r' }),
    ],
    30,
  )
  const { record: out } = mergeChatRecord(view, stored, { known: new Set([known]), updatedAt: 10 })
  assert.deepEqual(contents(out), ['before', 'q', 'whole', 'theirs'])
})
