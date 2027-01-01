import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer, type ILocalMcpServer } from '@dudko.dev/test-servers'
import { z } from 'zod'
import type { LanguageModel } from 'ai'
import {
  createAgent,
  createSubagentTool,
  defineTool,
  MemoryRunStore,
  serveSubagentWorker,
  SPAWN_SUBAGENT_TOOL,
  toolRunContextOf,
  type Agent,
  type AgentEvent,
  type AgentToolSet,
  type BrowserAgentConfig,
  type RunOptions,
  type RunResult,
  type ToolApprovalMode,
  type ToolApprovalRequest,
} from '../dist/index.js'
import { createHostSettings } from '../dist/host-settings.js'
import {
  connectMcpHttp,
  type ConnectedMcp,
  type McpElicitationHandler,
  type McpElicitationOptions,
  type McpElicitationRequest,
} from '../dist/mcp.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'
import { useVirtualTime } from './helpers/virtual-time.ts'

// One agent, several runs at once (a host with more than one chat answering): what a run's tools
// are told of it, how a consent mode chosen for one run treats the others, and the time a call
// spends waiting behind another run's call on an MCP server that takes one at a time.

type Calls = { name: string; args: unknown }[]

/** A script per run: the executor's rounds, by the mark in its goal. */
type Scripts = Record<string, Calls[]>

const planJson = JSON.stringify({ thought: 'Plan.', steps: [{ description: 'Do it' }] })

const route =
  (scripts: Scripts) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: planJson }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'All done.' }
      default: {
        // The innermost mark wins: a helper's task carries its own, not its caller's.
        const mark = ['[[H]]', '[[A]]', '[[B]]', '[[C]]'].find((m) => info.user.includes(m)) ?? ''
        const calls = scripts[mark]?.[info.toolResults]
        return calls ? { toolCalls: calls } : { text: 'Done.' }
      }
    }
  }

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const none = z.object({})

/** Every event of a run, the helpers' and children's unwrapped. */
const flatten = (events: AgentEvent[]): AgentEvent[] =>
  events.flatMap((e) => (e.type === 'subagent.event' ? [e, ...flatten([e.event])] : [e]))

/** The tools a run's events say were asked about. */
const askedOf = (events: AgentEvent[]): string[] =>
  flatten(events).flatMap((e) => (e.type === 'tool.approval-requested' ? [e.name] : []))

/** The tools a run's events say were refused, with the reason. */
const refusedOf = (events: AgentEvent[]): string[] =>
  flatten(events).flatMap((e) =>
    e.type === 'tool.approval-resolved' && !e.approved ? [`${e.name}: ${e.reason}`] : [],
  )

const run = (agent: Agent, goal: string, opts: RunOptions = {}) => {
  const events: AgentEvent[] = []
  const done = agent.run(goal, { ...opts, onEvent: (e) => events.push(e) })
  return { events, done }
}

// ── the session a tool is told of ───────────────────────────────────────────

/** A tool that says which run called it, once `expect` runs are in it together. */
const whoami = (seen: Record<string, unknown[]>, expect = 1) => {
  const together = deferred()
  let inside = 0
  return defineTool({
    description: 'Who is asking',
    inputSchema: none,
    readOnly: true,
    execute: async (_input, options) => {
      inside += 1
      if (inside >= expect) together.resolve()
      await together.promise
      const ctx = toolRunContextOf(options)
      ;(seen[ctx?.runId ?? '?'] ??= []).push(ctx?.sessionId)
      return 'ok'
    },
  })
}

test('a tool is told the session of the run that called it, with two runs at once', async () => {
  const seen: Record<string, unknown[]> = {}
  const calls: Calls = [{ name: 'whoami', args: {} }]
  const agent = await createAgent({
    model: scriptedModel(route({ '[[A]]': [calls], '[[B]]': [calls], '[[C]]': [calls] })).model,
    tools: { whoami: whoami(seen, 2) },
    sessionId: 'chat-default',
    logLevel: 'silent',
  })
  await Promise.all([
    run(agent, '[[A]] who', { runId: 'run-a', sessionId: 'chat-a' }).done,
    run(agent, '[[B]] who', { runId: 'run-b', sessionId: 'chat-b' }).done,
  ])
  // A run that names no session: the config's.
  await run(agent, '[[C]] who', { runId: 'run-c' }).done
  assert.deepEqual(seen, {
    'run-a': ['chat-a'],
    'run-b': ['chat-b'],
    'run-c': ['chat-default'],
  })
})

test('a tool is told the approval mode of the run that called it, not the one chosen last', async () => {
  const seen: Record<string, unknown[]> = {}
  const together = deferred()
  let inside = 0
  const mode = defineTool({
    description: 'Which mode',
    inputSchema: none,
    readOnly: true,
    execute: async (_input, options) => {
      inside += 1
      if (inside === 2) together.resolve()
      await together.promise
      const ctx = toolRunContextOf(options)
      seen[ctx?.runId ?? '?'] = [ctx?.approvalMode?.(false), ctx?.approvalMode?.(true)]
      return 'ok'
    },
  })
  const calls: Calls = [{ name: 'mode', args: {} }]
  const agent = await createAgent({
    model: scriptedModel(route({ '[[A]]': [calls], '[[B]]': [calls] })).model,
    tools: { mode },
    toolApproval: { mode: 'ask-writes', onRequest: () => true },
    logLevel: 'silent',
  })
  const a = run(agent, '[[A]] mode', { runId: 'run-a', toolApprovalMode: 'read-only' })
  const b = run(agent, '[[B]] mode', { runId: 'run-b', toolApprovalMode: 'autopilot' })
  await Promise.all([a.done, b.done])
  assert.deepEqual(seen, {
    'run-a': ['read-only', 'read-only'],
    'run-b': ['autopilot', 'autopilot'],
  })
})

test("a helper's and a subagent's tools are told the session of the run that started them", async () => {
  const sessions: unknown[] = []
  const note = defineTool({
    description: 'Note the session',
    inputSchema: none,
    readOnly: true,
    execute: async (_input, options) => {
      sessions.push(toolRunContextOf(options)?.sessionId)
      return 'ok'
    },
  })
  const child = scriptedModel(
    route({
      '[[H]]': [
        [
          { name: 'own', args: {} },
          { name: 'host', args: {} },
        ],
      ],
    }),
  )
  const agent = await createAgent({
    model: scriptedModel(
      route({
        '[[A]]': [
          [
            { name: SPAWN_SUBAGENT_TOOL, args: { task: '[[H]] note', tools: ['note'] } },
            { name: 'researcher', args: { task: '[[H]] note' } },
          ],
        ],
        '[[H]]': [[{ name: 'note', args: {} }]],
      }),
    ).model,
    toolMode: 'native',
    subagents: { dynamic: true },
    tools: {
      note,
      researcher: createSubagentTool({
        name: 'researcher',
        description: 'Delegate a task',
        config: { model: child.model, toolMode: 'native', tools: { own: note } },
        tools: { host: note },
      }),
    },
    logLevel: 'silent',
  })
  await run(agent, '[[A]] delegate', { sessionId: 'chat-a' }).done
  // The helper's one call, the subagent's own tool and the host tool it was given.
  assert.deepEqual(sessions, ['chat-a', 'chat-a', 'chat-a'])
})

