// The chat with an agent on a SERVER: `useRemoteAgent` (the ui package's
// `createRemoteAgentController` + React) against the ui package's scripted gateway, StrictMode
// included; the session the hook started, handed back by the host, makes no new controller; and
// what `<AgentChat textOnly>` / `<AgentComposer textOnly>` / `allowRemember={false}` draw.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createInitialAgentState } from '@dudko.dev/agent-web-ui'
import { AgentChat, AgentComposer, useRemoteAgent } from '../dist/index.js'
import { createScriptedGateway } from '../../agent-web-ui/tests/helpers/scripted-gateway.ts'

const BASE = 'https://gateway.test/agent'

for (const strict of [false, true]) {
  test(`useRemoteAgent${strict ? ' under StrictMode' : ''}: a message reaches the gateway, its turn the hook; a parked approval is answered`, async () => {
    const gw = createScriptedGateway({ script: true, token: 'visitor' })
    let token = 'visitor'
    const hook = renderHook(
      () =>
        useRemoteAgent({
          baseUrl: BASE,
          fetch: gw.fetch,
          // A new function each render: read when called.
          headers: () => ({ authorization: `Bearer ${token}` }),
        }),
      undefined,
      { strict },
    )
    await hook.settle(() => hook.result.current.isReady, 'ready')
    assert.equal(hook.result.current.agent, undefined)
    const done = hook.result.current.run('hello')
    await done
    await hook.settle(() => !hook.result.current.isRunning, 'the answer')
    assert.deepEqual(
      hook.result.current.messages.map((m) => m.content),
      ['hello', 'You said: hello'],
    )
    void hook.result.current.run('approve it')
    await hook.settle(() => hook.result.current.pendingApprovals.length === 1, 'the request')
    hook.result.current.approve('q-2')
    await hook.settle(() => !hook.result.current.isRunning, 'the resumed turn')
    assert.equal(hook.result.current.messages.at(-1)?.content, 'Order 42 is deleted.')
    token = 'changed'
    await hook.unmount()
    // Unmounted: the stream is closed.
    await hook.until(() => gw.openStreams() === 0, 'the stream closed')
  })
}

test('useRemoteAgent: the session it started, handed back as sessionId, makes no new controller; another one does', async () => {
  const gw = createScriptedGateway({ script: true })
  let session: string | undefined
  const hook = renderHook(
    (props: { sessionId?: string }) =>
      useRemoteAgent({
        baseUrl: BASE,
        fetch: gw.fetch,
        sessionId: props.sessionId,
        onSessionId: (id) => (session = id),
      }),
    {},
  )
  await hook.settle(() => hook.result.current.isReady, 'ready')
  await hook.result.current.run('one')
  await hook.settle(() => !hook.result.current.isRunning, 'the answer')
  assert.equal(session, 'session-1')
  const streams = () => gw.requests.filter((r) => r.path.endsWith('/events')).length
  assert.equal(streams(), 1)
  await hook.commit({ sessionId: session })
  await hook.settle()
  assert.equal(streams(), 1, 'the same controller, the same stream')
  assert.equal(hook.result.current.messages.length, 2)
  // Another session: a new controller, its stream replayed.
  const other = gw.createSession()
  gw.push(
    other,
    { turn: 1, attempt: 0, seq: 0 },
    { type: 'turn.started', input: 'x', messageIds: [] },
  )
  await hook.commit({ sessionId: other })
  await hook.settle(() => hook.result.current.sessionId === other, 'the other session')
  await hook.settle(() => hook.result.current.messages[0]?.content === 'x', 'its replay')
  await hook.unmount()
})

