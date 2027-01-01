// A conversation that drives a chat through OpenAI Realtime: what `createVoiceChat` needs of this
// transport. The rest of its rules: voice-chat-live.test.ts.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVoiceChat } from '../dist/voice-session.js'
import { fakeRealtime } from './helpers/openai-realtime.ts'
import { fakeClock, settled } from './helpers/voice.ts'
import { ANSWER, chatOf, turn, until } from './helpers/voice-chat.ts'
import { taskChat } from './helpers/voice-tasks.ts'

const liveChat = async (c: Awaited<ReturnType<typeof chatOf>>, over: object = {}) => {
  const clock = fakeClock()
  const live = fakeRealtime(clock)
  const voice = createVoiceChat({
    chat: c.chat,
    transport: {
      kind: 'openai-realtime',
      credentials: async () => ({ apiKey: 'the-key' }),
      lang: 'en-US',
      WebSocket: live.WebSocket,
      createAudio: live.createAudio,
    },
    now: clock.now,
    setTimer: clock.setTimer,
    // One run at a time: what the tasks do over a live model is its own test.
    tasks: false,
    announce: true,
    ...over,
  })
  await voice.start()
  await live.hear(1000)
  const socket = () => live.sockets.at(-1)!
  const flush = async (ms = 0) => {
    if (ms) await live.hear(ms)
    for (let i = 0; i < 20; i++) {
      await turn()
      await clock.advance(0)
    }
    await settled()
  }
  return {
    voice,
    live,
    socket,
    flush,
    clock,
    async ask(text: string) {
      socket().start()
      await live.hear(400)
      socket().end(text)
      await flush(800)
    },
    async call(id: string, name: string, args: object = {}) {
      socket().call(id, name, args)
      socket().done()
      await flush()
    },
    outputs: () => socket().items.filter((i: any) => i.type === 'function_call_output') as any[],
  }
}

test('a request runs, and its result is told', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.call('c1', 'request')
  for (let i = 0; i < 300 && !h.outputs().length; i++) await h.flush(20)
  assert.match(h.outputs()[0].output, /finished/)
  assert.ok(h.socket().answering, 'a new response')
  assert.equal(c.said()[0], 'user: write the notes')
  h.voice.dispose()
  c.chat.dispose()
})

test('not_for_me is silent, and its words go nowhere', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('the news, write it down')
  const before = h.socket().responses.length
  await h.call('n1', 'not_for_me')
  await h.flush(12_000)
  assert.match(h.outputs()[0].output, /ignored/)
  assert.equal(h.socket().responses.length, before, 'it is not asked to speak')
  assert.equal(h.voice.getSnapshot().overheard?.text, 'the news, write it down')
  await h.ask('write the notes')
  await h.call('c1', 'request')
  for (let i = 0; i < 300 && h.outputs().length < 2; i++) await h.flush(20)
  assert.equal(c.said()[0], 'user: write the notes')
  h.voice.dispose()
  c.chat.dispose()
})

test('another name is the next connection\u2019s', async () => {
  const c = await chatOf()
  const h = await liveChat(c, { assistantName: 'Nova' })
  assert.match(JSON.stringify(h.socket().setup), /Your name is .{1,3}Nova/)
  h.voice.setAssistantName('Vega')
  h.socket().drop(1006)
  await h.flush(5000)
  assert.ok(h.live.sockets.length > 1)
  assert.match(JSON.stringify(h.socket().setup), /Your name is .{1,3}Vega/)
  h.voice.dispose()
  c.chat.dispose()
})

test('a bare stop stops the task at once', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  h.socket().call('c1', 'request')
  h.socket().done()
  for (let i = 0; i < 50 && !c.chat.getSnapshot().isRunning; i++) await turn()
  assert.ok(c.chat.getSnapshot().isRunning)
  h.socket().start()
  await h.live.hear(400)
  h.socket().end('stop')
  await h.flush(800)
  assert.equal(c.chat.getSnapshot().isRunning, false)
  h.voice.dispose()
  c.chat.dispose()
})

test('each live model gets a microphone of its own rate', async () => {
  const kept = { AudioContext: globalThis.AudioContext }
  const code: string[] = []
  class FakeContext {
    state = 'running'
    resume = async () => {}
    close = async () => {}
    audioWorklet = {
      addModule: async (url: string) => {
        code.push(await (await fetch(url)).text())
        throw new Error('no sound here')
      },
    }
  }
  Object.assign(globalThis, { AudioContext: FakeContext })
  const stream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream
  try {
    for (const kind of ['openai-realtime', 'gemini-duplex', 'gemini-live'] as const) {
      const c = await chatOf()
      const voice = createVoiceChat({
        chat: c.chat,
        transport: {
          kind,
          credentials: async () => ({ apiKey: 'the-key' }),
          lang: 'en-US',
          getStream: async () => stream,
        },
      })
      await voice.start().catch(() => {})
      voice.dispose()
      c.chat.dispose()
    }
  } finally {
    Object.assign(globalThis, kept)
  }
  assert.deepEqual(
    code.map((text) => /sampleRate \/ (\d+)/.exec(text)?.[1]),
    ['24000', '16000', '16000'],
  )
})

test('background tasks run over it, with the functions as JSON Schema', async () => {
  const c = await taskChat()
  const h = await liveChat(c as never, { tasks: {} })
  const tools = h.socket().setup.tools as any[]
  assert.deepEqual(
    tools.map((f) => f.name),
    [
      'task_start',
      'task_status',
      'task_steer',
      'task_stop',
      'task_result',
      'answer_question',
      'autopilot_off',
      'not_for_me',
    ],
  )
  // OpenAI takes JSON Schema, not Google's spelling of it.
  assert.equal(tools[0].parameters.type, 'object')
  assert.equal(tools[0].parameters.properties.title.type, 'string')
  assert.equal(tools[3].parameters.properties.all.type, 'boolean')
  await h.ask('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  assert.equal(JSON.parse(h.outputs()[0].output).ok, true)
  await until(
    () => {
      void h.clock.advance(0)
      return h.voice.getSnapshot().tasks[0]?.state === 'done'
    },
    'the task done',
    5000,
  )
  assert.deepEqual(c.ran, ['fs_write notes'])
  h.voice.dispose()
  c.chat.dispose()
})