// ── the consent mode, per run ───────────────────────────────────────────────

/**
 * An agent whose runs call `gate` (read-only, held until the test opens it) and then `write`
 * (which may change something): what happens to that `write` is what the mode decides.
 */
const gated = async (
  mode: 'autopilot' | 'ask-writes' | 'ask-all',
  runs: number,
  config: Partial<BrowserAgentConfig> = {},
) => {
  const open = deferred()
  const all = deferred()
  let waiting = 0
  const written: string[] = []
  const gate = defineTool({
    description: 'Wait',
    inputSchema: none,
    readOnly: true,
    execute: async () => {
      waiting += 1
      if (waiting === runs) all.resolve()
      await open.promise
      return 'ok'
    },
  })
  const write = defineTool({
    description: 'Write',
    inputSchema: none,
    execute: async (_input, options) => {
      written.push(toolRunContextOf(options)?.runId ?? '?')
      return 'ok'
    },
  })
  const look = defineTool({
    description: 'Look',
    inputSchema: none,
    readOnly: true,
    execute: async () => 'ok',
  })
  const rounds: Calls[] = [
    [{ name: 'gate', args: {} }],
    [{ name: 'look', args: {} }],
    [{ name: 'write', args: {} }],
  ]
  const agent = await createAgent({
    model: scriptedModel(route({ '[[A]]': rounds, '[[B]]': rounds, '[[C]]': rounds })).model,
    toolMode: 'native',
    tools: { gate, look, write },
    toolApproval: { mode, onRequest: () => true },
    logLevel: 'silent',
    ...config,
  })
  /** Resolves once every run is waiting in `gate`. */
  const inGate = () => all.promise
  return { agent, inGate, open: open.resolve, written }
}

test('a looser mode given to one run approves nothing of another', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual(askedOf(a.events), ['write'], 'the other run was not asked')
  assert.deepEqual(askedOf(b.events), [], 'the run the mode was given to was asked')
  // The agent's own mode is as it was: what another chat's next run begins with.
  assert.equal(agent.toolApprovalMode, 'ask-writes')
  const c = run(agent, '[[C]] write', { sessionId: 'c' })
  await c.done
  assert.deepEqual(askedOf(c.events), ['write'])
})

test('a looser mode that names no run loosens neither of two, and starts the next one', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('autopilot')
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [['write'], ['write']])
  const c = run(agent, '[[C]] write', { sessionId: 'c' })
  await c.done
  assert.deepEqual(askedOf(c.events), [])
})

test('a stricter mode applies to every run at once, named or not', async () => {
  for (const options of [undefined, { runId: 'run-b' }]) {
    const { agent, inGate, open, written } = await gated('autopilot', 2)
    const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
    const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
    await inGate()
    agent.setToolApprovalMode('read-only', options)
    open()
    await Promise.all([a.done, b.done])
    for (const events of [a.events, b.events]) {
      assert.deepEqual(refusedOf(events), ['write: the agent is in read-only mode'])
    }
    assert.deepEqual(written, [])
  }
})

test('a chat with no run: a looser mode chosen in it loosens nothing', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 1)
  const a = run(agent, '[[A]] write', { runId: 'run-a' })
  await inGate()
  agent.setToolApprovalMode('autopilot', { runId: undefined })
  agent.setToolApprovalMode('autopilot', { runId: 'run-that-is-over' })
  agent.setToolApprovalMode('autopilot', {})
  open()
  await a.done
  assert.deepEqual(askedOf(a.events), ['write'])
  // Nor what another chat's next run begins with.
  assert.equal(agent.toolApprovalMode, 'ask-writes')
  const b = run(agent, '[[B]] write')
  await b.done
  assert.deepEqual(askedOf(b.events), ['write'])
  // A stricter one made with options is taken; only a choice made with none undoes it.
  agent.setToolApprovalMode('read-only', { runId: undefined })
  agent.setToolApprovalMode('autopilot', { runId: undefined })
  assert.equal(agent.toolApprovalMode, 'read-only')
  agent.setToolApprovalMode('autopilot')
  assert.equal(agent.toolApprovalMode, 'autopilot')
  const c = run(agent, '[[C]] write')
  await c.done
  assert.deepEqual(askedOf(c.events), [])
})

test('... and `null`, which untyped JavaScript can pass, counts as options given', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 1)
  const a = run(agent, '[[A]] write', { runId: 'run-a' })
  await inGate()
  // With no second argument this would loosen the one run there is, and the agent's mode.
  agent.setToolApprovalMode('autopilot', null as never)
  assert.equal(agent.toolApprovalMode, 'ask-writes')
  open()
  await a.done
  assert.deepEqual(askedOf(a.events), ['write'])
  agent.setToolApprovalMode('read-only', null as never)
  assert.equal(agent.toolApprovalMode, 'read-only')
})

test("... so one chat's stricter choice outlives another, with no run, choosing autopilot", async () => {
  const { agent, inGate, open } = await gated('ask-writes', 1)
  const first = run(agent, '[[B]] write', { runId: 'run-b1', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('ask-all', { runId: 'run-b1' })
  open()
  await first.done
  // Chat c has no run.
  agent.setToolApprovalMode('autopilot', { runId: undefined })
  const second = run(agent, '[[B]] write', { runId: 'run-b2', sessionId: 'b' })
  await second.done
  assert.deepEqual(askedOf(second.events), ['gate', 'look', 'write'])
})

test('a mode chosen before a run has started reaches it: named, or stricter', async () => {
  const named = await gated('ask-writes', 1)
  const first = run(named.agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  await named.inGate()
  // Asked for, not started yet: known by the id the host gave it.
  const second = run(named.agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  named.agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  named.open()
  await Promise.all([first.done, second.done])
  assert.deepEqual([askedOf(first.events), askedOf(second.events)], [['write'], []])

  const own = await gated('ask-writes', 1)
  const c = run(own.agent, '[[C]] write', { toolApprovalMode: 'autopilot' })
  own.agent.setToolApprovalMode('read-only')
  own.open()
  await c.done
  assert.deepEqual(refusedOf(c.events), ['write: the agent is in read-only mode'])
})

test('with one run going, a looser mode applies to it, as before', async () => {
  const { agent, inGate, open, written } = await gated('ask-writes', 1)
  const a = run(agent, '[[A]] write', { runId: 'run-a' })
  await inGate()
  agent.setToolApprovalMode('autopilot')
  open()
  await a.done
  assert.deepEqual(askedOf(a.events), [])
  assert.deepEqual(written, ['run-a'])
})

test('a run that was stopped is not one of the runs going', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const stop = new AbortController()
  // Its tool does not end with the stop: it is still unwinding when the mode is chosen.
  const stopped = run(agent, '[[A]] write', { sessionId: 'a', signal: stop.signal })
  const b = run(agent, '[[B]] write', { sessionId: 'b' })
  await inGate()
  stop.abort()
  agent.setToolApprovalMode('autopilot')
  open()
  await Promise.all([stopped.done, b.done])
  assert.deepEqual(askedOf(b.events), [])
})

test("a run's own mode is that run's alone, until a stricter one is chosen", async () => {
  const { agent, inGate, open, written } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', {
    runId: 'run-b',
    sessionId: 'b',
    toolApprovalMode: 'autopilot',
  })
  await inGate()
  assert.equal(agent.toolApprovalMode, 'ask-writes')
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [['write'], []])
  assert.deepEqual(written.sort(), ['run-a', 'run-b'])

  const later = await gated('ask-writes', 1)
  const c = run(later.agent, '[[C]] write', { toolApprovalMode: 'autopilot' })
  await later.inGate()
  later.agent.setToolApprovalMode('read-only')
  later.open()
  await c.done
  assert.deepEqual(refusedOf(c.events), ['write: the agent is in read-only mode'])
  await assert.rejects(
    later.agent.run('[[C]] write', { toolApprovalMode: 'yolo' as never }),
    /unknown tool approval mode "yolo"/,
  )
})

