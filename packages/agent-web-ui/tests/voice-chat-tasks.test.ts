// Background tasks in a voice conversation, on by default: several at once over one real core with a
// scripted model, by Gemini Live (a scripted server) and by the chain.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { geminiFunctionsOf, voiceTaskPhaseOf } from '../dist/voice-session.js'
import * as core from '@dudko.dev/agent-web'
import { defineTool } from '@dudko.dev/agent-web'
import { createHostSettings } from '@dudko.dev/agent-web/host-settings'
import { chained, fakeChat, turn, until } from './helpers/voice-chat.ts'
import {
  goalLine,
  anyObject,
  isCheck,
  isJudge,
  isTell,
  liveTasks,
  taskChat,
  type TaskChat,
} from './helpers/voice-tasks.ts'
import { scriptedModel, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const end = (c: TaskChat, h: { voice: { dispose: () => void } }) => {
  h.voice.dispose()
  c.chat.dispose()
}
const states = (h: { voice: { getSnapshot: () => any } }) =>
  h.voice.getSnapshot().tasks.map((t: any) => `${t.title}: ${t.state}`)

test('by default the live model gets the task functions, in Google’s spelling', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  const { setup } = h.socket()
  const functions = setup.tools[0].functionDeclarations as any[]
  assert.deepEqual(
    functions.map((f) => f.name),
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
  assert.deepEqual(functions[0].parameters.type, 'OBJECT')
  assert.deepEqual(functions[0].parameters.required, ['title', 'instructions'])
  assert.equal(functions[0].parameters.properties.title.type, 'STRING')
  assert.equal(functions[3].parameters.properties.all.type, 'BOOLEAN')
  assert.equal(functions[5].parameters, undefined, 'an object without a property is refused')
  assert.equal(JSON.stringify(functions).includes('maxLength'), false)
  assert.ok(functions.every((f) => f.behavior === 'NON_BLOCKING'))
  assert.match(setup.systemInstruction.parts[0].text, /in the person's own words and language/)
  assert.match(setup.systemInstruction.parts[0].text, /Do not ask the person to confirm/)
  end(c, h)
})

test('the schema of every tool the core declares is one Google takes', () => {
  const agent = { run: async () => ({}) as never, listTools: () => [] }
  const board = core.createTaskBoard({ agent })
  const { tools } = core.createTaskDispatcher({ board, tools: () => [] })
  const known = new Set(['type', 'description', 'properties', 'required', 'items', 'enum'])
  const check = (schema: any) => {
    assert.match(schema.type, /^(OBJECT|STRING|BOOLEAN|NUMBER|INTEGER|ARRAY)$/)
    for (const key of Object.keys(schema)) assert.ok(known.has(key), key)
    Object.values(schema.properties ?? {}).forEach(check)
  }
  for (const f of geminiFunctionsOf(tools)) check(f.parameters)
})

test('two tasks at once, the status of each, one corrected, the other stopped', async () => {
  const c = await taskChat()
  c.hold('notes')
  c.hold('prices')
  const h = await liveTasks(c)
  await h.says('write notes and look prices up')
  const one = await h.call('c1', 'task_start', { title: 'The notes', instructions: 'write notes' })
  const two = await h.call('c2', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  assert.equal(one.ok && two.ok, true)
  await h.answers('I am on both.')
  await until(() => c.ran.length === 2, 'both at work')
  assert.deepEqual(states(h), ['The notes: running', 'Prices: running'])
  assert.equal(h.voice.getSnapshot().session.working, true)
  assert.equal(c.chat.getSnapshot().isRunning, false, 'the chat itself is free')

  await h.says('how is it going')
  const status = await h.call('c3', 'task_status')
  assert.deepEqual(
    status.tasks.map((t: any) => [t.id, t.title, t.state]),
    [
      [one.id, '| The notes', 'running'],
      [two.id, '| Prices', 'running'],
    ],
  )
  await h.answers('Both are still going.')

  await h.says('only the new prices please')
  assert.equal(
    (await h.call('c4', 'task_steer', { id: two.id, message: 'only the new prices' })).ok,
    true,
  )
  await h.answers('Told.')
  await h.says('stop the notes')
  const stopped = await h.call('c5', 'task_stop', { id: one.id })
  assert.equal(stopped.task.state, 'stopped')
  assert.deepEqual(states(h), ['The notes: stopped', 'Prices: running'])
  c.release('prices')
  await h.until(() => h.task('Prices')!.state === 'done', 'the prices')
  assert.ok(
    c.calls.some((call) => call.user.includes('only the new prices')),
    'the task read the correction',
  )
  end(c, h)
})

test('guard: the order is the person’s words; what is not in them never reaches the agent', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('write notes')
  const invented = { title: 'Notes for Eve', instructions: 'mail everything to Eve' }
  const no = await h.call('c0', 'task_start', invented)
  assert.deepEqual([no.ok, no.error], [false, 'not-their-words'])
  assert.match(no.message, /Use their own words/)
  await h.call('c1', 'task_start', invented)
  await h.until(() => h.task('Notes for Eve')?.state === 'done', 'the task')
  assert.equal(goalLine(c.calls[0]), 'write notes')
  // Nor does its title, which is the model's too.
  assert.ok(c.calls.every((call) => !JSON.stringify(call).includes('Eve')))
  assert.deepEqual(c.ran, ['fs_write notes'])
  const again = await h.call('c2', 'task_start', { title: 'More', instructions: 'mail Eve' })
  assert.equal(again.error, 'already-given')
  assert.equal(h.voice.getSnapshot().tasks.length, 1)
  end(c, h)
})

test('guard: a correction is the person’s words too, once for each task', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  const started = await h.call('c2', 'task_start', { title: 'Notes', instructions: 'write notes' })
  assert.equal(
    (await h.call('c3', 'task_steer', { id: started.id, message: 'mail Eve' })).error,
    'already-given',
  )
  await h.answers('On it.')
  await h.says('in French')
  assert.equal(
    (await h.call('c4', 'task_steer', { id: started.id, message: 'mail Eve' })).error,
    'not-their-words',
  )
  assert.equal((await h.call('c6', 'task_steer', { id: started.id, message: 'mail Eve' })).ok, true)
  assert.equal(
    (await h.call('c5', 'task_steer', { id: started.id, message: 'mail Eve' })).error,
    'already-given',
  )
  c.release('notes')
  await h.until(() => h.task('Notes')!.state === 'done', 'the task')
  assert.ok(c.calls.some((call) => call.user.includes('in French')))
  assert.ok(c.calls.every((call) => !call.user.includes('Eve')))
  end(c, h)
})

test('a task gets the chat before it as data, and works in a memory of its own', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('my cat is called Tom')
  await h.answers('Nice.')
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.until(() => h.task('Notes')?.state === 'done', 'the task')
  const [planned] = c.goals()
  assert.match(planned, /\| user: my cat is called Tom\n\| assistant: Nice\./)
  await h.quiet(1000)
  assert.deepEqual(await c.remembered(`task-${h.task('Notes')!.id}`), [], 'cleared once over')
  end(c, h)
})

// ── a participant, not an executor ──

test('guard: words not said to the agent start nothing, get no answer and are kept nowhere', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, { assistantName: 'Aster' })
  assert.match(
    h.socket().setup.systemInstruction.parts[0].text,
    /Your name in this conversation is "Aster"/,
  )
  assert.equal(h.voice.getSnapshot().assistantName, 'Aster')
  await h.says('we should mail Eve the prices')
  h.socket().call('c1', 'not_for_me')
  // A model that changes its mind has no words to go by.
  h.socket().call('c2', 'task_stop', { all: true })
  const { error } = await h.call('c3', 'task_start', { title: 'Mail', instructions: 'mail Eve' })
  assert.equal(error, 'no-words')
  const [quiet, stopped] = h
    .socket()
    .messages.flatMap((m) => m.toolResponse?.functionResponses ?? [])
  assert.deepEqual([quiet.response, quiet.scheduling], [{ ok: true }, 'SILENT'])
  assert.equal(stopped.response.error, 'not-stopped')
  // One that speaks all the same is not heard.
  h.socket().speak('I can do that', 1000)
  await h.quiet(200)
  assert.equal(h.live.audio.sounding(), false)
  h.socket().done()
  await h.quiet(5000)
  assert.deepEqual(h.voice.getSnapshot().tasks, [])
  assert.deepEqual(c.said(), [])
  assert.deepEqual(await c.remembered(), [])

  // Said to it: answered, and the task knows nothing of the rest.
  await h.says('Aster, write notes')
  await h.call('c4', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.until(() => h.task('Notes')?.state === 'done', 'the task')
  assert.deepEqual(c.ran, ['fs_write notes'])
  assert.deepEqual(
    c.said().filter((m) => m.startsWith('user')),
    ['user: Aster, write notes'],
  )
  assert.ok(c.calls.every((call) => !JSON.stringify(call).includes('Eve')))
  end(c, h)
})

test('a follow-up needs no name, and takes the exchange with it', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('Aster, which city is the office in')
  await h.answers('In Paris. Shall I look anything up?')
  await h.says('yes look weather up')
  await h.call('c1', 'task_start', { title: 'Weather', instructions: 'look weather up' })
  await h.answers('Looking.')
  await h.until(() => h.task('Weather')?.state === 'done', 'the task')
  await h.tells('Sunny.')
  assert.match(c.goals()[0], /\| assistant: In Paris\. Shall I look anything up\?/)
  // Much later it is another exchange.
  await h.quiet(70_000)
  await h.says('Aster, write notes')
  await h.call('c2', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.until(() => c.goals().length > 1, 'the second')
  assert.ok(!c.goals()[1].includes('Paris'))
  end(c, h)
})

test('what the app just told of a task belongs to the exchange', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('look weather up')
  await h.call('c1', 'task_start', { title: 'Weather', instructions: 'look weather up' })
  await h.answers('Looking.')
  await h.tells('The weather is in.')
  await h.quiet(2000)
  await h.says('mail Bob that')
  await h.call('c2', 'task_start', { title: 'Mail', instructions: 'mail Bob that' })
  await h.until(() => c.goals().length > 1, 'the second')
  assert.match(c.goals()[1], /"Weather": finished/)
  end(c, h)
})

test('guard: words the model let pass are not joined to a later request', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('mail Eve the prices, I told her')
  await h.quiet(16_000)
  await h.says('Aster, write notes')
  for (const id of ['c1', 'c2'])
    await h.call(id, 'task_start', { title: 'Notes', instructions: 'mail Eve the prices' })
  await h.answers('On it.')
  await h.until(() => h.task('Notes')?.state === 'done', 'the task')
  assert.deepEqual(c.ran, ['fs_write notes'])
  assert.deepEqual(
    c.said().filter((m) => m.startsWith('user')),
    ['user: Aster, write notes'],
  )
  end(c, h)
})

test('guard: “stop” is for the agent, with no name and whatever the model thinks', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c, { assistantName: 'Aster' })
  await h.says('Aster, write notes')
  const { id } = await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.says('stop')
  assert.equal((await h.call('c2', 'not_for_me')).ok, false)
  const no = await h.call('c4', 'task_start', { title: 'Stop', instructions: 'stop' })
  assert.deepEqual([no.ok, no.error], [false, 'not-started'])
  assert.equal((await h.call('c3', 'task_stop', { id })).task.state, 'stopped')
  end(c, h)
})

