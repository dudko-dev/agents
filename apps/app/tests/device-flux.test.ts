import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_IMAGE_MODELS,
  DEVICE_MODELS,
  DEVICE_MEMORY_CAP_GB,
  GB,
  SMALL_GPU_BUFFER,
  deviceFit,
  gpuMemoryFits,
  gpuMemoryPastCap,
  imageSizeOf,
  modelBytes,
  modelUrls,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import {
  FLUX,
  FLUX_SIDE,
  fluxDecode,
  fluxDenoise,
  fluxEncode,
  fluxIds,
  fluxImageIds,
  fluxMu,
  fluxPrompt,
  fluxSigmas,
  fluxTextIds,
  fromHalfBits,
  halfValues,
  toHalf,
  toHalfBits,
  unpackLatents,
} from '../src/device-models/flux.ts'
import { readRequest, readResponse } from '../src/device-models/protocol.ts'
import {
  DeviceModelError,
  deviceImageProgress,
  generateImageOnDevice,
  resetDeviceModelsForTests,
  runningJobsForTests,
} from '../src/device-models/client.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * FLUX.2 [klein] 4B: the app's own pipeline (`flux.ts`) on fake sessions, and its guards. NOT run
 * on the real weights here: they are 6.1 GB (the disk of this machine has less room than that), and
 * its graphs do 16-bit math, which SwiftShader's adapter has not (`shader-f16`). What was checked on
 * the real files: every file's size and SHA-256 at the pinned commit, and the three graphs' inputs
 * and outputs read from their own protobuf (the names, types and shapes the stages feed). The
 * schedule is held to the card's numbers (1024 image tokens, 4 steps: 1, 0.849, 0.652, 0.385, 0).
 */

class T implements OrtTensor {
  readonly type: string
  readonly data: Float32Array | BigInt64Array | Int32Array | Uint16Array
  readonly dims: readonly number[]
  constructor(
    type: string,
    data: Float32Array | BigInt64Array | Int32Array | Uint16Array,
    dims: readonly number[],
  ) {
    this.type = type
    this.data = data
    this.dims = dims
  }
}
const ort = { Tensor: T } as unknown as Ort
const LISTING = 'f4b3007cf6b9645a0629e17f478118905f0724d1da9785db9a144af3066363f6'
const SEQ = FLUX_SIDE * FLUX_SIDE
const EMBEDS = FLUX.textLength * FLUX.embedWidth

