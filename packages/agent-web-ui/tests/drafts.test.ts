import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentEvent, IUsage } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  asLoaded,
  createInitialAgentState,
  draftKey,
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

test('drafts: another message at a draft’s id is not that draft: a restored chat keeps it', () => {
  const known = msg('msg-0', 'user', 'earlier')
  // Restored from a newer copy: another turn at the very ids this window's drafts were stored at.
  const stored = record(
    [
      known,
      msg('msg-1', 'user', 'elsewhere', { runId: 'other', startedAt: 2000 }),
      msg('msg-2', 'assistant', 'its answer', { runId: 'other', startedAt: 2000 }),
    ],
    20,
  )
  const view = record(
    [
      known,
      msg('msg-1', 'user', 'mine', { runId: 'r', startedAt: 1000 }),
      msg('msg-2', 'assistant', 'half', { runId: 'r', startedAt: 1000 }),
    ],
    30,
  )
  const base = {
    known: new Set([known]),
    updatedAt: -1,
    drafts: new Map([
      ['msg-1', 'msg-1'],
      ['msg-2', 'msg-2'],
    ]),
    draftKeys: new Map([
      ['msg-1', draftKey(view.messages[1])],
      ['msg-2', draftKey(view.messages[2])],
    ]),
  }
  const { record: out } = mergeChatRecord(view, stored, base)
  assert.deepEqual(contents(out), ['earlier', 'mine', 'half', 'elsewhere', 'its answer'])
  assert.equal(new Set(out.messages.map((m) => m.id)).size, out.messages.length)
  // Taken back here: still not this window's to remove.
  assert.deepEqual(contents(mergeChatRecord(record([known], 30), stored, base).record), [
    'earlier',
    'elsewhere',
    'its answer',
  ])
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

const event = (s: AgentUiState, e: Record<string, unknown>) =>
  agentStateReducer(s, { type: 'event', event: e as unknown as AgentEvent, at: 1000 })
const step = { id: 's1', description: 'look' }
/** A run with its first step begun. */
const running = () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'q', runId: 'r1' })
  s = event(s, { type: 'step.start', step, index: 1, total: 2 })
  return s
}
const answerOf = (s: AgentUiState) => s.messages.at(-1)!
/** What a reload reads: the transcript as it was saved, through a store's JSON. */
const reload = (s: AgentUiState) =>
  agentStateReducer(createInitialAgentState(), {
    type: 'load',
    messages: JSON.parse(JSON.stringify(s.messages)) as ChatMessage[],
  })

test('drafts: what is said to a run is kept with its turn, and offered back when read again', () => {
  let s = running()
  s = event(s, { type: 'message.queued', id: 'msg-1', text: 'also this' })
  assert.deepEqual(answerOf(s).queued, [{ id: 'msg-1', text: 'also this' }])
  // The composer shows it while the run goes: the turn draws nothing more.
  assert.equal(answerOf(s).notes, undefined)
  const read = reload(s)
  assert.deepEqual(read.undelivered, ['also this'])
  assert.deepEqual(read.queued, [])
  // Sent again or discarded: no longer kept, so a second reload does not offer it.
  const dealt = agentStateReducer(read, { type: 'undelivered', texts: [], settle: true })
  assert.equal(answerOf(dealt).queued, undefined)
  assert.deepEqual(reload(dealt).undelivered, [])
  // Without `settle` - another chat's old run reporting its leftovers - nothing is dropped.
  const other = agentStateReducer(read, { type: 'undelivered', texts: [] })
  assert.equal(other.messages, read.messages)
})

test('drafts: a message that reached the model is a note, and no longer waiting', () => {
  let s = event(running(), { type: 'message.queued', id: 'msg-1', text: 'also this' })
  s = event(s, { type: 'message.delivered', id: 'msg-1', text: 'also this', at: 'round' })
  assert.equal(answerOf(s).queued, undefined)
  assert.equal('queued' in answerOf(s), false)
  assert.deepEqual(
    answerOf(s).notes?.map((n) => n.text),
    ['also this'],
  )
  assert.deepEqual(reload(s).undelivered, [])
})

test('drafts: leftovers of a stopped run stay with its turn; a later event drops none', () => {
  let s = event(running(), { type: 'message.queued', id: 'msg-1', text: 'left over' })
  s = event(s, { type: 'stopped' })
  s = agentStateReducer(s, { type: 'undelivered', texts: ['left over'] })
  assert.deepEqual(reload(s).undelivered, ['left over'])
  // Something the app does after the run (an MCP App's sampling) rewrites nothing.
  s = event(s, { type: 'usage', phase: 'app', usage: usage(1) })
  assert.deepEqual(
    answerOf(s).queued?.map((q) => q.text),
    ['left over'],
  )
  // Ignored, and another message sent instead: the old turn keeps it, and it is not offered again
  // under a later turn.
  let next = event(s, { type: 'run.start', goal: 'something else', runId: 'r2' })
  next = event(next, { type: 'final', text: 'done' })
  next = agentStateReducer(next, { type: 'undelivered', texts: [], settle: true })
  assert.deepEqual(
    next.messages[1].queued?.map((q) => q.text),
    ['left over'],
  )
  assert.deepEqual(reload(next).undelivered, [])
})

test('drafts: said as the run ends is kept too, and goes with the follow-up that takes it', () => {
  let s = event(running(), { type: 'final', text: 'done' })
  s = event(s, { type: 'message.queued', id: 'msg-1', text: 'too late' })
  assert.deepEqual(reload(s).undelivered, ['too late'])
  s = agentStateReducer(s, { type: 'undelivered', texts: [], settle: true })
  assert.equal(answerOf(s).queued, undefined)
})

