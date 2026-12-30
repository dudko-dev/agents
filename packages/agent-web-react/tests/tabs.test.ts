import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mock, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentChat,
  agentStateReducer,
  ChatHistoryStore,
  createInitialAgentState,
  onStorageChange,
  type AgentAction,
  type AgentEvent,
  type AgentUiState,
  type StorageChange,
} from '../dist/index.js'
import * as core from '../dist/index.js'
// Internal (not exported): what every hook that follows other tabs uses. No imports of its own.
import { followOtherTabs } from '@dudko.dev/agent-web-ui'

// Several tabs, the React side: the reducer folds another tab's run (relayed by the core's
// watchSession) into the same state as a run of this tab's, the chat history store announces a
// write once it COMMITTED, and the chat panel says what is going on elsewhere. The flows in a
// browser - two pages of the demo - are e2e/tabs.spec.ts.

// Two "tabs" in one process: the core's test seam names the tab a caller is in.
const als = new AsyncLocalStorage<string>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('@dudko.dev/agent-web:tab-test')] = () =>
  als.getStore()
const inTab = <T>(name: string, fn: () => T): T => als.run(name, fn)
/**
 * Wait until `check()` holds - a loaded machine delivers late, never never (the bound only costs
 * time when the test fails). It polls once per turn of the event loop (`setImmediate`), so it
 * also works while a test has `setTimeout` on mocked time.
 */
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setImmediate(r))
  }
}

const fold = (events: AgentEvent[], remote = false, state = createInitialAgentState()) =>
  events.reduce<AgentUiState>(
    (s, event) => agentStateReducer(s, { type: 'event', event, at: 1, remote } as AgentAction),
    state,
  )

const step = { id: 's1', description: 'Look' }
const run: AgentEvent[] = [
  { type: 'run.start', goal: 'the goal', runId: 'r1', seq: 1, attempt: 1 },
  { type: 'plan.created', plan: { thought: '', steps: [step] }, seq: 2, attempt: 1 },
  { type: 'step.start', step, index: 1, total: 1, seq: 3, attempt: 1 },
  { type: 'final.text-delta', delta: 'Half an ans', seq: 4, attempt: 1 },
]

// ── the chat history store ───────────────────────────────────────────────────────────────────

let n = 0
const freshDb = () => `chats-tabs-${(n += 1)}`
const record = (id: string, text: string) => ({
  id,
  title: text,
  createdAt: 1,
  updatedAt: 2,
  messages: [{ id: 'msg-0', role: 'user' as const, content: text, pending: false }],
})

test('tabs: a burst of notices from another tab is ONE refresh here, ~100 ms after the last', async (t) => {
  // The coalescing timer runs on mocked time: "a burst" and "100 ms after the last" are then
  // exact, whatever the machine does between two notices (on real time a loaded one could take
  // longer than the 100 ms between two writes, and the burst was two). The notices themselves
  // travel for real (IndexedDB and the channel use no `setTimeout`).
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const db = freshDb()
  const writer = inTab('A', () => new ChatHistoryStore({ dbName: db }))
  const seen: string[] = []
  let settles = 0
  const stop = inTab('B', () =>
    followOtherTabs(
      core,
      db,
      (change) => {
        seen.push(`${change.op}:${change.key}`)
        return change.kind === 'chats'
      },
      () => (settles += 1),
    ),
  )
  // Another listener of the same tab, on the same channel: it hears what the hook hears, in the
  // same breath - also once the hook has unsubscribed.
  const heard: StorageChange[] = []
  const stopHeard = inTab('B', () => onStorageChange(db, (c) => heard.push(c)))
  try {
    for (let i = 0; i < 5; i++) await inTab('A', () => writer.put(record(`c${i}`, 'x')))
    await until(() => seen.length === 5, 'five notices')
    assert.equal(settles, 0, 'not on every notice')
    mock.timers.tick(99)
    assert.equal(settles, 0, 'not before 100 ms after the last')
    mock.timers.tick(1)
    assert.equal(settles, 1, '100 ms after the last')
    mock.timers.tick(10_000)
    assert.equal(settles, 1, 'one for the burst')
    // A notice after the refresh starts the next burst: one more, again 100 ms later.
    await inTab('A', () => writer.put(record('next', 'x')))
    await until(() => seen.length === 6, 'the sixth notice')
    mock.timers.tick(100)
    assert.equal(settles, 2)
    // Notices the hook does not follow schedule nothing; a hook without the core API is a no-op.
    assert.equal(
      typeof followOtherTabs(
        {},
        db,
        () => true,
        () => {},
      ),
      'function',
    )
    // A pending settle is dropped by the unsubscribe.
    await inTab('A', () => writer.put(record('pending', 'x')))
    await until(() => seen.length === 7, 'the seventh notice')
  } finally {
    stop()
  }
  mock.timers.tick(10_000)
  assert.equal(settles, 2, 'the pending settle was dropped')
  // Unsubscribed: nothing more.
  await inTab('A', () => writer.put(record('late', 'x')))
  await until(() => heard.some((c) => c.key === 'late'), 'the late notice, in the tab')
  mock.timers.tick(10_000)
  assert.equal(seen.length, 7, 'the hook heard nothing after it unsubscribed')
  assert.equal(settles, 2)
  stopHeard()
})

