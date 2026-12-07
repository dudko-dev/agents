import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_MODELS,
  DEVICE_STT_MODELS,
  deviceFit,
  modelBytes,
  modelUrls,
  sttHears,
  sttLanguage,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import { toHalfBits, fromHalfBits } from '../src/device-models/flux.ts'
import {
  QWEN_ASR,
  causalMask,
  halfRow,
  loadQwenAsr,
  qwenAsrPrompt,
  qwenAsrText,
} from '../src/device-models/qwen-asr.ts'
import { WHISPER_MEL, slaneyBank, whisperMel } from '../src/device-models/qwen-asr-mel.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Qwen3-ASR 0.6B: the app's own loop (`qwen-asr.ts`) and features (`qwen-asr-mel.ts`) on fake
 * sessions, and its guards. Ran FOR REAL in Node on the pinned files (onnxruntime-node, 4 cores,
 * 2026-12-07): the JFK clip (11 s, in 3.8 s), a Russian, a Chinese and a German sentence - each word
 * for word, the language found by the model.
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
const H = QWEN_ASR.hidden
const V = QWEN_ASR.vocab
const LISTING = '46a1846c7cd312ea4a68828c4851375831d000e39482023c4b4fbcd2b295a8a8'

describe('the pieces', () => {
  test('the prompt: an empty system turn, the user turn with N audio pads, the assistant’s start', () => {
    const p = qwenAsrPrompt(3)
    assert.deepEqual(
      p,
      [
        151_644, 9_125, 198, 151_645, 198, 151_644, 882, 198, 151_669, 151_676, 151_676, 151_676,
        151_670, 151_645, 198, 151_644, 77_091, 198,
      ],
    )
  })

  test('the text: what follows <asr_text> (the language before it left out); all of it without', () => {
    const decode = (ids: number[]) => ids.map((i) => String.fromCharCode(96 + i)).join('')
    assert.equal(qwenAsrText([1, 2, QWEN_ASR.asrText, 3, 4], decode), 'cd')
    assert.equal(qwenAsrText([3, 4], decode), 'cd')
  })

  test('the causal mask: 0 up to each position, −∞ after; a step sees everything before it', () => {
    assert.deepEqual([...causalMask(2, 1)], [0, 0, -Infinity, 0, 0, 0])
    assert.deepEqual([...causalMask(1, 3)], [0, 0, 0, 0])
  })

  test('a row of the 16-bit table, an id outside it refused', () => {
    const table = new Uint8Array(2 * H * 2)
    new DataView(table.buffer).setUint16((H + 5) * 2, toHalfBits(-1.5), true)
    const row = halfRow(table, 1, fromHalfBits)
    assert.equal(row.length, H)
    assert.equal(row[5], -1.5)
    assert.throws(() => halfRow(table, V, fromHalfBits), /not its token/)
    assert.throws(() => halfRow(table, -1, fromHalfBits), /not its token/)
  })
})

describe('the features: Whisper’s 128-band log-mel, no padding to 30 s', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/device-qwen-asr/mel.json', import.meta.url), 'utf8'),
  ) as { frames: number; values: [number, number, number][] }
  // The fixture's signal: two tones and a chirp, 0.5 s.
  const signal = Float32Array.from(
    { length: 8000 },
    (_, i) =>
      0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000) +
      0.2 * Math.sin((2 * Math.PI * 3000 * i) / 16000) +
      0.1 * Math.sin((2 * Math.PI * (100 + i / 4) * i) / 16000),
  )
  test('held to transformers.js’ WhisperFeatureExtractor (recorded), frame by frame', () => {
    const { data, frames } = whisperMel(signal)
    assert.equal(frames, fixture.frames)
    assert.equal(frames, 50)
    for (const [b, t, v] of fixture.values)
      assert.ok(Math.abs(data[b * frames + t]! - v) < 1e-4, `band ${b} frame ${t}`)
  })
  test('the bank: 128 Slaney bands of 0-8 kHz over 201 bins; frames = samples / 160', () => {
    assert.deepEqual([WHISPER_MEL.fft, WHISPER_MEL.hop, WHISPER_MEL.bands], [400, 160, 128])
    const bank = slaneyBank()
    assert.equal(bank.length, 128 * 201)
    // Slaney's area normalisation: the first band (0-~31 Hz wide triangle) peaks high.
    assert.ok(bank.every((w) => w >= 0))
    assert.equal(whisperMel(new Float32Array(159)).frames, 0)
    assert.equal(whisperMel(new Float32Array(16000)).frames, 100)
  })
})

