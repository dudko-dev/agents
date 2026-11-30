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

test('AgentComposer textOnly: no "+", no voice message, no mic - whatever the props say', () => {
  const full = renderToStaticMarkup(
    createElement(AgentComposer, { controller: controller(), voiceMessage: true }),
  )
  assert.match(full, /aria-label="Attach files"/)
  assert.match(full, /Ctrl\+V to paste an image/)
  const text = renderToStaticMarkup(
    createElement(AgentComposer, {
      controller: controller(),
      textOnly: true,
      attachments: true,
      voiceMessage: true,
      speech: true,
    }),
  )
  assert.doesNotMatch(text, /Attach files/)
  assert.doesNotMatch(text, /paste an image/)
  assert.match(text, /placeholder="Ask the agent to do something…  \( \/ for commands \)"/)
  assert.doesNotMatch(text, /type="file"/)
  assert.doesNotMatch(text, /awr-mic/)
  assert.doesNotMatch(text, /Record a voice message/)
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
