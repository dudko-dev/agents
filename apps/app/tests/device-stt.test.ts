import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  DEVICE_MODELS,
  DEVICE_STT_MODELS,
  GB,
  UNKNOWN_GPU_MEMORY,
  deviceFit,
  gpuMemoryFits,
  modelBytes,
  sttHears,
  modelUrls,
  sttLanguage,
  transcribeBoundMs,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import {
  GRANITE_PROMPT,
  MODEL_CLASS,
  MOONSHINE_FRAME,
  PIECE_SECONDS,
  STT_RATE,
  loadTranscriber,
  paddedToBlocks,
  piecesOf,
  voxtralChunkStarts,
  type Runtime,
} from '../src/device-models/stt.ts'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  probeWebgpu,
  resetDeviceModelsForTests,
  webgpuAbility,
} from '../src/device-models/client.ts'

/**
 * Speech to text on this device, model by model (`stt.ts`, the catalogue's T0 wave): each adapter
 * on a FAKE runtime that records what transformers.js would be asked - which class loads it, at
 * which revision, what each call is given. The same adapters ran on the real runtime in Node
 * (2026-12-06): Moonshine base and Parakeet CTC 0.6B on their pinned weights transcribed the JFK
 * clip; Granite Speech and Voxtral Realtime ran end to end on onnx-internal-testing's tiny models.
 */

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

interface Call {
  what: string
  args: unknown[]
}

/** A tensor as the adapters use it: dims and a slice that records its range. */
const tensor = (dims: number[], tag = 'ids') => ({
  dims,
  tag,
  slice: (...ranges: unknown[]) => ({ dims, tag: `${tag}:slice`, ranges, slice: () => undefined }),
})

const fakeRuntime = (calls: Call[], opts: { pipeText?: (audio: Float32Array) => string } = {}) => {
  const loader = (what: string, made: () => unknown) => ({
    from_pretrained: async (...args: unknown[]) => {
      calls.push({ what: `${what}.from_pretrained`, args })
      return made()
    },
  })
  const granite = Object.assign(
    async (text: string, audio: Float32Array) => {
      calls.push({ what: 'processor', args: [text, audio] })
      return { input_ids: tensor([1, 40]), input_features: 'features' }
    },
    {
      feature_extractor: { config: { melspec_kwargs: { hop_length: 160 } } },
      tokenizer: {
        apply_chat_template: (messages: unknown, options: unknown) => {
          calls.push({ what: 'apply_chat_template', args: [messages, options] })
          return 'USER: <|audio|>…'
        },
      },
      batch_decode: (ids: unknown, options: unknown) => {
        calls.push({ what: 'batch_decode', args: [ids, options] })
        return [' words ']
      },
    },
  )
  const voxtral = Object.assign(
    async (audio: Float32Array, options: { is_first_audio_chunk: boolean }) => {
      calls.push({ what: 'processor', args: [audio.length, options] })
      return options.is_first_audio_chunk
        ? { input_ids: tensor([1, 39]), input_features: 'first' }
        : { input_features: `chunk@${audio.length}` }
    },
    {
      num_samples_first_audio_chunk: 9_000,
      num_samples_per_audio_chunk: 1_680,
      num_mel_frames_first_audio_chunk: 56,
      audio_length_per_tok: 8,
      raw_audio_length_per_tok: 1_280,
      num_right_pad_tokens: 17,
      feature_extractor: { config: { hop_length: 160, win_length: 400, n_fft: 400 } },
      batch_decode: (ids: unknown, options: unknown) => {
        calls.push({ what: 'batch_decode', args: [ids, options] })
        return [' bonjour ']
      },
    },
  )
  let processor: unknown = 'processor'
  const generator = (config?: unknown) => ({
    config,
    generate: async (options: Record<string, unknown>) => {
      const features = options.input_features as AsyncIterable<unknown> | undefined
      const fed: unknown[] = []
      if (features && typeof features === 'object' && Symbol.asyncIterator in features)
        for await (const f of features) fed.push(f)
      calls.push({ what: 'generate', args: [{ ...options, fed }] })
      return tensor([1, 60], 'out')
    },
  })
  return {
    calls,
    setProcessor: (p: 'granite' | 'voxtral') => (processor = p === 'granite' ? granite : voxtral),
    tf: {
      AutoTokenizer: loader('AutoTokenizer', () => 'tokenizer'),
      AutoProcessor: loader('AutoProcessor', () => processor),
      AutoModelForSpeechSeq2Seq: loader('AutoModelForSpeechSeq2Seq', () => 'seq2seq'),
      AutoModelForCTC: loader('AutoModelForCTC', () => 'ctc'),
      GraniteSpeechForConditionalGeneration: loader('Granite', () =>
        generator({ encoder_config: { context_size: 200 } }),
      ),
      VoxtralRealtimeForConditionalGeneration: loader('Voxtral', () => generator()),
      AutomaticSpeechRecognitionPipeline: class {
        constructor(parts: Record<string, unknown>) {
          calls.push({ what: 'pipeline', args: [parts] })
          return Object.assign(
            async (audio: Float32Array, options?: unknown) => {
              calls.push({ what: 'pipe', args: [audio.length, options] })
              return { text: opts.pipeText?.(audio) ?? ' heard ' }
            },
            { dispose: async () => calls.push({ what: 'dispose', args: [] }) },
          )
        }
      },
    } as unknown as Runtime,
  }
}