describe('the pieces', () => {
  test('the prompt: Qwen3’s chat template, a user turn, thinking off (an empty think block)', () => {
    assert.equal(
      fluxPrompt('a red fox'),
      '<|im_start|>user\na red fox<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n',
    )
  })

  test('512 ids: padded on the right with <|endoftext|>, masked; a long prompt cut', () => {
    const { ids, mask } = fluxIds([5, 6, 7])
    assert.equal(ids.length, 512)
    assert.deepEqual([...ids.slice(0, 4)].map(Number), [5, 6, 7, 151_643])
    assert.deepEqual([...mask.slice(0, 4)].map(Number), [1, 1, 1, 0])
    assert.equal(Number(ids[511]), 151_643)
    const long = fluxIds(Array.from({ length: 600 }, (_, i) => i))
    assert.equal(long.ids.length, 512)
    assert.equal(Number(long.ids[511]), 511)
    assert.ok([...long.mask].every((m) => m === 1n))
  })

  test('the dynamic shift: mu from 0.5 at 256 tokens to 1.15 at 4096; the card’s sigmas at 1024 tokens and 4 steps', () => {
    assert.ok(Math.abs(fluxMu(256) - 0.5) < 1e-12)
    assert.ok(Math.abs(fluxMu(4096) - 1.15) < 1e-12)
    assert.ok(Math.abs(fluxMu(1024) - 0.63) < 1e-12)
    const s = fluxSigmas(1024)
    assert.equal(s.length, 5)
    const card = [1, 0.849, 0.652, 0.385, 0]
    s.forEach((v, i) => assert.ok(Math.abs(v - card[i]!) < 5e-4, `${i}: ${v}`))
    // Unshifted (mu = 0) they would be 1, 0.75, 0.5, 0.25, 0: the shift moves every step up.
    for (let i = 1; i < 4; i++) assert.ok(s[i]! > 1 - i / 4)
  })

  test('positions: the text (0, 0, 0, i); the picture row by row (0, y, x, 0)', () => {
    const t = fluxTextIds(3)
    assert.deepEqual([...t].map(Number), [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2])
    const p = fluxImageIds(2, 3)
    assert.deepEqual(
      [...p].map(Number),
      [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 2, 0],
    )
  })

  test('the latents unpacked channel first: token i is the pixel at (i / w, i % w)', () => {
    // 2 × 3 tokens of 2 channels: token i holds [i, 100 + i].
    const tokens = Float32Array.from({ length: 12 }, (_, k) => (k % 2 ? 100 : 0) + (k >> 1))
    const out = unpackLatents(tokens, 2, 3, 2)
    assert.deepEqual([...out], [0, 1, 2, 3, 4, 5, 100, 101, 102, 103, 104, 105])
  })

  test('16-bit floats: rounded to nearest even, overflow to Infinity, back again', () => {
    assert.equal(toHalfBits(1), 0x3c00)
    assert.equal(toHalfBits(-2.5), 0xc100)
    assert.equal(toHalfBits(0.1), 0x2e66)
    assert.equal(toHalfBits(65504), 0x7bff)
    assert.equal(toHalfBits(70000), 0x7c00)
    assert.equal(toHalfBits(1e-5), 0x00a8)
    // Rounded, not cut: 1 + 3/2048 is between 0x3c01 and 0x3c02, the tie goes to the even one.
    assert.equal(toHalfBits(1 + 3 * 2 ** -11), 0x3c02)
    assert.equal(toHalfBits(1 + 2 ** -11), 0x3c00)
    assert.equal(fromHalfBits(0x2e66), 0.0999755859375)
    assert.equal(fromHalfBits(0x7c00), Infinity)
    for (const v of [0.5, -3, 1024, 0.25]) assert.equal(fromHalfBits(toHalfBits(v)), v)
    // Whichever way onnxruntime gives a 16-bit tensor: bits, or numbers.
    assert.deepEqual([...halfValues(new T('float16', toHalf([1, 2]), [2]))], [1, 2])
    assert.deepEqual([...halfValues(new T('float16', Float32Array.of(1, 2), [2]))], [1, 2])
  })
})

