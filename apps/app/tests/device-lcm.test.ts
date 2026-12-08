import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  LCM,
  alphasCumprod,
  clipTokenizer,
  gaussian,
  guidanceEmbedding,
  lcmScalings,
  lcmStep,
  lcmTimesteps,
  loadLcm,
  toRgb,
} from '../src/device-models/lcm.ts'
import {
  DEVICE_IMAGE_MODEL,
  DEVICE_IMAGE_MODELS,
  DEVICE_MODELS,
  deviceFit,
  deviceImageModelOf,
  imageSizeOf,
  modelBytes,
} from '../src/device-models/models.ts'
import { isModelFileUrl } from '../src/device-models/download.ts'
import { modelFileUrl } from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import { parseSettings } from '../src/state/settings.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/device-lcm/${name}`, import.meta.url), 'utf8'))

/**
 * LCM-Dreamshaper v7: pictures on this device by the app's own pipeline (`lcm.ts`) on
 * onnxruntime-web itself. Here on fake sessions and a tokenizer held to a recorded reference. The
 * same pipeline ran on the pinned weights in Node (onnxruntime-node, 4 threads) on 2026-12-07:
 * "a red fox sitting in the snow, watercolor painting" made a 512 × 512 watercolour of a red fox
 * in a snowy wood, 4 steps in 54 s and the decoder in 11 s (the PR shows it).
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
const LCM_ID = 'lcm-dreamshaper-v7'

/** A tiny CLIP vocabulary and its merges: enough to check the BPE's mechanics. */
const tinyVocab: Record<string, number> = {
  'a</w>': 320,
  r: 1,
  e: 2,
  'd</w>': 3,
  re: 4,
  'red</w>': 736,
  f: 5,
  o: 6,
  'x</w>': 7,
  fo: 8,
  'fox</w>': 3240,
  ',</w>': 267,
}
const tinyMerges = '#version: 0.2\nr e\nre d</w>\nf o\nfo x</w>\n'

describe('LCM-Dreamshaper: the tokenizer, the scheduler, the guidance (lcm.ts)', () => {
  test("CLIP's tokenizer: the ids of transformers.js' CLIPTokenizer on the same vocabulary (recorded), padded to 77 with <|endoftext|>", () => {
    const vocab = JSON.parse(
      readFileSync(new URL('./fixtures/device-lcm/vocab-sample.json', import.meta.url), 'utf8'),
    ) as Record<string, number>
    const merges = readFileSync(
      new URL('./fixtures/device-lcm/merges-sample.txt', import.meta.url),
      'utf8',
    )
    const tokenize = clipTokenizer(vocab, merges)
    for (const c of fixture('clip-tokens.json').cases as { prompt: string; ids: number[] }[]) {
      const ids = [...tokenize(c.prompt)]
      assert.equal(ids.length, 77)
      assert.deepEqual(ids.slice(0, c.ids.length), c.ids, c.prompt)
      assert.ok(
        ids.slice(c.ids.length).every((id) => id === LCM.eos),
        c.prompt,
      )
    }
  })

  test('the BPE merges by rank, a word’s last piece ends in </w>, lower case, collapsed whitespace', () => {
    const tokenize = clipTokenizer(tinyVocab, tinyMerges)
    assert.deepEqual([...tokenize('A  RED\tfox,')].slice(0, 6), [
      LCM.bos,
      320,
      736,
      3240,
      267,
      LCM.eos,
    ])
  })

  test('a long prompt: <|startoftext|>, its first 75 ids, <|endoftext|> - never cut off the end', () => {
    const tokenize = clipTokenizer(tinyVocab, tinyMerges)
    const ids = [...tokenize('fox '.repeat(200))]
    assert.equal(ids.length, 77)
    assert.equal(ids[0], LCM.bos)
    assert.ok(ids.slice(1, 76).every((id) => id === 3240))
    assert.equal(ids[76], LCM.eos)
  })

  test('four steps of the 50 it was distilled on: 999, 759, 499, 259 (diffusers’ LCMScheduler)', () => {
    assert.deepEqual(lcmTimesteps(), [999, 759, 499, 259])
    assert.deepEqual(lcmTimesteps(2), [999, 499])
    assert.deepEqual(lcmTimesteps(1), [999])
  })

  test('ᾱ of the scaled-linear betas: Stable Diffusion’s', () => {
    const a = alphasCumprod()
    assert.ok(Math.abs(a[0] - 0.99915) < 1e-9)
    assert.ok(Math.abs(a[999] - 0.00466) < 1e-5)
    assert.ok(Math.abs(a[499] - 0.27767) < 1e-5)
  })

  test('the guidance embedding: sin / cos of (8.5 - 1) × 1000 on 128 frequencies', () => {
    const e = guidanceEmbedding()
    assert.equal(e.length, 256)
    assert.ok(Math.abs(e[0] - Math.sin(7_500)) < 1e-6)
    assert.ok(Math.abs(e[128] - Math.cos(7_500)) < 1e-6)
    assert.ok(Math.abs(e[127] - Math.sin(0.75)) < 1e-6)
    assert.ok(Math.abs(guidanceEmbedding(1)[0]) < 1e-12)
  })

  test('the boundary condition: the prediction at a high timestep, the sample itself at 0', () => {
    assert.deepEqual(lcmScalings(0), { skip: 1, out: 0 })
    // The timestep scaled by 10 (diffusers' `timestep_scaling`): at t = 1, 0.25 / (100 + 0.25).
    assert.ok(Math.abs(lcmScalings(1).skip - 0.25 / 100.25) < 1e-9)
    const hi = lcmScalings(999)
    assert.ok(hi.skip < 1e-6 && hi.out > 0.999_99)
  })

  test('a step: the denoised sample by its noise prediction; noised again to the next timestep, not after the last', () => {
    const a = alphasCumprod()
    const x = Float32Array.of(1, -1)
    const eps = Float32Array.of(0.5, 0.25)
    const t = 999
    const { skip, out } = lcmScalings(t)
    const x0 = (v: number, e: number) => (v - Math.sqrt(1 - a[t]) * e) / Math.sqrt(a[t])
    const want = [out * x0(1, 0.5) + skip * 1, out * x0(-1, 0.25) + skip * -1]
    const last = lcmStep(x, eps, t, undefined, a, () => 7)
    assert.ok(
      Math.abs(last.denoised[0] - want[0]) < 1e-3 && Math.abs(last.denoised[1] - want[1]) < 1e-3,
    )
    assert.equal(last.sample, last.denoised)
    const next = lcmStep(x, eps, t, 759, a, () => 2)
    assert.ok(
      Math.abs(
        next.sample[0] - (Math.sqrt(a[759]) * next.denoised[0] + Math.sqrt(1 - a[759]) * 2),
      ) < 1e-3,
    )
  })

  test('normal numbers from uniform ones (Box-Muller): mean 0, deviation 1', () => {
    let seed = 1
    const n = gaussian(() => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647)
    const xs = Array.from({ length: 20_000 }, n)
    const mean = xs.reduce((s, v) => s + v, 0) / xs.length
    const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / xs.length)
    assert.ok(Math.abs(mean) < 0.03 && Math.abs(sd - 1) < 0.03, `${mean} ${sd}`)
  })

  test('the picture: channels first in [-1, 1] → RGB bytes, clamped', () => {
    const p = toRgb(Float32Array.of(-1, 1, 0, 2, 0, -2), [1, 3, 1, 2])
    assert.deepEqual([...p.rgb], [0, 128, 128, 255, 255, 0])
    assert.throws(() => toRgb(new Float32Array(4), [1, 4, 1, 1]), /not a picture/)
  })
})

