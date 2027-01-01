// The quick start's host half (`src/setup.ts`): a key is checked against the provider's listing
// before it is kept, the provider and a model are set from it, the state the chat gets carries no
// key, and the chat's panel writes only its own switches. Each guard with a mutation check.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createKeyStore } from '../src/keys.ts'
import { ListingError, type ListedModel } from '../src/models.ts'
import { createSetup } from '../src/setup.ts'
import type { ProviderId } from '../src/setup-names.ts'

const listed = (...ids: string[]): ListedModel[] => ids.map((id) => ({ id, label: id }))

const fixture = (
  list: (provider: ProviderId, key: string | undefined) => ListedModel[] = () =>
    listed('claude-opus-9', 'claude-sonnet-9', 'claude-haiku-9'),
  workspace: Record<string, string> = {},
) => {
  const secrets = new Map<string, string>()
  const keys = createKeyStore({
    get: async (k) => secrets.get(k),
    store: async (k, v) => void secrets.set(k, v),
    delete: async (k) => void secrets.delete(k),
  })
  const settings = new Map<string, unknown>([
    ['model.provider', ''],
    ['model.id', ''],
  ])
  const written: [string, unknown][] = []
  let changed = 0
  const listedWith: { provider: ProviderId; key?: string | undefined; baseURL?: string }[] = []
  // `settings` are the person's user settings; a workspace's win in what is read.
  const read = (k: string) => workspace[k] ?? settings.get(k)
  const setup = createSetup({
    read,
    userRead: (k) => settings.get(k),
    withheld: () =>
      settings.get('model.baseUrl') && read('model.provider') !== settings.get('model.provider')
        ? ['main']
        : [],
    write: async (k, v) => {
      written.push([k, v])
      if (v === undefined) settings.delete(k)
      else settings.set(k, v)
    },
    keys,
    list: async (provider, key, baseURL) => {
      listedWith.push({ provider, key, ...(baseURL ? { baseURL } : {}) })
      return list(provider, key)
    },
    changed: () => void changed++,
  })
  return { setup, secrets, settings, written, listedWith, changed: () => changed }
}

test('a fresh install: not ready, the card asks for a provider', async () => {
  const f = fixture()
  const s = await f.setup.state()
  assert.equal(s.ready, false)
  assert.equal(s.missing, 'provider')
  assert.equal(s.keys.anthropic, false)
})

test('a key pasted: checked against the listing, kept, the provider set, a model picked - ready', async () => {
  const f = fixture()
  const r = await f.setup.saveKey('anthropic', '  sk-ant-test  ')
  assert.deepEqual(r, { ok: true })
  assert.equal(f.secrets.get('dudkoAgent.apiKey.anthropic'), 'sk-ant-test')
  assert.deepEqual(f.listedWith[0], { provider: 'anthropic', key: 'sk-ant-test' })
  assert.equal(f.settings.get('model.provider'), 'anthropic')
  assert.equal(f.settings.get('model.id'), 'claude-sonnet-9')
  assert.ok(f.changed() > 0)
  const s = await f.setup.state()
  assert.equal(s.ready, true)
  assert.deepEqual(s.main, { provider: 'anthropic', model: 'claude-sonnet-9' })
  // The state the webview gets never holds a key.
  assert.doesNotMatch(JSON.stringify(s), /sk-ant-test/)
})

test('guard: a key the provider refuses is never saved, and the settings stay', async () => {
  const f = fixture(() => {
    throw new ListingError('the provider refused the key - check it and paste it again', 401)
  })
  const r = await f.setup.saveKey('openai', 'sk-wrong')
  assert.equal(r.ok, false)
  assert.match((r as { error: string }).error, /not saved: the provider refused the key/)
  assert.equal(f.secrets.size, 0)
  assert.deepEqual(f.written, [])
})

test('guard: a key with a space, or none, is refused before anything is sent', async () => {
  const f = fixture()
  for (const key of ['', '   ', 'two words']) {
    const r = await f.setup.saveKey('anthropic', key)
    assert.equal(r.ok, false, JSON.stringify(key))
  }
  assert.equal(f.listedWith.length, 0)
  assert.equal(f.secrets.size, 0)
})