const REV = { revision: 'r' }
const MODEL = { revision: 'r', dtype: 'q8', device: 'wasm' }
const seconds = (n: number) => new Float32Array(Math.round(n * STT_RATE))

describe('the adapters, model by model', () => {
  test('each kind loads through its own class of transformers.js', () => {
    assert.deepEqual(MODEL_CLASS, {
      whisper: 'AutoModelForSpeechSeq2Seq',
      moonshine: 'AutoModelForSpeechSeq2Seq',
      'moonshine-streaming': 'AutoModelForSpeechSeq2Seq',
      'cohere-asr': 'AutoModelForSpeechSeq2Seq',
      'parakeet-ctc': 'AutoModelForCTC',
      'granite-speech': 'GraniteSpeechForConditionalGeneration',
      'voxtral-realtime': 'VoxtralRealtimeForConditionalGeneration',
    })
    // Every model of speech to text names its kind (Whisper by default).
    for (const id of DEVICE_STT_MODELS) {
      const arch = DEVICE_MODELS[id].arch ?? 'whisper'
      assert.ok(
        arch === 'parakeet-tdt' ||
          arch === 'canary' ||
          arch === 'nemotron' ||
          arch === 'qwen3-asr' ||
          MODEL_CLASS[arch],
        id,
      )
    }
  })

  test('Whisper: the pipeline, told the language, cutting long audio itself', async () => {
    const f = fakeRuntime([])
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['whisper-base'], REV, MODEL)
    assert.equal(await t.run(seconds(3), 'ru'), 'heard')
    const pipe = f.calls.filter((c) => c.what === 'pipe')
    assert.deepEqual(pipe[0]!.args[1], {
      task: 'transcribe',
      language: 'ru',
      chunk_length_s: 30,
      stride_length_s: 5,
    })
    // Every part at the pinned revision; the model with its dtype and device.
    for (const c of f.calls.filter((c) => c.what.endsWith('.from_pretrained')))
      assert.equal(c.args[0], 'onnx-community/whisper-base')
    assert.deepEqual(
      f.calls.find((c) => c.what === 'AutoModelForSpeechSeq2Seq.from_pretrained')!.args[1],
      MODEL,
    )
  })

  test('Moonshine: English, no language given, a long recording in 30-second pieces', async () => {
    let n = 0
    const f = fakeRuntime([], { pipeText: () => ` part${++n} ` })
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['moonshine-base'], REV, MODEL)
    assert.equal(await t.run(seconds(70), 'de'), 'part1 part2 part3')
    const pipe = f.calls.filter((c) => c.what === 'pipe')
    assert.deepEqual(
      pipe.map((c) => c.args),
      [
        [30 * STT_RATE, undefined],
        [30 * STT_RATE, undefined],
        [10 * STT_RATE, undefined],
      ],
    )
  })

  test('Moonshine Streaming: the Moonshine pipeline, each piece padded with silence to whole 5 ms frames', async () => {
    const m = DEVICE_MODELS['moonshine-streaming-small']
    assert.equal(m.arch, 'moonshine-streaming')
    assert.equal(MODEL_CLASS['moonshine-streaming'], 'AutoModelForSpeechSeq2Seq')
    // 80 samples at 16 kHz: its encoder reshapes the samples into 5 ms frames (the pinned JFK clip
    // 37 samples short of a frame was refused by it on 2026-12-07; padded, word for word).
    assert.equal(MOONSHINE_FRAME, (5 * STT_RATE) / 1000)
    const heard: Float32Array[] = []
    const f = fakeRuntime([], { pipeText: (a) => (heard.push(a), ` p${heard.length} `) })
    const t = await loadTranscriber(f.tf, m, REV, MODEL)
    const recording = seconds(31)
    const odd = recording.subarray(0, recording.length - 37)
    odd.fill(0.25)
    assert.equal(await t.run(odd), 'p1 p2')
    assert.deepEqual(
      heard.map((a) => a.length),
      [30 * STT_RATE, STT_RATE],
    )
    // The padding is silence after the speech, which stays as it was.
    const last = heard[1]!
    assert.equal(last[STT_RATE - 38], 0.25)
    assert.deepEqual([...last.subarray(STT_RATE - 37)], new Array(37).fill(0))
    assert.ok(f.calls.some((c) => c.what === 'AutoModelForSpeechSeq2Seq.from_pretrained'))
    // Moonshine base takes its samples as they are.
    heard.length = 0
    const base = await loadTranscriber(f.tf, DEVICE_MODELS['moonshine-base'], REV, MODEL)
    await base.run(odd.subarray(0, 1_000))
    assert.equal(heard[0]!.length, 1_000)
  })

  test('Parakeet CTC: the CTC class, pieces, and empty pieces leave no gap', async () => {
    const f = fakeRuntime([], { pipeText: (a) => (a.length > STT_RATE * 20 ? 'one' : '  ') })
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['parakeet-ctc-0.6b'], REV, MODEL)
    assert.equal(await t.run(seconds(45)), 'one')
    assert.ok(f.calls.some((c) => c.what === 'AutoModelForCTC.from_pretrained'))
    assert.ok(!f.calls.some((c) => c.what === 'AutoModelForSpeechSeq2Seq.from_pretrained'))
  })

  test('Cohere Transcribe: the language it is given (English when none), whole recording', async () => {
    const f = fakeRuntime([])
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['cohere-transcribe'], REV, MODEL)
    await t.run(seconds(90), 'fr')
    await t.run(seconds(5))
    const pipe = f.calls.filter((c) => c.what === 'pipe')
    assert.deepEqual(pipe[0]!.args, [90 * STT_RATE, { language: 'fr', max_new_tokens: 1024 }])
    assert.deepEqual(pipe[1]!.args[1], { language: 'en', max_new_tokens: 1024 })
  })

  test('Granite Speech: its chat prompt, each piece padded to whole encoder blocks, only what it wrote', async () => {
    const f = fakeRuntime([])
    f.setProcessor('granite')
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['granite-speech-2b'], REV, MODEL)
    assert.equal(await t.run(seconds(35)), 'words words')
    const template = f.calls.find((c) => c.what === 'apply_chat_template')!
    assert.deepEqual(template.args, [
      [{ role: 'user', content: GRANITE_PROMPT }],
      { add_generation_prompt: true, tokenize: false },
    ])
    // 200 frames of context, two mel frames each, 160 samples a frame: blocks of 64,000 samples.
    const audio = f.calls.filter((c) => c.what === 'processor').map((c) => c.args[1])
    assert.deepEqual(
      audio.map((a) => (a as Float32Array).length),
      [64_000 * 8, 64_000 * 2],
    )
    const gen = f.calls.find((c) => c.what === 'generate')!.args[0] as Record<string, unknown>
    assert.equal(gen.max_new_tokens, 400)
    const decoded = f.calls.find((c) => c.what === 'batch_decode')!.args
    assert.deepEqual((decoded[0] as { ranges: unknown[] }).ranges, [null, [40, null]])
    assert.deepEqual(decoded[1], { skip_special_tokens: true })
  })

  test('Voxtral Realtime: streamed chunk by chunk with the silence it needs, only what it wrote', async () => {
    const f = fakeRuntime([])
    f.setProcessor('voxtral')
    const t = await loadTranscriber(f.tf, DEVICE_MODELS['voxtral-mini-realtime'], REV, MODEL)
    assert.equal(await t.run(seconds(1)), 'bonjour')
    const processed = f.calls.filter((c) => c.what === 'processor').map((c) => c.args)
    // The first chunk as the first, every other as a later one.
    assert.deepEqual(processed[0], [9_000, { is_streaming: true, is_first_audio_chunk: true }])
    assert.ok(processed.slice(1).every((a) => a[0] === 1_680))
    const gen = f.calls.find((c) => c.what === 'generate')!.args[0] as Record<string, unknown>
    // 1 s + 17 tokens of silence (17 × 1,280 samples).
    const length = STT_RATE + 17 * 1_280
    const starts = voxtralChunkStarts(length, {
      num_mel_frames_first_audio_chunk: 56,
      audio_length_per_tok: 8,
      num_samples_per_audio_chunk: 1_680,
      hop: 160,
      window: 400,
    })
    assert.equal((gen.fed as unknown[]).length, 1 + starts.length)
    assert.equal((gen.fed as unknown[])[0], 'first')
    assert.equal(gen.max_new_tokens, Math.ceil((length / STT_RATE) * 13) + 16)
    assert.equal((gen.input_ids as { tag: string }).tag, 'ids')
    const decoded = f.calls.find((c) => c.what === 'batch_decode')!.args
    assert.deepEqual((decoded[0] as { ranges: unknown[] }).ranges, [null, [39, null]])
  })
})