describe('LCM-Dreamshaper: the pipeline on fake sessions', () => {
  test('the prompt encoded once (int32, 77), the UNet four times at its timesteps with the prompt and the guidance, the decoder on latents / 0.18215', async () => {
    const calls: { name: string; feeds: Record<string, unknown> }[] = []
    const n = 4 * 64 * 64
    const session = (name: string, answer: () => Record<string, OrtTensor>): OrtSession => ({
      run: async (feeds) => {
        calls.push({ name, feeds })
        return answer()
      },
    })
    const s = {
      text: session('text', () => ({
        last_hidden_state: new T('float32', new Float32Array(77 * 768).fill(0.5), [1, 77, 768]),
      })),
      unet: session('unet', () => ({
        out_sample: new T('float32', new Float32Array(n), [1, 4, 64, 64]),
      })),
      vae: session('vae', () => ({
        sample: new T('float32', new Float32Array(3 * 4).fill(1), [1, 3, 2, 2]),
      })),
    }
    const steps: [number, number][] = []
    const lcm = loadLcm(
      ort,
      s,
      () => new Int32Array(77).fill(9),
      () => 0.5,
    )
    const pic = await lcm.paint('a fox', (d, t) => steps.push([d, t]))
    assert.deepEqual(
      calls.map((c) => c.name),
      ['text', 'unet', 'unet', 'unet', 'unet', 'vae'],
    )
    const ids = calls[0].feeds.input_ids as T
    assert.equal(ids.type, 'int32')
    assert.deepEqual(ids.dims, [1, 77])
    const unets = calls.filter((c) => c.name === 'unet')
    assert.deepEqual(
      unets.map((c) => Number((c.feeds.timestep as T).data[0])),
      [999, 759, 499, 259],
    )
    for (const c of unets) {
      assert.equal((c.feeds.timestep as T).type, 'int64')
      assert.deepEqual((c.feeds.sample as T).dims, [1, 4, 64, 64])
      assert.deepEqual((c.feeds.encoder_hidden_states as T).dims, [1, 77, 768])
      assert.deepEqual([...(c.feeds.timestep_cond as T).data], [...guidanceEmbedding()])
    }
    // With no noise predicted, the last step's denoised sample (c_out × x / √ᾱ + c_skip × x)
    // over the VAE's factor: its input is the sample of the step, scaled.
    const lastIn = (unets[3].feeds.sample as T).data as Float32Array
    const a = alphasCumprod()
    const { skip, out } = lcmScalings(259)
    const want = ((out / Math.sqrt(a[259]) + skip) * lastIn[0]) / LCM.vaeScale
    const latent = (calls[5].feeds.latent_sample as T).data as Float32Array
    assert.ok(Math.abs(latent[0] - want) < 1e-3, `${latent[0]} ${want}`)
    assert.deepEqual(steps, [
      [1, 5],
      [2, 5],
      [3, 5],
      [4, 5],
      [5, 5],
    ])
    assert.deepEqual([pic.width, pic.height], [2, 2])
    assert.ok([...pic.rgb].every((v) => v === 255))
  })
})

