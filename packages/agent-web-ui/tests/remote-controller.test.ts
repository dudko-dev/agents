// The controller of an agent on a server (`createRemoteAgentController`, `./controller`) against a
// scripted gateway (`helpers/scripted-gateway.ts`: the swarm gateway's routes, frames and errors,
// no model, no network): a turn's events reach the same snapshot as a local run's, a session is
// replayed from its stream, a dropped stream is resumed with Last-Event-ID (nothing twice), a
// parked approval is answered through POST and the resumed attempt replaces the parked one's
// copy of the step, stop, steering as a queued message, a session the gateway forgot, the methods
// that are not available, and dispose (the stream closed, no timer, no listener).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createRemoteAgentController,
  createInitialRemoteSnapshot,
  createSseParser,
  remoteEventScope,
  REPLAY_HOLD_MS,
  REPLAY_MAX_MS,
  REPLAY_QUIET_MS,
  type AgentController,
  type RemoteAgentOptions,
} from '../dist/controller.js'
import { createScriptedGateway, type ScriptedGateway } from './helpers/scripted-gateway.ts'

const BASE = 'https://gateway.test/agent'

/** Wait for a condition (a hang guard, never an expectation of time). */
const until = async (cond: () => boolean, what = 'condition'): Promise<void> => {
  for (let i = 0; i < 2000; i += 1) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 2))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const make = (
  gw: ScriptedGateway,
  extra: Partial<RemoteAgentOptions> = {},
): { chat: AgentController; sessions: (string | undefined)[] } => {
  const sessions: (string | undefined)[] = []
  const chat = createRemoteAgentController({
    baseUrl: BASE,
    fetch: gw.fetch,
    reconnect: { minMs: 0, maxMs: 5 },
    onSessionId: (id) => sessions.push(id),
    ...extra,
  })
  return { chat, sessions }
}

const texts = (chat: AgentController) =>
  chat.getSnapshot().messages.map((m) => `${m.role}:${m.content}`)

test('remote: the first message starts a session; the turn streams into the snapshot; run resolves with its answer', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat, sessions } = make(gw, {
    headers: async () => ({ authorization: 'Bearer visitor-token' }),
  })
  assert.equal(chat.getSnapshot().isReady, true)
  assert.equal(chat.agent, undefined)
  const done = chat.run('hello')
  // Shown at once, running.
  assert.equal(chat.getSnapshot().isRunning, true)
  assert.deepEqual(texts(chat), ['user:hello', 'assistant:'])
  const result = await done
  assert.equal(result?.final, 'You said: hello')
  assert.equal(result?.stopped, false)
  const snap = chat.getSnapshot()
  assert.equal(snap.isRunning, false)
  assert.equal(snap.isReady, true)
  assert.deepEqual(texts(chat), ['user:hello', 'assistant:You said: hello'])
  assert.equal(snap.totalUsage.totalTokens, 15)
  assert.deepEqual(sessions, ['session-1'])
  assert.equal(snap.sessionId, 'session-1')
  // The first POST carried the message and its id; every request the visitor's token.
  const create = gw.requests[0]!
  assert.equal(create.path, '/sessions')
  assert.equal((create.body as { message: string }).message, 'hello')
  assert.match((create.body as { id: string }).id, /^[A-Za-z0-9_-]{1,64}$/)
  assert.ok(gw.requests.every((r) => r.headers.authorization === 'Bearer visitor-token'))
  // A second message goes to the same session.
  await chat.run('again')
  assert.equal(gw.requests.filter((r) => r.path === '/sessions').length, 1)
  assert.ok(gw.requests.some((r) => r.path === '/sessions/session-1/messages'))
  assert.deepEqual(texts(chat).slice(-2), ['user:again', 'assistant:You said: again'])
  chat.dispose()
})

test('remote: thinking - each message carries the person’s level (off = none, auto = nothing); a level not offered is refused', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw, { thinking: 'high', thinkingLevels: ['auto', 'off', 'high'] })
  assert.equal(chat.getSnapshot().thinking, 'high')
  assert.deepEqual(chat.getSnapshot().thinkingLevels, ['auto', 'off', 'high'])
  await chat.run('hello')
  assert.equal((gw.requests[0]!.body as { thinking?: string }).thinking, 'high')
  assert.equal(chat.setThinking('off'), true)
  assert.equal(chat.getSnapshot().thinking, 'off')
  await chat.run('again')
  const posts = () => gw.requests.filter((r) => r.method === 'POST')
  assert.equal((posts().at(-1)!.body as { thinking?: string }).thinking, 'none')
  assert.equal(chat.setThinking('auto'), true)
  await chat.run('once more')
  assert.equal('thinking' in (posts().at(-1)!.body as object), false, "'auto' sends nothing")
  assert.equal(chat.setThinking('low'), false, 'not offered')
  assert.equal(chat.getSnapshot().thinking, 'auto')
  chat.dispose()
  assert.equal(chat.setThinking('high'), false)
})

