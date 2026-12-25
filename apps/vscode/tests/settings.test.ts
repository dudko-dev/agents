// The stages' settings → the models, and the keys in the secret storage.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { cleanKey, createKeyStore, secretNameOf } from '../src/keys.ts'
import {
  SettingsError,
  SetupNeededError,
  buildModel,
  checkBaseUrl,
  contextWindowOf,
  ownAddresses,
  providersOf,
  resolveStages,
  type AgentSettings,
} from '../src/providers.ts'

const s = (over: Partial<AgentSettings> = {}): AgentSettings => ({
  model: { provider: 'anthropic', id: 'claude-x', baseUrl: '' },
  planner: { provider: '', id: '', baseUrl: '' },
  synthesizer: { provider: '', id: '', baseUrl: '' },
  maxIterations: 6,
  ...over,
})

test('the planner and the synthesizer inherit the executor what they leave empty', () => {
  const stages = resolveStages(s())
  assert.deepEqual(stages.planner, { provider: 'anthropic', modelId: 'claude-x' })
  assert.deepEqual(stages.synthesizer, { provider: 'anthropic', modelId: 'claude-x' })
  const mixed = resolveStages(
    s({
      planner: { provider: '', id: 'claude-big', baseUrl: '' },
      synthesizer: { provider: 'openai', id: 'gpt-x', baseUrl: '' },
    }),
  )
  assert.equal(mixed.planner.modelId, 'claude-big')
  assert.deepEqual(mixed.synthesizer, { provider: 'openai', modelId: 'gpt-x' })
  assert.deepEqual(providersOf(mixed), ['anthropic', 'openai'])
})

test('another provider needs its own model id; an OpenAI-compatible server its base URL', () => {
  assert.throws(
    () => resolveStages(s({ planner: { provider: 'google', id: '', baseUrl: '' } })),
    /dudkoAgent\.planner\.id/,
  )
  // No model, no provider: the chat's setup card (never a setting to type a model id into).
  assert.throws(
    () => resolveStages(s({ model: { provider: 'anthropic', id: ' ', baseUrl: '' } })),
    (err: Error) => err instanceof SetupNeededError && err.missing === 'model',
  )
  assert.throws(
    () => resolveStages(s({ model: { provider: '', id: '', baseUrl: '' } })),
    (err: Error) => err instanceof SetupNeededError && err.missing === 'key',
  )
  assert.throws(
    () => resolveStages(s({ model: { provider: 'nope', id: 'x', baseUrl: '' } })),
    SettingsError,
  )
  assert.throws(
    () => resolveStages(s({ model: { provider: 'openai-compatible', id: 'llama', baseUrl: '' } })),
    /dudkoAgent\.model\.baseUrl/,
  )
  const local = resolveStages(
    s({
      model: { provider: 'openai-compatible', id: 'llama', baseUrl: 'http://localhost:11434/v1/' },
    }),
  )
  assert.equal(local.executor.baseURL, 'http://localhost:11434/v1')
  // The same provider inherits the base URL too.
  assert.equal(local.planner.baseURL, 'http://localhost:11434/v1')
})

