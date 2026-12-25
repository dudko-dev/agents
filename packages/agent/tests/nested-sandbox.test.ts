import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  createAgent,
  createSubagentTool,
  getCurrentRunSandbox,
  markReadOnly,
  type AgentEvent,
  type IAgentConfig,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  toolResults,
  userOf,
  type Script,
} from './helpers/openai-server.ts'

// A file a helper made is there for the run that asked for it, and gone when that run ends.

// The parent's step calls `delegate`, then `check`; the child (its task says [[child]]) calls
// `make` once.
const script =
  (delegate: { name: string; args: object }, make: string): Script =>
  (req) => {
    const system = systemOf(req)
    const child = /\[\[child\]\]/.test(userOf(req).split('Plan that was executed:')[0])
    if (system.includes('You are the Planner')) {
      const step = { id: 's1', description: 'Do it', expectedOutcome: 'done', suggestedTools: [] }
      return { text: JSON.stringify({ thought: 'One step.', steps: [step] }) }
    }
    if (system.includes('You are the Replanner')) {
      return { text: JSON.stringify({ mode: 'continue', reason: 'fine' }) }
    }
    if (system.includes('You are the Synthesizer')) return { text: 'Done.' }
    const results = toolResults(req).length
    // The delegating request quotes the marker in its call arguments, not in its user prompt.
    if (child) {
      return results === 0 ? { toolCalls: [{ name: make, args: {} }] } : { text: 'made' }
    }
    if (results === 0) return { toolCalls: [delegate] }
    if (results === 1) return { toolCalls: [{ name: 'check', args: {} }] }
    return { text: 'checked' }
  }

const run = async (
  delegate: { name: string; args: object },
  make: string,
  configOf: (llm: IAgentConfig) => Partial<IAgentConfig>,
  made: () => string | undefined,
  onEvent: (event: AgentEvent) => void = () => {},
): Promise<void> => {
  const llm = await startLocalOpenAI(script(delegate, make))
  const base: IAgentConfig = {
    clientName: 'nested-sandbox-test',
    providerType: 'openai-compatible',
    baseURL: llm.baseURL,
    apiKey: 'not-a-real-key',
    model: 'scripted',
    mcpServers: {},
    maxIterations: 4,
    maxStepsPerTask: 6,
    logLevel: 'none',
  }
  const there: boolean[] = []
  const extra = configOf(base)
  const check = markReadOnly(
    tool({
      description: 'Check the file.',
      inputSchema: z.object({}),
      execute: async () => {
        there.push(existsSync(made() ?? ''))
        return { ok: true }
      },
    }),
  )
  const agent = await createAgent({
    ...base,
    ...extra,
    tools: { ...extra.tools, check } as ToolSet,
  })
  try {
    await agent.run({ input: 'Go', onEvent })
    assert.ok(made(), 'the child made a file')
    assert.deepEqual(there, [true], 'there when the caller looked, after the child had ended')
    assert.equal(existsSync(made() as string), false, 'removed with the outer run')
  } finally {
    await agent.close()
    await llm.close()
  }
}

test('sandbox: a file a spawned helper wrote is there for its caller', async () => {
  let file: string | undefined
  const note = markReadOnly(
    tool({
      description: 'Write a note.',
      inputSchema: z.object({}),
      execute: async () => {
        const dir = getCurrentRunSandbox() as string
        await mkdir(dir, { recursive: true })
        file = path.join(dir, 'note.txt')
        await writeFile(file, 'hello')
        return { path: file }
      },
    }),
  )
  await run(
    { name: 'spawn_subagent', args: { task: '[[child]] write a note', tools: ['note'] } },
    'note',
    () => ({ tools: { note }, subagents: { dynamic: true } }),
    () => file,
  )
})

for (const isolation of ['in-process', 'worker'] as const) {
  test(`sandbox: a file an ${isolation} subagent's MCP tool made is there for its caller`, async () => {
    const server = await startLocalMcpServer({ structuredTools: true })
    let file: string | undefined
    try {
      await run(
        { name: 'helper', args: { task: '[[child]] make the report' } },
        'wx__report_mixed',
        (llm) => ({
          tools: {
            helper: createSubagentTool({
              name: 'helper',
              description: 'Makes reports.',
              isolation,
              config: { ...llm, mcpServers: { wx: { url: server.url } } },
            }),
          },
        }),
        () => file,
        (event) => {
          if (event.type !== 'subagent.event' || event.event.type !== 'step.tool-result') return
          const found = /"path":"([^"]+)"/.exec(JSON.stringify(event.event.output))
          file = found?.[1] ?? file
        },
      )
    } finally {
      await server.close()
    }
  })
}
