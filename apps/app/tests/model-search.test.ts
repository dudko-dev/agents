import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  findIn,
  groupOf,
  headingAt,
  highlightsOf,
  matchesModel,
  pickerRows,
  queryWords,
  togglePin,
  withRecent,
  type PickerModel,
} from '../src/models/model-search.ts'

// The model picker's search over thousands of models: separators and case do not matter, every
// word must be somewhere (the name, the id, the provider), the match is marked where it is.

const item = (id: string, label = id, providerLabel = 'Gateway'): PickerModel => ({
  provider: 'local:gw',
  providerLabel,
  model: { id, label, tools: true },
})

test('the query: words, folded - spaces, dashes, dots, slashes and case left out', () => {
  assert.deepEqual(queryWords('  GPT-5.5  mini '), ['gpt55', 'mini'])
  assert.deepEqual(queryWords('workers-ai/@cf'), ['workersaicf'])
  assert.deepEqual(queryWords(''), [])
})

test('found where written, whatever the separators: the range in the text as written', () => {
  assert.deepEqual(findIn('Llama 3.1 8B Instruct', 'llama31'), [0, 9])
  assert.deepEqual(findIn('claude-opus-5.5', 'opus55'), [7, 15])
  assert.equal(findIn('gemini-3.5-flash', 'pro'), undefined)
  assert.deepEqual(highlightsOf('gpt-5.5-mini', ['mini', 'gpt']), [
    [0, 3],
    [8, 12],
  ])
})

test('every word must be in the name, the id or the provider', () => {
  const m = item('workers-ai/@cf/meta/llama-3.1-8b-instruct', 'Llama 3.1 8B', 'CloudFlare Gateway')
  assert.ok(matchesModel(queryWords('llama 8b'), m.model, m.providerLabel))
  assert.ok(matchesModel(queryWords('@cf meta'), m.model, m.providerLabel))
  assert.ok(matchesModel(queryWords('cloudflare llama'), m.model, m.providerLabel))
  assert.ok(!matchesModel(queryWords('llama 70b'), m.model, m.providerLabel))
})

test('groups by the vendor the id names, else the provider', () => {
  assert.equal(groupOf('anthropic/claude-opus-5.5', 'Gateway'), 'anthropic')
  assert.equal(groupOf('workers-ai/@cf/meta/llama', 'Gateway'), 'workers-ai')
  assert.equal(groupOf('gpt-5.5', 'OpenAI'), 'OpenAI')
})

test('the rows: pinned, then recent, then each group under its heading; a query narrows them', () => {
  const models = [
    item('openai/gpt-5.5'),
    item('anthropic/claude-opus-5.5'),
    item('workers-ai/@cf/meta/llama-3.1-8b-instruct'),
    item('openai/gpt-5.5-mini'),
  ]
  const pinned = [
    { provider: 'local:gw' as const, id: 'workers-ai/@cf/meta/llama-3.1-8b-instruct' },
  ]
  const recent = [{ provider: 'local:gw' as const, id: 'openai/gpt-5.5' }, ...pinned]
  const rows = pickerRows(models, { query: '', pinned, recent })
  assert.deepEqual(
    rows.map((r) => (r.kind === 'head' ? `# ${r.label}` : r.item.model.id)),
    [
      '# pinned',
      'workers-ai/@cf/meta/llama-3.1-8b-instruct',
      '# recent',
      'openai/gpt-5.5',
      '# anthropic',
      'anthropic/claude-opus-5.5',
      '# openai',
      'openai/gpt-5.5',
      'openai/gpt-5.5-mini',
      '# workers-ai',
      'workers-ai/@cf/meta/llama-3.1-8b-instruct',
    ],
  )
  const at8 = headingAt(rows, 8)
  assert.equal(at8?.kind === 'head' ? at8.label : undefined, 'openai')
  const narrowed = pickerRows(models, { query: 'gpt mini', pinned, recent })
  assert.deepEqual(
    narrowed.map((r) => (r.kind === 'head' ? `# ${r.label}` : r.item.model.id)),
    ['# openai', 'openai/gpt-5.5-mini'],
  )
})

test('3,500 models: built fast enough for every keystroke', () => {
  const vendors = ['openai', 'anthropic', 'google-ai-studio', 'workers-ai', 'mistral', 'groq']
  const models = Array.from({ length: 3500 }, (_, i) =>
    item(`${vendors[i % vendors.length]}/model-${i}-${i % 7}b`),
  )
  const started = performance.now()
  for (const q of ['m', 'mo', 'mod', 'model-12', 'model-123', 'groq 3'])
    pickerRows(models, { query: q, pinned: [], recent: [] })
  assert.ok(performance.now() - started < 1500, 'six searches of 3,500 models')
  const rows = pickerRows(models, { query: 'model-1234', pinned: [], recent: [] })
  assert.deepEqual(
    rows.filter((r) => r.kind === 'model').map((r) => (r.kind === 'model' ? r.item.model.id : '')),
    // Separators do not matter: `model-123-4b` is `model1234` too.
    ['mistral/model-1234-2b', 'workers-ai/model-123-4b'],
  )
})

test('pins toggle, recent keeps the newest first, both capped', () => {
  const a = { provider: 'openai' as const, id: 'a' }
  const b = { provider: 'openai' as const, id: 'b' }
  assert.deepEqual(togglePin([], a, 2), [a])
  assert.deepEqual(togglePin([a], a, 2), [])
  assert.deepEqual(togglePin([a, b], { provider: 'openai', id: 'c' }, 2), [
    { provider: 'openai', id: 'c' },
    a,
  ])
  assert.deepEqual(withRecent([a, b], b, 5), [b, a])
})
