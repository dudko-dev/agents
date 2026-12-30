import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createVoiceSession,
  type SpokenText,
  type VoiceSessionEvent,
  type VoiceSessionOptions,
  type VoiceTransport,
  type VoiceTransportHandlers,
} from '../dist/voice-session.js'
import { fakeClock, settled } from './helpers/voice.ts'

/** A transport driven by the test, as a realtime one would drive the session. */
const setup = (options: Partial<VoiceSessionOptions> = {}, open?: () => Promise<void>) => {
  const clock = fakeClock()
  const events: VoiceSessionEvent[] = []
  const calls: string[] = []
  let handlers!: VoiceTransportHandlers
  let said: ((r: SpokenText) => void) | undefined
  const transport: VoiceTransport = {
    open: (h, { echoGuardMs }) => {
      assert.equal(echoGuardMs, 250)
      calls.push('open')
      handlers = h
      return open?.() ?? Promise.resolve()
    },
    close: () => void calls.push('close'),
    respond: ({ id, text, source }) => void calls.push(`respond ${id} ${source} ${text}`),
    say: (text) => {
      calls.push(`say ${text}`)
      return new Promise((resolve) => (said = resolve))
    },
    ask: async (text, { onStart }) => {
      calls.push(`ask ${text}`)
      onStart()
      return { completed: true, spoken: text }
    },
    hold: (on) => void calls.push(`hold ${on}`),
    interrupt: () => void calls.push('interrupt'),
    sendFunctionResult: (id, output) => void calls.push(`result ${id} ${output}`),
  }
  const session = createVoiceSession({
    transport,
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (e) => events.push(e),
    ...options,
  })
  return {
    transport,
    clock,
    events,
    calls,
    session,
    on: () => handlers,
    said: () => said!({ completed: true, spoken: '' }),
    snapshot: () => session.getSnapshot(),
    ended: () => events.find((e) => e.type === 'ended'),
  }
}

test('guard: nothing listens until start(), and the microphone is said at every moment', async () => {
  let opened!: () => void
  const h = setup({}, () => new Promise((resolve) => (opened = resolve)))
  h.session.setWorking(true)
  await h.session.say('hello')
  await h.session.requestApproval({ id: 'a', question: 'Send?' })
  h.session.interrupt()
  await h.clock.advance(3_600_000)
  assert.deepEqual(h.calls, [])
  assert.equal(h.snapshot().microphone, 'off')

  const seen: string[] = []
  h.session.subscribe(() => seen.push(`${h.snapshot().microphone} ${h.snapshot().status}`))
  const starting = h.session.start()
  assert.deepEqual(h.calls, ['open'], 'in the same task as the tap')
  assert.equal(h.snapshot().microphone, 'opening')
  opened()
  await starting
  h.on().onAgentSpeech(true)
  h.session.stop()
  assert.deepEqual(seen, ['opening idle', 'on listening', 'on speaking', 'off idle'])
  await h.clock.advance(3_600_000)
  assert.equal(h.calls.filter((c) => c === 'open').length, 1, 'it never starts by itself')
})

test('the states of a turn', async () => {
  const h = setup()
  await h.session.start()
  const t = h.on()
  t.onUtteranceStart({ id: 'u', source: 'owner', agoMs: 100 })
  assert.equal(h.snapshot().hearing, true)
  assert.equal(h.snapshot().status, 'listening')
  t.onUtteranceEnd('u')
  assert.equal(h.snapshot().hearing, false)
  assert.equal(h.snapshot().status, 'thinking')
  t.onTranscript('u', ' Hi ')
  assert.deepEqual(h.calls, ['open', 'respond u owner Hi'])
  t.onTurnStart('t')
  assert.equal(h.snapshot().status, 'thinking')
  t.onAgentSpeech(true)
  assert.equal(h.snapshot().status, 'speaking')
  t.onAgentSpeech(false)
  t.onTurnEnd({ id: 't', text: 'Hello. More.', spoken: 'Hello.', interrupted: true })
  t.onBargeIn()
  assert.equal(h.snapshot().status, 'listening')
  assert.deepEqual(h.events, [
    { type: 'started' },
    { type: 'user', id: 'u', source: 'owner', text: 'Hi', at: 900, forApproval: false },
    { type: 'agent', id: 't', text: 'Hello. More.', spoken: 'Hello.', interrupted: true },
    { type: 'barge-in' },
  ])
  // A noise is nobody's turn.
  t.onUtteranceStart({ id: 'n', source: 'owner', agoMs: 0 })
  t.onUtteranceEnd('n')
  t.onTranscript('n', '')
  assert.equal(h.events.length, 4)
  assert.equal(h.snapshot().status, 'listening')
})