test('ask-all and then read-only: the other run is still asked about reads, and refused writes', async () => {
  const { agent, inGate, open, written } = await gated('ask-all', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  // Looser for reads than ask-all: that part is run-b's only. Stricter for writes: everyone's.
  agent.setToolApprovalMode('read-only', { runId: 'run-b' })
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual(written, [])
  for (const events of [a.events, b.events]) {
    assert.deepEqual(refusedOf(events), ['write: the agent is in read-only mode'])
  }
  // After the switch: run-a's read asks, run-b's does not.
  assert.deepEqual(askedOf(a.events), ['gate', 'look'])
  assert.deepEqual(askedOf(b.events), ['gate'])
})

// ── a tool that changes the app (`createHostSettings`), with a mode per run ─

/** An app with two settings; a run waits in `gate`, then changes the one of its mark. */
const app = async (mode: ToolApprovalMode, runs: number) => {
  const state = { search: false, sound: false }
  const flag = (id: keyof typeof state) => ({
    id,
    label: id,
    type: 'boolean' as const,
    read: () => state[id],
    write: (v: boolean) => {
      state[id] = v
    },
  })
  const host = createHostSettings({ settings: [flag('search'), flag('sound')] })
  const open = deferred()
  const all = deferred()
  let waiting = 0
  const gate = defineTool({
    description: 'Wait',
    inputSchema: none,
    readOnly: true,
    execute: async () => {
      waiting += 1
      if (waiting === runs) all.resolve()
      await open.promise
      return 'ok'
    },
  })
  const change = (setting: string): Calls[] => [
    [{ name: 'gate', args: {} }],
    [{ name: 'set_app_setting', args: { setting, value: 'on' } }],
  ]
  const requests: ToolApprovalRequest[] = []
  const agent = await createAgent({
    model: scriptedModel(route({ '[[A]]': change('search'), '[[B]]': change('sound') })).model,
    toolMode: 'native',
    tools: { gate, ...host.tools },
    toolApproval: {
      mode,
      onRequest: (req) => {
        requests.push(req)
        return true
      },
    },
    logLevel: 'silent',
  })
  return { agent, state, requests, inGate: () => all.promise, open: open.resolve }
}

/** The changes to the app a run's events say were asked about: the tool and the setting. */
const changesOf = (events: AgentEvent[]) =>
  flatten(events).flatMap((e) =>
    e.type === 'tool.approval-requested' ? [[e.name, e.change?.id]] : [],
  )

test('a change to the app is asked in a run in autopilot, its own mode or a named choice', async () => {
  // The agent refuses every write: each run is let through only by the mode that is its own.
  const { agent, state, requests, inGate, open } = await app('read-only', 2)
  const a = run(agent, '[[A]] change', {
    runId: 'run-a',
    sessionId: 'a',
    toolApprovalMode: 'autopilot',
  })
  const b = run(agent, '[[B]] change', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual(changesOf(a.events), [['set_app_setting', 'search']])
  assert.deepEqual(changesOf(b.events), [['set_app_setting', 'sound']])
  assert.deepEqual(requests.map((r) => r.change?.id).sort(), ['search', 'sound'])
  assert.deepEqual(state, { search: true, sound: true })
})

test('... and refused without a question in a run in read-only', async () => {
  const refusal = ['set_app_setting: the agent is in read-only mode']
  const own = await app('autopilot', 1)
  own.open()
  const a = run(own.agent, '[[A]] change', { runId: 'run-a', toolApprovalMode: 'read-only' })
  await a.done
  assert.deepEqual(refusedOf(a.events), refusal)

  const named = await app('autopilot', 1)
  const b = run(named.agent, '[[B]] change', { runId: 'run-b' })
  await named.inGate()
  named.agent.setToolApprovalMode('read-only', { runId: 'run-b' })
  named.open()
  await b.done
  assert.deepEqual(refusedOf(b.events), refusal)

  for (const { requests, state } of [own, named]) {
    assert.deepEqual(requests, [])
    assert.deepEqual(state, { search: false, sound: false })
  }
  assert.deepEqual([changesOf(a.events), changesOf(b.events)], [[], []])
})

test("a helper is asked as its own run is, not as the agent's last choice says", async () => {
  const open = deferred()
  const all = deferred()
  let waiting = 0
  const gate = defineTool({
    description: 'Wait',
    inputSchema: none,
    readOnly: true,
    execute: async () => {
      waiting += 1
      if (waiting === 2) all.resolve()
      await open.promise
      return 'ok'
    },
  })
  const write = defineTool({ description: 'Write', inputSchema: none, execute: async () => 'ok' })
  const spawn: Calls[] = [
    [{ name: 'gate', args: {} }],
    [{ name: SPAWN_SUBAGENT_TOOL, args: { task: '[[H]] write', tools: ['write'] } }],
  ]
  const agent = await createAgent({
    model: scriptedModel(
      route({ '[[A]]': spawn, '[[B]]': spawn, '[[H]]': [[{ name: 'write', args: {} }]] }),
    ).model,
    toolMode: 'native',
    subagents: { dynamic: { defaultTools: 'all' } },
    tools: { gate, write },
    toolApproval: { mode: 'ask-writes', onRequest: () => true },
    logLevel: 'silent',
  })
  const a = run(agent, '[[A]] delegate', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] delegate', { runId: 'run-b', sessionId: 'b' })
  await all.promise
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  open.resolve()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [['write'], []])
})

test('... ask-all chosen over ask-writes reaches the writes of a run in autopilot too', async () => {
  // For writes the two decide alike; the choice is stricter as a whole, and is taken whole.
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', {
    runId: 'run-a',
    sessionId: 'a',
    toolApprovalMode: 'autopilot',
  })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('ask-all', { runId: 'run-b' })
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual(
    [askedOf(a.events), askedOf(b.events)],
    [
      ['look', 'write'],
      ['look', 'write'],
    ],
  )
})

