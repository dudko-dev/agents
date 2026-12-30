import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createGeminiLiveTransport,
  createVoiceSession,
  type VoiceSessionEvent,
} from '@dudko.dev/agent-web-ui/voice-session'
import { fakeLive } from '../../../packages/agent-web-ui/tests/helpers/gemini-live.ts'
import { fakeClock, settled } from '../../../packages/agent-web-ui/tests/helpers/voice.ts'
import { createAddress } from '../src/address.ts'
import { onlyWhenAddressed } from '../src/voice/addressed.ts'

// The real transport of Gemini Live, in Node, with a scripted server at the other end: that model
// answers whatever it hears, so what was not said to the bot has to be thrown away here.

const setup = async () => {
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
      { now: clock.now, opens: () => true },
    ),
    now: clock.now,
    setTimer: clock.setTimer,
    onEvent: (event) => events.push(event),
  })
  await session.start()
  await live.hear(1000)
  const socket = live.sockets[0]!
  let calls = 0
  return {
    clock,
    live,
    session,
    events,
    /** Somebody speaks; the model answers and calls a function, as it does to everything. */
    async hears(text: string) {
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
