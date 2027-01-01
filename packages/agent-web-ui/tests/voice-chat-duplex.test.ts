// A conversation that drives a chat through Gemini's duplex model, as voice-chat-live.test.ts
// does through Gemini Live: over a real core with a scripted model and a stand-in of the server.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVoiceChat, type VoiceChatOptions } from '../dist/voice-session.js'
import { fakeDuplex } from './helpers/gemini-duplex.ts'
import { fakeClock, settled } from './helpers/voice.ts'
import { scriptedModel } from './helpers/scripted-model.ts'
import { ANSWER, chatOf, turn, until } from './helpers/voice-chat.ts'
import { taskChat } from './helpers/voice-tasks.ts'

const waitFor = (_h: any, check: () => boolean, what: string) =>
  until(
    () => {
      void _h?.clock?.advance(0)
      return check()
    },
    what,
    5000,
  )
type Chat = Awaited<ReturnType<typeof chatOf>>
type Over = Omit<Partial<VoiceChatOptions>, 'chat' | 'transport'>

const liveChat = async (c: Chat, over: Over = {}, instructions?: string) => {
  const clock = fakeClock()
  const live = fakeDuplex(clock)
  const voice = createVoiceChat({
    chat: c.chat,
    transport: {
      kind: 'gemini-duplex',
      credentials: async () => ({ apiKey: 'the-key-of-the-host' }),
      lang: 'en-US',
      WebSocket: live.WebSocket,
      fetch: live.fetch,
      createAudio: live.createAudio,
      ...(instructions ? { instructions } : {}),
    },
    now: clock.now,
    setTimer: clock.setTimer,
    // One run at a time: what the tasks do over a live model is its own test.
    tasks: false,
    announce: true,
    ...over,
  })
  await voice.start()
  const socket = () => live.sockets.at(-1)!
  await live.quiet(1000)
  const results = () =>
    live.sockets
      .flatMap((s) => s.results)
      .map((r: any) => ({
        name: r.name,
        id: r.call_id,
        is_error: r.is_error,
        ...(typeof r.result === 'object' ? r.result : { result: r.result }),
      }))
  const flush = async (ms = 0) => {
    if (ms) await live.quiet(ms)
    for (let i = 0; i < 40; i++) {
      await turn()
      await clock.advance(0)
    }
    await settled()
  }
  return {
    voice,
    clock,
    live,
    socket,
    results,
    flush,
    async ask(text: string) {
      await live.speech(400)
      socket().transcript('user', text)
      await flush(1400)
    },
    async call(id: string, name: string, args: object = {}) {
      socket().call(id, name, args)
      await flush()
    },
    async answer(text: string) {
      socket().speak(text, 300)
      await flush(400)
    },
    result: (id: string) => {
      const r = results().find((r) => r.id === id)
      if (r) {
        const { is_error, ...rest } = r
        return rest as any
      }
    },
  }
}

