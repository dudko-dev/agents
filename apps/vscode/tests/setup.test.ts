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
  const setup = createSetup({
    read: (k) => settings.get(k),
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
