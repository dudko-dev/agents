import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  createFileTools,
  createTaskBoard,
  createTaskDispatcher,
  defineTool,
  MemorySkillStore,
  VirtualFileSystem,
  type AgentEvent,
  type ToolApprovalRequest,
} from '../dist/index.js'
import { createHostSettings } from '../dist/host-settings.js'
import { scriptedModel, stageOf, type CallInfo } from './helpers/scripted-model.ts'

// A board and a dispatcher without `undo` behave as they did before there was an undo: the same
// prompts, tool lists, consent requests and events. The fixture was recorded by running this file
// against the code WITHOUT the feature (UPDATE_GOLDEN=1); write it again only after a deliberate
// change of a prompt, a schema or an event that has nothing to do with undo.

const GOLDEN = new URL('./fixtures/requests-without-undo.json', import.meta.url)

type Call = [name: string, args: unknown]

const CALLS: Call[] = [
  ['fs_write', { path: '/a.md', content: 'one' }],
  ['fs_write', { path: '/a.md', content: '+two', append: true }],
  ['run_js', { code: 'fs.writeFile("/js.md", "js"); 1' }],
  ['fs_delete', { path: '/a.md' }],
  [
    'save_skill',
    {
      name: 'convert',
      description: 'When the converter fails',
      instructions: 'Pass the format with the first call, not after the converter refused it.',
    },
  ],
  ['set_app_setting', { setting: 'theme', value: 'dark' }],
  ['run_app_action', { action: 'export' }],
  ['mail', {}],
]

/** What changes from run to run, folded. */
const steady = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value)
      .replace(/call-\d+/g, 'call-N')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID')
      .replace(/(\\*"durationMs\\*":)\d+/g, '$10'),
  )

/** The calls, each distinct message, tool list and schema written once: they repeat a lot. */
const wire = (calls: CallInfo[]): { said: unknown[]; calls: unknown[] } => {
  const said: string[] = []
  const at = (value: unknown): number => {
    const text = JSON.stringify(steady(value ?? null))
    const found = said.indexOf(text)
    return found < 0 ? said.push(text) - 1 : found
  }
  const sent = calls.map(({ options: o }) => ({
    prompt: (o.prompt as unknown[]).map(at),
    tools: at(o.tools),
    toolChoice: at(o.toolChoice),
    responseFormat: at(o.responseFormat),
    maxOutputTokens: o.maxOutputTokens ?? null,
  }))
  return { said: said.map((text) => JSON.parse(text) as unknown), calls: sent }
}

const recorded = async () => {
  const { model, calls } = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Plan.', steps: [{ description: 'Do it' }] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'continue', reason: 'on track' }) }
      case 'executor': {
        const next = CALLS[info.toolResults]
        return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'finished' }
      }
      default:
        return { text: 'All done.' }
    }
  })
  const app = { theme: 'light' }
  const settings = createHostSettings({
    settings: [
      {
        id: 'theme',
        label: 'Theme',
        type: 'choice',
        choices: ['light', 'dark'].map((value) => ({ value, label: value })),
        read: () => app.theme,
        write: (value) => void (app.theme = value),
      },
    ],
    actions: [
      {
        id: 'export',
        label: 'Export',
        run: () => ({ status: 'done' as const }),
        undo: { state: () => 'applied', run: () => {} },
      },
    ],
  })
  const vfs = new VirtualFileSystem({ memory: true })
  const asked: ToolApprovalRequest[] = []
  const agent = await createAgent({
    model,
    sandbox: true,
    learning: { store: new MemorySkillStore() },
    tools: {
      ...createFileTools(vfs),
      ...settings.tools,
      mail: defineTool({
        description: 'Send a mail.',
        inputSchema: z.object({}),
        execute: async () => 'sent',
      }),
    },
    toolApproval: {
      mode: 'ask-writes',
      onRequest: (request) => {
        asked.push(request)
        return true
      },
    },
    maxStepsPerTask: 20,
  })
  const board = createTaskBoard({ agent })
  const events: AgentEvent[] = []
  const { id } = board.start('Write the report', {
    title: 'The report',
    onEvent: (e) => events.push(e),
  })
  await board.wait(id)
  const dispatcher = createTaskDispatcher({ board, tools: () => agent.listTools() })
  // The words of a stop: a task that has not begun its first step yet.
  const second = board.start('Write it again', { title: 'Again' })
  const answer = await dispatcher.execute('task_stop', { id: second.id })
  const stopped = { ok: answer.ok, message: (answer as { message?: string }).message }
  return {
    stopped,
    calls: wire(calls.filter((c) => !c.user.includes('Write it again'))),
    asked: steady(asked.map((r) => ({ tool: r.toolName, keys: Object.keys(r).sort() }))),
    events: steady(events.map((e) => [e.type, Object.keys(e).sort().join()])),
    dispatcher: { prompt: dispatcher.prompt, tools: steady(dispatcher.tools) },
    unknown: await dispatcher.execute('task_undo', { id }),
  }
}