test('remote: setThinkingLevels - a live chat offers other levels: the same session, a level no longer offered becomes auto, nothing posted until the next message', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw, { thinking: 'high', thinkingLevels: ['auto', 'low', 'high'] })
  await chat.run('hello')
  const requests = gw.requests.length
  let told = 0
  chat.subscribe(() => (told += 1))
  chat.setThinkingLevels(['auto', 'off', 'high'])
  assert.equal(chat.getSnapshot().thinking, 'high', 'still offered: kept')
  assert.deepEqual(chat.getSnapshot().thinkingLevels, ['auto', 'off', 'high'])
  assert.equal(told, 1)
  chat.setThinkingLevels(['auto', 'low'])
  assert.equal(chat.getSnapshot().thinking, 'auto')
  assert.deepEqual(chat.getSnapshot().thinkingLevels, ['auto', 'low'])
  assert.equal(gw.requests.length, requests, 'nothing sent')
  assert.equal(chat.getSnapshot().sessionId, 'session-1')
  assert.equal(chat.setThinking('high'), false, 'refused now')
  assert.equal(chat.setThinking('low'), true)
  await chat.run('again')
  const posts = gw.requests.filter((r) => r.method === 'POST')
  assert.equal(posts.at(-1)!.path, '/sessions/session-1/messages', 'the same session')
  assert.equal((posts.at(-1)!.body as { thinking?: string }).thinking, 'low')
  chat.dispose()
  const frozen = chat.getSnapshot()
  chat.setThinkingLevels(['off'])
  assert.equal(chat.getSnapshot(), frozen, 'nothing after dispose')
})

test('remote: a session given is replayed from its stream - the transcript comes back, nothing is posted', async () => {
  const gw = createScriptedGateway({ script: true })
  const first = make(gw).chat
  await first.run('one')
  await first.run('two')
  first.dispose()
  const { chat } = make(gw, { sessionId: 'session-1' })
  await until(() => texts(chat).length === 4, 'the replay')
  assert.deepEqual(texts(chat), [
    'user:one',
    'assistant:You said: one',
    'user:two',
    'assistant:You said: two',
  ])
  assert.equal(chat.getSnapshot().isRunning, false)
  assert.equal(chat.getSnapshot().sessionId, 'session-1')
  const posts = gw.requests.filter((r) => r.method === 'POST').length
  assert.equal(posts, 2)
  chat.dispose()
})

test('remote: guard - a session given is restoring until its replay is in: no empty view before the transcript', async () => {
  const gw = createScriptedGateway({ script: true })
  const first = make(gw).chat
  await first.run('one')
  await first.run('two')
  first.dispose()
  const { chat } = make(gw, { sessionId: 'session-1' })
  // Every view a host draws, from the first one on.
  const views = [chat.getSnapshot()]
  chat.subscribe(() => views.push(chat.getSnapshot()))
  assert.equal(views[0]!.restoring, true, 'the first view is a restore, not an empty chat')
  await until(() => chat.getSnapshot().restoring === false, 'the replay to settle')
  assert.deepEqual(texts(chat), [
    'user:one',
    'assistant:You said: one',
    'user:two',
    'assistant:You said: two',
  ])
  // An empty transcript is only ever shown while it says it is being restored.
  const emptyShown = views.filter((v) => v.messages.length === 0 && !v.restoring)
  assert.equal(emptyShown.length, 0, 'an empty, settled view came before the transcript')
  // The view is held while the session is read back: the first one after the placeholder is the
  // whole conversation - never a part of it, drawn and then grown (it jumped).
  const settled = views.find((v) => !v.restoring)!
  assert.deepEqual(
    settled.messages.map((m) => `${m.role}:${m.content}`),
    ['user:one', 'assistant:You said: one', 'user:two', 'assistant:You said: two'],
    'the first view after the placeholder is not the whole conversation',
  )
  assert.equal(
    views.filter((v) => v.restoring && v.messages.length > 0).length,
    0,
    'a part of the conversation was shown while it was being read back',
  )
  chat.dispose()

  // A session with nothing in it yet: the restore ends by itself (the stream is quiet).
  const sid = gw.createSession()
  const empty = make(gw, { sessionId: sid }).chat
  assert.equal(empty.getSnapshot().restoring, true)
  await until(() => empty.getSnapshot().restoring === false, 'a quiet stream to end the restore')
  empty.dispose()
  // Nothing given: nothing to restore.
  const fresh = make(gw).chat
  assert.equal(fresh.getSnapshot().restoring, false)
  fresh.dispose()
})