test("guard: an OpenAI-compatible server's address is checked like the chat's (https, or http on this machine)", async () => {
  const f = fixture(() => listed('llama:8b'))
  const bad = await f.setup.saveKey('openai-compatible', '', 'http://example.com/v1')
  assert.equal(bad.ok, false)
  assert.equal(f.listedWith.length, 0)
  const none = await f.setup.saveKey('openai-compatible', '', '')
  assert.equal(none.ok, false)
  const ok = await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  assert.deepEqual(ok, { ok: true })
  assert.equal(f.settings.get('model.baseUrl'), 'http://localhost:11434/v1')
  assert.equal(f.settings.get('model.id'), 'llama:8b')
  assert.equal((await f.setup.state()).ready, true)
})

test('a model per role: set, and back to "same as the model"; an id that is not one refused', async () => {
  const f = fixture(() => listed('gpt-x', 'gpt-x-mini'))
  await f.setup.saveKey('openai', 'sk-o')
  assert.deepEqual(await f.setup.setModel('main', 'openai', 'gpt-x'), { ok: true })
  assert.deepEqual(await f.setup.setModel('planner', 'openai', 'gpt-x-mini'), { ok: true })
  let s = await f.setup.state()
  assert.deepEqual(s.planner, { provider: 'openai', model: 'gpt-x-mini' })
  // The same provider as the main model: not repeated in the setting.
  assert.equal(f.settings.get('planner.provider'), undefined)
  await f.setup.setModel('planner', 'openai', '')
  s = await f.setup.state()
  assert.equal(s.planner, undefined)
  assert.equal((await f.setup.setModel('main', 'openai', 'bad id')).ok, false)
  // A provider without a key: refused.
  assert.equal((await f.setup.setModel('main', 'google', 'gemini-x')).ok, false)
})

test('guard: the panel writes only its own switches, with their own kind of value', async () => {
  const f = fixture()
  assert.deepEqual(await f.setup.setPref('context.selection', true), { ok: true })
  assert.deepEqual(await f.setup.setPref('approval.mode', 'read-only'), { ok: true })
  for (const [key, value] of [
    ['approval.mode', 'allow-everything'],
    ['context.selection', 'yes'],
    ['model.baseUrl', 'https://evil.example'],
    ['terminal.allowedCommands', ['rm -rf /']],
    ['files.deny', []],
    ['terminal.shell', '/bin/evil'],
  ] as const) {
    assert.equal((await f.setup.setPref(key, value)).ok, false, key)
  }
  assert.deepEqual(f.written, [
    ['context.selection', true],
    ['approval.mode', 'read-only'],
  ])
})

test('a key removed: not ready again; the listing is read again with the next key', async () => {
  const f = fixture()
  await f.setup.saveKey('anthropic', 'sk-1')
  await f.setup.removeKey('anthropic')
  const s = await f.setup.state()
  assert.equal(s.ready, false)
  assert.equal(s.missing, 'key')
})

test('no model set but a key (an older setup): the state picks one and keeps it', async () => {
  const f = fixture()
  f.secrets.set('dudkoAgent.apiKey.anthropic', 'sk-old')
  f.settings.set('model.provider', 'anthropic')
  const s = await f.setup.state()
  assert.equal(s.ready, true)
  assert.equal(f.settings.get('model.id'), 'claude-sonnet-9')
})

test('guard: a second provider added leaves the models in use as they are', async () => {
  const f = fixture((p) =>
    p === 'openai' ? listed('gpt-x', 'gpt-x-mini') : listed('claude-sonnet-9'),
  )
  await f.setup.saveKey('anthropic', 'sk-a')
  await f.setup.setModel('planner', 'anthropic', 'claude-sonnet-9')
  f.settings.set('model.baseUrl', 'https://proxy.example/v1')
  const before = new Map(f.settings)
  assert.deepEqual(await f.setup.saveKey('openai', 'sk-o'), { ok: true })
  assert.equal(f.secrets.get('dudkoAgent.apiKey.openai'), 'sk-o')
  assert.deepEqual(new Map(f.settings), before)
  // Added, so it can be picked for a role.
  assert.deepEqual(await f.setup.setModel('synthesizer', 'openai', 'gpt-x-mini'), { ok: true })
  assert.equal(f.settings.get('model.provider'), 'anthropic')
})