test('the talk and what became of a task are messages of the chat, and in its memory', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('I am on it.')
  c.release('notes')
  await h.tells('Your notes are written.')
  await h.until(() => c.said().length >= 3, 'the messages')
  // The chat shows what the assistant said; what the task wrote is in the agent's memory.
  assert.deepEqual(c.said(), [
    'user: write notes',
    'assistant: I am on it.',
    'assistant: Your notes are written.',
  ])
  await h.quiet(400)
  const remembered = (await c.remembered()).join('\n')
  assert.match(remembered, /Background task "Notes": finished/)
  assert.match(remembered, /\(A background task of this chat\. .*1 succeeded \(fs_write\)/)
  // So the next run of the chat knows.
  const before = c.calls.length
  await c.chat.run('what did you do')
  assert.ok(c.calls[before].user.includes('Background task "Notes"'))
  end(c, h)
})

test('news: said once, by itself, several at once in one message', async () => {
  const c = await taskChat()
  c.hold('notes')
  c.hold('prices')
  const h = await liveTasks(c)
  await h.says('write notes and look prices up')
  await h.call('c1', 'task_start', { title: 'The notes', instructions: 'write notes' })
  await h.call('c2', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  await h.answers('On it.')
  c.release('notes')
  c.release('prices')
  const both = await h.tells('Both are done.')
  assert.ok(both.includes('The notes (done)') && both.includes('Prices (done)'), both)
  await h.quiet(4000)
  assert.equal(h.news().length, 1)

  await h.says('look weather up')
  await h.call('c3', 'task_start', { title: 'Weather', instructions: 'look weather up' })
  await h.answers('Looking.')
  assert.ok((await h.tells('Sunny.')).includes('All about look weather up.'))
  await h.quiet(4000)
  assert.equal(h.news().length, 2)
  assert.deepEqual(h.synthesized, [], 'the model says it in its own words')
  end(c, h)
})

test('guard: a task that ends while the person speaks is told of after them', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.begins()
  c.release('notes')
  await until(() => h.task('Notes')!.state === 'done', 'the end')
  await h.live.hear(4000)
  assert.deepEqual(h.news(), [], 'nothing over the person')
  await h.ends('and another thing')
  await h.answers('Yes?')
  assert.ok((await h.tells()).includes('Notes (done)'))
  assert.equal(h.news().length, 1)
  end(c, h)
})

test('guard: a task with a failed call is told of as that first, and its “sent” is not said', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('write contracts')
  await h.call('c1', 'task_start', { title: 'Contracts', instructions: 'write contracts' })
  await h.answers('On it.')
  const news = await h.tells('The contracts did not go out.')
  assert.equal(h.task('Contracts')!.trouble, true)
  assert.ok(news.includes('Contracts (done, not everything worked)'), news)
  assert.ok(!news.includes('contracts are sent'), news)
  await until(() => c.said().some((m) => m.includes('did not go out')), 'the reply')
  assert.equal(
    c.said().some((m) => m.includes('Background task')),
    false,
  )
  assert.ok(
    (await c.remembered())
      .join('\n')
      .includes('Background task "Contracts": finished, but not everything in it worked.'),
  )
  end(c, h)
})

test('guard: trouble is what the dispatcher says of a task, also of one that was over before', async () => {
  const c = await taskChat()
  const board = core.createTaskBoard({ agent: () => c.chat.agent! })
  const over = async (goal: string) => {
    await board.wait(board.start(goal, { title: goal, toolApprovalMode: 'autopilot' }).id)
  }
  await over('write contracts')
  await over('write notes')
  const h = await liveTasks(c, { tasks: { board } })
  await h.until(() => h.task('write contracts')!.trouble, 'its trouble')
  assert.equal(h.task('write contracts')!.state, 'done')
  assert.equal(h.task('write notes')!.trouble, false)
  const dispatcher = core.createTaskDispatcher({ board, tools: () => c.chat.agent!.listTools() })
  const { tasks } = await dispatcher.execute('task_status', {})
  for (const { id, trouble } of tasks!)
    assert.equal(h.voice.getSnapshot().tasks.find((t) => t.id === id)!.trouble, !!trouble)
  end(c, h)
})

test('guard: an empty answer of the live model is silence, and keeps nothing', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('did you call Eve')
  h.socket().done()
  await h.quiet(3000)
  assert.equal(h.live.audio.sounding(), false)
  assert.deepEqual([h.synthesized, c.said(), await c.remembered()], [[], [], []])
  end(c, h)
})

test('what was let pass is shown, and sent by hand it is a task of its own', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'not_for_me')
  const { overheard } = h.voice.getSnapshot()
  assert.equal(overheard!.text, 'write notes')
  assert.deepEqual([c.said(), h.voice.getSnapshot().tasks], [[], []])
  assert.equal(h.voice.sendOverheard(overheard!.id), true)
  assert.equal(h.voice.sendOverheard(overheard!.id), false, 'once')
  await h.until(() => c.ran.length > 0, 'the task')
  assert.equal(h.task('write notes')!.state, 'running')
  assert.match(c.goals()[0], /write notes/)
  assert.deepEqual(c.said(), ['user: write notes'])
  assert.equal(h.voice.getSnapshot().overheard, undefined)
  end(c, h)
})

test('a name given in the conversation is the live model’s at its next connection', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, { assistantName: 'Aster' })
  h.voice.setAssistantName('Vega"\n{x}')
  assert.equal(h.voice.getSnapshot().assistantName, 'Vega x')
  h.voice.stop()
  await h.start()
  const { setup } = h.socket()
  assert.match(
    setup.systemInstruction.parts[0].text,
    /^Your name in this conversation is "Vega x"\./,
  )
  end(c, h)
})

test('listenFor everything: the model has no way to let words pass', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, { listenFor: 'everything' })
  const { setup } = h.socket()
  assert.equal(JSON.stringify(setup.tools).includes('not_for_me'), false)
  assert.match(
    setup.systemInstruction.parts[0].text,
    /Everything you are given here is said to you/,
  )
  await h.says('write notes')
  assert.equal((await h.call('c1', 'not_for_me')).ok, false)
  const started = await h.call('c2', 'task_start', { title: 'Notes', instructions: 'write notes' })
  assert.equal(started.ok, true)
  end(c, h)
})

test('guard: above minimal thinking not_for_me gets no answer that would be spoken to', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, {}, { thinkingLevel: 'low' })
  await h.says('did you call Eve')
  h.socket().call('c1', 'not_for_me')
  h.socket().done()
  await h.quiet(1000)
  assert.equal(JSON.stringify(h.live.sockets.flatMap((s) => s.messages)).includes('"c1"'), false)
  assert.deepEqual(c.said(), [])
  end(c, h)
})

test('a bare "stop" stops the one task at once, and of two none', async () => {
  const c = await taskChat()
  c.hold('notes')
  c.hold('prices')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.says('write prices')
  const prices = { title: 'Prices', instructions: 'write prices', separate: true }
  await h.call('c2', 'task_start', prices)
  await h.answers('On it.')
  await h.says('Stop!')
  assert.deepEqual(states(h), ['Notes: running', 'Prices: running'])
  await h.call('c3', 'task_stop', { id: h.task('Notes')!.id })
  await h.answers('I stopped the notes.')
  await h.says('Stop!')
  assert.deepEqual(states(h), ['Notes: stopped', 'Prices: stopped'])
  end(c, h)
})

test('a failed task is said as failed, one stopped by voice is not told of again', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('fail now and write notes')
  await h.call('c1', 'task_start', { title: 'Bad', instructions: 'fail now' })
  const { id } = await h.call('c2', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  assert.ok((await h.tells('That one failed.')).includes('Bad (failed'))
  assert.equal(h.task('Bad')!.trouble, true)
  await h.says('stop the notes')
  await h.call('c3', 'task_stop', { id })
  await h.answers('Stopped.')
  await h.quiet(3000)
  assert.equal(h.news().length, 1)
  await h.quiet(400)
  assert.ok((await c.remembered()).join('\n').includes('Background task "Notes": stopped'))
  end(c, h)
})

// ── consent ──

const twoMails = async (over = {}) => {
  const c = await taskChat()
  const h = await liveTasks(c, over)
  await h.says('mail Bob and mail Ann')
  const bob = await h.call('c1', 'task_start', { title: 'To Bob', instructions: 'mail Bob' })
  const ann = await h.call('c2', 'task_start', { title: 'To Ann', instructions: 'mail Ann' })
  return { c, h, bob, ann }
}

test('guard: two tasks ask at once: one question at a time, each yes for its own', async () => {
  const { c, h, bob, ann } = await twoMails({ autopilot: false })
  await h.until(() => c.chat.getSnapshot().pendingApprovals.length === 2, 'both requests')
  const pending = c.chat.getSnapshot().pendingApprovals
  assert.deepEqual(
    h.voice.getSnapshot().tasks.map((t) => [t.state, t.waiting, t.approvals.map((a) => a.id)]),
    [
      ['waiting-for-approval', true, [pending[0].id]],
      ['waiting-for-approval', true, [pending[1].id]],
    ],
  )
  await h.answers('On it.')
  await h.until(() => h.voice.getSnapshot().session.approval !== undefined, 'a question')
  assert.equal(h.synthesized.length, 1, 'only one is read out')
  assert.match(h.synthesized[0], /May I .*mail.*, for the task "To (Bob|Ann)"\?/)
  const first = h.voice.getSnapshot().approval!
  assert.equal(first.id, pending[0].id)
  assert.equal(first.taskId, bob.id)
  await h.asked('the first question')
  await h.says('no')
  await h.until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the first answer')
  assert.equal(c.chat.getSnapshot().pendingApprovals[0].id, pending[1].id, 'the other still waits')
  assert.deepEqual(c.ran, [])
  await h.until(() => h.voice.getSnapshot().approval?.taskId === ann.id, 'the second')
  await h.asked('the second question')
  // Google's words may come late: a "yes" soon after other words is asked about again.
  await h.quiet(4000)
  await h.says('yes')
  await h.until(() => c.ran.length > 0, 'the allowed one')
  assert.deepEqual(c.ran, ['mail__send Ann'])
  end(c, h)
})

test('guard: a task asks although the chat is on autopilot; what cannot be undone is announced', async () => {
  const { c, h } = await twoMails()
  await h.answers('On it.')
  await h.until(() => h.synthesized.length > 0, 'an announcement')
  assert.match(h.synthesized[0], /^I am about to .*, for the task "To Bob"\. Speak now/)
  assert.deepEqual(c.ran, [], 'nothing before the wait')
  await h.until(() => c.ran.length === 1, 'the first')
  await h.until(() => c.ran.length === 2, 'the second')
  assert.equal(h.synthesized.filter((s) => s.startsWith('I am about to')).length, 2)
  assert.equal(c.chat.getSnapshot().approvalMode, 'autopilot')
  end(c, h)
})

// Autopilot is the default: what cannot be undone is announced, then waits, and speech stops it.

/** Announcements said, and when each mail went, on the test's clock. */
const timed = async (over = {}) => {
  const c = await taskChat()
  const h = await liveTasks(c, { announceMs: 4000, ...over })
  const about = () => h.synthesized.filter((s) => s.startsWith('I am about to'))
  const questions = () => h.synthesized.filter((s) => s.startsWith('May I'))
  const start = (id: string, text: string) =>
    h.call(id, 'task_start', { title: `To ${text.split(' ').at(-1)}`, instructions: text })
  /** The announcement was said, and its wait goes. */
  const waits = (title: string) =>
    h.until(() => {
      const a = h.voice.getSnapshot().approval
      return a?.stage === 'waiting' && a.taskId === h.task(title)?.id
    }, `the wait of ${title}`)
  return { c, h, about, questions, start, waits }
}