test('the snapshot is frozen, the same until a change; working is told in any state', async () => {
  const h = setup()
  let changes = 0
  const off = h.session.subscribe(() => changes++)
  const before = h.snapshot()
  h.session.setWorking(false)
  assert.equal(h.snapshot(), before)
  h.session.setWorking(true)
  assert.equal(h.snapshot().working, true)
  assert.ok(Object.isFrozen(h.snapshot()))
  await h.session.start()
  h.on().onAgentSpeech(true)
  assert.equal(h.snapshot().working, true)
  assert.equal(h.snapshot().status, 'speaking')
  const count = changes
  off()
  h.session.stop()
  assert.equal(changes, count)
})

test('silence closes the session, said why first; the goodbye is bounded', async () => {
  for (const finish of [true, false]) {
    const h = setup({ silenceTimeoutMs: 60_000, goodbyeMs: 5000 })
    await h.session.start()
    // The handler of the event asks for a goodbye.
    const say = h.events
    say.push = (e: VoiceSessionEvent) => {
      if (e.type === 'closing') e.say(`Closing: ${e.reason}`)
      return Array.prototype.push.call(say, e)
    }
    await h.clock.advance(59_000)
    assert.equal(h.snapshot().closing, undefined)
    await h.clock.advance(1000)
    assert.equal(h.snapshot().closing, 'silence')
    assert.equal(h.snapshot().microphone, 'on')
    assert.ok(h.calls.includes('say Closing: silence'))
    // Too late to be answered.
    h.on().onUtteranceStart({ id: 'u', source: 'owner', agoMs: 0 })
    h.on().onUtteranceEnd('u')
    h.on().onTranscript('u', 'wait')
    assert.ok(!h.calls.some((c) => c.startsWith('respond')))
    if (finish) h.said()
    else await h.clock.advance(5000)
    await settled()
    assert.equal(h.snapshot().microphone, 'off')
    assert.deepEqual(h.ended(), { type: 'ended', reason: 'silence' })
    assert.equal(h.clock.pending(), 0)
  }
})

test('without a goodbye it closes at once, the event before the end; a handler that throws holds nothing open', async (t) => {
  t.mock.method(console, 'error', () => {})
  const order: string[] = []
  const h = setup({
    silenceTimeoutMs: 1000,
    onEvent: (e) => {
      order.push(e.type)
      if (e.type === 'closing') throw new Error('host')
    },
  })
  await h.session.start()
  await h.clock.advance(1000)
  assert.deepEqual(order, ['started', 'closing', 'ended'])
  assert.equal(h.snapshot().microphone, 'off')
  assert.equal(h.calls.at(-1), 'close')
})

test('silence does not count while the agent or a subagent works, and then starts from zero', async () => {
  const h = setup({ silenceTimeoutMs: 60_000, maxDurationMs: Infinity })
  await h.session.start()
  await h.clock.advance(50_000)
  h.session.setWorking(true)
  await h.clock.advance(3_600_000)
  assert.equal(h.snapshot().microphone, 'on')
  h.session.setWorking(false)
  await h.clock.advance(59_000)
  assert.equal(h.snapshot().microphone, 'on')
  await h.clock.advance(1000)
  assert.equal(h.snapshot().microphone, 'off')
})

test('silence does not count while somebody speaks, the agent thinks or speaks, or a yes is awaited', async () => {
  const h = setup({
    silenceTimeoutMs: 10_000,
    approvals: { read: async () => 'unclear', timeoutMs: 20_000 },
  })
  await h.session.start()
  const t = h.on()
  const still = async () => {
    await h.clock.advance(15_000)
    assert.equal(h.snapshot().microphone, 'on')
  }
  t.onUtteranceStart({ id: 'u', source: 'other', agoMs: 0 })
  await still()
  t.onUtteranceEnd('u')
  await still()
  t.onTranscript('u', 'words')
  t.onTurnStart('t')
  await still()
  t.onAgentSpeech(true)
  t.onTurnEnd({ id: 't', text: '', spoken: '', interrupted: false })
  await still()
  t.onAgentSpeech(false)
  const asked = h.session.requestApproval({ id: 'a', question: 'Send?' })
  await still()
  await h.clock.advance(5000)
  assert.equal((await asked).reason, 'timeout')
  await h.clock.advance(9000)
  assert.equal(h.snapshot().microphone, 'on')
  await h.clock.advance(1000)
  assert.equal(h.ended()?.type, 'ended')
})

test('the longest session ends whatever happens; the defaults are 3 and 30 minutes', async () => {
  const h = setup()
  await h.session.start()
  h.session.setWorking(true)
  h.on().onAgentSpeech(true)
  await h.clock.advance(30 * 60_000 - 1)
  assert.equal(h.snapshot().microphone, 'on')
  await h.clock.advance(1)
  assert.deepEqual(h.ended(), { type: 'ended', reason: 'max-duration' })

  const quiet = setup()
  await quiet.session.start()
  await quiet.clock.advance(3 * 60_000 - 1)
  assert.equal(quiet.snapshot().microphone, 'on')
  await quiet.clock.advance(1)
  assert.deepEqual(quiet.ended(), { type: 'ended', reason: 'silence' })

  const never = setup({ silenceTimeoutMs: 0, maxDurationMs: Infinity })
  await never.session.start()
  assert.equal(never.clock.pending(), 0)
})

