import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createTaskBoard,
  createTaskDispatcher,
  MemorySkillStore,
  type AgentEvent,
  type IToolApprovalRequest,
} from '../src/index.ts'
import { config, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { toolResults } from './helpers/openai-server.ts'

// A board and a dispatcher without `undo` behave as they did before there was an undo: the same
// prompts, tool lists, consent requests and events. The fixture was recorded by running this file
// against the code WITHOUT the feature (UPDATE_GOLDEN=1); write it again only after a deliberate
// change of a prompt, a schema or an event that has nothing to do with undo.

const DIR = new URL('./fixtures/', import.meta.url)
const GOLDEN = new URL('requests-without-undo.json', DIR)

type Call = [name: string, args: unknown]

const CALLS: Call[] = [
  ['run_js', { code: '1 + 1' }],
  [
    'save_skill',
    {
      name: 'convert',
      description: 'When the converter fails',
      instructions: 'Pass the format with the first call, not after the converter refused it.',
    },
  ],
  ['forget_skill', { name: 'convert' }],
  ['note', { text: 'hello' }],
  ['mail', {}],
]

/** What changes from run to run, folded. */
const steady = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value)
      .replace(/call[-_][A-Za-z0-9_-]+/g, 'call-N')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID')
      .replace(/(\\*"durationMs\\*":)\d+/g, '$10'),
  )

/** The requests, each distinct message, tool list and schema written once: they repeat a lot. */
const wire = (requests: unknown[]): { said: unknown[]; requests: unknown[] } => {
  const said: string[] = []
  const at = (value: unknown): number => {
    const text = JSON.stringify(steady(value ?? null))
    const found = said.indexOf(text)
    return found < 0 ? said.push(text) - 1 : found
  }
  const sent = (requests as Record<string, unknown>[]).map((r) => ({
    messages: (r.messages as unknown[]).map(at),
    tools: at(r.tools),
    responseFormat: at(r.response_format),
    maxTokens: r.max_tokens ?? r.max_completion_tokens ?? null,
  }))
  return { said: said.map((text) => JSON.parse(text) as unknown), requests: sent }
}

const recorded = async () => {
  let out: Record<string, unknown> = {}
  await withLlm(
    (req) => {
      switch (stageOf(req)) {
        case 'planner':
          return { text: planJson([{ id: 's1' }]) }
        case 'replanner':
          return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
        case 'executor': {
          const next = CALLS[toolResults(req).length]
          return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'finished' }
        }
        default:
          return { text: 'All done.' }
      }
    },
    async ({ llm, open }) => {
      const asked: IToolApprovalRequest[] = []
      const agent = await open(
        config(llm.baseURL, {
          sandbox: true,
          learning: { store: new MemorySkillStore() },
          maxStepsPerTask: 20,
          tools: {
            note: tool({
              description: 'Write a note.',
              inputSchema: z.object({ text: z.string() }),
              execute: async ({ text }) => `saved ${text}`,
            }),
            mail: tool({
              description: 'Send a mail.',
              inputSchema: z.object({}),
              execute: async () => 'sent',
            }),
          },
          toolApproval: {
            mode: 'ask-writes',
            onRequest: async (request) => {
              asked.push(request)
              return true
            },
          },
        }),
      )
      const board = createTaskBoard({ agent })
      const events: AgentEvent[] = []
      const { id } = board.start('Write the report', {
        title: 'The report',
        onEvent: (e) => events.push(e),
      })
      await board.wait(id)
      const dispatcher = createTaskDispatcher({ board, tools: () => agent.listTools() })
      const sent = wire(llm.requests)
      // The words of a stop: a task that has not begun its first step yet.
      const second = board.start('Write it again', { title: 'Again' })
      const answer = await dispatcher.execute('task_stop', { id: second.id })
      out = {
        stopped: { ok: answer.ok, message: (answer as { message?: string }).message },
        sent,
        asked: steady(asked.map((r) => ({ tool: r.toolName, keys: Object.keys(r).sort() }))),
        events: steady(events.map((e) => [e.type, Object.keys(e).sort().join()])),
        dispatcher: { prompt: dispatcher.prompt, tools: steady(dispatcher.tools) },
        unknown: await dispatcher.execute('task_undo', { id }),
      }
    },
  )
  return out
}

test('off: a board and a dispatcher without undo send and say what they did before it', async () => {
  const now = await recorded()
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(GOLDEN)) {
    mkdirSync(DIR, { recursive: true })
    writeFileSync(GOLDEN, `${JSON.stringify(now, null, 2)}\n`)
  }
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as typeof now
  assert.deepEqual(now.sent, golden.sent)
  assert.deepEqual(now.asked, golden.asked)
  assert.deepEqual(now.events, golden.events)
  assert.deepEqual(now.dispatcher, golden.dispatcher)
  assert.deepEqual(now.unknown, golden.unknown)
  assert.deepEqual(now.stopped, golden.stopped)
  assert.doesNotMatch(JSON.stringify([now.asked, now.dispatcher]), /undoable|task_undo/)
})
