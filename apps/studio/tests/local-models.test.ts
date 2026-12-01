// The in-browser mode's model choice: what is stored (never a key), what a node may name, and
// where a compatible server may be.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  credentialRef,
  DEFAULT_CHOICE,
  nodeModelId,
  parseChoice,
  parseNodeModel,
  PROVIDERS,
  serverUrlProblem,
} from '../src/local-models.ts'

test('the stored choice is checked; anything else is the default', () => {
  assert.deepEqual(parseChoice(null), DEFAULT_CHOICE)
  assert.deepEqual(parseChoice('not json'), DEFAULT_CHOICE)
  assert.deepEqual(parseChoice('{"provider":"evil","model":"x"}'), DEFAULT_CHOICE)
  assert.deepEqual(parseChoice('{"provider":"openai","model":"gpt-6-luna"}'), {
    provider: 'openai',
    model: 'gpt-6-luna',
  })
  assert.deepEqual(
    parseChoice('{"provider":"compatible","model":"llama","baseURL":"http://localhost:11434/v1"}'),
    { provider: 'compatible', model: 'llama', baseURL: 'http://localhost:11434/v1' },
  )
})

test("a provider's key has its own vault ref, never the executor's record", () => {
  const refs = PROVIDERS.map((p) => credentialRef(p.id))
  assert.equal(new Set(refs).size, refs.length)
  for (const r of refs) {
    assert.ok(r.startsWith('provider:'))
    assert.notEqual(r, 'executor-connection')
  }
})

test('a node names a cloud model as <provider>:<model>; a model id may hold slashes and colons', () => {
  assert.deepEqual(parseNodeModel(nodeModelId('openrouter', 'moonshotai/kimi-k3')), {
    provider: 'openrouter',
    model: 'moonshotai/kimi-k3',
  })
  assert.deepEqual(parseNodeModel('google:gemini:x'), { provider: 'google', model: 'gemini:x' })
  for (const bad of ['', 'gemini', ':x', 'google:', 'evil:model', 'compatible:llama']) {
    assert.equal(parseNodeModel(bad), undefined, bad)
  }
})

test('a compatible server: https anywhere, http on this machine only', () => {
  for (const ok of [
    'https://llm.example.dev/v1',
    'http://localhost:11434/v1',
    'http://127.0.0.1:8080',
  ])
    assert.equal(serverUrlProblem(ok), undefined, ok)
  for (const bad of ['http://192.168.1.5:11434', 'http://llm.example.dev', 'ftp://x', 'nope'])
    assert.ok(serverUrlProblem(bad), bad)
})
