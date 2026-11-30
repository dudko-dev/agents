import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  DownloadRefused,
  consentHolds,
  downloadModel,
  isModelFileUrl,
  landedOnHub,
  modelKept,
  type ModelCache,
} from '../src/ondevice/download.ts'
import {
  DEFAULT_DEVICE_STT,
  DEVICE_EMBEDDING_KEY,
  DEVICE_EMBEDDING_MODEL,
  DEVICE_MODELS,
  DEVICE_MODEL_IDS,
  DEVICE_STT_MODELS,
  deviceFit,
  e5Input,
  modelBytes,
  modelCacheKeys,
  modelFileUrl,
  modelUrls,
  whisperLanguage,
  type DeviceAbility,
} from '../src/ondevice/models.ts'
import { readRequest, readResponse } from '../src/ondevice/protocol.ts'
import { resolveDeviceSemantic, semanticOffOf } from '../src/models/embeddings.ts'
import { semanticFloor } from '../src/knowledge/limits.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'

/**
 * The on-device models (`src/ondevice/`): the catalogue Settings shows before a download, the
 * download's guards (the person's yes, only the model's own Hugging Face files, where the answer
 * landed, the sizes, Stop), the worker's messages, and the settings that choose them. No model is
 * downloaded here, ever: every request goes to a fake `fetch`.
 */

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const memoryCache = () => {
  const kept = new Map<string, Response>()
  const cache: ModelCache = {
    match: async (url) => kept.get(url)?.clone(),
    put: async (url, response) => {
      kept.set(url, response)
    },
  }
  return { cache, kept }
}

/** A fake Hugging Face: every file answers `size` bytes (its listed size unless said), from `landed`. */
const hub = (
  opts: {
    landed?: (url: string) => string
    size?: (url: string, listed: number) => number
    header?: (url: string, got: number) => string | undefined
    status?: number
  } = {},
) => {
  const calls: { url: string; init: RequestInit }[] = []
  const listed = new Map<string, number>()
  for (const id of DEVICE_MODEL_IDS)
    for (const f of DEVICE_MODELS[id].files) listed.set(modelFileUrl(id, f.path), f.bytes)
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    // A small body stands for the file (the test never makes 118 MB): sized as asked.
    const n = opts.size ? opts.size(url, listed.get(url) ?? 0) : 64
    const body = new Uint8Array(n)
    const header = opts.header ? opts.header(url, n) : String(n)
    const res = new Response(body, {
      status: opts.status ?? 200,
      headers: header === undefined ? {} : { 'content-length': header },
    })
    Object.defineProperty(res, 'url', { value: opts.landed ? opts.landed(url) : url })
    return res
  }
  return { fetch, calls }
}

const yes = (id = DEVICE_EMBEDDING_MODEL) => ({ model: id, bytes: modelBytes(id) })