// agent.dudko.dev's support chat: a page opened on a KEPT session (`session-storage`), "New chat",
// a message. The session the message started reaches the controller's snapshot before the host
// hands it back as `sessionId` - the hook re-renders on the snapshot with the host's last prop
// (none, since New chat). That stale prop is no request for another session: the controller is
// kept, and the message never leaves the transcript (the empty state, then the session's replay
// seconds later, made it vanish and come back).
test('useRemoteAgent: a new thinkingLevels is offered on the live controller - no new controller, the same stream; a level no longer offered becomes auto', async () => {
  const gw = createScriptedGateway({ script: true })
  const hook = renderHook(
    (props: { levels: ('auto' | 'off' | 'low' | 'high')[] }) =>
      useRemoteAgent({
        baseUrl: BASE,
        fetch: gw.fetch,
        thinking: 'high',
        thinkingLevels: props.levels,
      }),
    { levels: ['auto', 'low', 'high'] },
  )
  await hook.settle(() => hook.result.current.isReady, 'ready')
  await hook.result.current.run('one')
  await hook.settle(() => !hook.result.current.isRunning, 'the answer')
  const streams = () => gw.requests.filter((r) => r.path.endsWith('/events')).length
  assert.equal(streams(), 1)
  const posts = () => gw.requests.filter((r) => r.method === 'POST').length
  const sent = posts()
  // The same levels in a new array: nothing changes.
  await hook.commit({ levels: ['auto', 'low', 'high'] })
  await hook.settle()
  assert.equal(hook.result.current.thinking, 'high')
  // Other levels: offered live; 'high' is gone, so 'auto'.
  await hook.commit({ levels: ['auto', 'off'] })
  await hook.settle(() => hook.result.current.thinkingLevels.length === 2, 'the new levels')
  assert.deepEqual(hook.result.current.thinkingLevels, ['auto', 'off'])
  assert.equal(hook.result.current.thinking, 'auto')
  assert.equal(streams(), 1, 'the same controller, the same stream')
  assert.equal(posts(), sent, 'nothing sent')
  assert.equal(hook.result.current.messages.length, 2, 'the transcript stays')
  assert.equal(hook.result.current.setThinking('off'), true)
  await hook.settle(() => hook.result.current.thinking === 'off', 'off')
  await hook.result.current.run('two')
  await hook.settle(() => !hook.result.current.isRunning, 'the answer')
  const last = gw.requests.filter((r) => r.method === 'POST').at(-1)!
  assert.equal(last.path, '/sessions/session-1/messages')
  assert.equal((last.body as { thinking?: string }).thinking, 'none')
  await hook.unmount()
})

test('useRemoteAgent: after New chat on a kept session, the session the next message starts makes no new controller', async () => {
  const gw = createScriptedGateway({ script: true })
  // A conversation of an earlier visit, kept by the host.
  const kept = gw.createSession()
  gw.push(kept, { turn: 1, attempt: 0, seq: 0 }, { type: 'turn.started', input: 'earlier' })
  gw.push(kept, { turn: 1, attempt: 1, seq: 1 }, { type: 'final', text: 'an earlier answer' })
  gw.push(
    kept,
    { turn: 1, attempt: 2147483647, seq: 0 },
    { type: 'turn.ended', status: 'completed', text: 'an earlier answer' },
  )
  let session: string | undefined = kept
  const shown: string[][] = []
  const hook = renderHook(
    (props: { sessionId?: string }) => {
      const agent = useRemoteAgent({
        baseUrl: BASE,
        fetch: gw.fetch,
        sessionId: props.sessionId,
        onSessionId: (id) => (session = id),
      })
      shown.push(agent.messages.map((m) => m.content))
      return agent
    },
    { sessionId: kept },
  )
  await hook.settle(() => hook.result.current.messages.length === 2, 'the kept session replayed')
  const streams = () => gw.requests.filter((r) => r.path.endsWith('/events')).length
  const before = streams()
  // New chat: the host forgets the session and renders without one.
  hook.result.current.reset()
  await hook.settle()
  assert.equal(session, undefined)
  await hook.commit({})
  await hook.settle()
  shown.length = 0
  const done = hook.result.current.run('a new question')
  await hook.settle(() => hook.result.current.sessionId !== '', 'the new session')
  const started = hook.result.current.sessionId
  assert.equal(session, started)
  // The host hands it back, a render later.
  await hook.commit({ sessionId: session })
  await done
  await hook.settle(() => !hook.result.current.isRunning, 'the answer')
  assert.deepEqual(
    hook.result.current.messages.map((m) => m.content),
    ['a new question', 'You said: a new question'],
  )
  assert.equal(hook.result.current.sessionId, started)
  const empty = shown.findIndex((m) => m.length === 0)
  assert.equal(empty, -1, `the transcript went empty: ${JSON.stringify(shown)}`)
  assert.equal(streams(), before + 1, 'one stream for the new session: the same controller')
  await hook.unmount()
})