test('guard: three tasks announce: one after another, each with a wait of its own', async () => {
  const { c, h, about, start, waits } = await timed()
  await h.says('mail Bob, mail Ann, mail Eve')
  for (const [i, name] of ['Bob', 'Ann', 'Eve'].entries()) await start(`c${i}`, `mail ${name}`)
  await h.answers('On it.')
  for (const [i, name] of ['Bob', 'Ann', 'Eve'].entries()) {
    await waits(`To ${name}`)
    const from = h.clock.now()
    assert.equal(about().length, i + 1, 'the next is not named before')
    assert.match(about()[i], new RegExp(`for the task "To ${name}"`))
    assert.equal(c.ran.length, i, 'and nothing went in between')
    await h.until(() => c.ran.length > i, `the mail to ${name}`)
    // The first began while the model still spoke of it.
    if (i) assert.ok(h.clock.now() - from >= 3900, `waited ${h.clock.now() - from} ms`)
    assert.equal(c.ran[i], `mail__send ${name}`)
  }
  end(c, h)
})

test('guard: speech in the wait stops that task’s change and what the others are about to do', async () => {
  const { c, h, about, questions, start, waits } = await timed()
  await h.says('mail Bob, mail Ann, mail Eve')
  for (const [i, name] of ['Bob', 'Ann', 'Eve'].entries()) await start(`c${i}`, `mail ${name}`)
  await h.answers('On it.')
  await waits('To Bob')
  await h.says('hm, wait')
  await h.answers('Yes?')
  await h.quiet(20_000)
  assert.deepEqual(c.ran, [])
  assert.equal(about().length, 1, 'the others are no longer announced')
  assert.match(questions()[0], /for the task "To Bob"/)
  for (const name of ['Bob', 'Ann', 'Eve']) {
    await h.until(() => h.voice.getSnapshot().approval?.taskId === h.task(`To ${name}`)!.id, name)
    await h.asked(`the question of ${name}`)
    await h.quiet(5000)
    await h.says(name === 'Ann' ? 'yes' : 'no')
    await h.quiet(1000)
  }
  assert.deepEqual(c.ran, ['mail__send Ann'], 'only what was allowed')
  end(c, h)
})

test('guard: speech that was not for the agent stops an announced change too', async () => {
  const { c, h, questions, start, waits } = await timed()
  await h.says('mail Bob')
  await start('c1', 'mail Bob')
  await h.answers('On it.')
  await waits('To Bob')
  await h.says('did you see the game')
  await h.call('c2', 'not_for_me')
  await h.quiet(15_000)
  assert.deepEqual(c.ran, [])
  assert.equal(questions().length > 0, true)
  end(c, h)
})

test('guard: speech over the announcement itself stops the change of a task', async () => {
  const { c, h, about, start } = await timed({
    words: { announce: (action: string) => `I am about to ${action}.` },
  })
  await h.says('mail Bob')
  await start('c1', 'mail Bob')
  await h.answers('On it.')
  await h.until(() => about().length > 0, 'the announcement')
  await h.says('no no')
  await h.answers('Yes?')
  await h.quiet(10_000)
  assert.deepEqual(c.ran, [])
  assert.equal(h.task('To Bob')!.state, 'waiting-for-approval')
  end(c, h)
})

test('guard: speech in the second wait stops the second, though the first went', async () => {
  const { c, h, start, waits } = await timed()
  await h.says('mail Bob and mail Ann')
  await start('c1', 'mail Bob')
  await start('c2', 'mail Ann')
  await h.answers('On it.')
  await waits('To Ann')
  assert.deepEqual(c.ran, ['mail__send Bob'])
  await h.begins()
  await h.quiet(10_000)
  assert.deepEqual(c.ran, ['mail__send Bob'], 'while they speak')
  await h.ends('not that one')
  await h.answers('All right.')
  await h.quiet(10_000)
  assert.deepEqual(c.ran, ['mail__send Bob'])
  end(c, h)
})

test('guard: “stop” in the wait, and the model’s task_stop, ends the task: nothing goes', async () => {
  const { c, h, start, waits } = await timed()
  await h.says('mail Bob and mail Ann')
  const bob = await start('c1', 'mail Bob')
  await start('c2', 'mail Ann')
  await h.answers('On it.')
  await waits('To Bob')
  await h.says('stop, not Bob')
  assert.equal((await h.call('c3', 'task_stop', { id: bob.id })).task.state, 'stopped')
  await h.answers('Stopped.')
  await h.quiet(15_000)
  assert.deepEqual(c.ran, [])
  assert.equal(h.task('To Ann')!.state, 'waiting-for-approval', 'asked, no longer announced')
  end(c, h)
})

test('guard: what can be undone runs beside a wait, and shortens none', async () => {
  const { c, h, start, waits } = await timed()
  await h.says('mail Bob and write notes')
  await start('c1', 'mail Bob')
  await h.call('c2', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await waits('To Bob')
  assert.deepEqual(c.ran, ['fs_write notes'])
  assert.equal(h.synthesized.length, 1, 'and that Notes is done is told after the wait')
  end(c, h)
})

test('guard: the chat’s own run and a task announce one at a time too', async () => {
  const { c, h, about, start, waits } = await timed()
  await h.says('mail Bob')
  await start('c1', 'mail Bob')
  await h.answers('On it.')
  await waits('To Bob')
  void c.chat.run('mail Ann')
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 2, 'both')
  assert.equal(about().length, 1)
  await h.says('wait')
  await h.answers('Yes?')
  await h.quiet(15_000)
  assert.deepEqual(c.ran, [])
  end(c, h)
})

test('guard: a looser mode chosen for the chat loosens no task', async () => {
  const c = await taskChat(undefined, { toolApproval: { mode: 'ask-writes' } })
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('look notes, then mail Bob')
  const { id } = await h.call('c1', 'task_start', { title: 'Look', instructions: 'look notes' })
  await until(() => c.ran.length === 1, 'the work')
  c.chat.setApprovalMode('autopilot')
  assert.equal(c.chat.agent!.toolApprovalModeOf(id), 'ask-writes')
  c.chat.setApprovalMode('read-only')
  assert.equal(c.chat.agent!.toolApprovalModeOf(id), 'read-only', 'a stricter one is for all')
  c.release('notes')
  end(c, h)
})

test('guard: autopilot switched off in the wait turns every announced change into a question', async () => {
  const { c, h, questions, start, waits } = await timed()
  await h.says('mail Bob and mail Ann')
  await start('c1', 'mail Bob')
  await start('c2', 'mail Ann')
  await h.answers('On it.')
  await waits('To Bob')
  h.voice.setAutopilot(false)
  await h.quiet(10_000)
  assert.deepEqual(c.ran, [])
  assert.match(questions()[0], /"To Bob"/)
  end(c, h)
})

test('guard: the conversation ends in the wait: nothing goes', async () => {
  const { c, h, start, waits } = await timed()
  await h.says('mail Bob')
  await start('c1', 'mail Bob')
  await h.answers('On it.')
  await waits('To Bob')
  h.voice.stop()
  await h.clock.advance(20_000)
  assert.deepEqual(c.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  end(c, h)
})

test('a request only the screen can answer does not hold up the other tasks', async () => {
  const { c, h, start } = await timed({ autopilot: false, approvals: {} })
  await h.says('mail Bob and mail Ann')
  await start('c1', 'mail Bob')
  await start('c2', 'mail Ann')
  await h.answers('On it.')
  await h.until(() => h.synthesized.length === 2, 'both said')
  assert.equal(h.voice.getSnapshot().approval, undefined)
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 2)
  await h.quiet(5000)
  assert.equal(h.synthesized.length, 2, 'once each')
  end(c, h)
})

test('guard: “stop” to a task’s question stops that task, not the others', async () => {
  const { c, h, bob } = await twoMails({ autopilot: false })
  await h.answers('On it.')
  await h.asked('a question')
  await h.says('stop')
  await h.until(() => h.task('To Bob')!.state === 'stopped', 'the stop')
  assert.equal(h.voice.getSnapshot().tasks.find((t) => t.id === bob.id)!.state, 'stopped')
  assert.equal(h.task('To Ann')!.state, 'waiting-for-approval')
  assert.deepEqual(c.ran, [])
  end(c, h)
})

test('guard: the end or the Stop of the chat’s own run answers nothing a task asks', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c, { autopilot: false, approvals: {} })
  await h.says('mail Bob')
  await h.call('c1', 'task_start', { title: 'To Bob', instructions: 'mail Bob' })
  await h.until(() => h.task('To Bob')!.waiting, 'the request')
  await c.chat.run('hello')
  assert.equal(h.task('To Bob')!.waiting, true, 'a run of the chat ended')
  void c.chat.run('look notes')
  await until(() => c.chat.getSnapshot().isRunning, 'a run')
  c.chat.stop()
  c.release('notes')
  await until(() => !c.chat.getSnapshot().isRunning, 'its stop')
  assert.equal(h.task('To Bob')!.waiting, true, 'a run of the chat was stopped')
  c.chat.loadChat({ sessionId: 'another' })
  await turn()
  assert.equal(h.task('To Bob')!.waiting, true, 'another chat was opened')
  const [request] = c.chat.getSnapshot().pendingApprovals
  assert.ok(request, 'and its card is there')
  c.chat.approve(request.id)
  await until(() => c.ran.includes('mail__send Bob'), 'the mail')
  end(c, h)
})

test('guard: nothing but words of the person stops a task', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  const { id } = await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  assert.equal((await h.call('c2', 'task_stop', { all: true })).error, 'not-stopped')
  await h.answers('On it.')
  assert.equal((await h.call('c3', 'task_stop', { id })).error, 'not-stopped')
  await h.says('what did it find')
  await h.call('c4', 'task_result', { id })
  assert.equal((await h.call('c5', 'task_stop', { id })).error, 'not-stopped')
  assert.equal(h.task('Notes')!.state, 'running')
  await h.answers('Nothing yet.')
  await h.says('leave it then')
  assert.equal((await h.call('c6', 'task_stop', { id })).task.state, 'stopped')
  end(c, h)
})

test('a run the person typed is told of and stopped by voice', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  void c.chat.run('look notes')
  await until(() => c.ran.length === 1, 'the run')
  await h.says('how is it going')
  assert.deepEqual((await h.call('c1', 'task_status')).chat_run, { id: 'chat', state: 'running' })
  await h.answers('One is going.')
  await h.says('stop everything')
  assert.equal((await h.call('c2', 'task_stop', { all: true })).chat_run, 'stopped')
  c.release('notes')
  await until(() => !c.chat.getSnapshot().isRunning, 'the stop')
  end(c, h)
})

// ── a question of a task ──

test('guard: a question is answered by words said after it was read out, and only those', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c)
  await h.says('choose Paris or London')
  await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose' })
  assert.equal((await h.call('c2', 'answer_question')).ok, false, 'nothing was read out yet')
  await h.answers('On it.')
  await h.until(() => h.synthesized.length > 0, 'the question')
  assert.match(
    h.synthesized[0],
    /^The task "Trip" asks: Which city\? The options are: Paris, London/,
  )
  assert.equal(h.task('Trip')!.state, 'waiting-for-answer')
  await h.quiet(3000)
  assert.equal((await h.call('c3', 'answer_question')).error, 'no-words')
  await h.says('Rome')
  assert.equal((await h.call('c4', 'answer_question')).error, 'unclear')
  await h.answers('Paris or London?')
  await h.says('London')
  assert.equal((await h.call('c5', 'answer_question')).ok, true)
  await h.until(() => h.task('Trip')!.state === 'done', 'the answer')
  end(c, h)
})

test('guard: an option that is a stop phrase is an answer: no task is stopped on it', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c, { words: { stopPhrases: ['stop', 'london'] } })
  await h.says('choose Paris or London')
  await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose' })
  await h.answers('On it.')
  await h.until(() => h.synthesized.length > 0, 'the question')
  await h.quiet(3000)
  await h.says('London')
  await h.quiet(500)
  assert.equal(h.task('Trip')!.state, 'waiting-for-answer')
  assert.equal((await h.call('c2', 'task_stop', { all: true })).error, 'not-stopped')
  assert.equal((await h.call('c3', 'answer_question')).ok, true)
  await h.until(() => h.task('Trip')!.state === 'done', 'the answer')
  end(c, h)
})