describe('the catalogue', () => {
  test('every model: a pinned commit on Hugging Face, its listed files and sizes, a licence', () => {
    for (const id of DEVICE_MODEL_IDS) {
      const m = DEVICE_MODELS[id]
      assert.equal(m.id, id)
      assert.match(m.revision, /^[0-9a-f]{40}$/, `${id}: a commit, never a branch`)
      assert.match(m.repo, /^[\w-]+\/[\w.-]+$/)
      assert.ok(m.files.length >= 3)
      for (const f of m.files) {
        assert.ok(Number.isInteger(f.bytes) && f.bytes > 0, f.path)
        assert.doesNotMatch(f.path, /\.\.|^\/|\\/, f.path)
      }
      assert.ok(m.license === 'MIT' || m.license === 'Apache-2.0', m.license)
      assert.match(m.licenseUrl, /^https:\/\/huggingface\.co\//)
      assert.equal(m.dtype, 'q8')
    }
    // The sizes Settings shows: the files' sum (e5 about 135 MB, Whisper base about 80, small about 252).
    assert.equal(modelBytes('multilingual-e5-small'), 135_392_016)
    assert.equal(modelBytes('whisper-base'), 79_664_191)
    assert.equal(modelBytes('whisper-small'), 251_846_613)
  })

  test('multilingual only: no English-only Whisper, the e5 model is the multilingual one', () => {
    for (const id of DEVICE_STT_MODELS) assert.doesNotMatch(DEVICE_MODELS[id].repo, /\.en$/)
    assert.match(DEVICE_MODELS[DEVICE_EMBEDDING_MODEL].repo, /multilingual/)
    assert.equal(DEFAULT_DEVICE_STT, 'whisper-base')
  })

  test('the addresses: huggingface.co, the repository, resolve at the commit, the path', () => {
    assert.equal(
      modelFileUrl('whisper-base', 'onnx/encoder_model_quantized.onnx'),
      'https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/onnx/encoder_model_quantized.onnx',
    )
    assert.equal(modelUrls('multilingual-e5-small').length, 4)
  })

  test('e5 is given its prefixes: "query: " for a search, "passage: " for what is indexed', () => {
    assert.equal(e5Input('query', 'счёт за трубы'), 'query: счёт за трубы')
    assert.equal(e5Input('document', 'Оплата ремонта'), 'passage: Оплата ремонта')
    // The worker applies them to every text it embeds.
    assert.match(
      src('ondevice/ondevice.worker.ts'),
      /req\.texts\.map\(\(t\) => e5Input\(req\.purpose, t\)\)/,
    )
  })

  test("Whisper's language from the app's: a code it knows, else it detects", () => {
    assert.equal(whisperLanguage('ru'), 'ru')
    assert.equal(whisperLanguage('pt-BR'), 'pt')
    assert.equal(whisperLanguage('sr-Latn'), 'sr')
    assert.equal(whisperLanguage('nb'), 'no')
    assert.equal(whisperLanguage('gn'), undefined)
    assert.equal(whisperLanguage('qu'), undefined)
  })

  test('the vectors are kept under their own key, with the e5 floor (its scores sit at 0.7-1.0)', () => {
    assert.equal(DEVICE_EMBEDDING_KEY, 'device|multilingual-e5-small|384')
    assert.equal(semanticFloor(DEVICE_EMBEDDING_KEY), 0.82)
  })
})

describe('whether a model fits - said before the download', () => {
  const desktop: DeviceAbility = { webAssembly: true, worker: true, caches: true, ios: false }
  test('a desktop: every model', () => {
    for (const id of DEVICE_MODEL_IDS) assert.equal(deviceFit(id, desktop), 'ok')
  })
  test('an iPhone: the warning for the small ones, Whisper small not offered', () => {
    const ios = { ...desktop, ios: true }
    assert.equal(deviceFit('multilingual-e5-small', ios), 'heavy')
    assert.equal(deviceFit('whisper-base', ios), 'heavy')
    assert.equal(deviceFit('whisper-small', ios), 'too-big')
  })
  test('2 GB of memory: the warning over 100 MB, nothing over 200 MB', () => {
    const small = { ...desktop, memoryGb: 2 }
    assert.equal(deviceFit('whisper-base', small), 'ok')
    assert.equal(deviceFit('multilingual-e5-small', small), 'heavy')
    assert.equal(deviceFit('whisper-small', small), 'too-big')
  })
  test('no WebAssembly, worker or Cache API: unsupported', () => {
    for (const k of ['webAssembly', 'worker', 'caches'] as const)
      assert.equal(deviceFit('whisper-base', { ...desktop, [k]: false }), 'unsupported')
  })
  test('Settings offers no download where it does not fit (the button is not drawn)', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /fit !== 'unsupported' &&\s*fit !== 'too-big' &&/)
    // The confirm button is the one caller of the download, with the size it showed.
    assert.equal(ui.match(/downloadDeviceModel\(/g)?.length, 1)
    assert.match(ui, /downloadDeviceModel\(\{ model: id, bytes \}\)/)
  })
})

