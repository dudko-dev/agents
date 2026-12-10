// The thinking levels a chat offers (src/thinking.ts): pure helpers the controllers share.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createThinkingChoice,
  initialThinkingOf,
  isThinkingChoice,
  sameThinkingLevels,
  THINKING_CHOICES,
  thinkingLevelsOf,
  thinkingRunLevelOf,
} from '../dist/index.js'

test('thinking: the levels, in menu order; all by default', () => {
  assert.deepEqual([...THINKING_CHOICES], ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.ok(Object.isFrozen(THINKING_CHOICES))
  assert.equal(isThinkingChoice('high'), true)
  for (const v of ['none', 'minimal', 'MAX', '', null, 1, {}])
    assert.equal(isThinkingChoice(v), false)
})

test('thinking: thinkingLevelsOf keeps the known levels, once, in menu order; none left = all', () => {
  assert.deepEqual(thinkingLevelsOf(), [...THINKING_CHOICES])
  assert.deepEqual(thinkingLevelsOf(['high', 'auto', 'high', 'bogus']), ['auto', 'high'])
  assert.deepEqual(thinkingLevelsOf(['bogus']), [...THINKING_CHOICES])
  assert.deepEqual(thinkingLevelsOf([]), [...THINKING_CHOICES])
})

test('thinking: the initial level - the host’s when offered, else auto, else the first offered', () => {
  assert.equal(initialThinkingOf(undefined, [...THINKING_CHOICES]), 'auto')
  assert.equal(initialThinkingOf('low', [...THINKING_CHOICES]), 'low')
  assert.equal(initialThinkingOf('low', ['auto', 'high']), 'auto')
  assert.equal(initialThinkingOf('low', ['off', 'high']), 'off')
  assert.equal(initialThinkingOf(undefined, ['medium', 'high']), 'medium')
})

test('thinking: what a run is given - auto nothing, off the core’s none, the rest as they are', () => {
  assert.equal(thinkingRunLevelOf('auto'), undefined)
  assert.equal(thinkingRunLevelOf('off'), 'none')
  assert.equal(thinkingRunLevelOf('low'), 'low')
  assert.equal(thinkingRunLevelOf('medium'), 'medium')
  assert.equal(thinkingRunLevelOf('high'), 'high')
  assert.equal(thinkingRunLevelOf('xhigh'), 'xhigh')
  assert.equal(thinkingRunLevelOf('max'), 'max')
})

test('thinking: guard - createThinkingChoice refuses a level not offered and tells only a change', () => {
  let told = 0
  const t = createThinkingChoice({ thinking: 'high', thinkingLevels: ['auto', 'high'] }, () => {
    told += 1
  })
  assert.deepEqual([t.current, t.levels, t.runLevel()], ['high', ['auto', 'high'], 'high'])
  assert.equal(t.set('low'), false, 'not offered')
  assert.equal(t.set('none'), false, 'not a choice (the core’s word)')
  assert.equal(t.set('high'), true)
  assert.equal(told, 0, 'the same level is no change')
  assert.equal(t.set('auto'), true)
  assert.deepEqual([t.current, t.runLevel(), told], ['auto', undefined, 1])
  // New levels: the current kept while offered; told once for the new list.
  t.offer({ thinkingLevels: ['auto', 'off'] })
  assert.deepEqual([t.current, t.levels, told], ['auto', ['auto', 'off'], 2])
  t.offer({ thinkingLevels: ['auto', 'off'] })
  assert.equal(told, 2, 'the same list is no change')
  // The current one no longer offered: the start rule again.
  t.set('off')
  t.offer({ thinkingLevels: ['low', 'high'] })
  assert.deepEqual([t.current, t.levels], ['low', ['low', 'high']])
})

test('thinking: sameThinkingLevels - compared after the menu rule (order, unknown entries, none = all)', () => {
  assert.equal(sameThinkingLevels(['high', 'auto'], ['auto', 'high']), true)
  assert.equal(sameThinkingLevels(undefined, [...THINKING_CHOICES]), true)
  assert.equal(sameThinkingLevels(undefined, []), true)
  assert.equal(sameThinkingLevels(['auto', 'nope'], ['auto']), true)
  assert.equal(sameThinkingLevels(['auto', 'low'], ['auto', 'high']), false)
  assert.equal(sameThinkingLevels(['auto'], undefined), false)
})