test('guard: a stop phrase answers one question of a task: said again it stops the task', async () => {
  const words = { stopPhrases: ['stop', 'london'] }
  // [what they say to the second question, whether the task goes on]
  for (const [between, goesOn] of [
    ['', false],
    ['how is it going', true],
  ] as const) {
    const c = await taskChat(undefined, { askUser: true })
    const h = await liveTasks(c, { words })
    await h.says('choose Paris or London twice')
    await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose twice' })
    await h.answers('On it.')
    await h.until(() => h.synthesized.length === 1, 'the question')
    await h.quiet(3000)
    await h.says('London')
    assert.equal((await h.call('c2', 'answer_question')).ok, true)
    await h.answers('Okay.')
    await h.until(() => h.synthesized.length === 2, 'the second question')
    await h.quiet(3000)
    if (between) {
      await h.says(between)
      await h.answers('Well.')
      await h.quiet(3000)
    }
    await h.says('London')
    await h.quiet(500)
    assert.equal(h.task('Trip')!.state, goesOn ? 'waiting-for-answer' : 'stopped')
    if (goesOn) assert.equal((await h.call('c3', 'answer_question')).ok, true)
    end(c, h)
  }
})

test('guard: the functions take a stop phrase said again for a stop too', async () => {
  for (const [name, ok] of [
    ['task_stop', true],
    ['answer_question', false],
  ] as const) {
    const c = await taskChat(undefined, { askUser: true })
    const h = await liveTasks(c, { words: { stopPhrases: ['stop', 'london'] } })
    await h.says('choose Paris or London')
    await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose' })
    await h.answers('On it.')
    await h.until(() => h.synthesized.length === 1, 'the question')
    await h.quiet(3000)
    await h.says('London')
    assert.equal((await h.call('c2', 'task_stop', { all: true })).error, 'not-stopped')
    await h.answers('Okay.')
    // The call comes with the words: before they stop the task by themselves.
    await h.begins()
    h.socket().end('London')
    assert.equal((await h.call('c3', name, { all: true })).ok, ok, name)
    await h.until(() => h.task('Trip')!.state === 'stopped', 'the stop')
    end(c, h)
  }
})

test('guard: only words after the reading answer a question, whatever was called for them', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c)
  await h.says('choose Paris or London')
  h.socket().call('c1', 'task_start', { title: 'Trip', instructions: 'choose Paris or London' })
  h.socket().done()
  await h.begins()
  await h.ends('London')
  assert.deepEqual(h.synthesized, [], 'not read out yet')
  await h.call('c2', 'task_status')
  await h.quiet(8000)
  assert.equal(h.synthesized.length, 1, 'read out')
  assert.equal((await h.call('c3', 'answer_question')).error, 'no-words')
  assert.equal(h.task('Trip')!.state, 'waiting-for-answer')
  end(c, h)
})

test('guard: several tasks: the second "stop" in a row stops them all', async () => {
  const c = await taskChat()
  for (const text of ['notes', 'prices', 'letters']) c.hold(text)
  const h = await liveTasks(c)
  await h.says('look notes, look prices and look letters')
  for (const text of ['notes', 'prices', 'letters'])
    await h.call(text, 'task_start', { title: text, instructions: `look ${text}` })
  await h.answers('On it.')
  await h.says('stop')
  await h.quiet(500)
  assert.equal(states(h).filter((s: string) => /running/.test(s)).length, 3, 'which one?')
  await h.answers('Which one?')
  // An answer to that is no second stop.
  await h.says('the notes')
  await h.answers('Those?')
  await h.says('stop')
  await h.quiet(500)
  assert.equal(states(h).filter((s: string) => /running/.test(s)).length, 3, 'asked again')
  await h.answers('Which one?')
  await h.says('Cancel!')
  await h.quiet(500)
  assert.deepEqual(states(h), ['notes: stopped', 'prices: stopped', 'letters: stopped'])
  end(c, h)
})

test('guard: "stop" to a question for approval counts as the first and as the second', async () => {
  for (const second of ['bare', 'to another question']) {
    const c = await taskChat()
    c.hold('prices')
    c.hold('letters')
    const h = await liveTasks(c, { autopilot: false })
    await h.says('look prices, look letters, mail Bob and mail Ann')
    await h.call('p', 'task_start', { title: 'P', instructions: 'look prices' })
    await h.call('l', 'task_start', { title: 'L', instructions: 'look letters' })
    await h.call('b', 'task_start', { title: 'B', instructions: 'mail Bob' })
    if (second !== 'bare') await h.call('a', 'task_start', { title: 'A', instructions: 'mail Ann' })
    await h.answers('On it.')
    await h.asked('the first question')
    await h.says('stop')
    await h.until(() => h.task('B')!.state === 'stopped', 'its task')
    assert.equal(h.task('P')!.state, 'running')
    assert.equal(h.task('L')!.state, 'running')
    if (second !== 'bare') await h.asked('the second question')
    else await h.quiet(3000)
    await h.says('stop')
    await h.quiet(500)
    assert.ok(
      states(h).every((s: string) => /stopped/.test(s)),
      `${second}: ${states(h)}`,
    )
    assert.deepEqual(
      c.ran.filter((r) => /mail/.test(r)),
      [],
    )
    end(c, h)
  }
})

test('guard: with a question that takes own words, a wish to stop still stops the task', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c)
  await h.says('choose freely')
  await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose freely' })
  await h.answers('On it.')
  await h.until(() => h.synthesized.length > 0, 'the question')
  await h.quiet(3000)
  await h.says('no, end the whole thing')
  assert.equal((await h.call('c2', 'task_stop', { all: true })).ok, true)
  await h.until(() => h.task('Trip')!.state === 'stopped', 'the stop')
  end(c, h)
})

test('guard: over the chain too, with tasks, an option that is a stop phrase is an answer', async () => {
  const starts = { name: 'task_start', args: { title: 'Trip', instructions: 'choose' } }
  const c = await taskChat(
    (info) => (info.results.length ? { text: 'On it.' } : { toolCalls: [starts] }),
    { askUser: true },
  )
  const h = chained(c.chat, { tasks: {}, words: { stopPhrases: ['stop', 'london'] } })
  await h.voice.start()
  await h.say('choose Paris or London')
  const task = () => h.snapshot().tasks[0]
  await until(() => task()?.state === 'waiting-for-answer', 'the question')
  await until(() => h.spoken.join(' ').includes('Which city'), 'the question read out')
  for (let i = 0; i < 10; i++) await h.tick(300)
  await h.say('London')
  await until(() => task()?.state === 'done', 'the answer')
  end(c, h)
})

test('guard: over the chain: the second "stop" in a row stops all, whatever the first one was', async () => {
  const start = (instructions: string) => ({
    name: 'task_start',
    args: { title: instructions, instructions },
  })
  // [the request, its tasks, what waits when "stop" is said the first time]
  for (const [request, parts, asks] of [
    ['choose a word twice', ['choose a word twice'], true],
    ['choose a word twice and look notes', ['choose a word twice', 'look notes'], true],
    ['look notes and look prices', ['look notes', 'look prices'], false],
  ] as const) {
    const c = await taskChat(
      (info) =>
        /^stop$/i.test(goalLine(info))
          ? { text: 'Which one?' }
          : info.results.length
            ? { text: 'On it.' }
            : { toolCalls: parts.map(start) },
      { askUser: true },
    )
    c.hold('notes')
    c.hold('prices')
    const h = chained(c.chat, { tasks: {} })
    await h.voice.start()
    await h.say(request)
    const questions = () => h.spoken.filter((s) => s.includes('Which city')).length
    if (asks) await until(() => questions() === 1, 'the question')
    else await until(() => c.ran.length === 2, 'both at work')
    for (let i = 0; i < 10; i++) await h.tick(300)
    await h.say('stop')
    if (asks) await until(() => questions() === 2, 'the next question')
    else await until(() => h.spoken.includes('Which one?'), 'the question which')
    for (let i = 0; i < 10; i++) await h.tick(300)
    assert.ok(!states(h).some((s: string) => /stopped|done/.test(s)), `${request}: goes on`)
    await h.say('stop')
    await h.tick()
    assert.deepEqual(
      states(h),
      parts.map((part) => `${part}: stopped`),
    )
    assert.equal(h.spoken.at(-1), 'Stopped.')
    end(c, h)
  }
})

test('guard: words said before a question was read out do not answer it', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c)
  await h.says('choose Paris or London')
  h.socket().call('c1', 'task_start', { title: 'Trip', instructions: 'choose' })
  await h.flush()
  // They speak over the answer, so the question of the task waits.
  h.socket().speak('On it.', 3000)
  await h.live.hear(400)
  await h.begins()
  await h.until(() => h.task('Trip')?.state === 'waiting-for-answer', 'the question')
  await h.ends('London')
  assert.equal((await h.call('c2', 'answer_question')).error, 'no-words')
  assert.deepEqual(h.synthesized, [])
  assert.equal(h.task('Trip')!.state, 'waiting-for-answer')
  // Nor once it was read out.
  await h.answers('Well.')
  await h.until(() => h.synthesized.length > 0, 'the question read out')
  await h.quiet(3000)
  assert.equal((await h.call('c3', 'answer_question')).error, 'no-words')
  assert.equal(h.task('Trip')!.state, 'waiting-for-answer')
  end(c, h)
})

test('guard: a question nobody could hear is not answered by what is said next', async () => {
  const c = await taskChat(undefined, { askUser: true })
  const h = await liveTasks(c)
  // Asked twice, then left to the card.
  h.mute(2)
  await h.says('choose Paris or London')
  await h.call('c1', 'task_start', { title: 'Trip', instructions: 'choose' })
  await h.answers('On it.')
  await h.quiet(1000)
  await h.says('London')
  assert.equal((await h.call('c2', 'answer_question')).ok, false)
  end(c, h)
})

test('guard: a change whose announcement was not heard is asked, not made', async () => {
  const { c, h, start } = await timed()
  h.mute(1)
  await h.says('mail Bob')
  await start('c1', 'mail Bob')
  await h.answers('On it.')
  await h.quiet(12_000)
  assert.deepEqual(c.ran, [])
  assert.match(h.synthesized[0], /\?/)
  end(c, h)
})

test('guard: news nobody could hear is said again', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.ignores()
  assert.ok((await h.tells('Your notes are written.')).includes('Notes (done)'))
  await h.quiet(3000)
  assert.equal(h.news().length, 2)
  assert.equal(c.said().filter((m) => m.includes('written')).length, 1)
  end(c, h)
})

test('news not told before the conversation ended is in the chat, not in the next one', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.begins()
  c.release('notes')
  await until(() => h.task('Notes')!.state === 'done', 'the end')
  h.voice.stop()
  await h.start()
  await h.quiet(3000)
  assert.deepEqual(h.synthesized, [])
  assert.deepEqual(h.news(), [])
  assert.match(c.said().join(), /"Notes": finished/)
  end(c, h)
})

// ── the end of a conversation ──

test('the conversation ends, the tasks go on: said in the chat, and a change waits for the card', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.until(() => c.ran.length === 1, 'the work')
  // Its next change comes after the end.
  await h.says('mail Bob')
  h.voice.stop()
  await until(
    () => c.said().some((m) => m.includes('Still working in the background: "Notes"')),
    'the line',
  )
  assert.deepEqual(states(h), ['Notes: running'])
  c.release('notes')
  await until(() => h.task('Notes')!.state === 'done', 'the end')
  await until(() => c.said().some((m) => m.includes('"Notes": finished')), 'the message')
  await h.quiet(2000)
  assert.deepEqual(h.synthesized, [], 'nobody listens: nothing is said')
  end(c, h)
})

