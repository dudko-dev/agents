// The local gateway as the chat sees it: the ui package's `createRemoteAgentController` (what
// `<dd-agent-chat backend>` runs) over the bridge (both ends, as in the extension) over the
// gateway, with a scripted turn runner. Then the routes' answers on their own.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createRemoteAgentController,
  type AgentController,
} from '@dudko.dev/agent-web-ui/controller'
import { createBridgeFetch, createHostBridge } from '../src/bridge.ts'
import {
  GATEWAY_LIMITS,
  approvalAnswerOf,
  createLocalGateway,
  eventJson,
  type TurnInput,
  type TurnRunner,
} from '../src/gateway.ts'
import { BRIDGE_BASE_URL, hostMessageOf, webviewMessageOf } from '../src/protocol.ts'

const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 2))
  }
}

/** The chat (controller) → bridge → gateway, as in the extension. */
const stack = (runTurn: TurnRunner) => {
  const gateway = createLocalGateway({ runTurn })
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(gateway.handle, (m) => {
    const c = hostMessageOf(structuredClone(m))
    if (c) queueMicrotask(() => webview.receive(c))
  })
  webview = createBridgeFetch((m) => {
    const c = webviewMessageOf(structuredClone(m))
    if (c && (c.type === 'fetch' || c.type === 'abort')) queueMicrotask(() => host.receive(c))
  })
  const chats: AgentController[] = []
  const chat = (sessionId?: string) => {
    const c = createRemoteAgentController({
      baseUrl: BRIDGE_BASE_URL,
      fetch: webview.fetch,
      reconnect: { minMs: 0, maxMs: 5 },
      ...(sessionId ? { sessionId } : {}),
    })
    chats.push(c)
    return c
  }
  const close = () => {
    for (const c of chats) c.dispose()
    gateway.close()
    host.dispose()
  }
  return { gateway, host, webview, chat, close }
}

const texts = (chat: AgentController) =>
  chat.getSnapshot().messages.map((m) => `${m.role}:${m.content}`)

/** A runner that streams `Echo: <input>` through the agent's own events. */
const echo =
  (seen: TurnInput[] = []): TurnRunner =>
  async (turn) => {
    seen.push(turn)
    const text = `Echo: ${turn.input}`
    turn.emit({
      type: 'plan.created',
      plan: { thought: 't', steps: [{ id: 's1', description: 'Echo' }] },
    })
    turn.emit({ type: 'step.start', step: { id: 's1', description: 'Echo' }, index: 1, total: 1 })
    turn.emit({ type: 'step.complete', step: { id: 's1', description: 'Echo' }, result: 'ok' })
    turn.emit({ type: 'final.text-delta', delta: text.slice(0, 3) })
    turn.emit({ type: 'final.text-delta', delta: text.slice(3) })
    turn.emit({ type: 'final', text })
    return {
      text,
      runId: `run-${turn.turn}`,
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
    }
  }

test('a message becomes a turn; its events stream into the chat; the next turn gets the history', async () => {
  const seen: TurnInput[] = []
  const s = stack(echo(seen))
  const chat = s.chat()
  const result = await chat.run('hello')
  assert.equal(result?.final, 'Echo: hello')
  assert.deepEqual(texts(chat), ['user:hello', 'assistant:Echo: hello'])
  assert.equal(chat.getSnapshot().plan?.steps[0]?.description, 'Echo')
  await chat.run('again')
  assert.deepEqual(texts(chat).slice(-2), ['user:again', 'assistant:Echo: again'])
  assert.deepEqual(seen[1]!.history, [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'Echo: hello' },
  ])
  assert.equal(seen[1]!.turn, 2)
  s.close()
})

test('a session is replayed to a new chat (the view reloaded): the transcript comes back', async () => {
  const s = stack(echo())
  const first = s.chat()
  await first.run('one')
  const id = first.getSnapshot().sessionId!
  first.dispose()
  const again = s.chat(id)
  await until(() => texts(again).at(-1) === 'assistant:Echo: one', 'the replay')
  assert.deepEqual(texts(again), ['user:one', 'assistant:Echo: one'])
  s.close()
})

test('a failed turn shows its error and the chat can go on', async () => {
  let fail = true
  const s = stack(async (turn) => {
    if (fail) {
      fail = false
      throw new Error('No API key for Anthropic: run "Agent: Set API Key…"')
    }
    return echo()(turn)
  })
  const chat = s.chat()
  assert.equal(await chat.run('first'), undefined)
  const shown = chat.getSnapshot().messages.at(-1)!
  assert.equal(shown.error, true)
  assert.match(shown.content, /^Error: No API key for Anthropic/)
  assert.equal((await chat.run('second'))?.final, 'Echo: second')
  s.close()
})