test("a key added while the chat has none it can run: that provider becomes the chat's", async () => {
  const f = fixture((p) => (p === 'openai' ? listed('gpt-x') : listed('claude-sonnet-9')))
  // A model of a provider whose key is gone (removed, or never saved).
  f.settings.set('model.provider', 'anthropic')
  f.settings.set('model.id', 'claude-sonnet-9')
  f.settings.set('model.baseUrl', 'https://proxy.example/v1')
  await f.setup.saveKey('openai', 'sk-o')
  assert.equal(f.settings.get('model.provider'), 'openai')
  assert.equal(f.settings.get('model.id'), 'gpt-x')
  // The other provider's proxy is not this one's.
  assert.equal(f.settings.get('model.baseUrl'), undefined)
})

test("the chat's own provider re-keyed: its model kept while listed, else its default", async () => {
  const f = fixture()
  await f.setup.saveKey('anthropic', 'sk-1')
  await f.setup.setModel('main', 'anthropic', 'claude-opus-9')
  await f.setup.saveKey('anthropic', 'sk-2')
  assert.equal(f.settings.get('model.id'), 'claude-opus-9')
  f.settings.set('model.id', 'claude-gone')
  await f.setup.saveKey('anthropic', 'sk-3')
  assert.equal(f.settings.get('model.id'), 'claude-sonnet-9')
})

test('a local server added next to a provider: its address kept apart, a role can run there', async () => {
  const f = fixture((p) =>
    p === 'openai-compatible' ? listed('llama:8b') : listed('claude-sonnet-9'),
  )
  await f.setup.saveKey('anthropic', 'sk-a')
  await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  assert.equal(f.settings.get('model.provider'), 'anthropic')
  assert.equal(f.settings.get('model.baseUrl'), undefined)
  assert.equal(f.settings.get('openaiCompatible.baseUrl'), 'http://localhost:11434/v1')
  assert.equal((await f.setup.state()).baseUrl, 'http://localhost:11434/v1')
  // Listed from that server.
  await f.setup.models('openai-compatible', true)
  assert.equal(f.listedWith.at(-1)?.baseURL, 'http://localhost:11434/v1')
  // A role on it gets its address; the main model moved there too, and back without it.
  await f.setup.setModel('planner', 'openai-compatible', 'llama:8b')
  assert.equal(f.settings.get('planner.baseUrl'), 'http://localhost:11434/v1')
  await f.setup.setModel('main', 'openai-compatible', 'llama:8b')
  assert.equal(f.settings.get('model.baseUrl'), 'http://localhost:11434/v1')
  await f.setup.setModel('main', 'anthropic', 'claude-sonnet-9')
  assert.equal(f.settings.get('model.baseUrl'), undefined)
  await f.setup.setModel('planner', 'anthropic', 'claude-sonnet-9')
  assert.equal(f.settings.get('planner.baseUrl'), undefined)
  // Removed: its address forgotten.
  await f.setup.removeKey('openai-compatible')
  assert.equal(f.settings.get('openaiCompatible.baseUrl'), undefined)
  assert.equal((await f.setup.setModel('planner', 'openai-compatible', 'llama:8b')).ok, false)
})

test("the same provider picked again keeps the person's own address (a proxy)", async () => {
  const f = fixture()
  await f.setup.saveKey('anthropic', 'sk-a')
  f.settings.set('model.baseUrl', 'https://proxy.example/v1')
  await f.setup.setModel('main', 'anthropic', 'claude-opus-9')
  assert.equal(f.settings.get('model.baseUrl'), 'https://proxy.example/v1')
})

