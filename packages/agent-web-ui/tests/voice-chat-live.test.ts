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
import { ANSWER, chatOf, fakeChat, turn, until } from './helpers/voice-chat.ts'

type Chat = Awaited<ReturnType<typeof chatOf>>
type Over = Omit<Partial<VoiceChatOptions>, 'chat' | 'transport'> & {
  /** What the app itself says is made by a call, and heard at once. */
  reads?: true
}

const liveChat = async (
  c: Pick<Chat, 'chat'>,
  { reads, ...over }: Over = {},
  instructions?: string,
  thinkingLevel?: 'minimal' | 'low',
) => {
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
      ...(thinkingLevel ? { thinkingLevel } : {}),
      ...(reads ? { synthesize: async (text) => new Blob([text.slice(0, 20)]) } : {}),
    },
    now: clock.now,
    setTimer: clock.setTimer,
    tasks: false,
    announce: true,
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
    /** What the app says is heard to its end. (The server dates speech by the sound it was sent.) */
    async reads() {
      await live.hear(3000)
      await flush()
    },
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

test('the model is told to report only what happened, and what it may call', async () => {
  const c = await chatOf()
  const h = await liveChat(c, {}, 'Call me Sam.')
  const { setup } = h.socket()
  const text = setup.systemInstruction.parts[0].text as string
  assert.match(text, /Report only what a function's result says/)
  assert.match(text, /Do not ask the person to confirm/)
  assert.match(text, /say in one short sentence what was done/)
  assert.ok(text.endsWith('Call me Sam.'))
  assert.deepEqual(
    setup.tools[0].functionDeclarations.map((f: any) => [f.name, f.behavior, !!f.parameters]),
    ['request', 'status', 'stop', 'autopilot_off', 'not_for_me'].map((name) => [
      name,
      'NON_BLOCKING',
      false,
    ]),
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
    // In a talk with others, words nothing was done with are not kept: see below.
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

test('a yes said during the wait is no word for the run, also when the model passes it on', async () => {
  const c = await chatOf()
  const h = await announced(c)
  await h.ask('yes, send it')
  await h.call('c2', 'request')
  await until(() => h.result('c2') !== undefined, 'the answer to the model')
  assert.equal(h.result('c2')!.state, 'waiting for approval')
  await h.flush(10_000)
  assert.deepEqual(c.kit.ran, [], 'guard: not allowed by it')
  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await until(() => c.kit.ran.length === 1 && !c.chat.getSnapshot().isRunning, 'the run')
  assert.ok(!c.calls.some((call) => call.user.includes('send it')), 'nothing was steered')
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

// ── one of those talking, not an executor of what it hears ──

/** What the model was answered, as it went over the wire. */
const responses = (h: Awaited<ReturnType<typeof liveChat>>) =>
  h.socket().messages.flatMap((m) => m.toolResponse?.functionResponses ?? []) as any[]

const setupOf = (h: Awaited<ReturnType<typeof liveChat>>) => {
  const { setup } = h.socket()
  return {
    text: setup.systemInstruction.parts[0].text as string,
    functions: setup.tools[0].functionDeclarations as any[],
  }
}

test('addressed: the model is told it takes part in a talk, and by which name', async () => {
  const c = await chatOf()
  const h = await liveChat(c, { assistantName: 'Nova' })
  const { text, functions } = setupOf(h)
  assert.match(text, /You are the voice of an app's assistant\. Your name is "Nova"/)
  assert.match(text, /Act and speak only when you are spoken to/)
  assert.match(text, /needs no name/)
  assert.match(text, /call not_for_me and say nothing/)
  assert.match(functions.find((f) => f.name === 'request').description, /call not_for_me/)
  assert.match(functions.find((f) => f.name === 'not_for_me').description, /say nothing/)
  assert.equal(h.voice.getSnapshot().assistantName, 'Nova')
  h.voice.dispose()

  const plain = await liveChat(c)
  assert.match(setupOf(plain).text, /You are the voice of an app's assistant\. You do not/)
  assert.equal(setupOf(plain).text.includes('Your name is'), false)
  assert.equal('assistantName' in plain.voice.getSnapshot(), false)
  plain.voice.dispose()

  const all = await liveChat(c, { listenFor: 'everything' })
  assert.equal(setupOf(all).text.includes('not_for_me'), false)
  assert.equal(
    setupOf(all).functions.some((f) => f.name === 'not_for_me'),
    false,
  )
  assert.equal(setupOf(all).text.includes('spoken to'), false)
  all.voice.dispose()
  c.chat.dispose()
})

test('addressed: another name is the next connection’s', async () => {
  const c = await chatOf()
  const h = await liveChat(c, { assistantName: 'Nova' })
  h.voice.setAssistantName('Вега')
  assert.equal(h.voice.getSnapshot().assistantName, 'Вега')
  h.voice.stop()
  await h.voice.start()
  const { setup } = h.live.sockets.at(-1)!
  assert.match(setup.systemInstruction.parts[0].text, /Your name is "Вега"/)
  h.voice.dispose()
  c.chat.dispose()
})

test('not_for_me is answered silently: nothing runs, nothing is said or kept', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('what time is it')
  await h.answer('Noon.')
  await h.ask('and now the news, write it down')
  // Against its instructions it says something too: no answer to keep.
  h.socket().speak('Okay.', 300)
  h.socket().call('n1', 'not_for_me')
  h.socket().done()
  await h.flush(400)
  await h.flush(2000)
  assert.deepEqual(
    responses(h).map((r) => [r.id, r.name, r.scheduling]),
    [['n1', 'not_for_me', 'SILENT']],
  )
  assert.equal(h.voice.getSnapshot().overheard?.text, 'and now the news, write it down')
  await until(() => c.said().length === 2, 'the exchange before')
  assert.deepEqual(c.said(), ['user: what time is it', 'assistant: Noon.'])
  h.voice.stop()
  await h.flush()
  assert.equal(h.voice.getSnapshot().overheard, undefined)
  assert.equal(c.said().length, 2)
  assert.equal((await c.remembered()).join('\n').includes('the news'), false)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('not_for_me of a model that thinks gets no answer: Google takes no scheduling from it', async () => {
  const c = await chatOf()
  const h = await liveChat(c, {}, undefined, 'low')
  await h.ask('the news at nine')
  await h.call('n1', 'not_for_me')
  assert.deepEqual(responses(h), [])
  assert.equal(h.voice.getSnapshot().overheard?.text, 'the news at nine')
  h.voice.dispose()
  c.chat.dispose()
})

test('words the model did nothing with are not sent with later ones, nor kept', async () => {
  for (const listenFor of ['addressed', 'everything'] as const) {
    const c = await chatOf()
    const h = await liveChat(c, { listenFor })
    await h.ask('blah blah')
    await h.flush(9000)
    await h.ask('write the notes')
    await h.call('c1', 'request')
    await until(() => h.result('c1') !== undefined, 'the result')
    assert.equal(
      c.said()[0],
      listenFor === 'addressed' ? 'user: write the notes' : 'user: blah blah write the notes',
    )
    await h.ask('mumble')
    h.voice.stop()
    await h.flush()
    assert.equal(c.said().includes('user: mumble'), listenFor === 'everything', listenFor)
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('a bare “stop” is taken at once, before the model calls anything', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  c.kit.hold()
  await h.ask('write the notes')
  await h.call('c1', 'request')
  await until(() => c.kit.ran.length === 1, 'the tool')
  await h.ask('stop')
  await h.flush()
  await until(() => !c.chat.getSnapshot().isRunning, 'stopped')
  assert.ok(c.said().includes('user: stop'))
  // What the model then asks for is told what came of it.
  await h.call('c2', 'stop')
  await until(() => h.result('c2') !== undefined, 'the outcome')
  assert.equal(h.result('c2')!.state, 'stopped')
  c.kit.release()
  h.voice.dispose()
  c.chat.dispose()
})

test('what was overheard goes to the agent on the person’s press, and its answer is said', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('write the notes')
  await h.call('n1', 'not_for_me')
  const { id } = h.voice.getSnapshot().overheard!
  assert.equal(h.voice.sendOverheard('another'), false)
  assert.equal(h.voice.sendOverheard(id), true)
  assert.equal(h.voice.getSnapshot().overheard, undefined)
  assert.equal(h.voice.sendOverheard(id), false, 'once')
  // The autopilot allows the write on the conversation's own clock.
  for (let i = 0; i < 200 && c.chat.getSnapshot().isRunning; i++) await h.flush()
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  assert.deepEqual(c.said(), ['user: write the notes', `assistant: ${ANSWER}`])
  // Said by a reader of its own, word for word.
  await until(() => h.live.sockets.length === 2, 'the reader')
  await h.flush()
  assert.match(JSON.stringify(h.live.sockets[1].messages), /It is done\. Anything else\?/)
  h.voice.dispose()
  c.chat.dispose()
})

test('guard: an option that is a stop phrase answers the question, whatever the model calls', async () => {
  for (const name of ['request', 'stop']) {
    const c = await chatOf({ askUser: true })
    const h = await liveChat(c, { reads: true, words: { stopPhrases: ['stop', 'london'] } })
    await h.ask('choose a city')
    await h.call('c1', 'request')
    await until(() => c.chat.getSnapshot().pendingQuestions.length === 1, 'the question')
    await h.reads()
    await h.ask('London')
    assert.ok(c.chat.getSnapshot().isRunning, `${name}: the run goes on`)
    await h.call('c2', name)
    assert.equal(h.result('c2')!.note, 'The answer was passed to the task.', name)
    await until(() => h.result('c1') !== undefined, 'the result')
    assert.equal(h.result('c1')!.state, 'finished', name)
    assert.ok(c.calls.some((call) => call.results.some((r) => r.includes('London'))))
    h.voice.dispose()
    c.chat.dispose()
  }
})

/** Questions with "Stop" among their options, one after another, over a live model. */
const stopOptions = async (isRunning: boolean) => {
  const f = fakeChat({ isRunning })
  const done: string[] = []
  f.chat.answerQuestion = (id) => {
    done.push(id)
    f.set({ pendingQuestions: [] })
    return true
  }
  f.chat.stop = () => {
    done.push('stopped')
    f.set({ isRunning: false, pendingQuestions: [] })
  }
  const h = await liveChat(f, { reads: true })
  const ask = async (id: string) => {
    const options = [{ label: 'Go on' }, { label: 'Stop' }]
    const question = { id, question: `${id}?`, options, multiple: false, allowOther: false }
    f.set({ pendingQuestions: [question] as never })
    await h.reads()
  }
  return { f, h, done, ask }
}

test('guard: live: a stop phrase answers one question: said again it stops at once', async () => {
  // Also when the model did nothing with the first one.
  for (const calls of [true, false]) {
    const { h, done, ask } = await stopOptions(true)
    await ask('q1')
    await h.ask('stop')
    if (calls) {
      await h.call('c1', 'request')
      await ask('q2')
    }
    assert.deepEqual(done, calls ? ['q1'] : [])
    await h.ask('stop')
    await h.flush()
    assert.deepEqual(done, calls ? ['q1', 'stopped'] : ['stopped'])
    h.voice.dispose()
  }
})

test('guard: live: nor does a function answer another question with a stop phrase', async () => {
  for (const name of ['request', 'stop']) {
    // No run of the chat goes: "stop" is not taken before the model calls.
    const { h, done, ask } = await stopOptions(false)
    await ask('q1')
    await h.ask('stop')
    await h.call('c1', name)
    await ask('q2')
    await h.ask('stop')
    await h.call('c2', name)
    assert.deepEqual(done, ['q1'], name)
    assert.equal(h.result('c2')!.state, 'nothing running', name)
    await h.answer('Nothing is running.')
    // Other words, and it is an answer again.
    await h.ask('go on')
    await h.call('c3', 'request')
    await ask('q3')
    await h.ask('stop')
    await h.call('c4', name)
    assert.deepEqual(done, ['q1', 'q2', 'q3'], name)
    h.voice.dispose()
  }
})

test('guard: live: a stop phrase said before a question was read out does not answer it', async () => {
  for (const name of ['request', 'stop']) {
    const { f, h, done, ask } = await stopOptions(true)
    await ask('q1')
    await h.ask('stop')
    // Answered on the screen before the model calls, and another one is asked.
    f.set({ pendingQuestions: [] })
    await ask('q2')
    await h.call('c1', name)
    assert.deepEqual(done, ['stopped'], name)
    h.voice.dispose()
  }
})

test('guard: with a question waiting, a stop phrase that is no option of it stops at once', async () => {
  const c = await chatOf({ askUser: true })
  const h = await liveChat(c)
  await h.ask('choose a city')
  await h.call('c1', 'request')
  await until(() => c.chat.getSnapshot().pendingQuestions.length === 1, 'the question')
  await h.flush()
  await h.ask('stop')
  await until(() => !c.chat.getSnapshot().isRunning, 'the stop')
  h.voice.dispose()
  c.chat.dispose()
})

test('the model’s voice spoken over in a chat dies away; memory keeps what was heard', async () => {
  const c = await chatOf()
  const h = await liveChat(c)
  await h.ask('Tell me about tea')
  h.socket().speak('Tea is drunk in the morning. ', 2000)
  await h.live.hear(520)
  h.socket().start(h.socket().audioMs)
  assert.deepEqual(h.live.audio.fades, [150])
  await h.flush(5000)
  const [answer] = (await c.remembered()).filter((m) => m.startsWith('assistant'))
  assert.match(answer ?? '', /^assistant: Tea/)
  assert.match(answer!, /stopped before it was all said[^]*did not hear the rest/)
  assert.deepEqual(
    c.said().filter((m) => m.includes('stopped before')),
    [],
    'not on the screen',
  )
  await h.voice.stop()
})

test('the live model is told the chat’s own language, and a change of it mid-talk', async () => {
  const c = await chatOf()
  assert.equal(c.chat.setChatLanguage('es-ES'), true)
  const h = await liveChat(c)
  assert.deepEqual(h.socket().setup.inputAudioTranscription, { languageCodes: ['es-ES'] })
  c.chat.setChatLanguage('de-DE')
  await h.flush(500)
  const second = h.live.sockets[1]
  assert.deepEqual(second.setup.inputAudioTranscription, { languageCodes: ['de-DE'] })
  assert.equal(second.setup.generationConfig.speechConfig.languageCode, 'de-DE')
  // Back to the app's: the conversation's own `lang` again.
  c.chat.setChatLanguage('app')
  await h.flush(500)
  assert.deepEqual(h.live.sockets[2].setup.inputAudioTranscription, { languageCodes: ['en-US'] })
  h.voice.dispose()
  c.chat.dispose()
})
