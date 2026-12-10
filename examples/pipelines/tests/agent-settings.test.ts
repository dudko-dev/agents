// A node's `settings.agent` applied to its agent's config, as Studio applies it in the page.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IAgentConfig } from '@dudko.dev/agent'
import {
  ignoredAgentSettings,
  NODE_OUTPUT_CAP,
  withNodeAgentSettings,
} from '../src/agent-settings.ts'

const base = { maxStepsPerTask: 8, systemPrompt: 'base' } as unknown as IAgentConfig

test('no settings: the worker config, with the default output cap of a node', () => {
  const c = withNodeAgentSettings(base, undefined)
  assert.equal(c.maxStepsPerTask, 8)
  assert.equal(c.systemPrompt, 'base')
  assert.equal(c.thinking, undefined)
  assert.deepEqual(c.limits?.perCall, { executor: NODE_OUTPUT_CAP, synthesizer: NODE_OUTPUT_CAP })
})

test("the worker's own cap stays when the node sets none; its other limits are kept", () => {
  const own = {
    ...base,
    limits: { maxTotalTokens: 99, perCall: { planner: 500, executor: 2000 } },
  } as IAgentConfig
  const c = withNodeAgentSettings(own, {})
  assert.deepEqual(c.limits, {
    maxTotalTokens: 99,
    perCall: { planner: 500, executor: 2000, synthesizer: NODE_OUTPUT_CAP },
  })
})

test("the node's settings win: cap (0 = none), steps, thinking", () => {
  const c = withNodeAgentSettings(base, {
    agent: { maxOutputTokens: 0, maxSteps: 3, thinking: 'high' },
    other: 'kept elsewhere',
  })
  assert.deepEqual(c.limits?.perCall, { executor: 0, synthesizer: 0 })
  assert.equal(c.maxStepsPerTask, 3)
  assert.equal(c.thinking, 'high')
  assert.equal(withNodeAgentSettings(base, { agent: { thinking: 'off' } }).thinking, 'none')
  assert.equal(withNodeAgentSettings(base, { agent: { thinking: 'max' } }).thinking, 'max')
  assert.equal(withNodeAgentSettings(base, { agent: { thinking: 'xhigh' } }).thinking, 'xhigh')
  // Planning: the node's own word, either way; unset or not a boolean leaves the worker's.
  assert.equal('planning' in c, false)
  assert.equal(withNodeAgentSettings(base, { agent: { planning: false } }).planning, false)
  assert.equal(
    withNodeAgentSettings({ ...base, planning: false }, { agent: { planning: true } }).planning,
    true,
  )
  assert.equal('planning' in withNodeAgentSettings(base, { agent: { planning: 'off' } }), false)
  assert.equal('synthesize' in c, false)
  assert.equal(withNodeAgentSettings(base, { agent: { synthesize: false } }).synthesize, false)
  assert.equal('synthesize' in withNodeAgentSettings(base, { agent: { synthesize: 0 } }), false)
  // A node that thinks gets no default cap (reasoning counts against it); its own cap stays.
  const thinks = withNodeAgentSettings(base, { agent: { thinking: 'low' } })
  assert.deepEqual(thinks.limits?.perCall, {})
  const capped = withNodeAgentSettings(base, { agent: { thinking: 'low', maxOutputTokens: 900 } })
  assert.deepEqual(capped.limits?.perCall, { executor: 900, synthesizer: 900 })
})

test("a node's thinking replaces the worker's per-stage thinking; unset keeps it", () => {
  const worker = {
    ...base,
    thinking: 'medium',
    stageThinking: { planner: false, synthesizer: 'high' },
  } as IAgentConfig
  const set = withNodeAgentSettings(worker, { agent: { thinking: 'low' } })
  assert.equal(set.thinking, 'low')
  assert.equal('stageThinking' in set, false, 'no stage entry overrides the node')
  const off = withNodeAgentSettings(worker, { agent: { thinking: 'off' } })
  assert.equal(off.thinking, 'none')
  assert.equal('stageThinking' in off, false)
  const unset = withNodeAgentSettings(worker, { agent: { maxSteps: 2 } })
  assert.equal(unset.thinking, 'medium')
  assert.deepEqual(unset.stageThinking, { planner: false, synthesizer: 'high' })
})

test('invalid values are read as unset; temperature is named as not applied', () => {
  const c = withNodeAgentSettings(base, {
    agent: { maxOutputTokens: -1, maxSteps: 'many', thinking: 'extreme', temperature: 1 },
  })
  assert.equal(c.maxStepsPerTask, 8)
  assert.equal(c.thinking, undefined)
  assert.equal(c.limits?.perCall?.executor, NODE_OUTPUT_CAP)
  assert.equal('temperature' in c, false)
  assert.deepEqual(ignoredAgentSettings({ agent: { temperature: 1 } }), ['temperature'])
  assert.deepEqual(ignoredAgentSettings({ agent: { maxSteps: 2 } }), [])
})