test('remote: guard - onEvent says live only for a turn of a message sent here, never for a replay or another client', async () => {
  const gw = createScriptedGateway({ script: true })
  type Told = { type: string; live: boolean; id?: string }
  const toldA: Told[] = []
  const a = make(gw, {
    onEvent: (e, info) => toldA.push({ type: e.type, live: info.live, id: info.id }),
  }).chat
  await a.run('one')
  // Every event of the turn A started is live, with its cursor on the stream.
  const ofOne = toldA.filter((t) => t.type !== 'error')
  assert.ok(ofOne.some((t) => t.type === 'final'))
  assert.ok(
    ofOne.every((t) => t.live),
    JSON.stringify(ofOne),
  )
  assert.ok(ofOne.every((t) => /^\d+:\d+:\d+$/.test(t.id ?? '')))
  // A second client on the same session (another tab): its turn is live there, not in A.
  const toldB: Told[] = []
  const b = make(gw, {
    sessionId: 'session-1',
    onEvent: (e, info) => toldB.push({ type: e.type, live: info.live }),
  }).chat
  // B's replay of A's turn: not live.
  await until(() => toldB.some((t) => t.type === 'final'), 'the replay in B')
  assert.ok(
    toldB.every((t) => !t.live),
    JSON.stringify(toldB),
  )
  const before = toldA.length
  toldB.length = 0
  await b.run('two')
  await until(() => toldA.slice(before).some((t) => t.type === 'final'), "B's turn in A")
  assert.ok(toldB.filter((t) => t.type === 'final').every((t) => t.live))
  assert.ok(toldB.some((t) => t.type === 'final'))
  const inA = toldA.slice(before)
  assert.ok(inA.length > 0 && inA.every((t) => !t.live), JSON.stringify(inA))
  a.dispose()
  b.dispose()
  // A reload (a new controller on the session): everything replayed, nothing live.
  const toldC: Told[] = []
  const c = make(gw, {
    sessionId: 'session-1',
    onEvent: (e, info) => toldC.push({ type: e.type, live: info.live }),
  }).chat
  await until(() => toldC.filter((t) => t.type === 'final').length === 2, 'the replay in C')
  assert.ok(
    toldC.every((t) => !t.live),
    JSON.stringify(toldC),
  )
  c.dispose()
})

test('remote: a dropped stream is opened again with Last-Event-ID - nothing missed, nothing twice', async () => {
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid })
  await until(() => gw.openStreams() === 1, 'the stream')
  gw.push(
    sid,
    { turn: 1, attempt: 0, seq: 0 },
    { type: 'turn.started', input: 'hi', messageIds: [] },
  )
  gw.push(sid, { turn: 1, attempt: 1, seq: 1 }, { type: 'final.text-delta', delta: 'Hel' })
  await until(() => chat.getSnapshot().finalText === 'Hel', 'the first delta')
  gw.dropStreams()
  // Written while the page was away: the replay after the cursor brings it.
  gw.push(sid, { turn: 1, attempt: 1, seq: 2 }, { type: 'final.text-delta', delta: 'lo' })
  await until(() => gw.openStreams() === 1, 'the stream again')
  gw.push(sid, { turn: 1, attempt: 1, seq: 3 }, { type: 'final', text: 'Hello' })
  gw.push(
    sid,
    { turn: 1, attempt: 2147483647, seq: 0 },
    { type: 'turn.ended', status: 'completed', text: 'Hello' },
  )
  await until(() => !chat.getSnapshot().isRunning, 'the end')
  const reopened = gw.requests.filter((r) => r.path.endsWith('/events'))
  assert.equal(reopened.length, 2)
  assert.equal(reopened[0]!.headers['last-event-id'], undefined)
  assert.equal(reopened[1]!.headers['last-event-id'], '1:1:1')
  assert.deepEqual(texts(chat), ['user:hi', 'assistant:Hello'])
  // Every frame folded once.
  assert.equal(chat.getSnapshot().events.filter((e) => e.type === 'final.text-delta').length, 2)
  chat.dispose()
})

test('remote: a parked approval waits in pendingApprovals, approve posts it, the resumed attempt replaces the parked copy of the step', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('please approve the deletion')
  await until(() => chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  const snap = chat.getSnapshot()
  // The run parked on it: still the person's (the `parked: true` resolution is not a refusal).
  assert.equal(snap.pendingApprovals[0]!.id, 'q-1')
  assert.equal(snap.pendingApprovals[0]!.name, 'delete_order')
  assert.equal(snap.isRunning, true)
  chat.approve('q-1', { remember: true })
  // Answered here: not offered again while the answer travels.
  assert.equal(chat.getSnapshot().pendingApprovals.length, 0)
  const result = await done
  assert.equal(result?.final, 'Order 42 is deleted.')
  const answer = gw.requests.find((r) => r.path === '/sessions/session-1/answers/q-1')!
  // "Always" is not a server's: only { approved }.
  assert.deepEqual(answer.body, { approved: true })
  const after = chat.getSnapshot()
  assert.equal(after.approvals.find((a) => a.id === 'q-1')?.status, 'approved')
  // ONE card: the resumed attempt asks the same request again (the gateway's run replays the call
  // up to its answer) - the reducer keeps one approval per id.
  assert.deepEqual(
    after.approvals.map((a) => a.id),
    ['q-1'],
  )
  // One step, its text written once - the parked attempt's copy went.
  assert.equal(after.steps.length, 1)
  assert.equal(after.steps[0]!.text, 'Checking the order. ')
  assert.equal(after.steps[0]!.toolCalls.length, 1)
  // A second answer to the same request is not sent.
  chat.approve('q-1')
  assert.equal(gw.requests.filter((r) => r.path.includes('/answers/')).length, 1)
  chat.dispose()
})

test('remote: deny posts the refusal with its reason', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('approve this, please')
  await until(() => chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  chat.deny('q-1', 'not today')
  const result = await done
  assert.equal(result?.final, 'I did not delete the order.')
  const answer = gw.requests.find((r) => r.path.includes('/answers/q-1'))!
  assert.deepEqual(answer.body, { approved: false, reason: 'not today' })
  assert.equal(chat.getSnapshot().approvals[0]!.status, 'denied')
  chat.dispose()
})

