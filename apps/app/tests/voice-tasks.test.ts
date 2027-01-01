// The background tasks of a conversation by voice (Settings → Voice → Conversation): their board
// (`state/voice-tasks.ts`), and what the app keeps for a task as for a run of its chat.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as core from '@dudko.dev/agent-web'
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import { createAppRuns, ownRuns } from '../src/agent/runs.ts'
import { _resetOtherTabs, freeze, startAgain } from '../src/state/other-tabs.ts'
import {
  setVoiceTaskBudget,
  voiceTaskBoard,
  voiceTasksGo,
  watchVoiceTasks,
} from '../src/state/voice-tasks.ts'
import { askToEnd, endWork, isWorking, registerWork } from '../src/state/work.ts'

/** A chat controller whose agent's runs spend 500 tokens at once, and last until they are let go. */
const controllerOf = (model: unknown = 'cloud') => {
  const ends: (() => void)[] = []
  const agent = {
    models: { executor: model },
    listTools: () => [],
    run: (_goal: string, { signal, onEvent }: { signal: AbortSignal; onEvent: OnEvent }) =>
      new Promise((resolve) => {
        const usage = { inputTokens: 500, outputTokens: 0, totalTokens: 500 }
        onEvent({ type: 'usage', phase: 'plan', usage })
        const end = () => resolve({ final: 'ok', trace: [], stopped: signal.aborted, usage: {} })
        ends.push(end)
        signal.addEventListener('abort', end)
      }),
  }
  const current = { core, agent, config: {} }
  let there = true
  return {
    controller: {
      taskHost: { current: () => (there ? current : undefined) },
    } as unknown as Pick<AgentController, 'taskHost'>,
    endAll: () => ends.splice(0).forEach((end) => end()),
    leave: () => void (there = false),
  }
}
type OnEvent = (event: core.AgentEvent) => void
const start = (board: core.TaskBoard, n = 1) =>
  Array.from({ length: n }, (_, i) => board.start('x', { title: `T${i}` }))
const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('the board of a chat’s background tasks', () => {
  test('one per controller: the next conversation has the tasks of the one before', async () => {
    const a = controllerOf()
    const b = controllerOf()
    const board = voiceTaskBoard(a.controller, 1_000_000)!
    assert.equal(voiceTaskBoard(a.controller, 1_000_000), board)
    assert.notEqual(voiceTaskBoard(b.controller, 1_000_000), board)
    // Another budget is no other board, with a task going or none: what was spent counts in it.
    start(board)
    assert.equal(voiceTaskBoard(a.controller, 0), board)
    await settled()
    a.endAll()
    await settled()
    assert.equal(voiceTaskBoard(a.controller, 0), board)
    a.leave()
    assert.equal(voiceTaskBoard(a.controller, 0), undefined)
  })

  test('three at once, the others wait; the page is not loaded again while one goes', async () => {
    const { controller, endAll } = controllerOf()
    const board = voiceTaskBoard(controller, 0)!
    let told = 0
    const off = watchVoiceTasks(() => told++)
    assert.equal(voiceTasksGo(), false)
    start(board, 4)
    assert.deepEqual(
      board.list().map((t) => t.state),
      ['running', 'running', 'running', 'queued'],
    )
    assert.equal(voiceTasksGo(), true)
    assert.equal(told, 1)
    await settled()
    endAll()
    await settled()
    assert.equal(voiceTasksGo(), true, 'the fourth has begun')
    endAll()
    await settled()
    assert.equal(voiceTasksGo(), false)
    assert.equal(told, 2)
    off()
  })

  test('guard: a host that answers one chat at a time has one task at a time', async () => {
    // The extension: a run's tools act on the tabs the person has open.
    const { controller, endAll } = controllerOf()
    const board = voiceTaskBoard(controller, 0, 1)!
    start(board, 2)
    assert.deepEqual(
      board.list().map((t) => t.state),
      ['running', 'queued'],
    )
    await settled()
    endAll()
    await settled()
    assert.deepEqual(
      board.list().map((t) => t.state),
      ['done', 'running'],
    )
    board.stopAll()
    await settled()
  })

  test('guard: a model on this device has one task at a time, the other waits', async () => {
    const { controller } = controllerOf({ provider: 'webllm' })
    const board = voiceTaskBoard(controller, 0)!
    start(board, 2)
    assert.deepEqual(
      board.list().map((t) => t.state),
      ['running', 'queued'],
    )
    board.stopAll()
    await settled()
  })

  test('guard: a budget lowered while a task goes is the budget from then on', async () => {
    const { controller } = controllerOf()
    const board = voiceTaskBoard(controller, 1_000_000)!
    start(board)
    await settled()
    assert.equal(board.usage.totalTokens, 500)
    const next = () => {
      const task = board.start('y', { title: 'Next' })
      return [task.state, task.budgetExceeded?.cap]
    }
    // In Settings, with no conversation.
    setVoiceTaskBudget(400)
    assert.deepEqual(next(), ['failed', 400])
    setVoiceTaskBudget(0)
    assert.deepEqual(next(), ['running', undefined], 'none')
    // As the next conversation begins.
    assert.equal(voiceTaskBoard(controller, 300), board)
    assert.deepEqual(next(), ['failed', 300])
    board.stopAll()
    await settled()
  })
})

/** The module as a new page has it: `_resetOtherTabs` forgets who hears of a freeze. */
const freshPage = async (page: string): Promise<typeof import('../src/state/voice-tasks.ts')> => {
  _resetOtherTabs()
  return import(`../src/state/voice-tasks.ts?${page}`)
}