test('an approval through the session: the answer is held, the reply is not the agent’s', async () => {
  const h = setup({
    approvals: { read: async ({ reply }) => (reply === 'yes' ? 'allow' : 'unclear') },
  })
  await h.session.start()
  const result = h.session.requestApproval({ id: 'a', question: 'Send?' })
  await h.clock.advance(1000)
  assert.deepEqual(h.snapshot().approval, {
    id: 'a',
    question: 'Send?',
    attempt: 1,
    strict: 'off',
    waiting: true,
  })
  h.on().onUtteranceStart({ id: 'u', source: 'owner', agoMs: 200 })
  h.on().onUtteranceEnd('u')
  h.on().onTranscript('u', 'yes')
  assert.deepEqual(await result, { id: 'a', decision: 'allow', reason: 'spoken', reply: 'yes' })
  assert.deepEqual(h.calls, ['open', 'hold true', 'ask Send?', 'hold true', 'hold false'])
  assert.equal(h.snapshot().approval, undefined)
  assert.equal(h.events.at(-1)?.type, 'approval')
})

test('guard: agoMs is trusted for the start of the speech: a yes begun over the question is none', async () => {
  const h = setup({ approvals: { read: async () => 'allow', maxAsks: 1 } })
  await h.session.start()
  void h.session.requestApproval({ id: 'a', question: 'Send?' })
  await h.clock.advance(1000)
  h.on().onUtteranceStart({ id: 'u', source: 'owner', agoMs: 1000 })
  h.on().onUtteranceEnd('u')
  h.on().onTranscript('u', 'yes')
  await settled()
  assert.equal(h.snapshot().approval?.id, 'a')
})

test('stop denies what is pending; the button of the host answers', async () => {
  const h = setup()
  await h.session.start()
  const one = h.session.requestApproval({ id: 'a', question: 'Send?' })
  await settled()
  assert.equal(h.session.answerApproval('a', 'allow'), true)
  assert.equal((await one).reason, 'button')
  const two = h.session.requestApproval({ id: 'b', question: 'Send?' })
  const three = h.session.requestApproval({ id: 'c', question: 'Send?' })
  await settled()
  assert.equal(h.session.cancelApproval('b'), true)
  h.session.stop()
  assert.equal((await two).reason, 'cancelled')
  assert.deepEqual(await three, { id: 'c', decision: 'deny', reason: 'closed' })
  assert.equal(h.session.answerApproval('c', 'allow'), false)
})

test('stop while it opens: start rejects, the transport is closed, a late event changes nothing', async () => {
  let opened!: () => void
  const h = setup({}, () => new Promise((resolve) => (opened = resolve)))
  const starting = h.session.start()
  await assert.rejects(h.session.start(), /already running/)
  h.session.stop()
  await assert.rejects(starting, /stopped/)
  opened()
  await settled()
  h.on().onAgentSpeech(true)
  h.on().onTranscript('u', 'hello')
  assert.equal(h.snapshot().microphone, 'off')
  assert.equal(h.snapshot().status, 'idle')
  assert.deepEqual(h.calls, ['open', 'close'])
  assert.equal(h.clock.pending(), 0)
})

test('functions pass through; a session can be started again, not after dispose', async () => {
  const h = setup()
  await h.session.start()
  h.on().onFunctionCall({ id: 'f', name: 'task_start', arguments: { goal: 'x' } })
  assert.deepEqual(h.events.at(-1), {
    type: 'function-call',
    id: 'f',
    name: 'task_start',
    arguments: { goal: 'x' },
  })
  h.session.sendFunctionResult('f', 'ok')
  assert.equal(h.calls.at(-1), 'result f ok')
  h.on().onError(new Error('x'), { fatal: true })
  assert.match(String(h.snapshot().error), /x/)
  await h.session.start()
  assert.equal(h.snapshot().error, undefined)
  h.session.dispose()
  assert.equal(h.snapshot().microphone, 'off')
  await assert.rejects(h.session.start(), /disposed/)
})