test('remote: stop posts a stop; the turn ends stopped', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('a slow one')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  chat.stop()
  const result = await done
  assert.equal(result?.stopped, true)
  assert.ok(gw.requests.some((r) => r.path === '/sessions/session-1/stop'))
  const snap = chat.getSnapshot()
  assert.equal(snap.stopped, true)
  assert.equal(snap.isRunning, false)
  chat.dispose()
})

test('remote: a message stopped before it went (its page context still read) is given back and never sent', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  await chat.run('hello')
  const done = chat.run('not this one')
  chat.stop()
  assert.equal(await done, undefined)
  assert.deepEqual(chat.getSnapshot().undelivered, ['not this one'])
  assert.equal(chat.getSnapshot().isRunning, false)
  // The turn that would have followed it, had it gone.
  await chat.run('again')
  assert.deepEqual(
    gw.requests
      .filter((r) => r.path === '/sessions/session-1/messages')
      .map((r) => (r.body as { text: string }).text),
    ['again'],
  )
  chat.dispose()
})

test('remote: a message sent while a turn runs is shown as queued and becomes the next turn', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  void chat.run('a slow one')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  assert.equal(chat.send('and then this'), true)
  assert.deepEqual(
    chat.getSnapshot().queued.map((q) => q.text),
    ['and then this'],
  )
  // The gateway queues it behind the turn; a stop drops it - and offers it back.
  chat.stop()
  await until(() => !chat.getSnapshot().isRunning, 'the stop')
  assert.deepEqual(chat.getSnapshot().undelivered, ['and then this'])
  // Nothing runs: send is for a running turn only.
  assert.equal(chat.send('x'), false)
  chat.dispose()
})

test('remote: send() during a turn steers it - steer: true, and the message shows as delivered INTO the running turn, not as the next one', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('wait for my note')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  assert.equal(chat.send('use the staging database'), true)
  const result = await done
  assert.equal(result?.final, 'Noted: use the staging database')
  const sent = gw.requests.filter((r) => r.path === '/sessions/session-1/messages')
  assert.equal(sent.length, 1)
  assert.equal((sent[0]!.body as { steer?: unknown }).steer, true)
  const snap = chat.getSnapshot()
  // Delivered into the turn (a note of it, matched by the message's id), nothing queued, no
  // second turn, ready.
  assert.deepEqual(
    snap.notes.map((n) => n.text),
    ['use the staging database'],
  )
  assert.equal(snap.notes[0]!.id, (sent[0]!.body as { id: string }).id)
  assert.deepEqual(snap.queued, [])
  assert.equal(snap.isRunning, false)
  assert.equal(snap.messages.filter((m) => m.role === 'user').length, 1)
  chat.dispose()
})

test('remote: a gateway that takes no message into a running turn (steer_not_allowed) gets it as an ordinary one: the next turn', async () => {
  const gw = createScriptedGateway({ script: true, steer: 'refuse' })
  const { chat } = make(gw)
  void chat.run('wait for it')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  assert.equal(chat.send('and this'), true)
  await until(
    () => gw.requests.filter((r) => r.path === '/sessions/session-1/messages').length === 2,
    'the second POST',
  )
  const [first, second] = gw.requests.filter((r) => r.path === '/sessions/session-1/messages')
  assert.equal((first!.body as { steer?: unknown }).steer, true)
  assert.equal((second!.body as { steer?: unknown }).steer, undefined)
  assert.equal((second!.body as { id: string }).id, (first!.body as { id: string }).id)
  assert.deepEqual(
    chat.getSnapshot().queued.map((q) => q.text),
    ['and this'],
  )
  assert.equal(chat.getSnapshot().error, undefined)
  chat.dispose()
})

test('remote: a question of the model waits in pendingQuestions; answerQuestion posts it to /answers as the tool output; the turn goes on', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('pick a colour with me')
  await until(() => chat.getSnapshot().pendingQuestions.length === 1, 'the question')
  const q = chat.getSnapshot().pendingQuestions[0]!
  assert.equal(q.id, 'ask-1')
  assert.equal(q.question, 'Which colour?')
  assert.deepEqual(
    q.options.map((o) => o.label),
    ['Red', 'Blue'],
  )
  assert.equal(chat.answerQuestion('nope', { choice: ['Blue'] }), false)
  assert.equal(chat.answerQuestion('ask-1', { choice: ['Blue'] }), true)
  // Answered here: not offered again while the answer travels, and not sent twice.
  assert.deepEqual(chat.getSnapshot().pendingQuestions, [])
  assert.equal(chat.answerQuestion('ask-1', { choice: ['Red'] }), false)
  const result = await done
  assert.equal(result?.final, 'You chose Blue.')
  const posted = gw.requests.filter((r) => r.path === '/sessions/session-1/answers/ask-1')
  assert.deepEqual(
    posted.map((r) => r.body),
    [{ output: { choice: ['Blue'] } }],
  )
  const view = chat.getSnapshot().questions?.find((x) => x.id === 'ask-1')
  assert.equal(view?.status, 'choice')
  assert.deepEqual(view?.choice, ['Blue'])
  chat.dispose()
})

