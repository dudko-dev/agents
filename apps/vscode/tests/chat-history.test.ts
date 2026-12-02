// The chats kept for a workspace (`src/chat-history.ts`) and a past chat brought back into the
// gateway (`restore`): its transcript replayed to the chat, its turns the next turn's history.
import assert from 'node:assert/strict'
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

test('a completed turn is told to the host (the chat is kept); a failed one is not', async () => {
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
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(ended.length, 1)
  gateway.close()
})
