import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_MODELS,
  DEVICE_TTS_MODELS,
  deviceFit,
  modelBytes,
  modelUrls,
  ttsSpeaks,
  usesMisaki,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import {
  PHONON,
  PHONON_VOICES,
  loadPhonon,
  nextState,
  phononChunks,
  phononMaxFrames,
  phononSentences,
  phononText,
  phononVoiceFile,
  withByteFallback,
} from '../src/device-models/phonon.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Phonon 31M: the app's own loop (`phonon.ts`) on fake sessions, and its guards. Ran FOR REAL in
 * Node on the pinned files (onnxruntime-node, 2026-12-07): Zoey, Easton and Maeve read "Hello there.
 * This answer is read aloud on this device, in 2026." (5.2-5.9 s of speech in under a second on 4
 * cores), and Whisper base transcribed all three back word for word.
 */

class T implements OrtTensor {
  readonly type: string
  readonly data: Float32Array | BigInt64Array | Int32Array
  readonly dims: readonly number[]
  constructor(
    type: string,
    data: Float32Array | BigInt64Array | Int32Array,
    dims: readonly number[],
  ) {
    this.type = type
    this.data = data
    this.dims = dims
  }
}
const ort = { Tensor: T } as unknown as Ort
const LISTING = 'f6e77f151a0c6f609d2a6540d5e8930bb0b0ab045f9e1ef6a022042928f82c24'

describe('the pieces', () => {
  test('a sentence as its runtime reads it: spaces collapsed, a capital, a final stop', () => {
    assert.equal(phononText('  hello   there '), 'Hello there.')
    assert.equal(phononText('is it 42'), 'Is it 42.')
    assert.equal(phononText('Done!'), 'Done!')
    assert.equal(phononText('   '), '')
  })

  test('sentences after . ! ? …', () => {
    assert.deepEqual(phononSentences('One. Two! Three? Four… five'), [
      'One.',
      'Two!',
      'Three?',
      'Four…',
      'five',
    ])
  })

  test('chunks of at most 50 ids, cut where a word starts; a run with no word start cut anyway', () => {
    const ids = Array.from({ length: 120 }, (_, i) => i)
    const starts = (id: number) => id % 10 === 0
    const chunks = phononChunks(ids, starts)
    assert.deepEqual(
      chunks.map((c) => [c[0], c.length]),
      [
        [0, 50],
        [50, 50],
        [100, 20],
      ],
    )
    const cut = phononChunks(
      Array.from({ length: 60 }, (_, i) => i),
      (id) => id === 0 || id === 45,
    )
    assert.deepEqual(
      cut.map((c) => c.length),
      [45, 15],
    )
    const none = phononChunks(
      Array.from({ length: 60 }, (_, i) => i),
      () => false,
    )
    assert.deepEqual(
      none.map((c) => c.length),
      [50, 10],
    )
    assert.equal(PHONON.maxTokens, 50)
  })

  test('frames at most (tokens / 3 + 2) seconds at 12.5 a second', () => {
    assert.equal(phononMaxFrames(30), 150)
    assert.equal(phononMaxFrames(1), 30)
  })

  test('the state carried: present.N.* → past_key_values.N.*, present_* → past_*; nothing else', () => {
    const t = { data: new Float32Array(1), dims: [1] }
    assert.deepEqual(
      Object.keys(
        nextState({
          'present.0.key': t,
          present_offset: t,
          'present_conv.upsample': t,
          latent_out: t,
          eos_logit: t,
        }),
      ),
      ['past_key_values.0.key', 'past_offset', 'past_conv.upsample'],
    )
  })

  test('the byte fallback: a piece missing from the vocabulary as its <0xXX> bytes, else kept', () => {
    const vocab = new Map([
      ['▁a', 1],
      ['<0xE2>', 2],
      ['<0x80>', 3],
      ['<0x94>', 4],
      ['x', 5],
      ['<0x78>', 6],
    ])
    const unigram = { encode: (t: string[]) => t, tokens_to_ids: vocab }
    withByteFallback(unigram)
    assert.deepEqual(unigram.encode(['▁a', '—', '☃']), ['▁a', '<0xE2>', '<0x80>', '<0x94>', '☃'])
    // A piece of the vocabulary stays itself, even where its bytes are tokens too.
    assert.deepEqual(unigram.encode(['x']), ['x'])
  })

  test('its voices: the card’s English (US) and (UK) ones by name, each its own file', () => {
    assert.equal(Object.keys(PHONON_VOICES).length, 25)
    assert.equal(phononVoiceFile('Maeve'), 'voices/6PWnV0Nq4wu7RVBT.bin')
    assert.equal(phononVoiceFile('Elodie_Rose'), 'voices/y9bQqIDnyxwqK01t.bin')
    assert.equal(phononVoiceFile('toString'), undefined)
    assert.equal(phononVoiceFile('../x'), undefined)
    for (const name of Object.keys(PHONON_VOICES)) assert.match(name, /^[A-Za-z0-9_]{1,32}$/)
  })
})

