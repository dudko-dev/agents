import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createGeminiLiveTransport,
  createVoiceSession,
  type VoiceSessionEvent,
  type VoiceTransport,
  type VoiceTransportHandlers,
} from '@dudko.dev/agent-web-ui/voice-session'
import { fakeLive } from '../../../packages/agent-web-ui/tests/helpers/gemini-live.ts'
import { fakeClock, settled } from '../../../packages/agent-web-ui/tests/helpers/voice.ts'
import { createAddress } from '../src/address.ts'
import { NOT_ASKED, onlyWhenAddressed } from '../src/voice/addressed.ts'

// The real transport of Gemini Live, in Node, with a scripted server at the other end: that model
// answers whatever it hears, so what was not said to the bot has to be thrown away here.

const setup = async (ready = { now: true }) => {
  const clock = fakeClock()
  const live = fakeLive(clock)
  const events: VoiceSessionEvent[] = []
  const session = createVoiceSession({
    transport: onlyWhenAddressed(
      createGeminiLiveTransport({
        credentials: async () => ({ apiKey: 'k' }),
        lang: 'en-US',
        source: 'other',
        functions: [{ name: 'task_start' }],
        WebSocket: live.WebSocket,
        createAudio: live.createAudio,
        now: clock.now,
        setTimer: clock.setTimer,
      }),
      createAddress({ names: ['Nova'], exchangeMs: 5000 }),
      { now: clock.now, opens: () => true, ready: () => ready.now },
    ),
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (event) => events.push(event),
  })
  await session.start()
  await live.hear(1000)
  let calls = 0
  return {
    clock,
    live,
    socket: () => live.sockets.at(-1)!,
    session,
    events,
    /** Somebody speaks; the model answers and calls a function, as it does to everything. */
    async hears(text: string) {
      const socket = live.sockets.at(-1)!
      socket.start(socket.audioMs)
      await live.hear(400)
      socket.end(text)
      await settled()
      socket.call(`c${(calls += 1)}`, 'task_start', {})
      socket.speak('Sure.', 500)
      socket.done()
      await live.hear(1500)
    },
    given: () => live.audio.given.length,
    started: () => events.filter((e) => e.type === 'function-call').length,
  }
}

test('guard: Gemini’s answer to words that were not for the bot is not heard, its calls are not made', async () => {
  const t = await setup()
  await t.hears('let us send it to Bob')
  assert.deepEqual([t.given(), t.started()], [0, 0])
  assert.ok(
    t.events.some((e) => e.type === 'user'),
    'the words themselves are known',
  )
  t.session.dispose()
})

test('asked by its name it answers and acts, and the exchange goes on without the name', async () => {
  const t = await setup()
  await t.hears('Nova, send it to Bob')
  assert.deepEqual([t.given(), t.started()], [1, 1])
  await t.hears('and to Eve')
  assert.deepEqual([t.given(), t.started()], [2, 2])
  await t.live.hear(20_000)
  await t.hears('lunch, anyone?')
  assert.deepEqual([t.given(), t.started()], [2, 2])
  t.session.dispose()
})

test('guard: before it has said what it is, nothing is answered', async () => {
  const ready = { now: false }
  const t = await setup(ready)
  await t.hears('Nova, send it to Bob')
  assert.deepEqual([t.given(), t.started()], [0, 0])
  ready.now = true
  await t.hears('Nova, send it to Bob')
  assert.deepEqual([t.given(), t.started()], [1, 1])
  t.session.dispose()
})

test('guard: an answer to words that were lost with the connection is not heard, its calls are not made', async () => {
  const t = await setup()
  await t.hears('Nova, send it to Bob')
  const before = [t.given(), t.started()]
  await t.live.hear(20_000)
  const first = t.socket()
  first.say({ sessionResumptionUpdate: { newHandle: 'h', resumable: true } })
  first.start(first.audioMs)
  await t.live.hear(400)
  first.drop(1006)
  await t.live.hear(3000)
  const second = t.socket()
  assert.notEqual(second, first)
  second.call('lost', 'task_start', {})
  second.speak('Sure.', 500)
  second.done()
  await t.live.hear(1500)
  assert.deepEqual([t.given(), t.started()], before)
  await t.hears('Nova, send it to Bob')
  assert.deepEqual([t.given(), t.started()], [before[0]! + 1, before[1]! + 1], 'and it goes on')
  t.session.dispose()
})

test('guard: an answer that comes before any words is not heard, its calls are not made', async () => {
  const t = await setup()
  t.socket().call('early', 'task_start', {})
  await t.live.hear(1000)
  assert.equal(t.started(), 0, 'a call and no word')
  t.socket().speak('Sure.', 500)
  t.socket().done()
  await t.live.hear(1500)
  assert.deepEqual([t.given(), t.started()], [0, 0])
  t.session.dispose()
})

test('guard: a transport that calls a function unasked is answered no', async () => {
  let given: VoiceTransportHandlers | undefined
  const results: unknown[] = []
  const calls: string[] = []
  const transport = onlyWhenAddressed(
    {
      open: async (handlers) => void (given = handlers),
      respond() {},
      sendFunctionResult: (id, output) => void results.push([id, output]),
    } as Partial<VoiceTransport> as VoiceTransport,
    createAddress({ names: ['Nova'], exchangeMs: 0 }),
    { now: () => 0, opens: () => true, ready: () => true },
  )
  const handlers = {
    onTranscript: (id: string, text: string) =>
      transport.respond({ id, text, source: 'other' as const }),
    onFunctionCall: ({ id }: { id: string }) => void calls.push(id),
  } as Partial<VoiceTransportHandlers> as VoiceTransportHandlers
  await transport.open(handlers, { echoGuardMs: 0 })
  given!.onFunctionCall({ id: '1', name: 'task_start', arguments: {} })
  given!.onTranscript('a', 'Nova, go')
  given!.onFunctionCall({ id: '2', name: 'task_start', arguments: {} })
  assert.deepEqual([calls, results], [['2'], [['1', NOT_ASKED]]])
})

test('a noise after the words takes neither the call nor the answer from who asked', async () => {
  const t = await setup()
  // On a connection that was lost before.
  const first = t.socket()
  first.say({ sessionResumptionUpdate: { newHandle: 'h', resumable: true } })
  first.drop(1006)
  await t.live.hear(3000)
  const socket = t.socket()
  assert.notEqual(socket, first)
  const noise = async () => {
    socket.start(socket.audioMs)
    await t.live.hear(200)
    socket.end('')
    await t.live.hear(3400)
  }
  socket.start(socket.audioMs)
  await t.live.hear(400)
  socket.end('Nova, send it to Bob')
  await settled()
  await noise()
  socket.call('late', 'task_start', {})
  await settled()
  assert.equal(t.started(), 1)
  await noise()
  t.session.sendFunctionResult('late', { ok: true })
  await settled()
  socket.speak('It is done.', 500)
  socket.done()
  await t.live.hear(1500)
  assert.equal(t.given(), 1)
  t.session.dispose()
})
