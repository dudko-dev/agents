import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  DEVICE_MODELS,
  DEVICE_TTS_MODELS,
  deviceFit,
  modelBytes,
  sayBoundMs,
  ttsSpeaks,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import { SAY_MAX_CHARS, readRequest, readResponse } from '../src/device-models/protocol.ts'
import {
  SUPERTONIC_SPEED,
  SUPERTONIC_STEPS,
  loadSayer,
  supertonicTag,
  supertonicText,
  type Runtime,
} from '../src/device-models/tts.ts'
import { byModelLanguage, synthesizeWithModel } from '../src/agent/voice.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'

/**
 * Reading aloud ON THIS DEVICE in a voice of the model's own (Supertonic 3): the adapter on a fake
 * runtime, the worker's messages, the voice files it may read, the page's reader (pieces, one WAV,
 * other languages to the device's voice), the setting and Settings → Voice. The adapter ran on the
 * real runtime in Node on 2026-12-06 with the pinned weights: English, Russian and an unknown
 * language read (44.1 kHz), and Moonshine base transcribed the English back word for word.
 */

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const M = DEVICE_MODELS['supertonic-3']

const fakeRuntime = (calls: { what: string; args: unknown[] }[], audio?: unknown) =>
  ({
    AutoTokenizer: {
      from_pretrained: async (...args: unknown[]) => {
        calls.push({ what: 'tokenizer', args })
        return 'tokenizer'
      },
    },
    AutoModelForTextToWaveform: {
      from_pretrained: async (...args: unknown[]) => {
        calls.push({ what: 'model', args })
        return 'model'
      },
    },
    TextToAudioPipeline: class {
      constructor(parts: Record<string, unknown>) {
        calls.push({ what: 'pipeline', args: [parts] })
        return Object.assign(
          async (text: string, options: unknown) => {
            calls.push({ what: 'pipe', args: [text, options] })
            return audio ?? { audio: new Float32Array([0.1, -0.2]), sampling_rate: 44_100 }
          },
          { dispose: async () => undefined },
        )
      }
    },
  }) as unknown as Runtime

describe('the adapter (Supertonic)', () => {
  test('its pipeline, the text in its language’s tag, the preset as its style, its card’s settings', async () => {
    const calls: { what: string; args: unknown[] }[] = []
    const sayer = await loadSayer(fakeRuntime(calls), M, { revision: 'r' }, { revision: 'r' })
    const voice = new Float32Array(128)
    const out = await sayer.say('Hello there.', voice, 'de')
    assert.equal(out.rate, 44_100)
    assert.deepEqual([...out.audio], [...new Float32Array([0.1, -0.2])])
    const pipe = calls.find((c) => c.what === 'pipe')!
    assert.equal(pipe.args[0], '<de>Hello there.</de>')
    assert.deepEqual(pipe.args[1], {
      speaker_embeddings: voice,
      num_inference_steps: SUPERTONIC_STEPS,
      speed: SUPERTONIC_SPEED,
    })
    assert.deepEqual(
      calls.filter((c) => c.what !== 'pipe' && c.what !== 'pipeline').map((c) => c.args),
      [
        [M.repo, { revision: 'r' }],
        [M.repo, { revision: 'r' }],
      ],
    )
    // A language it has not: `na`; none known: `na`.
    await sayer.say('x', voice, 'zz')
    await sayer.say('x', voice)
    assert.deepEqual(
      calls.filter((c) => c.what === 'pipe').map((c) => c.args[0]),
      ['<de>Hello there.</de>', '<na>x</na>', '<na>x</na>'],
    )
  })
  test('tags in the text itself are taken out (a piece cannot switch its language)', () => {
    assert.equal(supertonicText('a <ru>b</ru> c', 'en'), '<en>a  b  c</en>')
    assert.equal(supertonicTag(['en', 'ru'], 'ru'), 'ru')
    assert.equal(supertonicTag(['en', 'ru'], 'fr'), 'na')
  })
  test('no audio from the runtime is a failure, never silence', async () => {
    const sayer = await loadSayer(fakeRuntime([], { audio: [1, 2] }), M, {}, {})
    await assert.rejects(sayer.say('x', new Float32Array(1), 'en'), /no audio/)
  })
  test('only a model of preset voices', async () => {
    await assert.rejects(
      loadSayer(fakeRuntime([]), DEVICE_MODELS['chatterbox'], {}, {}),
      /not a model of preset voices/,
    )
  })
})