describe('LCM-Dreamshaper v7: the catalogue, the worker, the choice', () => {
  const m = DEVICE_MODELS[LCM_ID]

  test('pinned, every file with its size and SHA-256, OpenRAIL-M with its use restrictions, on the processor (no graphics chip, no 16-bit math)', () => {
    assert.equal(m.kind, 'image')
    assert.equal(m.painter, 'lcm')
    assert.equal(m.license, 'OpenRAIL-M')
    assert.equal(m.useRestrictions, true)
    assert.match(
      m.licenseUrl,
      new RegExp(`^https://huggingface\\.co/${m.repo}/blob/${m.revision}/LICENSE$`),
    )
    assert.equal(m.device, 'wasm')
    assert.equal(m.f16, undefined)
    assert.equal(modelBytes(LCM_ID), 1_556_255_027)
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/)
      assert.equal(isModelFileUrl(m, modelFileUrl(m, f.path)), true, f.path)
      // Every file under an ArrayBuffer's 2 GiB, the UNet's weights apart from its graph.
      assert.ok(f.bytes < 1024 ** 3, f.path)
    }
    for (const path of Object.values(m.nemoParts ?? {}))
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
    assert.ok(m.files.some((f) => f.path === `${m.nemoParts?.unet}.data`))
  })

  test('a choice beside Janus-Pro (the default); 512 px; offered without a graphics chip, not on a phone', () => {
    assert.deepEqual(DEVICE_IMAGE_MODELS, [
      'janus-pro-1b',
      LCM_ID,
      'flux2-klein-4b',
      'sana-sprint-0.6b',
    ])
    assert.equal(DEVICE_IMAGE_MODEL, 'janus-pro-1b')
    assert.equal(deviceImageModelOf(LCM_ID), LCM_ID)
    assert.equal(deviceImageModelOf('whisper-base'), 'janus-pro-1b')
    assert.equal(deviceImageModelOf(undefined), 'janus-pro-1b')
    assert.equal(imageSizeOf(LCM_ID), 512)
    assert.equal(imageSizeOf('janus-pro-1b'), 384)
    const base = { webAssembly: true, simd: true, worker: true, caches: true, ios: false }
    assert.equal(deviceFit(LCM_ID, { ...base, memoryGb: 8 }), 'ok')
    assert.equal(deviceFit('janus-pro-1b', { ...base, memoryGb: 8 }), 'no-webgpu')
    assert.equal(deviceFit(LCM_ID, { ...base, ios: true }), 'too-big')
  })

  test('the setting: only a listed model is kept', () => {
    assert.equal(
      parseSettings(JSON.stringify({ deviceImageModel: LCM_ID })).deviceImageModel,
      LCM_ID,
    )
    assert.equal(
      parseSettings(JSON.stringify({ deviceImageModel: 'whisper-base' })).deviceImageModel,
      undefined,
    )
    assert.equal(parseSettings(JSON.stringify({})).deviceImageModel, undefined)
  })

  test("the worker: LCM by the app's own pipeline from its parts in the cache, only when kept; Janus-Pro's painter refuses it", () => {
    const w = src('device-models/worker-main.ts')
    const lcm = w.slice(w.indexOf('const lcmOf'), w.indexOf('const painters'))
    assert.match(lcm, /if \(m\.kind !== 'image' \|\| m\.painter !== 'lcm'\) throw new Missing\(\)/)
    assert.ok(lcm.indexOf('modelKept') < lcm.indexOf('loadRuntime'), 'nothing loads unkept')
    assert.match(lcm, /await ortPartsOf\(m\)/)
    assert.match(lcm, /clipTokenizer\(/)
    assert.match(w, /if \(req\.op === 'image' && DEVICE_MODELS\[req\.model\]\.painter === 'lcm'\)/)
  })

  test('Settings: its consent says the processor and 512 px, its licence the use restrictions of OpenRAIL-M (not DeepSeek’s)', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /m\.painter === 'lcm'\s+\? 'od\.consentImagesCpu'/)
    assert.match(ui, /kind === 'image'\s+\? 'od\.imageLicenceRail'/)
    assert.match(ui, /kind === 'image' &&\s+!DEVICE_MODELS\[row\.model\.id\]\.useRestrictions/)
    // Every model of pictures in Images' one picker, each with its state - one that cannot run
    // here greyed with why (`deviceFit` through `useDeviceModelsSource`).
    const images = src('ui/settings/ImagesOnDevice.tsx')
    assert.match(images, /useDeviceModelsSource\('image', DEVICE_IMAGE_MODELS\)/)
  })
})
