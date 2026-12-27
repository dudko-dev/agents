// The chats kept for a workspace (`src/chat-history.ts`) and a past chat brought back into the
// gateway (`restore`): its transcript replayed to the chat, its turns the next turn's history.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'
import {
  CHAT_LIMITS,
  createChatHistory,
  historyOf,
  titleOf,
  type SavedChat,
} from '../src/chat-history.ts'
import { createLocalGateway, type TurnInput } from '../src/gateway.ts'
import { chain, pending, script, settings, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { scriptedModel } from './helpers/scripted-model.ts'

const memory = () => {
  let value: unknown
  let clock = 1000
  return {
    storage: { get: () => value, set: async (v: SavedChat[]) => void (value = v) },
    raw: () => value,
    set: (v: unknown) => void (value = v),
    now: () => (clock += 1),
  }
}

test('a turn is kept in its chat; the list is newest first; a chat is deleted', async () => {
  const m = memory()
  const h = createChatHistory(m.storage, m.now)
  await h.addTurn('s1', { input: 'How is   the build\nmade?', text: 'With tsup.' })
  await h.addTurn('s2', { input: 'Second chat', text: 'ok', historyText: 'ok\n[did: read_file]' })
  await h.addTurn('s1', { input: 'And the tests?', text: 'node --test.' })
  assert.deepEqual(
    h.list().map((c) => [c.id, c.title, c.turns]),
    [
      ['s1', 'How is the build made?', 2],
      ['s2', 'Second chat', 1],
    ],
  )
  assert.deepEqual(historyOf(h.get('s2')!), [
    { role: 'user', content: 'Second chat' },
    { role: 'assistant', content: 'ok\n[did: read_file]' },
  ])
  await h.remove('s1')
  assert.deepEqual(
    h.list().map((c) => c.id),
    ['s2'],
  )
})

test('guard: bounded - chats, turns, text; a bad id or bad stored data is dropped', async () => {
  const m = memory()
  const h = createChatHistory(m.storage, m.now)
  for (let i = 0; i < CHAT_LIMITS.chats + 5; i++)
    await h.addTurn(`c${i}`, { input: 'q', text: 'a' })
  assert.equal(h.list().length, CHAT_LIMITS.chats)
  assert.equal(h.get('c0'), undefined, 'the oldest went')
  for (let i = 0; i < CHAT_LIMITS.turns + 3; i++)
    await h.addTurn('long', { input: `q${i}`, text: 'a' })
  assert.equal(h.get('long')!.turns.length, CHAT_LIMITS.turns)
  await h.addTurn('big', { input: 'x'.repeat(CHAT_LIMITS.textChars + 10), text: 'y' })
  assert.equal(h.get('big')!.turns[0]!.input.length, CHAT_LIMITS.textChars)
  await h.addTurn('../evil', { input: 'q', text: 'a' })
  assert.equal(h.get('../evil'), undefined)
  m.set([{ id: 'ok', title: 't', updatedAt: 1, turns: [{ input: 1 }] }, 'junk', { id: '../x' }])
  assert.deepEqual(h.list(), [{ id: 'ok', title: 't', updatedAt: 1, turns: 0 }])
  assert.equal(titleOf('   '), 'New chat')
})

test('a past chat restored: replayed to the chat, and the next turn gets its history', async () => {
  const seen: TurnInput[] = []
  const gateway = createLocalGateway({
    runTurn: async (turn) => {
      seen.push(turn)
      return { text: 'Next answer.' }
    },
  })
  assert.equal(
    gateway.restore('old-chat', [
      { input: 'What is here?', text: 'A project.', historyText: 'A project. [read]' },
    ]),
    true,
  )
  assert.equal(gateway.restore('old-chat', []), false, 'held already: untouched')
  assert.equal(gateway.restore('../bad', []), false)
  const chat = createRemoteAgentController({
    baseUrl: 'https://agent.vscode.invalid',
    fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : (input as Request).url)
      return gateway.handle(
        new Request(`https://agent.vscode.invalid${url.pathname}${url.search}`, init),
      )
    },
    sessionId: 'old-chat',
    reconnect: { minMs: 0, maxMs: 5 },
  })
  const deadline = Date.now() + 3000
  while (chat.getSnapshot().messages.length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5))
  }
  assert.deepEqual(
    chat.getSnapshot().messages.map((m) => `${m.role}:${m.content}`),
    ['user:What is here?', 'assistant:A project.'],
  )
  await chat.run('And now?')
  assert.deepEqual(seen[0]!.history, [
    { role: 'user', content: 'What is here?' },
    { role: 'assistant', content: 'A project. [read]' },
  ])
  assert.equal(seen[0]!.turn, 2)
  chat.dispose()
  gateway.close()
})

