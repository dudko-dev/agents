import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import type { IAgentConfig, IDecisionModel, IModeChoice } from '../src/index.ts'
import { config, withLlm } from './helpers/loop.ts'
import { systemOf, type IChatRequest } from './helpers/openai-server.ts'

// agent.chooseMode - `mode: 'auto'`'s question for a host that runs the stages itself (the swarm):
// the decision model first (the `decision` event, `usage.decisionCalls`), the language model's
// triage when the decision is not accepted, and 'plan' when everything fails. Over the scripted
// endpoint: its log says which calls were made.

const isTriage = (req: IChatRequest): boolean => systemOf(req).includes('You are the Triage')

const GRAPH = JSON.stringify({ route: 'graph', reason: 'parts for several agents' })
const PLAN = JSON.stringify({ route: 'plan', reason: 'several steps' })
const DIRECT = JSON.stringify({ route: 'direct', reason: 'one lookup' })

const decider = (
  answer: (() => Promise<{ choice: string; confidence: number }>) | string,
  confidence = 0.95,
  asked: string[] = [],
): IDecisionModel => ({
  name: 'scripted-decider',
  decide: async (question) => {
    asked.push(question.id)
    return typeof answer === 'string'
      ? { choice: answer, confidence, usage: { inputTokens: 7, outputTokens: 1 } }
      : answer()
  },
})

const choose = async (
  triage: string,
  extra: Partial<IAgentConfig> = {},
): Promise<{ choice: IModeChoice; triageCalls: number; decisionCalls?: number }> => {
  let out: { choice: IModeChoice; triageCalls: number; decisionCalls?: number } | undefined
  await withLlm(
    (req: IChatRequest) => (isTriage(req) ? { text: triage } : { text: 'unexpected' }),
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          tools: {
            lookup: tool({
              description: 'Look it up',
              inputSchema: z.object({}),
              execute: async () => ({ ok: 1 }),
            }),
          },
          llmMaxRetries: 0,
          ...extra,
        }),
      )
      const choice = await agent.chooseMode({ input: 'Research the market and write a report.' })
      out = {
        choice,
        triageCalls: llm.requests.filter(isTriage).length,
        ...(agent.usage.decisionCalls !== undefined
          ? { decisionCalls: agent.usage.decisionCalls }
          : {}),
      }
    },
  )
  return out!
}

const types = (c: IModeChoice): string[] => c.events.map((e) => e.type)

test('chooseMode: the decision model answers - no language model is asked, its call is counted', async () => {
  const asked: string[] = []
  const r = await choose(PLAN, { decisionModel: decider('graph', 0.95, asked) })
  assert.deepEqual(asked, ['triage'])
  assert.equal(r.triageCalls, 0)
  assert.equal(r.choice.mode, 'orchestrator')
  assert.equal(r.choice.planning, true)
  assert.equal(r.choice.by, 'decision-model')
  assert.equal(r.choice.usage.decisionCalls, 1)
  assert.equal(r.choice.usage.inputTokens, 7)
  // Counted in agent.usage as it arrives.
  assert.equal(r.decisionCalls, 1)
  assert.deepEqual(types(r.choice), ['decision', 'triage.decided'])
  const decision = r.choice.events[0] as { point: string; accepted: boolean; choice: string }
  assert.equal(decision.point, 'triage')
  assert.equal(decision.accepted, true)
  assert.equal(decision.choice, 'graph')
  // A direct answer is the plan mode without its planner.
  const direct = await choose(PLAN, { decisionModel: decider('direct', 0.99) })
  assert.equal(direct.choice.mode, 'plan')
  assert.equal(direct.choice.planning, false)
  assert.equal(direct.triageCalls, 0)
})

test('chooseMode: a decision below the threshold - the language model decides', async () => {
  const r = await choose(GRAPH, {
    decisionModel: decider('plan', 0.5),
    decision: { confidenceThreshold: 0.8 },
  })
  assert.equal(r.triageCalls, 1)
  assert.equal(r.choice.mode, 'orchestrator')
  assert.equal(r.choice.by, 'model')
  assert.equal(r.choice.usage.decisionCalls, 1)
  assert.ok(r.choice.usage.totalTokens > 7)
  assert.deepEqual(types(r.choice), ['decision', 'triage.decided'])
  const decision = r.choice.events[0] as { accepted: boolean; reason: string }
  assert.equal(decision.accepted, false)
  assert.equal(decision.reason, 'low-confidence')
})

test('chooseMode: a decision model that fails - the language model decides', async () => {
  const r = await choose(PLAN, {
    decisionModel: decider(async () => {
      throw new Error('decider down')
    }),
  })
  assert.equal(r.triageCalls, 1)
  assert.equal(r.choice.mode, 'plan')
  assert.equal(r.choice.planning, true)
  assert.equal(r.choice.by, 'model')
  const decision = r.choice.events[0] as { accepted: boolean; reason: string; error: string }
  assert.equal(decision.accepted, false)
  assert.equal(decision.reason, 'error')
  assert.match(decision.error, /decider down/)
  // Switched off for the triage: not asked at all.
  const asked: string[] = []
  const off = await choose(GRAPH, {
    decisionModel: decider('plan', 0.99, asked),
    decision: { triage: false },
  })
  assert.deepEqual(asked, [])
  assert.equal(off.choice.mode, 'orchestrator')
  assert.deepEqual(types(off.choice), ['triage.decided'])
})

test('chooseMode: when everything fails the answer is the plan mode', async () => {
  const r = await choose('not json at all', {
    decisionModel: decider(async () => {
      throw new Error('decider down')
    }),
  })
  assert.equal(r.choice.mode, 'plan')
  assert.equal(r.choice.planning, true)
  assert.equal(r.choice.by, 'fallback')
  assert.match(r.choice.reason, /could not decide/)
  // Without a decision model: the language model alone, and the same fallback.
  const alone = await choose('still not json')
  assert.equal(alone.choice.mode, 'plan')
  assert.equal(alone.choice.by, 'fallback')
  assert.deepEqual(types(alone.choice), ['triage.decided'])
  // And a direct answer of the language model.
  const direct = await choose(DIRECT)
  assert.deepEqual([direct.choice.mode, direct.choice.planning], ['plan', false])
})

test('chooseMode: a stop throws', async () => {
  await withLlm(
    () => ({ text: GRAPH }),
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { llmMaxRetries: 0 }))
      const controller = new AbortController()
      controller.abort()
      await assert.rejects(agent.chooseMode({ input: 'x', signal: controller.signal }))
    },
  )
})
