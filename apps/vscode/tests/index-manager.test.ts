// The code index's life (`src/index/manager.ts`, `embedder.ts`). Consent is a SECURITY BOUNDARY:
// nothing of the code is sent before the person said yes to THIS embedder; off (the default),
// untrusted, a provider without embeddings, no key, declined - nothing is built, nothing sent, and
// the search answers why (the tool then falls back). Each guard with a mutation check.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import type { Embedder } from '../src/index/code-index.ts'
import { E5_MODEL } from '../src/index/device/catalog.ts'
import type { DeviceModelHost } from '../src/index/device/runtime.ts'
import {
  IndexSettingsError,
  NoEmbeddingsError,
  indexSettingsIn,
  describeSpec,
  embeddingSpecOf,
  isDeviceSpec,
  type EmbeddingSpec,
  type IndexSettings,
} from '../src/index/embedder.ts'
import { createIndexManager, statusLine, type IndexStatus } from '../src/index/manager.ts'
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
  localServer?: string
  misplaced?: string[]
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
    localServer: () => opts.localServer ?? '',
    misplaced: () => opts.misplaced ?? [],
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

// The owner's report: Provider = openai-compatible, Model = bge-m3, Base URL = Ollama's, and the
// menu said "dudkoAgent.codeIndex.provider is not a known provider". That message came only from an
// EMPTY provider read (the setting not read where it was written, and the chat without a provider):
// "empty" fell through to the chat's provider, '' , and was called unknown.
test("the owner's Ollama settings: an embedder, with or without a chat provider", () => {
  const ollama = on({
    provider: 'openai-compatible',
    model: 'bge-m3',
    baseUrl: 'http://localhost:11434/v1',
  })
  for (const chat of ['', 'anthropic', 'openai-compatible', 'google']) {
    const spec = embeddingSpecOf(agent(chat), ollama)
    assert.equal(spec.provider, 'openai-compatible')
    assert.equal(spec.modelId, 'bge-m3')
    assert.equal(spec.baseURL, 'http://localhost:11434/v1')
    assert.equal(spec.id, 'openai-compatible:bge-m3:http://localhost:11434/v1')
  }
  // A trailing slash, as Ollama's own docs write it.
  assert.equal(
    embeddingSpecOf(agent(''), { ...ollama, baseUrl: 'http://localhost:11434/v1/' }).baseURL,
    'http://localhost:11434/v1',
  )
})

test('guard: no provider read at all says so in words, not "not a known provider"', () => {
  let err: unknown
  try {
    embeddingSpecOf(agent(''), on())
  } catch (e) {
    err = e
  }
  assert.ok(err instanceof IndexSettingsError, String(err))
  assert.match(err.problem, /No embeddings provider/)
  assert.match(err.problem, /the chat has none/)
  assert.match(err.fix, /Code index → Provider/)
  assert.doesNotMatch(err.message, /not a known provider/)
  // A value that is not a provider is named, and so is whose it is.
  assert.throws(
    () => embeddingSpecOf(agent(''), on({ provider: 'ollama' })),
    (e: unknown) => e instanceof IndexSettingsError && /"ollama"/.test(e.problem),
  )
  assert.throws(
    () => embeddingSpecOf(agent('olama'), on()),
    (e: unknown) => e instanceof IndexSettingsError && /chat provider "olama"/.test(e.problem),
  )
  // A missing address or model: what to set, with Ollama's address / models.
  assert.throws(
    () =>
      embeddingSpecOf(agent('anthropic'), on({ provider: 'openai-compatible', model: 'bge-m3' })),
    (e: unknown) => e instanceof IndexSettingsError && /Base URL/.test(e.fix),
  )
})