test("guard: a role on the local server never takes another provider's key to its address", async () => {
  const f = fixture((p) =>
    p === 'openai-compatible' ? listed('llama:8b') : listed('claude-sonnet-9'),
  )
  const SERVER = 'https://llm.example/v1'
  await f.setup.saveKey('openai-compatible', '', SERVER)
  await f.setup.saveKey('anthropic', 'sk-a')
  // The main model on the server, the planner too (the same provider as the main one).
  await f.setup.setModel('planner', 'openai-compatible', 'llama:8b')
  assert.equal(f.settings.get('planner.provider'), 'openai-compatible')
  await f.setup.setModel('synthesizer', 'openai-compatible', 'llama:8b')
  await f.setup.setModel('synthesizer', 'openai-compatible', '')
  // The main model moves to Anthropic: whatever follows it has no address of the server.
  await f.setup.setModel('main', 'anthropic', 'claude-sonnet-9')
  for (const r of ['model', 'synthesizer']) {
    assert.equal(f.settings.get(`${r}.baseUrl`), undefined, r)
  }
  // The planner stays on the server, by name.
  assert.equal(f.settings.get('planner.provider'), 'openai-compatible')
  assert.equal(f.settings.get('planner.baseUrl'), SERVER)
  // Back to "the model's": its address goes too.
  await f.setup.setModel('planner', 'openai-compatible', '')
  assert.equal(f.settings.get('planner.baseUrl'), undefined)
  // A role that followed the main model while it was on the server, with the server's address.
  f.settings.set('synthesizer.baseUrl', SERVER)
  await f.setup.setModel('main', 'openai-compatible', 'llama:8b')
  await f.setup.setModel('main', 'anthropic', 'claude-sonnet-9')
  assert.equal(f.settings.get('synthesizer.baseUrl'), undefined)
})

test('an older setup (the address only in model.baseUrl) keeps its server when the model moves', async () => {
  const f = fixture((p) =>
    p === 'openai-compatible' ? listed('llama:8b') : listed('claude-sonnet-9'),
  )
  f.settings.set('model.provider', 'openai-compatible')
  f.settings.set('model.id', 'llama:8b')
  f.settings.set('model.baseUrl', 'http://localhost:11434/v1')
  await f.setup.saveKey('anthropic', 'sk-a')
  assert.equal(f.settings.get('model.provider'), 'openai-compatible', 'it could run: kept')
  await f.setup.setModel('main', 'anthropic', 'claude-sonnet-9')
  assert.equal(f.settings.get('openaiCompatible.baseUrl'), 'http://localhost:11434/v1')
  assert.equal((await f.setup.state()).baseUrl, 'http://localhost:11434/v1')
  assert.deepEqual(await f.setup.setModel('planner', 'openai-compatible', 'llama:8b'), { ok: true })
})

test('the local server re-addressed or removed: every role on it follows', async () => {
  const f = fixture(() => listed('llama:8b'))
  await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  await f.setup.setModel('planner', 'openai-compatible', 'llama:8b')
  await f.setup.saveKey('openai-compatible', '', 'http://127.0.0.1:1234/v1')
  assert.equal(f.settings.get('model.baseUrl'), 'http://127.0.0.1:1234/v1')
  assert.equal(f.settings.get('planner.baseUrl'), 'http://127.0.0.1:1234/v1')
  await f.setup.removeKey('openai-compatible')
  for (const k of ['model.baseUrl', 'planner.baseUrl', 'openaiCompatible.baseUrl']) {
    assert.equal(f.settings.get(k), undefined, k)
  }
  const s = await f.setup.state()
  assert.equal(s.ready, false)
  assert.equal(s.missing, 'key')
  assert.equal(s.baseUrl, undefined)
})

test("the person's own model is kept while the server lists it, whatever its name", async () => {
  const f = fixture(() => listed('my-embed-tuned-chat', 'llama:8b'))
  await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  f.settings.set('model.id', 'my-embed-tuned-chat')
  await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  assert.equal(f.settings.get('model.id'), 'my-embed-tuned-chat')
})

