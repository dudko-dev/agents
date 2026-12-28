import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryStore, type IAgentConfig } from '../src/index.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import type { Script } from './helpers/openai-server.ts'

// A model call the provider refuses is the run's error, never its answer - the browser sibling's
// rule. Over real sockets against the scripted OpenAI-compatible endpoint.

const REFUSED = '[refused 400]'

const refusing: Script = (req) => {
  switch (stageOf(req)) {
    case 'planner':
      return { text: planJson([{ id: 's1' }, { id: 's2' }]) }
    case 'executor':
      return { status: 400, text: REFUSED }
    case 'replanner':
      return { text: JSON.stringify({ mode: 'continue', reason: 'on track' }) }
    default:
      return { text: 'The synthesized answer.' }
  }
}

const cases: [string, Partial<IAgentConfig>][] = [
  ['one direct step, its own words the answer', { planning: false, synthesize: 'auto' }],
  ['no synthesizer', { planning: false, synthesize: false }],
  ['one direct step and the synthesizer', { planning: false }],
  ['a plan', {}],
]

for (const [name, extra] of cases) {
  test(`a refused model call ends the run with that error: ${name}`, async () => {
    await withLlm(refusing, async ({ llm, open }) => {
      const memory = new MemoryStore()
      const agent = await open(config(llm.baseURL, { ...extra, memory, llmMaxRetries: 0 }))
      const { events, onEvent } = collect()
      await assert.rejects(agent.run({ input: 'Hello', onEvent }), /\[refused 400\]/)
      assert.equal(ofType(events, 'final').length, 0, 'no answer quotes the error')
      assert.equal(ofType(events, 'error').length, 1)
      assert.ok(!llm.requests.some((r) => stageOf(r) === 'synthesizer'), 'nothing answers after it')
      const kept = await memory.load('default')
      assert.deepEqual(
        kept.map((m) => m.role),
        ['user'],
        'the error is not kept as something the agent said',
      )
    })
  })
}
