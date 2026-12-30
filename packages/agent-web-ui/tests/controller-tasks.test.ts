// `taskHost`: what a run beside the chat's own - a background task of the core's board - needs of
// the controller, over a real core with a scripted model.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTaskBoard, type TaskBoard } from '@dudko.dev/agent-web'
import { createRemoteAgentController } from '../dist/controller.js'
import { turn, until } from './helpers/voice-chat.ts'
import { taskChat, type TaskChat } from './helpers/voice-tasks.ts'

/** A board of the chat's agent that joins what its tasks ask to the chat, as a host's would. */
const boardOf = (c: TaskChat): TaskBoard => {
  const board = createTaskBoard({ agent: () => c.chat.taskHost!.current()!.agent })
  const holds = new Map<string, () => void>()
  board.subscribe((task) => {
    for (const [id, release] of holds) {
      if (task.pending.some((p) => p.id === id)) continue
      holds.delete(id)
      release()
    }
    for (const event of board.requests(task.id)) {
      if (!('id' in event) || holds.has(event.id as string)) continue
      holds.set(event.id as string, () => {})
      holds.set(event.id as string, c.chat.taskHost!.hold(event.id as string, event))
    }
  })
  return board
}
const ask = { title: 'A task', toolApprovalMode: 'ask-writes' as const }

test('guard: a chat deleted elsewhere takes its tasks, and what they were about to record', async () => {
  const c = await taskChat()
  const host = c.chat.taskHost!
  const [gone, stays] = [host.signal(c.sessionId), host.signal('another')]
  host.keep(c.sessionId)
  host.keep('another')
  assert.deepEqual(host.chats(), [c.sessionId, 'another'])
  c.chat.record({ user: 'before', assistant: 'It is done.' })
  host.deleted(c.sessionId)
  await turn()
  assert.equal(gone.aborted, true)
  assert.equal(stays.aborted, false)
  assert.deepEqual(host.chats(), ['another'])
  assert.deepEqual(c.said(), [])
  assert.deepEqual(await c.remembered(), [])
  c.chat.dispose()
})

test('current: the core, the agent and its config, once there is one and until dispose', async () => {
  const c = await taskChat()
  const now = c.chat.taskHost!.current()!
  assert.equal(now.agent, c.chat.agent)
  assert.equal(typeof now.core.createTaskBoard, 'function')
  assert.equal(now.config.sessionId, c.sessionId)
  c.chat.dispose()
  assert.equal(c.chat.taskHost!.current(), undefined)
})

test('guard: what a task asks is beside the chat’s requests, and only its own answer counts', async () => {
  const c = await taskChat(undefined, { toolApproval: { mode: 'ask-writes' } })
  const board = boardOf(c)
  board.start('mail Bob', ask)
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the task’s request')
  const run = c.chat.run('mail Ann')
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 2, 'the chat’s request')
  const [anns, bobs] = c.chat.getSnapshot().pendingApprovals
  assert.deepEqual([anns.input, bobs.input], [{ text: 'Ann' }, { text: 'Bob' }])

  // The Stop of the chat's run answers its own request alone.
  c.chat.stop()
  await run
  assert.deepEqual(
    c.chat.getSnapshot().pendingApprovals.map((a) => a.id),
    [bobs.id],
  )
  // Another chat: still there, still answered.
  c.chat.loadChat({ sessionId: 'another' })
  await turn()
  assert.deepEqual(
    c.chat.getSnapshot().pendingApprovals.map((a) => a.id),
    [bobs.id],
  )
  assert.deepEqual(c.ran, [])
  c.chat.approve(bobs.id)
  await until(() => c.ran.length > 0, 'the task goes on')
  assert.deepEqual(c.ran, ['mail__send Bob'])
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 0, 'the card goes')
  c.chat.dispose()
})

test('a task’s question waits beside the chat’s, and is answered there', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const board = boardOf(c)
  const { id } = board.start('choose', ask)
  await until(() => c.chat.getSnapshot().pendingQuestions.length === 1, 'the question')
  await c.chat.run('hello')
  const [question] = c.chat.getSnapshot().pendingQuestions
  assert.equal(question.question, 'Which city?')
  assert.equal(c.chat.answerQuestion(question.id, { choice: 'London' }), true)
  await board.wait(id)
  assert.equal(board.get(id)!.state, 'done')
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 0)
  c.chat.dispose()
})

test('guard: the signal of a conversation ends with it, and with the controller', async () => {
  const c = await taskChat()
  const { signal } = c.chat.taskHost!
  const mine = signal(c.sessionId)
  const other = signal('another')
  assert.equal(signal(c.sessionId), mine)
  c.chat.reset()
  assert.equal(mine.aborted, true)
  assert.equal(other.aborted, false)
  await c.chat.forgetSession('another')
  assert.equal(other.aborted, true)
  const last = signal('another')
  assert.equal(last.aborted, false, 'a new one')
  c.chat.dispose()
  assert.equal(last.aborted, true)
  assert.equal(signal('more').aborted, true)
})

