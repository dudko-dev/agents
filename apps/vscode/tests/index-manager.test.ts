// The code index's life (`src/index/manager.ts`, `embedder.ts`). Consent is a SECURITY BOUNDARY:
// nothing of the code is sent before the person said yes to THIS embedder; off (the default),
// untrusted, a provider without embeddings, no key, declined - nothing is built, nothing sent, and
// the search answers why (the tool then falls back). Each guard with a mutation check.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import type { Embedder } from '../src/index/code-index.ts'
import {
  NoEmbeddingsError,
  embeddingSpecOf,
  type EmbeddingSpec,
  type IndexSettings,
} from '../src/index/embedder.ts'
import { createIndexManager, type IndexStatus } from '../src/index/manager.ts'
import { SettingsError, type AgentSettings } from '../src/providers.ts'
import { tempDir } from './helpers/fs-host.ts'
import { fakeEmbedder, walkSource } from './helpers/index-fakes.ts'

const agent = (provider = 'openai', baseUrl = ''): AgentSettings => ({
  model: { provider, id: 'm', baseUrl },
  planner: { provider: '', id: '', baseUrl: '' },
  synthesizer: { provider: '', id: '', baseUrl: '' },
  maxIterations: 6,
})
const on = (o: Partial<IndexSettings> = {}): IndexSettings => ({
  enabled: true,
  provider: '',
  model: '',
  baseUrl: '',
  maxFileKb: 256,
  ...o,
})

const setup = async (opts: {
  settings?: IndexSettings
  agent?: AgentSettings
  trusted?: boolean
  key?: string | undefined
  consent?: boolean
  granted?: string[]
}) => {
  const base = await tempDir('vscode-mgr-')
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(
    path.join(root, 'src', 'a.ts'),
    'export function connectDatabase() { return 1 }\n',
  )
  const embedder = fakeEmbedder()
  const made: EmbeddingSpec[] = []
  const asked: string[] = []
  const granted = new Set(opts.granted ?? [])
  const statuses: IndexStatus[] = []
  const manager = createIndexManager({
    settings: () => opts.settings ?? on(),
    agentSettings: () => opts.agent ?? agent(),
    trusted: () => opts.trusted ?? true,
    key: async () => ('key' in opts ? opts.key : 'sk-test'),
    source: walkSource([{ name: 'project', path: root }]),
    storageRoot: path.join(base, 'storage'),
    consent: {
      granted: (id) => granted.has(id),
      ask: async (who, id) => {
        asked.push(who)
        if (opts.consent) granted.add(id)
        return opts.consent === true
      },
    },
    embedderFor: (spec): Embedder => {
      made.push(spec)
      return { ...embedder, id: spec.id, embed: embedder.embed }
    },
    onStatus: (s) => statuses.push(s),
  })
  return { manager, embedder, made, asked, statuses }
}

test('guard: off by default - nothing built or sent, the search says why', async () => {
  const s = await setup({ settings: on({ enabled: false }), consent: true })
  await s.manager.refresh({ ask: true })
  assert.equal(s.manager.status().state, 'off')
  assert.equal(s.asked.length, 0)
  assert.equal(s.embedder.calls, 0)
  const answer = await s.manager.search('x', 5)
  assert.ok('unavailable' in answer && /off/.test(answer.unavailable))
})

test('guard: an untrusted workspace builds nothing', async () => {
  const s = await setup({ trusted: false, consent: true })
  await s.manager.refresh({ ask: true })
  assert.equal(s.manager.status().state, 'untrusted')
  assert.equal(s.embedder.calls, 0)
  assert.equal(s.asked.length, 0)
})

test('guard: consent - asked once, declined: nothing sent; refresh does not ask again', async () => {
  const s = await setup({ consent: false })
  await s.manager.refresh({ ask: true })
  assert.equal(s.asked.length, 1)
  assert.match(s.asked[0]!, /OpenAI \(text-embedding-3-small\)/)
  assert.equal(s.manager.status().state, 'declined')
  assert.equal(s.embedder.calls, 0)
  assert.equal(s.made.length, 0)
  await s.manager.refresh()
  assert.equal(s.asked.length, 1)
  assert.equal(s.embedder.calls, 0)
})

test('consent given: built, searched; a consent for another model is not this one', async () => {
  const s = await setup({ consent: true })
  await s.manager.refresh({ ask: true })
  assert.equal(s.manager.status().state, 'ready')
  assert.equal(s.manager.status().files, 1)
  const answer = await s.manager.search('connect database', 3)
  assert.ok('hits' in answer && answer.hits[0]!.path === 'src/a.ts')
  // Granted for another embedder only: still asked.
  const t = await setup({ granted: ['openai:other-model:'], consent: false })
  await t.manager.refresh({ ask: true })
  assert.equal(t.asked.length, 1)
  assert.equal(t.embedder.calls, 0)
})

test('a provider without embeddings says so; no key says so; nothing sent', async () => {
  const s = await setup({ agent: agent('anthropic'), consent: true })
  await s.manager.refresh({ ask: true })
  assert.equal(s.manager.status().state, 'unavailable')
  assert.match(s.manager.status().message, /Anthropic has no embeddings model/)
  const answer = await s.manager.search('x', 1)
  assert.ok(
    'unavailable' in answer && /falls back on find_symbol and search_text/.test(answer.unavailable),
  )
  const k = await setup({ key: undefined, consent: true })
  await k.manager.refresh({ ask: true })
  assert.match(k.manager.status().message, /No API key/)
  assert.equal(k.asked.length, 0)
  assert.equal(s.embedder.calls + k.embedder.calls, 0)
})

test('clear: forgotten, the search unavailable until rebuilt', async () => {
  const s = await setup({ consent: true })
  await s.manager.refresh({ ask: true })
  await s.manager.clear()
  assert.equal(s.manager.status().files, 0)
  assert.ok('unavailable' in (await s.manager.search('x', 1)))
  await s.manager.rebuild()
  assert.equal(s.manager.status().state, 'ready')
  assert.ok(s.statuses.some((x) => x.state === 'building'))
})

test('the embeddings spec: defaults, the chat provider inherited, base URLs checked', () => {
  assert.equal(embeddingSpecOf(agent('openai'), on()).id, 'openai:text-embedding-3-small:')
  assert.equal(embeddingSpecOf(agent('google'), on()).modelId, 'gemini-embedding-001')
  assert.equal(
    embeddingSpecOf(agent('anthropic'), on({ provider: 'openai', model: 'text-embedding-3-large' }))
      .modelId,
    'text-embedding-3-large',
  )
  assert.throws(() => embeddingSpecOf(agent('xai'), on()), NoEmbeddingsError)
  assert.throws(() => embeddingSpecOf(agent('deepseek'), on()), NoEmbeddingsError)
  // A local server: its base URL (the chat's when it is the same provider) and a model named.
  const local = agent('openai-compatible', 'http://localhost:11434/v1')
  assert.throws(() => embeddingSpecOf(local, on()), SettingsError)
  assert.equal(
    embeddingSpecOf(local, on({ model: 'nomic-embed-text' })).baseURL,
    'http://localhost:11434/v1',
  )
  // The key never goes to a plain-http host that is not this machine.
  assert.throws(
    () => embeddingSpecOf(agent('openai'), on({ baseUrl: 'http://evil.example.com/v1' })),
    SettingsError,
  )
  // The chat's base URL is not taken for ANOTHER provider.
  assert.equal(
    embeddingSpecOf(agent('google', 'https://proxy.example.com'), on({ provider: 'openai' }))
      .baseURL,
    undefined,
  )
})