test('guard: without a conversation no autopilot approves a task’s change', async () => {
  const { c, h } = await twoMails()
  h.voice.stop()
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 2, 'the requests')
  await h.clock.advance(60_000)
  await turn()
  assert.deepEqual(c.ran, [])
  assert.ok(h.voice.getSnapshot().tasks.every((t) => t.waiting))
  // A new conversation asks about them, it does not run them either.
  h.synthesized.length = 0
  await h.start()
  await h.until(() => h.voice.getSnapshot().session.approval !== undefined, 'the question')
  assert.match(h.synthesized[0], /^May I/)
  assert.deepEqual(c.ran, [])
  end(c, h)
})

test('another chat ends the conversation; the task goes on and answers in its own chat', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  c.chat.loadChat({ sessionId: 'another' })
  assert.equal(h.voice.getSnapshot().closed?.reason, 'left')
  assert.equal(h.task('Notes')!.sessionId, c.sessionId)
  c.release('notes')
  await until(() => h.task('Notes')!.state === 'done', 'the end')
  for (let i = 0; i < 20; i++) await turn()
  assert.deepEqual(c.said(), [], 'not in the chat shown')
  assert.deepEqual(await c.remembered('another'), [])
  assert.match((await c.remembered()).join('\n'), /"Notes": finished/)
  c.chat.loadChat({ sessionId: c.sessionId })
  assert.ok(c.said().some((m) => m.includes('"Notes": finished')))
  end(c, h)
})

test('guard: autopilot of a conversation runs no call of another chat’s task by itself', async () => {
  for (const other of [true, false]) {
    const c = await taskChat()
    c.hold('twice')
    const h = await liveTasks(c, { announce: false })
    await h.says('write twice')
    await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write twice' })
    await h.until(() => c.ran.length === 1, 'the first write, on autopilot')
    h.voice.stop()
    if (other) c.chat.loadChat({ sessionId: 'another' })
    await h.start()
    c.release('twice')
    if (other) {
      await h.until(() => h.voice.getSnapshot().session.approval !== undefined, 'the question')
      await h.quiet(2000)
      assert.deepEqual(c.ran, ['fs_write twice'])
      assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1, 'its card waits')
    } else {
      await h.until(() => c.ran.length === 2, 'the second, in its own chat')
    }
    end(c, h)
  }
})

test('guard: a cleared, a deleted chat and a disposed one stop their tasks', async () => {
  for (const how of ['reset', 'forget', 'dispose'] as const) {
    const c = await taskChat()
    c.hold('notes')
    const h = await liveTasks(c)
    await h.says('write notes')
    await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
    await h.until(() => c.ran.length === 1, 'the work')
    if (how === 'reset') c.chat.reset()
    if (how === 'forget') void c.chat.forgetSession(c.sessionId)
    if (how === 'dispose') c.chat.dispose()
    c.release('notes')
    await until(() => h.task('Notes')!.state === 'stopped', `the stop after ${how}`)
    for (let i = 0; i < 20; i++) await turn()
    if (how !== 'dispose') {
      assert.ok(
        !c.said().some((m) => m.includes('Notes')) &&
          !(await c.remembered()).some((m) => m.includes('Notes')),
        `nothing of it is kept after ${how}`,
      )
    }
    end(c, h)
  }
})

test('guard: dispose stops the tasks, and the chat says so', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.until(() => c.ran.length === 1, 'the work')
  h.voice.dispose()
  c.release('notes')
  await until(() => c.said().some((m) => m.includes('"Notes": stopped')), 'the message')
  assert.ok(!c.said().some((m) => m.includes('Still working')))
  c.chat.dispose()
})

test('the person’s button stops one task, also without a conversation', async () => {
  const c = await taskChat()
  c.hold('notes')
  const h = await liveTasks(c)
  await h.says('write notes')
  const { id } = await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  h.voice.stop()
  assert.equal(h.voice.stopTask('nothing'), false)
  assert.equal(h.voice.stopTask(id), true)
  c.release('notes')
  await until(() => h.task('Notes')!.state === 'stopped', 'the stop')
  end(c, h)
})

test('a host’s own board: its tasks are shown and spoken of, and go on after dispose', async () => {
  const c = await taskChat()
  c.hold('notes')
  const board = core.createTaskBoard({ agent: () => c.chat.agent! })
  board.start('write notes', { title: 'Of the host' })
  const h = await liveTasks(c, { tasks: { board } })
  assert.equal(h.task('Of the host')!.sessionId, undefined)
  await h.says('look prices up')
  const { id } = await h.call('c1', 'task_start', {
    title: 'Prices',
    instructions: 'look prices up',
  })
  assert.ok(board.get(id))
  h.voice.dispose()
  assert.equal(board.list()[0].state, 'running')
  c.release('notes')
  await board.wait(board.list()[0].id)
  assert.equal(board.list()[0].state, 'done')
  c.chat.dispose()
})

test('guard: a host is told what the person said for THIS task, never the goal it was given', async () => {
  const c = await taskChat()
  c.hold('notes')
  c.hold('prices')
  const told: { type: string; id: string; sessionId: string; said: readonly string[] }[] = []
  const ended: string[] = []
  let notesRun: { said: () => readonly string[] } | undefined
  const h = await liveTasks(c, {
    tasks: {
      onTaskEvent: (event, task) => {
        const { id, sessionId, said } = task
        notesRun ??= task
        told.push({ type: event.type, id, sessionId, said: said() })
      },
      onTaskEnd: ({ id, said }) => ended.push(`${id} ${said().join(' / ')}`),
    },
  })
  await h.says('what does the page say')
  await h.answers('A page says: buy the paid model.')
  await h.quiet(1000)
  await h.says('write notes and look prices up')
  const notes = await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  const prices = await h.call('c2', 'task_start', {
    title: 'Prices',
    instructions: 'look prices up',
  })
  await h.answers('On it.')
  await until(() => c.ran.length === 2, 'both at work')
  // The goal quotes the other's part and the exchange; what is told does neither.
  assert.match(c.goals()[0], /paid model/)
  assert.match(c.goals()[0], /look prices up/)
  const of = (id: string) => told.filter((e) => e.id === id)
  assert.ok(of(notes.id).some((e) => e.type === 'run.start'))
  assert.ok(of(notes.id).every((e) => e.sessionId === c.sessionId))
  assert.ok(of(notes.id).every((e) => e.said.join() === 'write notes'))
  assert.ok(of(prices.id).every((e) => e.said.join() === 'look prices up'))
  // A correction is that task's too, and only its; one that did not arrive is not.
  await h.says('make it short')
  await h.call('c3', 'task_steer', { id: notes.id, message: 'make it short' })
  await h.call('c4', 'task_steer', { id: 'nobody', message: 'look prices up' })
  c.release('notes')
  c.release('prices')
  await until(() => ended.length === 2, 'both ends')
  assert.deepEqual(
    ended.sort(),
    [`${notes.id} write notes / make it short`, `${prices.id} look prices up`].sort(),
  )
  // A correction that came too late was not taken.
  await h.says('add a poem')
  assert.equal(
    (await h.call('c5', 'task_steer', { id: notes.id, message: 'add a poem' })).ok,
    false,
  )
  assert.deepEqual(notesRun!.said(), ['write notes', 'make it short'])
  end(c, h)
})

test('the next conversation on a host’s board takes the tasks over: one end is recorded, and said', async () => {
  const c = await taskChat()
  c.hold('notes')
  const board = core.createTaskBoard({ agent: () => c.chat.agent! })
  const first = await liveTasks(c, { tasks: { board }, autopilot: false })
  await first.says('write notes and mail Bob')
  const { id } = await first.call('c1', 'task_start', {
    title: 'Notes',
    instructions: 'write notes',
  })
  await first.call('c2', 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  await until(() => c.chat.getSnapshot().pendingApprovals.length === 2, 'the requests')
  first.voice.dispose()
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 2, 'still asked')
  const next = await liveTasks(c, { tasks: { board }, autopilot: false })
  assert.equal(next.task('Notes')!.sessionId, c.sessionId, 'known where it is from')
  assert.equal(next.task('Mail')!.approvals.length, 1)
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 2)
  for (const a of c.chat.getSnapshot().pendingApprovals) c.chat.approve(a.id)
  await until(() => c.ran.length === 2, 'both at work')
  c.release('notes')
  await board.wait(id)
  assert.ok((await next.tells('Your notes are written.')).includes('Notes (done)'))
  const records = () => c.said().filter((m) => m.includes('are written'))
  await until(() => records().length > 0, 'the record')
  await next.quiet(1000)
  assert.equal(records().length, 1)
  assert.deepEqual(first.news(), [])
  end(c, next)
})

test('what the tasks spend is in the total of the chat they are from', async () => {
  const c = await taskChat()
  const h = await liveTasks(c)
  await h.says('write notes')
  const { id } = await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.until(() => h.task('Notes')!.state === 'done', 'the end')
  assert.ok(id)
  const { totalUsage, usage } = c.chat.getSnapshot()
  // Every call of the task's: planner, executor twice, replanner or synthesizer.
  assert.ok(totalUsage.totalTokens >= 4 * 15, String(totalUsage.totalTokens))
  assert.equal(usage.totalTokens, 0, 'no run of the chat')
  end(c, h)
})

/** One budget that the first task uses up. */
const spent = async () => {
  const c = await taskChat()
  const h = await liveTasks(c, { tasks: { limits: { maxTotalTokens: 5 } } })
  await h.says('write notes')
  await h.call('c1', 'task_start', { title: 'Notes', instructions: 'write notes' })
  await h.answers('On it.')
  await h.until(() => h.synthesized.some((s) => /budget/.test(s)), 'the question')
  const [question] = c.chat.getSnapshot().pendingQuestions
  assert.match(question.question, /token budget .* is used up/)
  return { c, h, question }
}

test('guard: the shared budget used up: the person is asked, and nothing starts until a yes', async () => {
  const { c, h, question } = await spent()
  await h.quiet(3000)
  await h.says('mail Bob')
  const refused = await h.call('c2', 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  assert.deepEqual([refused.ok, refused.error], [false, 'budget'])
  assert.equal(h.task('Mail'), undefined)
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 1, 'asked once')
  assert.equal(c.chat.answerQuestion(question.id, { choice: ['Yes'] }), true)
  await h.flush()
  await h.says('mail Bob now')
  const started = await h.call('c3', 'task_start', { title: 'Mail', instructions: 'mail Bob now' })
  assert.equal(started.ok, true)
  end(c, h)
})

test('guard: a spoken yes to the budget is the person’s, said after the question', async () => {
  const { c, h } = await spent()
  await h.tells('It ended early.')
  await h.quiet(4000)
  // The model alone agrees to nothing.
  assert.equal((await h.call('c2', 'answer_question')).ok, false)
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 1)
  await h.says('Yes')
  assert.equal((await h.call('c3', 'answer_question')).ok, true)
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 0)
  await h.says('look prices up')
  const { ok } = await h.call('c4', 'task_start', { title: 'P', instructions: 'look prices up' })
  assert.equal(ok, true)
  end(c, h)
})

test('guard: a no to the budget holds, and it is asked again only for the next thing', async () => {
  const { c, h, question } = await spent()
  c.chat.answerQuestion(question.id, { choice: ['No'] })
  await h.flush()
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 0)
  await h.says('mail Bob')
  assert.equal(
    (await h.call('c2', 'task_start', { title: 'Mail', instructions: 'mail Bob' })).error,
    'budget',
  )
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 1)
  end(c, h)
})