describe('the pieces', () => {
  test('piecesOf: 30-second pieces, the last shorter; a short one whole', () => {
    assert.equal(PIECE_SECONDS, 30)
    assert.deepEqual(
      piecesOf(seconds(61)).map((p) => p.length),
      [480_000, 480_000, 16_000],
    )
    assert.equal(piecesOf(seconds(30)).length, 1)
    assert.equal(piecesOf(new Float32Array(0)).length, 1)
  })
  test('paddedToBlocks: up to a whole block with silence, the speech kept; a whole one as it is', () => {
    const p = new Float32Array([1, 2, 3])
    assert.deepEqual([...paddedToBlocks(p, 4)], [1, 2, 3, 0])
    assert.equal(paddedToBlocks(new Float32Array(8), 4).length, 8)
    assert.equal(paddedToBlocks(p, 0), p)
  })
  test('voxtralChunkStarts: one per text token, half a window before its frame, within the audio', () => {
    const p = {
      num_mel_frames_first_audio_chunk: 56,
      audio_length_per_tok: 8,
      num_samples_per_audio_chunk: 1_680,
      hop: 160,
      window: 400,
    }
    const starts = voxtralChunkStarts(20_000, p)
    assert.equal(starts[0], 56 * 160 - 200)
    assert.equal(starts[1]! - starts[0]!, 8 * 160)
    assert.ok(starts.every((s) => s + 1_680 <= 20_000))
    assert.deepEqual(voxtralChunkStarts(8_000, p), [])
  })
})