describe('the loop (fake sessions)', () => {
  const voice = new Float32Array(512 * 3).fill(0.5)
  const make = (eos: number[], random = () => 0.5) => {
    const flows: Record<string, T>[] = []
    const mimis: Record<string, T>[] = []
    let frame = 0
    const flow: OrtSession = {
      run: async (feeds) => {
        flows.push(feeds as Record<string, T>)
        const kv = new T('float32', new Float32Array(0), [1, 8, flows.length, 64])
        const frames = (feeds.latent as T).dims[1]!
        const value = frames ? (eos[frame++] ?? 0) : 0
        return {
          latent_out: new T('float32', new Float32Array(32).fill(frame), [1, 1, 32]),
          eos_logit: new T('float32', Float32Array.of(value), [1, 1]),
          'present.0.key': kv,
          'present.0.value': kv,
        }
      },
    }
    const mimi: OrtSession = {
      run: async (feeds) => {
        mimis.push(feeds as Record<string, T>)
        const n = (feeds.latent as T).dims[1]!
        return { audio: new T('float32', new Float32Array(n * 1920).fill(0.1), [1, 1, n * 1920]) }
      },
    }
    const sayer = loadPhonon(
      ort,
      { flow, mimi },
      (t) => [...t].map((c) => c.charCodeAt(0)),
      () => true,
      random,
    )
    return { flows, mimis, sayer }
  }

  test('the voice prompted once, the text, then a latent a frame from NaN; stops a frame after the end logit passes 4; one decoder call', async () => {
    const { flows, mimis, sayer } = make([0, 1, 5, 9, 9])
    const out = await sayer.say('hello there big wide world', voice, 'en', 'Zoey')
    // Prompt: the voice (512 × 3), no text, no latent, noise 0.
    assert.deepEqual(flows[0]!.voice_latents.dims, [1, 512, 3])
    assert.deepEqual(flows[0]!.text_ids.dims, [1, 0])
    assert.deepEqual(flows[0]!.latent.dims, [1, 0, 32])
    assert.ok((flows[0]!.noise.data as Float32Array).every((v) => v === 0))
    assert.deepEqual([...(flows[0]!.num_speakers.data as BigInt64Array)].map(Number), [1])
    // The text: as its runtime reads it.
    assert.equal(
      String.fromCharCode(...[...(flows[1]!.text_ids.data as BigInt64Array)].map(Number)),
      'Hello there big wide world.',
    )
    assert.deepEqual(flows[1]!.voice_latents.dims, [1, 512, 0])
    // Frames: the first from NaN, noise of variance 0.3; the end passes 4 on the third frame,
    // one more frame (more than four words), then stop: four frames.
    assert.ok((flows[2]!.latent.data as Float32Array).every(Number.isNaN))
    assert.deepEqual(flows[2]!.latent.dims, [1, 1, 32])
    const g = Math.sqrt(-2 * Math.log(0.5)) * Math.cos(Math.PI)
    assert.ok(Math.abs((flows[2]!.noise.data as Float32Array)[0]! - g * Math.sqrt(0.3)) < 1e-6)
    assert.equal((flows[3]!.latent.data as Float32Array)[0], 1)
    assert.equal(flows.length, 2 + 4)
    // Each state carried on: the cache grows.
    assert.equal(flows[3]!['past_key_values.0.key']!.dims[2], 3)
    assert.equal(mimis.length, 1)
    assert.deepEqual(mimis[0]!.latent.dims, [1, 4, 32])
    assert.deepEqual([...(mimis[0]!.past_offset.data as BigInt64Array)].map(Number), [0])
    assert.deepEqual(mimis[0]!['past_key_values.1.value']!.dims, [1, 8, 0, 64])
    assert.deepEqual(mimis[0]!['past_conv.up1']!.dims, [1, 128, 5])
    assert.equal(out.rate, 24_000)
    assert.equal(out.audio.length, 4 * 1920)
  })

  test('a short text (four words or fewer) runs three frames past the end; the frame cap holds', async () => {
    const short = make([5, 0, 0, 0, 0])
    await short.sayer.say('hi', voice)
    assert.equal(short.flows.length, 2 + 4)
    const never = make([])
    await never.sayer.say('hi', voice)
    assert.equal(never.flows.length, 2 + phononMaxFrames(3))
  })

  test('the voice’s prompt reused for the next piece; every sentence its own decoder call', async () => {
    const { flows, mimis, sayer } = make(new Array(100).fill(9))
    await sayer.say('One two. Three four.', voice)
    await sayer.say('Five.', voice)
    assert.equal(flows.filter((f) => f.voice_latents.dims[2] === 3).length, 1)
    assert.equal(mimis.length, 3)
  })

  test('a voice of another shape refused', async () => {
    const { sayer } = make([9])
    await assert.rejects(sayer.say('hi', new Float32Array(0)), /not its voice/)
    await assert.rejects(sayer.say('hi', new Float32Array(513)), /not its voice/)
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS['phonon-31m-en']
  const base = { webAssembly: true, simd: true, worker: true, caches: true, ios: false }
  test('Phonon 31M: Apache-2.0, English, 25 voices among its files, 32-bit on WebAssembly, the commit its card describes', () => {
    assert.ok(DEVICE_TTS_MODELS.includes('phonon-31m-en'))
    assert.equal(M.repo, 'onnx-community/phonon-31m-en-ONNX')
    assert.equal(M.revision, '4f0cda7c60dddb4862d0e68ff9ff60c32ffdc9f4')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.licenseUrl, 'https://huggingface.co/gradium/phonon-31m-en')
    assert.equal(M.tts, 'phonon')
    assert.equal(M.device, 'wasm')
    assert.equal(M.dtype, 'fp32')
    assert.deepEqual(M.languages, ['en'])
    assert.ok(ttsSpeaks('phonon-31m-en', 'en-GB'))
    assert.ok(!ttsSpeaks('phonon-31m-en', 'fr'))
    assert.equal(usesMisaki(M), false)
    assert.deepEqual(M.voices, Object.keys(PHONON_VOICES))
    for (const name of M.voices ?? [])
      assert.ok(
        M.files.some((f) => f.path === phononVoiceFile(name)),
        name,
      )
    assert.equal(M.files.filter((f) => f.path.startsWith('voices/')).length, 25)
    assert.deepEqual(Object.values(M.nemoParts ?? {}), [
      'tokenizer.json',
      'onnx/flow_lm.onnx',
      'onnx/mimi_decoder.onnx',
    ])
    assert.equal(modelBytes(M), 168_060_581)
    assert.equal(
      createHash('sha256')
        .update(M.files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join('\n'))
        .digest('hex'),
      LISTING,
    )
    assert.equal(deviceFit('phonon-31m-en', { ...base, memoryGb: 8 }), 'ok')
  })

  test('only its pinned addresses, and only after a yes at its size', () => {
    for (const url of modelUrls(M)) {
      assert.ok(
        url.startsWith(
          'https://huggingface.co/onnx-community/phonon-31m-en-ONNX/resolve/4f0cda7c60dddb4862d0e68ff9ff60c32ffdc9f4/',
        ),
        url,
      )
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(M.revision, 'main')), url)
    }
    assert.ok(!isModelFileUrl(M, modelUrls(M)[1]!.replace('flow_lm.onnx', 'model.onnx')))
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'phonon-31m-en', bytes }))
    assert.ok(!consentHolds(M, { model: 'kitten-tts-2-mini-en', bytes }))
    assert.ok(!consentHolds(M, { model: 'phonon-31m-en', bytes: bytes - 1 }))
  })

  test('the worker: its own loop with the byte fallback; a voice by name to its file', () => {
    const w = src('device-models/worker-main.ts')
    assert.match(
      w,
      /if \(m\.tts === 'phonon'\) \{[\s\S]{0,600}if \(unigram\?\.tokens_to_ids\) withByteFallback\(unigram\)/,
    )
    assert.match(w, /\{ flow: await session\('flow'\), mimi: await session\('mimi'\) \}/)
  })

  test('Settings names a voice by its name and accent', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /PHONON_VOICES\[voice\]\?\.accent === 'gb' \? 'en-GB' : 'en-US'/)
    assert.match(ui, /`\$\{voice\.replace\('_', '-'\)\} · \$\{languageName\(locale, accent\)\}`/)
  })
})
