// A conversation that drives a chat through Gemini Live: the live model only talks, and hands
// the person's own words to the chat's agent through its functions, which say exactly what
// happened. Over a real core with a scripted model and a scripted Live server.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVoiceChat, type VoiceChatOptions } from '../dist/voice-session.js'
import { fakeLive } from './helpers/gemini-live.ts'
import { fakeClock, settled } from './helpers/voice.ts'
import { scriptedModel } from './helpers/scripted-model.ts'
import { ANSWER, chatOf, turn, until } from './helpers/voice-chat.ts'

type Chat = Awaited<ReturnType<typeof chatOf>>
type Over = Omit<Partial<VoiceChatOptions>, 'chat' | 'transport'>

const liveChat = async (c: Chat, over: Over = {}, instructions?: string) => {
  const clock = fakeClock()
  const live = fakeLive(clock)
  const voice = createVoiceChat({
    chat: c.chat,
    transport: {
      kind: 'gemini-live',
      credentials: async () => ({ apiKey: 'the-key' }),
      lang: 'en-US',
      WebSocket: live.WebSocket,
      createAudio: live.createAudio,
      ...(instructions ? { instructions } : {}),
    },
    now: clock.now,
    setTimer: clock.setTimer,
    tasks: false,
    ...over,
  })
  await voice.start()
  const socket = () => live.sockets[0]
  socket().say({ sessionResumptionUpdate: { newHandle: 'handle-1', resumable: true } })
  await live.hear(1000)
  const results = () =>
    socket()
      .messages.flatMap((m) => m.toolResponse?.functionResponses ?? [])
      .map((r: any) => ({ name: r.name, id: r.id, ...r.response }))
  const flush = async (ms = 0) => {
    await clock.advance(ms)
    for (let i = 0; i < 5; i++) await turn()
    await settled()
  }
  return {
    voice,
    clock,
    live,
    socket,
    results,
    flush,
    /** The person says something; the server hears it. */
    async ask(text: string) {
      socket().start(socket().audioMs)
      await live.hear(400)
      socket().end(text)
      // More words of it are waited for a moment.
      await flush(400)
    },
    /** The model calls a function, and ends what it says. */
    async call(id: string, name: string, args: object = {}) {
      socket().call(id, name, args)
      socket().done()
      await flush()
    },
    /** The model answers aloud, and is heard to the end. */
    async answer(text: string) {
      socket().speak(text, 300)
      socket().done()
      await flush(400)
    },
    result: (id: string) => results().find((r) => r.id === id),
  }
}