describe('the catalogue of speech to text', () => {
  const desktop: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
    webgpu: true,
    f16: true,
    memoryGb: 8,
  }
  test('every model a separate choice, each with its languages and how it hears', () => {
    assert.deepEqual(DEVICE_STT_MODELS, [
      'whisper-base',
      'whisper-small',
      'whisper-large-v3-turbo',
      'moonshine-base',
      'moonshine-streaming-small',
      'parakeet-ctc-0.6b',
      'parakeet-tdt-0.6b-v3',
      'canary-1b-v2',
      'nemotron-3.5-asr',
      'cohere-transcribe',
      'granite-speech-2b',
      'voxtral-mini-realtime',
      'qwen3-asr-0.6b',
    ])
    // ISO 639 codes: two letters, or three where there are none (Qwen3-ASR's Cantonese `yue`,
    // Filipino `fil`) - each a name `Intl.DisplayNames` knows.
    for (const id of DEVICE_STT_MODELS) {
      const langs = DEVICE_MODELS[id].languages
      if (langs) for (const l of langs) assert.match(l, /^[a-z]{2,3}$/, `${id}: ${l}`)
    }
    assert.deepEqual(sttHears('moonshine-base', 'ru'), { kind: 'english' })
    assert.deepEqual(sttHears('parakeet-ctc-0.6b', 'ru'), { kind: 'english' })
    assert.deepEqual(sttHears('granite-speech-2b', 'ru'), { kind: 'auto' })
    assert.deepEqual(sttHears('parakeet-tdt-0.6b-v3', 'ru'), { kind: 'auto' })
    assert.deepEqual(sttHears('voxtral-mini-realtime', 'ru'), { kind: 'auto' })
    assert.deepEqual(sttHears('cohere-transcribe', 'pl'), { kind: 'given', language: 'pl' })
    assert.deepEqual(sttHears('cohere-transcribe', 'ru'), { kind: 'given', language: 'en' })
    assert.deepEqual(sttHears('whisper-base', 'ru'), { kind: 'given', language: 'ru' })
  })
  test('sttLanguage: Whisper the app’s, Cohere one of its 14 or English, the others none', () => {
    assert.equal(sttLanguage('whisper-small', 'pt-BR'), 'pt')
    assert.equal(sttLanguage('cohere-transcribe', 'zh-CN'), 'zh')
    assert.equal(sttLanguage('cohere-transcribe', 'uk'), 'en')
    for (const id of ['moonshine-base', 'parakeet-ctc-0.6b', 'granite-speech-2b'] as const)
      assert.equal(sttLanguage(id, 'de'), undefined)
    assert.equal(DEVICE_MODELS['cohere-transcribe'].languages?.length, 14)
    assert.equal(DEVICE_MODELS['voxtral-mini-realtime'].languages?.length, 13)
  })
  test('where each runs: the small ones on WebAssembly, the big ones on the graphics chip only', () => {
    assert.equal(DEVICE_MODELS['moonshine-base'].device, 'wasm')
    assert.equal(DEVICE_MODELS['parakeet-ctc-0.6b'].device, 'wasm')
    for (const id of ['cohere-transcribe', 'granite-speech-2b', 'voxtral-mini-realtime'] as const)
      assert.equal(deviceFit(id, { ...desktop, webgpu: false }), 'no-webgpu')
  })
  test('Moonshine Streaming in the catalogue: English, on WebAssembly, the 8-bit pair at a pinned commit', () => {
    const m = DEVICE_MODELS['moonshine-streaming-small']
    assert.equal(m.repo, 'Workmind/moonshine-streaming-small-ONNX')
    assert.equal(m.revision, 'bfd8beba2893ce694f67ce7c7424843ba3ae91eb')
    assert.equal(m.license, 'MIT')
    assert.equal(m.device, 'wasm')
    assert.equal(m.dtype, 'q8')
    assert.deepEqual(m.languages, ['en'])
    assert.deepEqual(sttHears('moonshine-streaming-small', 'ru'), { kind: 'english' })
    assert.equal(sttLanguage('moonshine-streaming-small', 'de'), undefined)
    assert.deepEqual(
      m.files.filter((f) => f.path.endsWith('.onnx')).map((f) => f.path),
      ['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'],
    )
    assert.equal(modelBytes(m), 169_517_852)
    assert.equal(deviceFit('moonshine-streaming-small', { ...desktop, webgpu: false }), 'ok')
    assert.ok(
      transcribeBoundMs('moonshine-streaming-small', 60) > transcribeBoundMs('moonshine-base', 60),
    )
  })

  test('Moonshine Streaming: only its pinned addresses, and only after a yes to it at its size', () => {
    const m = DEVICE_MODELS['moonshine-streaming-small']
    const urls = modelUrls(m)
    for (const url of urls) {
      assert.match(
        url,
        /^https:\/\/huggingface\.co\/Workmind\/moonshine-streaming-small-ONNX\/resolve\/bfd8beba2893ce694f67ce7c7424843ba3ae91eb\//,
      )
      assert.ok(isModelFileUrl(m, url), url)
      assert.ok(!isModelFileUrl(m, url.replace(m.revision, 'main')), url)
      assert.ok(!isModelFileUrl(DEVICE_MODELS['moonshine-base'], url), url)
    }
    // A file of the repository it does not list (the 32-bit decoder) is not one of its addresses.
    assert.ok(!isModelFileUrl(m, urls[0]!.replace('config.json', 'onnx/decoder_model_merged.onnx')))
    assert.ok(!isModelFileUrl({ ...m, revision: 'main' }, urls[0]!.replace(m.revision, 'main')))
    const bytes = modelBytes(m)
    assert.ok(consentHolds(m, { model: m.id, bytes }))
    assert.ok(!consentHolds(m, undefined))
    assert.ok(!consentHolds(m, { model: 'moonshine-base', bytes }))
    assert.ok(!consentHolds(m, { model: m.id, bytes: modelBytes('moonshine-base') }))
  })
  test('Granite: offered only where the adapter has shader-f16 - not known is no', () => {
    assert.equal(deviceFit('granite-speech-2b', desktop), 'ok')
    assert.equal(deviceFit('granite-speech-2b', { ...desktop, f16: false }), 'no-f16')
    const { f16: _, ...unknown } = desktop
    assert.equal(deviceFit('granite-speech-2b', unknown), 'no-f16')
    // The others do 32-bit math: no shader-f16 needed.
    assert.equal(deviceFit('cohere-transcribe', { ...desktop, f16: false }), 'ok')
  })
  test('the heavy ones: graphics memory judged as a chat model’s, said on the row', () => {
    for (const id of ['cohere-transcribe', 'granite-speech-2b', 'voxtral-mini-realtime'] as const)
      assert.ok((DEVICE_MODELS[id].gpuMemory ?? 0) >= modelBytes(id), id)
    // 8 GB said: half is 4 GB - Voxtral's 3.5 GB fits.
    assert.equal(deviceFit('voxtral-mini-realtime', desktop), 'ok')
    // 4 GB: only 2 GB - Cohere (2.5 GB) and Voxtral do not; Granite (2 GB) does.
    const four = { ...desktop, memoryGb: 4 }
    assert.equal(deviceFit('voxtral-mini-realtime', four), 'too-big')
    assert.equal(deviceFit('cohere-transcribe', four), 'too-big')
    assert.equal(deviceFit('granite-speech-2b', four), 'ok')
    // The browser does not say: up to 2 GB, as for the chat models.
    const { memoryGb: _, ...unsaid } = desktop
    assert.equal(UNKNOWN_GPU_MEMORY, 2 * GB)
    assert.equal(deviceFit('voxtral-mini-realtime', unsaid), 'too-big')
    assert.equal(deviceFit('granite-speech-2b', unsaid), 'ok')
    // A small graphics chip (maxBufferSize under 1 GB): none of them.
    assert.equal(gpuMemoryFits(GB, { ...desktop, gpuBuffer: 256 * 1024 * 1024 }), false)
    assert.equal(gpuMemoryFits(GB, { ...desktop, gpuBuffer: 4 * GB }), true)
  })
  test('bounds: each model its own, longer for the heavy ones', () => {
    assert.equal(transcribeBoundMs('whisper-base', 10), 90_000)
    assert.equal(transcribeBoundMs('moonshine-base', 10), 80_000)
    assert.equal(transcribeBoundMs('voxtral-mini-realtime', 10), 320_000)
    assert.ok(transcribeBoundMs('parakeet-ctc-0.6b', 60) > transcribeBoundMs('moonshine-base', 60))
  })
  test('Parakeet: CC-BY-4.0 with its attribution, on the row and in the consent', () => {
    assert.equal(DEVICE_MODELS['parakeet-ctc-0.6b'].license, 'CC-BY-4.0')
    assert.match(DEVICE_MODELS['parakeet-ctc-0.6b'].attribution ?? '', /NVIDIA/)
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /model\.attribution \? \[t\('od\.attribution'/)
    assert.match(ui, /data-testid="device-attribution"/)
  })
  test('the row says the languages: English only, the list, or about 100', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(
      ui,
      /model\.kind === 'transcription' \|\| model\.tts \|\| model\.clone\s+\? \[languagesNote\(model, t, locale\)\]/,
    )
    assert.match(ui, /t\('od\.englishOnly'\)/)
    assert.match(ui, /t\('od\.languagesMany'\)/)
    assert.match(ui, /memoryBytes: model\.gpuMemory/)
  })
})