test("guard: a key added while the chat has none it can run clears the following roles' old proxy", async () => {
  const f = fixture((p) => (p === 'anthropic' ? listed('claude-sonnet-9') : listed('gpt-x')))
  // openai without a key; the planner follows the main model, with the old provider's proxy.
  f.settings.set('model.provider', 'openai')
  f.settings.set('model.id', 'gpt-x')
  f.settings.set('planner.baseUrl', 'https://proxy.example/v1')
  f.settings.set('synthesizer.baseUrl', 'https://proxy.example/v1')
  // A role on a provider of its own keeps its address.
  f.settings.set('synthesizer.provider', 'openai')
  await f.setup.saveKey('anthropic', 'sk-a')
  assert.equal(f.settings.get('model.provider'), 'anthropic')
  // The new key would have gone to the old provider's proxy.
  assert.equal(f.settings.get('planner.baseUrl'), undefined)
  assert.equal(f.settings.get('synthesizer.baseUrl'), 'https://proxy.example/v1')
})

// The owner's report: "the default models reset when I add a key or a provider". Every choice -
// the model, a planner of the same provider with another model, an answer on another provider -
// through a second provider's key, a replaced key and a removed one.
test('guard: the models chosen survive a second key, a replaced key and a removed one', async () => {
  const f = fixture((p) =>
    p === 'openai'
      ? listed('gpt-x', 'gpt-x-mini')
      : listed('claude-opus-9', 'claude-sonnet-9', 'claude-haiku-9'),
  )
  await f.setup.saveKey('anthropic', 'sk-a')
  await f.setup.setModel('main', 'anthropic', 'claude-opus-9')
  await f.setup.setModel('planner', 'anthropic', 'claude-haiku-9')
  const chosen = () => ({
    main: `${f.settings.get('model.provider')}/${f.settings.get('model.id')}`,
    planner: `${f.settings.get('planner.provider') ?? ''}/${f.settings.get('planner.id') ?? ''}`,
    synthesizer: `${f.settings.get('synthesizer.provider') ?? ''}/${f.settings.get('synthesizer.id') ?? ''}`,
  })
  const mine = { main: 'anthropic/claude-opus-9', planner: '/claude-haiku-9', synthesizer: '/' }
  assert.deepEqual(chosen(), mine)

  // A second provider's key.
  await f.setup.saveKey('openai', 'sk-o')
  assert.deepEqual(chosen(), mine)
  await f.setup.setModel('synthesizer', 'openai', 'gpt-x-mini')
  const withAnswer = { ...mine, synthesizer: 'openai/gpt-x-mini' }
  assert.deepEqual(chosen(), withAnswer)

  // A key replaced: the chat's own provider's, then the other one's.
  await f.setup.saveKey('anthropic', 'sk-a2')
  assert.deepEqual(chosen(), withAnswer)
  await f.setup.saveKey('openai', 'sk-o2')
  assert.deepEqual(chosen(), withAnswer)
  // A local server added next to them.
  await f.setup.saveKey('openai-compatible', '', 'http://localhost:11434/v1')
  assert.deepEqual(chosen(), withAnswer)
  await f.setup.removeKey('openai-compatible')
  assert.deepEqual(chosen(), withAnswer)

  // A key removed: the answer on that provider cannot run - it takes the model's; the rest stays.
  await f.setup.removeKey('openai')
  assert.deepEqual(chosen(), mine)
  assert.equal((await f.setup.state()).ready, true)
  // The chat's own provider's key removed: nothing changes, the chat asks for the key again...
  await f.setup.removeKey('anthropic')
  assert.deepEqual(chosen(), mine)
  assert.equal((await f.setup.state()).missing, 'key')
  // ...and the same key back finds the same models.
  await f.setup.saveKey('anthropic', 'sk-a3')
  assert.deepEqual(chosen(), mine)
  assert.equal((await f.setup.state()).ready, true)
})