test('Stop aborts the turn (its signal) and the chat says it stopped', async () => {
  let signal: AbortSignal | undefined
  const s = stack(
    (turn) =>
      new Promise((_resolve, reject) => {
        signal = turn.signal
        turn.emit({
          type: 'step.start',
          step: { id: 's1', description: 'Wait' },
          index: 1,
          total: 1,
        })
        turn.signal.addEventListener('abort', () => reject(turn.signal.reason))
      }),
  )
  const chat = s.chat()
  const done = chat.run('wait')
  await until(() => signal !== undefined, 'the turn')
  chat.stop()
  const result = await done
  assert.equal(signal!.aborted, true)
  assert.equal(result?.stopped, true)
  assert.equal(chat.getSnapshot().isRunning, false)
  s.close()
})

/** A runner whose run takes messages steered into it (as the core's RunControl announces them). */
const steerable =
  (seen: TurnInput[], deliver: boolean): TurnRunner =>
  async (turn) => {
    seen.push(turn)
    if (turn.turn > 1) {
      turn.emit({ type: 'final', text: `Then: ${turn.input}` })
      return { text: `Then: ${turn.input}` }
    }
    let release!: (text: string) => void
    const note = new Promise<string>((r) => (release = r))
    let n = 0
    turn.setSteer?.((text) => {
      n += 1
      const id = `msg-${n}`
      turn.emit({ type: 'message.queued', id, text })
      queueMicrotask(() => {
        if (deliver) turn.emit({ type: 'message.delivered', id, text, at: 'round' })
        release(text)
      })
      return true
    })
    turn.emit({ type: 'step.start', step: { id: 's1', description: 'Wait' }, index: 1, total: 1 })
    const text = deliver ? `Noted: ${await note}` : (await note, 'Done.')
    turn.emit({ type: 'final', text })
    return { text }
  }

test('steering: a message typed while the turn runs goes INTO it (the run control), named by its id; the history keeps it with the turn', async () => {
  const seen: TurnInput[] = []
  const s = stack(steerable(seen, true))
  const chat = s.chat()
  const done = chat.run('go')
  await until(() => chat.getSnapshot().steps.length === 1, 'the step')
  assert.equal(chat.send('use staging'), true)
  const result = await done
  assert.equal(result?.final, 'Noted: use staging')
  const snap = chat.getSnapshot()
  assert.deepEqual(
    snap.notes.map((n) => n.text),
    ['use staging'],
  )
  assert.deepEqual(snap.queued, [])
  assert.equal(snap.messages.filter((m) => m.role === 'user').length, 1)
  assert.equal(seen.length, 1, 'no second turn')
  await chat.run('next')
  assert.equal(seen[1]!.history[0]!.content, 'go\n\nuse staging')
  s.close()
})

test('steering: what the run did not take becomes the next turn (same id); nothing runs = an ordinary message; a bad steer is refused', async () => {
  const seen: TurnInput[] = []
  const gw = createLocalGateway({ runTurn: steerable(seen, false), newId: () => 's1' })
  await call(gw.handle, 'POST', '/sessions', { message: 'go', id: 'm1' })
  await until(() => seen.length === 1, 'the turn')
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/messages', { text: 'x', steer: 'yes' })).status,
    400,
  )
  const steered = await call(gw.handle, 'POST', '/sessions/s1/messages', {
    text: 'later',
    id: 'm2',
    steer: true,
  })
  assert.deepEqual(steered.body, { messageId: 'm2', steer: true })
  await until(() => seen.length === 2, 'the next turn')
  assert.equal(seen[1]!.input, 'later')
  await until(() => !(gw.sessionIds().length === 0), 'idle')
  // No turn runs now: a steer is an ordinary message, and says so.
  await new Promise((r) => setTimeout(r, 20))
  const plain = await call(gw.handle, 'POST', '/sessions/s1/messages', {
    text: 'third',
    id: 'm3',
    steer: true,
  })
  assert.deepEqual(plain.body, { messageId: 'm3', steer: false })
  gw.close()
})