// ── the chat panel ───────────────────────────────────────────────────────────────────────────

const controllerOf = (state: Partial<AgentUiState>) =>
  ({
    ...createInitialAgentState(),
    ...state,
    pendingApprovals: [],
    approvalMode: 'autopilot',
    isRunning: Boolean(state.remote?.running),
    isReady: true,
    run: async () => undefined,
    stop: () => {},
    stopRemote: () => {},
    send: () => false,
    sendRemote: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    setApprovalMode: () => {},
    compact: async () => undefined,
    sessionId: 's',
    loadChat: () => {},
    agent: undefined,
  }) as unknown as Parameters<typeof AgentChat>[0]['controller']

const chat = (state: Partial<AgentUiState>, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(AgentChat, { controller: controllerOf(state), ...props }))

test('tabs: the chat says the conversation runs in another tab, that it waits there, or that it went away', () => {
  assert.doesNotMatch(chat({}), /awr-tabnote/)
  const running = chat({ remote: { running: true, runId: 'r1' } })
  assert.match(running, /class="awr-tabnote" role="status"/)
  assert.match(running, /Running in another tab/)
  const waiting = chat({
    remote: { running: true },
    approvals: [
      { id: 'a', name: 't', input: {}, readOnly: false, status: 'pending', remote: true },
    ],
  })
  assert.match(waiting, /It waits for an answer in the other tab/)
  // ...and no buttons to answer it here (the hook leaves it out of pendingApprovals).
  assert.doesNotMatch(waiting, /Allow once|>Approve</)
  assert.match(chat({ remote: { running: false, ended: 'gone' } }), /closed before it finished/)
  assert.match(
    chat({ sessionBusy: { heldBy: 'another-tab' } }),
    /Waiting for the other tab to finish this conversation/,
  )
  assert.match(
    chat({ sessionBusy: { heldBy: 'this-tab' } }),
    /Waiting for the other run of this conversation to finish/,
  )
})

test('tabs: the composer says a goal waits for the other tab (or run) to finish - not for the agent’s next step', () => {
  const queued = (session?: 'another-tab' | 'this-tab') => [
    { id: 'waiting-for-session', text: 'my question', ...(session ? { session } : {}) },
  ]
  const tab = chat({ queued: queued('another-tab'), sessionBusy: { heldBy: 'another-tab' } })
  assert.match(tab, /class="awr-queued__state">waiting for the other tab to finish</)
  assert.doesNotMatch(tab, /waiting for the agent’s next step/)
  const sameTab = chat({ queued: queued('this-tab'), sessionBusy: { heldBy: 'this-tab' } })
  assert.match(sameTab, /class="awr-queued__state">waiting for the other run to finish</)
  // A steering message is still what it was.
  assert.match(
    chat({ queued: queued() }),
    /class="awr-queued__state">waiting for the agent’s next step</,
  )
  // Relabelled through `labels`, like every string.
  assert.match(
    chat(
      { queued: queued('another-tab'), sessionBusy: { heldBy: 'another-tab' } },
      { labels: { queuedForSession: (who: string) => `ждёт: ${who}` } },
    ),
    /class="awr-queued__state">ждёт: another-tab</,
  )
})