test('drafts: a turn that waits for consent says what was asked; read again it was not answered', () => {
  let s = running()
  s = event(s, { type: 'step.tool-call', step, name: 'write', input: { path: '/a' } })
  s = event(s, {
    type: 'tool.approval-requested',
    id: 'a1',
    name: 'write',
    input: { path: '/a' },
    readOnly: false,
    step,
    skill: { server: 'srv', name: 'sk', description: 'd', body: 'THE SERVER TEXT' },
  })
  const kept = answerOf(s).approvals!
  assert.deepEqual(
    kept.map((a) => [a.name, a.status]),
    [['write', 'pending']],
  )
  // Who and what, never the server's text - and the same object until the request changes.
  assert.equal(JSON.stringify(s.messages).includes('THE SERVER TEXT'), false)
  const after = event(s, { type: 'step.text-delta', step, delta: 'x' })
  assert.equal(answerOf(after).approvals?.[0], kept[0])
  // The one asked in this tab still has the text to decide by.
  assert.equal(s.approvals[0].skill?.body, 'THE SERVER TEXT')

  const read = answerOf(reload(s))
  assert.equal(read.interrupted, true)
  assert.deepEqual(
    read.approvals?.map((a) => [a.status, a.unanswered, a.automatic]),
    [['denied', true, true]],
  )
  assert.deepEqual(
    read.steps?.[0].toolCalls.map((c) => [c.status, c.ok, c.unfinished]),
    [['done', false, true]],
  )
  assert.deepEqual([read.steps?.[0].status, read.steps?.[0].blocked], ['done', true])
})

test('drafts: a finished turn that left a call or a request open is settled too', () => {
  const left = msg('msg-1', 'assistant', 'stopped', {
    stopped: true,
    steps: [
      {
        id: 's1',
        status: 'done',
        toolCalls: [{ name: 't', input: {}, status: 'calling' }],
      },
    ] as unknown as ChatMessage['steps'],
    approvals: [
      { id: 'a', name: 't', input: {}, readOnly: false, status: 'pending' },
      { id: 'b', name: 't', input: {}, readOnly: false, status: 'approved' },
    ],
  })
  const read = asLoaded(left)
  assert.equal(read.interrupted, undefined)
  assert.equal(read.steps?.[0].toolCalls[0].unfinished, true)
  assert.equal(read.steps?.[0].status, 'done')
  assert.deepEqual(
    read.approvals?.map((a) => a.status),
    ['denied', 'approved'],
  )
  assert.equal(read.approvals?.[1], left.approvals![1])
  // Settled once: the next read changes nothing.
  assert.equal(asLoaded(read), read)
})

// The row of a call and the request to allow it are told apart, so a chat saved as the request came
// may or may not hold the row. Read again, both are the same turn.
const asks = (name: string, input: unknown, more: object = {}) =>
  ({
    type: 'tool.approval-requested',
    id: `ask-${name}-${JSON.stringify(input)}`,
    name,
    input,
    readOnly: false,
    step,
    ...more,
  }) as unknown as AgentEvent
const calls = (name: string, input: unknown) =>
  ({ type: 'step.tool-call', step, name, input }) as AgentEvent
const readBack = (...events: AgentEvent[]) => answerOf(reload(events.reduce(event, running())))
const rows = (m: ChatMessage) =>
  m.steps?.[0].toolCalls.map((c) => [c.name, c.input, c.unfinished ?? false])

test('drafts: a call that waits for consent had not begun: read again it has no row, whichever was told first', () => {
  const code = { code: '1 + 2' }
  for (const events of [
    [calls('run_js', code), asks('run_js', code)],
    [asks('run_js', code), calls('run_js', code)],
    [asks('run_js', code)],
  ]) {
    const read = readBack(...events)
    assert.deepEqual(rows(read), [])
    assert.deepEqual(
      read.approvals?.map((a) => [a.name, a.status, a.unanswered]),
      [['run_js', 'denied', true]],
    )
    assert.deepEqual([read.steps?.[0].status, read.steps?.[0].blocked], ['done', true])
    assert.equal(asLoaded(read), read)
  }
  // A model on the device may name more than the tool takes: the request has what it takes.
  const said = calls('run_js', { code: '1 + 2', why: 'to add' })
  assert.deepEqual(rows(readBack(said, asks('run_js', code))), [])
})

test('drafts: only the call that waits is left out', () => {
  const one = { path: '/1' }
  const two = { path: '/2' }
  // The same call made twice: the one that ran keeps its row.
  const ran = { type: 'step.tool-result', step, name: 'write', output: 'ok', ok: true }
  assert.deepEqual(
    rows(readBack(calls('write', one), ran as AgentEvent, calls('write', one), asks('write', one))),
    [['write', one, false]],
  )
  // Of two under way, the one asked about.
  assert.deepEqual(rows(readBack(calls('write', one), calls('write', two), asks('write', one))), [
    ['write', two, true],
  ])
  // Asked by a call that was running already - a program writing a file, under the file tool's
  // name or about something else: that call stays, not finished.
  const program = calls('run_js', { code: 'write()' })
  assert.deepEqual(rows(readBack(program, asks('write', one))), [
    ['run_js', { code: 'write()' }, true],
  ])
  assert.deepEqual(rows(readBack(calls('write', two), asks('write', one))), [['write', two, true]])
  // A helper's request is not about this step's own calls.
  const helper = { subagent: { id: 'h', depth: 1 } }
  assert.deepEqual(rows(readBack(calls('write', one), asks('write', one, helper))), [
    ['write', one, true],
  ])
  // Answered, the call began.
  const allowed = { type: 'tool.approval-resolved', id: 'ask-write-{"path":"/1"}', approved: true }
  assert.deepEqual(rows(readBack(calls('write', one), asks('write', one), allowed as AgentEvent)), [
    ['write', one, true],
  ])
})