test('the protocol version: every answer names it (the stream and errors too), the state carries it', async () => {
  const gw = createLocalGateway({ runTurn: echo(), newId: () => 's1' })
  const versionOf = async (method: string, path: string, body?: unknown) =>
    (
      await gw.handle(
        new Request(`${BRIDGE_BASE_URL}${path}`, {
          method,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
      )
    ).headers.get('agent-protocol-version')
  assert.equal(await versionOf('POST', '/sessions', {}), '1')
  assert.equal(await versionOf('GET', '/sessions/s1'), '1')
  assert.equal(await versionOf('GET', '/sessions/nope'), '1')
  assert.equal(await versionOf('POST', '/sessions/s1/answers/q', { approved: true }), '1')
  const ac = new AbortController()
  const stream = await gw.handle(
    new Request(`${BRIDGE_BASE_URL}/sessions/s1/events`, { signal: ac.signal }),
  )
  assert.equal(stream.headers.get('agent-protocol-version'), '1')
  ac.abort()
  await stream.body?.cancel()
  assert.equal((await call(gw.handle, 'GET', '/sessions/s1')).body.protocolVersion, '1')
  gw.close()
})

test('an Error in an event travels as { name, message }', () => {
  const err = new TypeError('bad')
  assert.equal(
    eventJson({ type: 'error', error: err, phase: 'plan', f: () => 1, n: 10n }),
    '{"type":"error","error":{"name":"TypeError","message":"bad"},"phase":"plan","n":"10"}',
  )
})

const call = async (
  handle: (r: Request) => Promise<Response>,
  method: string,
  path: string,
  body?: unknown,
) => {
  const res = await handle(
    new Request(`${BRIDGE_BASE_URL}${path}`, {
      method,
      ...(body !== undefined
        ? { body: typeof body === 'string' ? body : JSON.stringify(body) }
        : {}),
    }),
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

test('the routes: bad input is refused with the gateway error shape', async () => {
  const gw = createLocalGateway({
    runTurn: echo(),
    newId: (() => {
      let n = 0
      return () => `s${++n}`
    })(),
  })
  const made = await call(gw.handle, 'POST', '/sessions', {})
  assert.deepEqual(made, { status: 201, body: { sessionId: 's1' } })
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/nope/messages', { text: 'x' })).status,
    404,
  )
  assert.equal((await call(gw.handle, 'POST', '/sessions/s1/messages', { text: '  ' })).status, 400)
  assert.equal((await call(gw.handle, 'POST', '/sessions/s1/messages', '{oops')).status, 400)
  assert.equal((await call(gw.handle, 'POST', '/sessions/s1/messages', '[1]')).status, 400)
  const long = await call(gw.handle, 'POST', '/sessions/s1/messages', {
    text: 'x'.repeat(GATEWAY_LIMITS.messageChars + 1),
  })
  assert.deepEqual(long.body, {
    error: { code: 'message_too_long', message: 'the message is too long' },
  })
  // Nothing waits: an answer finds nothing.
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/answers/q1', { approved: true })).status,
    404,
  )
  assert.equal((await call(gw.handle, 'GET', '/sessions/s1/nothing')).status, 404)
  assert.deepEqual((await call(gw.handle, 'GET', '/sessions/s1')).body, {
    sessionId: 's1',
    status: 'idle',
    protocolVersion: '1',
    turn: 0,
  })
  assert.equal((await call(gw.handle, 'POST', '/sessions/s1/stop', { end: true })).status, 202)
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/messages', { text: 'late' })).status,
    409,
  )
  gw.close()
  assert.equal((await call(gw.handle, 'POST', '/sessions', {})).status, 503)
})

test('guard: the queue and the number of sessions are bounded', async () => {
  let n = 0
  const gw = createLocalGateway({
    runTurn: (turn) =>
      new Promise((_r, reject) =>
        turn.signal.addEventListener('abort', () => reject(new Error('x'))),
      ),
    newId: () => `s${++n}`,
  })
  await call(gw.handle, 'POST', '/sessions', { message: 'busy' })
  await new Promise((r) => setTimeout(r, 5))
  for (let i = 0; i < GATEWAY_LIMITS.queue; i += 1) {
    assert.equal(
      (await call(gw.handle, 'POST', '/sessions/s1/messages', { text: `m${i}` })).status,
      202,
    )
  }
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/messages', { text: 'one more' })).status,
    429,
  )
  for (let i = 0; i < GATEWAY_LIMITS.sessions + 3; i += 1)
    await call(gw.handle, 'POST', '/sessions', {})
  const ids = gw.sessionIds()
  assert.equal(ids.length, GATEWAY_LIMITS.sessions)
  // The running one is never the one forgotten.
  assert.ok(ids.includes('s1'))
  gw.close()
})

