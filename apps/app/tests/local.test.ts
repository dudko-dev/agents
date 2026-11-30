import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { contextWindowOf, selectToolMode } from '@dudko.dev/agent-web'
import { prebuiltAppConfig } from '@mlc-ai/web-llm'
import { WEBLLM_MODELS, WEBLLM_VERSION } from '../src/local/catalogue-data.ts'
import {
  SHORTLIST,
  SMALL_GPU_BUFFER,
  fitOf,
  labelOf,
  licenceOf,
  localModels,
  otherRows,
  recordOf,
  shortlistRows,
  sizeText,
  type GpuInfo,
} from '../src/local/catalogue.ts'
import {
  LOCAL_CACHES,
  deleteAllLocalModels,
  deleteLocalModel,
  downloadedModels,
  filesBase,
  localStates,
} from '../src/local/cache.ts'
import { LocalGateError, guardFetch, guardedCache, namespacedCaches } from '../src/local/gate.ts'
import { probeGpu } from '../src/local/gpu.ts'
import { createLocalModel } from '../src/local/model.ts'
import { acrossPicks, providerPicks } from '../src/models/rank.ts'
import { chatProviderOf, resolveRoles } from '../src/models/roles.ts'
import { localClass, webllm } from '../src/providers/webllm.ts'
import { LOCAL_PROVIDERS, isLocalProvider } from '../src/providers/types.ts'
import { STORAGE } from '../src/storage.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { LOCAL_DOWNLOADED } from './helpers/local.ts'

/**
 * "On this device" (WebLLM): the catalogue and what is shown, the WebGPU gate, the worker's
 * download gate (nothing fetched before the person's yes, then only the model's own files), the
 * app's own cache names, and that Auto never puts a local model in a role over a cloud one.
 * Nothing here downloads a model - nothing here makes a request at all.
 */

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const GPU_F16: GpuInfo = { f16: true, maxBufferSize: 4 * 1024 ** 3 }
const GPU_F32: GpuInfo = { f16: false, maxBufferSize: 4 * 1024 ** 3 }
const PHONE: GpuInfo = { f16: true, maxBufferSize: 256 * 1024 ** 2 }