test('a looser or a repeated mode chosen in one chat asks nothing more of another', async () => {
  // run-a has a mode of its own; what is chosen elsewhere is the agent's mode again.
  const same = await gated('ask-writes', 2)
  const a = run(same.agent, '[[A]] write', {
    runId: 'run-a',
    sessionId: 'a',
    toolApprovalMode: 'autopilot',
  })
  const b = run(same.agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await same.inGate()
  same.agent.setToolApprovalMode('ask-writes', { runId: 'run-b' })
  same.agent.setToolApprovalMode('ask-writes', { runId: undefined })
  same.open()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [[], ['write']])

  // Autopilot given to run-a, then a mode for run-b that is looser than run-b had.
  const looser = await gated('ask-all', 2)
  const c = run(looser.agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const d = run(looser.agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await looser.inGate()
  looser.agent.setToolApprovalMode('autopilot', { runId: 'run-a' })
  looser.agent.setToolApprovalMode('ask-writes', { runId: 'run-b' })
  looser.open()
  await Promise.all([c.done, d.done])
  assert.deepEqual([askedOf(c.events), askedOf(d.events)], [['gate'], ['gate', 'write']])
})

// ── what a run with no mode of its own begins with ──────────────────────────

test("a looser mode chosen for one chat's run is not what another chat's next run begins with", async () => {
  const one = await gated('ask-writes', 1)
  const first = run(one.agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  await one.inGate()
  one.agent.setToolApprovalMode('autopilot', { runId: 'run-a' })
  one.open()
  await first.done
  const later = run(one.agent, '[[B]] write', { sessionId: 'b' })
  await later.done
  assert.deepEqual([askedOf(first.events), askedOf(later.events)], [[], ['write']])

  // Chat b had chosen ask-all for its run: that tightened the agent's mode, and stays.
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b1 = run(agent, '[[B]] write', { runId: 'run-b1', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('ask-all', { runId: 'run-b1' })
  agent.setToolApprovalMode('autopilot', { runId: 'run-a' })
  open()
  await Promise.all([a.done, b1.done])
  assert.equal(agent.toolApprovalMode, 'ask-all')
  const b2 = run(agent, '[[B]] write', { runId: 'run-b2', sessionId: 'b' })
  await b2.done
  assert.deepEqual(askedOf(b2.events), ['gate', 'look', 'write'])
})

test('... nor one that is looser than its run had, though stricter than the agent', async () => {
  const { agent, inGate, open } = await gated('autopilot', 1)
  const b = run(agent, '[[B]] write', { runId: 'run-b', toolApprovalMode: 'read-only' })
  await inGate()
  agent.setToolApprovalMode('ask-writes', { runId: 'run-b' })
  assert.equal(agent.toolApprovalMode, 'autopilot')
  open()
  await b.done
  assert.deepEqual(askedOf(b.events), ['write'])
  const c = run(agent, '[[C]] write')
  await c.done
  assert.deepEqual(askedOf(c.events), [])
})

test("... a stricter one is taken for reads and writes apart, as a run's own is", async () => {
  const { agent, inGate, open } = await gated('ask-all', 1)
  const b = run(agent, '[[B]] write', { runId: 'run-b' })
  await inGate()
  // Refuses the writes ask-all would ask about; would run the reads it asks about.
  agent.setToolApprovalMode('read-only', { runId: 'run-b' })
  assert.equal(agent.toolApprovalMode, 'read-only')
  open()
  await b.done
  const c = run(agent, '[[C]] write', { runId: 'run-c' })
  await c.done
  assert.deepEqual(askedOf(c.events), ['gate', 'look'])
  assert.deepEqual(refusedOf(c.events), ['write: the agent is in read-only mode'])
})

test('a resumed run begins with the same', async () => {
  const persistence = new MemoryRunStore()
  const { agent, inGate, open, written } = await gated('ask-writes', 1, { persistence })
  const stop = new AbortController()
  const first = run(agent, '[[A]] write', { runId: 'run-r', signal: stop.signal })
  await inGate()
  stop.abort()
  open()
  await first.done
  agent.setToolApprovalMode('autopilot', { runId: 'run-other' })
  const again = run(agent, '', { resumeFromRunId: 'run-r' })
  await again.done
  assert.deepEqual(askedOf(again.events), ['write'])
  assert.deepEqual(written, ['run-r'])
})

test('a run still waiting to start does not take a looser mode chosen for another', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 1)
  const first = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  await inGate()
  const second = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  agent.setToolApprovalMode('autopilot', { runId: 'run-a' })
  open()
  await Promise.all([first.done, second.done])
  assert.deepEqual([askedOf(first.events), askedOf(second.events)], [[], ['write']])
})

test('a host reads the mode of each run', async () => {
  const { agent, inGate, open } = await gated('ask-all', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  const modes = (id: string) => [agent.toolApprovalModeOf(id), agent.toolApprovalModeOf(id, true)]
  assert.deepEqual(modes('run-a'), ['ask-all', 'ask-all'])
  agent.setToolApprovalMode('read-only', { runId: 'run-b' })
  assert.deepEqual(modes('run-a'), ['read-only', 'ask-all'])
  assert.deepEqual(modes('run-b'), ['read-only', 'read-only'])
  assert.deepEqual(modes('no-such-run'), [undefined, undefined])
  open()
  await Promise.all([a.done, b.done])
  assert.deepEqual(modes('run-a'), [undefined, undefined])
})

// ── an MCP App's calls, which are of no run ─────────────────────────────────

const appWrite = {
  tool: 'srv__write',
  toolName: 'write',
  server: 'srv',
  resourceUri: 'ui://srv/app',
  input: {},
  readOnly: false,
}

/** What the gate did with an app's call: the tools it asked a person about. */
const appAsked = async (agent: Agent, options?: Parameters<Agent['approveAppToolCall']>[3]) => {
  const events: AgentEvent[] = []
  await agent.approveAppToolCall(appWrite, (e) => events.push(e), undefined, options)
  return askedOf(events)
}

test('a looser mode given to one run loosens no app call made elsewhere', async () => {
  const { agent, inGate, open } = await gated('ask-writes', 2)
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await inGate()
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  // Nothing named: the agent's own mode, which that choice did not loosen.
  assert.deepEqual(await appAsked(agent), ['srv__write'])
  assert.deepEqual(await appAsked(agent, { runId: 'run-a' }), ['srv__write'])
  assert.deepEqual(await appAsked(agent, { runId: 'run-b' }), [])
  // The mode of a chat with no run going is named; a run that is going is asked as it is.
  assert.deepEqual(await appAsked(agent, { runId: 'run-over', mode: 'autopilot' }), [])
  assert.deepEqual(await appAsked(agent, { runId: 'run-over' }), ['srv__write'])
  assert.deepEqual(await appAsked(agent, { runId: 'run-a', mode: 'autopilot' }), ['srv__write'])
  await assert.rejects(
    appAsked(agent, { mode: 'yolo' as never }),
    /unknown tool approval mode "yolo"/,
  )
  open()
  await Promise.all([a.done, b.done])
})

test('... a stricter one reaches it, and one that names no run is its own', async () => {
  const { agent } = await gated('ask-writes', 1)
  agent.setToolApprovalMode('autopilot')
  assert.deepEqual(await appAsked(agent), [])
  agent.setToolApprovalMode('read-only', { runId: undefined })
  await assert.rejects(appAsked(agent), /read-only/)
  agent.setToolApprovalMode('autopilot', { runId: undefined })
  await assert.rejects(appAsked(agent), /read-only/)
  agent.setToolApprovalMode('autopilot')
  assert.deepEqual(await appAsked(agent), [])
})

// ── the Orchestrator mode's nodes ───────────────────────────────────────────

test("an Orchestrator node's tools are its own run's: its session, its consent mode", async () => {
  const graph = JSON.stringify({
    thought: 'One node.',
    entry: 'work',
    nodes: [{ id: 'work', role: 'Works', instructions: 'Do it.', tools: ['gate', 'write'] }],
    edges: [],
  })
  const open = deferred()
  const all = deferred()
  let waiting = 0
  const sessions: unknown[] = []
  const gate = defineTool({
    description: 'Wait',
    inputSchema: none,
    readOnly: true,
    execute: async () => {
      waiting += 1
      if (waiting === 2) all.resolve()
      await open.promise
      return 'ok'
    },
  })
  const write = defineTool({
    description: 'Write',
    inputSchema: none,
    execute: async (_input, options) => {
      sessions.push(toolRunContextOf(options)?.sessionId)
      return 'ok'
    },
  })
  const rounds: Calls[] = [[{ name: 'gate', args: {} }], [{ name: 'write', args: {} }]]
  const nodes = route({ '[[A]]': rounds, '[[B]]': rounds })
  const agent = await createAgent({
    model: scriptedModel((info) =>
      info.system.includes('You are the Orchestrator') ? { text: graph } : nodes(info),
    ).model,
    toolMode: 'native',
    mode: 'orchestrator',
    tools: { gate, write },
    toolApproval: { mode: 'ask-writes', onRequest: () => true },
    logLevel: 'silent',
  })
  const a = run(agent, '[[A]] write', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, '[[B]] write', { runId: 'run-b', sessionId: 'b' })
  await all.promise
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  open.resolve()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [['write'], []])
  assert.deepEqual(sessions.sort(), ['a', 'b'])
})

test("an Orchestrator's graph edit is asked in its own run's mode", async () => {
  const build = JSON.stringify({
    thought: 'Build, then ship.',
    entry: 'build',
    nodes: [
      { id: 'build', role: 'Builds', instructions: 'Build it.', tools: ['gate'] },
      { id: 'ship', role: 'Ships', instructions: 'Ship it.' },
    ],
    edges: [{ from: 'build', to: 'ship' }],
  })
  // Gives the new node a tool that may write: a widening edit, which 'ask-writes' asks about.
  const edit = JSON.stringify({
    mode: 'edit',
    reason: 'build failed: a fixer, then ship',
    ops: [
      {
        op: 'add_node',
        node: { id: 'fixer', role: 'Fixes', instructions: 'Fix.', tools: ['save'] },
      },
      { op: 'add_edge', from: ['fixer'], to: 'ship' },
      { op: 'enqueue', id: 'fixer', from: ['build'] },
    ],
  })
  const open = deferred()
  const all = deferred()
  let waiting = 0
  const gate = defineTool({
    description: 'Wait',
    inputSchema: none,
    readOnly: true,
    execute: async () => {
      waiting += 1
      if (waiting === 2) all.resolve()
      await open.promise
      return 'ok'
    },
  })
  const save = defineTool({ description: 'Save', inputSchema: none, execute: async () => 'ok' })
  const agent = await createAgent({
    model: scriptedModel((info) => {
      if (info.system.includes('You are the Graph Editor')) return { text: edit }
      if (info.system.includes('You are the Orchestrator')) return { text: build }
      if (/You are the node "build"/.test(info.user)) {
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'gate', args: {} }] }
          : { text: '[BLOCKER] the builder is down' }
      }
      return { text: 'Done.' }
    }).model,
    toolMode: 'native',
    mode: 'orchestrator',
    tools: { gate, save },
    toolApproval: { mode: 'ask-writes', onRequest: () => true },
    logLevel: 'silent',
  })
  const a = run(agent, 'build a', { runId: 'run-a', sessionId: 'a' })
  const b = run(agent, 'build b', { runId: 'run-b', sessionId: 'b' })
  await all.promise
  agent.setToolApprovalMode('autopilot', { runId: 'run-b' })
  open.resolve()
  await Promise.all([a.done, b.done])
  assert.deepEqual([askedOf(a.events), askedOf(b.events)], [['orchestrator.edit'], []])
})