describe('the page and its tasks', () => {
  test('guard: closing it asks first while a task goes, and not once the window was replaced', async (t) => {
    const asks = new Set<(event: object) => void>()
    const window = {
      addEventListener: (type: string, ask: () => void) => type === 'beforeunload' && asks.add(ask),
      removeEventListener: (_: string, ask: () => void) => asks.delete(ask),
    }
    Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
    t.after(() => Reflect.deleteProperty(globalThis, 'window'))
    const asksFirst = () => {
      const event = { returnValue: false, preventDefault: () => void (prevented = true) }
      let prevented = false
      for (const ask of asks) ask(event)
      assert.equal(event.returnValue, prevented)
      return prevented
    }
    const page = await freshPage('closing')
    const { controller, endAll } = controllerOf()
    const board = page.voiceTaskBoard(controller, 0)!
    assert.equal(asksFirst(), false)
    start(board, 2)
    assert.equal(asksFirst(), true)
    await settled()
    endAll()
    await settled()
    assert.equal(asksFirst(), false)
    assert.equal(asks.size, 0)
    start(board)
    assert.equal(asksFirst(), true)
    freeze()
    assert.equal(asksFirst(), false, 'it is loaded again without a question')
    await settled()
  })

  for (const [what, replace] of [
    ['deletes everything', () => startAgain('wiped', () => {})],
    ['restores a backup', () => startAgain('restored', () => {})],
    ['is this one, deleting everything', freeze],
  ] as const)
    test(`guard: a tab that ${what} stops the tasks of every chat`, async () => {
      const page = await freshPage(what)
      const boards = [controllerOf(), controllerOf()].map(({ controller }) =>
        page.voiceTaskBoard(controller, 0)!,
      )
      for (const board of boards) start(board, 4)
      await settled()
      replace()
      await settled()
      for (const board of boards)
        assert.deepEqual(
          board.list().map((task) => task.state),
          ['stopped', 'stopped', 'stopped', 'stopped'],
        )
      assert.equal(page.voiceTasksGo(), false)
    })
})

describe('what ends the answers ends the tasks', () => {
  // A key or a server removed, a server switched off, a restore, everything deleted: each asks
  // with `askToEnd` and does its act in `endWork` (`state/work.ts`).
  test('guard: asked about, stopped, waited for and saved before what needed them over', async () => {
    const page = await freshPage('ending')
    const boards = [controllerOf(), controllerOf()].map(({ controller }) =>
      page.voiceTaskBoard(controller, 0)!,
    )
    const states = () => boards.flatMap((board) => board.list().map((task) => task.state))
    assert.equal(isWorking(), false)
    for (const board of boards) start(board, 4)
    await settled()
    // The chats, as `ChatRoute` registers them: saved again once what became of each is in them.
    const saved: string[][] = []
    const off = registerWork({
      working: () => false,
      stop: async () => {},
      save: async () => void saved.push(states()),
    })
    assert.equal(isWorking(), true)
    const asked: string[] = []
    askToEnd(undefined, 'This stops them.', (text) => (asked.push(text), true))
    assert.deepEqual(asked, ['This stops them.'])
    const all = Array(8).fill('stopped')
    await endWork(async () => {
      assert.deepEqual(states(), all)
      assert.deepEqual(saved.at(-1), all)
      // Nothing new is run while what it would run on is being taken away.
      const late = boards[0]!.start('y', { title: 'Late' })
      await boards[0]!.wait(late.id)
      assert.equal(boards[0]!.get(late.id)!.state, 'failed')
    })
    assert.equal(isWorking(), false)
    // And again once it is over.
    const next = boards[0]!.start('z', { title: 'Next' })
    await settled()
    assert.equal(boards[0]!.get(next.id)!.state, 'running')
    boards[0]!.stopAll()
    await settled()
    off()
  })
})

describe('a task’s record, as a run’s', () => {
  const observe = (runs: Pick<ReturnType<typeof createAppRuns>, 'observe'>) =>
    runs.observe(
      { type: 'run.start', goal: 'the goal', runId: 't' } as never,
      { runId: 't', sessionId: 'chat' },
      () => ['x'],
    )
  const call = { agentRun: { runId: 't', sessionId: 'task-t' } }

  test('its databases close with it, and no agent is built anew while it goes', () => {
    const runs = createAppRuns()
    const closed: string[] = []
    const own = ownRuns(runs, { close: (id) => closed.push(id), closeAll: () => closed.push('*') })
    observe(own)
    assert.equal(runs.idle(), false)
    assert.deepEqual(runs.ledgerOf(call).said(), ['x'])
    assert.deepEqual(closed, [])
    own.end({ runId: 't' })
    assert.equal(runs.idle(), true)
    assert.deepEqual(closed, ['t', '*'])
  })

  test('its chat is the one it was started from; a run’s is its session', () => {
    const runs = createAppRuns()
    assert.equal(runs.chatOf(call), 'task-t', 'nothing is known of it: no chat’s')
    observe(runs)
    assert.equal(runs.chatOf(call), 'chat')
    assert.equal(runs.chatOf({ agentRun: { runId: 'r', sessionId: 'other' } }), 'other')
    assert.equal(runs.chatOf(undefined), undefined)
    assert.deepEqual(runs.ledgerOf(call).said(), ['x'])
  })
})