test('guard: autopilot chosen for the chat, told at the end of its run, loosens no task', async () => {
  const c = await taskChat(undefined, { toolApproval: { mode: 'ask-writes' } })
  const board = boardOf(c)
  // A run that a conversation answers keeps its mode; the agent is told when it is over.
  c.chat.askAboutWrites()
  c.hold('prices')
  const run = c.chat.run('look prices')
  await until(() => c.ran.length > 0, 'the run')
  const { id } = board.start('mail Bob', {
    ...ask,
    signal: c.chat.taskHost!.signal(c.sessionId),
  })
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  c.chat.setApprovalMode('autopilot')
  c.release('prices')
  await run
  for (let i = 0; i < 20; i++) await turn()
  assert.equal(board.get(id)!.state, 'waiting-for-approval')
  const { agent } = c.chat
  assert.equal(agent!.toolApprovalModeOf(id), 'ask-writes')
  assert.deepEqual(c.ran, ['look prices'])
  board.stopAll()
  c.chat.dispose()
})

test('guard: dispose refuses what a task still asks', async () => {
  const c = await taskChat()
  const board = boardOf(c)
  const { id } = board.start('mail Bob', ask)
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  c.chat.dispose()
  await board.wait(id)
  assert.deepEqual(c.ran, [])
})

test('an agent on a server has none', () => {
  const chat = createRemoteAgentController({ baseUrl: 'https://agent.example' })
  assert.equal(chat.taskHost, undefined)
  chat.dispose()
})

test('after a task the typed chat goes by the mode it shows', async () => {
  const c = await taskChat()
  const board = boardOf(c)
  board.start('look one', { ...ask, signal: c.chat.taskHost!.signal(c.sessionId) })
  await until(() => c.ran.length === 1, 'the task')
  c.chat.setApprovalMode('ask-writes')
  c.chat.setApprovalMode('autopilot')
  await c.chat.run('mail Eve')
  assert.deepEqual(c.ran, ['look one', 'mail__send Eve'])
  // And a stricter one asks, also in the middle of a run.
  c.chat.setApprovalMode('ask-writes')
  const run = c.chat.run('mail Ann')
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  assert.equal(c.ran.length, 2)
  c.chat.stop()
  await run
  board.stopAll()
  c.chat.dispose()
})

test('a chat a task goes in is kept when it is left: what is recorded then is told at once', async () => {
  const c = await taskChat()
  const { chat } = c
  const views: string[] = []
  const released: string[] = []
  chat.followHiddenChats({
    update: (v) => views.push(`${v.sessionId}: ${v.messages.map((m) => m.content).join(' | ')}`),
    release: (id) => released.push(id),
  })
  chat.record({ user: 'hello' }, c.sessionId)
  await turn()
  const release = chat.taskHost!.keep(c.sessionId)
  chat.loadChat({ sessionId: 'another' })
  chat.record({ assistant: 'The task is over.' }, c.sessionId)
  chat.taskHost!.spent(c.sessionId, { inputTokens: 5, outputTokens: 2, totalTokens: 7 })
  release()
  release()
  await until(() => released.length > 0, 'the release')
  assert.equal(views.at(-1), `${c.sessionId}: hello | The task is over.`)
  assert.deepEqual(released, [c.sessionId])
  assert.deepEqual(chat.getSnapshot().messages, [], 'nothing of it in the chat shown')
  assert.equal(chat.getSnapshot().totalUsage.totalTokens, 0)
  assert.deepEqual(chat.getSnapshot().chats, {}, 'no mark: nobody answers it')
  chat.dispose()
})

test('a kept chat opened again is shown as it is here, and deleted is let go of', async () => {
  const c = await taskChat()
  const { chat } = c
  chat.followHiddenChats({ update: () => {}, release: () => {} })
  const release = chat.taskHost!.keep(c.sessionId)
  chat.loadChat({ sessionId: 'another' })
  chat.record({ assistant: 'Over.' }, c.sessionId)
  await turn()
  chat.loadChat({ sessionId: c.sessionId, messages: [] })
  assert.deepEqual(c.said(), ['assistant: Over.'])
  release()
  await turn()
  assert.deepEqual(c.said(), ['assistant: Over.'], 'the chat shown stays')
  // Left without a task: what is stored is what is shown.
  chat.loadChat({ sessionId: 'another' })
  chat.loadChat({ sessionId: c.sessionId, messages: [] })
  assert.deepEqual(c.said(), [])

  chat.taskHost!.keep(c.sessionId)
  chat.loadChat({ sessionId: 'another' })
  await chat.forgetSession(c.sessionId)
  chat.loadChat({ sessionId: c.sessionId, messages: [] })
  assert.deepEqual(c.said(), [])
  chat.dispose()
})

test('guard: the host’s own question: answered once, by its id, or taken away', async () => {
  const c = await taskChat()
  const { taskHost } = c.chat
  const of = (id: string) => ({
    id,
    question: 'Go on?',
    options: [{ label: 'Yes' }, { label: 'No' }],
    multiple: false,
    allowOther: false,
  })
  const asked = taskHost!.ask(of('q1'), new AbortController().signal)
  const [question] = c.chat.getSnapshot().pendingQuestions
  assert.deepEqual([question.id, question.expiresAt], ['q1', undefined])
  assert.equal(c.chat.answerQuestion('q0', { choice: ['Yes'] }), false)
  assert.equal(c.chat.answerQuestion('q1', { choice: ['Yes'] }), true)
  assert.deepEqual(await asked, { choice: ['Yes'] })
  const gone = new AbortController()
  const other = taskHost!.ask(of('q2'), gone.signal)
  gone.abort()
  assert.deepEqual(await other, { declined: true })
  assert.deepEqual(c.chat.getSnapshot().pendingQuestions, [])
  const last = taskHost!.ask(of('q3'), new AbortController().signal)
  c.chat.dispose()
  assert.deepEqual(await last, { declined: true })
})
