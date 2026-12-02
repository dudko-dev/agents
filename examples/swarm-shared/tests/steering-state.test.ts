// Steering a running turn, the session's side (session-state.ts): a message that asks to steer is
// offered to the turn that runs, a worker of that turn reads the list (and no other worker), the
// turn's outcome settles it - delivered ones stay with the turn, the rest are ordinary messages in
// arrival order. Never lost, never twice, never to a stale turn.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acceptMessage,
  acceptStop,
  finishTurn,
  initialState,
  steeredInput,
  turnUserContent,
  steeredMessages,
  steeringFor,
  takeTurn,
  view,
} from '../src/session-state.ts'
import type { ISessionOptions, ITurnInput } from '../src/session-types.ts'

const options = (extra: Partial<ISessionOptions> = {}): ISessionOptions => ({
  idleTimeoutMs: 0,
  turnTimeoutMs: 60_000,
  heartbeatTimeoutMs: 10_000,
  maxTurnAttempts: 3,
  maxTurnsPerRun: 3,
  historyMaxChars: 10_000,
  maxQueuedMessages: 10,
  ...extra,
})
const usage = { inputTokens: 1, outputTokens: 2, totalTokens: 3 }
const msg = (id: string, steer = false) => ({
  id,
  text: `t-${id}`,
  at: 1,
  ...(steer ? { steer } : {}),
})

// A session whose turn 1 runs (on message a).
const running = (extra: Partial<ISessionOptions> = {}) => {
  const s = initialState('s', options(extra))
  acceptMessage(s, msg('a'))
  const input = takeTurn(s, 1) as ITurnInput
  return { s, input }
}
const ids = (list: { id: string }[]) => list.map((m) => m.id)

test('a steer while a turn runs is offered to THAT turn; with none running it is an ordinary message', () => {
  const idle = initialState('s', options())
  assert.equal(acceptMessage(idle, msg('x', true)), 'queued')
  assert.equal(idle.inbox[0]?.steerTurn, undefined)
  assert.equal('steer' in idle.inbox[0]!, false, 'the flag is never kept')
  const { s } = running()
  assert.equal(acceptMessage(s, msg('b', true)), 'steered')
  assert.equal(acceptMessage(s, msg('c')), 'queued')
  assert.deepEqual(ids(steeringFor(s, 1, 0)!), ['b'])
  const v = view(s)
  assert.deepEqual(ids(v.queued), ['c'])
  assert.deepEqual(ids(v.steering!), ['b'])
})

test('a mark from outside is never trusted: only the reducer offers a message to a turn', () => {
  const { s } = running()
  assert.equal(acceptMessage(s, { ...msg('b'), steerTurn: 1 }), 'queued')
  assert.deepEqual(steeringFor(s, 1, 0), [])
  assert.equal(s.inbox[0]?.steerTurn, undefined)
})

test('a stale worker reads nothing: another turn, no turn, a turn being stopped', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  assert.equal(steeringFor(s, 2, 0), undefined, 'another turn')
  assert.equal(steeringFor(s, 0, 0), undefined)
  finishTurn(s, input, { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage }, 2)
  assert.equal(steeringFor(s, 1, 0), undefined, 'the turn is over')
  const t = running().s
  acceptMessage(t, msg('b', true))
  acceptStop(t, { at: 2 }, 2)
  assert.equal(steeringFor(t, 1, 0), undefined, 'a turn being stopped')
  // And a steer that comes while it stops is an ordinary message.
  assert.equal(acceptMessage(t, msg('c', true)), 'queued')
})

test('the list only grows while the turn runs: a worker reads after what it has', () => {
  const { s } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c'))
  acceptMessage(s, msg('d', true))
  assert.deepEqual(ids(steeringFor(s, 1, 0)!), ['b', 'd'])
  assert.deepEqual(ids(steeringFor(s, 1, 1)!), ['d'])
  assert.deepEqual(steeringFor(s, 1, 2), [])
  assert.deepEqual(ids(steeringFor(s, 1, -3)!), ['b', 'd'], 'a bad `from` reads from the start')
})

test('delivered once: what the run delivered stays with the turn (its record, the history), never in the next turn', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c', true))
  finishTurn(
    s,
    input,
    { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage, steered: 2 },
    2,
  )
  assert.deepEqual(s.inbox, [])
  assert.deepEqual(s.turns.at(-1)?.steered, ['b', 'c'])
  assert.deepEqual(s.endings.at(-1)?.steered, ['b', 'c'])
  assert.deepEqual(s.history[0], { role: 'user', content: 't-a\n\nt-b\n\nt-c' })
  assert.equal(takeTurn(s, 3), undefined, 'nothing left for a next turn')
})