// ── a call that waits for its turn on an MCP server ─────────────────────────

/** A step's limit, on virtual time: only the test's ticks spend it. */
const STEP_MS = 60_000

interface McpRig {
  server: ILocalMcpServer
  mcp: ConnectedMcp
  /** Resolves when the server's question has reached the user. */
  asked: Promise<void>
  /** Answer that question. */
  answer: () => void
}

/**
 * The test MCP server with its 2025 revisions and elicitation on - a connection that takes one
 * call at a time - whose first question waits for the test.
 */
const withMcp = async (
  body: (rig: McpRig) => Promise<void>,
  options: { fetch?: typeof fetch } = {},
) => {
  const server = await startLocalMcpServer({ protocol: 'legacy', elicitationTools: true })
  const asked = deferred()
  const answered = deferred()
  const onElicitation: McpElicitationHandler = async () => {
    asked.resolve()
    await answered.promise
    return { action: 'accept', content: { name: 'Ada', email: 'a@b.test' } }
  }
  const mcp = await connectMcpHttp(
    { wx: { url: server.url, ...(options.fetch ? { fetch: options.fetch } : {}) } },
    { onElicitation },
  )
  try {
    await body({ server, mcp, asked: asked.promise, answer: answered.resolve })
  } finally {
    answered.resolve()
    await mcp.close()
    await server.close()
  }
}

/** `name` of the server, saying when the model has called it. */
const spied = (mcp: ConnectedMcp, name: string) => {
  const called = deferred()
  const tool = mcp.tools[name]
  const execute = tool.execute as (input: unknown, options: unknown) => unknown
  return {
    called: called.promise,
    tool: {
      ...tool,
      execute: (input: unknown, options: unknown) => {
        const out = execute(input, options)
        called.resolve()
        return out
      },
    } as typeof tool,
  }
}

/** Long enough for a call just made to reach the connection's queue. */
const reachTheQueue = () => new Promise((resolve) => setTimeout(resolve, 200))