test('remote: guard - a server of another MAJOR protocol version is refused with a clear error; nothing more is sent or folded', async () => {
  for (const named of ['2', '0', 'v1', 'abc']) {
    const gw = createScriptedGateway({ script: true, protocolVersion: named })
    const { chat } = make(gw)
    assert.equal(await chat.run('hello'), undefined, named)
    const snap = chat.getSnapshot()
    assert.match(snap.error ?? '', /protocol version/, named)
    assert.equal(snap.isRunning, false)
    assert.deepEqual(snap.undelivered, ['hello'])
    // Refused once: a second message is not even sent.
    const before = gw.requests.length
    assert.equal(await chat.run('again'), undefined)
    assert.equal(gw.requests.length, before, `${named}: nothing more sent`)
    chat.dispose()
  }
  // A session given: its stream is refused, said, and not opened again.
  const gw = createScriptedGateway({ protocolVersion: '2' })
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid })
  await until(() => Boolean(chat.getSnapshot().error), 'the refusal')
  assert.match(chat.getSnapshot().error ?? '', /protocol version "2"/)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(gw.requests.filter((r) => r.path.endsWith('/events')).length, 1)
  chat.dispose()
  // The same major (a minor of it), or no version named (a gateway before the header): spoken.
  for (const named of ['1', '1.4', null]) {
    const ok = createScriptedGateway({ script: true, protocolVersion: named })
    const c = make(ok).chat
    assert.equal((await c.run('hi'))?.final, 'You said: hi', String(named))
    c.dispose()
  }
})

test('remote: a session the gateway does not know is forgotten; the next message starts a new one', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat, sessions } = make(gw, { sessionId: 'gone' })
  await until(() => sessions.length === 1, 'the 404')
  assert.deepEqual(sessions, [undefined])
  assert.equal(chat.getSnapshot().sessionId, '')
  const result = await chat.run('hi')
  assert.equal(result?.final, 'You said: hi')
  assert.deepEqual(sessions, [undefined, 'session-1'])
  chat.dispose()
})

test('remote: an error of the gateway is said, and the words come back to be sent again', async () => {
  const gw = createScriptedGateway({ token: 'right' })
  const { chat } = make(gw, { headers: { authorization: 'Bearer wrong' } })
  const result = await chat.run('hi')
  assert.equal(result, undefined)
  const snap = chat.getSnapshot()
  assert.equal(snap.error, 'a valid bearer token is required')
  assert.deepEqual(snap.undelivered, ['hi'])
  assert.equal(snap.isRunning, false)
  // The turn shown at submit went.
  assert.deepEqual(texts(chat), [])
  chat.dispose()
})

test('remote: what a server agent does not have answers as not available', async () => {
  const gw = createScriptedGateway()
  const { chat } = make(gw)
  assert.equal(chat.answerQuestion('q', { declined: true }), false)
  assert.equal(chat.stopSubagent('s'), false)
  assert.equal(chat.sendRemote('x'), false)
  assert.equal(chat.askAboutWrites(), undefined)
  assert.equal(await chat.forgetSkill('x'), false)
  assert.equal(await chat.compact(), undefined)
  await assert.rejects(chat.approveAppToolCall({ name: 't', arguments: {} } as never))
  await assert.rejects(chat.sampleForApp({} as never, async () => true))
  // Attachments are refused in words, nothing is posted.
  assert.equal(await chat.run('see', { images: [{ name: 'a.png' } as never] }), undefined)
  assert.match(chat.getSnapshot().error ?? '', /text only/)
  assert.equal(gw.requests.length, 0)
  assert.deepEqual(createInitialRemoteSnapshot({ sessionId: 's' }).sessionId, 's')
  assert.equal(createInitialRemoteSnapshot().isReady, true)
  chat.dispose()
})

test('remote: guard - dispose closes the stream, clears the reconnect timer and lets every listener go', async () => {
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  // Timers made from here on, and the ones still pending.
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  const pending = new Set<unknown>()
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    const t = realSet(() => {
      pending.delete(t)
      fn()
    }, ms)
    pending.add(t)
    return t
  }) as typeof setTimeout
  globalThis.clearTimeout = ((t: unknown) => {
    pending.delete(t)
    realClear(t as never)
  }) as typeof clearTimeout
  try {
    const { chat } = make(gw, { sessionId: sid, reconnect: { minMs: 60_000, maxMs: 60_000 } })
    await until(() => gw.openStreams() === 1, 'the stream')
    let calls = 0
    chat.subscribe(() => (calls += 1))
    // A drop: a reconnect is scheduled (a minute away).
    gw.dropStreams()
    await until(() => pending.size > 0, 'the reconnect timer')
    chat.dispose()
    assert.equal(pending.size, 0, 'no timer left')
    assert.equal(gw.openStreams(), 0, 'no stream left')
    const before = calls
    gw.push(
      sid,
      { turn: 1, attempt: 0, seq: 0 },
      { type: 'turn.started', input: 'x', messageIds: [] },
    )
    chat.reset()
    assert.equal(calls, before, 'no listener called after dispose')
    assert.equal(await chat.run('x'), undefined)
    assert.equal(chat.disposed, true)
  } finally {
    globalThis.setTimeout = realSet
    globalThis.clearTimeout = realClear
  }
})

test('remote: guard - dispose aborts an open stream (a reader in flight lets go)', async () => {
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid })
  await until(() => gw.openStreams() === 1, 'the stream')
  chat.dispose()
  await until(() => gw.openStreams() === 0, 'the stream closed')
})