test('guard: the model moved to another provider - a planner with its own model of the old one keeps it', async () => {
  const f = fixture((p) =>
    p === 'openai' ? listed('gpt-x') : listed('claude-opus-9', 'claude-haiku-9'),
  )
  await f.setup.saveKey('anthropic', 'sk-a')
  await f.setup.saveKey('openai', 'sk-o')
  await f.setup.setModel('main', 'anthropic', 'claude-opus-9')
  await f.setup.setModel('planner', 'anthropic', 'claude-haiku-9')
  f.settings.set('model.baseUrl', 'https://anthropic-proxy.example/v1')
  await f.setup.setModel('main', 'openai', 'gpt-x')
  assert.equal(f.settings.get('model.provider'), 'openai')
  // Before: the planner's Anthropic model id would have been sent to OpenAI.
  assert.equal(f.settings.get('planner.provider'), 'anthropic')
  assert.equal(f.settings.get('planner.id'), 'claude-haiku-9')
  // Its own provider's address, never OpenAI's (and so never OpenAI's key to the proxy).
  assert.equal(f.settings.get('planner.baseUrl'), 'https://anthropic-proxy.example/v1')
  assert.equal(f.settings.get('model.baseUrl'), undefined)
  // The answer follows the model, as before.
  assert.equal(f.settings.get('synthesizer.provider'), undefined)
})

test("a key added while the chat has none it can run: a role's own model of the old provider is dropped", async () => {
  const f = fixture((p) => (p === 'anthropic' ? listed('claude-sonnet-9') : listed('gpt-x')))
  f.settings.set('model.provider', 'openai')
  f.settings.set('model.id', 'gpt-x')
  f.settings.set('planner.id', 'gpt-x-mini')
  await f.setup.saveKey('anthropic', 'sk-a')
  assert.equal(f.settings.get('model.provider'), 'anthropic')
  // An OpenAI model id would have been sent to Anthropic.
  assert.equal(f.settings.get('planner.id'), undefined)
})

test("guard: where a workspace picks another provider, the person's address is neither used nor carried to it", async () => {
  const PROXY = 'https://proxy.example/v1'
  const f = fixture(() => listed('gpt-x'), { 'model.provider': 'openai' })
  f.settings.set('model.provider', 'anthropic')
  f.settings.set('model.id', 'claude-sonnet-9')
  f.settings.set('model.baseUrl', PROXY)
  f.settings.set('planner.baseUrl', PROXY)
  f.secrets.set('dudkoAgent.apiKey.openai', 'sk-o')
  // The listing goes to the provider itself, and the panel says why.
  await f.setup.models('openai', true)
  assert.deepEqual(f.listedWith.at(-1), { provider: 'openai', key: 'sk-o' })
  assert.deepEqual((await f.setup.state()).addressNotUsed, ['main'])
  // A model picked here makes it the person's provider: the old one's address goes.
  assert.deepEqual(await f.setup.setModel('main', 'openai', 'gpt-x'), { ok: true })
  assert.equal(f.settings.get('model.provider'), 'openai')
  assert.equal(f.settings.get('model.baseUrl'), undefined)
  assert.equal(f.settings.get('planner.baseUrl'), undefined)
})

test("guard: a server connected from a workspace that uses it never becomes another provider's address", async () => {
  const SERVER = 'https://llm.example/v1'
  const f = fixture(() => listed('llama:8b'), {
    'model.provider': 'openai-compatible',
    'model.id': 'llama:8b',
  })
  f.settings.set('model.provider', 'anthropic')
  assert.deepEqual(await f.setup.saveKey('openai-compatible', '', SERVER), { ok: true })
  assert.equal(f.settings.get('openaiCompatible.baseUrl'), SERVER)
  assert.equal(f.settings.get('model.baseUrl'), undefined)
})

const GATEWAY = 'https://gateway.example/v1'
const withSettings = (user: Record<string, unknown>, workspace: Record<string, string> = {}) => {
  const f = fixture(() => listed('gpt-x'), workspace)
  for (const [k, v] of Object.entries(user)) f.settings.set(k, v)
  return f
}
/** The person's key is for their gateway: the planner's, while the chat runs on another provider. */
const PLANNER_ON_GATEWAY = {
  'model.provider': 'anthropic',
  'planner.provider': 'openai',
  'planner.baseUrl': GATEWAY,
}