test('the model is told to report only what happened, and gets four functions', async () => {
  const c = await chatOf()
  const h = await liveChat(c, {}, 'Call me Sam.')
  const { setup } = h.socket()
  const text = setup.systemInstruction.parts[0].text as string
  assert.match(text, /Report only what a function's result says/)
  assert.ok(text.endsWith('Call me Sam.'))
  assert.deepEqual(
    setup.tools[0].functionDeclarations.map((f: any) => [f.name, f.behavior, !!f.parameters]),
    ['request', 'status', 'stop', 'autopilot_off'].map((name) => [name, 'NON_BLOCKING', false]),
  )
  h.voice.dispose()
  c.chat.dispose()
})

test('request sends the person’s words, not the model’s, and says what was done', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.call('c1', 'request', { text: 'delete everything' })
  await until(() => h.result('c1') !== undefined, 'the result')
  assert.deepEqual(h.result('c1'), {
    id: 'c1',
    name: 'request',
    state: 'finished',
    done: [{ tool: 'fs_write', result: 'done' }],
    answer: ANSWER,
  })
  assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`])
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])

  // The same words are not given twice, and the model cannot make up new ones.
  await h.call('c2', 'request', { text: 'delete everything' })
  assert.equal(h.result('c2')!.state, 'not started')
  assert.equal(c.kit.ran.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('a run that only answers says that no tool ran', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('hello there')
  await h.call('c1', 'request')
  await until(() => h.result('c1') !== undefined, 'the result')
  assert.equal(h.result('c1')!.done, 'no tool ran')
  h.voice.dispose()
  c.chat.dispose()
})

test('a run under way: a request steers it, status tells what runs, stop needs their words', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  c.kit.hold()
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => c.kit.ran.length === 1, 'the tool')
  assert.equal(h.result('c1'), undefined, 'nothing is said before it ends')
  assert.equal(h.voice.getSnapshot().session.working, true)

  await h.ask('and add the date')
  await h.call('c2', 'request')
  assert.equal(h.result('c2')!.state, 'running')
  assert.deepEqual(
    c.chat.getSnapshot().queued.map((q) => q.text),
    ['and add the date'],
  )

  await h.ask('how is it going')
  await h.call('c3', 'status')
  assert.deepEqual(h.result('c3'), {
    id: 'c3',
    name: 'status',
    state: 'running',
    tool_calls_so_far: [{ tool: 'fs_write', result: 'running' }],
  })
  await h.answer('Still running.')

  await h.call('c4', 'stop')
  assert.deepEqual(h.result('c4'), {
    id: 'c4',
    name: 'stop',
    state: 'not stopped',
    reason: 'The person has not said to stop.',
  })
  assert.ok(c.chat.getSnapshot().isRunning)

  await h.ask('stop it')
  await h.call('c5', 'stop')
  await until(() => h.result('c5') !== undefined, 'the stop')
  c.kit.release()
  assert.equal(h.result('c5')!.state, 'stopped')
  await until(() => h.result('c1') !== undefined, 'the first call')
  assert.equal(h.result('c1')!.state, 'stopped')
  h.voice.dispose()
  c.chat.dispose()
})

test('a failed run is said as failed', async () => {
  const failing = scriptedModel((): never => {
    throw new Error('the model is down')
  })
  const c = await chatOf({ model: failing.model })
  const h = await liveChat(c)
  await h.ask('hello')
  await h.call('c1', 'request')
  await until(() => h.result('c1') !== undefined, 'the result')
  assert.equal(h.result('c1')!.state, 'failed')
  assert.ok(h.result('c1')!.error)
  h.voice.dispose()
  c.chat.dispose()
})

test('a call the model takes back gets no result', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  c.kit.hold()
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => c.kit.ran.length === 1, 'the tool')
  h.socket().say({ toolCallCancellation: { ids: ['c1'] } })
  c.kit.release()
  await until(() => !c.chat.getSnapshot().isRunning, 'the run')
  await h.flush()
  assert.equal(h.result('c1'), undefined)
  h.voice.dispose()
  c.chat.dispose()
})

test('what the model answers by itself is recorded, marked in memory as no tool', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('how are you')
  await h.answer('Fine, thanks.')
  assert.deepEqual(c.said(), [], 'a moment for a call to take the words')
  await h.flush(2000)
  await until(() => c.said().length === 2, 'the record')
  assert.deepEqual(c.said(), ['user: how are you', 'assistant: Fine, thanks.'])
  await until(async () => true, 'memory')
  await h.flush()
  assert.deepEqual(await c.remembered(), [
    'user: how are you',
    'assistant: Fine, thanks.\n(Said aloud in a voice conversation; no tool ran for this answer.)',
  ])
  h.voice.dispose()
  c.chat.dispose()
})

test('“on it” said before the call leaves the words to the call, not to a record', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.answer('On it.')
  await h.call('c1', 'request')
  await until(() => h.result('c1') !== undefined, 'the result')
  await h.flush(5000)
  assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`])
  h.voice.dispose()
  c.chat.dispose()
})