test('remote: guard - dispose and reset close the stream when the host fetch ignores the signal (its body is cancelled)', async () => {
  // A host's fetch whose body is not tied to the signal: the gateway never sees the abort (as with
  // undici's Request once it is collected - Node follows an init signal only while it lives), so
  // only cancelling the body closes the stream.
  const gw = createScriptedGateway({ script: true })
  const deaf: typeof fetch = (input, init) => {
    const { signal: _ignored, ...rest } = init ?? {}
    return gw.fetch(input, rest)
  }
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid, fetch: deaf })
  await until(() => gw.openStreams() === 1, 'the stream')
  chat.reset()
  await until(() => gw.openStreams() === 0, 'the stream closed by reset')
  await chat.run('again')
  await until(() => gw.openStreams() === 1, "the new session's stream")
  chat.dispose()
  await until(() => gw.openStreams() === 0, 'the stream closed by dispose')
})

test('remote: reset forgets the session; loadChat opens another one and replays it', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat, sessions } = make(gw)
  await chat.run('first')
  chat.reset()
  assert.deepEqual(texts(chat), [])
  assert.equal(chat.getSnapshot().sessionId, '')
  chat.loadChat({ sessionId: 'session-1' })
  await until(() => texts(chat).length === 2, 'the replay')
  assert.deepEqual(sessions, ['session-1', undefined, 'session-1'])
  chat.dispose()
})

test('remote: a later attempt replaces the earlier copy of an answer it writes again', async () => {
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid })
  await until(() => gw.openStreams() === 1, 'the stream')
  gw.push(
    sid,
    { turn: 1, attempt: 0, seq: 0 },
    { type: 'turn.started', input: 'q', messageIds: [] },
  )
  gw.push(sid, { turn: 1, attempt: 1, seq: 1 }, { type: 'final.text-delta', delta: 'half an ans' })
  // The worker died; attempt 2 writes the answer again.
  gw.push(sid, { turn: 1, attempt: 2, seq: 1 }, { type: 'final.text-delta', delta: 'A whole ' })
  gw.push(sid, { turn: 1, attempt: 2, seq: 2 }, { type: 'final.text-delta', delta: 'answer' })
  await until(() => chat.getSnapshot().finalText === 'A whole answer', 'the second attempt')
  assert.deepEqual(texts(chat), ['user:q', 'assistant:A whole answer'])
  chat.dispose()
})

test('remote: the SSE parser takes frames split anywhere, CRLF, comments and retry', () => {
  const frames: { id?: string; data: string }[] = []
  const retries: number[] = []
  const p = createSseParser(
    (f) => frames.push(f),
    (ms) => retries.push(ms),
  )
  const text =
    'retry: 2000\r\n\r\n: keep-alive\n\nid: 1:1:1\r\ndata: {"a":1}\r\n\r\nid: 1:1:2\ndata: x\ndata: y\n\n'
  for (const ch of text) p.push(ch)
  assert.deepEqual(retries, [2000])
  assert.deepEqual(frames, [
    { id: '1:1:1', data: '{"a":1}' },
    { id: '1:1:2', data: 'x\ny' },
  ])
  assert.equal(remoteEventScope({ type: 'step.text-delta', step: { id: 's' } }), 'step:s')
  assert.equal(remoteEventScope({ type: 'final' }), 'final')
  assert.equal(remoteEventScope({ type: 'tool.approval-requested', step: { id: 's' } }), undefined)
})

test('remote: guard - the person`s message keeps its identity from the send to the answer, in EVERY snapshot (a new chat, the next turn, after a reset)', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  // Every snapshot a view is told of: the person's message must be in each from the moment it
  // shows, with the same id (a view keys its node by it: another id is the node drawn again).
  const seen: string[][] = []
  let watching = ''
  const idsOf = (text: string) =>
    chat
      .getSnapshot()
      .messages.filter((m) => m.role === 'user' && m.content === text)
      .map((m) => m.id)
  chat.subscribe(() => {
    if (!watching) return
    const ids = idsOf(watching)
    // From the moment it is shown (the turn's "running" comes a moment before it).
    if (ids.length > 0 || seen.length > 0) seen.push(ids)
  })
  const turn = async (text: string) => {
    watching = text
    seen.length = 0
    const done = chat.run(text)
    const first = idsOf(text)
    assert.equal(first.length, 1, `${text}: shown at the send`)
    await done
    assert.ok(seen.length > 3, `${text}: the turn was told piece by piece`)
    for (const ids of seen)
      assert.deepEqual(ids, first, `${text}: the message was replaced or gone`)
    // The answer is the message drawn at the send too.
    const snap = chat.getSnapshot()
    const at = snap.messages.findIndex((m) => m.id === first[0])
    assert.equal(snap.messages[at + 1]?.content, `You said: ${text}`)
    watching = ''
  }
  // A new chat's first message (the session starts with it), then the next turn.
  await turn('привет')
  await turn('again')
  // "New chat", and its first message.
  chat.reset()
  await turn('a fresh start')
  assert.equal(gw.requests.filter((r) => r.path === '/sessions').length, 2)
  chat.dispose()
})

/** The gateway forgets a session: the open stream drops, and the next one is answered 404. */
const forget = (gw: ScriptedGateway, sid: string): void => {
  gw.sessions.delete(sid)
  gw.dropStreams()
}