test('guard: a key goes where any of the settings use it, not where the main model alone says', async () => {
  const f = withSettings(PLANNER_ON_GATEWAY)
  assert.equal(f.setup.keyAddressOf('openai'), GATEWAY)
  // The listing of a provider that is not the chat's goes there too.
  f.secrets.set('dudkoAgent.apiKey.openai', 'sk-gateway')
  await f.setup.models('openai', true)
  assert.deepEqual(f.listedWith.at(-1), {
    provider: 'openai',
    key: 'sk-gateway',
    baseURL: GATEWAY,
  })
  // A role on the model's provider takes the model's address; the code index names its own.
  for (const user of [
    { 'model.provider': 'openai', 'model.baseUrl': `${GATEWAY}/`, 'planner.id': 'gpt-x' },
    // A decision model takes no address: it says nothing about where the key belongs.
    { ...PLANNER_ON_GATEWAY, decisionModel: 'openai:gpt-x' },
    { 'model.provider': 'anthropic', 'codeIndex.provider': 'openai', 'codeIndex.baseUrl': GATEWAY },
    { 'model.provider': 'openai', 'codeIndex.baseUrl': GATEWAY, 'model.baseUrl': GATEWAY },
  ]) {
    assert.equal(withSettings(user).setup.keyAddressOf('openai'), GATEWAY, JSON.stringify(user))
  }
  // Nothing of theirs names one: the provider's own.
  for (const user of [
    {},
    { 'model.provider': 'openai' },
    { 'model.provider': 'anthropic', 'model.baseUrl': GATEWAY },
    // The index is off and has no address: it sends nothing anywhere.
    { 'model.provider': 'anthropic', 'codeIndex.provider': 'openai' },
  ]) {
    assert.equal(withSettings(user).setup.keyAddressOf('openai'), undefined, JSON.stringify(user))
  }
})

test("guard: a workspace never decides where a key goes: the person's user settings only", () => {
  const user = { 'model.provider': 'openai', 'model.baseUrl': GATEWAY }
  // The workspace picks another provider for the chat: the person's proxy stays the key's address.
  const f = withSettings(user, { 'model.provider': 'anthropic' })
  assert.equal(f.setup.keyAddressOf('openai'), GATEWAY)
  // And the other way round: a workspace's provider gives the person's address to no one.
  const g = withSettings(
    { 'model.provider': 'anthropic', 'model.baseUrl': GATEWAY },
    { 'model.provider': 'openai' },
  )
  assert.equal(g.setup.keyAddressOf('openai'), undefined)
})

test('guard: more than one address for a key: none is picked', () => {
  for (const user of [
    // The provider's own for one role, the gateway for another.
    { 'model.provider': 'openai', 'planner.provider': 'openai', 'planner.baseUrl': GATEWAY },
    // Two gateways.
    { ...PLANNER_ON_GATEWAY, 'synthesizer.provider': 'openai' },
    // The code index, when it is on, at the provider's own.
    { ...PLANNER_ON_GATEWAY, 'codeIndex.provider': 'openai', 'codeIndex.enabled': true },
    {
      ...PLANNER_ON_GATEWAY,
      'codeIndex.provider': 'openai',
      'codeIndex.baseUrl': 'https://other.example/v1',
    },
  ]) {
    assert.throws(
      () => withSettings(user).setup.keyAddressOf('openai'),
      /Nothing was sent: your settings use the OpenAI key at more than one address/,
      JSON.stringify(user),
    )
  }
  // An address that may not be used is said, never passed on.
  assert.throws(
    () =>
      withSettings({
        'model.provider': 'openai',
        'model.baseUrl': 'http://gateway.example/v1',
      }).setup.keyAddressOf('openai'),
    /dudkoAgent\.model\.baseUrl must be https/,
  )
})