test('off: a board and a dispatcher without undo send and say what they did before it', async () => {
  const sent = await recorded()
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(GOLDEN)) {
    writeFileSync(GOLDEN, `${JSON.stringify(sent, null, 2)}\n`)
  }
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as typeof sent
  assert.deepEqual(sent.calls, golden.calls)
  assert.deepEqual(sent.asked, golden.asked)
  assert.deepEqual(sent.events, golden.events)
  assert.deepEqual(sent.dispatcher, golden.dispatcher)
  assert.deepEqual(sent.unknown, golden.unknown)
  assert.deepEqual(sent.stopped, golden.stopped)
  assert.doesNotMatch(JSON.stringify([sent.asked, sent.dispatcher]), /undoable|task_undo/)
})

test('off: with no journal a write that never ends holds up neither another nor the person’s Undo', async () => {
  const app = { theme: 'light' }
  let release = (): void => {}
  const hung = new Promise<void>((resolve) => (release = resolve))
  let writing = (): void => {}
  const began = new Promise<void>((resolve) => (writing = resolve))
  const settings = createHostSettings({
    settings: [
      {
        id: 'theme',
        label: 'Theme',
        type: 'choice',
        choices: ['light', 'dark', 'blue'].map((value) => ({ value, label: value })),
        read: () => app.theme,
        write: (value) => {
          if (value !== 'blue') return void (app.theme = value as string)
          writing()
          return hung
        },
      },
    ],
  })
  const outputs: unknown[] = []
  const { model } = scriptedModel((info) => {
    if (stageOf(info) !== 'executor' || info.toolResults) return { text: 'Done.' }
    const value = /set (\w+)/.exec(info.user)?.[1]
    return { toolCalls: [{ name: 'set_app_setting', args: { setting: 'theme', value } }] }
  })
  const agent = await createAgent({
    model,
    planning: false,
    tools: settings.tools,
    // The person says yes to every change of a setting.
    toolApproval: { onRequest: async () => true },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  })
  const run = (value: string) =>
    agent.run(`set ${value}`, {
      onEvent: (e) => void (e.type === 'step.tool-result' && outputs.push(e.output)),
    })
  const first = run('blue')
  await began
  const soon = <T>(work: Promise<T>) =>
    Promise.race([work, new Promise((resolve) => setTimeout(resolve, 2000, 'waited'))])
  assert.notEqual(await soon(run('dark')), 'waited')
  assert.equal(app.theme, 'dark')
  const card = settings.changeOf('set_app_setting', outputs[0])!
  assert.equal(await soon(settings.undo(card)), 'undone')
  assert.equal(app.theme, 'light')
  release()
  await first
})

const scripted = (calls: (goal: string) => Call[]) =>
  scriptedModel((info) => {
    if (stageOf(info) !== 'executor') return { text: 'Done.' }
    const next = calls(info.user)[info.toolResults]
    return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
  }).model
const quiet = { debug() {}, info() {}, warn() {}, error() {} }

test('off: with no journal a write of a file that never ends holds up no other change of it', async () => {
  const vfs = new VirtualFileSystem({ memory: true })
  await vfs.write('/a.md', 'old')
  const put = vfs.write.bind(vfs)
  let release = (): void => {}
  const hung = new Promise<void>((resolve) => (release = resolve))
  let writing = (): void => {}
  const began = new Promise<void>((resolve) => (writing = resolve))
  vfs.write = async (path, content, options) => {
    if (content === 'slow') {
      writing()
      await hung
    }
    return put(path, content, options)
  }
  const outputs: string[] = []
  const agent = await createAgent({
    model: scripted((goal) => {
      if (goal.includes('slowly')) return [['fs_write', { path: '/a.md', content: 'slow' }]]
      return [
        ['run_js', { code: 'fs.writeFile("/a.md", "js"); 1' }],
        ['fs_delete', { path: '/a.md' }],
        ['docs_write', { path: '/a.md', content: 'quick' }],
      ]
    }),
    planning: false,
    sandbox: true,
    tools: { ...createFileTools(vfs), ...createFileTools(vfs, { prefix: 'docs_' }) },
    logger: quiet,
  })
  const first = agent.run('Write it slowly')
  await began
  const second = agent.run('Write it again', {
    onEvent: (e) => void (e.type === 'step.tool-result' && outputs.push(e.name)),
  })
  const soon = await Promise.race([
    second,
    new Promise((resolve) => setTimeout(resolve, 5000, 'waited')),
  ])
  assert.notEqual(soon, 'waited')
  assert.deepEqual(outputs, ['run_js', 'fs_delete', 'docs_write'])
  assert.equal((await vfs.read('/a.md'))?.content, 'quick')
  release()
  await first
})

test('off: the result of an app action reads as before, key for key', async () => {
  const settings = createHostSettings({
    actions: [
      { id: 'export', label: 'Export', run: () => ({ status: 'done', message: 'Saved.' }) },
    ],
  })
  const outputs: object[] = []
  const agent = await createAgent({
    model: scripted(() => [['run_app_action', { action: 'export' }]]),
    planning: false,
    tools: settings.tools,
    toolApproval: { onRequest: async () => true },
    logger: quiet,
  })
  await agent.run('Export', {
    onEvent: (e) => void (e.type === 'step.tool-result' && outputs.push(e.output as object)),
  })
  assert.deepEqual(Object.keys(outputs[0]), [
    'changed',
    'kind',
    'id',
    'label',
    'input',
    'message',
    'undoable',
  ])
})
