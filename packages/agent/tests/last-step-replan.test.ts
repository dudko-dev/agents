import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import type { IAgentConfig } from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, stepOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, type Script } from './helpers/openai-server.ts'

// The last planned step and the replanner. A clean last step ends the plan without a call; one
// that FAILED (blocked, or a tool call that stayed failed) reaches the replanner, which may add
// steps that repair it - while a step (maxIterations) and a revision (maxRevisions) are left.
// Over real sockets: the scripted endpoint's log says which stages were called.

const tools = (calls: { broken: number; fixed: number }) => ({
  broken: tool({
    description: 'Always fails',
    inputSchema: z.object({}),
    execute: async (): Promise<{ ok: boolean }> => {
      calls.broken++
      throw new Error('the service is down')
    },
  }),
  fixed: tool({
    description: 'Works',
    inputSchema: z.object({}),
    execute: async () => {
      calls.fixed++
      return { ok: true }
    },
  }),
})

// One planned step that calls `first`; a revised plan (when asked) of one step that calls `fixed`.
const script =
  (first: 'broken' | 'fixed', decision: 'revise' | 'finish' = 'revise'): Script =>
  (req) => {
    switch (stageOf(req)) {
      case 'planner':
        return { text: planJson([{ id: 's1' }]) }
      case 'executor':
        if (hasToolResult(req)) return { text: `Done ${stepOf(req)}.` }
        return { toolCalls: [{ name: stepOf(req).includes('repair') ? 'fixed' : first, args: {} }] }
      case 'replanner':
        return {
          text: JSON.stringify(
            decision === 'finish'
              ? { mode: 'finish', reason: 'nothing to add' }
              : {
                  mode: 'revise',
                  reason: 'the call failed',
                  newPlan: {
                    thought: 'another way',
                    steps: [
                      {
                        id: 'repair',
                        description: 'repair it',
                        expectedOutcome: 'done',
                        suggestedTools: [],
                      },
                    ],
                  },
                },
          ),
        }
      default:
        return { text: 'The answer.' }
    }
  }

const run = async (reply: Script, extra: Partial<IAgentConfig> = {}) => {
  const calls = { broken: 0, fixed: 0 }
  let out: { stages: string[]; causes: string[]; steps: number; calls: typeof calls } | undefined
  await withLlm(reply, async ({ llm, open }) => {
    const agent = await open(config(llm.baseURL, { tools: tools(calls), ...extra }))
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'Do the thing', onEvent })
    out = {
      stages: llm.requests.map((r) => stageOf(r)),
      causes: ofType(events, 'replan.decision').map((e) => `${e.cause}:${e.mode}`),
      steps: result.trace.length,
      calls,
    }
  })
  return out!
}

test('a failed last step reaches the replanner, and the steps it adds are run', async () => {
  const r = await run(script('broken'))
  assert.equal(r.stages.filter((s) => s === 'replanner').length, 1)
  // The revised plan's own last step is clean: it ends the plan without a second call.
  assert.deepEqual(r.causes, ['llm-decision:revise', 'last-step:finish'])
  assert.equal(r.steps, 2)
  assert.deepEqual(r.calls, { broken: 1, fixed: 1 })
})

test('a failed last step: the replanner that adds nothing ends the run', async () => {
  const r = await run(script('broken', 'finish'))
  assert.deepEqual(r.causes, ['llm-decision:finish'])
  assert.equal(r.steps, 1)
})

test('a clean last step ends the plan without a replanner call, whatever replanAfter says', async () => {
  for (const replanAfter of [undefined, 'always'] as const) {
    const r = await run(script('fixed'), replanAfter ? { replanAfter } : {})
    assert.equal(r.stages.includes('replanner'), false, String(replanAfter))
    assert.deepEqual(r.causes, ['last-step:finish'])
  }
})

test('a failed last step with no revision or no step left: no replanner call', async () => {
  const noRevision = await run(script('broken'), { maxRevisions: 0 })
  assert.equal(noRevision.stages.includes('replanner'), false)
  assert.deepEqual(noRevision.causes, ['last-step:finish'])
  const noStep = await run(script('broken'), { maxIterations: 1 })
  assert.equal(noStep.stages.includes('replanner'), false)
  assert.deepEqual(noStep.causes, ['last-step:finish'])
})

test('planning: false - a failed direct step is repaired by the replanner`s plan', async () => {
  const r = await run(script('broken'), { planning: false })
  assert.equal(r.stages.includes('planner'), false)
  assert.equal(r.stages.filter((s) => s === 'replanner').length, 1)
  assert.equal(r.steps, 2)
  assert.deepEqual(r.calls, { broken: 1, fixed: 1 })
})