const controller = (over: Record<string, unknown> = {}) =>
  ({
    ...createInitialAgentState(),
    status: 'ready',
    pendingApprovals: [],
    pendingQuestions: [],
    approvalMode: 'ask-writes',
    isRunning: false,
    isReady: true,
    sessionId: 's',
    agent: undefined,
    run: async () => undefined,
    send: () => false,
    stop: () => {},
    approve: () => {},
    deny: () => {},
    ...over,
  }) as unknown as Parameters<typeof AgentChat>[0]['controller']

test('AgentComposer textOnly: no "+", no voice turn by turn, no mic - whatever the props say', () => {
  const voiceTurns = {
    status: 'off' as const,
    label: 'Turn by turn',
    onToggle: () => '',
    register: () => () => {},
    onPause: () => '',
    onSent: () => {},
  }
  const full = renderToStaticMarkup(
    createElement(AgentComposer, { controller: controller(), voiceTurns }),
  )
  assert.match(full, /aria-label="Attach files"/)
  assert.match(full, /Ctrl\+V to paste an image/)
  const text = renderToStaticMarkup(
    createElement(AgentComposer, {
      controller: controller(),
      textOnly: true,
      attachments: true,
      voiceTurns,
      speech: true,
    }),
  )
  assert.doesNotMatch(text, /Attach files/)
  assert.doesNotMatch(text, /paste an image/)
  assert.match(text, /placeholder="Ask the agent to do something…  \( \/ for commands \)"/)
  assert.doesNotMatch(text, /type="file"/)
  assert.doesNotMatch(text, /awr-mic/)
  assert.match(full, /awr-turnsbtn/)
  assert.doesNotMatch(text, /awr-turnsbtn/)
})

test('AgentChat textOnly reaches the composer; composer.textOnly wins; allowRemember={false} offers no "Always allow"', () => {
  assert.doesNotMatch(
    renderToStaticMarkup(createElement(AgentChat, { controller: controller(), textOnly: true })),
    /type="file"/,
  )
  assert.match(
    renderToStaticMarkup(
      createElement(AgentChat, {
        controller: controller(),
        textOnly: true,
        composer: { textOnly: false },
      }),
    ),
    /type="file"/,
  )
  const approval = {
    id: 'q1',
    name: 'delete_order',
    input: { order: 42 },
    readOnly: false,
    status: 'pending',
  }
  const asking = controller({ approvals: [approval], pendingApprovals: [approval] })
  assert.match(
    renderToStaticMarkup(createElement(AgentChat, { controller: asking, composer: false })),
    /Always allow/,
  )
  const once = renderToStaticMarkup(
    createElement(AgentChat, { controller: asking, composer: false, allowRemember: false }),
  )
  assert.match(once, /delete_order/)
  assert.doesNotMatch(once, /Always allow/)
})

test('AgentComposer showCommands: the "/" button by default, none with showCommands={false}, none when there are no commands', () => {
  const slashButton = /<button[^>]*aria-label="Commands"/
  const draw = (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(AgentComposer, { controller: controller(), ...props }))
  assert.match(draw({}), slashButton)
  assert.doesNotMatch(draw({ showCommands: false }), slashButton)
  // No built-ins, no skills, no custom commands: a button that opens an empty list is not drawn.
  assert.doesNotMatch(draw({ builtinCommands: false, skillCommands: false }), slashButton)
  // A custom command alone brings it back.
  const custom = [{ name: 'help', description: 'Help', run: () => {} }]
  assert.match(
    draw({ builtinCommands: false, skillCommands: false, commands: custom }),
    slashButton,
  )
  assert.doesNotMatch(
    draw({ builtinCommands: false, skillCommands: false, commands: custom, showCommands: false }),
    slashButton,
  )
})