test("the local server the chat connected is the index's address when it names none - that server only", () => {
  const server = 'http://localhost:11434/v1'
  assert.equal(
    embeddingSpecOf(agent('anthropic'), on({ provider: 'openai-compatible', model: 'bge-m3' }), {
      localServer: server,
    }).baseURL,
    server,
  )
  // Its own address wins.
  assert.equal(
    embeddingSpecOf(
      agent('anthropic'),
      on({ provider: 'openai-compatible', model: 'bge-m3', baseUrl: 'https://embed.example/v1' }),
      { localServer: server },
    ).baseURL,
    'https://embed.example/v1',
  )
  // Never another provider's address (and so never OpenAI's key to the server).
  assert.equal(
    embeddingSpecOf(agent('anthropic'), on({ provider: 'openai' }), { localServer: server })
      .baseURL,
    undefined,
  )
})

test('the status says what is wrong and what to do; settings VS Code ignores are named', async () => {
  const none = await setup({ agent: agent(''), consent: true })
  await none.manager.refresh({ ask: true })
  const st = none.manager.status()
  assert.equal(st.state, 'unavailable')
  assert.match(st.problem ?? '', /No embeddings provider/)
  assert.equal(st.action, 'settings')
  // The model still learns what it falls back on; the person's line does not carry that.
  assert.match(st.message, /falls back on find_symbol and search_text/)
  assert.doesNotMatch(statusLine(st), /find_symbol/)
  assert.equal(none.embedder.calls, 0)

  // The owner's case: the settings in the workspace's settings.json, read as empty.
  const ws = await setup({
    agent: agent(''),
    consent: true,
    misplaced: ['provider', 'model', 'baseUrl'],
  })
  await ws.manager.refresh({ ask: true })
  const w = ws.manager.status()
  assert.match(
    w.problem ?? '',
    /Ignored: code index provider, model, baseUrl set in this workspace's settings/,
  )
  assert.match(w.fix ?? '', /Move them to your User settings/)
  assert.equal(w.action, 'userSettings')
  assert.equal(ws.asked.length, 0)
  assert.equal(ws.embedder.calls, 0)

  // No key, declined: each with its own way out.
  const nokey = await setup({ key: undefined, consent: true })
  await nokey.manager.refresh({ ask: true })
  assert.equal(nokey.manager.status().action, 'keys')
  const declined = await setup({ consent: false })
  await declined.manager.refresh({ ask: true })
  assert.equal(declined.manager.status().action, 'rebuild')
  assert.equal(
    statusLine((({ problem: _, ...rest }) => rest)(declined.manager.status())).includes(
      'find_symbol',
    ),
    false,
  )
})

// The model ON THIS DEVICE (`provider: device`): the same consent is what allows its download - the
// download's own consent (the model and its exact size) is made only after it; no key; a download
// ONLY right after a fresh yes or from rebuild() - never on a refresh, even one that may ask.
const DEVICE_ID = `device:multilingual-e5-small@${E5_MODEL.revision}:135392016`

const deviceSetup = async (o: {
  consent?: boolean
  granted?: string[]
  kept?: boolean
  downloadOk?: boolean
  downloadThrows?: boolean
  /** The download said done, but the files still do not check out. */
  stillMissing?: boolean
  /** The download waits until its signal is aborted. */
  hang?: boolean
  /** The download ends (and brings the files) when this settles. */
  gate?: Promise<void>
}) => {
  const base = await tempDir('vscode-mgr-dev-')
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'a.ts'), 'export function connectDatabase() {}\n')
  const embedder = fakeEmbedder()
  const granted = new Set(o.granted ?? [])
  const asked: { who: string; device?: { model: string; size: string } }[] = []
  const downloads: unknown[] = []
  const signals: AbortSignal[] = []
  const checks: ('size' | 'full')[] = []
  const keysAsked: string[] = []
  let kept = o.kept === true
  let disposed = 0
  let removed = 0
  const device: DeviceModelHost = {
    model: E5_MODEL,
    verify: async (opts) => {
      checks.push(opts?.full ? 'full' : 'size')
      return kept
    },
    download: async (consent, signal) => {
      downloads.push(consent)
      if (signal) signals.push(signal)
      if (o.hang) {
        await new Promise((r) => signal?.addEventListener('abort', r, { once: true }))
        return false
      }
      if (o.gate) await o.gate
      if (o.downloadThrows) throw new Error('model download refused: hash')
      if (o.downloadOk === false) return false
      kept = o.stillMissing !== true
      return true
    },
    remove: async () => {
      removed += 1
      kept = false
    },
    embedder: (id) => ({ ...embedder, id, embed: embedder.embed, dispose: () => (disposed += 1) }),
  }
  const manager = createIndexManager({
    settings: () => on({ provider: 'device' }),
    agentSettings: () => agent('anthropic'),
    trusted: () => true,
    key: async (p) => {
      keysAsked.push(p)
      return undefined
    },
    source: walkSource([{ name: 'project', path: root }]),
    storageRoot: path.join(base, 'storage'),
    consent: {
      granted: (id) => granted.has(id),
      ask: async (who, id, dev) => {
        asked.push({ who, ...(dev ? { device: dev } : {}) })
        if (o.consent) granted.add(id)
        return o.consent === true
      },
    },
    device,
  })
  return {
    manager,
    embedder,
    asked,
    downloads,
    signals,
    checks,
    keysAsked,
    get disposed() {
      return disposed
    },
    get removed() {
      return removed
    },
  }
}