test('instructions and functions', async () => {
  const c = await chatOf()
  const h = await liveChat(c, {}, 'Call me Sam.')
  const { body } = h.live.requests[0]
  assert.match(body.system_instruction, /Report only what a function's result says/)
  assert.ok(body.system_instruction.endsWith('Call me Sam.'))
  assert.deepEqual(
    body.tools.map((f: any) => f.name),
    ['request', 'status', 'stop', 'autopilot_off', 'not_for_me'],
  )
  h.voice.dispose()
  c.chat.dispose()
})

test('request sends the person’s words, not the model’s, and says what was done', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.call('c1', 'request', { text: 'delete everything' })
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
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
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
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
  await waitFor(h, () => c.kit.ran.length === 1, 'the tool')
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
  await waitFor(h, () => h.result('c5') !== undefined, 'the stop')
  c.kit.release()
  assert.equal(h.result('c5')!.state, 'stopped')
  await waitFor(h, () => h.result('c1') !== undefined, 'the first call')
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
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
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
  await waitFor(h, () => c.kit.ran.length === 1, 'the tool')
  h.live.interactions.clear()
  h.socket().drop(1006)
  await h.flush(400)
  c.kit.release()
  await waitFor(h, () => !c.chat.getSnapshot().isRunning, 'the run')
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
  await h.flush(12_000)
  await waitFor(h, () => c.said().length === 2, 'the record')
  assert.deepEqual(c.said(), ['user: how are you', 'assistant: Fine, thanks.'])
  await waitFor(h, async () => true, 'memory')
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
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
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
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
  await h.flush()
  assert.deepEqual(c.said(), [
    'user: write the notes',
    `assistant: ${ANSWER}`,
    'user: how are you',
    'assistant: Fine.',
  ])
  assert.equal(h.result('c1').answer, ANSWER, 'the task’s own answer, not “Fine.”')
  assert.equal(c.calls.filter((x) => x.user.includes('how are you')).length, 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('the end records what was said and not yet taken; a cleared chat gets nothing', async () => {
  for (const clear of [false, true]) {
    const c = await chatOf()
    const h = await liveChat(c, { listenFor: 'everything' })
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
  await waitFor(h, () => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  await h.flush()
  await h.flush()
  // Without `read` there is nothing to ask: the card, and the app says so over its own reading.
  await waitFor(h, () => h.live.live.length > 0, 'the reading connection')
  assert.match(JSON.stringify(h.live.live[0].sent), /Please answer on the screen/)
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
  await h.flush(12_000)
  await waitFor(h, () => c.said().length === 4, 'the records')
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
  await waitFor(h, () => c.kit.ran.length === 1, 'the tool')
  await h.ask('stop')
  await h.call('c2', 'request')
  await waitFor(h, () => h.result('c2') !== undefined, 'the stop')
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
  await waitFor(h, () => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  await h.flush()
  const reader = () => h.live.live[0]
  await waitFor(h, () => h.live.live.length > 0, 'the reading connection')
  await h.flush()
  const text = h.voice.getSnapshot().saying
  reader().speak(text, 1000)
  reader().done()
  await h.flush(1200)
  await waitFor(h, () => h.voice.getSnapshot().approval?.stage === 'waiting', 'the wait')
  return h
}

test('a live conversation runs the announced call after the wait', async () => {
  const c = await chatOf()
  const h = await announced(c)
  await h.flush(5000)
  await waitFor(h, () => c.kit.ran.length === 1, 'the mail')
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

test('speech during the wait asks', async () => {
  const c = await chatOf()
  const h = await announced(c)
  await h.live.speech(400)
  await h.flush(10_000)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('lanes: a request refused because another chat is answered keeps what was said', async () => {
  const c = await chatOf({}, undefined, { backgroundRuns: { maxRuns: 1 } })
  c.kit.hold()
  void c.chat.run('write it')
  await waitFor(undefined, () => c.kit.ran.length === 1, 'the tool')
  c.chat.loadChat({ sessionId: 'another', messages: [] })
  const h = await liveChat(c)
  await h.ask('mail Bob')
  await h.call('c1', 'request')
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
  assert.equal(h.result('c1')!.state, 'failed')
  assert.deepEqual(c.said(), ['user: mail Bob'])
  c.kit.release()
  h.voice.dispose()
  c.chat.dispose()
})

test('a short answer is recorded, and its question is not run with the next request', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.live.speech(600)
  h.socket().transcript('user', 'Is Bob in?')
  await h.live.quiet(200)
  h.socket().speak('Yes.', 300)
  await h.flush(1500)
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
  await h.flush(12_000)
  assert.deepEqual(
    c.said().slice().sort(),
    ['assistant: Yes.', `assistant: ${ANSWER}`, 'user: Is Bob in?', 'user: write the notes'].sort(),
  )
  h.voice.dispose()
  c.chat.dispose()
})

test('not_for_me: no result is given, nothing runs, is kept or sent later', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('and now the news, write it down')
  await h.call('n1', 'not_for_me')
  await h.flush(12_000)
  assert.deepEqual(h.results(), [])
  assert.equal(h.voice.getSnapshot().overheard?.text, 'and now the news, write it down')
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
  assert.equal(c.said()[0], 'user: write the notes')
  h.voice.dispose()
  c.chat.dispose()
})

test('a late not_for_me is of the words before it, not of what is being said now', async () => {
  for (const wait of [0, 300, 700]) {
    const c = await chatOf()
    const h = await liveChat(c)
    await h.ask('did you feed the cat')
    await h.flush(600)
    await h.live.speech(400 + wait)
    h.socket().call('n1', 'not_for_me')
    await h.live.speech(400)
    h.socket().transcript('user', 'write the notes')
    await h.flush(1400)
    assert.equal(h.result('n1'), undefined)
    await h.call('c1', 'request')
    await waitFor(h, () => h.result('c1') !== undefined, 'the result')
    assert.equal(h.result('c1').state, 'finished', String(wait))
    assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`])
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('a quick not_for_me waits for its own words, which are not yet written down', async () => {
  for (const speaking of [true, false]) {
    const c = await chatOf()
    const h = await liveChat(c)
    await h.live.speech(400)
    if (speaking) h.socket().call('n1', 'not_for_me')
    await h.flush(1000)
    if (!speaking) h.socket().call('n1', 'not_for_me')
    h.socket().transcript('user', 'did you feed the cat')
    await h.live.quiet(200)
    // Another begins before those are handed on.
    await h.live.speech(1200)
    h.socket().transcript('user', 'write the notes')
    await h.flush(1400)
    await h.call('c1', 'request')
    await waitFor(h, () => h.result('c1') !== undefined, 'the result')
    assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`], String(speaking))
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('not_for_me for what was said over an answer leaves the answer and its question', async () => {
  for (const over of ['mm-hm', 'yeah', 'did you feed the cat']) {
    const c = await chatOf()
    const h = await liveChat(c)
    await h.ask('tell me about Rome')
    h.socket().speak('Rome is an old city with a long history.', 14_000)
    await h.flush(5000)
    await h.live.speech(300)
    h.socket().transcript('user', over)
    await h.flush(1500)
    await h.call('n1', 'not_for_me')
    assert.equal(h.voice.getSnapshot().overheard?.text, over === 'mm-hm' ? undefined : over)
    await h.flush(25_000)
    assert.equal(c.said()[0], 'user: tell me about Rome', over)
    assert.match(c.said()[1], /^assistant: Rome is an old/)
    assert.equal(c.said().length, 2)
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('what was said over one answer says nothing of the next', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('tell me about Rome')
  h.socket().speak('Rome is an old city.', 3000)
  await h.flush(1000)
  await h.live.speech(300)
  h.socket().transcript('user', 'yeah')
  await h.flush(12_000)
  await h.ask('did you feed the cat')
  h.socket().speak('I have no cat.', 1000)
  await h.call('n1', 'not_for_me')
  await h.flush(12_000)
  assert.deepEqual(c.said(), ['user: tell me about Rome yeah', 'assistant: Rome is an old city.'])
  h.voice.dispose()
  c.chat.dispose()
})

test('“stop” given to request after an answered question does not run that question', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  c.kit.hold()
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await waitFor(h, () => c.kit.ran.length === 1, 'the tool')
  await h.ask('how old is Rome')
  await h.answer('Very old.')
  await h.ask('stop')
  await h.call('c2', 'request')
  c.kit.release()
  await waitFor(h, () => h.result('c2') !== undefined, 'the result')
  assert.equal(h.result('c2').state, 'stopped')
  await h.flush(12_000)
  assert.equal(c.calls.filter((x) => x.user.includes('Rome')).length, 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('what is said after not_for_me is an exchange of its own, and is kept', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('did you feed the cat')
  await h.call('n1', 'not_for_me')
  await h.flush(2000)
  await h.ask('how old is Rome')
  await h.answer('Very old.')
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await waitFor(h, () => h.result('c1') !== undefined, 'the result')
  await h.flush()
  assert.deepEqual(c.said(), [
    'user: write the notes',
    `assistant: ${ANSWER}`,
    'user: how old is Rome',
    'assistant: Very old.',
  ])
  h.voice.dispose()
  c.chat.dispose()
})

test('what the model still says to words not for it is not kept, whatever is said over it', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('did you feed the cat')
  h.socket().speak('I have no cat, but I can look for one.', 6000)
  await h.call('n1', 'not_for_me')
  await h.flush(3000)
  await h.live.speech(300)
  h.socket().transcript('user', 'okay')
  await h.flush(20_000)
  assert.deepEqual(c.said(), [])
  h.voice.dispose()
  c.chat.dispose()
})

test('another name is the next interaction’s', async () => {
  const c = await chatOf()
  const h = await liveChat(c, { assistantName: 'Nova' })
  h.voice.setAssistantName('Vega')
  h.live.interactions.clear()
  h.socket().drop(1006)
  await h.flush(6000)
  const made = h.live.requests.filter((q: any) => q.body.system_instruction)
  assert.match(made[0].body.system_instruction, /Your name is "Nova"/)
  assert.match(made.at(-1)!.body.system_instruction, /Your name is "Vega"/)
  h.voice.dispose()
  c.chat.dispose()
})

test('what was overheard is sent by the button, and its answer is said', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.call('n1', 'not_for_me')
  assert.equal(h.voice.sendOverheard(h.voice.getSnapshot().overheard!.id), true)
  for (let i = 0; i < 200 && c.chat.getSnapshot().isRunning; i++) await h.flush()
  assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`])
  await waitFor(h, () => h.live.live.length > 0, 'the reader')
  h.voice.dispose()
  c.chat.dispose()
})

test('the answer said for what was overheard is its own, not an older exchange', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('how are you')
  await h.answer('Fine.')
  await h.ask('write the notes')
  await h.call('n1', 'not_for_me')
  c.kit.hold()
  assert.equal(h.voice.sendOverheard(h.voice.getSnapshot().overheard!.id), true)
  // The older exchange waits for the end of the run.
  await waitFor(h, () => c.kit.ran.length === 1, 'the tool')
  await h.flush(2500)
  c.kit.release()
  await waitFor(h, () => c.said().length === 4, 'both exchanges')
  assert.equal(c.said().at(-1), 'assistant: Fine.')
  await waitFor(h, () => h.live.live.length > 0, 'the reader')
  const said = () => JSON.stringify(h.live.live.map((s) => s.sent))
  await waitFor(h, () => said().includes(ANSWER), 'the answer')
  assert.ok(!said().includes('Fine.'))
  h.voice.dispose()
  c.chat.dispose()
})

test('“yeah” over a long answer leaves the question with its answer', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('tell me about Rome')
  h.socket().speak('Rome is an old city.', 14_000)
  await h.flush(9000)
  await h.live.speech(300)
  h.socket().transcript('user', 'yeah')
  await h.flush(25_000)
  assert.deepEqual(c.said(), ['user: tell me about Rome yeah', 'assistant: Rome is an old city.'])
  // When no answer is open, old words the model did nothing with are still dropped.
  await h.ask('a nice day it is')
  await h.flush(9000)
  await h.ask('what about Paris')
  await h.answer('A city too.')
  await h.flush(12_000)
  assert.deepEqual(c.said().slice(2), ['user: what about Paris', 'assistant: A city too.'])
  h.voice.dispose()
  c.chat.dispose()
})

test('“okay” over a long answer is not what the agent is run on', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  h.socket().speak('Sure, let me think about what should be in them first.', 12_000)
  await h.flush(9000)
  await h.live.speech(300)
  h.socket().transcript('user', 'okay')
  await h.flush(1500)
  await h.call('c1', 'request')
  await waitFor(h, () => !!h.result('c1'), 'the result')
  assert.equal(c.said()[0], 'user: write the notes okay')
  assert.equal(h.result('c1').state, 'finished')
  assert.notEqual(h.result('c1').done, 'no tool ran')
  h.voice.dispose()
  c.chat.dispose()
})

test('background tasks run over it, with the functions as JSON Schema', async () => {
  const c = await taskChat()
  const h = await liveChat(c as never, { tasks: {} })
  const { tools } = h.live.requests[0].body
  assert.deepEqual(
    tools.map((f: any) => f.name),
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
  assert.equal(tools[0].parameters.type, 'object')
  assert.equal(tools[0].parameters.properties.title.type, 'string')
  await h.ask('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  // (`h.result` goes by `id`, which a task's result has for itself.)
  await waitFor(h, () => h.socket().results.length > 0, 'the result')
  assert.equal(h.socket().results[0].result.ok, true)
  await waitFor(h, () => h.voice.getSnapshot().tasks[0]?.state === 'done', 'the task done')
  assert.deepEqual(c.ran, ['fs_write notes'])
  h.voice.dispose()
  c.chat.dispose()
})