describe('the catalogue', () => {
  test('Supertonic 3: OpenRAIL-M with its use restrictions, 31 languages, ten voices among its files, on WebAssembly', () => {
    assert.deepEqual(DEVICE_TTS_MODELS, [
      'supertonic-3',
      'kokoro-82m-en',
      'qwen3-tts-0.6b',
      'voxcpm2',
      'kitten-tts-2-mini-en',
      'phonon-31m-en',
    ])
    assert.equal(M.kind, 'speech')
    assert.equal(M.license, 'OpenRAIL-M')
    assert.equal(M.useRestrictions, true)
    assert.equal(M.languages?.length, 31)
    assert.equal(M.device, 'wasm')
    assert.equal(M.voices?.length, 10)
    for (const v of M.voices ?? [])
      assert.ok(
        M.files.some((f) => f.path === `voices/${v}.bin`),
        v,
      )
    // The card's advice on WebAssembly: the denoiser at 8 bits, never the vocoder.
    assert.deepEqual(M.dtype, {
      text_encoder: 'fp32',
      latent_denoiser: 'q8',
      voice_decoder: 'fp32',
    })
    assert.equal(modelBytes('supertonic-3'), 207_884_589)
    const desktop: DeviceAbility = {
      webAssembly: true,
      simd: true,
      worker: true,
      caches: true,
      ios: false,
    }
    assert.equal(deviceFit('supertonic-3', desktop), 'ok')
    // 198 MB: under an iPhone's 200 MB, with the warning.
    assert.equal(deviceFit('supertonic-3', { ...desktop, ios: true }), 'heavy')
  })
  test('the languages it reads; a bound for a piece', () => {
    assert.equal(ttsSpeaks('supertonic-3', 'ru'), true)
    assert.equal(ttsSpeaks('supertonic-3', 'pt-BR'), true)
    assert.equal(ttsSpeaks('supertonic-3', 'be'), false)
    assert.equal(sayBoundMs(100), 190_000)
  })
})

describe('the messages', () => {
  test('a request to read: a piece within the bound, a voice by its name only, a language code', () => {
    const ok = { rid: 1, op: 'say', model: 'supertonic-3', text: 'Hi.', voice: 'F1' }
    assert.deepEqual(readRequest(ok), ok)
    assert.deepEqual(readRequest({ ...ok, language: 'ru' }), { ...ok, language: 'ru' })
    assert.deepEqual(readRequest({ ...ok, language: '../x' }), ok)
    for (const bad of [
      { ...ok, text: '' },
      { ...ok, text: '   ' },
      { ...ok, text: 'x'.repeat(SAY_MAX_CHARS + 1) },
      { ...ok, voice: '../../etc' },
      { ...ok, voice: 'voices/F1.bin' },
      { ...ok, voice: '' },
      { ...ok, voice: 1 },
    ])
      assert.equal(readRequest(bad), undefined, JSON.stringify(bad))
  })
  test('an answer: its rate within 8-48 kHz, at most two minutes of samples at that rate', () => {
    const r = readResponse({ rid: 1, op: 'ok', audio: new Float32Array(10), rate: 44_100 })
    assert.equal(r?.op === 'ok' && r.rate, 44_100)
    const long = readResponse({
      rid: 1,
      op: 'ok',
      audio: new Float32Array(44_100 * 121),
      rate: 44_100,
    })
    assert.equal(long?.op === 'ok' && long.audio, undefined)
    const odd = readResponse({ rid: 1, op: 'ok', audio: new Float32Array(10), rate: 1e9 })
    assert.equal(odd?.op === 'ok' && odd.rate, undefined)
  })
})

describe('the worker', () => {
  const worker = src('device-models/worker-main.ts')
  test('reads only a voice the catalogue lists, from the cache at the pinned address', () => {
    assert.match(worker, /if \(!m\.voices\?\.includes\(voice\)\) throw new Missing\(\)/)
    // Phonon's voices by name, each its own file (`PHONON_VOICES`); every other model's by its name.
    assert.match(
      worker,
      /const path = m\.tts === 'phonon' \? phononVoiceFile\(voice\) : `voices\/\$\{voice\}\.bin`/,
    )
    assert.match(worker, /\(await openCache\(\)\)\.match\(modelFileUrl\(m, path\)\)/)
  })
  test('a kept model of preset voices, on its own device; the clone path refuses it', () => {
    const sayer = worker.slice(worker.indexOf('const sayerOf'), worker.indexOf('const presetVoice'))
    assert.match(sayer, /if \(m\.kind !== 'speech' \|\| !m\.tts\) throw new Missing\(\)/)
    assert.match(
      sayer,
      /if \(!\(await modelKept\(m, await openCache\(\)\)\)\) throw new Missing\(\)/,
    )
    assert.match(sayer, /await loadRuntime\(m\.device\)/)
    assert.ok(sayer.indexOf('modelKept') < sayer.indexOf('loadRuntime'))
    const speaker = worker.slice(worker.indexOf('const speakerOf'), worker.indexOf('const sayerOf'))
    assert.match(
      speaker,
      /if \(m\.kind !== 'speech' \|\| m\.tts \|\| m\.clone\) throw new Missing\(\)/,
    )
  })
})

