import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { createSubagentTool, type AgentEvent } from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, userOf, type Script } from './helpers/openai-server.ts'

// `callId` on `step.tool-call` / `step.tool-result`: the id the tool was called with, the same in
// both - what tells two calls of one tool in one round apart. The browser sibling's field.

const work = (seen: Map<string, number>) =>
  tool({
    description: 'Work',
    inputSchema: z.object({ n: z.number() }),
    execute: async ({ n }, { toolCallId }) => {
      seen.set(toolCallId, n)
      // The first call ends last: the results come in another order than the calls.
      await new Promise((resolve) => setTimeout(resolve, n === 1 ? 60 : 0))
      if (n === 2) throw new Error('no')
      return `did ${n}`
    },
  })

const pairs = (events: AgentEvent[]) => {
  const calls = ofType(events, 'step.tool-call')
  const answers = ofType(events, 'step.tool-result')
  return { calls, answers }
}

test('callId: a call and its result carry the id the tool was called with', async () => {
  const script: Script = (req) => {
    if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }]) }
    if (stageOf(req) === 'executor' && !hasToolResult(req))
      return { toolCalls: [1, 2, 3].map((n) => ({ name: 'work', args: { n } })) }
    return { text: 'Done.' }
  }
  await withLlm(script, async ({ llm, open }) => {
    const seen = new Map<string, number>()
    const agent = await open(config(llm.baseURL, { tools: { work: work(seen) } }))
    const { events, onEvent } = collect()
    await agent.run({ input: 'Go', onEvent })
    const { calls, answers } = pairs(events)
    assert.equal(calls.length, 3)
    assert.equal(answers.length, 3)
    assert.equal(new Set(calls.map((c) => c.callId)).size, 3)
    for (const c of calls) {
      const n = (c.input as { n: number }).n
      assert.equal(seen.get(c.callId as string), n, 'the id the tool got')
      const mine = answers.filter((a) => a.callId === c.callId)
      assert.equal(mine.length, 1)
      assert.equal(mine[0].ok, n !== 2)
      if (n !== 2) assert.equal(mine[0].output, `did ${n}`)
    }
  })
})

test("callId: a subagent's calls carry theirs inside subagent.event", async () => {
  const script: Script = (req) => {
    if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }]) }
    if (stageOf(req) !== 'executor' || hasToolResult(req)) return { text: 'Done.' }
    return userOf(req).includes('CHILD')
      ? { toolCalls: [{ name: 'work', args: { n: 3 } }] }
      : { toolCalls: [{ name: 'child', args: { task: 'CHILD work' } }] }
  }
  await withLlm(script, async ({ llm, open }) => {
    const seen = new Map<string, number>()
    const child = createSubagentTool({
      name: 'child',
      description: 'Child',
      isolation: 'in-process',
      config: config(llm.baseURL, { tools: { work: work(seen) } }),
    })
    const agent = await open(config(llm.baseURL, { tools: { child } }))
    const { events, onEvent } = collect()
    await agent.run({ input: 'Go', onEvent })
    const inner = ofType(events, 'subagent.event').map((e) => e.event)
    const { calls, answers } = pairs(inner)
    assert.deepEqual(
      calls.map((c) => c.callId),
      [...seen.keys()],
    )
    assert.deepEqual(
      answers.map((c) => c.callId),
      [...seen.keys()],
    )
  })
})