describe('the download: the gate', () => {
  test('without the person’s yes: refused before any request', async () => {
    const { fetch, calls } = hub()
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(DEVICE_EMBEDDING_MODEL, {
        consent: undefined,
        fetch,
        cache,
        signal: new AbortController().signal,
      }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'consent',
    )
    assert.equal(calls.length, 0)
    assert.equal(kept.size, 0)
  })

  test('a yes to another size or another model is not a yes', async () => {
    const { fetch, calls } = hub()
    const { cache } = memoryCache()
    for (const consent of [
      { model: DEVICE_EMBEDDING_MODEL, bytes: modelBytes(DEVICE_EMBEDDING_MODEL) - 1 },
      { model: 'whisper-base' as const, bytes: modelBytes('whisper-base') },
      { model: 'nope' as never, bytes: 1 },
    ])
      await assert.rejects(
        downloadModel(DEVICE_EMBEDDING_MODEL, {
          consent,
          fetch,
          cache,
          signal: new AbortController().signal,
        }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'consent',
      )
    assert.equal(calls.length, 0)
    assert.equal(consentHolds('whisper-small', yes('whisper-small')), true)
    assert.equal(consentHolds('whisper-small', yes('whisper-base')), false)
  })

  test('with it: exactly the catalogue’s files, no cookie, no referrer, each kept whole', async () => {
    const { fetch, calls } = hub()
    const { cache, kept } = memoryCache()
    const seen: number[] = []
    await downloadModel('whisper-base', {
      consent: yes('whisper-base'),
      fetch,
      cache,
      signal: new AbortController().signal,
      onProgress: (loaded) => seen.push(loaded),
    })
    assert.deepEqual(
      calls.map((c) => c.url),
      modelUrls('whisper-base'),
    )
    for (const { init } of calls) {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer')
      assert.equal(init.method, 'GET')
    }
    // Kept under the addresses the runtime reads (`main`): the pinned commit's content.
    assert.deepEqual([...kept.keys()], modelCacheKeys('whisper-base'))
    assert.ok(modelCacheKeys('whisper-base').every((k) => k.includes('/resolve/main/')))
    assert.equal(await modelKept('whisper-base', cache), true)
    assert.equal(seen.at(-1), modelBytes('whisper-base'))
    // Again: everything is here - nothing requested.
    await downloadModel('whisper-base', {
      consent: yes('whisper-base'),
      fetch,
      cache,
      signal: new AbortController().signal,
    })
    assert.equal(calls.length, modelUrls('whisper-base').length)
  })
})

describe('the download: where from, how much', () => {
  test('only Hugging Face or its CDN, over https, after the redirects', () => {
    for (const ok of [
      'https://huggingface.co/x',
      'https://us.aws.cdn.hf.co/xet-bridge-us/abc',
      'https://cas-bridge.xethub.hf.co/x',
      'https://hf.co/x',
    ])
      assert.equal(landedOnHub(ok), true, ok)
    for (const no of [
      'http://huggingface.co/x',
      'https://evilhf.co/x',
      'https://hf.co.evil.example/x',
      'https://huggingface.co.evil.example/x',
      'https://user:pw@huggingface.co/x',
      'https://huggingface.co:8443/x',
      'https://cdn.jsdelivr.net/npm/x',
      'not a url',
    ])
      assert.equal(landedOnHub(no), false, no)
  })

  test('an answer that landed elsewhere is refused, and nothing is kept', async () => {
    const { fetch } = hub({ landed: () => 'https://attacker.example/model.onnx' })
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(DEVICE_EMBEDDING_MODEL, {
        consent: yes(),
        fetch,
        cache,
        signal: new AbortController().signal,
      }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'landed',
    )
    assert.equal(kept.size, 0)
  })

  test('only the catalogue’s addresses are model files', () => {
    for (const u of modelUrls('whisper-small'))
      assert.equal(isModelFileUrl('whisper-small', u), true)
    assert.equal(
      isModelFileUrl('whisper-small', modelFileUrl('whisper-small', 'onnx/../../evil')),
      false,
    )
    assert.equal(
      isModelFileUrl(
        'whisper-small',
        modelUrls('whisper-small')[0].replace(DEVICE_MODELS['whisper-small'].revision, 'main'),
      ),
      false,
    )
  })

  test('a file over its listed size is refused while it arrives - over the header too', async () => {
    for (const opts of [
      { size: (_u: string, listed: number) => listed + 1, header: () => undefined },
      { size: (_u: string, listed: number) => listed + 1 },
    ]) {
      const { fetch } = hub({
        ...opts,
        // Only the small files are made real here; the big ones would be megabytes.
        landed: (u) => u,
      })
      const { cache, kept } = memoryCache()
      await assert.rejects(
        downloadModel(DEVICE_EMBEDDING_MODEL, {
          consent: yes(),
          fetch,
          cache,
          signal: new AbortController().signal,
        }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'size',
      )
      assert.equal(kept.size, 0)
    }
  })

  test('a file shorter than its header said, an empty one, or a status other than 200: refused', async () => {
    for (const opts of [
      { header: (_u: string, got: number) => String(got + 10) },
      { size: () => 0 },
      { status: 206 },
    ]) {
      const { fetch } = hub(opts)
      const { cache, kept } = memoryCache()
      await assert.rejects(
        downloadModel(DEVICE_EMBEDDING_MODEL, {
          consent: yes(),
          fetch,
          cache,
          signal: new AbortController().signal,
        }),
        (e: unknown) => e instanceof DownloadRefused,
      )
      assert.equal(kept.size, 0)
    }
  })

  test('Stop: the file arriving is dropped, the ones that arrived whole stay', async () => {
    const ctl = new AbortController()
    let n = 0
    const { fetch } = hub()
    const stopping = async (url: string, init: RequestInit) => {
      if (++n === 3) ctl.abort()
      return fetch(url, init)
    }
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel('whisper-base', {
        consent: yes('whisper-base'),
        fetch: stopping,
        cache,
        signal: ctl.signal,
      }),
    )
    assert.deepEqual([...kept.keys()], modelCacheKeys('whisper-base').slice(0, 2))
    assert.equal(await modelKept('whisper-base', cache), false)
  })
})

describe("the worker's messages", () => {
  test('a request is read field by field; anything else is dropped', () => {
    assert.equal(
      readRequest({ rid: 1, op: 'embed', model: 'nope', texts: [], purpose: 'query' }),
      undefined,
    )
    assert.equal(
      readRequest({
        rid: 1,
        op: 'embed',
        model: DEVICE_EMBEDDING_MODEL,
        texts: [1],
        purpose: 'query',
      }),
      undefined,
    )
    assert.equal(readRequest({ rid: 1, op: 'download', model: DEVICE_EMBEDDING_MODEL }), undefined)
    assert.equal(readRequest({ rid: 1, op: 'eval', model: DEVICE_EMBEDDING_MODEL }), undefined)
    assert.deepEqual(
      readRequest({
        rid: 2,
        op: 'download',
        model: 'whisper-base',
        consent: yes('whisper-base'),
        extra: 1,
      }),
      { rid: 2, op: 'download', model: 'whisper-base', consent: yes('whisper-base') },
    )
    const samples = new Float32Array(4)
    assert.deepEqual(
      readRequest({ rid: 3, op: 'transcribe', model: 'whisper-base', samples, language: '<|en|>' }),
      {
        rid: 3,
        op: 'transcribe',
        model: 'whisper-base',
        samples,
      },
    )
  })
  test('an answer too: an unknown failure is "failed", vectors only of numbers', () => {
    assert.deepEqual(readResponse({ rid: 1, op: 'error', kind: 'boom' }), {
      rid: 1,
      op: 'error',
      kind: 'failed',
    })
    assert.deepEqual(readResponse({ rid: 1, op: 'ok', vectors: [[1, 2], ['x']] }), {
      rid: 1,
      op: 'ok',
      vectors: [[1, 2]],
    })
    assert.equal(readResponse({ op: 'ok' }), undefined)
  })
})

describe('the runtime makes no request of its own and loads nothing from a CDN', () => {
  const worker = src('ondevice/ondevice.worker.ts')
  test('local models off, its fetch answers 404 to anything, the WebAssembly is the app’s own file', () => {
    assert.match(worker, /env\.allowRemoteModels = true/)
    assert.match(worker, /env\.allowLocalModels = false/)
    assert.match(worker, /env\.useWasmCache = false/)
    assert.match(
      worker,
      /env\.fetch = \(async \(\) => new Response\(null, \{ status: 404 \}\)\) as unknown as typeof fetch/,
    )
    assert.doesNotMatch(worker, /env\.fetch = [^\n]*fetch\(/)
    assert.match(worker, /import wasmUrl from 'onnxruntime-web\/ort-wasm-simd-threaded\.wasm\?url'/)
    assert.match(worker, /wasmPaths = \{ wasm: new URL\(wasmUrl, scope\.location\.href\)\.href \}/)
    assert.match(worker, /numThreads = 1/)
    assert.match(worker, /device: 'wasm'/)
    assert.doesNotMatch(worker, /jsdelivr|unpkg|cdn\./)
  })
  test('the build swaps the WebGPU runtime for the WebAssembly one (the WebGPU file is over 25 MiB)', () => {
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    assert.match(
      vite,
      /find: \/\^onnxruntime-web\\\/webgpu\$\/,\s*replacement: fileURLToPath\(import\.meta\.resolve\('onnxruntime-web\/wasm'\)\)/,
    )
    // Lazy like the document workers: not in the app shell.
    assert.match(vite, /LAZY_WORKER_ENTRY = \/\\\/src\\\/\(tools\\\/docs\|ondevice\)\\\//)
  })
})

describe('the choice: saved at turn-on, never changed by itself', () => {
  test('the settings: provider unless the device was chosen; Whisper base unless another was', () => {
    assert.equal(DEFAULT_SETTINGS.semanticEngine, 'provider')
    assert.equal(DEFAULT_SETTINGS.sttEngine, 'provider')
    assert.equal(DEFAULT_SETTINGS.deviceSttModel, 'whisper-base')
    const read = (v: unknown) => parseSettings(JSON.stringify({ v: 4, ...(v as object) }))
    assert.equal(read({}).semanticEngine, 'provider')
    assert.equal(read({ semanticEngine: 'device' }).semanticEngine, 'device')
    assert.equal(read({ semanticEngine: 'cloud' }).semanticEngine, 'provider')
    assert.equal(read({ sttEngine: 'device' }).sttEngine, 'device')
    assert.equal(read({ deviceSttModel: 'whisper-small' }).deviceSttModel, 'whisper-small')
    assert.equal(read({ deviceSttModel: 'whisper-large' }).deviceSttModel, 'whisper-base')
    assert.deepEqual(read({ semanticOff: { reason: 'device' } }).semanticOff, { reason: 'device' })
  })

  test('on the device: on while the model is here, not known while read, OFF once it is gone - never a provider', () => {
    assert.deepEqual(resolveDeviceSemantic({ on: false, state: 'ready' }), { kind: 'off' })
    assert.deepEqual(resolveDeviceSemantic({ on: true, state: 'ready' }), { kind: 'device' })
    assert.deepEqual(resolveDeviceSemantic({ on: true, state: 'unknown' }), { kind: 'unknown' })
    assert.deepEqual(resolveDeviceSemantic({ on: true, state: 'downloading' }), { kind: 'unknown' })
    for (const state of ['missing', 'failed', 'stopped'] as const) {
      const r = resolveDeviceSemantic({ on: true, state })
      assert.deepEqual(r, { kind: 'gone', reason: 'device' })
      if (r.kind === 'gone') assert.deepEqual(semanticOffOf(r), { reason: 'device' })
    }
  })

  test('the app saves the device only from the person’s choice, and resolves it apart from the providers', () => {
    const app = src('App.tsx')
    assert.match(app, /resolveDeviceSemantic\(\{ on: semanticOn, state: deviceEmbed\.state \}\)/)
    assert.match(app, /on: semanticOn && !semanticDevice,/)
    // Only these write it: turning on, the person's pick while off, the person's switch while on.
    assert.equal(app.match(/semanticEngine: 'device'/g)?.length, 3)
  })

  test('speech to text on the device only while its model is here - never a provider instead', () => {
    const voice = src('state/use-voice.ts')
    assert.match(
      voice,
      /onDevice \? \(deviceReady \? \{ device: deviceModel \} : undefined\) : sttChoice/,
    )
  })
})