test('device: the spec names the model, its revision and its size; no key, no base URL', () => {
  const spec = embeddingSpecOf(
    agent('anthropic'),
    on({ provider: 'device', model: 'x', baseUrl: 'https://e.com' }),
  )
  assert.equal(spec.id, DEVICE_ID)
  assert.equal(spec.baseURL, undefined)
  assert.equal(isDeviceSpec(spec), true)
  assert.match(
    describeSpec(spec),
    /this computer \(multilingual-e5-small, 129\.1 MB downloaded once from huggingface\.co\)/,
  )
  // A consent to the same revision at another size is not this one.
  assert.notEqual(spec.id, `device:multilingual-e5-small@${E5_MODEL.revision}`)
})

test('guard (device): declined - nothing downloaded, nothing embedded', async () => {
  const s = await deviceSetup({ consent: false })
  await s.manager.refresh({ ask: true })
  assert.equal(s.asked.length, 1)
  assert.deepEqual(s.asked[0]!.device, { model: 'multilingual-e5-small', size: '129.1 MB' })
  assert.equal(s.manager.status().state, 'declined')
  assert.equal(s.downloads.length, 0)
  assert.equal(s.embedder.calls, 0)
  assert.deepEqual(s.keysAsked, [], 'no key is looked up for the device')
  await s.manager.refresh()
  assert.equal(s.downloads.length, 0)
})

test('guard (device): a fresh yes downloads, with the consent of the exact size', async () => {
  const s = await deviceSetup({ consent: true })
  await s.manager.refresh({ ask: true })
  assert.deepEqual(s.downloads, [{ model: E5_MODEL.id, bytes: 135_392_016 }])
  assert.equal(s.manager.status().state, 'ready')
  assert.ok(s.embedder.calls > 0)
  const answer = await s.manager.search('connect database', 3)
  assert.ok('hits' in answer && answer.hits[0]!.path === 'src/a.ts')
})

test('guard (device): a yes given before - files missing: no download on ANY refresh, only on rebuild', async () => {
  const s = await deviceSetup({ granted: [DEVICE_ID] })
  await s.manager.refresh()
  // The chat opened, a setting changed, trust granted: refreshes that may ask.
  await s.manager.refresh({ ask: true })
  assert.equal(s.downloads.length, 0)
  assert.equal(s.manager.status().state, 'unavailable')
  assert.match(s.manager.status().message, /not downloaded: run "Agent: Rebuild Code Index"/)
  assert.equal(s.embedder.calls, 0)
  assert.ok(!s.checks.includes('full'), 'a refresh checks sizes only')
  await s.manager.rebuild()
  assert.equal(s.downloads.length, 1)
  assert.equal(s.asked.length, 0, 'not asked twice')
  assert.equal(s.manager.status().state, 'ready')
  assert.deepEqual(
    s.checks.filter((c) => c === 'full'),
    ['full', 'full'],
    'a rebuild checks the hashes before the download and after it',
  )
})

