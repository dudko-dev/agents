// agent.chooseMode - `mode: 'auto'`'s question for a host that runs the stages itself: the
// decision model first (the `decision` event, `usage.decisionCalls`), the language model's triage
// when the decision is not accepted, and 'plan' when everything fails. The Node sibling's
// `tests/choose-mode.test.ts`, the same cases. The proof of which calls were made is the scripted
// model's log.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  defineTool,
  type BrowserAgentConfig,
  type IDecisionModel,
  type IModeChoice,
} from '../dist/index.js'
import { scriptedModel, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const isTriage = (info: CallInfo): boolean => info.system.includes('You are the Triage')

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

const choose = async (triage: string, extra: Partial<BrowserAgentConfig> = {}) => {
  const scripted = scriptedModel((info): Reply =>
    isTriage(info) ? { text: triage } : { text: 'unexpected' },
  )
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: {
      lookup: defineTool({
        description: 'Look something up',
        inputSchema: z.object({ q: z.string().optional() }),
        execute: async () => ({ ok: true }),
      }),
    },
    ...extra,
  })
  const choice = await agent.chooseMode({ input: 'Research the market and write a report.' })
  return {
    choice,
    triageCalls: scripted.calls.filter(isTriage).length,
    agentUsage: agent.usage,
  }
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
  assert.equal(r.agentUsage.decisionCalls, 1)
  assert.deepEqual(types(r.choice), ['decision', 'triage.decided'])
  const decision = r.choice.events[0] as { point: string; accepted: boolean; choice: string }
  assert.equal(decision.point, 'triage')
  assert.equal(decision.accepted, true)
  assert.equal(decision.choice, 'graph')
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
  assert.ok(r.choice.usage.totalTokens > 8)
  assert.equal(r.agentUsage.totalTokens, r.choice.usage.totalTokens)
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
  const alone = await choose('still not json')
  assert.equal(alone.choice.mode, 'plan')
  assert.equal(alone.choice.by, 'fallback')
  assert.deepEqual(types(alone.choice), ['triage.decided'])
  const direct = await choose(DIRECT)
  assert.deepEqual([direct.choice.mode, direct.choice.planning], ['plan', false])
})

test('chooseMode: a stop throws', async () => {
  const scripted = scriptedModel(() => ({ text: GRAPH }))
  const agent = await createAgent({ model: scripted.model, toolMode: 'native' })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(agent.chooseMode({ input: 'x', signal: controller.signal }))
})