describe('the gate stays closed', () => {
  test('the worker: a model of 16-bit math asks the adapter for shader-f16 before anything loads', () => {
    const worker = src('device-models/worker-main.ts')
    assert.match(worker, /if \(!adapter\?\.features\?\.has\('shader-f16'\)\) throw new NoGpu\(\)/)
    const kept = worker.indexOf('await needsF16(m)')
    assert.ok(kept > 0)
    assert.ok(kept < worker.indexOf('const tf = await loadRuntime(m.device)\n    // Built'))
    // Speech to text only through the adapters; no other path to a pipeline.
    assert.match(worker, /await loadTranscriber\(tf as unknown as Runtime, m, options, model\)/)
    assert.doesNotMatch(worker, /AutomaticSpeechRecognitionPipeline/)
  })
  test('the probe reads shader-f16 and maxBufferSize from the adapter itself', async () => {
    resetDeviceModelsForTests()
    await probeWebgpu({
      gpu: {
        requestAdapter: async () => ({
          features: new Set(['shader-f16']),
          limits: { maxBufferSize: 4 * GB },
        }),
      },
    })
    assert.deepEqual(webgpuAbility(), { f16: true, gpuBuffer: 4 * GB })
    resetDeviceModelsForTests()
    await probeWebgpu({ gpu: { requestAdapter: async () => ({}) } })
    assert.deepEqual(webgpuAbility(), { f16: false })
    resetDeviceModelsForTests()
    await probeWebgpu({ gpu: { requestAdapter: async () => null } })
    assert.deepEqual(webgpuAbility(), { f16: false })
    resetDeviceModelsForTests()
  })
  test('Voice’s picker lists the models on this device (and the one chosen), the rest below it', () => {
    const voice = src('ui/settings/VoiceSection.tsx')
    assert.match(voice, /id === voice\.deviceSttModel \|\| sttStates\[id\] === 'ready'/)
    assert.match(voice, /\{sttHere\.map\(\(id\) =>/)
    assert.match(voice, /<DeviceModel key=\{sttOthers\.join\('\|'\)\} ids=\{sttOthers\} \/>/)
  })
})