const mcpAgent = (scripts: Scripts, config: Partial<BrowserAgentConfig>) =>
  createAgent({
    model: scriptedModel(route(scripts)).model,
    toolMode: 'native',
    chatTimeoutMs: STEP_MS,
    logLevel: 'silent',
    ...config,
  })

const okCalls = (result: RunResult) =>
  result.trace.flatMap((s) => s.toolCalls.map((c) => [c.name, c.ok]))

/** The waits a run's events say: what waited, and behind whose session. */
const waitsOf = (events: AgentEvent[]): string[] => {
  const open = new Set<string>()
  return flatten(events).flatMap((e) => {
    if (e.type === 'mcp.call-waiting') {
      open.add(e.id)
      return [`${e.server} ${e.tool} waits behind ${e.holderSessionId ?? 'no run'}`]
    }
    if (e.type !== 'mcp.call-resumed') return []
    assert.ok(open.delete(e.id), `a wait that never began: ${e.id}`)
    return [`${e.server} ${e.tool} goes on`]
  })
}

const ECHO_WAITED = ['wx wx__echo waits behind a', 'wx wx__echo goes on']

const FORM: Calls = [{ name: 'wx__elicit_form', args: {} }]
const ECHO: Calls = [{ name: 'wx__echo', args: { text: 'hi' } }]

test("a call waiting behind another run's question does not spend its step's time", async (t) => {
  const time = useVirtualTime(t)
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const agent = await mcpAgent(
      { '[[A]]': [FORM], '[[B]]': [ECHO] },
      { tools: { ...mcp.tools, wx__echo: echo.tool } },
    )
    const a = run(agent, '[[A]] fill in', { sessionId: 'a' })
    await asked
    const b = run(agent, '[[B]] echo', { sessionId: 'b' })
    await echo.called
    await reachTheQueue()
    // The person leaves the other chat's form open for five step limits.
    time.tick(5 * STEP_MS)
    answer()
    const [ra, rb] = await Promise.all([a.done, b.done])
    assert.equal(rb.trace[0].blocked, false, rb.trace[0].summary)
    assert.deepEqual(okCalls(ra), [['wx__elicit_form', true]])
    assert.deepEqual(okCalls(rb), [['wx__echo', true]])
    // The waiting run says what it waits for, and that it went on before the call's result.
    assert.deepEqual(waitsOf(b.events), ECHO_WAITED)
    assert.deepEqual(waitsOf(a.events), [])
    const at = (type: AgentEvent['type']) => b.events.findIndex((e) => e.type === type)
    assert.ok(at('mcp.call-resumed') < at('step.tool-result'))
  })
})

test("a call waiting behind an app's question does not spend its step's time either", async (t) => {
  const time = useVirtualTime(t)
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const agent = await mcpAgent(
      { '[[B]]': [ECHO] },
      { tools: { ...mcp.tools, wx__echo: echo.tool } },
    )
    // A call of no run, as an MCP App's own.
    const form = mcp.tools.wx__elicit_form.execute as (i: unknown, o: unknown) => Promise<unknown>
    const app = form({}, { toolCallId: 'app', messages: [] })
    await asked
    const b = run(agent, '[[B]] echo', { sessionId: 'b' })
    await echo.called
    await reachTheQueue()
    time.tick(5 * STEP_MS)
    answer()
    const [, rb] = await Promise.all([app, b.done])
    assert.equal(rb.trace[0].blocked, false, rb.trace[0].summary)
    assert.deepEqual(okCalls(rb), [['wx__echo', true]])
    assert.deepEqual(waitsOf(b.events), ['wx wx__echo waits behind no run', 'wx wx__echo goes on'])
  })
})

test('a wait ends when its run is stopped', async () => {
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const agent = await mcpAgent(
      { '[[A]]': [FORM], '[[B]]': [ECHO] },
      { tools: { ...mcp.tools, wx__echo: echo.tool } },
    )
    const a = run(agent, '[[A]] fill in', { sessionId: 'a' })
    await asked
    const stop = new AbortController()
    const b = run(agent, '[[B]] echo', { sessionId: 'b', signal: stop.signal })
    await echo.called
    await reachTheQueue()
    stop.abort()
    await b.done
    await reachTheQueue()
    assert.deepEqual(waitsOf(b.events), ECHO_WAITED)
    answer()
    await a.done
  })
})

test("... nor the time of the run whose helper's call is the one waiting", async (t) => {
  const time = useVirtualTime(t)
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const agent = await mcpAgent(
      {
        '[[A]]': [FORM],
        '[[B]]': [
          [{ name: SPAWN_SUBAGENT_TOOL, args: { task: '[[H]] echo', tools: ['wx__echo'] } }],
        ],
        '[[H]]': [ECHO],
      },
      {
        tools: { ...mcp.tools, wx__echo: echo.tool },
        subagents: { dynamic: { defaultTools: 'all' } },
      },
    )
    const a = run(agent, '[[A]] fill in', { sessionId: 'a' })
    await asked
    const b = run(agent, '[[B]] delegate', { sessionId: 'b' })
    await echo.called
    await reachTheQueue()
    time.tick(5 * STEP_MS)
    answer()
    const [, rb] = await Promise.all([a.done, b.done])
    assert.equal(rb.trace[0].blocked, false, rb.trace[0].summary)
    assert.deepEqual(okCalls(rb), [[SPAWN_SUBAGENT_TOOL, true]])
    const helper = flatten(b.events).flatMap((e) =>
      e.type === 'step.tool-result' && e.name === 'wx__echo' ? [e.ok] : [],
    )
    assert.deepEqual(helper, [true])
    assert.deepEqual(waitsOf(b.events), ECHO_WAITED)
    assert.ok(flatten(b.events).some((e) => e.type === 'mcp.call-waiting' && e.subagent))
  })
})

test('... and the same for the tool of a subagent the host defined', async (t) => {
  const time = useVirtualTime(t)
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const child = scriptedModel(route({ '[[H]]': [ECHO] }))
    const agent = await mcpAgent(
      { '[[A]]': [FORM], '[[B]]': [[{ name: 'researcher', args: { task: '[[H]] echo' } }]] },
      {
        tools: {
          ...mcp.tools,
          researcher: createSubagentTool({
            name: 'researcher',
            description: 'Delegate a task',
            config: {
              model: child.model,
              toolMode: 'native',
              chatTimeoutMs: STEP_MS,
              tools: { wx__echo: echo.tool },
            },
          }),
        },
      },
    )
    const a = run(agent, '[[A]] fill in', { sessionId: 'a' })
    await asked
    const b = run(agent, '[[B]] delegate', { sessionId: 'b' })
    await echo.called
    await reachTheQueue()
    time.tick(5 * STEP_MS)
    answer()
    const [, rb] = await Promise.all([a.done, b.done])
    assert.equal(rb.trace[0].blocked, false, rb.trace[0].summary)
    assert.deepEqual(okCalls(rb), [['researcher', true]])
    const childCalls = flatten(b.events).flatMap((e) =>
      e.type === 'step.tool-result' && e.name === 'wx__echo' ? [e.ok] : [],
    )
    assert.deepEqual(childCalls, [true])
    assert.deepEqual(waitsOf(b.events), ECHO_WAITED)
    assert.ok(flatten(b.events).some((e) => e.type === 'mcp.call-waiting' && e.subagent))
  })
})