describe('the page', () => {
  const t = ((k: string, p?: Record<string, unknown>) =>
    `${k}${p ? JSON.stringify(p) : ''}`) as never
  test('a reader: pieces the model takes (120 for Korean and Japanese), one WAV at its rate', async () => {
    const asked: [string, string | undefined][] = []
    const read = synthesizeWithModel({
      t,
      language: (text) => (/[가-힣]/.test(text) ? 'ko' : 'en'),
      say: async (text, language) => {
        asked.push([text, language])
        return { audio: new Float32Array(10), rate: 44_100 }
      },
    })
    const wav = await read('word '.repeat(100), { signal: new AbortController().signal })
    assert.equal(wav.type, 'audio/wav')
    assert.ok(asked.length >= 2 && asked.every(([p]) => p.length <= SAY_MAX_CHARS))
    const head = new DataView(await wav.slice(0, 44).arrayBuffer())
    assert.equal(head.getUint32(24, true), 44_100)
    asked.length = 0
    await read('한국어 '.repeat(60), { signal: new AbortController().signal })
    assert.ok(asked.every(([p, l]) => p.length <= 120 && l === 'ko'))
  })
  test('a failure is said in words; Stop stays a stop', async () => {
    const read = synthesizeWithModel({
      t,
      language: () => 'en',
      say: async () => {
        throw new Error('boom')
      },
    })
    await assert.rejects(read('x', { signal: new AbortController().signal }), /voice\.readFailed/)
    const stop = new AbortController()
    stop.abort()
    await assert.rejects(read('x', { signal: stop.signal }), (e: Error) => e.name === 'AbortError')
  })
  test('a language the model does not have goes to the device’s voice, said once', () => {
    const said: string[] = []
    let others = 0
    const speak = byModelLanguage(
      'supertonic-3',
      ((text: string) => said.push(`model:${text}`)) as never,
      ((text: string) => said.push(`device:${text}`)) as never,
      'en',
      () => others++,
    )
    speak('Hello there, how are you today?', { lang: 'en' } as never)
    speak('Прывітанне, як справы?', { lang: 'be' } as never)
    assert.deepEqual(said, [
      'model:Hello there, how are you today?',
      'device:Прывітанне, як справы?',
    ])
    assert.equal(others, 1)
  })
  test('the setting: a model of the list and a voice name only', () => {
    const s = parseSettings(
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        readAloudEngine: 'model',
        readModel: 'supertonic-3',
        readModelVoice: 'M2',
      }),
    )
    assert.equal(s.readAloudEngine, 'model')
    assert.equal(s.readModel, 'supertonic-3')
    assert.equal(s.readModelVoice, 'M2')
    const bad = parseSettings(
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        readModel: 'whisper-base',
        readModelVoice: '../x',
      }),
    )
    assert.equal(bad.readModel, undefined)
    assert.equal(bad.readModelVoice, undefined)
  })
  test('reads with the model only while it is on this device - else the device’s voice, never a provider', () => {
    const voice = src('state/use-voice.ts')
    assert.match(voice, /DEVICE_TTS_MODELS\.filter\(\(id\) => ttsStates\[id\] === 'ready'\)/)
    assert.match(voice, /settings\.readModel && readModelsHere\.includes\(settings\.readModel\)/)
    assert.match(
      voice,
      /readEngine === 'model' && readModel && readModelVoice\s+\? \{ engine: 'model', model: readModel, voice: readModelVoice, deviceVoice \}\s+: \{ engine: 'device', voice: deviceVoice \}/,
    )
  })
  test('Settings → Voice: the picker lists the models on this device, the others to download below; the consent says the use restrictions', () => {
    const voice = src('ui/settings/VoiceSection.tsx')
    assert.match(voice, /\{voice\.readModelsHere\.map\(\(id\) =>/)
    // A hook per row: the list keyed by its ids (it changes when the WebGPU probe answers).
    assert.match(voice, /<DeviceModel key=\{ttsOffered\.join\('\|'\)\} ids=\{ttsOffered\} \/>/)
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /DEVICE_MODELS\[row\.model\.id\]\.useRestrictions && \(/)
    assert.match(ui, /'od\.ttsLicence'/)
    assert.match(ui, /m\.tts\s+\? 'od\.consentReader'/)
  })
})
