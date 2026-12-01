import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanApiKey, cleanModelId, DEFAULT_SETTINGS, parseSettings } from '../src/settings.ts'
import { credentialRefOf, PROVIDER_IDS, PROVIDERS } from '../src/providers.ts'

test('stored settings: anything unknown falls back to the defaults', () => {
  assert.deepEqual(parseSettings(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(parseSettings({ provider: 'evil', model: 'x' }), {
    provider: 'google',
    model: 'x',
  })
  assert.deepEqual(parseSettings({ provider: 'anthropic' }), {
    provider: 'anthropic',
    model: PROVIDERS.anthropic.defaultModel,
  })
  assert.deepEqual(parseSettings({ provider: 'openai', model: 'a b' }), {
    provider: 'openai',
    model: PROVIDERS.openai.defaultModel,
  })
})

test('the settings never carry a key', () => {
  const parsed = parseSettings({ provider: 'google', model: 'm', apiKey: 'AIza-secret' })
  assert.deepEqual(Object.keys(parsed).sort(), ['model', 'provider'])
})

test('model ids and keys are checked as typed', () => {
  assert.equal(cleanModelId('  gemini-2.5-flash '), 'gemini-2.5-flash')
  for (const v of ['', '  ', 'a b', 'a\nb', 'x'.repeat(201), 3])
    assert.equal(cleanModelId(v), undefined)
  assert.equal(cleanApiKey(' sk-abc\n'), 'sk-abc')
  for (const v of ['', 'sk abc', 'sk-é', 'x'.repeat(513), null])
    assert.equal(cleanApiKey(v), undefined)
})

test('every provider has its own vault id, a key link over https and a default model', () => {
  const refs = PROVIDER_IDS.map(credentialRefOf)
  assert.equal(new Set(refs).size, refs.length)
  for (const id of PROVIDER_IDS) {
    assert.match(PROVIDERS[id].keyUrl, /^https:\/\//)
    assert.ok(PROVIDERS[id].suggestions.includes(PROVIDERS[id].defaultModel))
  }
})
