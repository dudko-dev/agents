import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import type { IAgentConfig, IDecisionModel } from '../src/index.ts'
import { TRIAGE_OPTIONS, triageQuestion } from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, systemOf, userOf, type IChatRequest } from './helpers/openai-server.ts'

// planning: 'auto' - the triage: one short question before a run decides whether it needs the
// planner. synthesize: 'auto' - the synthesizer is skipped only for a run that was one direct
// step. Over real sockets: the scripted endpoint's log says which calls were made.

type Call = 'triage' | ReturnType<typeof stageOf>
const callOf = (req: IChatRequest): Call =>
  systemOf(req).includes('You are the Triage') ? 'triage' : stageOf(req)

// What the triage model answers, then a plan of one step / a step that calls `lookup` once.
const script =
  (triage: string, said = 'The answer.') =>
  (req: IChatRequest) => {
    switch (callOf(req)) {
      case 'triage':
        return { text: triage }
      case 'planner':
        return { text: planJson([{ id: 's1' }]) }
      case 'executor':
        return hasToolResult(req) ? { text: said } : { toolCalls: [{ name: 'lookup', args: {} }] }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'enough' }) }
      default:
        return { text: 'The synthesized answer.' }
    }
  }
const DIRECT = JSON.stringify({ route: 'direct', reason: 'one lookup' })
const PLAN = JSON.stringify({ route: 'plan', reason: 'several parts' })

const lookup = () =>
  tool({ description: 'Look it up', inputSchema: z.object({}), execute: async () => ({ ok: 1 }) })

const run = async (
  reply: ReturnType<typeof script>,
  extra: Partial<IAgentConfig> = {},
  runOptions: { planning?: boolean | 'auto' } = {},
) => {
  let out:
    | {
        calls: Call[]
        text: string
        triage: { planning: boolean; by: string }[]
        direct: boolean
        events: ReturnType<typeof collect>['events']
        requests: IChatRequest[]
        planUsage: number
      }
    | undefined
  await withLlm(reply, async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        tools: { lookup: lookup() },
        planning: 'auto',
        synthesize: 'auto',
        llmMaxRetries: 0,
        ...extra,
      }),
    )
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'What is in the base?', onEvent, ...runOptions })
    out = {
      calls: llm.requests.map(callOf),
      text: result.text,
      triage: ofType(events, 'triage.decided').map((e) => ({ planning: e.planning, by: e.by })),
      direct: ofType(events, 'plan.created')[0].plan.steps[0].direct === true,
      events,
      requests: llm.requests,
      planUsage: ofType(events, 'usage').filter((e) => e.phase === 'plan').length,
    }
  })
  return out!
}

test('auto: a request the triage calls direct runs on one step - no planner, no synthesizer', async () => {
  const r = await run(script(DIRECT))
  assert.deepEqual(r.calls, ['triage', 'executor', 'executor'])
  assert.deepEqual(r.triage, [{ planning: false, by: 'model' }])
  assert.equal(r.direct, true)
  assert.equal(r.text, 'The answer.')
  assert.equal(r.planUsage, 1, 'the triage call is counted in phase plan')
  // The question: the request and the tools' names, and nothing asked of the model but a route.
  const asked = r.requests[0]
  assert.match(userOf(asked), /What is in the base\?/)
  assert.match(userOf(asked), /lookup/)
  assert.equal(asked.tools, undefined)
  // The event comes before the plan.
  const order = r.events.map((e) => e.type)
  assert.ok(order.indexOf('triage.decided') < order.indexOf('plan.created'))
})

test('auto: a request the triage calls a plan gets the planner and the synthesizer', async () => {
  const r = await run(script(PLAN))
  assert.deepEqual(r.calls, ['triage', 'planner', 'executor', 'executor', 'synthesizer'])
  assert.deepEqual(r.triage, [{ planning: true, by: 'model' }])
  assert.equal(r.direct, false)
  assert.equal(r.text, 'The synthesized answer.')
})

test('auto: a triage nobody could read is a plan (the safe side), said in a warning', async () => {
  const r = await run(script('I think it is easy'))
  assert.deepEqual(r.triage, [{ planning: true, by: 'fallback' }])
  assert.deepEqual(r.calls.slice(0, 2), ['triage', 'planner'])
  assert.equal(r.text, 'The synthesized answer.')
  const warned = ofType(r.events, 'log').some((e) => e.message.startsWith('[triage]'))
  assert.equal(warned, true)
  // Not an option either.
  const odd = await run(script(JSON.stringify({ route: 'maybe', reason: '?' })))
  assert.deepEqual(odd.triage, [{ planning: true, by: 'fallback' }])
})

test('auto: no triage without it - planning true / false / unset make no such call', async () => {
  for (const planning of [true, false, undefined] as const) {
    const r = await run(script(DIRECT), { planning })
    assert.equal(r.calls.includes('triage'), false, String(planning))
    assert.deepEqual(r.triage, [])
  }
  // One run's own word wins over the config, both ways.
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
  const said = ofType(r.events, 'decision').filter((e) => e.point === 'triage')
  assert.equal(said.length, 1)
  assert.equal(said[0].accepted, true)
  assert.equal(said[0].choice, 'direct')
  // The question it is asked is the exported one.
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

test('synthesize: auto - only a direct step that said something goes without the synthesizer', async () => {
  // A direct step that wrote nothing: the synthesizer answers.
  const silent = await run(script(DIRECT, ''))
  assert.equal(silent.calls.at(-1), 'synthesizer')
  assert.equal(silent.text, 'The synthesized answer.')
  // A planned run: the synthesizer answers.
  const planned = await run(script(DIRECT), { planning: true })
  assert.equal(planned.calls.at(-1), 'synthesizer')
  // planning: false needs no triage for it.
  const direct = await run(script(PLAN), { planning: false })
  assert.deepEqual(direct.calls, ['executor', 'executor'])
  assert.equal(direct.text, 'The answer.')
  // synthesize: true keeps the synthesizer for a direct step.
  const always = await run(script(DIRECT), { synthesize: true })
  assert.equal(always.calls.at(-1), 'synthesizer')
})