test('guard (device): a stopped download stays stopped until rebuild', async () => {
  const s = await deviceSetup({ consent: true, downloadOk: false })
  await s.manager.refresh({ ask: true })
  assert.equal(s.downloads.length, 1)
  assert.equal(s.manager.status().state, 'unavailable')
  // The chat opened again, a new window: nothing is fetched.
  await s.manager.refresh({ ask: true })
  await s.manager.refresh()
  assert.equal(s.downloads.length, 1)
  await s.manager.rebuild()
  assert.equal(s.downloads.length, 2)
})

test('device: a refresh during the download waits for it and builds with what it brought', async () => {
  let finish!: () => void
  const s = await deviceSetup({ consent: true, gate: new Promise<void>((r) => (finish = r)) })
  const first = s.manager.rebuild()
  while (s.downloads.length === 0) await new Promise((r) => setTimeout(r, 1))
  // A setting changed, a bulk change, a key saved: a refresh while the files are still coming.
  const second = s.manager.refresh()
  await new Promise((r) => setTimeout(r, 5))
  assert.doesNotMatch(s.manager.status().message, /not downloaded/)
  finish()
  await Promise.all([first, second])
  assert.equal(s.downloads.length, 1, 'one download, not two')
  assert.equal(s.manager.status().state, 'ready')
})

test('device: a refused download or unchecked files build nothing; kept files need no download', async () => {
  const unchecked = await deviceSetup({ consent: true, stillMissing: true })
  await unchecked.manager.refresh({ ask: true })
  assert.equal(unchecked.manager.status().state, 'unavailable')
  assert.equal(unchecked.embedder.calls, 0, 'files that do not check out are never run')
  const refused = await deviceSetup({ consent: true, downloadThrows: true })
  await refused.manager.refresh({ ask: true })
  assert.equal(refused.manager.status().state, 'error')
  assert.match(refused.manager.status().message, /refused: hash/)
  assert.equal(refused.embedder.calls, 0)
  const kept = await deviceSetup({ consent: true, kept: true })
  await kept.manager.refresh({ ask: true })
  assert.equal(kept.downloads.length, 0)
  assert.equal(kept.manager.status().state, 'ready')
  kept.manager.dispose()
  assert.equal(kept.disposed, 1, 'the worker is stopped with the manager')
})

test('device: clear and dispose stop a running download; remove deletes the model and says so', async () => {
  for (const end of ['clear', 'dispose', 'remove'] as const) {
    const s = await deviceSetup({ consent: true, hang: true })
    const running = s.manager.refresh({ ask: true })
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(s.signals.length, 1)
    if (end === 'clear') await s.manager.clear()
    else if (end === 'dispose') s.manager.dispose()
    else await s.manager.removeDeviceModel()
    assert.equal(s.signals[0]!.aborted, true, end)
    await running
  }
  const s = await deviceSetup({ consent: true, kept: true })
  await s.manager.refresh({ ask: true })
  assert.equal(s.manager.status().state, 'ready')
  await s.manager.removeDeviceModel()
  assert.equal(s.removed, 1)
  assert.equal(s.disposed, 1)
  assert.equal(s.manager.status().state, 'unavailable')
  assert.match(s.manager.status().message, /removed.*falls back/)
  assert.ok('unavailable' in (await s.manager.search('x', 1)))
})

test("the workspace's settings files: the code index's User-only settings found there are named", () => {
  assert.deepEqual(
    indexSettingsIn([
      { 'files.exclude': {}, 'dudkoAgent.codeIndex.provider': 'openai-compatible' },
      undefined,
      'not an object',
      { 'dudkoAgent.codeIndex': { model: 'bge-m3' }, 'dudkoAgent.codeIndex.maxFileKb': 64 },
      { 'dudkoAgent.codeIndex.baseUrl': 'http://localhost:11434/v1' },
    ]),
    ['provider', 'model', 'baseUrl'],
  )
  // maxFileKb may be a workspace's: not named. Nothing set: nothing named.
  assert.deepEqual(indexSettingsIn([{ 'dudkoAgent.codeIndex.maxFileKb': 64 }, {}]), [])
})