describe('the loop (fake sessions)', () => {
  const embed = (id: number) => new Float32Array(H).fill(id % 1000)
  const features = async (s: Float32Array) => ({
    data: new Float32Array(128 * Math.floor(s.length / 160)),
    frames: Math.floor(s.length / 160),
  })
  const decode = (ids: number[]) => ids.map((i) => `<${i}>`).join('')
  const make = (script: number[]) => {
    const fed: Record<string, T>[] = []
    let n = 0
    const encoder: OrtSession = {
      run: async (feeds) => {
        const frames = (feeds.mel as T).dims[2]!
        const tokens = Math.ceil(frames / 8)
        return {
          audio_features: new T(
            'float32',
            Float32Array.from({ length: tokens * H }, (_, i) => 5000 + Math.floor(i / H)),
            [1, tokens, H],
          ),
        }
      },
    }
    const decoder: OrtSession = {
      run: async (feeds) => {
        fed.push(feeds as Record<string, T>)
        const q = (feeds.input_embeds as T).dims[1]!
        const past = (feeds.past_keys as T).dims[3]!
        const logits = new Float32Array(q * V)
        logits[(q - 1) * V + script[n++]!] = 1
        const kv = new T('float32', new Float32Array(28 * 8 * (past + q) * 128), [
          28,
          1,
          8,
          past + q,
          128,
        ])
        return { logits: new T('float32', logits, [1, q, V]), present_keys: kv, present_values: kv }
      },
    }
    return { fed, s: { encoder, decoder } }
  }

  test('prefill: the prompt’s embeddings with the encoder’s rows on the audio pads, positions 0…, a causal mask, an empty cache; then one token a step', async () => {
    const { fed, s } = make([7, QWEN_ASR.asrText, 9, QWEN_ASR.imEnd])
    const tr = loadQwenAsr(ort, s, embed, features, decode)
    const text = await tr.run(new Float32Array(16 * 160))
    assert.equal(text, '<9>')
    assert.equal(fed.length, 4)
    const pre = fed[0]!
    const L = qwenAsrPrompt(2).length
    assert.deepEqual(pre.input_embeds.dims, [1, L, H])
    const rows = pre.input_embeds.data as Float32Array
    assert.equal(rows[0], QWEN_ASR.imStart % 1000)
    assert.equal(rows[9 * H], 5000) // the first audio pad: the encoder's first row
    assert.equal(rows[10 * H], 5001)
    assert.equal(rows[11 * H], QWEN_ASR.audioEnd % 1000)
    assert.deepEqual([...(pre.position_ids.data as BigInt64Array)].map(Number), [
      ...Array.from({ length: L }, (_, i) => i),
    ])
    assert.deepEqual(pre.attention_mask.dims, [1, 1, L, L])
    assert.deepEqual(pre.past_keys.dims, [28, 1, 8, 0, 128])
    const step = fed[1]!
    assert.deepEqual(step.input_embeds.dims, [1, 1, H])
    assert.equal((step.input_embeds.data as Float32Array)[0], 7)
    assert.deepEqual([...(step.position_ids.data as BigInt64Array)].map(Number), [L])
    assert.deepEqual(step.attention_mask.dims, [1, 1, 1, L + 1])
    assert.deepEqual(step.past_keys.dims, [28, 1, 8, L, 128])
    assert.deepEqual([...(fed[2]!.position_ids.data as BigInt64Array)].map(Number), [L + 1])
  })

  test('<|endoftext|> stops it too; a model that never stops is cut at maxTokens', async () => {
    const a = make([5, QWEN_ASR.endOfText])
    assert.equal(
      await loadQwenAsr(ort, a.s, embed, features, decode).run(new Float32Array(1600)),
      '<5>',
    )
    const b = make(new Array(1000).fill(3))
    await loadQwenAsr(ort, b.s, embed, features, decode).run(new Float32Array(1600))
    assert.equal(b.fed.length, QWEN_ASR.maxTokens)
  })

  test('a long recording in 30-second pieces, their texts joined; silence of no frames says nothing', async () => {
    const { fed, s } = make([1, QWEN_ASR.imEnd, 2, QWEN_ASR.imEnd, 3, QWEN_ASR.imEnd])
    const text = await loadQwenAsr(ort, s, embed, features, decode).run(
      new Float32Array(16_000 * 70),
    )
    assert.equal(text, '<1> <2> <3>')
    assert.equal(fed.filter((f) => f.input_embeds.dims[1] !== 1).length, 3)
    assert.equal(await loadQwenAsr(ort, s, embed, features, decode).run(new Float32Array(10)), '')
  })

  test('an encoder or decoder of another shape refused', async () => {
    const bad: OrtSession = {
      run: async () => ({ audio_features: new T('float32', new Float32Array(3), [1, 1, 3]) }),
    }
    await assert.rejects(
      loadQwenAsr(ort, { encoder: bad, decoder: bad }, embed, features, decode).run(
        new Float32Array(1600),
      ),
      /not its features/,
    )
    const { s } = make([1])
    const wrong: OrtSession = {
      run: async () => ({ logits: new T('float32', new Float32Array(10), [1, 1, 10]) }),
    }
    await assert.rejects(
      loadQwenAsr(ort, { encoder: s.encoder, decoder: wrong }, embed, features, decode).run(
        new Float32Array(1600),
      ),
      /not its logits/,
    )
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS['qwen3-asr-0.6b']
  const base = { webAssembly: true, simd: true, worker: true, caches: true, ios: false }
  test('Qwen3-ASR 0.6B: Apache-2.0, 30 languages found by itself, every file pinned, on WebAssembly', () => {
    assert.ok(DEVICE_STT_MODELS.includes('qwen3-asr-0.6b'))
    assert.equal(M.repo, 'rhasspy/qwen3-asr-0.6b-onnx-int4-merged')
    assert.equal(M.revision, '9ea8c26bbf497ef74a84ce19202ce62246af8ab4')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.arch, 'qwen3-asr')
    assert.equal(M.device, 'wasm')
    assert.equal(M.languages?.length, 30)
    assert.deepEqual(sttHears('qwen3-asr-0.6b', 'ru'), { kind: 'auto' })
    assert.equal(sttLanguage('qwen3-asr-0.6b', 'ru'), undefined)
    assert.equal(modelBytes(M), 785_247_638)
    for (const path of Object.values(M.nemoParts ?? {}))
      assert.ok(
        M.files.some((f) => f.path === path),
        path,
      )
    // Each graph's weights beside it, under the name its graph gives them.
    for (const part of ['encoder', 'decoder'])
      assert.ok(M.files.some((f) => f.path === `${M.nemoParts![part]}.data`))
    assert.equal(
      createHash('sha256')
        .update(M.files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join('\n'))
        .digest('hex'),
      LISTING,
    )
    assert.equal(deviceFit('qwen3-asr-0.6b', { ...base, memoryGb: 8 }), 'ok')
  })

  test('only its pinned addresses, and only after a yes at its size', () => {
    for (const url of modelUrls(M)) {
      assert.ok(
        url.startsWith(
          'https://huggingface.co/rhasspy/qwen3-asr-0.6b-onnx-int4-merged/resolve/9ea8c26bbf497ef74a84ce19202ce62246af8ab4/',
        ),
        url,
      )
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(M.revision, 'main')), url)
    }
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'qwen3-asr-0.6b', bytes }))
    assert.ok(!consentHolds(M, { model: 'canary-1b-v2', bytes }))
    assert.ok(!consentHolds(M, { model: 'qwen3-asr-0.6b', bytes: bytes - 1 }))
  })

  test('the worker runs it by its own loop, its features the app’s own, its table read from the cache', () => {
    const w = src('device-models/worker-main.ts')
    assert.match(w, /: m\.arch === 'qwen3-asr'\s+\? await qwenAsrTranscriber\(m, tf\)/)
    assert.match(w, /async \(samples\) => whisperMel\(samples\)/)
    assert.match(w, /const table = await bytes\(parts\.embed \?\? ''\)/)
  })
})