/** `gw.fetch`, a request that matches held until `release` (and `held` says it arrived). */
const holding = (gw: ScriptedGateway, matches: (method: string, path: string) => boolean) => {
  let release = (): void => {}
  const gate = new Promise<void>((r) => (release = r))
  let held = 0
  const doFetch: typeof fetch = async (input, init) => {
    if (matches(init?.method ?? 'GET', new URL(String(input)).pathname)) {
      held += 1
      await gate
    }
    return gw.fetch(input, init)
  }
  return { fetch: doFetch, release: () => release(), held: () => held }
}

test('remote: a session forgotten under a turn ends it; what no turn took comes back; the next message starts anew', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat, sessions } = make(gw)
  const done = chat.run('slow one')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  assert.equal(chat.send('and this'), true)
  await until(() => gw.requests.some((r) => r.path.endsWith('/messages')), 'the steer')
  forget(gw, 'session-1')
  assert.equal(await done, undefined)
  const snap = chat.getSnapshot()
  assert.equal(snap.status, 'ready')
  assert.equal(snap.stopped, true)
  assert.match(snap.error ?? '', /no longer knows this conversation/)
  assert.deepEqual(snap.undelivered, ['and this'])
  assert.deepEqual(snap.queued, [])
  assert.equal(snap.sessionId, '')
  assert.equal(snap.messages.at(-1)?.pending, false)
  assert.deepEqual(sessions, ['session-1', undefined])
  assert.equal((await chat.run('hi'))?.final, 'You said: hi')
  assert.equal(chat.getSnapshot().sessionId, 'session-2')
  chat.dispose()
})

test('remote: a session forgotten under a parked approval closes the question', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('approve it')
  await until(() => chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  forget(gw, 'session-1')
  await done
  assert.deepEqual(chat.getSnapshot().pendingApprovals, [])
  assert.equal(chat.getSnapshot().isRunning, false)
  chat.dispose()
})

test('remote: a session forgotten before the turn began gives the message back once, also with its POST still out', async () => {
  // Accepted, no turn yet (this gateway plays none).
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  const { chat } = make(gw, { sessionId: sid })
  await until(() => gw.openStreams() === 1, 'the stream')
  const done = chat.run('are you there')
  await until(() => gw.requests.some((r) => r.path.endsWith('/messages')), 'the POST')
  forget(gw, sid)
  assert.equal(await done, undefined)
  assert.deepEqual(chat.getSnapshot().undelivered, ['are you there'])
  assert.deepEqual(texts(chat), [])
  assert.equal(chat.getSnapshot().isReady, true)
  chat.dispose()
  // The POST answers (404) only after the stream already said so.
  const late = createScriptedGateway()
  const other = late.createSession()
  const held = holding(late, (method, path) => method === 'POST' && path.endsWith('/messages'))
  const second = make(late, { sessionId: other, fetch: held.fetch }).chat
  await until(() => late.openStreams() === 1, 'the stream')
  const pending = second.run('once')
  await until(() => held.held() === 1, 'the POST')
  forget(late, other)
  await until(() => second.getSnapshot().isReady, 'the 404')
  held.release()
  assert.equal(await pending, undefined)
  assert.deepEqual(second.getSnapshot().undelivered, ['once'])
  assert.match(second.getSnapshot().error ?? '', /no longer knows/)
  assert.equal(late.requests.filter((r) => r.path === '/agent/sessions').length, 0)
  second.dispose()
})

test('remote: a refused stream is said once and asked again only with other headers', async () => {
  const gw = createScriptedGateway({ token: 'right' })
  const sid = gw.createSession()
  let token = 'stale'
  let asked = 0
  const { chat } = make(gw, {
    sessionId: sid,
    headers: () => ((asked += 1), { authorization: `Bearer ${token}` }),
  })
  let errors = 0
  chat.subscribe(() => (errors += chat.getSnapshot().error ? 1 : 0))
  // Several waits go by: the headers are read, nothing is sent with the same ones.
  await until(() => asked > 8, 'the waits')
  const streams = () => gw.requests.filter((r) => r.path.endsWith('/events')).length
  assert.equal(streams(), 1)
  assert.equal(errors, 1)
  assert.equal(chat.getSnapshot().error, 'a valid bearer token is required')
  token = 'right'
  await until(() => gw.openStreams() === 1, 'the stream with the new token')
  assert.equal(streams(), 2)
  chat.dispose()
})

test('remote: a refused stream is opened again by reload, another session, or a request taken', async () => {
  // A cookie, say: the gateway takes it again while the headers stay the same.
  const gw = createScriptedGateway({ script: true })
  const sid = gw.createSession()
  let refuse = true
  const doFetch: typeof fetch = async (input, init) =>
    refuse && String(input).endsWith('/events')
      ? new Response('{}', { status: 403, headers: { 'content-type': 'application/json' } })
      : gw.fetch(input, init)
  let calls = 0
  const counted: typeof fetch = (input, init) => (
    (calls += String(input).endsWith('/events') ? 1 : 0),
    doFetch(input, init)
  )
  const { chat } = make(gw, { sessionId: sid, fetch: counted })
  await until(() => Boolean(chat.getSnapshot().error), 'the refusal')
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(calls, 1)
  chat.reload()
  await until(() => calls === 2, 'the reload')
  refuse = false
  // A message is taken: its turn has to be heard.
  const done = chat.run('hi')
  await until(() => calls === 3, 'the stream after the message')
  assert.equal((await done)?.final, 'You said: hi')
  chat.dispose()
  // Another session is asked for at once.
  refuse = true
  calls = 0
  const two = make(gw, { sessionId: sid, fetch: counted }).chat
  await until(() => calls === 1, 'the refusal')
  two.loadChat({ sessionId: gw.createSession() })
  await until(() => calls === 2, 'the other session')
  two.dispose()
})