test('tabs: the notes can be hidden (showOtherTabs) and relabelled', () => {
  assert.doesNotMatch(
    chat(
      { remote: { running: true }, sessionBusy: { heldBy: 'another-tab' } },
      {
        showOtherTabs: false,
      },
    ),
    /awr-tabnote/,
  )
  const relabelled = chat(
    { remote: { running: true }, sessionBusy: { heldBy: 'this-tab' } },
    {
      labels: {
        remoteRunning: 'В другой вкладке',
        sessionBusy: (who: string) => `ждём: ${who}`,
      },
    },
  )
  assert.match(relabelled, /В другой вкладке/)
  assert.match(relabelled, /ждём: this-tab/)
})

test('tabs: a message written from another tab keeps that mark, queued and where it arrived', () => {
  const s = fold([
    ...run,
    { type: 'message.queued', id: 'q1', text: 'from B', origin: 'another-tab' },
    { type: 'message.queued', id: 'q2', text: 'mine' },
  ] as AgentEvent[])
  assert.deepEqual(
    s.queued.map((q) => [q.text, q.origin]),
    [
      ['from B', 'another-tab'],
      ['mine', undefined],
    ],
  )
  const d = fold(
    [
      { type: 'message.delivered', id: 'q1', text: 'from B', at: 'step', origin: 'another-tab' },
    ] as AgentEvent[],
    false,
    s,
  )
  assert.equal(d.notes[0].origin, 'another-tab')
  const html = chat({ queued: s.queued, notes: d.notes })
  assert.match(html, /from another tab/)
  assert.match(chat({ queued: s.queued }, { labels: { fromAnotherTab: 'de B' } }), /de B/)
  assert.doesNotMatch(chat({ queued: s.queued.slice(1) }), /from another tab/)
})

// ── a message written to another tab's run: one owner ───────────────────────────────────────
// `sendRemote` shows the text as waiting for the other tab until that tab answers - the core's
// `send` has no time limit, because a tab the browser froze takes the message when it wakes. Its
// run's own entry then takes the waiting one's place (once, not twice); only a refusal, or that
// run's end without it, offers the text again.

const act = (s: AgentUiState, action: AgentAction) => agentStateReducer(s, action)
const sentTo = (id: string, text: string): AgentAction => ({ type: 'remote-send', id, text })
const answered = (id: string, text: string, answer: 'taken' | 'refused' | 'unknown'): AgentAction =>
  ({ type: 'remote-answer', id, text, answer }) as AgentAction

test('tabs: the composer says a text waits for the other tab to pick it up - not "Not delivered", not the next step', () => {
  const waiting = act(fold(run, true), sentTo('to-other-tab-1', 'Can you?'))
  const html = chat({ ...waiting, remote: { running: true, runId: 'r1' } })
  assert.match(html, /class="awr-queued__text" dir="auto" title="Can you\?">Can you\?</)
  assert.match(html, /class="awr-queued__state">waiting for the other tab to pick it up</)
  assert.doesNotMatch(html, /Not delivered|Send now/)
  assert.doesNotMatch(html, /waiting for the agent’s next step/)
  assert.doesNotMatch(html, /from another tab/, 'this tab wrote it')
  // Relabelled through `labels`.
  assert.match(
    chat(
      { ...waiting, remote: { running: true, runId: 'r1' } },
      { labels: { queuedForOtherTab: 'ждёт другую вкладку' } },
    ),
    /class="awr-queued__state">ждёт другую вкладку</,
  )
  // Refused: offered back, with Send now / Discard.
  const refused = act(waiting, answered('to-other-tab-1', 'Can you?', 'refused'))
  const back = chat({ ...refused, remote: { running: true, runId: 'r1' } })
  assert.match(back, /Not delivered \(1 message\)/)
  assert.match(back, /Send now/)
  assert.doesNotMatch(back, /pick it up/)
})

test('showFilesPanel={false}: no Files panel and no button for it, whatever `files` and `defaultFilesOpen` say', () => {
  const files = new core.VirtualFileSystem({ memory: true })
  const shown = chat({}, { files, defaultFilesOpen: true })
  assert.match(shown, /aria-label="Show files"/)
  assert.match(shown, /awr-chat__files/)
  const hidden = chat({}, { files, defaultFilesOpen: true, showFilesPanel: false })
  assert.doesNotMatch(hidden, /Show files/)
  assert.doesNotMatch(hidden, /awr-chat__files/)
})