test("... and a worker subagent's host tool, queued behind another run's call", async (t) => {
  // The host tool runs here for the child in the worker, with no run of its own: the mark the
  // subagent tool puts on the call stops the calling run's clock, and the worker follows it.
  const time = useVirtualTime(t)
  await withMcp(async ({ mcp, asked, answer }) => {
    const echo = spied(mcp, 'wx__echo')
    const child = scriptedModel(route({ '[[H]]': [ECHO] }))
    const opened: MessagePort[] = []
    const worker = () => {
      const channel = new MessageChannel()
      opened.push(channel.port1, channel.port2)
      serveSubagentWorker({ scope: channel.port2, resolveModel: () => child.model })
      channel.port1.start()
      channel.port2.start()
      return Object.assign(channel.port1, {
        terminate: () => {
          channel.port1.close()
          channel.port2.close()
        },
      })
    }
    const agent = await mcpAgent(
      { '[[A]]': [FORM], '[[B]]': [[{ name: 'researcher', args: { task: '[[H]] echo' } }]] },
      {
        tools: {
          ...mcp.tools,
          researcher: createSubagentTool({
            name: 'researcher',
            description: 'Delegate a task',
            worker,
            workerConfig: {
              model: { providerType: 'openai', model: 'child' },
              toolMode: 'native',
              chatTimeoutMs: STEP_MS,
            },
            tools: { wx__echo: echo.tool },
          }),
        },
      },
    )
    try {
      const a = run(agent, '[[A]] fill in', { sessionId: 'a' })
      await asked
      const b = run(agent, '[[B]] delegate', { sessionId: 'b' })
      await echo.called
      await reachTheQueue()
      time.tick(5 * STEP_MS)
      answer()
      const [, rb] = await Promise.all([a.done, b.done])
      assert.equal(rb.trace[0].blocked, false, rb.trace[0].summary)
      assert.deepEqual(okCalls(rb), [['researcher', true]])
      const childCalls = flatten(b.events).flatMap((e) =>
        e.type === 'step.tool-result' && e.name === 'wx__echo' ? [e.ok] : [],
      )
      assert.deepEqual(childCalls, [true])
      // Said on the calling run: the worker's own events know nothing of the queue.
      assert.deepEqual(waitsOf(b.events), ECHO_WAITED)
      assert.ok(b.events.some((e) => e.type === 'mcp.call-waiting' && e.subagent))
    } finally {
      for (const port of opened) port.close()
    }
  })
})

