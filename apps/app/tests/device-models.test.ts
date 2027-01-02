import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, mock, test } from 'node:test'
import {
  DownloadRefused,
  clearOtherRevisions,
  consentHolds,
  downloadModel,
  isModelFileUrl,
  landedOnHub,
  modelKept,
  type ModelCache,
} from '../src/device-models/download.ts'
import {
  RuntimeFileRefused,
  assetsOnlyFetch,
  catalogueFileOf,
  ownWebgpuWasm,
  runtimeFetch,
} from '../src/device-models/gate.ts'
import {
  DEFAULT_DEVICE_STT,
  DEVICE_EMBEDDING_KEY,
  DEVICE_EMBEDDING_MODEL,
  DEVICE_MODELS,
  DEVICE_MODEL_IDS,
  DEVICE_STT_MODELS,
  E5_WINDOW,
  MB,
  RUNTIME_BYTES,
  SIMD_PROBE,
  WEBGPU_RUNTIME_BYTES,
  WEBGPU_WASM,
  deviceEmbeddingKey,
  cannotRunHere,
  deviceFit,
  e5Input,
  fitTogether,
  modelBytes,
  modelFileUrl,
  modelPrefix,
  modelUrls,
  runtimeBytesOf,
  transcribeBoundMs,
  whisperLanguage,
  type DeviceAbility,
  type DeviceModel,
} from '../src/device-models/models.ts'
import { Sha256, sha256Hex } from '../src/device-models/sha256.ts'
import { readRequest, readResponse } from '../src/device-models/protocol.ts'
import {
  DeviceModelError,
  IDLE_MS,
  checkDeviceModel,
  deviceModelStatus,
  downloadDeviceModel,
  embedOnDevice,
  probeWebgpu,
  resetDeviceModelsForTests,
  runningJobsForTests,
  transcribeOnDevice,
} from '../src/device-models/client.ts'
import {
  deviceEmbedder,
  deviceTranscriptionModel,
  meanVector,
  splitForWindow,
  transcribeOnDeviceWith,
} from '../src/device-models/adapters.ts'
import { resolveDeviceSemantic, semanticOffOf } from '../src/models/embeddings.ts'
import { semanticFloor } from '../src/knowledge/limits.ts'
import { EmbedError } from '../src/knowledge/progress.ts'
import { embeddingTokens } from '../src/knowledge/tokens.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { toUserError } from '../src/providers/user-error.ts'
import { VoiceInputError } from '../src/providers/voice-error.ts'
import { createTranslator, formatBytes } from '../src/i18n/format.ts'
import { en } from '../src/i18n/en.ts'
import { gpuModelAmong, installList, runtimeFilesOf } from '../src/pwa/sw-core.ts'
import { gzipSync } from 'node:zlib'

/**
 * The on-device models (`src/device-models/`): the catalogue Settings shows before a download, the
 * download's guards (the person's yes, only the model's own Hugging Face files, where the answer
 * landed, exactly the listed bytes with the pinned hash, Stop), the runtime's fetch gates, the
 * page's workers (Stop, the bound, idle, one model at a time), the adapters, and the settings
 * that choose them. No model is downloaded here, ever: every request goes to a fake `fetch`, and
 * the download's guards run on a FIXTURE catalogue entry (`fixture()`) - the real one's hashes
 * belong to files of 76-240 MB.
 */

const SRC = new URL('../src/', import.meta.url).pathname
const src = (p: string) => readFileSync(join(SRC, p), 'utf8')
const allSources = (dir = SRC): { path: string; text: string }[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory()
      ? allSources(path)
      : /\.tsx?$/.test(name)
        ? [{ path: path.slice(SRC.length), text: readFileSync(path, 'utf8') }]
        : []
  })

const memoryCache = (entries: [string, Response][] = []) => {
  const kept = new Map<string, Response>(entries)
  const cache: ModelCache = {
    match: async (url) => kept.get(url)?.clone(),
    put: async (url, response) => {
      // As the Cache API does: the whole body is read before the entry exists.
      const body = await response.arrayBuffer()
      kept.set(url, new Response(body, { headers: response.headers }))
    },
    keys: async () => [...kept.keys()],
    delete: async (url) => kept.delete(url),
  }
  return { cache, kept }
}

/** A catalogue entry of small files the test makes (their real hashes), for the guards. */
const fixture = (over: Partial<DeviceModel> = {}) => {
  const bodies = new Map<string, Uint8Array>([
    ['config.json', new TextEncoder().encode('{"model_type":"bert"}')],
    ['tokenizer.json', new Uint8Array(randomBytes(3_000))],
    ['onnx/model_quantized.onnx', new Uint8Array(randomBytes(70_000))],
  ])
  const model: DeviceModel = {
    id: 'multilingual-e5-small',
    kind: 'embeddings',
    label: 'tiny',
    repo: 'test-owner/tiny-model',
    revision: 'a'.repeat(40),
    license: 'MIT',
    licenseUrl: 'https://huggingface.co/test-owner/tiny-model',
    files: [...bodies].map(([path, b]) => ({
      path,
      bytes: b.byteLength,
      sha256: createHash('sha256').update(b).digest('hex'),
    })),
    dtype: 'q8',
    device: 'wasm',
    ...over,
  }
  const byUrl = new Map<string, Uint8Array>()
  for (const [path, b] of bodies) byUrl.set(modelFileUrl(model, path), b)
  return { model, bodies, byUrl }
}

/** A fake Hugging Face over a fixture: every file answered with its bytes unless told otherwise. */
const hub = (
  byUrl: Map<string, Uint8Array>,
  opts: {
    landed?: (url: string) => string
    body?: (url: string, real: Uint8Array) => Uint8Array
    header?: (url: string, real: Uint8Array) => string | undefined
    status?: number
    chunk?: number
  } = {},
) => {
  const calls: { url: string; init: RequestInit }[] = []
  let streamed = 0
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    const real = byUrl.get(url) ?? new Uint8Array(0)
    const body = opts.body ? opts.body(url, real) : real
    const size = opts.chunk ?? 4_096
    let at = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (at >= body.byteLength) return c.close()
        const part = body.subarray(at, at + size)
        at += part.byteLength
        streamed += part.byteLength
        c.enqueue(part)
      },
    })
    const header = opts.header ? opts.header(url, real) : String(body.byteLength)
    const res = new Response(stream, {
      status: opts.status ?? 200,
      headers: header === undefined ? {} : { 'content-length': header },
    })
    Object.defineProperty(res, 'url', { value: opts.landed ? opts.landed(url) : url })
    return res
  }
  return { fetch, calls, streamed: () => streamed }
}

const yesTo = (m: DeviceModel) => ({ model: m.id, bytes: modelBytes(m) })
const never = new AbortController().signal

