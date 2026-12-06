import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zodSchema } from '@ai-sdk/provider-utils'
import type { z } from 'zod'
import { PlanSchema, TieredPlanSchema } from '../src/planner.ts'
import { DecisionSchema, TieredDecisionSchema } from '../src/replanner.ts'
import { ASK_USER_INPUT_SCHEMA } from '../src/ask-user-shared.ts'
import { GraphPlanSchema } from '../src/orchestrator.ts'
import { TriageGraphSchema } from '../src/triage.ts'

// Anthropic's native structured output (output_config.format.schema) rejects
// `maxItems` on array types. This test guards against re-introducing it.
const FORBIDDEN = ['maxItems'] as const

const collect = (node: unknown, path: string, hits: string[]): void => {
  if (!node || typeof node !== 'object') return
  for (const [k, v] of Object.entries(node)) {
    if ((FORBIDDEN as readonly string[]).includes(k)) {
      hits.push(`${path}.${k} = ${JSON.stringify(v)}`)
    }
    collect(v, `${path}.${k}`, hits)
  }
}

const cases: ReadonlyArray<readonly [string, z.ZodType]> = [
  ['PlanSchema', PlanSchema],
  ['DecisionSchema (replanner)', DecisionSchema],
  // With config.executorTiers: the same schemas plus a step's `complexity` enum.
  ['TieredPlanSchema', TieredPlanSchema],
  ['TieredDecisionSchema (replanner)', TieredDecisionSchema],
  // The Orchestrator mode's graph, and the triage of mode 'auto'.
  ['GraphPlanSchema (orchestrator)', GraphPlanSchema],
  ['TriageGraphSchema', TriageGraphSchema],
]

// The ask_user tool's input (config.askUser) is a JSON schema of its own: the same rule, and its
// bounds are checked in execute instead.
test('ask_user input schema: produces no forbidden Anthropic-incompatible JSON Schema keywords', () => {
  const hits: string[] = []
  collect(ASK_USER_INPUT_SCHEMA, '$', hits)
  assert.deepEqual(hits, [], `ask_user's schema contains forbidden keys: ${hits.join(', ')}`)
})

for (const [name, schema] of cases) {
  test(`${name}: produces no forbidden Anthropic-incompatible JSON Schema keywords`, () => {
    const js = zodSchema(schema).jsonSchema
    const hits: string[] = []
    collect(js, '$', hits)
    assert.deepEqual(hits, [], `${name} contains forbidden keys: ${hits.join(', ')}`)
  })
}
