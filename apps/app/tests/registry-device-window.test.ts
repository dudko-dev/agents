import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { voiceAndSearchNow } from '../src/capabilities/now.ts'
import { backendId, computeRegistry, type RegistryInputs } from '../src/capabilities/registry.ts'
import { DEVICE_CACHES, filesBase, markDownloaded } from '../src/device-chat/cache.ts'
import {
  AGENT_MIN_WINDOW,
  deviceChatWindow,
  recordOf,
  registryEntries,
  unprobedWindow,
  type GpuInfo,
} from '../src/device-chat/catalogue.ts'
import { DEVICE_CHAT_SHORTLIST, shortlistEntries } from '../src/device-chat/shortlist.ts'
import { registryEntriesHere } from '../src/device-chat/window.ts'

/** WebLLM's default window: what the registry said for every model before (#356's bug). */
const WEBLLM_DEFAULT = 4096
const QWEN = 'Qwen3-4B-q4f16_1-MLC'
/** A desktop GPU: 16-bit floats, large buffers, 32 GB said - every short-listed model gets 32k. */
const BIG: GpuInfo = { f16: true, maxBufferSize: 4 * 1024 ** 3, memoryMB: 32768 }

const registryWith = (extra: Partial<RegistryInputs>) =>
  computeRegistry({
    connected: [],
    listings: [],
    selected: {},
    device: { state: () => 'missing', fit: () => 'ok', built: { wasm: true, gpu: true } },
    ...extra,
  })

const deviceChat = (reg: ReturnType<typeof computeRegistry>) =>
  reg.chat.backends.filter((b) => b.provider === 'webllm')

/** A Cache Storage in memory (as `tests/device-chat.test.ts`' own). */
const fakeCaches = () => {
  const store = new Map<string, Map<string, Response>>()
  const cacheOf = (m: Map<string, Response>) =>
    ({
      keys: async () => [...m.keys()].map((u) => new Request(u)),
      match: async (r: RequestInfo) => m.get(typeof r === 'string' ? r : r.url)?.clone(),
      put: async (r: RequestInfo, res: Response) =>
        void m.set(typeof r === 'string' ? r : r.url, res),
      delete: async (r: RequestInfo) => m.delete(typeof r === 'string' ? r : r.url),
    }) as unknown as Cache
  return {
    open: async (name: string) => {
      if (!store.has(name)) store.set(name, new Map())
      return cacheOf(store.get(name)!)
    },
    has: async (name: string) => store.has(name),
    delete: async (name: string) => store.delete(name),
    keys: async () => [...store.keys()],
  }
}

/** A model downloaded whole, with the window recorded at its download. */
const downloaded = async (cs: ReturnType<typeof fakeCaches>, id: string, window: number) => {
  const r = recordOf(id)!
  const model = await cs.open(DEVICE_CACHES.model)
  await model.put(
    `${filesBase(r)}tensor-cache.json`,
    new Response(JSON.stringify({ records: [{ dataPath: 'params_shard_0.bin' }] })),
  )
  await model.put(`${filesBase(r)}params_shard_0.bin`, new Response('x'))
  await (await cs.open(DEVICE_CACHES.wasm)).put(r.lib, new Response('wasm'))
  await markDownloaded(cs, id, window)
}

describe("the registry's window of a chat model on this device is the one it runs with", () => {
  test('before setup (the static short list, no adapter asked): the 8k floor, never 4,096 (mutation: back to 4096 → fails)', () => {
    const entries = shortlistEntries({ webgpu: true })
    assert.equal(entries.length, DEVICE_CHAT_SHORTLIST.length)
    for (const e of entries) {
      assert.equal(e.window, Math.min(unprobedWindow(recordOf(e.id)!), AGENT_MIN_WINDOW), e.id)
      assert.equal(e.window, AGENT_MIN_WINDOW, e.id)
    }
    const backends = deviceChat(registryWith({ deviceChat: entries }))
    assert.equal(backends.length, entries.length)
    for (const b of backends) {
      assert.equal(b.chat?.window, AGENT_MIN_WINDOW, b.id)
      assert.equal(b.chat?.windowSource, 'device', b.id)
      assert.notEqual(b.chat?.window, WEBLLM_DEFAULT, b.id)
    }
  })

  test('set up, not downloaded: the window deviceChatWindow chooses on this GPU (mutation: the record’s 4096 → fails)', () => {
    const entries = registryEntries([], new Map(), BIG)
    for (const e of entries) {
      const chosen = deviceChatWindow(e.id, BIG)
      assert.ok('window' in chosen, e.id)
      assert.equal(e.window, chosen.window, e.id)
    }
    assert.equal(entries.find((e) => e.id === QWEN)?.window, 32768)
    // No GPU to ask: the floor, as before setup.
    assert.ok(registryEntries([]).every((e) => e.window === AGENT_MIN_WINDOW))
  })

  test('downloaded: the window recorded with the download wins over what the GPU would choose now', async () => {
    const cs = fakeCaches()
    await downloaded(cs, QWEN, 16384)
    const entries = await registryEntriesHere(cs, async () => ({ kind: 'ok', gpu: BIG }))
    const qwen = entries.find((e) => e.id === QWEN)!
    assert.equal(qwen.downloaded, true)
    assert.equal(qwen.window, 16384)
    // The others, to download, with this GPU's window.
    const other = entries.find((e) => e.id === 'Qwen3-8B-q4f16_1-MLC')!
    assert.equal(other.downloaded, false)
    assert.equal(other.window, (deviceChatWindow(other.id, BIG) as { window: number }).window)

    const reg = registryWith({ deviceChat: entries, selected: { chat: backendId('webllm', QWEN) } })
    const b = deviceChat(reg).find((x) => x.modelId === QWEN)!
    assert.deepEqual(
      { window: b.chat?.window, source: b.chat?.windowSource },
      { window: 16384, source: 'device' },
    )
    // The state of every request names it (describeState's "Chat models on this device").
    const now = voiceAndSearchNow(reg, { speechToText: true, readAloud: true, meaning: false })
    assert.match(now, /in use: webllm\/Qwen3-4B-q4f16_1-MLC[^|]*a window of 16384 tokens/)
    assert.doesNotMatch(now, /a window of 4096 tokens/)
  })

  test('a GPU that says nothing: the floor for those to download; a downloaded one keeps its record', async () => {
    const cs = fakeCaches()
    await downloaded(cs, QWEN, 32768)
    const entries = await registryEntriesHere(cs, async () => ({ kind: 'no-webgpu' }))
    assert.equal(entries.find((e) => e.id === QWEN)?.window, 32768)
    assert.ok(entries.filter((e) => !e.downloaded).every((e) => e.window === AGENT_MIN_WINDOW))
  })

  test('a downloaded model in the listing: a stored fine setting does not change its window or tool way', () => {
    const reg = registryWith({
      connected: ['webllm'],
      listings: [
        {
          provider: 'webllm',
          models: [{ id: QWEN, label: 'Qwen3 4B', contextWindow: 16384, tools: false }],
        },
      ],
      overrides: () => ({ window: WEBLLM_DEFAULT, tools: 'native' }),
    })
    const b = deviceChat(reg).find((x) => x.modelId === QWEN)!
    assert.deepEqual(b.chat && { w: b.chat.window, s: b.chat.windowSource, t: b.chat.tools }, {
      w: 16384,
      s: 'device',
      t: 'prompted',
    })
  })
})
