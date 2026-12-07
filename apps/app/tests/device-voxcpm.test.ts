import assert from 'node:assert/strict'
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
  type DeviceAbility,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import {
  VOXCPM,
  VOXCPM_CFG,
  VOXCPM_MIN_PATCHES,
  VOXCPM_VOICES,
  cjkSplits,
  decodeLatents,
  ditPatch,
  loadVoxCpm,
  splitCjk,
  stops,
  transposed,
  voxcpmMaxPatches,
  voxcpmText,
  voxcpmTimes,
} from '../src/device-models/voxcpm.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * VoxCPM2: a model transformers.js 4.3.2 has no class for, run by the app's own loop (`voxcpm.ts`)
 * on onnxruntime-web itself. Here on fake sessions. The same loop ran on the pinned weights on
 * 2026-12-07 with onnxruntime-node (CPU, 4 threads - every part has CPU kernels): voice F1 read
 * "Hello there. This answer is read aloud on this device." (4.3 s of speech in 21 s) and Whisper
 * base transcribed it back word for word; M1 read a Russian sentence ("Это ответ читается вслух
 * на этом устройстве." back - the first word, "Привет!", lost), F2 a German one and F1 a Chinese
 * one with a word misheard each. Every part also builds a session on onnxruntime-node's WebGPU
 * backend (SwiftShader); the PR says what that run gave.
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
const H = VOXCPM.hidden
const PATCH = VOXCPM.feat * VOXCPM.patch
const f32 = (t: unknown) => (t as T).data as Float32Array

/** Fake sessions that record what they are given; `stopAt`: the bridge call that says stop. */
const fakes = (stopAt = Infinity) => {
  const log: { part: string; feeds: Record<string, unknown> }[] = []
  const lm = (part: string, layers: number): OrtSession => ({
    run: async (feeds) => {
      log.push({ part, feeds })
      const e = feeds.inputs_embeds as T
      const rows = e.dims[1]
      const past = (feeds['past_key_values.0.key'] as T).dims[2]
      for (let l = 0; l < layers; l++)
        for (const kv of ['key', 'value'])
          assert.equal((feeds[`past_key_values.${l}.${kv}`] as T).dims[2], past, part)
      const out: Record<string, OrtTensor> = {
        // Each row's hidden: the row's first input number + 1 (so the last row is told apart).
        hidden: new T(
          'float32',
          Float32Array.from({ length: rows * H }, (_, i) => f32(e)[Math.floor(i / H) * H] + 1),
          [1, rows, H],
        ),
      }
      for (let l = 0; l < layers; l++)
        for (const kv of ['key', 'value'])
          out[`present.${l}.${kv}`] = new T('float32', new Float32Array(0), [
            1,
            2,
            past + rows,
            128,
          ])
      return out
    },
  })
  let bridges = 0
  const s = {
    text: {
      run: async (feeds: Record<string, unknown>) => {
        log.push({ part: 'text', feeds })
        const ids = [...((feeds.ids as T).data as BigInt64Array)].map(Number)
        const out = new Float32Array(ids.length * H)
        ids.forEach((id, r) => (out[r * H] = id))
        return { embeds: new T('float32', out, [1, ids.length, H]) }
      },
    },
    base: lm('base', VOXCPM.baseLayers),
    residual: lm('residual', VOXCPM.residualLayers),
    bridge: {
      run: async (feeds: Record<string, unknown>) => {
        log.push({ part: 'bridge', feeds })
        const rows = (feeds.hidden as T).dims[1]
        const hidden = f32(feeds.hidden)
        const stop = new Float32Array(rows * 2)
        stop[rows * 2 - (++bridges >= stopAt ? 1 : 2)] = 1
        return {
          lm_hidden: new T(
            'float32',
            hidden.map((v) => v * 10),
            [1, rows, H],
          ),
          residual_input: new T(
            'float32',
            hidden.map((v) => v * 100),
            [1, rows, H],
          ),
          stop_logits: new T('float32', stop, [1, rows, 2]),
        }
      },
    },
    encoder: {
      run: async (feeds: Record<string, unknown>) => {
        log.push({ part: 'encoder', feeds })
        return { embeds: new T('float32', new Float32Array(H).fill(7), [1, 1, H]) }
      },
    },
    dit: {
      run: async (feeds: Record<string, unknown>) => {
        log.push({ part: 'dit', feeds })
        // A velocity of 1 everywhere: x falls by the step's dt at each step.
        return { v: new T('float32', new Float32Array(PATCH).fill(1), [1, 64, 4]) }
      },
    },
    vae: {
      run: async (feeds: Record<string, unknown>) => {
        log.push({ part: 'vae', feeds })
        const frames = (feeds.latents as T).dims[2]
        return {
          audio: new T('float32', new Float32Array(frames * VOXCPM.samplesPerFrame + 5), [
            1,
            1,
            frames * VOXCPM.samplesPerFrame + 5,
          ]),
        }
      },
    },
  }
  return { s, log }
}

const tokenize = (text: string) => [...text].map((c) => c.codePointAt(0) ?? 0)
const zeros = () => 0.5 // random(): Box-Muller of (0.5, 0.5) = -sqrt(2 ln 2)

describe('the loop (fake sessions)', () => {
  test('the prompt: the voice described in parentheses, the text, then <|audio_start|> - no BOS', async () => {
    const { s, log } = fakes(5)
    const sayer = loadVoxCpm(ort, s, tokenize, zeros)
    await sayer.say('Hi.', new Float32Array(0), 'en', 'F1')
    const ids = [...((log[0]!.feeds.ids as T).data as BigInt64Array)].map(Number)
    assert.deepEqual(ids, [...tokenize(`(${VOXCPM_VOICES.F1})Hi.`), VOXCPM.audioStart])
    assert.equal(VOXCPM.audioStart, 101)
    assert.equal(voxcpmText('M2', '  Hallo  '), `(${VOXCPM_VOICES.M2})Hallo`)
    assert.throws(() => voxcpmText('ryan', 'x'), /not a voice/)
    await assert.rejects(sayer.say('x', new Float32Array(0), 'en', 'nobody'), /not a voice/)
    assert.deepEqual(Object.keys(VOXCPM_VOICES), DEVICE_MODELS.voxcpm2.voices)
  })

  test('the prompt pass: every row through the base, the bridge (text: mask 0, no patch), the residual; the last rows kept', async () => {
    const { s, log } = fakes(5)
    await loadVoxCpm(ort, s, tokenize, zeros).say('Hi.', new Float32Array(0), 'en', 'F1')
    const n = tokenize(`(${VOXCPM_VOICES.F1})Hi.`).length + 1
    const [, base, bridge, residual, dit] = log
    assert.equal(base!.part, 'base')
    assert.equal((base!.feeds.inputs_embeds as T).dims[1], n)
    assert.equal((base!.feeds['past_key_values.0.key'] as T).dims[2], 0)
    assert.equal(bridge!.part, 'bridge')
    assert.deepEqual([...f32(bridge!.feeds.audio_mask)], new Array(n).fill(0))
    assert.ok(f32(bridge!.feeds.feat_embed).every((v) => v === 0))
    assert.equal(residual!.part, 'residual')
    assert.equal((residual!.feeds.inputs_embeds as T).dims[1], n)
    // The DiT is conditioned on the LAST row: base hidden = 101 + 1, × 10; residual: × 100 + 1.
    assert.equal(dit!.part, 'dit')
    assert.equal(f32(dit!.feeds.lm_hidden)[0], (VOXCPM.audioStart + 1) * 10)
    assert.equal(f32(dit!.feeds.residual_hidden)[0], (VOXCPM.audioStart + 1) * 100 + 1)
    assert.equal(f32(dit!.feeds.cfg_value)[0], VOXCPM_CFG)
    assert.equal(VOXCPM_CFG, 2)
    // The first patch's condition is silence.
    assert.ok(f32(dit!.feeds.cond).every((v) => v === 0))
  })

  test('a patch after: the encoder on the patch (frames first), the base and residual one row on with their caches, the bridge as audio', async () => {
    const { s, log } = fakes(6)
    await loadVoxCpm(ort, s, tokenize, zeros).say('Hi.', new Float32Array(0), 'en', 'F1')
    const n = tokenize(`(${VOXCPM_VOICES.F1})Hi.`).length + 1
    const encoders = log.filter((l) => l.part === 'encoder')
    assert.deepEqual((encoders[0]!.feeds.feats as T).dims, [1, 1, 4, 64])
    const bases = log.filter((l) => l.part === 'base')
    assert.equal((bases[1]!.feeds.inputs_embeds as T).dims[1], 1)
    assert.equal((bases[1]!.feeds['past_key_values.0.key'] as T).dims[2], n)
    assert.equal((bases[2]!.feeds['past_key_values.0.key'] as T).dims[2], n + 1)
    const residuals = log.filter((l) => l.part === 'residual')
    assert.equal((residuals[1]!.feeds['past_key_values.7.value'] as T).dims[2], n)
    const bridges = log.filter((l) => l.part === 'bridge')
    assert.deepEqual([...f32(bridges[1]!.feeds.audio_mask)], [1])
    assert.ok(f32(bridges[1]!.feeds.feat_embed).every((v) => v === 7))
    // The next patch is conditioned on the one before, frames first.
    const dits = log.filter((l) => l.part === 'dit')
    const steps = voxcpmTimes().length - 2
    const first = await ditPatch(
      ort,
      s.dit,
      { lm: new Float32Array(H), residual: new Float32Array(H) },
      new Float32Array(PATCH),
      zeros,
    )
    assert.deepEqual([...f32(dits[steps]!.feeds.cond)], [...transposed(first, 64, 4)])
  })

  test('no stop before the fourth patch; then the stop of the state the patch was made from; the patch kept', async () => {
    // The bridge says stop from its first call (the prompt's): still four patches.
    const early = fakes(1)
    const out = await loadVoxCpm(ort, early.s, tokenize, zeros).say(
      'Hi.',
      new Float32Array(0),
      'en',
      'F1',
    )
    assert.equal(VOXCPM_MIN_PATCHES, 3)
    assert.equal(out.audio.length, 4 * VOXCPM.patch * VOXCPM.samplesPerFrame)
    assert.equal(out.rate, 48_000)
    // Stop from the 7th bridge call (the state of patch 6, 0-based): seven patches.
    const late = fakes(7)
    const seven = await loadVoxCpm(ort, late.s, tokenize, zeros).say(
      'Hi.',
      new Float32Array(0),
      'en',
      'F1',
    )
    assert.equal(seven.audio.length, 7 * VOXCPM.patch * VOXCPM.samplesPerFrame)
    assert.equal(late.log.filter((l) => l.part === 'encoder').length, 6)
  })

  test('at most min(6 × tokens + 10, 2000) patches', async () => {
    assert.equal(voxcpmMaxPatches(5), 40)
    assert.equal(voxcpmMaxPatches(400), 2_000)
    const { s, log } = fakes()
    const said = await loadVoxCpm(ort, s, () => [1], zeros).say(
      'x',
      new Float32Array(0),
      'en',
      'F1',
    )
    assert.equal(said.audio.length, 16 * VOXCPM.patch * VOXCPM.samplesPerFrame)
    assert.equal(log.filter((l) => l.part === 'encoder').length, 15)
  })

  test('the sampler: ten swayed timesteps from 1 to 0, Euler from the second (CFG-zero*: the first has no velocity)', async () => {
    const t = voxcpmTimes()
    assert.equal(t.length, 11)
    assert.equal(t[0], 1)
    assert.ok(Math.abs(t[10]!) < 1e-12)
    const s = 0.9
    assert.ok(Math.abs(t[1]! - (s + Math.cos((Math.PI * s) / 2) - 1 + s)) < 1e-12)
    for (let i = 1; i < t.length; i++) assert.ok(t[i]! < t[i - 1]!)
    const { s: sessions, log } = fakes()
    const x = await ditPatch(
      ort,
      sessions.dit,
      { lm: new Float32Array(H), residual: new Float32Array(H) },
      new Float32Array(PATCH),
      zeros,
    )
    const dits = log.filter((l) => l.part === 'dit')
    assert.equal(dits.length, 9)
    assert.deepEqual(
      dits.map((d) => f32(d.feeds.t)[0]),
      t.slice(1, 10).map((v) => Math.fround(v)),
    )
    // Noise -sqrt(2 ln 2), minus the sum of dt over steps 1..9 (= t[1] - t[10]) with v = 1.
    const noise = -Math.sqrt(2 * Math.log(2))
    assert.ok(Math.abs(x[0]! - (noise - (t[1]! - t[10]!))) < 1e-5)
  })

  test('the condition: the patch before, frames first ([4 × 64])', async () => {
    const { s, log } = fakes()
    const previous = Float32Array.from({ length: PATCH }, (_, i) => i)
    await ditPatch(
      ort,
      s.dit,
      { lm: new Float32Array(H), residual: new Float32Array(H) },
      previous,
      zeros,
    )
    const cond = log[0]!.feeds.cond as T
    assert.deepEqual(cond.dims, [1, 4, 64])
    // Frame f, feature d at f × 64 + d; the patch holds it at d × 4 + f.
    assert.equal(f32(cond)[1], 4)
    assert.equal(f32(cond)[64], 1)
  })

  test('every piece starts both caches afresh', async () => {
    const { s, log } = fakes(5)
    const sayer = loadVoxCpm(ort, s, tokenize, zeros)
    await sayer.say('Hi.', new Float32Array(0), 'en', 'F1')
    const at = log.length
    await sayer.say('Hi.', new Float32Array(0), 'en', 'F1')
    for (const part of ['base', 'residual']) {
      const first = log.slice(at).find((l) => l.part === part)!
      assert.equal((first.feeds['past_key_values.0.key'] as T).dims[2], 0, part)
    }
  })

  test('the stop head: argmax of its last row', () => {
    assert.equal(stops(Float32Array.of(0, 1, 2, 1)), false)
    assert.equal(stops(Float32Array.of(5, 0, 0, 1)), true)
  })

  test('the latents: each patch [64 × 4] side by side, [64 × 4n] into the VAE; its samples cut to 1920 a frame', async () => {
    const { s, log } = fakes()
    const a = Float32Array.from({ length: PATCH }, (_, i) => i)
    const b = Float32Array.from({ length: PATCH }, (_, i) => 1000 + i)
    const audio = await decodeLatents(ort, s.vae, [a, b])
    const latents = log[0]!.feeds.latents as T
    assert.deepEqual(latents.dims, [1, 64, 8])
    const l = f32(latents)
    // Feature d, frame f of patch p at d × 8 + p × 4 + f.
    assert.equal(l[0], 0)
    assert.equal(l[3], 3)
    assert.equal(l[4], 1000)
    assert.equal(l[8], 4)
    assert.equal(l[63 * 8 + 7], 1000 + 63 * 4 + 3)
    assert.equal(audio.length, 8 * 1920)
  })

  test('Chinese: a token of several Chinese characters read as its characters (its tokenizer’s one change)', () => {
    // 你好 has both characters; 世界's 界 and 中文's 文 have none; a界 is not all Chinese.
    // ab has both its letters, but they are not Chinese: kept whole.
    const vocab = {
      '▁你好': 10,
      你: 1,
      好: 2,
      '▁hello': 3,
      世界: 4,
      世: 5,
      a界: 6,
      中文: 7,
      中: 8,
      ab: 20,
      a: 21,
      b: 22,
    }
    const splits = cjkSplits(vocab)
    assert.deepEqual([...splits.entries()], [[10, [1, 2]]])
    assert.deepEqual(splitCjk([3, 10, 7, 4], splits), [3, 1, 2, 7, 4])
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS.voxcpm2
  const desktop: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
    webgpu: true,
    f16: false,
    memoryGb: 8,
  }
  test('VoxCPM2: Apache-2.0, 30 languages, four designed voices, every file pinned - 1.5 GB on the graphics chip, no shader-f16', () => {
    assert.ok(DEVICE_TTS_MODELS.includes('voxcpm2'))
    assert.equal(M.repo, 'danyalmalik/VoxCPM2-ONNX-WebGPU')
    assert.equal(M.revision, '4b9c4acdf2e6caa718be098c7e1080a25554e294')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.licenseUrl, 'https://huggingface.co/openbmb/VoxCPM2')
    assert.equal(M.tts, 'voxcpm')
    assert.equal(M.languages?.length, 30)
    assert.equal(new Set(M.languages).size, 30)
    for (const l of ['en', 'zh', 'ru', 'de', 'ja', 'he', 'th', 'vi'])
      assert.ok(ttsSpeaks('voxcpm2', l), l)
    assert.ok(!ttsSpeaks('voxcpm2', 'uk'))
    assert.equal(modelBytes(M), 1_557_314_193)
    assert.equal(M.device, 'webgpu')
    assert.equal(M.f16, undefined)
    assert.equal(deviceFit('voxcpm2', desktop), 'ok')
    assert.equal(deviceFit('voxcpm2', { ...desktop, webgpu: false }), 'no-webgpu')
    // Every part named, each one of its files.
    for (const path of Object.values(M.nemoParts ?? {}))
      assert.ok(
        M.files.some((f) => f.path === path),
        path,
      )
    assert.deepEqual(Object.keys(M.nemoParts ?? {}).sort(), [
      'base',
      'bridge',
      'dit',
      'encoder',
      'residual',
      'text',
      'tokenizer',
      'vae',
    ])
  })

  test('only its pinned addresses, and only after a yes to it at its size', () => {
    for (const url of modelUrls(M)) {
      assert.ok(
        url.startsWith(
          'https://huggingface.co/danyalmalik/VoxCPM2-ONNX-WebGPU/resolve/4b9c4acdf2e6caa718be098c7e1080a25554e294/',
        ),
        url,
      )
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(M.revision, 'main')), url)
    }
    const other = modelUrls(M)[0]!.replace('tokenizer.json', 'tokenization_voxcpm2.py')
    assert.ok(!isModelFileUrl(M, other))
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'voxcpm2', bytes }))
    assert.ok(!consentHolds(M, { model: 'qwen3-tts-0.6b', bytes }))
    assert.ok(!consentHolds(M, { model: 'voxcpm2', bytes: bytes - 1 }))
    assert.ok(!consentHolds(M, undefined))
  })

  test('the worker: its parts from the cache through the same builder, its tokenizer with the Chinese split, its voices by name (no voice file)', () => {
    const w = src('device-models/worker-main.ts')
    assert.match(
      w,
      /if \(m\.tts === 'voxcpm'\) \{\s+const \{ parts, bytes, ort, session \} = await ortPartsOf\(m\)/,
    )
    assert.match(w, /const splits = cjkSplits\(json\.model\?\.vocab \?\? \{\}\)/)
    assert.match(
      w,
      /splitCjk\(tokenizer\.encode\(text, \{ add_special_tokens: false \}\), splits\)/,
    )
    assert.match(w, /if \(m\.tts === 'voxcpm'\) return new Float32Array\(0\)/)
  })
})