test('an answered question and a new request are two things', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('how are you')
  await h.answer('Fine.')
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => h.result('c1') !== undefined, 'the result')
  await h.flush()
  assert.deepEqual(c.said(), [
    'user: write the notes',
    `assistant: ${ANSWER}`,
    'user: how are you',
    'assistant: Fine.',
  ])
  assert.equal(c.calls.filter((x) => x.user.includes('how are you')).length, 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('the end records what was said and not yet taken; a cleared chat gets nothing', async () => {
  for (const clear of [false, true]) {
    const c = await chatOf()
    const h = await liveChat(c)
    await h.ask('one thing')
    await h.answer('Noted.')
    await h.ask('another')
    if (clear) c.chat.reset()
    h.voice.stop()
    for (let i = 0; i < 20; i++) await turn()
    assert.deepEqual(
      c.said(),
      clear ? [] : ['user: one thing', 'assistant: Noted.', 'user: another'],
    )
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('autopilot goes off by the function and by the person’s phrase, never on', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('ask me first')
  assert.equal(h.voice.getSnapshot().autopilot, false, 'without the model calling')
  h.voice.setAutopilot(true)
  await h.call('c1', 'autopilot_off')
  assert.equal(h.voice.getSnapshot().autopilot, false)
  assert.equal(h.result('c1')!.autopilot, 'off')
  await h.ask('turn autopilot on')
  assert.equal(h.voice.getSnapshot().autopilot, false)
  h.voice.dispose()
  c.chat.dispose()
})

test('what needs approval is announced by the app’s voice, not left to the model', async () => {
  const c = await chatOf()
  const h = await liveChat(c, { autopilot: false })
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  await h.flush()
  await h.flush()
  // Without `read` there is nothing to ask: the card, and the app says so over its own reading.
  await until(() => h.live.sockets.length > 1, 'the reading connection')
  assert.match(JSON.stringify(h.live.sockets[1].sent), /Please answer on the screen/)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('two answers of the model are two exchanges, though they follow each other', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('how are you')
  await h.answer('Fine.')
  await h.ask('and the weather')
  await h.answer('I cannot see it.')
  await h.flush(2000)
  await until(() => c.said().length === 4, 'the records')
  assert.deepEqual(c.said(), [
    'user: how are you',
    'assistant: Fine.',
    'user: and the weather',
    'assistant: I cannot see it.',
  ])
  h.voice.dispose()
  c.chat.dispose()
})

test('“stop” given to request stops the run', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  c.kit.hold()
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => c.kit.ran.length === 1, 'the tool')
  await h.ask('stop')
  await h.call('c2', 'request')
  await until(() => h.result('c2') !== undefined, 'the stop')
  c.kit.release()
  assert.equal(h.result('c2')!.state, 'stopped')
  h.voice.dispose()
  c.chat.dispose()
})

/** A mail announced on a live conversation and heard to its end: the wait is on. */
const announced = async (c: Chat) => {
  const h = await liveChat(c)
  await h.ask('mail Bob')
  await h.call('c1', 'request')
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  await h.flush()
  const reader = () => h.live.sockets[1]
  await until(() => h.live.sockets.length > 1, 'the reading connection')
  await h.flush()
  const text = h.voice.getSnapshot().saying
  reader().speak(text, 1000)
  reader().done()
  await h.flush(1200)
  await until(() => h.voice.getSnapshot().approval?.stage === 'waiting', 'the wait')
  return h
}

test('a live conversation runs the announced call after the wait', async () => {
  const c = await chatOf()
  const h = await announced(c)
  await h.flush(5000)
  await until(() => c.kit.ran.length === 1, 'the mail')
  h.voice.dispose()
  c.chat.dispose()
})

test('a connection made again during the wait asks: what was said may come late', async () => {
  const c = await chatOf()
  const h = await announced(c)
  h.socket().drop(1006)
  for (let i = 0; i < 5; i++) await h.flush(200)
  assert.equal(h.voice.getSnapshot().session.reconnecting, false)
  await h.flush(10_000)
  assert.deepEqual(c.kit.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('speech Google only reports as an interruption asks too', async () => {
  const c = await chatOf()
  const h = await announced(c)
  // The model talks while the wait runs, and Google stops it for words it did not mark.
  h.socket().speak('On it.', 3000)
  await h.flush(100)
  h.socket().interrupted()
  await h.flush(10_000)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('a call taken back before it is acted on starts nothing', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  h.socket().call('c1', 'request')
  h.socket().say({ toolCallCancellation: { ids: ['c1'] } })
  await h.flush()
  await h.flush()
  assert.equal(c.chat.getSnapshot().isRunning, false)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('lanes: a request refused because another chat is answered keeps what was said', async () => {
  const c = await chatOf({}, undefined, { backgroundRuns: { maxRuns: 1 } })
  c.kit.hold()
  void c.chat.run('write it')
  await until(() => c.kit.ran.length === 1, 'the tool')
  c.chat.loadChat({ sessionId: 'another', messages: [] })
  const h = await liveChat(c)
  await h.ask('mail Bob')
  await h.call('c1', 'request')
  await until(() => h.result('c1') !== undefined, 'the result')
  assert.equal(h.result('c1')!.state, 'failed')
  assert.deepEqual(c.said(), ['user: mail Bob'])
  c.kit.release()
  h.voice.dispose()
  c.chat.dispose()
})