/** The server's answer to the echo of 'slow' waits for `held`; `reached` once it is asked. */
const slowEcho = () => {
  const held = deferred()
  const reached = deferred()
  const fetchSlow: typeof fetch = async (input, init) => {
    if (typeof init?.body === 'string' && init.body.includes('"slow"')) {
      reached.resolve()
      await new Promise<void>((resolve, reject) => {
        void held.promise.then(resolve)
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    }
    return fetch(input, init)
  }
  return { fetch: fetchSlow, held, reached }
}

test("within one run, waiting behind its own call is the step's time as before", async (t) => {
  const time = useVirtualTime(t)
  // The first call is slow at the server - nobody is asked anything - and the second waits for it.
  const { fetch: slow, held, reached } = slowEcho()
  await withMcp(
    async ({ mcp }) => {
      const second = spied(mcp, 'wx__secret')
      const agent = await mcpAgent(
        {
          '[[A]]': [
            [
              { name: 'wx__echo', args: { text: 'slow' } },
              { name: 'wx__secret', args: {} },
            ],
          ],
        },
        { tools: { ...mcp.tools, wx__secret: second.tool } },
      )
      const a = run(agent, '[[A]] two calls', { sessionId: 'a' })
      await reached.promise
      await second.called
      await reachTheQueue()
      time.tick(STEP_MS)
      held.resolve()
      const ra = await a.done
      assert.equal(ra.trace[0].blocked, true, 'the step was given the wait on top of its limit')
      assert.match(ra.trace[0].summary, /this step ran out of time/)
      assert.deepEqual(waitsOf(a.events), [])
    },
    { fetch: slow },
  )
})

test("... and so does a helper's or a subagent's call behind a call of its own run", async (t) => {
  // The run and its children: no other run to wait for, so the step's limit runs as before.
  const time = useVirtualTime(t)
  const { fetch: slow, held, reached } = slowEcho()
  await withMcp(
    async ({ mcp }) => {
      const byHelper = spied(mcp, 'wx__secret')
      const byTool = spied(mcp, 'wx__secret')
      const SECRET: Calls = [{ name: 'wx__secret', args: {} }]
      const child = scriptedModel(route({ '[[H]]': [SECRET] }))
      const agent = await mcpAgent(
        {
          '[[A]]': [
            [
              { name: 'wx__echo', args: { text: 'slow' } },
              { name: SPAWN_SUBAGENT_TOOL, args: { task: '[[H]] code', tools: ['wx__secret'] } },
              { name: 'researcher', args: { task: '[[H]] code' } },
            ],
          ],
          '[[H]]': [SECRET],
        },
        {
          subagents: { dynamic: { defaultTools: 'all' } },
          tools: {
            ...mcp.tools,
            wx__secret: byHelper.tool,
            researcher: createSubagentTool({
              name: 'researcher',
              description: 'Delegate a task',
              config: {
                model: child.model,
                toolMode: 'native',
                chatTimeoutMs: STEP_MS,
                tools: { wx__secret: byTool.tool },
              },
            }),
          },
        },
      )
      const a = run(agent, '[[A]] delegate', { sessionId: 'a' })
      await reached.promise
      await Promise.all([byHelper.called, byTool.called])
      await reachTheQueue()
      time.tick(STEP_MS)
      held.resolve()
      const ra = await a.done
      assert.equal(ra.trace[0].blocked, true, 'the step was given the wait on top of its limit')
      assert.match(ra.trace[0].summary, /this step ran out of time/)
      assert.deepEqual(waitsOf(a.events), [])
    },
    { fetch: slow },
  )
})

test("... and a worker subagent's host tool behind a call of its own run", async (t) => {
  const time = useVirtualTime(t)
  const { fetch: slow, held, reached } = slowEcho()
  await withMcp(
    async ({ mcp }) => {
      const byHost = spied(mcp, 'wx__secret')
      const child = scriptedModel(route({ '[[H]]': [[{ name: 'wx__secret', args: {} }]] }))
      const channel = channelWorker(child.model)
      const agent = await mcpAgent(
        {
          '[[A]]': [
            [
              { name: 'wx__echo', args: { text: 'slow' } },
              { name: 'researcher', args: { task: '[[H]] code' } },
            ],
          ],
        },
        {
          tools: {
            ...mcp.tools,
            researcher: createSubagentTool({
              name: 'researcher',
              description: 'Delegate a task',
              worker: channel.worker,
              workerConfig: {
                model: { providerType: 'openai', model: 'child' },
                toolMode: 'native',
                chatTimeoutMs: STEP_MS,
              },
              tools: { wx__secret: byHost.tool },
            }),
          },
        },
      )
      try {
        const a = run(agent, '[[A]] delegate', { sessionId: 'a' })
        await reached.promise
        await byHost.called
        await reachTheQueue()
        time.tick(STEP_MS)
        held.resolve()
        const ra = await a.done
        assert.equal(ra.trace[0].blocked, true, 'the step was given the wait on top of its limit')
        assert.deepEqual(waitsOf(a.events), [])
      } finally {
        channel.close()
      }
    },
    { fetch: slow },
  )
})

test('... nor does the call of a subagent below a subagent count as another run', async (t) => {
  const time = useVirtualTime(t)
  const { fetch: slow, held, reached } = slowEcho()
  await withMcp(
    async ({ mcp }) => {
      const below = spied(mcp, 'wx__secret')
      const agent = await mcpAgent(
        {
          '[[A]]': [
            [
              { name: 'wx__echo', args: { text: 'slow' } },
              { name: 'researcher', args: { task: '[[H]] code' } },
            ],
          ],
        },
        { tools: { ...mcp.tools, researcher: nested({ wx__secret: below.tool }, 'wx__secret') } },
      )
      const a = run(agent, '[[A]] delegate', { sessionId: 'a' })
      await reached.promise
      await below.called
      await reachTheQueue()
      time.tick(STEP_MS)
      held.resolve()
      const ra = await a.done
      assert.equal(ra.trace[0].blocked, true, 'the step was given the wait on top of its limit')
      assert.match(ra.trace[0].summary, /this step ran out of time/)
      assert.deepEqual(waitsOf(a.events), [])
    },
    { fetch: slow },
  )
})

// ── the server's question during a subagent's call ──────────────────────────

/** A subagent `researcher` whose child hands the task to its own subagent, which calls `call`. */
const nested = (tools: AgentToolSet, call: string) => {
  const inner = scriptedModel(route({ '[[H]]': [[{ name: call, args: {} }]] }))
  const outer = scriptedModel(
    route({ '[[H]]': [[{ name: 'inner', args: { task: '[[H]] code' } }]] }),
  )
  return createSubagentTool({
    name: 'researcher',
    description: 'Delegate a task',
    config: {
      model: outer.model,
      toolMode: 'native',
      chatTimeoutMs: STEP_MS,
      tools: {
        inner: createSubagentTool({
          name: 'inner',
          description: 'Delegate deeper',
          config: { model: inner.model, toolMode: 'native', chatTimeoutMs: STEP_MS, tools },
        }),
      },
    },
  })
}

/** A worker that runs its child here, over a channel; `close` ends it. */
const channelWorker = (model: LanguageModel) => {
  const opened: MessagePort[] = []
  const worker = () => {
    const channel = new MessageChannel()
    opened.push(channel.port1, channel.port2)
    serveSubagentWorker({ scope: channel.port2, resolveModel: () => model })
    channel.port1.start()
    channel.port2.start()
    return Object.assign(channel.port1, {
      terminate: () => {
        channel.port1.close()
        channel.port2.close()
      },
    })
  }
  return { worker, close: () => opened.forEach((p) => p.close()) }
}

const KINDS = ['in-process', 'worker', 'helper', 'nested'] as const

/** The root makes `rounds` of calls, then hands the server's question to a child of this kind. */
const delegated = async (
  kind: (typeof KINDS)[number],
  elicitation: McpElicitationOptions | undefined,
  rounds = 0,
) => {
  const server = await startLocalMcpServer({ protocol: 'legacy', elicitationTools: true })
  const shown: McpElicitationRequest[] = []
  const mcp = await connectMcpHttp(
    { wx: { url: server.url } },
    {
      ...(elicitation ? { elicitation } : {}),
      onElicitation: async (request) => {
        shown.push(request)
        return { action: 'accept', content: { name: 'Ada', email: 'a@b.test' } }
      },
    },
  )
  const form = { wx__elicit_form: mcp.tools.wx__elicit_form }
  const child = scriptedModel(route({ '[[H]]': [FORM] }))
  const channel = channelWorker(child.model)
  const delegate =
    kind === 'helper'
      ? { name: SPAWN_SUBAGENT_TOOL, args: { task: '[[H]] ask', tools: ['wx__elicit_form'] } }
      : { name: 'researcher', args: { task: '[[H]] ask' } }
  const researcher = {
    'in-process': () =>
      createSubagentTool({
        name: 'researcher',
        description: 'Delegate a task',
        config: { model: child.model, toolMode: 'native', tools: form },
      }),
    worker: () =>
      createSubagentTool({
        name: 'researcher',
        description: 'Delegate a task',
        worker: channel.worker,
        workerConfig: { model: { providerType: 'openai', model: 'child' }, toolMode: 'native' },
        tools: form,
      }),
    nested: () => nested(form, 'wx__elicit_form'),
    helper: undefined,
  }[kind]
  try {
    const agent = await mcpAgent(
      { '[[A]]': [...Array<Calls>(rounds).fill(FORM), [delegate]], '[[H]]': [FORM] },
      {
        subagents: { dynamic: { defaultTools: 'all' } },
        tools: { ...form, ...(researcher ? { researcher: researcher() } : {}) },
      },
    )
    const a = run(agent, '[[A]] delegate')
    await a.done
    return { events: a.events, shown }
  } finally {
    channel.close()
    await mcp.close()
    await server.close()
  }
}

/** What the server's questions came to, as the run's events say it. */
const answered = (events: AgentEvent[]) =>
  flatten(events).flatMap((e) =>
    e.type === 'mcp.elicitation-answered' ? [e.reason ?? e.action] : [],
  )

test("a server's question during a subagent's call is refused unasked, and said on the run", async () => {
  for (const kind of KINDS) {
    const r = await delegated(kind, undefined)
    assert.equal(r.shown.length, 0, kind)
    assert.deepEqual(answered(r.events), ['subagent'], kind)
  }
})

test('... asked when subagents may, under its name, with its events', async () => {
  for (const kind of KINDS) {
    const r = await delegated(kind, { subagents: true })
    assert.deepEqual([r.shown.length, r.shown[0]?.subagent?.depth], [1, 1], kind)
    const asked = flatten(r.events).filter((e) => e.type === 'mcp.elicitation-requested')
    assert.equal(asked.length, 1, kind)
    assert.ok(asked[0].type === 'mcp.elicitation-requested' && asked[0].subagent, kind)
    assert.deepEqual(answered(r.events), ['accept'], kind)
  }
})

test("... and counts toward the run's one cap, at any depth", async () => {
  for (const kind of KINDS) {
    const r = await delegated(kind, { subagents: true, maxPerRun: 1 }, 1)
    assert.equal(r.shown.length, 1, kind)
    assert.deepEqual(answered(r.events), ['accept', 'cap-per-run'], kind)
  }
})