describe('the catalogue', () => {
  test('every model: a pinned commit on Hugging Face, its listed files with size and SHA-256, a licence', () => {
    for (const id of DEVICE_MODEL_IDS) {
      const m = DEVICE_MODELS[id]
      assert.equal(m.id, id)
      assert.match(m.revision, /^[0-9a-f]{40}$/, `${id}: a commit, never a branch`)
      assert.match(m.repo, /^[\w-]+\/[\w.-]+$/)
      assert.ok(m.files.length >= 3)
      for (const f of m.files) {
        assert.ok(Number.isInteger(f.bytes) && f.bytes > 0, f.path)
        assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path)
        // Every address of the catalogue is one the download takes.
        assert.equal(isModelFileUrl(m, modelFileUrl(m, f.path)), true, f.path)
      }
      if (m.kind === 'image' && !m.painter) {
        // Janus-Pro: the weights under the DeepSeek Model License (its code is MIT), linked to
        // the licence's own text in DeepSeek's repository - the card names no file of its own.
        assert.equal(m.license, 'DeepSeek Model License')
        assert.equal(m.licenseUrl, 'https://github.com/deepseek-ai/Janus/blob/main/LICENSE-MODEL')
      } else if (m.license === 'OpenRAIL-M') {
        // Use-based restrictions (its Attachment A): said in the consent before the yes.
        assert.equal(m.useRestrictions, true, id)
        assert.match(m.licenseUrl, /^https:\/\/huggingface\.co\/.+\/LICENSE$/)
      } else if (m.license === 'CC-BY-4.0') {
        // Attribution: the licence's condition, said on the row, in the consent, on the terms.
        assert.match(m.attribution ?? '', /CC-BY-4\.0/)
        assert.match(m.licenseUrl, /^https:\/\/huggingface\.co\//)
      } else if (m.license === 'OpenMDW-1.1') {
        // Nemotron 3.5 ASR: the Linux Foundation's permissive model licence, linked to its text.
        assert.equal(m.licenseUrl, 'https://openmdw.ai/license/1-1/')
      } else {
        assert.ok(m.license === 'MIT' || m.license === 'Apache-2.0', m.license)
        assert.match(m.licenseUrl, /^https:\/\/huggingface\.co\//)
      }
      // The small ones on WebAssembly at 8 bits; the ones for the graphics chip at 4 bits (32-bit
      // math: any WebGPU adapter, no `shader-f16`) - and their files are the `_q4` ones; a model
      // of parts names each part's (Janus: the prompt's embeddings at 8 bits, run on the CPU).
      if (typeof m.dtype === 'object') {
        for (const f of m.files.filter((f) => f.path.endsWith('.onnx'))) {
          const part = f.path.replace(/^onnx\//, '').replace(/(_q4f16|_q4|_quantized)?\.onnx$/, '')
          const dtype = m.dtype[part]
          assert.ok(dtype, f.path)
          assert.ok(
            f.path.endsWith(
              dtype === 'q8'
                ? '_quantized.onnx'
                : dtype === 'fp32'
                  ? `/${part}.onnx`
                  : `_${dtype}.onnx`,
            ),
            f.path,
          )
          // A part at 8 bits runs on the CPU (the WebGPU backend has no 8-bit integer kernels).
          if (dtype === 'q8' && m.device === 'webgpu')
            assert.equal(m.sessions?.[part], 'wasm', part)
          // A part of 16-bit math: the model is offered only where the adapter has `shader-f16`.
          if (dtype === 'q4f16') assert.equal(m.f16, true, `${id}: ${part} needs shader-f16`)
        }
        if (m.sessions)
          assert.deepEqual(Object.keys(m.dtype).sort(), Object.keys(m.sessions).sort())
      } else if (m.clone === 'mtl') {
        // Chatterbox Multilingual: its language model at 4 bits, the other parts as exported
        // (32-bit), all on WebGPU - the app's own loop.
        assert.equal(m.dtype, 'q4')
        assert.equal(m.device, 'webgpu')
        assert.ok(m.files.some((f) => f.path.endsWith('_q4.onnx')))
      } else if (m.painter === 'flux') {
        // FLUX.2 klein: the app's own pipeline; the transformer at 8 bits (MatMulNBits, 16-bit
        // math: `f16`), the text encoder at 4, the VAE at 32 - all on WebGPU.
        assert.equal(m.dtype, 'q8')
        assert.equal(m.device, 'webgpu')
        assert.equal(m.f16, true)
      } else if (m.painter === 'sana') {
        // SANA-Sprint: the app's own pipeline; Gemma 2 at 4 bits (32-bit math), the transformer
        // and the DC-AE decoder in 16-bit (`f16`) - all on WebGPU.
        assert.equal(m.dtype, 'q4f16')
        assert.equal(m.device, 'webgpu')
        assert.equal(m.f16, true)
      } else if (m.tts === 'voxcpm') {
        // VoxCPM2: the app's own loop; every part at 4 bits (MatMulNBits, 32-bit math), the
        // AudioVAE's convolutions at 8 (`_q4c8`, dequantized in the graph), all on WebGPU.
        assert.equal(m.dtype, 'q4')
        assert.equal(m.device, 'webgpu')
        for (const f of m.files.filter((f) => f.path.endsWith('.onnx')))
          assert.match(f.path, /_q4(c8)?\.onnx$/)
      } else if (m.tts === 'qwen3') {
        // Qwen3-TTS: the app's own loop; its talker at 4 bits, its code predictor at 8 (32-bit
        // math both - no 8-bit kernel needed on WebGPU: MatMulNBits), the tables at 4.
        assert.equal(m.dtype, 'q4')
        assert.equal(m.device, 'webgpu')
      } else if (m.device === 'webgpu') {
        assert.equal(m.dtype, 'q4')
        for (const f of m.files.filter((f) => f.path.endsWith('.onnx')))
          assert.match(f.path, /_q4\.onnx$/)
      } else if (m.arch === 'nemotron' || m.arch === 'qwen3-asr') {
        // Nemotron's and Qwen3-ASR's exports: their weights at 4 bits (MatMulNBits), on WebAssembly.
        assert.equal(m.dtype, 'q4')
      } else if (m.tts === 'phonon') {
        // Phonon: 32-bit on WebAssembly (its card: faster there than its 4-bit build).
        assert.equal(m.dtype, 'fp32')
        assert.equal(m.device, 'wasm')
      } else if (m.textOnly) {
        // EmbeddingGemma's text model: its 4-bit build, on WebAssembly.
        assert.equal(m.dtype, 'q4')
        for (const f of m.files.filter((f) => f.path.endsWith('.onnx')))
          assert.match(f.path, /_q4\.onnx$/)
      } else assert.equal(m.dtype, 'q8')
    }
    assert.deepEqual(
      DEVICE_MODEL_IDS.filter((id) => DEVICE_MODELS[id].device === 'webgpu'),
      [
        'whisper-large-v3-turbo',
        'cohere-transcribe',
        'granite-speech-2b',
        'voxtral-mini-realtime',
        'janus-pro-1b',
        'chatterbox',
        'chatterbox-turbo',
        'chatterbox-mtl',
        'qwen3-tts-0.6b',
        'voxcpm2',
        'flux2-klein-4b',
        'sana-sprint-0.6b',
      ],
    )
    // 16-bit math only where its files are of it (Granite's embeddings and language model,
    // FLUX.2 klein's encoder output and transformer).
    assert.deepEqual(
      DEVICE_MODEL_IDS.filter((id) => DEVICE_MODELS[id].f16),
      ['granite-speech-2b', 'flux2-klein-4b', 'sana-sprint-0.6b'],
    )
    // The sizes Settings shows: the files' sum, said as the app says every size (a MB of 1,048,576
    // bytes, as Chrome's and Firefox's storage pages count).
    assert.equal(modelBytes('multilingual-e5-small'), 135_392_016)
    assert.equal(modelBytes('whisper-base'), 79_664_191)
    assert.equal(modelBytes('whisper-small'), 251_846_613)
    assert.equal(formatBytes('en', modelBytes('multilingual-e5-small')), '129.1 MB')
    assert.equal(formatBytes('en', modelBytes('whisper-base')), '76 MB')
    assert.equal(formatBytes('en', modelBytes('whisper-small')), '240.2 MB')
    assert.equal(modelBytes('whisper-large-v3-turbo'), 761_859_026)
    assert.equal(formatBytes('en', modelBytes('whisper-large-v3-turbo')), '726.6 MB')
    // Pinned 2026-12-06: the listing's LFS ids, and the git files' hashes as served.
    const turbo = DEVICE_MODELS['whisper-large-v3-turbo']
    assert.equal(turbo.revision, '360ebcde2559d60bb474678be3c1de9ef347d01a')
    assert.equal(turbo.license, 'MIT')
    assert.equal(
      turbo.files.find((f) => f.path === 'onnx/encoder_model_q4.onnx')?.sha256,
      '7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78',
    )
    assert.equal(MB, 1024 * 1024)
    // The weights' hashes are the listing's LFS ids (2026-11-30).
    const e5 = DEVICE_MODELS['multilingual-e5-small'].files.find((f) => f.path.endsWith('.onnx'))
    assert.equal(e5?.sha256, 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193')
  })

  test('multilingual only: no English-only Whisper, the e5 model is the multilingual one', () => {
    for (const id of DEVICE_STT_MODELS) assert.doesNotMatch(DEVICE_MODELS[id].repo, /\.en$/)
    assert.match(DEVICE_MODELS[DEVICE_EMBEDDING_MODEL].repo, /multilingual/)
    assert.equal(DEFAULT_DEVICE_STT, 'whisper-base')
  })

  test('the address is the pinned commit, and it is also the cache key: another revision is another file', () => {
    const base = DEVICE_MODELS['whisper-base']
    assert.equal(
      modelFileUrl('whisper-base', 'onnx/encoder_model_quantized.onnx'),
      'https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c/onnx/encoder_model_quantized.onnx',
    )
    assert.equal(modelUrls('multilingual-e5-small').length, 4)
    const bumped = { ...base, revision: 'b'.repeat(40) }
    assert.notDeepEqual(modelUrls(bumped), modelUrls(base))
    assert.equal(modelPrefix(bumped), modelPrefix(base))
    assert.ok(modelUrls(base).every((u) => !u.includes('/resolve/main/')))
  })

  test('the vectors are kept under the model AND its commit: a catalogue bump embeds everything again', () => {
    const e5 = DEVICE_MODELS[DEVICE_EMBEDDING_MODEL]
    assert.equal(DEVICE_EMBEDDING_KEY, `device|multilingual-e5-small@${e5.revision}|384`)
    assert.notEqual(deviceEmbeddingKey({ ...e5, revision: 'c'.repeat(40) }), DEVICE_EMBEDDING_KEY)
    // One floor for e5, with the prefixes (here) and without (through OpenRouter).
    assert.equal(semanticFloor(DEVICE_EMBEDDING_KEY), 0.8)
    assert.equal(semanticFloor('openrouter|intfloat/multilingual-e5-large|native'), 0.8)
  })

  test('e5 is given its prefixes: "query: " for a search, "passage: " for what is indexed', () => {
    assert.equal(e5Input('query', 'счёт за трубы'), 'query: счёт за трубы')
    assert.equal(e5Input('document', 'Оплата ремонта'), 'passage: Оплата ремонта')
    assert.match(
      src('device-models/worker-main.ts'),
      /req\.texts\.map\(\(t\) => embeddingInput\(req\.model, req\.purpose, t\)\)/,
    )
  })

  test("Whisper's language is the app's when Whisper knows it, else none (English) - there is no detection", () => {
    assert.equal(whisperLanguage('ru'), 'ru')
    assert.equal(whisperLanguage('pt-BR'), 'pt')
    assert.equal(whisperLanguage('sr-Latn'), 'sr')
    assert.equal(whisperLanguage('nb'), 'no')
    assert.equal(whisperLanguage('gn'), undefined)
    assert.equal(whisperLanguage('qu'), undefined)
    // Settings says it, with the language and where to change it.
    assert.match(en['od.sttNote'], /\{language\}/)
    assert.match(en['od.sttNote'], /\{where\}/)
  })

  test('Whisper large v3 turbo is bounded too: two minutes (its load onto the graphics chip) plus four times the recording', () => {
    assert.equal(transcribeBoundMs('whisper-large-v3-turbo', 0), 120_000)
    assert.equal(transcribeBoundMs('whisper-large-v3-turbo', 30), 240_000)
    // Multilingual, as the others: the app's language is given to it the same way.
    assert.doesNotMatch(DEVICE_MODELS['whisper-large-v3-turbo'].repo, /\.en$/)
  })

  test('a transcription is bounded: a minute plus a multiple of the recording, small longer than base', () => {
    assert.equal(transcribeBoundMs('whisper-base', 0), 60_000)
    assert.equal(transcribeBoundMs('whisper-base', 300), 60_000 + 900_000)
    assert.ok(transcribeBoundMs('whisper-small', 60) > transcribeBoundMs('whisper-base', 60))
  })
})

describe('SHA-256, piece by piece', () => {
  test('equals node:crypto at every length around the blocks, and over random pieces', () => {
    for (let n = 0; n <= 200; n++) {
      const b = randomBytes(n)
      assert.equal(sha256Hex(b), createHash('sha256').update(b).digest('hex'), `length ${n}`)
    }
    const big = randomBytes(1_000_003)
    const h = new Sha256()
    for (let at = 0; at < big.length;) {
      const step = 1 + Math.floor(Math.random() * 9_000)
      h.update(big.subarray(at, at + step))
      at += step
    }
    assert.equal(h.hex(), createHash('sha256').update(big).digest('hex'))
    assert.equal(
      sha256Hex(new Uint8Array(0)),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })
})

describe('whether a model fits - said before the download', () => {
  const desktop: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
  }
  test('a desktop: every model, and any two together', () => {
    // FLUX.2 klein's largest stage needs 4.5 GB of graphics memory: more than half of the 8 GB
    // Chrome says at most - offered there with the warning (`gpu-unsure`), never `too-big`.
    for (const id of DEVICE_MODEL_IDS)
      assert.equal(
        deviceFit(id, { ...desktop, webgpu: true, f16: true, memoryGb: 8 }),
        id === 'flux2-klein-4b' ? 'gpu-unsure' : 'ok',
        id,
      )
    assert.equal(
      deviceFit('flux2-klein-4b', { ...desktop, webgpu: true, f16: true, memoryGb: 16 }),
      'ok',
    )
    assert.equal(fitTogether(['multilingual-e5-small', 'whisper-small'], desktop), true)
  })
  test('an iPhone: the warning for the small ones, Whisper small not offered, two never together', () => {
    const ios = { ...desktop, ios: true }
    assert.equal(deviceFit('multilingual-e5-small', ios), 'heavy')
    assert.equal(deviceFit('whisper-base', ios), 'heavy')
    assert.equal(deviceFit('whisper-small', ios), 'too-big')
    // e5 (129.1 MB) beside Whisper base (76 MB) is over 200 MB: one at a time.
    assert.equal(fitTogether(['multilingual-e5-small', 'whisper-base'], ios), false)
    assert.equal(fitTogether(['whisper-base'], ios), true)
  })
  test('2 GB of memory: the warning over 100 MB, nothing over 200 MB', () => {
    const small = { ...desktop, memoryGb: 2 }
    assert.equal(deviceFit('whisper-base', small), 'ok')
    assert.equal(deviceFit('multilingual-e5-small', small), 'heavy')
    assert.equal(deviceFit('whisper-small', small), 'too-big')
    assert.equal(fitTogether(['multilingual-e5-small', 'whisper-base'], small), false)
  })
  test('a model for the graphics chip: only with a WebGPU adapter - never on WebAssembly instead, never before the answer', () => {
    // Not asked yet, or no adapter: not offered; the small ones are, as before.
    for (const ability of [desktop, { ...desktop, webgpu: false }]) {
      assert.equal(deviceFit('whisper-large-v3-turbo', ability), 'no-webgpu')
      assert.equal(deviceFit('whisper-base', ability), 'ok')
    }
    assert.equal(deviceFit('whisper-large-v3-turbo', { ...desktop, webgpu: true }), 'ok')
    // Big as it is: not on an iPhone or a device of 2 GB, even with WebGPU.
    assert.equal(
      deviceFit('whisper-large-v3-turbo', { ...desktop, webgpu: true, ios: true }),
      'too-big',
    )
    assert.equal(
      deviceFit('whisper-large-v3-turbo', { ...desktop, webgpu: true, memoryGb: 2 }),
      'too-big',
    )
    // The screen leaves it out without an adapter; Settings says why in words.
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(
      ui,
      /\.filter\(\(id\) => !hideGpuOnly \|\| !cannotRunHere\(deviceFit\(id, ability\)\)\)/,
    )
    assert.match(ui, /fit === 'no-webgpu'\s*\?\s*\{ fit: 'unsupported', fitNote: t\('od\.gpuOnly'/)
    assert.match(ui, /fit === 'no-f16'\s*\?\s*\{ fit: 'unsupported', fitNote: t\('od\.f16Only'/)
    assert.match(ui, /abilityWith\(webgpu\)/)
    assert.match(src('ui/OnDeviceSetup.tsx'), /hideGpuOnly: true/)
    // Voice's pickers list it greyed, with why (the fit through the registry's device backends).
    const voice = src('ui/settings/VoiceSection.tsx')
    assert.match(voice, /useDeviceModelsSource\('transcription', DEVICE_STT_MODELS\)/)
    // ... through the capability registry, judged by the WebGPU probe the picker asks for.
    const source = src('ui/settings/device-source.tsx')
    assert.match(source, /useWebgpu\(\)/)
    assert.match(source, /of\(registry, capability\)/)
    assert.equal(cannotRunHere('no-webgpu'), true)
    assert.equal(cannotRunHere('no-f16'), true)
    assert.equal(cannotRunHere('too-big'), false)
  })

  test('the WebGPU probe: an adapter is a yes; no `navigator.gpu`, no adapter or an error is a no - never the user agent', async () => {
    const answers: [unknown, boolean][] = [
      [undefined, false],
      [{}, false],
      [{ gpu: { requestAdapter: async () => null } }, false],
      [{ gpu: { requestAdapter: async () => Promise.reject(new Error('lost')) } }, false],
      [{ gpu: { requestAdapter: async () => ({}) } }, true],
    ]
    for (const [nav, yes] of answers) {
      resetDeviceModelsForTests()
      assert.equal(await probeWebgpu(nav as Parameters<typeof probeWebgpu>[0]), yes)
    }
    resetDeviceModelsForTests()
    assert.doesNotMatch(src('device-models/client.ts'), /userAgent/)
  })

  test('no WebAssembly, no SIMD (iOS before 16.4), no worker or no Cache API: unsupported - before any download', () => {
    for (const k of ['webAssembly', 'simd', 'worker', 'caches'] as const)
      assert.equal(deviceFit('whisper-base', { ...desktop, [k]: false }), 'unsupported')
    // The probe is a module that uses SIMD: valid here (Node has it), and of a v128 type.
    assert.equal(WebAssembly.validate(SIMD_PROBE), true)
    assert.ok(SIMD_PROBE.includes(0x7b), 'a v128 value')
    // Not offered: the row says why, and the React package's `<DeviceModels>` draws no Download
    // for `unsupported` / `too-big` (its tests/device-models.test.ts).
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /fit === 'unsupported'\s*\?\s*\{ fit: 'unsupported'/)
    assert.match(ui, /fit === 'too-big'\s*\?\s*\{\s*fit: 'too-big'/)
  })
  test('the ONE caller of the download in all of src/ is the consent’s confirm button, with the size it showed', () => {
    const callers = allSources()
      .filter((s) => s.path !== 'device-models/client.ts')
      .flatMap((s) => [...s.text.matchAll(/downloadDeviceModel\(/g)].map(() => s.path))
    assert.deepEqual(callers, ['ui/settings/DeviceModel.tsx'])
    assert.match(
      src('ui/settings/DeviceModel.tsx'),
      /downloadDeviceModel\(\{ model: id, bytes \}\)/,
    )
    // And nothing else posts a download to the worker.
    const posts = allSources()
      .filter((s) => /\{ op: 'download'/.test(s.text))
      .map((s) => s.path)
    assert.deepEqual(posts, ['device-models/client.ts'])
  })
})

describe('the download: the gate', () => {
  test('without the person’s yes: refused before any request', async () => {
    const { model, byUrl } = fixture()
    const { fetch, calls } = hub(byUrl)
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(model, { consent: undefined, fetch, cache, signal: never }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'consent',
    )
    assert.equal(calls.length, 0)
    assert.equal(kept.size, 0)
  })

  test('a yes to another size or another model is not a yes', async () => {
    const { model, byUrl } = fixture()
    const { fetch, calls } = hub(byUrl)
    const { cache } = memoryCache()
    for (const consent of [
      { model: model.id, bytes: modelBytes(model) - 1 },
      { model: 'whisper-base', bytes: modelBytes(model) },
      { model: 'nope', bytes: 1 },
    ])
      await assert.rejects(
        downloadModel(model, { consent, fetch, cache, signal: never }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'consent',
      )
    assert.equal(calls.length, 0)
    const small = DEVICE_MODELS['whisper-small']
    assert.equal(consentHolds(small, yesTo(small)), true)
    assert.equal(consentHolds(small, yesTo(DEVICE_MODELS['whisper-base'])), false)
  })

  test('with it: exactly the catalogue’s files, no cookie, no referrer, each kept whole under its address', async () => {
    const { model, byUrl } = fixture()
    const { fetch, calls } = hub(byUrl)
    const { cache, kept } = memoryCache()
    const seen: number[] = []
    await downloadModel(model, {
      consent: yesTo(model),
      fetch,
      cache,
      signal: never,
      onProgress: (loaded) => seen.push(loaded),
    })
    assert.deepEqual(
      calls.map((c) => c.url),
      modelUrls(model),
    )
    for (const { init } of calls) {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer')
      assert.equal(init.method, 'GET')
    }
    assert.deepEqual([...kept.keys()], modelUrls(model))
    for (const [url, body] of byUrl)
      assert.deepEqual(new Uint8Array(await (await cache.match(url))!.arrayBuffer()), body)
    assert.equal(await modelKept(model, cache), true)
    assert.equal(seen.at(-1), modelBytes(model))
    // Again: everything is here - nothing requested.
    await downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never })
    assert.equal(calls.length, modelUrls(model).length)
  })
})

describe('the download: which files, from where, exactly what', () => {
  test('a catalogue entry that is not a pinned Hugging Face file is refused before any request', async () => {
    for (const over of [
      { revision: 'main' },
      { revision: 'A'.repeat(40) },
      { repo: 'test-owner/../../evil' },
      { repo: 'evil.example' },
    ] as Partial<DeviceModel>[]) {
      const { model, byUrl } = fixture(over)
      const { fetch, calls } = hub(byUrl)
      await assert.rejects(
        downloadModel(model, {
          consent: yesTo(model),
          fetch,
          cache: memoryCache().cache,
          signal: never,
        }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'address',
        JSON.stringify(over),
      )
      assert.equal(calls.length, 0, JSON.stringify(over))
    }
    for (const path of ['../config.json', 'onnx/./model.onnx', 'x?download=1', 'a%2fb', 'a#b']) {
      const { model, byUrl } = fixture()
      const bad = { ...model, files: [...model.files, { path, bytes: 1, sha256: '0'.repeat(64) }] }
      const { fetch, calls } = hub(byUrl)
      await assert.rejects(
        downloadModel(bad, {
          consent: yesTo(bad),
          fetch,
          cache: memoryCache().cache,
          signal: never,
        }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'address',
        path,
      )
      assert.equal(calls.length, 0, path)
      assert.equal(isModelFileUrl(bad, modelFileUrl(bad, path)), false, path)
    }
    const { model } = fixture()
    assert.equal(isModelFileUrl(model, modelUrls(model)[0].replace(model.revision, 'main')), false)
    assert.equal(isModelFileUrl(model, `${modelUrls(model)[0]}?x=1`), false)
  })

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
    const { model, byUrl } = fixture()
    const { fetch } = hub(byUrl, { landed: () => 'https://attacker.example/model.onnx' })
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'landed',
    )
    assert.equal(kept.size, 0)
  })

  test('a file over its listed size is refused WHILE it arrives - whatever its header says', async () => {
    for (const header of [undefined, '10'] as const) {
      const { model, byUrl } = fixture()
      const big = modelUrls(model).at(-1)!
      const { fetch, streamed } = hub(byUrl, {
        // Ten times the listed size: the download stops after one piece past the bound.
        body: (url, real) => (url === big ? new Uint8Array(real.byteLength * 10) : real),
        header: () => header,
      })
      const { cache, kept } = memoryCache()
      await assert.rejects(
        downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === 'size',
      )
      assert.equal(kept.has(big), false)
      const listed = model.files.reduce((n, f) => n + f.bytes, 0)
      assert.ok(streamed() < listed + 2 * 4_096, `read ${streamed()} of a ${listed * 10} file`)
    }
  })

  test('a file shorter than listed, an empty one, or a status other than 200: refused, nothing of it kept', async () => {
    for (const [opts, reason] of [
      // Short, with a header that agrees: the listing decides, not the header.
      [{ body: (_u: string, real: Uint8Array) => real.subarray(0, real.byteLength - 1) }, 'size'],
      [
        {
          body: (_u: string, real: Uint8Array) => real.subarray(0, real.byteLength - 1),
          header: () => undefined,
        },
        'size',
      ],
      [{ body: () => new Uint8Array(0) }, 'size'],
      [{ status: 206 }, 'status'],
    ] as const) {
      const { model, byUrl } = fixture()
      const { fetch } = hub(byUrl, opts)
      const { cache, kept } = memoryCache()
      await assert.rejects(
        downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never }),
        (e: unknown) => e instanceof DownloadRefused && e.reason === reason,
      )
      assert.equal(kept.size, 0)
    }
  })

  test('the right size with other bytes: refused by the hash, nothing of it kept', async () => {
    const { model, byUrl } = fixture()
    const target = modelUrls(model)[1]
    const { fetch } = hub(byUrl, {
      body: (url, real) => {
        if (url !== target) return real
        const other = new Uint8Array(real)
        other[100] ^= 1
        return other
      },
    })
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'hash',
    )
    assert.equal(kept.has(target), false)
    assert.deepEqual([...kept.keys()], [modelUrls(model)[0]])
  })

  test('content-length is not read: a compressed answer (its length the gzip’s) of the right bytes is kept', async () => {
    const { model, byUrl } = fixture()
    for (const header of [() => '296', () => String(10 ** 9)]) {
      const { fetch } = hub(byUrl, { header })
      const { cache } = memoryCache()
      await downloadModel(model, { consent: yesTo(model), fetch, cache, signal: never })
      assert.equal(await modelKept(model, cache), true)
    }
  })

  test('Stop: the file arriving is dropped, the ones that arrived whole stay', async () => {
    const { model, byUrl } = fixture()
    const ctl = new AbortController()
    let n = 0
    const { fetch } = hub(byUrl)
    const stopping = async (url: string, init: RequestInit) => {
      if (++n === 3) ctl.abort()
      return fetch(url, init)
    }
    const { cache, kept } = memoryCache()
    await assert.rejects(
      downloadModel(model, { consent: yesTo(model), fetch: stopping, cache, signal: ctl.signal }),
    )
    assert.deepEqual([...kept.keys()], modelUrls(model).slice(0, 2))
    assert.equal(await modelKept(model, cache), false)
  })

  test('another revision of the repository is cleared by the download; other repositories are left alone', async () => {
    const { model, byUrl } = fixture()
    const old = modelFileUrl({ ...model, revision: 'b'.repeat(40) }, 'config.json')
    const other = 'https://huggingface.co/someone/else/resolve/' + 'c'.repeat(40) + '/config.json'
    const { cache, kept } = memoryCache([
      [old, new Response('old')],
      [other, new Response('other')],
    ])
    await downloadModel(model, {
      consent: yesTo(model),
      fetch: hub(byUrl).fetch,
      cache,
      signal: never,
    })
    assert.equal(kept.has(old), false)
    assert.equal(kept.has(other), true)
    // The same clearing alone.
    kept.set(old, new Response('old'))
    await clearOtherRevisions(model, cache)
    assert.equal(kept.has(old), false)
  })
})

describe('the runtime’s fetch: nothing but the app’s own files', () => {
  const e5 = DEVICE_MODELS[DEVICE_EMBEDDING_MODEL]
  const cfg = 'tokenizer_config.json'
  const keptCache = () =>
    memoryCache([[modelFileUrl(e5, cfg), new Response(new Uint8Array([123, 34, 97, 34]))]])

  test('env.fetch answers the runtime’s probe of a kept file from the cache, and 404 to anything else - it has no network', async () => {
    const { cache } = keptCache()
    const gate = runtimeFetch(cache)
    const range = { headers: { Range: 'bytes=0-0' } }
    for (const url of [
      `https://huggingface.co/${e5.repo}/resolve/main/${cfg}`,
      modelFileUrl(e5, cfg),
    ]) {
      const res = await gate(url, range)
      assert.equal(res.status, 206, url)
      const size = e5.files.find((f) => f.path === cfg)!.bytes
      assert.equal(res.headers.get('content-range'), `bytes 0-0/${size}`)
      assert.equal((await res.arrayBuffer()).byteLength, 1)
    }
    // Anything else: 404, never a request (the gate is given no fetch to make one with).
    for (const [url, init] of [
      [`https://huggingface.co/${e5.repo}/resolve/main/${cfg}`, {}],
      [modelFileUrl(e5, 'tokenizer.json'), range],
      [`https://huggingface.co/${e5.repo}/resolve/main/special_tokens_map.json`, range],
      ['https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', range],
      [modelFileUrl(e5, cfg), { ...range, method: 'POST' }],
      // transformers.js 4.4.0's refresh of the file it keys anew: answered, the runtime would
      // store it under that key and delete the app's entry.
      [modelFileUrl(e5, cfg), { cache: 'reload' }],
    ] as [string, RequestInit][])
      assert.equal((await gate(url, init)).status, 404, `${url} ${JSON.stringify(init)}`)
    assert.equal(catalogueFileOf('https://huggingface.co/x/y/resolve/main/config.json'), undefined)
  })

  test("the worker's global fetch reaches its own /assets/ only (onnxruntime-web's WebAssembly), nothing else", async () => {
    const asked: string[] = []
    const inner = (async (input: RequestInfo | URL) => {
      asked.push(String(input))
      return new Response('ok')
    }) as typeof fetch
    const gated = assetsOnlyFetch(inner, 'https://agent.dudko.dev/app/assets/')
    for (const ok of [
      'https://agent.dudko.dev/app/assets/ort-wasm-simd-threaded-abc.wasm',
      'ort-wasm-simd-threaded-abc.wasm',
    ])
      assert.equal((await gated(ok)).status, 200, ok)
    for (const no of [
      'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0/dist/ort-wasm-simd-threaded.wasm',
      'https://huggingface.co/Xenova/multilingual-e5-small/raw/main/tokenizer.json',
      'https://agent.dudko.dev/app/index.html',
      'https://agent.dudko.dev/mcp/demo',
      'https://agent.dudko.dev/app/assets/x.wasm?y=1',
      'https://evil.example/app/assets/x.wasm',
      'http://agent.dudko.dev/app/assets/x.wasm',
    ])
      assert.equal((await gated(no)).status, 404, no)
    assert.equal(
      (await gated('https://agent.dudko.dev/app/assets/x.wasm', { method: 'POST' })).status,
      404,
    )
    assert.deepEqual(asked, [
      'https://agent.dudko.dev/app/assets/ort-wasm-simd-threaded-abc.wasm',
      'https://agent.dudko.dev/app/assets/ort-wasm-simd-threaded-abc.wasm',
    ])
  })

  test('the worker: the gate in place before the runtime is imported, the runtime set up as the app needs or not at all', () => {
    const worker = src('device-models/worker-main.ts')
    // The real fetch is taken first, for the download alone; the global one is gated.
    const network = worker.indexOf('const network = scope.fetch.bind(scope)')
    const gate = worker.indexOf('scope.fetch = assetsOnlyFetch(network, assets)')
    const runtime = worker.indexOf("await import('@huggingface/transformers')")
    assert.ok(network > 0 && gate > network && runtime > gate)
    assert.equal(worker.match(/\bnetwork\(/g)?.length, 1)
    assert.match(worker, /fetch: \(url, init\) => network\(url, init\)/)
    assert.match(worker, /env\.fetch = runtimeFetch\(await openCache\(\)\)/)
    assert.match(worker, /env\.allowLocalModels = false/)
    assert.match(worker, /env\.useWasmCache = false/)
    assert.match(worker, /env\.experimental_useCrossOriginStorage = false/)
    assert.match(worker, /env\.remoteHost = `\$\{MODEL_HOST\}\/`/)
    assert.match(worker, /env\.cacheKey = STORAGE\.deviceModels/)
    // Fail closed: no WebAssembly settings, or not ours after setting them - nothing is loaded.
    assert.match(
      worker,
      /if \(!onnx\?\.wasm \|\| typeof onnx\.wasm !== 'object'\) throw new RuntimeRefused\(\)/,
    )
    assert.match(worker, /onnx\.wasm\.wasmPaths = \{ wasm: own \}/)
    assert.match(worker, /\.wasm !== own\) throw new RuntimeRefused\(\)/)
    assert.match(worker, /numThreads = 1/)
    // The pinned commit, as the cache keeps the files - on the device the entry names.
    assert.match(worker, /const options = \{ revision: m\.revision \}/)
    assert.match(
      worker,
      /const model = \{ revision: m\.revision, dtype: m\.dtype, device: sessionDevices\(m\) \}/,
    )
    assert.match(worker, /await loadRuntime\(m\.device\)/)
    // A worker runs the models of its own device only (the page starts the other kind).
    assert.match(
      worker,
      /if \(!served \|\| served\.device !== device\) return Promise\.reject\(new RuntimeRefused\(\)\)/,
    )
    // The WebGPU WebAssembly: an adapter first; then through the gated fetch, checked byte for
    // byte, and handed over as those bytes - with the app's own address as its place.
    assert.match(worker, /if \(!\(await adapterOf\(\)\)\) throw new NoGpu\(\)/)
    assert.match(worker, /return ownWebgpuWasm\(await scope\.fetch\(own\)\)/)
    assert.match(
      worker,
      /const binary = device === 'webgpu' \? await webgpuWasm\(own\) : undefined/,
    )
    assert.ok(worker.indexOf('await webgpuWasm(own)') < runtime, 'checked before the runtime loads')
    assert.match(worker, /if \(binary\) onnx\.wasm\.wasmBinary = binary/)
    assert.match(
      worker,
      /if \(binary && onnx\.wasm\.wasmBinary !== binary\) throw new RuntimeRefused\(\)/,
    )
    // The two entries: each its device and the WebAssembly its build carries.
    const cpu = src('device-models/device-models.worker.ts')
    assert.match(cpu, /import wasmUrl from 'onnxruntime-web\/ort-wasm-simd-threaded\.wasm\?url'/)
    assert.match(
      cpu,
      /serveDeviceModels\(\{ device: 'wasm', wasmUrl, ort: \(\) => import\('onnxruntime-web\/wasm'\) \}\)/,
    )
    const gpu = src('device-models/device-models-gpu.worker.ts')
    assert.match(gpu, /import wasmUrl from '#ort-webgpu-wasm\?url'/)
    assert.match(
      gpu,
      /serveDeviceModels\(\{ device: 'webgpu', wasmUrl, ort: \(\) => import\('onnxruntime-web\/webgpu'\) \}\)/,
    )
    // The page starts the worker of the model's device.
    assert.match(
      src('device-models/client.ts'),
      /device === 'webgpu' \? host\.workers\.onDeviceModelsGpu : host\.workers\.onDeviceModels/,
    )
    // A host without the WebGPU worker offers nothing for the graphics chip (the Chrome extension
    // names only the WebAssembly one).
    assert.match(
      src('device-models/client.ts'),
      /return value === undefined \? undefined : value && deviceModelsGpuBuilt\(\)/,
    )
    const chrome = readFileSync(
      new URL('../../chrome/src/app-host/index.ts', import.meta.url),
      'utf8',
    )
    assert.doesNotMatch(chrome, /onDeviceModelsGpu|device-models-gpu/)
    for (const f of [worker, cpu, gpu]) assert.doesNotMatch(f, /jsdelivr|unpkg|cdn\./)
  })

  test('transformers.js is the version these settings were checked on, exactly; its own network calls are the ones gated', () => {
    const app = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.equal(app.dependencies['@huggingface/transformers'], '4.4.0')
    const tfDir = new URL('../node_modules/@huggingface/transformers/', import.meta.url)
    const tf = JSON.parse(readFileSync(new URL('package.json', tfDir), 'utf8'))
    assert.equal(tf.version, '4.4.0')
    // Its WebAssembly is the app's own copy of the SAME onnxruntime-web it was built against.
    assert.equal(app.dependencies['onnxruntime-web'], tf.dependencies['onnxruntime-web'])
    const web = readFileSync(new URL('dist/transformers.web.js', tfDir), 'utf8')
    // Every request it makes for a file goes through `env.fetch`: no call of the global `fetch`
    // is left, and its default `env.fetch` is the global as bound at import - by then the worker's
    // gate has taken its place. Its cross-origin storage (whose lookups take `env.fetch` too) is
    // on only by a setting the worker turns off.
    assert.equal([...web.matchAll(/(?<![.\w])fetch\(/g)].length, 0)
    assert.match(web, /var DEFAULT_FETCH = .*globalThis\.fetch\.bind\(globalThis\)/)
    assert.match(
      web,
      /settings\.experimental_useCrossOriginStorage && CrossOriginStorage\.isAvailable\(\)/,
    )
    // The one file it keys anew in the cache (`gate.ts`): another would be asked for again.
    assert.match(web, /ASSET_CACHE_VERSIONS = .*new Map\(\[\["tokenizer_config\.json", 1\]\]\)/)
    // The CDN default it sets when the app gives none: replaced by the worker before any session.
    assert.match(web, /cdn\.jsdelivr\.net\/npm\/onnxruntime-web@/)
  })

  test('the WebGPU WebAssembly is EXACTLY the pinned build’s, or nothing is loaded - gzipped or not', async () => {
    const real = new Uint8Array(randomBytes(50_000))
    const expected = {
      bytes: real.byteLength,
      sha256: createHash('sha256').update(real).digest('hex'),
    }
    const ok = (body: Uint8Array) => new Response(body as BlobPart, { status: 200 })
    // As the site serves it (gzipped), and as a server that unpacked it on the way gives it.
    assert.deepEqual(await ownWebgpuWasm(ok(new Uint8Array(gzipSync(real))), expected), real)
    assert.deepEqual(await ownWebgpuWasm(ok(real), expected), real)
    const refused = async (res: Response, reason: string) =>
      assert.rejects(
        () => ownWebgpuWasm(res, expected),
        (e: unknown) => e instanceof RuntimeFileRefused && e.reason === reason,
      )
    // Other bytes of the same size: the hash.
    const other = real.slice()
    other[100] ^= 1
    await refused(ok(new Uint8Array(gzipSync(other))), 'hash')
    // Longer (refused while it unpacks) or shorter.
    await refused(ok(new Uint8Array(gzipSync(new Uint8Array([...real, 0])))), 'size')
    await refused(ok(real.subarray(1)), 'size')
    // Not a 200 (a page's 404, a server's HTML fallback still fails the hash).
    await refused(new Response(real as BlobPart, { status: 404 }), 'status')
    await refused(ok(new TextEncoder().encode('<!doctype html>')), 'size')
    // The pinned build: the installed file of the onnxruntime-web transformers.js names.
    const file = readFileSync(
      new URL(
        '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
        import.meta.url,
      ),
    )
    assert.equal(file.byteLength, WEBGPU_WASM.bytes)
    assert.equal(createHash('sha256').update(file).digest('hex'), WEBGPU_WASM.sha256)
    // Over the 25 MiB Cloudflare serves as one file - hence gzipped, which is under it.
    assert.ok(file.byteLength > 25 * 1024 * 1024)
    assert.ok(gzipSync(file).byteLength < 25 * 1024 * 1024)
  })

  test('the runtime’s size the consent says is its files’, and the build holds it so', () => {
    // The WebAssembly alone is most of it - and only part of it.
    const wasm = statSync(
      new URL('../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url),
    ).size
    assert.ok(RUNTIME_BYTES > wasm && RUNTIME_BYTES < wasm * 1.1, `${RUNTIME_BYTES} vs ${wasm}`)
    assert.equal(formatBytes('en', RUNTIME_BYTES), '14.9 MB')
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    assert.match(vite, /if \(Math\.abs\(runtime - RUNTIME_BYTES\) > RUNTIME_BYTES \/ 100\)/)
    // The WebGPU runtime: its worker, transformers.js with the WebGPU build, the gzipped
    // WebAssembly - held by the build the same way.
    assert.equal(formatBytes('en', WEBGPU_RUNTIME_BYTES), '7.6 MB')
    assert.match(
      vite,
      /if \(Math\.abs\(gpuRuntime - WEBGPU_RUNTIME_BYTES\) > WEBGPU_RUNTIME_BYTES \/ 100\)/,
    )
    // What a model's consent says it loads: its own device's runtime.
    assert.equal(runtimeBytesOf('whisper-base'), RUNTIME_BYTES)
    assert.equal(runtimeBytesOf('whisper-large-v3-turbo'), WEBGPU_RUNTIME_BYTES)
    // The first model for the graphics chip says the WebGPU runtime's size in its consent.
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /firstOnGpu\(row\.model\.id\) && \(/)
    assert.match(ui, /t\('od\.gpuFirst', \{ size: formatBytes\(locale, WEBGPU_RUNTIME_BYTES\) \}\)/)
    assert.match(ui, /runtime: formatBytes\(locale, runtimeBytesOf\(id\)\)/)
    assert.doesNotMatch(ui, /[^_]RUNTIME_BYTES\)/)
  })

  test('the build: transformers.js gets the WebAssembly runtime, the worker the WebGPU one, its WebAssembly gzipped - no file over 25 MiB', () => {
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    // transformers.js's own import of the WebGPU build is the WebAssembly one - but in the WebGPU
    // worker's bundle, read from its entry.
    assert.match(
      vite,
      /!gpuWorker &&\s*source === 'onnxruntime-web\/webgpu' &&\s*\/\[\\\\\/\]@huggingface\[\\\\\/\]transformers\[\\\\\/\]\/\.test\(importer \?\? ''\)\s*\?\s*ORT_WASM_BUILD/,
    )
    assert.match(vite, /gpuWorker = entries\.some\(\(e\) => GPU_WORKER_ENTRY\.test\(e\)\)/)
    assert.match(
      vite,
      /const ORT_WASM_BUILD = fileURLToPath\(import\.meta\.resolve\('onnxruntime-web\/wasm'\)\)/,
    )
    assert.match(vite, /plugins: \(\) => \[ortForTransformers\(\), workerFiles\(\)/)
    // The WebGPU WebAssembly: made from the pinned file (checked), served gzipped, its plain copy
    // never emitted, and the build refuses any file Cloudflare would.
    assert.match(vite, /source\.byteLength !== WEBGPU_WASM\.bytes \|\| sha !== WEBGPU_WASM\.sha256/)
    assert.match(vite, /if \(WEBGPU_WASM_RAW\.test\(name\)\) deadNames\.add\(name\)/)
    assert.match(vite, /assetBytes\(f\) > MAX_ASSET_BYTES/)
    assert.match(vite, /const MAX_ASSET_BYTES = 25 \* 1024 \* 1024/)
    // (With "Chat on this device"'s worker beside them: tests/device-chat.test.ts.)
    assert.match(vite, /LAZY_WORKER_ENTRY =\s+\/\\\/src\\\/\(\(tools\\\/docs\|device-models\)\\\//)
  })
})

describe('offline: the runtime kept by the service worker while a model is on the device', () => {
  const plan = {
    version: 'v1',
    scope: '/app/',
    precache: ['/app/', '/app/assets/index-1.js'],
    ondevice: [
      '/app/assets/device-models.worker-1.js',
      '/app/assets/ort-wasm-simd-threaded-1.wasm',
    ],
    ondeviceGpu: [
      '/app/assets/ort-wasm-simd-threaded.asyncify.wasm-1.gz',
      '/app/assets/ort.webgpu.bundle.min-1.js',
    ],
    gpuModels: ['https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/'],
    ondeviceG2p: ['/app/assets/us_gold-1.json'],
    g2pModels: ['https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/'],
    deviceChat: ['/app/assets/device-chat.worker-1.js'],
  }
  test('a new version installs the runtime with the shell while a model is kept - and never for everyone', () => {
    assert.deepEqual(installList(plan, false, false), plan.precache)
    assert.deepEqual(installList(plan, true, false), [...plan.precache, ...plan.ondevice])
    // The WebGPU part only while a model for the graphics chip is kept.
    assert.deepEqual(installList(plan, true, false, true), [
      ...plan.precache,
      ...plan.ondevice,
      ...plan.ondeviceGpu,
    ])
    assert.deepEqual(installList(plan, false, false, true), plan.precache)
    const e5 = 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/abc/config.json'
    const turbo =
      'https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/abc/config.json'
    assert.equal(gpuModelAmong(plan, [e5]), false)
    assert.equal(gpuModelAmong(plan, [e5, turbo]), true)
    assert.deepEqual(runtimeFilesOf(plan, false), plan.ondevice)
    assert.deepEqual(runtimeFilesOf(plan, true), [...plan.ondevice, ...plan.ondeviceGpu])
    const sw = src('pwa/sw.ts')
    assert.match(
      sw,
      /installList\(plan, models\.any, await deviceChatKept\(\), models\.gpu, models\.g2p\)/,
    )
    // The models' cache is only looked at: never answered from, written or deleted by the worker.
    assert.equal(sw.match(/DEVICE_MODELS_CACHE/g)?.length, 3)
    assert.match(
      sw,
      /const keys = \(await \(await caches\.open\(DEVICE_MODELS_CACHE\)\)\.keys\(\)\)\.map\(\(r\) => r\.url\)/,
    )
    assert.match(sw, /any: keys\.length > 0,\s+gpu: gpuModelAmong\(plan, keys\),/)
    // After a download the page asks it to keep the runtime now - the plan's files only.
    assert.match(sw, /type !== 'keep-ondevice' && type !== 'ondevice-kept'/)
    assert.match(sw, /for \(const url of runtimeFilesOf\(plan, gpu, g2p\)\)/)
    // The build names them: what only a model for the graphics chip needs, apart.
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    assert.match(vite, /\.filter\(\(m\) => m\.device === 'webgpu'\)/)
    assert.match(src('device-models/client.ts'), /void keepRuntimeOffline\(\)/)
  })
})

describe('the page’s workers: Stop, the bound, idle, one model at a time', () => {
  class FakeWorker {
    static made: FakeWorker[] = []
    posted: Record<string, unknown>[] = []
    terminated = false
    onmessage: ((e: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    constructor() {
      FakeWorker.made.push(this)
    }
    postMessage(m: Record<string, unknown>) {
      this.posted.push(m)
    }
    terminate() {
      this.terminated = true
    }
    reply(data: Record<string, unknown>) {
      this.onmessage?.({ data })
    }
  }
  const desktop: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
  }
  const use = (ability: DeviceAbility = desktop) => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: () => new FakeWorker() as unknown as Worker,
      ability: () => ability,
    })
  }
  const tick = () => new Promise((r) => setImmediate(r))
  afterEach(() => resetDeviceModelsForTests())

  test('Stop on a transcription TERMINATES its worker; the next one starts a fresh worker', async () => {
    use()
    const ctl = new AbortController()
    const running = transcribeOnDevice(
      'whisper-base',
      new Float32Array(16),
      'ru',
      ctl.signal,
      60_000,
    )
    await tick()
    const first = FakeWorker.made[0]
    assert.equal(first.posted[0].op, 'transcribe')
    ctl.abort()
    await assert.rejects(running, (e: unknown) => (e as Error).name === 'AbortError')
    assert.equal(first.terminated, true)
    assert.deepEqual(runningJobsForTests(), [])
    const again = transcribeOnDevice('whisper-base', new Float32Array(16), 'ru', undefined, 60_000)
    await tick()
    assert.equal(FakeWorker.made.length, 2)
    const second = FakeWorker.made[1]
    second.reply({ rid: second.posted[0].rid, op: 'ok', text: 'привет' })
    assert.equal(await again, 'привет')
  })

  test('a transcription over its bound is stopped: its worker terminated, the error is `timeout`', async () => {
    use()
    const running = transcribeOnDevice(
      'whisper-base',
      new Float32Array(16),
      undefined,
      undefined,
      20,
    )
    // (A timer of the test's own keeps Node's loop alive: the bound's does not hold a process.)
    await Promise.all([
      assert.rejects(
        running,
        (e: unknown) => e instanceof DeviceModelError && e.kind === 'timeout',
      ),
      new Promise((r) => setTimeout(r, 60)),
    ])
    assert.equal(FakeWorker.made[0].terminated, true)
  })

  test('a model’s worker is stopped after IDLE_MS without a call (its memory freed); the download’s at once', async () => {
    use()
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      const running = embedOnDevice(DEVICE_EMBEDDING_MODEL, ['a'], 'query')
      await tick()
      const w = FakeWorker.made[0]
      w.reply({ rid: w.posted[0].rid, op: 'ok', vectors: [[1, 0]] })
      assert.deepEqual(await running, [[1, 0]])
      mock.timers.tick(IDLE_MS - 1)
      assert.equal(w.terminated, false)
      mock.timers.tick(1)
      assert.equal(w.terminated, true)
    } finally {
      mock.timers.reset()
    }
    // A download's worker ends with the download.
    globalThis.caches = undefined as never
    const id = 'whisper-base'
    const done = downloadDeviceModel({ model: id, bytes: modelBytes(id) })
    await tick()
    const d = FakeWorker.made.at(-1)!
    assert.equal(d.posted[0].op, 'download')
    d.reply({ rid: d.posted[0].rid, op: 'ok' })
    await done
    assert.equal(d.terminated, true)
    assert.equal(deviceModelStatus(id).state, 'ready')
  })

  test('on an iPhone the two models take turns: the other job’s worker is stopped before this one runs', async () => {
    use({ ...desktop, ios: true })
    const embedding = embedOnDevice(DEVICE_EMBEDDING_MODEL, ['a'], 'document')
    await tick()
    const e = FakeWorker.made[0]
    const dictation = transcribeOnDevice(
      'whisper-base',
      new Float32Array(16),
      'ru',
      undefined,
      60_000,
    )
    await tick()
    // Not posted while the embedding runs; then the embeddings' worker goes first.
    assert.equal(FakeWorker.made.length, 1)
    e.reply({ rid: e.posted[0].rid, op: 'ok', vectors: [[1]] })
    await embedding
    await tick()
    await tick()
    assert.equal(e.terminated, true)
    const t = FakeWorker.made[1]
    assert.equal(t.posted[0].op, 'transcribe')
    t.reply({ rid: t.posted[0].rid, op: 'ok', text: 'да' })
    assert.equal(await dictation, 'да')
  })

  test('a worker holds ONE runtime: a model for the other device (WebAssembly ↔ WebGPU) gets a fresh worker', async () => {
    use()
    const base = transcribeOnDevice('whisper-base', new Float32Array(16), 'ru', undefined, 60_000)
    await tick()
    const wasm = FakeWorker.made[0]
    wasm.reply({ rid: wasm.posted[0].rid, op: 'ok', text: 'a' })
    assert.equal(await base, 'a')
    // Whisper small runs on WebAssembly too: the same worker.
    const small = transcribeOnDevice('whisper-small', new Float32Array(16), 'ru', undefined, 60_000)
    await tick()
    assert.equal(FakeWorker.made.length, 1)
    wasm.reply({ rid: wasm.posted[1].rid, op: 'ok', text: 'b' })
    assert.equal(await small, 'b')
    // Large v3 turbo runs on the graphics chip: that worker goes, a fresh one takes it.
    const turbo = transcribeOnDevice(
      'whisper-large-v3-turbo',
      new Float32Array(16),
      'ru',
      undefined,
      60_000,
    )
    await tick()
    assert.equal(wasm.terminated, true)
    assert.equal(FakeWorker.made.length, 2)
    const gpu = FakeWorker.made[1]
    assert.equal(gpu.posted[0].model, 'whisper-large-v3-turbo')
    gpu.reply({ rid: gpu.posted[0].rid, op: 'ok', text: 'c' })
    assert.equal(await turbo, 'c')
    // And a failure of the graphics chip is its own kind, read as sent.
    assert.deepEqual(readResponse({ rid: 1, op: 'error', kind: 'no-gpu' }), {
      rid: 1,
      op: 'error',
      kind: 'no-gpu',
    })
  })

  test('on a desktop they run side by side', async () => {
    use()
    void embedOnDevice(DEVICE_EMBEDDING_MODEL, ['a'], 'document').catch(() => undefined)
    void transcribeOnDevice('whisper-base', new Float32Array(16), 'ru', undefined, 60_000).catch(
      () => undefined,
    )
    await tick()
    assert.equal(FakeWorker.made.length, 2)
    assert.ok(FakeWorker.made.every((w) => !w.terminated && w.posted.length === 1))
  })
})

describe('whether a model is here: a storage error says nothing', () => {
  afterEach(() => resetDeviceModelsForTests())
  const fakeCaches = (opts: { has?: () => Promise<boolean>; match?: () => Promise<unknown> }) =>
    ({
      has: opts.has ?? (async () => true),
      open: async () => ({ match: opts.match ?? (async () => new Response('x')) }),
    }) as unknown as CacheStorage

  test('a storage that throws leaves the model `unknown` - never `missing`, which would turn Search by meaning off', async () => {
    for (const caches of [
      fakeCaches({ has: async () => Promise.reject(new DOMException('no', 'SecurityError')) }),
      fakeCaches({ match: async () => Promise.reject(new Error('read failed')) }),
    ]) {
      resetDeviceModelsForTests()
      globalThis.caches = caches
      assert.equal(await checkDeviceModel(DEVICE_EMBEDDING_MODEL), 'unknown')
      assert.equal(deviceModelStatus(DEVICE_EMBEDDING_MODEL).state, 'unknown')
      // And so Search by meaning stays as it was: not known, nothing turned off.
      assert.deepEqual(resolveDeviceSemantic({ on: true, state: 'unknown' }), { kind: 'unknown' })
    }
  })

  test('read: every file here is `ready`, one missing (or no cache at all) is `missing`', async () => {
    globalThis.caches = fakeCaches({})
    assert.equal(await checkDeviceModel(DEVICE_EMBEDDING_MODEL), 'ready')
    resetDeviceModelsForTests()
    let n = 0
    globalThis.caches = fakeCaches({
      match: async () => (n++ === 0 ? undefined : new Response('x')),
    })
    assert.equal(await checkDeviceModel(DEVICE_EMBEDDING_MODEL), 'missing')
    resetDeviceModelsForTests()
    globalThis.caches = fakeCaches({ has: async () => false })
    assert.equal(await checkDeviceModel(DEVICE_EMBEDDING_MODEL), 'missing')
  })
})

describe('the adapters', () => {
  const t = createTranslator('en', en, en)

  test('a long text is embedded in pieces that fit e5’s window whole - none cut by the tokenizer - and its vector is their mean', async () => {
    const cyrillic = 'Оплата ремонта труб в пятницу, счёт сантехника. '.repeat(45).slice(0, 2_000)
    const chinese = '上周五我们收到了水管维修的发票，金额是三千二百元。'.repeat(80).slice(0, 2_000)
    for (const text of [cyrillic, chinese]) {
      const pieces = splitForWindow(text)
      assert.ok(pieces.length >= 2, `${pieces.length} pieces`)
      assert.equal(pieces.join(''), text)
      for (const p of pieces) {
        assert.ok(p.length <= E5_WINDOW.maxChars)
        assert.ok(embeddingTokens(p) <= E5_WINDOW.maxEstimatedTokens)
      }
    }
    assert.deepEqual(splitForWindow('short'), ['short'])
    const calls: { texts: string[]; purpose: string }[] = []
    const fake = (async (_id: unknown, texts: string[], purpose: 'document' | 'query') => {
      calls.push({ texts, purpose })
      return texts.map((_x, i) => (i % 2 === 0 ? [1, 0] : [0, 1]))
    }) as typeof embedOnDevice
    const embedder = deviceEmbedder(fake)
    const made = await embedder.embed([cyrillic, 'short'], 'document', never)
    const pieces = splitForWindow(cyrillic)
    assert.deepEqual(
      calls.flatMap((c) => c.texts),
      [...pieces, 'short'],
    )
    assert.ok(calls.every((c) => c.purpose === 'document' && c.texts.length <= 8))
    assert.equal(made.vectors.length, 2)
    assert.equal(made.tokens, 0)
    // The first text's vector: the mean of its pieces' vectors, of unit length again.
    const given = calls.flatMap((c) => c.texts.map((_x, i) => (i % 2 === 0 ? [1, 0] : [0, 1])))
    assert.deepEqual(made.vectors[0], meanVector(given.slice(0, pieces.length)))
    assert.ok(Math.abs(Math.hypot(...made.vectors[0]) - 1) < 1e-9)
    assert.ok(
      meanVector([
        [1, 0],
        [0, 1],
      ]).every((x) => Math.abs(x - Math.SQRT1_2) < 1e-12),
    )
    assert.deepEqual(meanVector([[3, 4]]), [3, 4])
    assert.equal(embedder.local, true)
  })

  test('its failures are the device’s, in its own words - never the provider sentences', async () => {
    for (const [err, kind] of [
      [new DeviceModelError('missing'), 'device-missing'],
      [new DeviceModelError('failed'), 'device-failed'],
      [new Error('anything'), 'device-failed'],
    ] as const) {
      const embedder = deviceEmbedder((async () => {
        throw err
      }) as typeof embedOnDevice)
      await assert.rejects(
        embedder.embed(['a'], 'query', never),
        (e: unknown) => e instanceof EmbedError && e.kind === kind,
      )
    }
    assert.match(en['ks.semFail.deviceMissing'], /not on this device/)
    assert.doesNotMatch(en['ks.semFail.deviceFailed'], /provider|key/)
  })

  test('voice messages on the device are watched like a provider’s: each failure a marker, said in the catalog’s words', async () => {
    const decode = async () => ({ samples: new Float32Array(16_000), sampleRate: 16_000 })
    const cases = [
      [new DeviceModelError('missing'), 'od.errMissing'],
      [new DeviceModelError('timeout'), 'od.errTimeout'],
      [new DeviceModelError('failed'), 'od.errFailed'],
      [new VoiceInputError('too-long'), 'voice.tooLong'],
    ] as const
    for (const [err, key] of cases) {
      const model = deviceTranscriptionModel('whisper-base', 'ru', decode, async () => {
        throw err
      }) as unknown as { doGenerate: (o: unknown) => Promise<unknown> }
      const thrown = await model
        .doGenerate({ audio: new Uint8Array(4), mediaType: 'audio/webm' })
        .catch((e: Error) => e)
      assert.ok(thrown instanceof Error)
      assert.doesNotMatch(thrown.message, /on-device model:/)
      assert.deepEqual(toUserError(thrown), { key }, thrown.message)
    }
    // A stop is passed on as it is.
    const ctl = new AbortController()
    ctl.abort()
    const model = deviceTranscriptionModel(
      'whisper-base',
      'ru',
      decode,
      async () => 'x',
    ) as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>
    }
    const stopped = await model
      .doGenerate({ audio: new Uint8Array(4), mediaType: 'audio/webm', abortSignal: ctl.signal })
      .catch((e: Error) => e)
    assert.equal((stopped as Error).name, 'AbortError')
  })

  test('dictation on the device: the bound by the recording’s length, the failure in words', async () => {
    const decode = async () => ({ samples: new Float32Array(16_000 * 10), sampleRate: 16_000 })
    let bound = 0
    const dictate = transcribeOnDeviceWith('whisper-small', 'ru', t, decode, async (...args) => {
      bound = args[4]
      throw new DeviceModelError('timeout')
    })
    const blob = new Blob([new Uint8Array(4)])
    const err = await dictate({ blob } as never, { lang: 'ru', signal: never }).catch(
      (e: Error) => e,
    )
    assert.equal(bound, transcribeBoundMs('whisper-small', 10))
    assert.equal((err as Error).message, t('voice.failed', { reason: t('od.sttTimeout') }))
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
    assert.equal(readRequest({ rid: 1, op: 'unload', model: DEVICE_EMBEDDING_MODEL }), undefined)
    const yes = { model: 'whisper-base', bytes: modelBytes('whisper-base') }
    assert.deepEqual(
      readRequest({ rid: 2, op: 'download', model: 'whisper-base', consent: yes, extra: 1 }),
      { rid: 2, op: 'download', model: 'whisper-base', consent: yes },
    )
    const samples = new Float32Array(4)
    assert.deepEqual(
      readRequest({ rid: 3, op: 'transcribe', model: 'whisper-base', samples, language: '<|en|>' }),
      { rid: 3, op: 'transcribe', model: 'whisper-base', samples },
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
    // Said plainly - also for a backup restored on a device without the model.
    assert.match(en['ks.semOffDevice'], /another device/)
    assert.match(en['od.sttAbsent'], /another device/)
  })

  test('the app saves the device only from the person’s choice, and resolves it apart from the providers', () => {
    const app = src('App.tsx')
    assert.match(app, /resolveDeviceSemantic\(\{ on: semanticOn, state: deviceEmbed\.state \}\)/)
    assert.match(app, /on: semanticOn && !semanticDevice,/)
    assert.equal(app.match(/semanticEngine: 'device'/g)?.length, 3)
  })

  test('speech to text on the device only while its model is here - never a provider instead', () => {
    const voice = src('state/use-voice.ts')
    assert.match(
      voice,
      /onDevice \? \(deviceReady \? \{ device: deviceModel \} : undefined\) : sttChoice/,
    )
  })

  test('deleting a model is asked first, saying what it turns off', () => {
    // The question is the React package's `<DeviceModels>` (Delete asks in the row; only its
    // confirm calls `onDelete` - its tests/device-models.test.ts), in the app's words.
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.equal(ui.match(/deleteDeviceModel\(/g)?.length, 1)
    assert.match(
      ui,
      /onDelete: async \(id\) => \{\s+if \(isDeviceModelId\(id\)\) await deleteDeviceModel\(id\)/,
    )
    assert.match(ui, /onDelete=\{rows\.onDelete\}/)
    assert.match(
      ui,
      /embeddings: 'od\.deleteAskSearch',\s+transcription: 'od\.deleteAskVoice',\s+image: 'od\.deleteAskImages',/,
    )
    assert.match(ui, /t\(deleteAskOf\(DEVICE_MODELS\[id\]\)/)
    assert.match(en['od.deleteAskImages'], /no provider takes over/)
    assert.match(en['od.deleteAskSearch'], /Search by meaning turns off/)
  })

  test('the consent says what stays and what goes: the recording and the text stay, the transcript and the found passages go to the chat’s model', () => {
    assert.match(en['od.consentWhat'], /not sent anywhere/)
    assert.match(en['od.consentWhat'], /chat’s model/)
    assert.doesNotMatch(en['od.consentWhat'], /nothing you index or say leaves/)
  })

  test('Search by meaning’s lead says what it needs: a provider that makes embeddings OR a model on this device - and that it is off until turned on', () => {
    assert.match(
      en['ks.semLead'],
      /a connected provider that makes embeddings, or a model downloaded to this device/,
    )
    assert.match(en['ks.semLead'], /off until you turn it on/)
  })
})
