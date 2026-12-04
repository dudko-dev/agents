// planning: 'auto' - the triage: one short question before a run decides whether it needs the
// planner. synthesize: 'auto' - the answering call is skipped only for a run that was one direct
// step. The proof of which calls were made is the scripted model's log.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  defineTool,
  TRIAGE_OPTIONS,
  triageQuestion,
  type AgentEvent,
  type BrowserAgentConfig,
  type IDecisionModel,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const callOf = (info: CallInfo): string =>
  info.system.includes('You are the Triage') ? 'triage' : stageOf(info)

const script =
  (triage: string, said = 'The answer.') =>
  (info: CallInfo): Reply => {
    switch (callOf(info)) {
      case 'triage':
        return { text: triage }
      case 'planner':
        return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Do it' }] }) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'lookup', args: {} }] }
          : { text: said }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'enough' }) }
      default:
        return { text: 'The synthesized answer.' }
    }
  }
const DIRECT = JSON.stringify({ route: 'direct', reason: 'one lookup' })
const PLAN = JSON.stringify({ route: 'plan', reason: 'several parts' })

const run = async (
  route: (info: CallInfo) => Reply,
  extra: Partial<BrowserAgentConfig> = {},
  runOptions: { planning?: boolean | 'auto' } = {},
) => {
  const scripted = scriptedModel(route)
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
    planning: 'auto',
    synthesize: 'auto',
    ...extra,
  })
  const events: AgentEvent[] = []
  const result = await agent.run('What is in the base?', {
    onEvent: (e) => void events.push(e),
    ...runOptions,
  })
  const triage = events.flatMap((e) =>
    e.type === 'triage.decided' ? [{ planning: e.planning, by: e.by }] : [],
  )
  const created = events.find((e) => e.type === 'plan.created')
  return {
    calls: scripted.calls.map(callOf),
    infos: scripted.calls,
    final: result.final,
    triage,
    direct: created?.type === 'plan.created' && created.plan.steps[0]?.direct === true,
    events,
  }
}

test('auto: a request the triage calls direct runs on one step - no planner, no answering call', async () => {
  const r = await run(script(DIRECT))
  assert.deepEqual(r.calls, ['triage', 'executor', 'executor'])
  assert.deepEqual(r.triage, [{ planning: false, by: 'model' }])
  assert.equal(r.direct, true)
  assert.equal(r.final, 'The answer.')
  assert.equal(r.events.filter((e) => e.type === 'usage' && e.phase === 'plan').length, 1)
  // The question: the request and the tools' names; no tool is offered to the model that answers.
  assert.match(r.infos[0].user, /What is in the base\?/)
  assert.match(r.infos[0].user, /lookup/)
  assert.deepEqual(r.infos[0].tools, [])
  const order = r.events.map((e) => e.type)
  assert.ok(order.indexOf('triage.decided') < order.indexOf('plan.created'))
})

test('auto: a request the triage calls a plan gets the planner and the answering call', async () => {
  const r = await run(script(PLAN))
  assert.deepEqual(r.calls, ['triage', 'planner', 'executor', 'executor', 'synthesizer'])
  assert.deepEqual(r.triage, [{ planning: true, by: 'model' }])
  assert.equal(r.direct, false)
  assert.equal(r.final, 'The synthesized answer.')
})

test('auto: a triage nobody could read is a plan (the safe side)', async () => {
  const r = await run(script('I think it is easy'))
  assert.deepEqual(r.triage, [{ planning: true, by: 'fallback' }])
  assert.deepEqual(r.calls.slice(0, 2), ['triage', 'planner'])
  const odd = await run(script(JSON.stringify({ route: 'maybe', reason: '?' })))
  assert.deepEqual(odd.triage, [{ planning: true, by: 'fallback' }])
})

test('auto on a model without structured output: one word decides', async () => {
  const direct = await run(script('direct'), { toolMode: 'prompted' })
  assert.deepEqual(direct.triage, [{ planning: false, by: 'model' }])
  assert.match(direct.infos[0].system, /ONE word/)
  const plan = await run(script('Plan.'), { toolMode: 'prompted' })
  assert.deepEqual(plan.triage, [{ planning: true, by: 'model' }])
  const neither = await run(script('hello'), { toolMode: 'prompted' })
  assert.deepEqual(neither.triage, [{ planning: true, by: 'fallback' }])
})

test('auto: no triage without it - planning true / false / unset make no such call', async () => {
  for (const planning of [true, false, undefined] as const) {
    const r = await run(script(DIRECT), { planning })
    assert.equal(r.calls.includes('triage'), false, String(planning))
    assert.deepEqual(r.triage, [])
  }
  const once = await run(script(DIRECT), { planning: true }, { planning: 'auto' })
  assert.equal(once.calls[0], 'triage')
  const never = await run(script(DIRECT), {}, { planning: false })
  assert.equal(never.calls.includes('triage'), false)
})

const decider = (choice: string, confidence: number, asked: string[] = []): IDecisionModel => ({
  name: 'scripted-decider',
  decide: async (question) => {
    asked.push(question.id)
    return { choice, confidence }
  },
})

test('auto with a decision model: it answers the triage, and no language model is asked', async () => {
  const asked: string[] = []
  const r = await run(script(PLAN), { decisionModel: decider('direct', 0.95, asked) })
  assert.deepEqual(asked, ['triage'])
  assert.deepEqual(r.calls, ['executor', 'executor'])
  assert.deepEqual(r.triage, [{ planning: false, by: 'decision-model' }])
  const said = r.events.filter((e) => e.type === 'decision' && e.point === 'triage')
  assert.equal(said.length, 1)
  assert.deepEqual(triageQuestion('x').options, TRIAGE_OPTIONS)
  assert.deepEqual(
    TRIAGE_OPTIONS.map((o) => o.id),
    ['direct', 'plan'],
  )
})

test('auto with a decision model: unsure, or switched off for the triage - the language model decides', async () => {
  const unsure = await run(script(PLAN), { decisionModel: decider('direct', 0.4) })
  assert.deepEqual(unsure.triage, [{ planning: true, by: 'model' }])
  assert.equal(unsure.calls[0], 'triage')
  const asked: string[] = []
  const off = await run(script(DIRECT), {
    decisionModel: decider('plan', 0.99, asked),
    decision: { triage: false },
  })
  assert.equal(asked.includes('triage'), false)
  assert.deepEqual(off.triage, [{ planning: false, by: 'model' }])
})

test('synthesize: auto - only a direct step that said something goes without the answering call', async () => {
  const silent = await run(script(DIRECT, ''))
  assert.equal(silent.calls.at(-1), 'synthesizer')
  assert.equal(silent.final, 'The synthesized answer.')
  const planned = await run(script(DIRECT), { planning: true })
  assert.equal(planned.calls.at(-1), 'synthesizer')
  const direct = await run(script(PLAN), { planning: false })
  assert.deepEqual(direct.calls, ['executor', 'executor'])
  assert.equal(direct.final, 'The answer.')
  const always = await run(script(DIRECT), { synthesize: true })
  assert.equal(always.calls.at(-1), 'synthesizer')
})
