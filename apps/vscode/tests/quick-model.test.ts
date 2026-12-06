// The quick model switch under the message box (`src/quick-model.ts`): the chip names the main
// model, the menu lists each connected provider's models under its name and "All models…"; a row's
// id goes back to exactly that provider and model.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  QUICK_ALL,
  QUICK_LIMIT_EACH,
  modelDisplayName,
  quickChoiceOf,
  quickModelChip,
  quickValue,
} from '../src/quick-model.ts'

const listings = {
  anthropic: [
    { id: 'claude-a-9', label: 'Claude A 9' },
    { id: 'claude-b-9', label: 'Claude B 9' },
  ],
  'openai-compatible': [{ id: 'qwen3-coder:30b', label: 'qwen3-coder:30b' }],
} as Record<string, { id: string; label: string }[]>

test('the chip: the main model by its name; the menu by provider, then "All models…"', () => {
  const chip = quickModelChip(
    { provider: 'anthropic', model: 'claude-b-9' },
    ['anthropic', 'openai-compatible'],
    (p) => listings[p],
  )
  assert.equal(chip.label, 'Claude B 9')
  assert.equal(chip.value, 'anthropic|claude-b-9')
  assert.deepEqual(chip.options, [
    // The chosen model first in its provider's section.
    { id: 'anthropic|claude-b-9', label: 'Claude B 9', section: 'Anthropic' },
    { id: 'anthropic|claude-a-9', label: 'Claude A 9', section: 'Anthropic' },
    // A local server: the names it reports.
    {
      id: 'openai-compatible|qwen3-coder:30b',
      label: 'qwen3-coder:30b',
      section: 'OpenAI-compatible server',
    },
    { id: QUICK_ALL, label: 'All models…' },
  ])
})

test('before a listing is in: the id, never the provider; no model: "Choose a model"', () => {
  const chip = quickModelChip(
    { provider: 'openai', model: 'vendor/gpt-x' },
    ['openai'],
    () => undefined,
  )
  assert.equal(chip.label, 'gpt-x')
  assert.deepEqual(chip.options[0], {
    id: 'openai|vendor/gpt-x',
    label: 'gpt-x',
    section: 'OpenAI',
  })
  const none = quickModelChip(undefined, ['anthropic'], (p) => listings[p])
  assert.equal(none.label, 'Choose a model')
  assert.equal(none.value, undefined)
  assert.equal(none.options.at(-1)!.id, QUICK_ALL)
  assert.equal(modelDisplayName('models/gemini-x'), 'gemini-x')
})

test('at most a few models per provider; the rest under "All models…"', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `m-${i}`, label: `M ${i}` }))
  const chip = quickModelChip({ provider: 'xai', model: 'm-15' }, ['xai'], () => many)
  const rows = chip.options.filter((o) => o.section === 'xAI')
  assert.equal(rows.length, QUICK_LIMIT_EACH)
  assert.equal(rows[0]!.id, 'xai|m-15')
})

test('a row id goes back to its provider and model; anything else is no model', () => {
  for (const m of [
    { provider: 'anthropic' as const, model: 'claude-a-9' },
    { provider: 'openai-compatible' as const, model: 'qwen3-coder:30b' },
    { provider: 'openai' as const, model: 'vendor/x|y' },
  ])
    assert.deepEqual(quickChoiceOf(quickValue(m)), m)
  for (const bad of [QUICK_ALL, '', '|x', 'nope|x', 'anthropic|', 'anthropic'])
    assert.equal(quickChoiceOf(bad), undefined, bad)
})