test('guard: a base URL is https, or http on this machine only, without credentials', () => {
  assert.equal(checkBaseUrl('https://openrouter.ai/api/v1', 'x'), 'https://openrouter.ai/api/v1')
  assert.equal(checkBaseUrl('http://127.0.0.1:8080/v1', 'x'), 'http://127.0.0.1:8080/v1')
  assert.equal(checkBaseUrl('http://[::1]:8080', 'x'), 'http://[::1]:8080')
  assert.equal(checkBaseUrl('  ', 'x'), undefined)
  assert.throws(
    () => checkBaseUrl('http://example.com/v1', 'dudkoAgent.model.baseUrl'),
    /https:\/\//,
  )
  assert.throws(() => checkBaseUrl('http://localhost.evil.example', 'x'), /https:\/\//)
  assert.throws(() => checkBaseUrl('https://user:pw@example.com', 'x'), /credentials/)
  assert.throws(() => checkBaseUrl('file:///etc/passwd', 'x'), /https:\/\//)
  assert.throws(() => checkBaseUrl('not a url', 'x'), /not a URL/)
})

test('every provider builds a model object (nothing is called)', () => {
  for (const provider of ['anthropic', 'openai', 'google', 'deepseek', 'xai'] as const) {
    const m = buildModel({ provider, modelId: 'm' }, 'k') as { modelId: string }
    assert.equal(m.modelId, 'm')
  }
  const c = buildModel(
    { provider: 'openai-compatible', modelId: 'llama', baseURL: 'http://localhost:1/v1' },
    undefined,
  ) as {
    modelId: string
  }
  assert.equal(c.modelId, 'llama')
})

test('keys: one secret per provider, cleaned; a key with whitespace inside is refused', async () => {
  const store = new Map<string, string>()
  const secrets = {
    get: async (k: string) => store.get(k),
    store: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
  }
  const keys = createKeyStore(secrets)
  await keys.set('openai', '  sk-abc  ')
  assert.equal(store.get(secretNameOf('openai')), 'sk-abc')
  assert.equal(await keys.get('openai'), 'sk-abc')
  assert.equal(await keys.has('anthropic'), false)
  await assert.rejects(keys.set('openai', 'two words'), /single word/)
  await assert.rejects(keys.set('evil' as never, 'k'), /unknown provider/)
  await keys.remove('openai')
  assert.equal(await keys.get('openai'), undefined)
  assert.equal(cleanKey('x'.repeat(5000)), undefined)
  assert.equal(cleanKey(undefined), undefined)
})

test('the context window: a positive number within its bounds, else the core default', () => {
  assert.equal(contextWindowOf(0), undefined)
  assert.equal(contextWindowOf(undefined), undefined)
  assert.equal(contextWindowOf('32768'), undefined)
  assert.equal(contextWindowOf(-5), undefined)
  assert.equal(contextWindowOf(Number.NaN), undefined)
  assert.equal(contextWindowOf(32768.7), 32768)
  assert.equal(contextWindowOf(100), 4096)
  assert.equal(contextWindowOf(1e9), 2_000_000)
})

test('guard: a custom address is used only with the provider the person set it for', () => {
  const PROXY = 'https://proxy.example/v1'
  const SERVER = 'http://localhost:11434/v1'
  const of = (provider: string, baseUrl = '', id = 'm') => ({ provider, id, baseUrl })
  const user = s({ model: of('anthropic', PROXY) })
  // The workspace picks another provider: its model, and no custom address.
  const other = ownAddresses(s({ model: of('openai', PROXY) }), user, SERVER)
  assert.equal(other.settings.model.id, 'm')
  assert.equal(resolveStages(other.settings).executor.baseURL, undefined)
  assert.equal(resolveStages(other.settings).planner.baseURL, undefined)
  assert.deepEqual(other.withheld, ['main'])
  // Another model of the same provider: the address stays.
  const same = ownAddresses(s({ model: of('anthropic', PROXY, 'big') }), user)
  assert.equal(same.settings.model.baseUrl, PROXY)
  assert.deepEqual(same.withheld, [])
  // A role's own address, set while it followed the model: not for another provider of its own.
  const role = ownAddresses(
    s({ model: of('anthropic', PROXY), planner: of('openai', 'https://two.example/v1') }),
    user,
  )
  assert.equal(role.settings.planner.baseUrl, '')
  assert.equal(role.settings.model.baseUrl, PROXY)
  assert.deepEqual(role.withheld, ['planner'])
  // A role the person put on a provider keeps its address when a workspace moves the model.
  const mine = { model: of('anthropic'), synthesizer: of('openai', PROXY) }
  const moved = ownAddresses(s({ ...mine, model: of('google') }), s(mine))
  assert.equal(moved.settings.synthesizer.baseUrl, PROXY)
  assert.deepEqual(moved.withheld, [])
  // The OpenAI-compatible server has an address of its own.
  const local = ownAddresses(s({ model: of('openai-compatible', PROXY) }), user, SERVER)
  assert.equal(resolveStages(local.settings).executor.baseURL, SERVER)
  assert.equal(resolveStages(local.settings).planner.baseURL, SERVER)
  const helper = ownAddresses(
    s({ model: of('anthropic', PROXY), planner: of('openai-compatible') }),
    user,
    SERVER,
  )
  assert.equal(resolveStages(helper.settings).planner.baseURL, SERVER)
  assert.deepEqual(helper.withheld, [])
})

test('guard: an untrusted workspace has no say in the providers or their models', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    capabilities: { untrustedWorkspaces: { restrictedConfigurations: string[] } }
  }
  const restricted = pkg.capabilities.untrustedWorkspaces.restrictedConfigurations
  for (const role of ['model', 'planner', 'synthesizer']) {
    for (const key of ['provider', 'id', 'baseUrl']) {
      assert.ok(restricted.includes(`dudkoAgent.${role}.${key}`), `${role}.${key}`)
    }
  }
})