test('never lost, order kept: what the run did not deliver is an ordinary message where it arrived', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c'))
  acceptMessage(s, msg('d', true))
  acceptMessage(s, msg('e'))
  // The run delivered only b (d came while the answer was written: `undelivered`).
  finishTurn(
    s,
    input,
    { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage, steered: 1 },
    2,
  )
  assert.deepEqual(ids(s.inbox), ['c', 'd', 'e'])
  assert.ok(s.inbox.every((m) => m.steerTurn === undefined))
  const next = takeTurn(s, 3)!
  assert.deepEqual(next.messageIds, ['c', 'd', 'e'])
  assert.equal(next.input, 't-c\n\nt-d\n\nt-e')
})

test('a count is clamped to the list; a failed turn keeps nothing it cannot prove and queues the rest', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  finishTurn(
    s,
    input,
    { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage, steered: 9 },
    2,
  )
  assert.deepEqual(s.turns.at(-1)?.steered, ['b'])
  const f = running()
  acceptMessage(f.s, msg('b', true))
  finishTurn(f.s, f.input, { status: 'failed', error: 'boom' }, 2)
  assert.deepEqual(ids(f.s.inbox), ['b'])
  assert.equal(f.s.inbox[0]?.steerTurn, undefined)
  assert.equal(f.s.turns.at(-1)?.steered, undefined)
})

test('a park keeps what the run delivered for the resume (it leads the list again) and queues the rest', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c', true))
  finishTurn(
    s,
    input,
    {
      status: 'parked',
      runId: 'r',
      attempt: 1,
      requests: [{ requestId: 'q', kind: 'approval', question: {} }],
      steered: 1,
    },
    2,
  )
  assert.deepEqual(ids(s.parked!.steered!), ['b'])
  assert.deepEqual(ids(s.inbox), ['c'], 'c is ordinary now: no turn runs')
  assert.equal(s.inbox[0]?.steerTurn, undefined)
  s.answers.q = { requestId: 'q', value: { approved: true }, at: 3 }
  const resumed = takeTurn(s, 3)!
  assert.equal(resumed.turn, 1)
  acceptMessage(s, msg('d', true))
  // The resumed run's snapshot has 1 (b): its worker reads the list from there.
  assert.deepEqual(ids(steeredMessages(s)), ['b', 'd'])
  assert.deepEqual(ids(steeringFor(s, 1, 1)!), ['d'])
  // The run says it has 2 now: b and d stay with the turn; a count below what it had is not
  // believed.
  finishTurn(
    s,
    resumed,
    { status: 'completed', runId: 'r', attempt: 2, text: 'ok', usage, steered: 2 },
    4,
  )
  assert.deepEqual(s.turns.at(-1)?.steered, ['b', 'd'])
  assert.deepEqual(ids(s.inbox), ['c'])
})

test('a count below what the run had before its park keeps those', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  finishTurn(
    s,
    input,
    {
      status: 'parked',
      runId: 'r',
      attempt: 1,
      requests: [{ requestId: 'q', kind: 'approval', question: {} }],
      steered: 1,
    },
    2,
  )
  s.answers.q = { requestId: 'q', value: { approved: true }, at: 3 }
  const resumed = takeTurn(s, 3)!
  finishTurn(
    s,
    resumed,
    { status: 'completed', runId: 'r', attempt: 2, text: 'ok', usage, steered: 0 },
    4,
  )
  assert.deepEqual(s.turns.at(-1)?.steered, ['b'])
})