describe('the stages (fake sessions)', () => {
  test('encode: the template’s ids padded to 512 with their mask → the 512 × 7680 embeddings as bits', async () => {
    const fed: Record<string, unknown>[] = []
    const encoder: OrtSession = {
      run: async (feeds) => {
        fed.push(feeds)
        return {
          prompt_embeds: new T('float16', new Uint16Array(EMBEDS).fill(0x3c00), [1, 512, 7680]),
        }
      },
    }
    const seen: string[] = []
    const out = await fluxEncode(ort, encoder, (t) => (seen.push(t), [9, 8]), 'a fox')
    assert.deepEqual(seen, [fluxPrompt('a fox')])
    assert.deepEqual((fed[0]!.input_ids as T).dims, [1, 512])
    assert.deepEqual(
      [...((fed[0]!.attention_mask as T).data as BigInt64Array).slice(0, 3)].map(Number),
      [1, 1, 0],
    )
    assert.equal(out.length, EMBEDS)
    assert.equal(out[0], 0x3c00)
    const wrong: OrtSession = {
      run: async () => ({ prompt_embeds: new T('float16', new Uint16Array(10), [1, 1, 10]) }),
    }
    await assert.rejects(
      fluxEncode(ort, wrong, () => [1], 'x'),
      /not its embeddings/,
    )
  })

  test('denoise: four steps over the shifted sigmas, sigma as the timestep, x += (next − now) × v, the same text and positions each step', async () => {
    const fed: Record<string, unknown>[] = []
    const transformer: OrtSession = {
      run: async (feeds) => {
        fed.push(feeds)
        // v = 1 everywhere.
        return {
          noise_pred: new T('float16', new Uint16Array(SEQ * 128).fill(0x3c00), [1, SEQ, 128]),
        }
      },
    }
    const steps: number[] = []
    const embeds = new Uint16Array(EMBEDS)
    const x = await fluxDenoise(
      ort,
      transformer,
      embeds,
      () => 0.5,
      (d) => steps.push(d),
    )
    assert.equal(fed.length, 4)
    assert.deepEqual(steps, [1, 2, 3, 4])
    const sigmas = fluxSigmas(SEQ)
    fed.forEach((f, k) => {
      const t = f.timestep as T
      assert.equal(t.type, 'float16')
      assert.ok(Math.abs(fromHalfBits((t.data as Uint16Array)[0]!) - sigmas[k]!) < 1e-3)
      assert.equal((f.hidden_states as T).type, 'float16')
      assert.deepEqual((f.hidden_states as T).dims, [1, 1024, 128])
      assert.equal((f.encoder_hidden_states as T).data, embeds)
      assert.deepEqual((f.img_ids as T).dims, [1, 1024, 4])
      assert.deepEqual((f.txt_ids as T).dims, [1, 512, 4])
    })
    // Noise -sqrt(2 ln 2) + sum of (next − now) = 0 − 1: the last sigma is 0.
    const noise = -Math.sqrt(2 * Math.log(2))
    assert.ok(Math.abs(x[0]! - (noise - 1)) < 1e-6)
    assert.equal(x.length, SEQ * 128)
    await assert.rejects(fluxDenoise(ort, transformer, new Uint16Array(5)), /not its embeddings/)
  })

  test('decode: the latents channel first into the VAE → 512 × 512 RGB, −1..1 to 0..255', async () => {
    let fed: T | undefined
    const vae: OrtSession = {
      run: async (feeds) => {
        fed = feeds.packed_latent as T
        const plane = 512 * 512
        const sample = new Float32Array(plane * 3)
        sample.fill(-1, 0, plane) // red 0
        sample.fill(1, plane, 2 * plane) // green 255
        sample.fill(0, 2 * plane) // blue 128
        return { sample: new T('float32', sample, [1, 3, 512, 512]) }
      },
    }
    const tokens = Float32Array.from({ length: SEQ * 128 }, (_, i) => i)
    const pic = await fluxDecode(ort, vae, tokens)
    assert.deepEqual(fed!.dims, [1, 128, 32, 32])
    assert.equal((fed!.data as Float32Array)[1], 128) // channel 0 of token 1
    assert.deepEqual([pic.width, pic.height], [512, 512])
    assert.deepEqual([...pic.rgb.slice(0, 3)], [0, 255, 128])
    await assert.rejects(fluxDecode(ort, vae, new Float32Array(3)), /not its latents/)
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS['flux2-klein-4b']
  const desktop: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
    webgpu: true,
    f16: true,
    memoryGb: 16,
  }
  test('FLUX.2 klein 4B: Apache-2.0, every file pinned (the shards too), on the graphics chip with shader-f16 only', () => {
    assert.ok(DEVICE_IMAGE_MODELS.includes('flux2-klein-4b'))
    assert.equal(M.repo, 'cgb/flux2-klein-4b-onnx-webgpu')
    assert.equal(M.revision, '1be6b745c3fab83f318a449a88dd4895ab17ef0c')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.licenseUrl, 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B')
    assert.equal(M.painter, 'flux')
    assert.equal(M.device, 'webgpu')
    assert.equal(M.f16, true)
    assert.equal(modelBytes(M), 6_548_134_469)
    assert.equal(imageSizeOf('flux2-klein-4b'), 512)
    assert.equal(deviceFit('flux2-klein-4b', desktop), 'ok')
    assert.equal(deviceFit('flux2-klein-4b', { ...desktop, f16: false }), 'no-f16')
    assert.equal(deviceFit('flux2-klein-4b', { ...desktop, webgpu: false }), 'no-webgpu')
    // A stage at a time: its graphics memory is the largest stage's (the transformer's 4.1 GB).
    assert.ok((M.gpuMemory ?? 0) >= 4 * GB)
    // Every part one of its files; every shard of a part too.
    for (const path of Object.values(M.nemoParts ?? {}))
      assert.ok(
        M.files.some((f) => f.path === path),
        path,
      )
    for (const shards of Object.values(M.partData ?? {}))
      for (const s of shards)
        assert.ok(
          M.files.some((f) => f.path === s),
          s,
        )
    assert.deepEqual(M.partData?.transformer, [
      'transformer_q8-00000.data',
      'transformer_q8-00001.data',
      'transformer_q8-00002.data',
    ])
    // Every file's path, size and SHA-256 as read from the repository's tree at the commit (the
    // LFS oids; each graph and the tokenizer hashed here as downloaded too) - one digest of them.
    assert.equal(
      createHash('sha256')
        .update(M.files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join('\n'))
        .digest('hex'),
      LISTING,
    )
    // Each file under the 2 GiB a browser's ArrayBuffer can hold.
    for (const f of M.files) assert.ok(f.bytes < 2 * GB, f.path)
  })

  test('only its pinned addresses, and only after a yes to it at its size', () => {
    for (const url of modelUrls(M)) {
      assert.ok(
        url.startsWith(
          'https://huggingface.co/cgb/flux2-klein-4b-onnx-webgpu/resolve/1be6b745c3fab83f318a449a88dd4895ab17ef0c/',
        ),
        url,
      )
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(M.revision, 'main')), url)
    }
    const fp32 = modelUrls(M)[0]!.replace(/[^/]+$/, 'transformer_q8.onnx')
    assert.ok(!isModelFileUrl(M, fp32))
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'flux2-klein-4b', bytes }))
    assert.ok(!consentHolds(M, { model: 'lcm-dreamshaper-v7', bytes }))
    assert.ok(!consentHolds(M, { model: 'flux2-klein-4b', bytes: bytes - 1 }))
  })

  test('the messages: a stage and its tensor checked; a tensor over the bound dropped', () => {
    const t = new Uint8Array(8)
    assert.deepEqual(
      readRequest({
        rid: 1,
        op: 'image',
        model: 'flux2-klein-4b',
        prompt: 'p',
        stage: 'denoise',
        tensor: t,
      }),
      {
        rid: 1,
        op: 'image',
        model: 'flux2-klein-4b',
        prompt: 'p',
        stage: 'denoise',
        tensor: t,
      },
    )
    assert.equal(
      readRequest({ rid: 1, op: 'image', model: 'flux2-klein-4b', prompt: 'p', stage: 'paint' }),
      undefined,
    )
    assert.equal(
      readResponse({ rid: 1, op: 'ok', tensor: new Uint8Array(9 * 1024 * 1024) })?.op,
      'ok',
    )
    assert.equal(
      (
        readResponse({ rid: 1, op: 'ok', tensor: new Uint8Array(9 * 1024 * 1024) }) as {
          tensor?: unknown
        }
      ).tensor,
      undefined,
    )
    assert.equal((readResponse({ rid: 1, op: 'ok', tensor: t }) as { tensor?: unknown }).tensor, t)
  })

  test('the page: a fresh worker per stage, ended once its stage is done (onnxruntime’s WebGPU keeps the memory of a session that ran)', () => {
    const c = src('device-models/client.ts')
    assert.match(
      c,
      /const fluxStage = async \(body: Body\) => \{\s+try \{\s+return await call\('image', body/,
    )
    assert.match(c, /\} finally \{\s+\/\/[^\n]*\n\s+stop\('image', 'aborted'\)/)
    const w = src('device-models/worker-main.ts')
    // The worker builds the ONE part of its stage, never the others.
    assert.match(
      w,
      /const fluxPartOf = async \(m: DeviceModel, part: 'encoder' \| 'transformer' \| 'vae'\)/,
    )
  })
})

describe('the memory rule at the browser’s cap: a shader-f16 model past it is offered with a warning', () => {
  const M = DEVICE_MODELS['flux2-klein-4b']
  // Chrome's `navigator.deviceMemory` says 8 at most: half of it (4 GB) is under FLUX's 4.5 GB on
  // every device, however much it has.
  const chrome: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
    webgpu: true,
    f16: true,
    memoryGb: 8,
    gpuBuffer: 4 * GB,
  }
  test('the cap is 8 GB, and FLUX’s 4.5 GB is over half of it', () => {
    assert.equal(DEVICE_MEMORY_CAP_GB, 8)
    assert.equal(M.gpuMemory, 4.5 * GB)
    assert.equal(gpuMemoryFits(M.gpuMemory!, chrome), false)
  })
  test('an f16 model at the cap: offered with the warning (gpu-unsure), not too big', () => {
    assert.equal(deviceFit('flux2-klein-4b', chrome), 'gpu-unsure')
    assert.equal(gpuMemoryPastCap(M, chrome), true)
    // A browser that says more than 8 GB: judged by half of it, as before (9 GB: 4.5 fits).
    assert.equal(deviceFit('flux2-klein-4b', { ...chrome, memoryGb: 16 }), 'ok')
    assert.equal(deviceFit('flux2-klein-4b', { ...chrome, memoryGb: 9 }), 'ok')
  })
  test('an f16 model below the cap: still too big (half of what is said)', () => {
    for (const memoryGb of [4, 6, 7.9])
      assert.equal(deviceFit('flux2-klein-4b', { ...chrome, memoryGb }), 'too-big', `${memoryGb}`)
    assert.equal(gpuMemoryPastCap(M, { ...chrome, memoryGb: 4 }), false)
    // Granite (f16, 2 GB) below the cap: half of 3 GB is under 2 GB - too big, as before.
    assert.equal(deviceFit('granite-speech-2b', { ...chrome, memoryGb: 3 }), 'too-big')
  })
  test('the browser says no memory (Safari, Firefox): too big, as before', () => {
    const { memoryGb: _, ...none } = chrome
    assert.equal(deviceFit('flux2-klein-4b', none), 'too-big')
    assert.equal(gpuMemoryPastCap(M, none), false)
  })
  test('a small graphics chip (maxBufferSize under 1 GB): too big, even at the cap', () => {
    const small = { ...chrome, gpuBuffer: SMALL_GPU_BUFFER - 1 }
    assert.equal(deviceFit('flux2-klein-4b', small), 'too-big')
    assert.equal(gpuMemoryPastCap(M, small), false)
    assert.equal(
      deviceFit('flux2-klein-4b', { ...chrome, gpuBuffer: SMALL_GPU_BUFFER }),
      'gpu-unsure',
    )
  })
  test('without shader-f16 it is not offered at all', () => {
    assert.equal(deviceFit('flux2-klein-4b', { ...chrome, f16: false }), 'no-f16')
  })
  test('a model without f16: the half-of-memory rule exactly, at the cap too', () => {
    // No model of 32-bit math in the catalogue is over 4 GB: the rule itself, on such a model.
    assert.equal(gpuMemoryPastCap({}, chrome), false)
    assert.equal(gpuMemoryPastCap({ f16: undefined }, { ...chrome, memoryGb: 16 }), false)
    // Voxtral (3.5 GB, no f16): fits at the cap, too big under 7 GB - as before.
    assert.equal(DEVICE_MODELS['voxtral-mini-realtime'].f16, undefined)
    assert.equal(deviceFit('voxtral-mini-realtime', chrome), 'ok')
    assert.equal(deviceFit('voxtral-mini-realtime', { ...chrome, memoryGb: 6 }), 'too-big')
    // No model without f16 is ever 'gpu-unsure', whatever the memory said.
    for (const id of Object.keys(DEVICE_MODELS) as (keyof typeof DEVICE_MODELS)[])
      if (!DEVICE_MODELS[id].f16)
        for (const memoryGb of [1, 2, 4, 8, 16])
          assert.notEqual(deviceFit(id, { ...chrome, memoryGb }), 'gpu-unsure', `${id} ${memoryGb}`)
  })
  test('Settings says how much graphics memory, from the catalogue entry, on the row and in the consent', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(
      ui,
      /fit === 'gpu-unsure'[\s\S]{0,400}fit: 'heavy'[\s\S]{0,200}t\('od\.gpuMemoryUnsure', \{[\s\S]{0,80}memory: formatBytes\(locale, model\.gpuMemory/,
    )
  })
})

describe('the page: three stages, three workers, each ended after its stage', () => {
  class FakeWorker {
    static made: FakeWorker[] = []
    posted: Record<string, unknown>[] = []
    terminated = false
    device: string
    onmessage: ((e: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    constructor(device: string) {
      this.device = device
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
  const ability: DeviceAbility = {
    webAssembly: true,
    simd: true,
    worker: true,
    caches: true,
    ios: false,
    webgpu: true,
    f16: true,
    memoryGb: 16,
  }
  const use = () => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: (device) => new FakeWorker(device) as unknown as Worker,
      ability: () => ability,
    })
  }
  const tick = () => new Promise((r) => setImmediate(r))
  afterEach(() => resetDeviceModelsForTests())

  test('encode, denoise, decode: each in a fresh GPU worker, terminated once its answer is in; what a stage gives goes to the next', async () => {
    use()
    const running = generateImageOnDevice('flux2-klein-4b', 'a fox', undefined, 60_000)
    await tick()
    const [enc] = FakeWorker.made
    assert.equal(enc!.device, 'webgpu')
    assert.equal(enc!.posted[0]!.stage, 'encode')
    const embeds = new Uint8Array([1, 2, 3, 4])
    enc!.reply({ rid: enc!.posted[0]!.rid, op: 'ok', tensor: embeds })
    await tick()
    assert.equal(enc!.terminated, true)
    assert.deepEqual(deviceImageProgress(), { model: 'flux2-klein-4b', done: 1, total: 6 })
    const den = FakeWorker.made[1]!
    assert.notEqual(den, enc)
    assert.equal(den.posted[0]!.stage, 'denoise')
    assert.equal(den.posted[0]!.tensor, embeds)
    den.reply({ rid: den.posted[0]!.rid, op: 'progress', loaded: 2, total: 4 })
    assert.deepEqual(deviceImageProgress(), { model: 'flux2-klein-4b', done: 3, total: 6 })
    const latents = new Uint8Array([5, 6, 7, 8])
    den.reply({ rid: den.posted[0]!.rid, op: 'ok', tensor: latents })
    await tick()
    assert.equal(den.terminated, true)
    const dec = FakeWorker.made[2]!
    assert.equal(dec.posted[0]!.stage, 'decode')
    assert.equal(dec.posted[0]!.tensor, latents)
    const png = new Uint8Array([137, 80, 78, 71])
    dec.reply({ rid: dec.posted[0]!.rid, op: 'ok', image: png })
    assert.deepEqual(await running, png)
    assert.equal(dec.terminated, true)
    assert.equal(FakeWorker.made.length, 3)
    assert.deepEqual(runningJobsForTests(), [])
  })

  test('Stop during a stage: its worker terminated, no later stage started', async () => {
    use()
    const ctl = new AbortController()
    const running = generateImageOnDevice('flux2-klein-4b', 'a fox', ctl.signal, 60_000)
    await tick()
    const enc = FakeWorker.made[0]!
    enc.reply({ rid: enc.posted[0]!.rid, op: 'ok', tensor: new Uint8Array(4) })
    await tick()
    ctl.abort()
    await assert.rejects(running, (e: unknown) => (e as Error).name === 'AbortError')
    await tick()
    assert.equal(FakeWorker.made[1]!.terminated, true)
    assert.equal(FakeWorker.made.length, 2)
  })

  test('a stage that gives nothing for the next is a failure', async () => {
    use()
    const running = generateImageOnDevice('flux2-klein-4b', 'a fox', undefined, 60_000)
    await tick()
    const enc = FakeWorker.made[0]!
    enc.reply({ rid: enc.posted[0]!.rid, op: 'ok' })
    await assert.rejects(
      running,
      (e: unknown) => e instanceof DeviceModelError && e.kind === 'failed',
    )
    assert.equal(FakeWorker.made.length, 1)
  })
})