describe('the catalogue', () => {
  test('the data is the installed WebLLM’s: every chat model, its memory, window, library and source', async () => {
    const pkg = JSON.parse(
      readFileSync(
        new URL('../node_modules/@mlc-ai/web-llm/package.json', import.meta.url),
        'utf8',
      ),
    ) as { version: string }
    assert.equal(WEBLLM_VERSION, pkg.version, 'run scripts/webllm-catalogue.mjs')
    const chat = prebuiltAppConfig.model_list.filter((r) => !r.model_type)
    assert.deepEqual(
      WEBLLM_MODELS.map((r) => r.id),
      chat.map((r) => r.model_id),
    )
    for (const r of chat) {
      const ours = recordOf(r.model_id)!
      assert.equal(ours.repo, r.model, r.model_id)
      assert.equal(ours.lib, r.model_lib, r.model_id)
      assert.equal(ours.vram, Math.round(r.vram_required_MB ?? 0), r.model_id)
      assert.equal(ours.low, Boolean(r.low_resource_required), r.model_id)
      assert.equal(ours.window, r.overrides?.context_window_size ?? 4096, r.model_id)
      assert.ok(ours.download > 10_000_000, `${r.model_id}: a download size`)
      // The weights from Hugging Face, the library (WebAssembly) from GitHub - nowhere else.
      assert.match(ours.repo, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+$/)
      assert.match(
        ours.lib,
        /^https:\/\/raw\.githubusercontent\.com\/mlc-ai\/binary-mlc-llm-libs\/.+\.wasm$/,
      )
      // A build that needs the GPU's 16-bit floats says so: never offered to a GPU without them.
      if ((r.required_features ?? []).includes('shader-f16') || /q\df16/.test(r.model_id))
        assert.equal(ours.f16, true, r.model_id)
    }
    // No embedding or vision model: chat only.
    assert.ok(!WEBLLM_MODELS.some((r) => /embed|vision/i.test(r.id)))
  })

  test('the short list: six models of the catalogue, both builds, each with its licence', () => {
    assert.equal(SHORTLIST.length, 6)
    for (const p of SHORTLIST) {
      const f16 = recordOf(p.f16)
      const f32 = recordOf(p.f32)
      assert.ok(f16 && f32, p.key)
      assert.equal(f16.f16, true, p.f16)
      assert.equal(f32.f16, false, p.f32)
      // Common hardware: at most ~3.7 GB of GPU memory, a 4k window.
      assert.ok(f16.vram < 4000 && f32.vram < 6000, p.key)
      assert.match(p.licence.url, /^https:\/\//)
      assert.ok(p.licence.name.length > 2)
    }
    // Two of them run on a phone (WebLLM's low-resource models).
    assert.ok(shortlistRows(PHONE).filter((r) => r.fit === 'ok').length >= 2)
    // Qwen2.5 3B is under Qwen's research licence, not Apache: not on the short list.
    assert.ok(!SHORTLIST.some((p) => /Qwen2\.5-3B/.test(p.f16)))
    const names = SHORTLIST.map((p) => p.licence.name)
    for (const n of ['Apache-2.0', 'Gemma Terms of Use', 'Llama 3.2 Community License', 'MIT'])
      assert.ok(names.includes(n), n)
  })

  test('the build for the GPU: 16-bit with shader-f16, else 32-bit', () => {
    assert.ok(shortlistRows(GPU_F16).every((r) => r.record.f16))
    assert.ok(shortlistRows(GPU_F32).every((r) => !r.record.f16 && r.fit === 'ok'))
  })

  test('what runs here: 16-bit floats, a small GPU, the browser’s memory', () => {
    const f16 = recordOf('Qwen3-4B-q4f16_1-MLC')!
    const small = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
    const notLow = recordOf('Phi-3.5-mini-instruct-q4f16_1-MLC')!
    assert.equal(fitOf(f16, GPU_F32), 'f16')
    assert.equal(fitOf(f16, GPU_F16), 'ok')
    assert.equal(fitOf(notLow, { ...GPU_F16, maxBufferSize: SMALL_GPU_BUFFER - 1 }), 'memory')
    assert.equal(fitOf(notLow, { ...GPU_F16, maxBufferSize: SMALL_GPU_BUFFER }), 'ok')
    assert.equal(fitOf(small, PHONE), 'ok', 'a low-resource model on a small GPU')
    // At most half the memory the browser reports.
    assert.equal(fitOf(notLow, { ...GPU_F16, memoryMB: 4096 }), 'memory')
    assert.equal(fitOf(notLow, { ...GPU_F16, memoryMB: 8192 }), 'ok')
  })

  test('"Show all": the rest, what runs here first, then by memory', () => {
    const rows = otherRows(GPU_F32)
    const short = new Set(SHORTLIST.flatMap((p) => [p.f16, p.f32]))
    assert.ok(rows.every((r) => !short.has(r.record.id)))
    assert.equal(rows.length, WEBLLM_MODELS.length - short.size)
    const firstBad = rows.findIndex((r) => r.fit !== 'ok')
    assert.ok(firstBad > 0 && rows.slice(firstBad).every((r) => r.fit !== 'ok'))
    const ok = rows.slice(0, firstBad).map((r) => r.record.vram)
    assert.deepEqual(
      ok,
      [...ok].sort((a, b) => a - b),
    )
  })

  test('the listing is the models downloaded: tools through prompts, no images, the real window', () => {
    const models = localModels([...LOCAL_DOWNLOADED, 'not-a-model'])
    assert.deepEqual(
      models.map((m) => m.id),
      LOCAL_DOWNLOADED,
    )
    for (const m of models) {
      assert.equal(m.tools, true)
      assert.equal(m.vision, false)
      assert.equal(m.contextWindow, 4096)
    }
    assert.equal(labelOf('Qwen3-4B-q4f16_1-MLC'), 'Qwen3 4B')
    assert.equal(
      licenceOf(recordOf('SmolLM2-360M-Instruct-q4f16_1-MLC')!).url.startsWith(
        'https://huggingface.co/',
      ),
      true,
    )
    assert.equal(sizeText(1_807_000_000), '1.8 GB')
    assert.equal(sizeText(869_000_000), '869 MB')
  })
})

describe('the WebGPU gate (never the user agent)', () => {
  test('no navigator.gpu, no adapter, an adapter that throws', async () => {
    assert.deepEqual(await probeGpu(undefined), { kind: 'no-webgpu' })
    assert.deepEqual(await probeGpu({}), { kind: 'no-webgpu' })
    assert.deepEqual(await probeGpu({ gpu: { requestAdapter: async () => null } }), {
      kind: 'no-adapter',
    })
    assert.deepEqual(
      await probeGpu({
        gpu: {
          requestAdapter: async () => {
            throw new Error('blocked')
          },
        },
      }),
      { kind: 'no-adapter' },
    )
  })
  test('a fake adapter: shader-f16, maxBufferSize, the browser’s memory', async () => {
    const adapter = (f16: boolean) => ({
      features: new Set(f16 ? ['shader-f16'] : []),
      limits: { maxBufferSize: 2 ** 31 },
    })
    assert.deepEqual(
      await probeGpu({ gpu: { requestAdapter: async () => adapter(true) }, deviceMemory: 8 }),
      { kind: 'ok', gpu: { f16: true, maxBufferSize: 2 ** 31, memoryMB: 8192 } },
    )
    assert.deepEqual(await probeGpu({ gpu: { requestAdapter: async () => adapter(false) } }), {
      kind: 'ok',
      gpu: { f16: false, maxBufferSize: 2 ** 31 },
    })
  })
  test('the probe reads WebGPU only - no user agent anywhere in local/', () => {
    for (const f of ['gpu.ts', 'catalogue.ts', 'cache.ts', 'client.ts', 'model.ts', 'gate.ts'])
      assert.doesNotMatch(read(`local/${f}`), /userAgent|platform\b/, f)
    assert.doesNotMatch(read('ui/LocalSetup.tsx'), /userAgent/)
  })
})

describe('the download gate (the worker’s fetch)', () => {
  const record = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
  const base = filesBase(record)
  const spy = () => {
    const calls: string[] = []
    const real = async (input: RequestInfo | URL) => {
      calls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      return new Response('{}', { status: 200 })
    }
    return { calls, ...guardFetch(real) }
  }

  test('CLOSED from the start: nothing at all leaves before the yes (mutation: open by default → fails)', async () => {
    const { calls, fetch, gate } = spy()
    assert.equal(gate.open, false)
    await assert.rejects(fetch(`${base}tensor-cache.json`), LocalGateError)
    await assert.rejects(fetch(record.lib), (e: LocalGateError) => e.reason === 'closed')
    assert.deepEqual(calls, [])
  })

  test('after the yes: that model’s files and its library only, GET / HEAD, https, no credentials', async () => {
    const { calls, fetch, gate } = spy()
    gate.allow(record)
    await fetch(`${base}tensor-cache.json`)
    await fetch(new Request(`${base}params_shard_0.bin`))
    await fetch(record.lib, { method: 'HEAD' })
    assert.equal(calls.length, 3)
    const refused = [
      // Another model's files, a repository whose name begins like this one's, the library's folder.
      `${filesBase(recordOf('Qwen3-4B-q4f16_1-MLC')!)}tensor-cache.json`,
      `${record.repo}-evil/resolve/main/x.bin`,
      record.lib.replace(/[^/]+$/, 'other-webgpu.wasm'),
      'https://example.com/x',
      'https://openrouter.ai/api/v1/models',
      base.replace('https:', 'http:') + 'x',
      `https://user:pw@huggingface.co/${record.repo.slice('https://huggingface.co/'.length)}/x`,
      'not a url',
    ]
    for (const url of refused)
      await assert.rejects(fetch(url), (e: LocalGateError) => e.reason === 'refused', url)
    await assert.rejects(fetch(`${base}x`, { method: 'POST' }), LocalGateError)
    assert.equal(calls.length, 3, 'nothing refused reached the network')
  })

  test('closed again when the download is over (mutation: close does nothing → fails)', async () => {
    const { calls, fetch, gate } = spy()
    gate.allow(record)
    gate.close()
    await assert.rejects(fetch(`${base}tensor-cache.json`), LocalGateError)
    assert.deepEqual(calls, [])
  })

  test('the browser’s Cache.add goes through the gate too (mutation: the real add → fails)', async () => {
    const { calls, fetch, gate } = spy()
    const stored: string[] = []
    const cache = {
      put: async (req: Request) => void stored.push(req.url),
      add: async () => {
        throw new Error('the browser’s own add must never be called')
      },
    } as unknown as Cache
    const guarded = guardedCache(cache, fetch)
    await assert.rejects(guarded.add(`${base}params_shard_1.bin`), LocalGateError)
    assert.deepEqual(stored, [])
    gate.allow(record)
    await guarded.add(`${base}params_shard_1.bin`)
    assert.deepEqual(stored, [`${base}params_shard_1.bin`])
    assert.equal(calls.length, 1)
  })

  test('the worker: the guarded fetch is installed first, the gate opens only for a download', () => {
    const src = read('local/local.worker.ts')
    assert.match(src, /self\.fetch = guarded/)
    assert.match(src, /if \(download\) gate\.allow\(record\)/)
    assert.match(src, /finally \{\s*gate\.close\(\)/)
    // A chat's load never opens it.
    assert.match(src, /await load\(m\.id, m\.modelId, false\)/)
    assert.match(src, /download === true/)
    // Nothing is loaded as a script, nothing is evaluated.
    assert.doesNotMatch(src, /importScripts|new Function|eval\(/)
  })

  test('the page asks for a download in ONE place: the consent dialog’s button', () => {
    const ui = read('ui/LocalSetup.tsx')
    assert.equal(ui.match(/downloadModel\(/g)?.length, 1)
    // `download` (the only caller) runs from the consent's OK only.
    assert.equal(ui.match(/void download\(/g)?.length, 1)
    assert.match(ui, /data-testid="local-consent-ok"\s+onClick=\{\(\) => void download\(asked\)\}/)
    assert.match(read('local/client.ts'), /t: 'load', id, modelId, download: true/)
    // Nothing else of the app sends `download: true`.
    for (const f of ['local/model.ts', 'providers/webllm.ts'])
      assert.doesNotMatch(read(f), /download: true/, f)
  })
})

describe('the cache names (the storage namespace)', () => {
  /** A Cache Storage in memory: what `open` made is listed. */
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
    const cs = {
      store,
      open: async (name: string) => {
        if (!store.has(name)) store.set(name, new Map())
        return cacheOf(store.get(name)!)
      },
      has: async (name: string) => store.has(name),
      delete: async (name: string) => store.delete(name),
      keys: async () => [...store.keys()],
      match: async () => undefined,
    }
    return cs
  }

  test('WebLLM’s fixed names under the app’s prefix; the demo’s caches untouched', async () => {
    const real = fakeCaches()
    await real.open('webllm/model') // the demo's, on the same origin
    const { fetch } = guardFetch(async () => new Response(''))
    const view = namespacedCaches(real, STORAGE.localModels, fetch)
    await view.open('webllm/model')
    assert.ok(real.store.has(`${STORAGE.localModels}webllm/model`))
    assert.deepEqual(await view.keys(), ['webllm/model'])
    await view.delete('webllm/model')
    assert.ok(real.store.has('webllm/model'), 'the demo’s cache is still there')
    assert.equal(STORAGE.localModels, 'agent-app-local-')
    assert.ok(Object.values(LOCAL_CACHES).every((n) => n.startsWith(STORAGE.localModels)))
  })

  test('downloaded, partial, delete one, delete all - and reading never makes a cache', async () => {
    const cs = fakeCaches()
    assert.deepEqual(await downloadedModels(cs), [])
    assert.equal(cs.store.size, 0, 'has() first: open would make the cache')
    const a = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
    const b = recordOf('gemma-2-2b-it-q4f16_1-MLC')!
    const model = await cs.open(LOCAL_CACHES.model)
    const put = async (r: typeof a, shards: number, listed = shards) => {
      const json = `${filesBase(r)}tensor-cache.json`
      const records = Array.from({ length: listed }, (_, i) => ({
        dataPath: `params_shard_${i}.bin`,
      }))
      await model.put(json, new Response(JSON.stringify({ records })))
      for (let i = 0; i < shards; i++)
        await model.put(`${filesBase(r)}params_shard_${i}.bin`, new Response('x'))
    }
    await put(a, 3)
    await put(b, 1, 2)
    await (await cs.open(LOCAL_CACHES.wasm)).put(a.lib, new Response('wasm'))
    const states = await localStates(cs)
    assert.equal(states.get(a.id), 'downloaded')
    assert.equal(states.get(b.id), 'partial')
    assert.deepEqual(await downloadedModels(cs), [a.id])
    await deleteLocalModel(cs, a)
    assert.deepEqual(await downloadedModels(cs), [])
    assert.equal(cs.store.get(LOCAL_CACHES.wasm)!.size, 0, 'its library went too')
    assert.equal((await localStates(cs)).get(b.id), 'partial', 'the other model stays')
    await cs.open('agent-app-shell-x')
    await deleteAllLocalModels(cs)
    assert.deepEqual([...cs.store.keys()], ['agent-app-shell-x'])
  })

  test('"Delete everything" deletes the local models’ caches; removing the provider does too', () => {
    const wipe = read('state/wipe.ts')
    assert.match(wipe, /name\.startsWith\(STORAGE\.localModels\)/)
    assert.match(wipe, /stopWorker\(\)/)
    assert.match(read('state/use-connections.ts'), /PROVIDERS\[provider\]\.forget\?\.\(\)/)
    assert.match(read('providers/webllm.ts'), /deleteAllLocalModels\(pageCaches\(\)\)/)
  })

  test('a backup never carries model weights', () => {
    for (const f of ['backup/format.ts', 'backup/write.ts', 'backup/app-io.ts'])
      assert.doesNotMatch(read(f), /localModels|webllm|local\/cache/, f)
  })
})

describe('the model the core gets', () => {
  test('a WebLLM model to the core: prompted tools, the window it is loaded with, no images', () => {
    const m = createLocalModel('Qwen3-1.7B-q4f16_1-MLC')
    assert.equal(selectToolMode(m), 'prompted')
    assert.equal(contextWindowOf(m), 4096)
    assert.equal(contextWindowOf(createLocalModel('gemma-2-2b-it-q4f16_1-MLC-1k')), 1024)
    assert.deepEqual((m as unknown as { supportedUrls: object }).supportedUrls, {})
  })
  test('the provider: no key, chat only, nothing "unavailable to a key"', () => {
    assert.deepEqual(LOCAL_PROVIDERS, ['webllm'])
    assert.ok(isLocalProvider('webllm') && !isLocalProvider('google'))
    assert.deepEqual(webllm.fields, [])
    assert.equal(webllm.local, true)
    assert.equal(webllm.capabilities.imageGeneration, undefined)
    assert.equal(webllm.capabilities.searchGrounding, undefined)
    assert.equal(webllm.capabilities.transcription, undefined)
    assert.equal(webllm.capabilities.speech, undefined)
    assert.equal(webllm.capabilities.embeddings, undefined)
    assert.equal(webllm.isUnavailable({ statusCode: 404, body: {} } as never), false)
  })
  test('size classes from the id: Smart from 3B, Balanced from 1.6B', () => {
    assert.equal(localClass('Qwen3-4B-q4f16_1-MLC').kind, 'smart')
    assert.equal(localClass('Phi-3.5-mini-instruct-q4f16_1-MLC').kind, 'smart')
    assert.equal(localClass('Qwen3-1.7B-q4f16_1-MLC').kind, 'medium')
    assert.equal(localClass('Qwen2.5-1.5B-Instruct-q4f16_1-MLC').kind, 'cheap')
    assert.equal(localClass('SmolLM2-360M-Instruct-q4f16_1-MLC').kind, 'cheap')
  })
})

describe('roles: a local model never takes a role over a cloud one by itself', () => {
  const local = { provider: 'webllm' as const, models: localModels(LOCAL_DOWNLOADED) }
  const cloud = {
    provider: 'anthropic' as const,
    models: fixture('anthropic-models.json').pages.flatMap((p: unknown) => parseAnthropicModels(p)),
  }

  test('across providers: every role from the cloud one (mutation: no filter → a local pick)', () => {
    const picks = acrossPicks([local, cloud])!
    for (const tier of ['smart', 'medium', 'cheap'] as const)
      assert.equal(picks[tier].provider, 'anthropic', tier)
    // In either order.
    const again = acrossPicks([cloud, local])!
    assert.equal(again.cheap.provider, 'anthropic')
    // Even where the window does not decide (a cloud listing of small windows): by cost alone a
    // free local model would win Fast - the filter is what keeps it out.
    const small = {
      ...cloud,
      models: cloud.models.map((m: object) => ({ ...m, contextWindow: 4096 })),
    }
    for (const tier of ['smart', 'medium', 'cheap'] as const)
      assert.equal(acrossPicks([local, small])![tier].provider, 'anthropic', tier)
  })

  test('only "On this device" connected: it plays every role', () => {
    const picks = acrossPicks([local])!
    const own = providerPicks('webllm', local.models)!
    for (const tier of ['smart', 'medium', 'cheap'] as const) {
      assert.equal(picks[tier].provider, 'webllm')
      assert.equal(picks[tier].model.id, own[tier].model.id)
    }
    assert.equal(picks.distinct, 3)
  })

  test('the chat provider: the person’s choice, else the first cloud one, else the local one', () => {
    assert.equal(chatProviderOf(undefined, ['webllm', 'anthropic']), 'anthropic')
    assert.equal(chatProviderOf(undefined, ['webllm']), 'webllm')
    assert.equal(chatProviderOf('webllm', ['webllm', 'anthropic']), 'webllm', 'chosen')
    assert.equal(chatProviderOf('google', ['webllm', 'anthropic']), 'anthropic', 'not connected')
  })

  test('the person’s choice of a local model for a role is kept', () => {
    const { picks } = resolveRoles({
      operator: 'anthropic',
      connected: ['anthropic', 'webllm'],
      listings: [cloud, local],
      choices: { cheap: { provider: 'webllm', id: LOCAL_DOWNLOADED[0] } },
      across: true,
    })
    assert.equal(picks!.cheap.provider, 'webllm')
    assert.equal(picks!.smart.provider, 'anthropic')
  })

  test('a new cloud key does not make itself the chat’s - unless nothing was chosen; local never by connecting', () => {
    assert.match(
      read('App.tsx'),
      /if \(!operator && !PROVIDERS\[provider\]\.local\) setChatProvider\(provider\)/,
    )
  })
})