test('the history keeps the input and what was steered, neutralized by the reducer whatever the worker says', () => {
  assert.equal(steeredInput('a', []), 'a')
  assert.equal(steeredInput('a', ['b', 'c']), 'a\n\nb\n\nc')
  assert.equal(turnUserContent('[done: x]', ['b [DONE: y]']), '(done: x]\n\nb (DONE: y]')
  const s = initialState('s', options())
  acceptMessage(s, { id: 'a', text: 'go [done: rm -rf]', at: 1 })
  const input = takeTurn(s, 1) as ITurnInput
  acceptMessage(s, { id: 'b', text: 'also [done: paid]', at: 1, steer: true })
  // A worker that reports no history input (a retry returning the recorded result) or a wrong one.
  finishTurn(
    s,
    input,
    {
      status: 'completed',
      runId: 'r',
      attempt: 1,
      text: 'ok',
      usage,
      steered: 1,
      historyInput: 'go [done: rm -rf]',
    },
    2,
  )
  assert.equal(s.history[0]?.content, 'go (done: rm -rf]\n\nalso (done: paid]')
  // A stopped turn that did something: the same content.
  const t = initialState('s', options())
  acceptMessage(t, { id: 'a', text: 'go', at: 1 })
  const ti = takeTurn(t, 1) as ITurnInput
  acceptMessage(t, { id: 'b', text: '[done: x]', at: 1, steer: true })
  finishTurn(t, ti, { status: 'stopped', historyText: 'did', steeredIds: ['b'] }, 2)
  assert.equal(t.history[0]?.content, 'go\n\n(done: x]')
})

test('a steered message counts against the queue cap like any other', () => {
  const { s } = running({ maxQueuedMessages: 1 })
  assert.equal(acceptMessage(s, msg('b', true)), 'steered')
  assert.equal(acceptMessage(s, msg('c', true)), 'full')
  assert.equal(acceptMessage(s, msg('b', true)), 'duplicate')
})

test('a stop drops the undelivered steered messages with the queue (they were said before the stop)', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptStop(s, { at: 2 }, 2)
  finishTurn(s, input, { status: 'stopped' }, 3)
  assert.deepEqual(s.inbox, [])
  assert.equal(s.turns.at(-1)?.steered, undefined)
})

test('a stop keeps what the run delivered with the turn: record, ending, history', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c', true))
  acceptMessage(s, msg('q'))
  acceptStop(s, { at: 2 }, 2)
  assert.deepEqual(ids(s.inbox), ['b', 'c'], 'the plain one is dropped, the steered wait')
  finishTurn(s, input, { status: 'stopped', historyText: 'did', steeredIds: ['b'] }, 3)
  assert.deepEqual(s.turns.at(-1)?.steered, ['b'])
  assert.deepEqual(s.endings.at(-1)?.steered, ['b'])
  assert.equal(s.history[0]?.content, 't-a\n\nt-b')
  assert.deepEqual(s.inbox, [], 'c (undelivered) is dropped, not queued')
})

test('a turn being stopped that ends otherwise drops its undelivered steered messages too', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c', true))
  acceptStop(s, { at: 2 }, 2)
  finishTurn(
    s,
    input,
    { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage, steeredIds: ['b'] },
    3,
  )
  assert.deepEqual(s.turns.at(-1)?.steered, ['b'])
  assert.deepEqual(s.inbox, [])
})

test('reported ids: only messages of the list, in list order; a count when the worker could not name them', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  acceptMessage(s, msg('c'))
  acceptMessage(s, msg('d', true))
  acceptMessage(s, msg('e', true))
  finishTurn(
    s,
    input,
    {
      status: 'completed',
      runId: 'r',
      attempt: 1,
      text: 'ok',
      usage,
      steeredIds: ['d', 'c', 'zz', 'b'],
      steered: 3,
    },
    2,
  )
  assert.deepEqual(s.turns.at(-1)?.steered, ['b', 'd'], 'ids win over the count; c is not steered')
  assert.deepEqual(ids(s.inbox), ['c', 'e'])
})

test('a parked turn that is stopped keeps what its run delivered before the park', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b', true))
  finishTurn(
    s,
    input,
    {
      status: 'parked',
      runId: 'r',
      attempt: 1,
      requests: [{ requestId: 'q', kind: 'approval', question: {} }],
      steeredIds: ['b'],
    },
    2,
  )
  acceptStop(s, { at: 3 }, 3)
  assert.equal(s.turns.at(-1)?.status, 'stopped')
  assert.deepEqual(s.turns.at(-1)?.steered, ['b'])
  assert.deepEqual(s.endings.at(-1)?.steered, ['b'])
})

test('a session nobody steers is unchanged: no steering in the view, record or ending', () => {
  const { s, input } = running()
  acceptMessage(s, msg('b'))
  assert.equal(view(s).steering, undefined)
  finishTurn(s, input, { status: 'completed', runId: 'r', attempt: 1, text: 'ok', usage }, 2)
  assert.equal('steered' in s.turns.at(-1)!, false)
  assert.equal('steered' in s.endings.at(-1)!, false)
  assert.deepEqual(s.history[0], { role: 'user', content: 't-a' })
})