test("answers: the person's decision reaches the turn that waits; checked, once, only while it waits", async () => {
  let waiting: Promise<unknown> | undefined
  let stop: AbortController | undefined
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const gw = createLocalGateway({
    runTurn: async (turn) => {
      stop = new AbortController()
      waiting = turn.waitForAnswer('q1', stop.signal).catch((e: Error) => `rejected: ${e.message}`)
      // A second question with the same id at once is refused.
      await assert.rejects(turn.waitForAnswer('q1', new AbortController().signal))
      await held
      return { text: 'ok' }
    },
    newId: () => 's1',
  })
  await call(gw.handle, 'POST', '/sessions', { message: 'go' })
  await until(() => waiting !== undefined, 'the question')
  // guard: an answer out of shape is refused, the question still waits.
  for (const bad of [
    {},
    { approved: 'yes' },
    { approved: true, extra: 1 },
    { approved: false, reason: 'x'.repeat(2001) },
  ]) {
    assert.equal((await call(gw.handle, 'POST', '/sessions/s1/answers/q1', bad)).status, 400)
  }
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/answers/q2', { approved: true })).status,
    404,
  )
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/answers/q1', { approved: false, reason: 'no' }))
      .status,
    202,
  )
  assert.deepEqual(await waiting, { approved: false, reason: 'no' })
  // guard: answered once.
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/answers/q1', { approved: true })).status,
    409,
  )
  release()
  gw.close()
})

test("answers: a stop (the gate's signal) ends the wait; an answer after it finds nothing", async () => {
  let result: Promise<unknown> | undefined
  let stop!: AbortController
  const gw = createLocalGateway({
    runTurn: async (turn) => {
      stop = new AbortController()
      result = turn.waitForAnswer('q1', stop.signal).catch(() => 'aborted')
      await result
      return { text: 'ok' }
    },
    newId: () => 's1',
  })
  await call(gw.handle, 'POST', '/sessions', { message: 'go' })
  await until(() => result !== undefined, 'the question')
  stop.abort(new Error('timeout'))
  assert.equal(await result, 'aborted')
  assert.equal(
    (await call(gw.handle, 'POST', '/sessions/s1/answers/q1', { approved: true })).status,
    404,
  )
  gw.close()
})

test('guard: approvalAnswerOf', () => {
  assert.deepEqual(approvalAnswerOf({ approved: true }), { approved: true })
  assert.deepEqual(approvalAnswerOf({ approved: false, reason: ' ' }), { approved: false })
  assert.equal(approvalAnswerOf({ approved: 1 }), undefined)
  assert.equal(approvalAnswerOf({ approved: true, remember: true }), undefined)
})

test("a message's context reaches its turn (the runner checks it)", async () => {
  const seen: unknown[] = []
  const gw = createLocalGateway({
    runTurn: async (turn) => {
      seen.push(turn.context)
      return { text: 'ok' }
    },
    newId: () => 's1',
  })
  await call(gw.handle, 'POST', '/sessions', { message: 'a', context: { file: 'x.ts' } })
  await until(() => seen.length === 1, 'the turn')
  assert.deepEqual(seen, [{ file: 'x.ts' }])
  gw.close()
})

test("a model call's retry (`retry`'s attempt) does not move the stream's cursor: the chat still sees the steps after it", async () => {
  // The core's `retry` event carries `attempt` - the RETRY's number. The gateway once took it
  // for the delivery attempt of the swarm's cursor (`<turn>:<attempt>:<seq>`): after a second
  // retry every later event of the turn had a cursor BEFORE the retry's, and the chat (which
  // drops a frame at or before the last one it saw) dropped them all - no step, no tool call, no
  // answer drawn while the spinner ran.
  const s = stack(async (turn) => {
    turn.emit({
      type: 'plan.created',
      plan: { thought: 't', steps: [{ id: 's1', description: 'Start it' }] },
    })
    turn.emit({ type: 'retry', phase: 'execute', attempt: 1, error: 'overloaded' })
    turn.emit({ type: 'retry', phase: 'execute', attempt: 2, error: 'overloaded' })
    turn.emit({
      type: 'step.start',
      step: { id: 's1', description: 'Start it' },
      index: 1,
      total: 1,
    })
    turn.emit({ type: 'step.complete', step: { id: 's1', description: 'Start it' }, result: 'ok' })
    turn.emit({ type: 'final.text-delta', delta: 'Started.' })
    turn.emit({ type: 'final', text: 'Started.' })
    return { text: 'Started.' }
  })
  const chat = s.chat()
  let drawn = 0
  chat.subscribe(() => {
    if (chat.getSnapshot().isRunning) drawn = Math.max(drawn, chat.getSnapshot().steps.length)
  })
  await chat.run('start the backend')
  assert.equal(chat.getSnapshot().steps.length, 1, 'the step after the retries is drawn')
  assert.equal(drawn, 1, 'while the turn ran, not only at its end')
  s.close()
})