test('ended is the last event and comes once, whatever a handler calls', async () => {
  const seen: string[] = []
  const h = setup({
    onEvent: (e) => {
      seen.push(e.type)
      // As a careless host may: stop again from what a stop causes.
      if (e.type === 'agent' || e.type === 'approval') h.session.stop()
    },
  })
  await h.session.start()
  const asked = h.session.requestApproval({ id: 'a', question: 'Send?' })
  h.on().onTurnStart('t')
  const { transport } = h
  const close = transport.close
  transport.close = () => {
    close()
    h.on().onTurnEnd({ id: 't', text: 'x', spoken: '', interrupted: true })
  }
  h.session.stop()
  assert.equal((await asked).reason, 'closed')
  await settled()
  assert.deepEqual(seen, ['started', 'approval', 'agent', 'ended'])
})

test('a session started from the ended event runs; one disposed does not come back', async () => {
  const seen: string[] = []
  let again = true
  let restarted: Promise<void> | undefined
  const h = setup({
    onEvent: (e) => {
      seen.push(e.type)
      if (e.type === 'ended' && again) {
        again = false
        restarted = h.session.start()
      }
    },
  })
  await h.session.start()
  h.session.stop()
  await restarted
  assert.equal(h.snapshot().microphone, 'on')
  assert.deepEqual(seen, ['started', 'ended', 'started'])
  again = true
  h.session.dispose()
  await assert.rejects(restarted!, /disposed/)
  assert.equal(h.snapshot().microphone, 'off')
})

test('the transport fails while it opens: start rejects at once', async () => {
  const h = setup({}, () => new Promise(() => {}))
  const starting = h.session.start()
  h.on().onError(new Error('no route'), { fatal: true })
  await assert.rejects(starting, /no route/)
  assert.equal(h.snapshot().microphone, 'off')
})

test('a source nobody knows is somebody else, and is not heard for ever', async () => {
  const h = setup({ approvals: { read: async () => 'allow' } })
  await h.session.start()
  const asked = h.session.requestApproval({ id: 'a', question: 'Send?' })
  await h.clock.advance(1000)
  h.on().onUtteranceStart({ id: 'u', source: undefined as never, agoMs: 0 })
  h.on().onUtteranceEnd('u')
  h.on().onTranscript('u', 'yes')
  await settled()
  assert.equal(h.snapshot().hearing, false)
  assert.equal(h.snapshot().approval?.id, 'a')
  // Taken in to its end: it counts as somebody speaking no longer.
  assert.equal(h.events.find((e) => e.type === 'user')?.source, 'other')
  h.session.stop()
  assert.equal((await asked).decision, 'deny')
})

test('reconnecting is shown and is no silence; a call taken back is told', async () => {
  const h = setup({ silenceTimeoutMs: 1000 })
  await h.session.start()
  h.on().onReconnecting(true)
  assert.equal(h.snapshot().reconnecting, true)
  assert.equal(h.snapshot().microphone, 'on')
  await h.clock.advance(5000)
  assert.equal(h.snapshot().microphone, 'on')
  h.on().onReconnecting(false)
  h.on().onFunctionCallCancelled('f')
  assert.deepEqual(h.events.at(-1), { type: 'function-call-cancelled', id: 'f' })
  await h.clock.advance(1000)
  assert.equal(h.snapshot().microphone, 'off')
  assert.equal(h.snapshot().reconnecting, false)
})

test('partial words reach onPartial only while they are being said or written', async () => {
  const partials: string[] = []
  const h = setup({ onPartial: (p) => partials.push(`${p.from} ${p.id} ${p.text}`) })
  await h.session.start()
  const t = h.on()
  t.onPartialTranscript!('u', 'nobody speaks')
  t.onTurnText!('t', 'no turn')
  t.onUtteranceStart({ id: 'u', source: 'owner', agoMs: 0 })
  t.onPartialTranscript!('u', 'hel')
  t.onTranscript('u', 'hello')
  t.onPartialTranscript!('u', 'too late')
  t.onTurnStart('t')
  t.onTurnText!('t', 'Hi')
  t.onTurnEnd({ id: 't', text: 'Hi', spoken: 'Hi', interrupted: false })
  t.onTurnText!('t', 'too late')
  assert.deepEqual(partials, ['user u hel', 'agent t Hi'])
  assert.deepEqual(
    h.events.map((e) => e.type),
    ['started', 'user', 'agent'],
    'the events are as before',
  )
  h.session.stop()
  t.onTurnText!('t', 'after the end')
  assert.equal(partials.length, 2)
})

test('an onPartial that throws does not reach the transport', async () => {
  const h = setup({
    onPartial: () => {
      throw new Error('the host’s')
    },
  })
  await h.session.start()
  const t = h.on()
  const { error } = console
  console.error = () => {}
  try {
    t.onUtteranceStart({ id: 'u', source: 'owner', agoMs: 0 })
    assert.doesNotThrow(() => t.onPartialTranscript!('u', 'hel'))
    t.onTranscript('u', 'hello')
    t.onTurnStart('t')
    assert.doesNotThrow(() => t.onTurnText!('t', 'Hi'))
  } finally {
    console.error = error
    h.session.stop()
  }
})