test('a completed turn is told to the host (the chat is kept), and so is a failed one', async () => {
  const ended: [string, string][] = []
  let fail = false
  const gateway = createLocalGateway({
    runTurn: async (turn) => {
      if (fail) throw new Error('no')
      return { text: `A: ${turn.input}`, historyText: 'h' }
    },
    onTurnEnded: (id, t) => void ended.push([id, `${t.input}|${t.text}|${t.historyText}`]),
  })
  const post = (path: string, body: unknown) =>
    gateway.handle(new Request(`https://x${path}`, { method: 'POST', body: JSON.stringify(body) }))
  const { sessionId } = (await (await post('/sessions', { message: 'q1' })).json()) as {
    sessionId: string
  }
  const until = async (n: number) => {
    const end = Date.now() + 2000
    while (ended.length < n && Date.now() < end) await new Promise((r) => setTimeout(r, 5))
  }
  await until(1)
  assert.deepEqual(ended, [[sessionId, 'q1|A: q1|h']])
  fail = true
  await post(`/sessions/${sessionId}/messages`, { text: 'q2' })
  await until(2)
  assert.deepEqual(ended[1], [sessionId, 'q2|(The run failed before it answered.)|undefined'])
  gateway.close()
})

test('a stopped turn stays: what was asked and said into it, what was done, after a reload too', async () => {
  const seen: TurnInput[] = []
  const m = memory()
  const chats = createChatHistory(m.storage, m.now)
  const gateway = createLocalGateway({
    runTurn: async (turn) => {
      seen.push(turn)
      if (turn.turn > 1) return { text: 'Going on.' }
      turn.setSteer!(() => true)
      return new Promise((_resolve, reject) => {
        const done = (name: string, output: unknown) =>
          turn.emit({ type: 'step.tool-result', name, output, ok: true })
        turn.signal.addEventListener('abort', () => {
          // As the core throws: its record of the tools on the error.
          const err = new Error('stopped')
          Object.defineProperty(err, 'actionRecord', { value: '[done: create_file; edit_file]' })
          reject(err)
        })
        // The message steered in is taken by the run.
        setTimeout(() => {
          turn.emit({ type: 'message.queued', id: 'c1', text: 'and b.ts' })
          turn.emit({ type: 'message.delivered', id: 'c1', text: 'and b.ts', at: 'step' })
          done('create_file', { created: 'a.ts', lines: 1 })
          done('edit_file', { error: 'refused' })
          done('read_file', { path: 'c.ts' })
          turn.emit({
            type: 'subagent.event',
            event: { type: 'step.tool-result', name: 'edit_file', output: { edited: 'b.ts' } },
          })
        }, 20)
      })
    },
    onTurnEnded: (id, t) => void chats.addTurn(id, t),
  })
  const post = (path: string, body: unknown) =>
    gateway.handle(new Request(`https://x${path}`, { method: 'POST', body: JSON.stringify(body) }))
  const { sessionId } = (await (await post('/sessions', { message: 'Make a.ts' })).json()) as {
    sessionId: string
  }
  const pause = () => new Promise((r) => setTimeout(r, 10))
  // The run takes a steered message only once it has started: wait for that, not for a clock.
  while (seen.length === 0) await pause()
  await post(`/sessions/${sessionId}/messages`, { text: 'and b.ts', steer: true })
  await new Promise((r) => setTimeout(r, 60))
  await post(`/sessions/${sessionId}/stop`, {})
  await pause()
  const note = [
    '(The run was stopped before it answered.)',
    'Files changed before that: created a.ts, edited b.ts.',
  ].join('\n')
  const known = `${note}\n[done: create_file; edit_file]`
  const saved = chats.get(sessionId)!
  assert.deepEqual(saved.turns, [
    { input: 'Make a.ts\n\nand b.ts', text: note, historyText: known },
  ])
  await post(`/sessions/${sessionId}/messages`, { text: 'continue' })
  await pause()
  assert.deepEqual(seen[1]!.history, historyOf(saved))
  assert.deepEqual(historyOf(saved), [
    { role: 'user', content: 'Make a.ts\n\nand b.ts' },
    { role: 'assistant', content: known },
  ])
  gateway.close()
})

test('a turn stopped at a card: the next turn knows what the real run did before it', async () => {
  const root = await tempDir()
  const prompts: string[] = []
  const { model } = scriptedModel((call) => {
    prompts.push(call.user)
    return script(
      [
        { name: 'create_file', input: { path: 'a.txt', content: 'a\n' } },
        { name: 'create_file', input: { path: 'b.txt', content: 'b\n' } },
      ],
      ['create_file'],
    )(call)
  })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host: fsHost([{ name: 'p', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: {
      readText: (abs) => readFile(abs, 'utf8'),
      apply: async (c) => {
        if (c.kind === 'create') await writeFile(c.target.absolute, c.after)
      },
    },
    review: async () => ({ finalText: () => undefined, close: async () => {} }),
  })
  try {
    void chat.run('Write two files')
    await until(() => pending(chat).length === 1, 'the first card')
    chat.approve(pending(chat)[0]!.id)
    await until(() => pending(chat).length === 1, 'the second card')
    chat.stop()
    await until(() => !chat.getSnapshot().isRunning, 'the stop')
    prompts.length = 0
    void chat.run('continue')
    await until(() => prompts.length > 0, 'the next turn')
    assert.match(prompts[0]!, /Write two files/)
    assert.match(prompts[0]!, /The run was stopped before it answered/)
    assert.match(prompts[0]!, /Files changed before that: created a\.txt\./)
    assert.match(prompts[0]!, /\[done: create_file/)
    chat.stop()
  } finally {
    await close()
  }
})
