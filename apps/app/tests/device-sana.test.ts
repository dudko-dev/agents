import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_IMAGE_MODELS,
  DEVICE_MODELS,
  GB,
  deviceFit,
  imageSizeOf,
  modelBytes,
  modelUrls,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import { toHalfBits } from '../src/device-models/flux.ts'
import {
  SANA_INSTRUCTION,
  SANA_ROW_BYTES,
  SANA_SCALE_BYTES,
  sanaDecode,
  sanaDenoise,
  sanaEmbeddings,
  sanaEncode,
  sanaIds,
  sanaTimesteps,
} from '../src/device-models/sana.ts'
import {
  DeviceModelError,
  deviceImageProgress,
  generateImageOnDevice,
  resetDeviceModelsForTests,
  runningJobsForTests,
} from '../src/device-models/client.ts'
import { DEVICE_PICTURE_LINE } from '../src/agent/instructions.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * SANA-Sprint 0.6B 1024 px: the app's own pipeline (`sana.ts`) on fake sessions, and its guards.
 * Ran FOR REAL in Node on the pinned files (onnxruntime-node CPU, 2026-12-07): "a red fox sitting
 * in the snow, watercolor painting" → a watercolour of a red fox in the snow at 1024 px (the
 * encoder 17 s, two steps 22 s, the decoder 25 s on 4 cores). Not in a browser here: SwiftShader's
 * adapter has no `shader-f16`.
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
const W = 2304
const N = 32 * 32 * 32
const LISTING = 'a14bb6e0250480b033a8c606004a254d857cd0d2d4ca6eb05ad539b46c768db2'

/** A tokenizer of one id per character: what was asked, recorded. */
const chars = (seen: string[]) => (text: string) => (
  seen.push(text),
  [...text].map((c) => c.charCodeAt(0))
)

describe('the pieces', () => {
  test('the instruction: the pipeline’s eight lines, joined by new lines, ending "User Prompt: "', () => {
    const lines = SANA_INSTRUCTION.split('\n')
    assert.equal(lines.length, 8)
    assert.ok(lines[0]!.startsWith("Given a user prompt, generate an 'Enhanced prompt'"))
    assert.equal(lines[7], 'User Prompt: ')
  })

  test('the ids: <bos>, the instruction, the prompt in lower case and trimmed; kept the first row and the instruction’s last token on', () => {
    const seen: string[] = []
    const { ids, keep } = sanaIds(chars(seen), '  A Red FOX ')
    assert.deepEqual(seen, [SANA_INSTRUCTION, `${SANA_INSTRUCTION}a red fox`])
    const head = SANA_INSTRUCTION.length + 1
    assert.equal(ids[0], 2)
    assert.equal(ids.length, head + 'a red fox'.length)
    assert.deepEqual(keep.slice(0, 3), [0, head - 1, head])
    assert.equal(keep.length, 1 + 1 + 'a red fox'.length)
    assert.equal(keep.at(-1), ids.length - 1)
  })

  test('a long prompt: cut at the instruction + 298, so the caption is at most 300 rows', () => {
    const { ids, keep } = sanaIds(chars([]), 'x'.repeat(1000))
    const head = SANA_INSTRUCTION.length + 1
    assert.equal(ids.length, head + 298)
    assert.equal(keep.length, 300)
  })

  test('the 4-bit table: (nibble − 8) × the block’s 16-bit scale, the even column in the low nibble', async () => {
    assert.equal(SANA_ROW_BYTES, 1152)
    assert.equal(SANA_SCALE_BYTES, 144)
    const q = new Uint8Array(SANA_ROW_BYTES)
    q[0] = 0x3a // column 0: 0xa − 8 = 2; column 1: 0x3 − 8 = −5
    q[17] = 0xf0 // column 35: 15 − 8 = 7
    const scales = new Uint8Array(SANA_SCALE_BYTES)
    const sv = new DataView(scales.buffer)
    sv.setUint16(0, toHalfBits(0.5), true)
    sv.setUint16(2, toHalfBits(-2), true)
    const asked: number[] = []
    const out = await sanaEmbeddings([7, 7], async (id) => (asked.push(id), { q, scales }))
    assert.deepEqual(asked, [7, 7])
    assert.equal(out.length, 2 * W)
    assert.equal(out[0], 1)
    assert.equal(out[1], -2.5)
    assert.equal(out[2], -4) // nibble 0: −8 × 0.5
    assert.equal(out[32], 16) // block 1, nibble 0: −8 × −2
    assert.equal(out[35], -14)
    assert.equal(out[W], 1)
  })

  test('the table: an id outside the vocabulary or a row of another size refused', async () => {
    const row = async () => ({
      q: new Uint8Array(SANA_ROW_BYTES),
      scales: new Uint8Array(SANA_SCALE_BYTES),
    })
    await assert.rejects(sanaEmbeddings([256_000], row), /not its token/)
    await assert.rejects(sanaEmbeddings([-1], row), /not its token/)
    await assert.rejects(sanaEmbeddings([1.5], row), /not its token/)
    await sanaEmbeddings([255_999], row)
    await assert.rejects(
      sanaEmbeddings([1], async () => ({
        q: new Uint8Array(SANA_ROW_BYTES - 1),
        scales: new Uint8Array(SANA_SCALE_BYTES),
      })),
      /not its table/,
    )
  })

  test('the timesteps: π/2 (1.5708), 1.3, then 0 - the pipeline’s two steps', () => {
    assert.deepEqual(sanaTimesteps(), [1.5708, 1.3, 0])
  })
})