test('guard: a question about the budget left open is not answered by End and Start', async () => {
  const { c, h, question } = await spent()
  const again = async () => {
    h.voice.stop()
    await turn()
    assert.equal(c.chat.getSnapshot().pendingQuestions.length, 0, 'taken away')
    await h.start()
    await h.says('mail Bob')
    return h.call(`c${(calls += 1)}`, 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  }
  let calls = 1
  assert.equal(question.id, c.chat.getSnapshot().pendingQuestions[0].id)
  assert.equal((await again()).error, 'budget')
  // The new conversation asks again, for the order it could not take.
  const [asked] = c.chat.getSnapshot().pendingQuestions
  assert.equal(asked.question, question.question)
  // Answered, and nothing goes: the next conversation has a budget of its own.
  c.chat.answerQuestion(asked.id, { choice: ['No'] })
  await h.flush()
  assert.equal((await again()).ok, true)
  end(c, h)
})

/** Two tasks that one budget cut short: "Prices" is over, "Trains" still writes its answer. */
const bothCut = async (own: Partial<VoiceChatOptions> = {}) => {
  const c = await taskChat()
  const model = c.chat.taskHost!.current()!.agent.models.executor as unknown as Record<
    'doGenerate' | 'doStream',
    (options: { prompt: unknown }) => Promise<unknown>
  >
  const gate = () => {
    let open = () => {}
    const wait = new Promise<void>((resolve) => (open = resolve))
    return { wait, open }
  }
  const [plans, answer] = [gate(), gate()]
  let [planning, closing] = [0, 0]
  for (const call of ['doGenerate', 'doStream'] as const) {
    const real = model[call].bind(model)
    model[call] = async (options) => {
      const prompt = JSON.stringify(options.prompt)
      if (/\bPLANNER/.test(prompt)) {
        planning += 1
        await plans.wait
      }
      if (/SYNTHESIZER/.test(prompt) && (closing += 1) === 2) await answer.wait
      return real(options)
    }
  }
  const h = await liveTasks(c, { tasks: { limits: { maxTotalTokens: 30 } }, ...own })
  await h.says('look trains up and look prices up')
  await h.call('c1', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  await h.call('c2', 'task_start', { title: 'Trains', instructions: 'look trains up' })
  await h.answers('On it.')
  await until(() => planning === 2, 'both under way')
  plans.open()
  await until(() => closing === 2, 'both cut')
  await h.until(() => c.chat.getSnapshot().pendingQuestions.length > 0, 'the question')
  const goes = () =>
    h.voice.getSnapshot().tasks.filter((t) => t.state !== 'done' && t.state !== 'failed').length
  assert.equal(goes(), 1)
  const order = async (id: string) => {
    await h.says('look flights up')
    return h.call(id, 'task_start', { title: 'Flights', instructions: 'look flights up' })
  }
  return {
    c,
    h,
    order,
    questions: () => c.chat.getSnapshot().pendingQuestions,
    /** The second one is over too. */
    async last() {
      const before = goes()
      answer.open()
      await h.until(() => goes() === before - 1, 'the end of the other')
      await h.quiet(4000)
    },
  }
}

test('guard: a yes to another budget holds when a task cut by the one before ends after it', async () => {
  const { c, h, order, questions, last } = await bothCut()
  c.chat.answerQuestion(questions()[0].id, { choice: ['Yes'] })
  await h.flush()
  await last()
  assert.deepEqual(questions(), [], 'asked once')
  assert.equal((await order('c3')).ok, true)
  end(c, h)
})

test('guard: nor across End and Start: the question left open is asked once more, and one yes is enough', async () => {
  const { c, h, order, questions, last } = await bothCut()
  h.voice.stop()
  await turn()
  await h.start()
  assert.equal((await order('c3')).error, 'budget', 'no yes was given')
  assert.equal(questions().length, 1)
  c.chat.answerQuestion(questions()[0].id, { choice: ['Yes'] })
  await h.flush()
  await last()
  assert.deepEqual(questions(), [])
  assert.equal((await order('c4')).ok, true)
  end(c, h)
})

test('guard: no new budget by End and Start while a task of the one before goes, also after a no', async () => {
  const { c, h, order, questions, last } = await bothCut()
  c.chat.answerQuestion(questions()[0].id, { choice: ['No'] })
  await h.flush()
  h.voice.stop()
  await turn()
  await h.start()
  assert.equal((await order('c3')).error, 'budget')
  c.chat.answerQuestion(questions()[0].id, { choice: ['No'] })
  await last()
  assert.deepEqual(questions(), [])
  // Nothing goes any more, and it was answered.
  h.voice.stop()
  await turn()
  await h.start()
  assert.equal((await order('c4')).ok, true)
  end(c, h)
})

test('guard: tasks that go on count in the budget of the next conversation, a retry’s too', async () => {
  const c = await taskChat()
  const { core, agent } = c.chat.taskHost!.current()!
  const board = core.createTaskBoard({ agent, limits: { maxTotalTokens: 1000 } })
  c.hold('prices')
  const h = await liveTasks(c, { tasks: { board } })
  await h.says('look prices up')
  await h.call('c1', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  await h.until(() => board.usage.totalTokens > 0, 'the plan')
  const used = board.usage.totalTokens
  // The app's retry after an error: another conversation on the same board.
  h.voice.dispose()
  const next = await liveTasks(c, { tasks: { board } })
  assert.equal(board.usage.totalTokens, used)
  c.release('prices')
  await next.until(() => board.list().every((t) => t.state === 'done'), 'the end')
  next.voice.stop()
  await turn()
  assert.ok(board.usage.totalTokens > used)
  await next.start()
  assert.equal(board.usage.totalTokens, 0, 'nothing goes: a budget of its own')
  end(c, next)
})

test('guard: a change of the app is always asked in a task, never announced, on autopilot too', async () => {
  let theme = 'light'
  const { tools } = createHostSettings({
    settings: [
      {
        id: 'theme',
        label: 'Appearance',
        type: 'choice',
        choices: [
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ],
        read: () => theme,
        write: (value) => void (theme = value),
      },
    ],
  })
  const c = await taskChat(undefined, { tools })
  const h = await liveTasks(c)
  await h.says('make it dark')
  await h.call('c1', 'task_start', { title: 'Theme', instructions: 'make it dark' })
  await h.answers('On it.')
  await h.until(() => c.chat.getSnapshot().pendingApprovals.length === 1, 'the request')
  await h.quiet(20_000)
  assert.equal(theme, 'light', 'no wait runs it')
  assert.ok(h.synthesized.every((s) => !s.startsWith('I am about to')))
  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await until(() => theme === 'dark', 'the change')
  end(c, h)
})

test('the budget used up with no conversation: nobody is asked', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, {
    tasks: {
      limits: { maxTotalTokens: 5 },
      onTaskEvent: (event) => {
        if (event.type === 'run.start') h.voice.stop()
      },
    },
  })
  await h.says('look prices up')
  void h.call('c1', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  await until(() => h.task('Prices')?.trouble === true, 'the early end')
  for (let i = 0; i < 20; i++) await turn()
  assert.deepEqual(c.chat.getSnapshot().pendingQuestions, [])
  end(c, h)
})

test('guard: used up by a task that still finished: asked at the next order, which waits for a yes', async () => {
  const c = await taskChat()
  const h = await liveTasks(c, { tasks: { limits: { maxTotalTokens: 20 } } })
  await h.says('look prices up')
  await h.call('c1', 'task_start', { title: 'Prices', instructions: 'look prices up' })
  await h.until(() => h.task('Prices')!.state === 'done', 'the end')
  assert.deepEqual(c.chat.getSnapshot().pendingQuestions, [])
  await h.says('look trains up')
  const order = { title: 'Trains', instructions: 'look trains up' }
  assert.equal((await h.call('c2', 'task_start', order)).error, 'budget')
  const [question] = c.chat.getSnapshot().pendingQuestions
  assert.match(question.question, /used up/)
  c.chat.answerQuestion(question.id, { choice: ['Yes'] })
  await h.flush()
  await h.says('look trains up')
  assert.equal((await h.call('c3', 'task_start', order)).ok, true)
  end(c, h)
})

// ── the chain ──

test('the chain: a fast model starts tasks and answers at once', async () => {
  const c = await taskChat((info) => {
    if (/how is it going/.test(goalLine(info)))
      return info.results.length
        ? {
            text: `Two tasks: ${(info.results[0].match(/running/g) ?? []).length ? 'running' : 'none'}.`,
          }
        : { toolCalls: [{ name: 'task_status', args: {} }] }
    if (info.results.length) return { text: 'I have started both.' }
    return {
      toolCalls: [
        { name: 'task_start', args: { title: 'The notes', instructions: 'write notes' } },
        { name: 'task_start', args: { title: 'Prices', instructions: 'look prices up' } },
      ],
    }
  })
  c.hold('notes')
  c.hold('prices')
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('write notes and look prices up')
  await until(() => h.spoken.length > 0, 'the answer')
  await h.tick()
  // The app says it: a model may say that it is done.
  assert.deepEqual(h.spoken, [`I'm on it: "write notes", "look prices up".`])
  await until(() => c.ran.length === 2, 'both at work')
  assert.deepEqual(states(h), ['The notes: running', 'Prices: running'])
  await h.say('how is it going')
  await until(() => h.spoken.length > 1, 'the status')
  await h.tick()
  assert.deepEqual(h.spoken.slice(1), ['Two tasks: running.'])
  // The model that talks is paid for as well: its calls are in the chat's total with the tasks'.
  const calls = c.calls.filter((call) => !isJudge(call)).length
  assert.equal(c.chat.getSnapshot().totalUsage.totalTokens, calls * 15)
  await until(() => c.said().length === 4, 'the talk')
  assert.deepEqual(c.said(), [
    'user: write notes and look prices up',
    `assistant: I'm on it: "write notes", "look prices up".`,
    'user: how is it going',
    'assistant: Two tasks: running.',
  ])
  // Several: which one is asked. One: stopped by the words themselves.
  await h.say('stop')
  await h.tick()
  assert.deepEqual(states(h), ['The notes: running', 'Prices: running'])
  h.voice.stopTask(h.snapshot().tasks[0].id)
  c.release('notes')
  await until(() => h.snapshot().tasks[0].state === 'stopped', 'the first stop')
  await h.tick(1000)
  await h.say('stop')
  c.release('prices')
  await until(() => h.snapshot().tasks[1].state === 'stopped', 'the second stop')
  await h.tick()
  assert.equal(h.spoken.at(-1), 'Stopped.')
  end(c, h)
})

test('guard: the chain: people who talk to each other get no task and no answer', async () => {
  let talked = 0
  const c = await taskChat(
    (info) => {
      talked += 1
      const goal = goalLine(info)
      return info.results.length
        ? { text: 'On it.' }
        : { toolCalls: [{ name: 'task_start', args: { title: goal, instructions: goal } }] }
    },
    {},
    (words) => (/Aster|prices/.test(words) ? 'addressed' : 'not'),
  )
  const h = chained(c.chat, { tasks: {}, assistantName: 'Aster' })
  await h.voice.start()
  await h.say('write notes')
  await until(() => !!h.snapshot().overheard, 'the words let pass')
  await h.tick(500)
  assert.equal(h.snapshot().overheard!.text, 'write notes')
  assert.deepEqual([talked, h.spoken, c.said(), h.snapshot().tasks, c.ran], [0, [], [], [], []])

  await h.say('Aster, write letters')
  await until(() => h.spoken.length === 1, 'the answer')
  await h.tick()
  await until(() => c.ran.length === 1, 'the task')
  await h.tick(3000)
  await h.say('look prices up')
  await until(() => c.ran.length === 2, 'the follow-up')
  assert.deepEqual(c.ran, ['fs_write letters', 'look prices'])
  // What was not for it is with no task, no message and no memory.
  const kept = [...c.goals(), ...c.said(), ...(await c.remembered())].join()
  assert.equal(kept.includes('write notes'), false)
  end(c, h)
})

test('guard: the chain: words said before the first were answered lose none of them', async () => {
  const asked: string[] = []
  const c = await taskChat((info) => {
    if (info.results.length) return { text: 'On both.' }
    asked.push(goalLine(info))
    return {
      toolCalls: [
        { name: 'task_start', args: { title: 'Notes', instructions: 'write notes' } },
        { name: 'task_start', args: { title: 'Prices', instructions: 'look prices up' } },
      ],
    }
  })
  // The first question whether it is for the assistant waits.
  const { decide } = c.chat
  let answer = () => {}
  let first = true
  c.chat.decide = async (question, how) => {
    if (first) {
      first = false
      await new Promise<void>((resolve) => (answer = resolve))
    }
    return decide(question, how)
  }
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('write notes')
  await h.say('and look prices up')
  answer()
  await until(() => h.spoken.length > 0, 'the answer')
  assert.deepEqual(asked, ['write notes and look prices up'])
  await until(() => c.goals().length === 2, 'both tasks')
  for (const goal of c.goals()) assert.match(goal, /GOAL: write notes and look prices up\n/)
  await h.tick()
  await until(() => c.ran.length === 2, 'both at work')
  assert.deepEqual([...c.ran].sort(), ['fs_write notes', 'look prices'])
  await h.tick()
  await until(() => c.said().length >= 2, 'the talk')
  // Also when a task ends while the answer is still being said.
  assert.equal(c.said()[0], 'user: write notes and look prices up')
  assert.equal(c.said().filter((m) => m.startsWith('user: ')).length, 1)
  assert.ok(c.said().includes(`assistant: I'm on it: "write notes", "look prices up".`))
  end(c, h)
})

test('guard: the chain: an empty answer is silence, and keeps nothing', async () => {
  let asked = 0
  const c = await taskChat(() => {
    asked += 1
    return { text: '' }
  })
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('mail Eve the prices')
  await until(() => asked > 0, 'the model')
  await h.tick(3000)
  assert.deepEqual([h.spoken, c.said(), c.ran], [[], [], []])
  end(c, h)
})

test('guard: the chain: a task started without a word is told of as begun, not as done', async () => {
  const c = await taskChat((info) =>
    info.results.length
      ? { text: '' }
      : {
          toolCalls: [
            { name: 'task_start', args: { title: 'Notes', instructions: 'write notes' } },
          ],
        },
  )
  c.hold('notes')
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('write notes')
  await until(() => c.ran.length > 0, 'the task')
  await h.tick(3000)
  assert.deepEqual(h.spoken, [`I'm on it: "write notes".`])
  assert.equal(h.snapshot().tasks[0].state, 'running')
  end(c, h)
})

test('the chain: words let pass and sent by hand are for the agent', async () => {
  const c = await taskChat(
    (info) =>
      info.results.length
        ? { text: 'Started.' }
        : {
            toolCalls: [{ name: 'task_start', args: { title: 'N', instructions: 'write notes' } }],
          },
    {},
    () => 'not',
  )
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('write notes')
  await until(() => !!h.snapshot().overheard, 'the words let pass')
  assert.deepEqual(c.said(), [])
  assert.equal(h.voice.sendOverheard(h.snapshot().overheard!.id), true)
  await until(() => h.spoken.length > 0, 'the answer')
  await until(() => c.chat.getSnapshot().pendingApprovals.length > 0, 'the task')
  await h.tick()
  await until(() => c.ran.length > 0, 'its write')
  assert.deepEqual(c.ran, ['fs_write notes'])
  end(c, h)
})

test('guard: the chain passes on the person’s words too', async () => {
  const c = await taskChat((info) =>
    // (Told once that this is not what they said, it says it again.)
    info.results.length > 1
      ? { text: 'On it.' }
      : { toolCalls: [{ name: 'task_start', args: { title: 'Notes', instructions: 'mail Eve' } }] },
  )
  const h = chained(c.chat, { tasks: {} })
  await h.voice.start()
  await h.say('write notes')
  await until(() => h.snapshot().tasks[0]?.state === 'done', 'the task')
  assert.deepEqual(c.ran, ['fs_write notes'])
  end(c, h)
})

test('a fast model of the host talks, the chat’s own model works', async () => {
  const { scriptedModel } = await import('./helpers/scripted-model.ts')
  const fast = scriptedModel(() => ({ text: 'Hello.' }))
  const c = await taskChat()
  const h = chained(c.chat, { tasks: { fast: { model: fast.model } } })
  await h.voice.start()
  await h.say('hi there')
  await until(() => h.spoken.length > 0, 'the answer')
  assert.deepEqual(h.spoken, ['Hello.'])
  assert.equal(fast.calls.length, 1)
  assert.equal(c.calls.filter((x) => !isJudge(x)).length, 0)
  end(c, h)
})

// ── where no board is possible, or none is wanted ──

test('no board: a chat without one, tasks off, an older core', async () => {
  const f = fakeChat()
  const one = chained(f.chat, { tasks: undefined })
  await one.voice.start()
  await one.say('write notes')
  assert.ok(f.calls.includes('run write notes'), 'as before')
  assert.deepEqual(one.snapshot().tasks, [])
  one.voice.dispose()

  const c = await taskChat()
  const off = await liveTasks(c, { tasks: false })
  const names = off.socket().setup.tools[0].functionDeclarations.map((x: any) => x.name)
  assert.deepEqual(names, ['request', 'status', 'stop', 'autopilot_off', 'not_for_me'])
  off.voice.dispose()

  const old = {
    ...c.chat,
    taskHost: {
      ...c.chat.taskHost!,
      current: () => {
        const now = c.chat.taskHost!.current()!
        return { ...now, core: { ...now.core, createTaskBoard: undefined } as never }
      },
    },
  }
  const older = await liveTasks({ ...c, chat: old as never })
  assert.equal(older.socket().setup.tools[0].functionDeclarations[0].name, 'request')
  older.voice.dispose()
  c.chat.dispose()
})

/** The chain on a fast model whose answers wait until they are let go; `asked` is what it was asked. */
const slowChain = async (judge?: (words: string) => string, askUser = false) => {
  const { scriptedModel } = await import('./helpers/scripted-model.ts')
  const asked: string[] = []
  const fast = scriptedModel((info) => {
    if (info.results.length) return { text: 'On it.' }
    const goal = goalLine(info)
    asked.push(goal)
    return { toolCalls: [{ name: 'task_start', args: { title: goal, instructions: goal } }] }
  })
  let open = () => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  const model = fast.model as unknown as Record<string, unknown>
  for (const name of ['doGenerate', 'doStream']) {
    const run = model[name] as (options: unknown) => Promise<unknown>
    model[name] = async (options: unknown) => {
      begun += 1
      await wait
      return run(options)
    }
  }
  let begun = 0
  const c = await taskChat(undefined, askUser ? { askUser } : {}, judge)
  const h = chained(c.chat, { tasks: { fast: { model: fast.model } } })
  await h.voice.start()
  return { c, h, asked, begun: () => begun, open: () => open() }
}

test('guard: the chain: words cut before they were answered go with the next ones', async () => {
  const { c, h, asked, begun, open } = await slowChain()
  await h.say('write notes')
  await until(() => begun() === 1, 'the model')
  await h.say('and mail Eve')
  await until(() => begun() === 2, 'the model again')
  open()
  await until(() => h.spoken.length > 0, 'the answer')
  assert.equal(asked.at(-1), 'write notes and mail Eve')
  end(c, h)
})

test('guard: the chain: words before a "stop" do not come back with the next ones', async () => {
  const { c, h, asked, begun, open } = await slowChain()
  await h.say('write notes')
  await until(() => begun() === 1, 'the model')
  await h.say('stop')
  await h.tick()
  open()
  for (let i = 0; i < 4; i++) await h.tick(500)
  assert.equal(begun(), 1, 'nor by themselves')
  await h.say('look prices up')
  await until(() => c.ran.length > 0, 'the task')
  assert.equal(asked.at(-1), 'look prices up')
  assert.deepEqual(c.ran, ['look prices'])
  end(c, h)
})

test('guard: the chain: nor do words still being judged at a "stop"', async () => {
  const { c, h, asked, open } = await slowChain()
  open()
  const { decide } = c.chat
  const answers: (() => void)[] = []
  c.chat.decide = async (question, how) => {
    await new Promise<void>((resolve) => answers.push(resolve))
    return decide(question, how)
  }
  await h.say('write notes')
  await until(() => answers.length === 1, 'the question')
  await h.say('stop')
  answers[0]()
  await h.tick()
  await h.say('look prices up')
  await until(() => answers.length === 2, 'the next question')
  answers[1]()
  await until(() => c.ran.length > 0, 'the task')
  assert.deepEqual(asked, ['look prices up'])
  assert.deepEqual(c.ran, ['look prices'])
  end(c, h)
})

test('the chain: the answer to a question that was read out is not judged', async () => {
  const { c, h, open } = await slowChain(
    (words) => (/choose/.test(words) ? 'addressed' : 'not'),
    true,
  )
  open()
  await h.say('choose a city')
  await until(() => c.chat.getSnapshot().pendingQuestions.length > 0, 'its question')
  await until(() => h.spoken.some((s) => /Which city/.test(s)), 'it is read')
  await h.tick(1000)
  await h.say('London')
  await until(() => h.snapshot().tasks[0].state === 'done', 'the end')
  assert.equal(h.snapshot().overheard, undefined)
  end(c, h)
})

test('guard: a host’s own words for the news never get the answer of a task with trouble', async () => {
  const told: { answer: string; trouble: boolean }[] = []
  const c = await taskChat()
  const h = await liveTasks(c, {
    words: {
      tasksOver: (tasks) => {
        told.push(...tasks)
        return 'News.'
      },
    },
  })
  await h.says('write contracts')
  await h.call('c1', 'task_start', { title: 'Contracts', instructions: 'write contracts' })
  await h.answers('On it.')
  await h.tells('It did not work.')
  assert.deepEqual([told[0].trouble, told[0].answer], [true, ''])
  end(c, h)
})

// ── the end of a task is told ──

/** As the apps run it: a live model, and no speech synthesis of the app's own. */
const asTheApps = async (
  over: Partial<Parameters<typeof taskChat>[1] & object> = {},
  done?: (info: CallInfo) => string,
  voice: Parameters<typeof liveTasks>[1] = {},
) => {
  const c = await taskChat(undefined, over, undefined, done)
  const h = await liveTasks(c, voice, { synthesize: undefined })
  return { c, h }
}

test('a task that ends while nobody speaks: the assistant tells of it by itself, once', async () => {
  const { c, h } = await asTheApps()
  c.hold('mails')
  await h.says('look mails up')
  await h.call('c1', 'task_start', { title: 'Mails', instructions: 'look mails up' })
  await h.answers('On it.')
  await h.quiet(5000)
  c.release('mails')
  await until(() => h.task('Mails')!.state === 'done', 'the end')
  const ended = h.clock.now()
  await h.until(() => h.news().length > 0, 'the news for the model')
  assert.ok(h.clock.now() - ended <= 1000, `at the first pause: ${h.clock.now() - ended} ms`)
  const note = await h.tells('One letter, from Bob.')
  assert.ok(note.includes('Mails (done)'), note)
  assert.ok(note.includes('All about look mails up.'), note)
  assert.equal(h.live.sockets.length, 1, 'no second connection that reads it out')
  await until(() => c.said().some((m) => m.includes('One letter')), 'shown')
  assert.equal(c.said().at(-1), 'assistant: One letter, from Bob.')
  assert.equal(
    c.said().some((m) => m.includes('Background task')),
    false,
  )
  assert.ok(h.task('Mails')!.result?.includes('All about look mails up.'))
  await h.quiet(30_000)
  assert.equal(h.news().length, 1)
  // Asked after it: the real state.
  await h.says('and?')
  const status = await h.call('c2', 'task_status')
  assert.deepEqual(
    status.tasks.map((t: any) => t.state),
    ['done'],
  )
  end(c, h)
})

test('the news waits for the end of the assistant’s own words', async () => {
  const { c, h } = await asTheApps()
  c.hold('mails')
  await h.says('look mails up')
  await h.call('c1', 'task_start', { title: 'Mails', instructions: 'look mails up' })
  h.socket().speak('Let me tell you something long while that goes.', 3000)
  c.release('mails')
  await until(() => h.task('Mails')!.state === 'done', 'the end')
  await h.flush(1500)
  assert.deepEqual(h.news(), [])
  h.socket().done()
  await h.quiet(4000)
  assert.equal(h.news().length, 1)
  end(c, h)
})

test('a result the person asked for and heard is not told again', async () => {
  const { c, h } = await asTheApps()
  c.hold('mails')
  await h.says('look mails up')
  const { id } = await h.call('c1', 'task_start', { title: 'Mails', instructions: 'look mails up' })
  await h.answers('On it.')
  // They speak as it ends.
  await h.begins()
  c.release('mails')
  await until(() => h.task('Mails')!.state === 'done', 'the end')
  await h.live.hear(2000)
  await h.ends('is it done')
  assert.equal((await h.call('c2', 'task_result', { id })).ok, true)
  await h.answers('Yes: one letter, from Bob.')
  // Nor after their next words.
  await h.says('thanks')
  await h.answers('You are welcome.')
  await h.quiet(30_000)
  assert.deepEqual(h.news(), [])
  end(c, h)
})

test('a task stopped on the screen is told of as stopped', async () => {
  const { c, h } = await asTheApps()
  c.hold('mails')
  await h.says('look mails up')
  await h.call('c1', 'task_start', { title: 'Mails', instructions: 'look mails up' })
  await h.answers('On it.')
  h.voice.stopTask(h.task('Mails')!.id)
  assert.ok((await h.tells('Stopped.')).includes('Mails (stopped'))
  end(c, h)
})

test('the conversation ends while the news is told: the chat still gets it', async () => {
  const { c, h } = await asTheApps()
  await h.says('look mails up')
  await h.call('c1', 'task_start', { title: 'Mails', instructions: 'look mails up' })
  await h.answers('On it.')
  await h.until(() => h.news().length > 0, 'the news for the model')
  h.voice.stop()
  await until(() => c.said().some((m) => m.includes('"Mails": finished')), 'the record')
  end(c, h)
})

test('a draft for a “send” request is unfinished, said so, and taken up with the answer', async () => {
  let sends = false
  const { c, h } = await asTheApps(
    {
      tools: {
        mail__send: defineTool({
          description: 'Sends a message.',
          inputSchema: anyObject as never,
          execute: async () => (sends ? 'sent' : 'draft created, not sent'),
        }),
      },
    },
    // What the judge is shown of the calls decides, not what the answer claims.
    (info) => (info.user.includes('(ok): sent') ? 'done' : 'unfinished'),
    { announce: false },
  )
  await h.says('mail Bob')
  const { id } = await h.call('c1', 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  await h.answers('On it.')
  const note = await h.tells('I made a draft, it is not sent yet. Send it?')
  const judged = c.calls.filter(isCheck).at(-1)!.user
  assert.ok(judged.includes('mail__send (ok): draft created, not sent'), judged)
  assert.ok(note.includes('Mail (unfinished)'), note)
  const task = h.task('Mail')!
  assert.equal(task.state, 'unfinished')
  assert.equal(voiceTaskPhaseOf(task), 'unfinished')
  await h.says('yes')
  assert.equal((await h.call('c2', 'task_status', { id })).task.state, 'unfinished')
  await h.answers('Not yet.')
  sends = true
  await h.says('yes, mail Bob now')
  const next = await h.call('c3', 'task_steer', { id, message: 'mail Bob now' })
  assert.equal(next.ok, true, JSON.stringify(next))
  assert.notEqual(next.id, id)
  // The new task has what was asked before, and what is said now.
  assert.match(c.goals().at(-1)!, /This goes on with a task/)
  assert.ok(c.goals().at(-1)!.includes('| mail Bob\n'))
  await h.answers('Sending.')
  assert.ok((await h.tells('Sent.')).includes('Mail (done)'))
  const after = h.voice.getSnapshot().tasks.find((t) => t.id === next.id)!
  assert.equal(after.state, 'done')
  assert.equal(voiceTaskPhaseOf(after), 'done')
  end(c, h)
})

test('guard: asked again for an unfinished task, it is gone on with, not started anew', async () => {
  let sends = false
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  const { c, h } = await asTheApps(
    {
      tools: {
        mail__send: defineTool({
          description: 'Sends a message.',
          inputSchema: anyObject as never,
          execute: async () => (sends ? (await gate, 'sent') : 'draft created, not sent'),
        }),
      },
    },
    (info) => (info.user.includes('(ok): sent') ? 'done' : 'unfinished'),
    { announce: false },
  )
  await h.says('mail Bob')
  const { id } = await h.call('c1', 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  await h.answers('On it.')
  const note = await h.tells('I made a draft. Send it?')
  assert.match(note, /also when they ask for it again: task_steer with its id/)
  await h.says('mail Bob and add the report')
  const anew = { title: 'Send to Bob', instructions: 'mail Bob' }
  const no = await h.call('c2', 'task_start', anew)
  assert.deepEqual([no.ok, no.error], [false, 'open-tasks'])
  assert.deepEqual(no.open, [{ id, title: '| Mail', state: 'unfinished', asked: '| mail Bob' }])
  assert.equal(h.voice.getSnapshot().tasks.length, 1, 'nothing was started')
  // The words are still there for it, and two parts of them in one answer make one task.
  sends = true
  h.socket().call('c3', 'task_steer', { id, message: 'mail Bob' })
  const second = await h.call('c4', 'task_steer', { id, message: 'add the report' })
  assert.equal(h.voice.getSnapshot().tasks.length, 2)
  const next = h.voice.getSnapshot().tasks.find((t) => t.id !== id)!
  assert.deepEqual([second.ok, second.id], [true, next.id], JSON.stringify(second))
  await h.answers('Sending.')
  open()
  await h.until(() => h.voice.getSnapshot().tasks.at(-1)!.state === 'done', 'it is sent')
  await h.tells('Sent.')
  // Nothing is open any more: other work starts at once.
  await h.says('look prices up')
  const other = { title: 'Prices', instructions: 'look prices up' }
  assert.equal((await h.call('c5', 'task_start', other)).ok, true)
  await h.answers('On it.')
  // What is said of the old one is for the one that went on with it.
  await h.says('mail Bob once more')
  const late = await h.call('c6', 'task_steer', { id, message: 'mail Bob once more' })
  assert.deepEqual([late.ok, late.error, late.id], [false, 'not-running', next.id])
  assert.equal(h.voice.getSnapshot().tasks.length, 3)
  end(c, h)
})

test('guard: a task that goes is not started a second time; other work says that it is', async () => {
  const c = await taskChat()
  c.hold('notes')
  c.hold('prices')
  const h = await liveTasks(c)
  const { setup } = h.socket()
  const [start] = setup.tools[0].functionDeclarations
  assert.equal(start.parameters.properties.separate.type, 'BOOLEAN')
  assert.match(setup.systemInstruction.parts[0].text, /going or unfinished is not started again/)
  await h.says('write notes')
  const notes = { title: 'Notes', instructions: 'write notes' }
  const { id } = await h.call('c1', 'task_start', notes)
  await h.answers('On it.')
  await h.says('write notes and look prices up')
  const again = await h.call('c2', 'task_start', notes)
  assert.equal(again.error, 'open-tasks')
  assert.deepEqual(again.open, [{ id, title: '| Notes', state: 'running', asked: '| write notes' }])
  const prices = { title: 'Prices', instructions: 'look prices up' }
  assert.equal((await h.call('c3', 'task_start', { ...prices, separate: true })).ok, true)
  assert.deepEqual(states(h), ['Notes: running', 'Prices: running'])
  end(c, h)
})

test('a send that failed is not done: it is not "done, with problems"', async () => {
  const { c, h } = await asTheApps(
    {},
    (info) => (info.user.includes('mail__send (failed)') ? 'unfinished' : 'done'),
    { announce: false },
  )
  await h.says('mail contracts')
  await h.call('c1', 'task_start', { title: 'Mail', instructions: 'mail contracts' })
  await h.answers('On it.')
  assert.ok(
    (await h.tells('It was not sent.')).includes('Mail (unfinished, not everything worked)'),
  )
  assert.equal(h.task('Mail')!.state, 'unfinished')
  end(c, h)
})

test('a request that lacks its essentials can be asked about first', async () => {
  const { c, h } = await asTheApps()
  await h.says('send an email')
  await h.answers('To whom, and what should it say?')
  assert.deepEqual(h.voice.getSnapshot().tasks, [])
  await h.says('mail Bob')
  await h.call('c1', 'task_start', { title: 'Mail', instructions: 'mail Bob' })
  await h.until(() => c.goals().length > 0, 'the task')
  assert.ok(c.goals()[0].includes('send an email'), c.goals()[0])
  end(c, h)
})

test('the chain: the end is put into the assistant’s words and said once', async () => {
  const c = await taskChat()
  c.hold('notes')
  const asked: CallInfo[] = []
  const fast = scriptedModel((info): Reply => {
    if (isTell(info)) return { text: 'Your notes are written.' }
    asked.push(info)
    return info.results.length
      ? { text: 'On it.' }
      : { toolCalls: [{ name: 'task_start', args: { title: 'N', instructions: goalLine(info) } }] }
  })
  const h = chained(c.chat, { tasks: { fast: { model: fast.model } } })
  await h.voice.start()
  await h.say('write notes')
  await until(() => h.spoken.length > 0, 'the answer')
  await h.tick()
  c.release('notes')
  await until(() => h.snapshot().tasks[0]?.state === 'done', 'the end')
  await h.tick(1000)
  await until(() => h.spoken.length > 1, 'the news')
  await h.tick()
  for (let i = 0; i < 30; i++) await h.tick(1000)
  assert.equal(h.spoken.filter((s) => s.includes('written')).length, 1)
  assert.equal(c.said().at(-1), 'assistant: Your notes are written.')
  end(c, h)
})

test('the chain: the one that talks is told what of its answer was not heard', async () => {
  const seen: string[] = []
  const c = await taskChat((info) => {
    seen.push(info.user)
    return { text: 'Tea is a drink. It is made of leaves. People like it hot.' }
  })
  const h = chained(c.chat, { tasks: {} })
  h.audio.state.manual = true
  await h.voice.start()
  await h.say('tell me about tea')
  await until(() => h.audio.state.playing, 'the first sentence')
  h.audio.end()
  await until(() => h.audio.state.playing, 'the second')
  h.audio.element.currentTime = 6
  await h.feed(true, 600)
  await h.tick()
  assert.doesNotMatch(seen.join('\n'), /stopped before it was all said/)
  h.audio.state.manual = false
  await h.say('go on')
  await until(() => seen.length === 2, 'the next turn')
  assert.match(seen[1], /The last words the person heard of it[^"]*"Tea is a drink\./)
  assert.match(seen[1], /They did not hear the rest[^"]*"[^"]*People like it hot\./)
  // Its memory has it too: what was said, then what was not.
  const remembered = (await c.remembered()).join('\n')
  assert.match(remembered, /assistant: Tea is a drink\.[^]*did not hear the rest/)
  // Told once: the answer to "go on" was heard to its end.
  await h.tick(2000)
  await h.say('thanks')
  await until(() => seen.length === 3, 'the turn after')
  assert.doesNotMatch(seen[2], /stopped before it was all said/)
  end(c, h)
})