test('remote: reset or loadChat while a session is being made keeps the new session out of the view', async () => {
  for (const switchTo of ['reset', 'loadChat'] as const) {
    const gw = createScriptedGateway({ script: true })
    const other = gw.createSession()
    const held = holding(gw, (method, path) => method === 'POST' && path.endsWith('/sessions'))
    const { chat, sessions } = make(gw, { fetch: held.fetch })
    const done = chat.run('first')
    await until(() => held.held() === 1, 'the POST')
    if (switchTo === 'reset') chat.reset()
    else chat.loadChat({ sessionId: other })
    held.release()
    assert.equal(await done, undefined)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(chat.getSnapshot().sessionId, switchTo === 'reset' ? '' : other, switchTo)
    assert.deepEqual(sessions, switchTo === 'reset' ? [] : [other])
    assert.deepEqual(texts(chat), [])
    assert.equal(gw.openStreams(), switchTo === 'reset' ? 0 : 1)
    chat.dispose()
  }
})

test('remote: a request that fails after the chat was left says nothing in the new one', async () => {
  const gw = createScriptedGateway()
  let release = (): void => {}
  const gate = new Promise<void>((r) => (release = r))
  const { chat } = make(gw, {
    fetch: async () => {
      await gate
      throw new TypeError('network down')
    },
  })
  const done = chat.run('lost')
  await new Promise((r) => setTimeout(r, 10))
  chat.reset()
  release()
  assert.equal(await done, undefined)
  assert.equal(chat.getSnapshot().error, undefined)
  assert.deepEqual(chat.getSnapshot().undelivered, [])
  chat.dispose()
})

test('remote: a reset before the message left sends nothing', async () => {
  const gw = createScriptedGateway({ script: true })
  const { chat } = make(gw)
  const done = chat.run('never')
  chat.reset()
  assert.equal(await done, undefined)
  assert.equal(gw.requests.length, 0)
  chat.dispose()
})

test('remote: guard - dispose while a long replay comes in leaves no timer', async () => {
  const gw = createScriptedGateway()
  const sid = gw.createSession()
  gw.push(sid, { turn: 1, attempt: 0, seq: 0 }, { type: 'turn.started', input: 'x' })
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  // The replay's timers (its quiet, its hold, its longest), and which are still pending.
  const pending = new Map<unknown, number>()
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    const t = realSet(() => {
      pending.delete(t)
      fn()
    }, ms)
    pending.set(t, ms ?? 0)
    return t
  }) as typeof setTimeout
  globalThis.clearTimeout = ((t: unknown) => {
    pending.delete(t)
    realClear(t as never)
  }) as typeof clearTimeout
  try {
    const { chat } = make(gw, { sessionId: sid })
    await until(() => [...pending.values()].includes(REPLAY_HOLD_MS), 'the hold timer')
    chat.dispose()
    const replay = [REPLAY_QUIET_MS, REPLAY_HOLD_MS, REPLAY_MAX_MS]
    assert.deepEqual(
      [...pending.values()].filter((ms) => replay.includes(ms)),
      [],
    )
  } finally {
    globalThis.setTimeout = realSet
    globalThis.clearTimeout = realClear
  }
})

test('remote: a long turn is folded in time that grows with its events, not their square', async () => {
  // Every event of a part (a step, the answer) was checked against all the turn's events.
  const fold = async (count: number): Promise<number> => {
    const encoder = new TextEncoder()
    const frames = [
      `id: 1:0:0\ndata: ${JSON.stringify({ event: { type: 'turn.started', input: 'x' } })}\n\n`,
    ]
    const step = { id: 's1', description: 'd' }
    for (let i = 1; i <= count; i++) {
      const event = { type: 'step.text-delta', step, delta: '' }
      frames.push(`id: 1:1:${i}\ndata: ${JSON.stringify({ event })}\n\n`)
    }
    const whole = encoder.encode(frames.join(''))
    let seen = 0
    const started = performance.now()
    const chat = createRemoteAgentController({
      baseUrl: BASE,
      sessionId: 's',
      fetch: async () =>
        new Response(new ReadableStream({ start: (controller) => controller.enqueue(whole) }), {
          status: 200,
        }),
      onEvent: (event) => {
        if (event.type === 'step.text-delta') seen += 1
      },
    })
    await until(() => seen === count, 'the events')
    const ms = performance.now() - started
    chat.dispose()
    return ms
  }
  await fold(2000)
  const few = await fold(8000)
  const many = await fold(64_000)
  // Eight times the events: about 8 times the time when linear, 64 when each is checked
  // against all.
  assert.ok(many < Math.max(few, 20) * 28, `${few.toFixed(0)} ms -> ${many.toFixed(0)} ms`)
})