describe('the stages (fake sessions)', () => {
  const row = async (id: number) => {
    const q = new Uint8Array(SANA_ROW_BYTES).fill(0x99) // 1 everywhere
    const scales = new Uint8Array(SANA_SCALE_BYTES)
    const sv = new DataView(scales.buffer)
    for (let b = 0; b < 72; b++) sv.setUint16(b * 2, toHalfBits(id), true)
    return { q, scales }
  }

  test('encode: the table’s rows into the encoder as `embeds`, the kept rows of `hidden` back', async () => {
    let fed: T | undefined
    const encoder: OrtSession = {
      run: async (feeds) => {
        fed = feeds.embeds as T
        // Each row's states: its position.
        const t = fed.dims[1]!
        const h = new Float32Array(t * W)
        for (let r = 0; r < t; r++) h.fill(r, r * W, (r + 1) * W)
        return { hidden: new T('float32', h, [1, t, W]) }
      },
    }
    const tokenize = (text: string) =>
      text === SANA_INSTRUCTION ? [10, 11, 12] : [10, 11, 12, 13, 14]
    const caption = await sanaEncode(ort, encoder, tokenize, row, 'Fox')
    // <bos> + 5 ids; the embeddings are the ids (scale = id, value 1).
    assert.deepEqual(fed!.dims, [1, 6, W])
    assert.deepEqual(
      [0, 1, 2, 5].map((r) => (fed!.data as Float32Array)[r * W]),
      [2, 10, 11, 14],
    )
    // Kept: row 0, then from the instruction's last token (row 3) on.
    assert.equal(caption.length, 4 * W)
    assert.deepEqual(
      [0, 1, 2, 3].map((r) => caption[r * W]),
      [0, 3, 4, 5],
    )
    const wrong: OrtSession = {
      run: async () => ({ hidden: new T('float32', new Float32Array(3), [1, 1, 3]) }),
    }
    await assert.rejects(sanaEncode(ort, wrong, tokenize, row, 'x'), /not its states/)
  })

  test('denoise: two steps of TrigFlow - the input scaled, its time, guidance 4.5 × 0.1, the flow, x0, fresh noise; x0 / σ_d back', async () => {
    const fed: Record<string, T>[] = []
    const transformer: OrtSession = {
      run: async (feeds) => {
        fed.push(feeds as Record<string, T>)
        return { velocity: new T('float32', new Float32Array(N).fill(0.25), [1, 32, 32, 32]) }
      },
    }
    const caption = new Float32Array(5 * W)
    const steps: number[] = []
    const out = await sanaDenoise(
      ort,
      transformer,
      caption,
      () => 0.5,
      (d, t) => steps.push(d * 10 + t),
    )
    assert.deepEqual(steps, [12, 22])
    assert.equal(fed.length, 2)
    // The reference, by hand: noise g (Box-Muller at 0.5, 0.5) × σ_d, then the steps.
    const g = -Math.sqrt(2 * Math.log(2))
    let x = g * 0.5
    let x0 = 0
    const times = [1.5708, 1.3, 0]
    for (let k = 0; k < 2; k++) {
      const s = times[k]!
      const c = Math.sin(s) / (Math.sin(s) + Math.cos(s))
      const norm = Math.sqrt(c ** 2 + (1 - c) ** 2)
      const input = (x / 0.5) * norm
      const f = fed[k]!
      assert.ok(Math.abs((f.latents.data as Float32Array)[7]! - input) < 1e-5, `input ${k}`)
      assert.deepEqual(f.latents.dims, [1, 32, 32, 32])
      assert.ok(Math.abs((f.timestep.data as Float32Array)[0]! - c) < 1e-6, `time ${k}`)
      assert.ok(Math.abs((f.guidance.data as Float32Array)[0]! - 0.45) < 1e-6)
      assert.equal(f.caption.data, caption)
      assert.deepEqual(f.caption.dims, [1, 5, W])
      const flow = (((1 - 2 * c) * input + (1 - 2 * c + 2 * c * c) * 0.25) / norm) * 0.5
      x0 = Math.cos(s) * x - Math.sin(s) * flow
      x = Math.cos(times[k + 1]!) * x0 + Math.sin(times[k + 1]!) * g * 0.5
    }
    assert.equal(out.length, N)
    assert.ok(Math.abs(out[7]! - x0 / 0.5) < 1e-5, `${out[7]} vs ${x0 / 0.5}`)
  })

  test('denoise: a caption of no rows, of a part of a row or over 300 rows refused; a wrong prediction too', async () => {
    const ok: OrtSession = {
      run: async () => ({ velocity: new T('float32', new Float32Array(N), [1, 32, 32, 32]) }),
    }
    await assert.rejects(sanaDenoise(ort, ok, new Float32Array(0)), /not its caption/)
    await assert.rejects(sanaDenoise(ort, ok, new Float32Array(W + 1)), /not its caption/)
    await assert.rejects(sanaDenoise(ort, ok, new Float32Array(301 * W)), /not its caption/)
    await sanaDenoise(ort, ok, new Float32Array(300 * W))
    const wrong: OrtSession = {
      run: async () => ({ velocity: new T('float32', new Float32Array(3), [3]) }),
    }
    await assert.rejects(sanaDenoise(ort, wrong, new Float32Array(W)), /not its prediction/)
  })

  test('decode: the latents / 0.41407 into the DC-AE → 1024 × 1024 RGB, −1..1 to 0..255', async () => {
    let fed: T | undefined
    const vae: OrtSession = {
      run: async (feeds) => {
        fed = feeds.latents as T
        const plane = 1024 * 1024
        const image = new Float32Array(plane * 3)
        image.fill(-1, 0, plane)
        image.fill(1, plane, 2 * plane)
        image.fill(0, 2 * plane)
        return { image: new T('float32', image, [1, 3, 1024, 1024]) }
      },
    }
    const pic = await sanaDecode(ort, vae, new Float32Array(N).fill(0.41407))
    assert.deepEqual(fed!.dims, [1, 32, 32, 32])
    assert.ok(Math.abs((fed!.data as Float32Array)[0]! - 1) < 1e-6)
    assert.deepEqual([pic.width, pic.height], [1024, 1024])
    assert.deepEqual([...pic.rgb.slice(0, 3)], [0, 255, 128])
    await assert.rejects(sanaDecode(ort, vae, new Float32Array(3)), /not its latents/)
    const small: OrtSession = {
      run: async () => ({ image: new T('float32', new Float32Array(3 * 4), [1, 3, 2, 2]) }),
    }
    await assert.rejects(sanaDecode(ort, small, new Float32Array(N)), /not its picture/)
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS['sana-sprint-0.6b']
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
  test('SANA-Sprint 0.6B: Apache-2.0 with Gemma’s terms said, every file pinned, on the graphics chip with shader-f16 only, 1024 px', () => {
    assert.ok(DEVICE_IMAGE_MODELS.includes('sana-sprint-0.6b'))
    assert.equal(M.repo, 'UtopiaIA/sana-sprint-0.6b-1024px-onnx-web')
    assert.equal(M.revision, '131c0f31f7607f8e92e7209dfeb968e8b7f44374')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.gemmaTerms, true)
    assert.equal(M.painter, 'sana')
    assert.equal(M.device, 'webgpu')
    assert.equal(M.f16, true)
    assert.equal(modelBytes(M), 3_172_403_893)
    assert.equal(imageSizeOf('sana-sprint-0.6b'), 1024)
    assert.equal(deviceFit('sana-sprint-0.6b', desktop), 'ok')
    assert.equal(deviceFit('sana-sprint-0.6b', { ...desktop, f16: false }), 'no-f16')
    assert.equal(deviceFit('sana-sprint-0.6b', { ...desktop, webgpu: false }), 'no-webgpu')
    assert.equal(deviceFit('sana-sprint-0.6b', { ...desktop, memoryGb: 2 }), 'too-big')
    assert.equal(M.gpuMemory, 2 * GB)
    for (const path of Object.values(M.nemoParts ?? {}))
      assert.ok(
        M.files.some((f) => f.path === path),
        path,
      )
    assert.equal(
      createHash('sha256')
        .update(M.files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join('\n'))
        .digest('hex'),
      LISTING,
    )
    for (const f of M.files) assert.ok(f.bytes < 2 * GB, f.path)
  })

  test('only its pinned addresses - the tokenizer from the original repository at the commit the export names - and only after a yes at its size', () => {
    const urls = modelUrls(M)
    assert.equal(
      urls[0],
      'https://huggingface.co/Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers/resolve/aa76e7f4f4928f378716b6716a2130fba3caf5b1/tokenizer/tokenizer.json',
    )
    for (const url of urls.slice(1))
      assert.ok(
        url.startsWith(
          'https://huggingface.co/UtopiaIA/sana-sprint-0.6b-1024px-onnx-web/resolve/131c0f31f7607f8e92e7209dfeb968e8b7f44374/',
        ),
        url,
      )
    for (const url of urls) {
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(/[0-9a-f]{40}/, 'main')), url)
    }
    // The tokenizer at the export's address is not its file; the encoder of pictures from pictures neither.
    assert.ok(!isModelFileUrl(M, urls[1]!.replace(/text_encoder\/.*$/, 'tokenizer/tokenizer.json')))
    assert.ok(
      !isModelFileUrl(M, urls[1]!.replace(/text_encoder\/.*$/, 'vae_encoder/model_fp16.onnx')),
    )
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'sana-sprint-0.6b', bytes }))
    assert.ok(!consentHolds(M, { model: 'flux2-klein-4b', bytes }))
    assert.ok(!consentHolds(M, { model: 'sana-sprint-0.6b', bytes: bytes - 1 }))
  })

  test('the worker: its stages only, each building ONE part; the encoder with the rows of its table', () => {
    const w = src('device-models/worker-main.ts')
    assert.match(w, /m\.painter !== 'flux' && m\.painter !== 'sana'\)\) throw new Missing\(\)/)
    assert.match(w, /if \(m\.painter === 'sana'\) \{\s+const table = await bytes\(parts\.table/)
    assert.match(w, /painter === 'sana'\) \{[\s\S]{0,700}stagedPartOf\(m, 'encoder'\)/)
  })

  test('Settings and the assistant say 1024 px; the consent says Gemma’s terms before the yes', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /m\.painter === 'sana'\s+\? 'od\.consentImages1024'/)
    assert.match(
      ui,
      /DEVICE_MODELS\[row\.model\.id\]\.gemmaTerms && \([\s\S]{0,200}t\('od\.imageLicenceGemma'/,
    )
    assert.match(
      src('ui/settings/ImagesOnDevice.tsx'),
      /m\.painter === 'sana'\s+\? 'img\.deviceNote1024'/,
    )
    assert.match(DEVICE_PICTURE_LINE, /384, 512 or 1024 pixels/)
    const en = src('i18n/en.ts')
    assert.match(en, /'od\.consentImages1024':\s+'[^']*1024 × 1024 pixels/)
    assert.match(
      en,
      /'od\.imageLicenceGemma':\s+'[^']*Gemma Terms of Use[^']*Prohibited Use Policy/,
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
  const tick = () => new Promise((r) => setImmediate(r))
  afterEach(() => resetDeviceModelsForTests())

  test('encode, denoise (2 steps), decode: each in a fresh GPU worker, terminated after; progress out of 4', async () => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: (device) => new FakeWorker(device) as unknown as Worker,
      ability: () => ability,
    })
    const running = generateImageOnDevice('sana-sprint-0.6b', 'a fox', undefined, 60_000)
    await tick()
    const enc = FakeWorker.made[0]!
    assert.equal(enc.device, 'webgpu')
    assert.equal(enc.posted[0]!.stage, 'encode')
    const caption = new Uint8Array(8)
    enc.reply({ rid: enc.posted[0]!.rid, op: 'ok', tensor: caption })
    await tick()
    assert.equal(enc.terminated, true)
    assert.deepEqual(deviceImageProgress(), { model: 'sana-sprint-0.6b', done: 1, total: 4 })
    const den = FakeWorker.made[1]!
    assert.equal(den.posted[0]!.stage, 'denoise')
    assert.equal(den.posted[0]!.tensor, caption)
    den.reply({ rid: den.posted[0]!.rid, op: 'progress', loaded: 1, total: 2 })
    assert.deepEqual(deviceImageProgress(), { model: 'sana-sprint-0.6b', done: 2, total: 4 })
    const latents = new Uint8Array(4)
    den.reply({ rid: den.posted[0]!.rid, op: 'ok', tensor: latents })
    await tick()
    assert.equal(den.terminated, true)
    assert.deepEqual(deviceImageProgress(), { model: 'sana-sprint-0.6b', done: 3, total: 4 })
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

  test('a stage that gives nothing for the next is a failure', async () => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: (device) => new FakeWorker(device) as unknown as Worker,
      ability: () => ability,
    })
    const running = generateImageOnDevice('sana-sprint-0.6b', 'a fox', undefined, 60_000)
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
