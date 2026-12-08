import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import { deviceImageModel } from '../src/device-models/adapters.ts'
import {
  DeviceModelError,
  deviceImageProgress,
  generateImageOnDevice,
  resetDeviceModelsForTests,
  runningJobsForTests,
  stopDeviceImage,
} from '../src/device-models/client.ts'
import { RuntimeFileRefused, sessionDevices } from '../src/device-models/gate.ts'
import {
  DEVICE_IMAGE_MODEL,
  DEVICE_MODELS,
  IMAGE_BOUND_MS,
  deviceFit,
  imagesOnDeviceShown,
  modelBytes,
  runtimeBytesOf,
  WEBGPU_RUNTIME_BYTES,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import {
  MAX_IMAGE_BYTES,
  MAX_PROMPT_CHARS,
  readRequest,
  readResponse,
} from '../src/device-models/protocol.ts'
import { DEVICE_PICTURE_LINE, pictureRule, systemInstruction } from '../src/agent/instructions.ts'
import { resolveImageSource } from '../src/models/image.ts'
import { en } from '../src/i18n/en.ts'

/**
 * Pictures on this device (`generate_image` "On this device": Janus-Pro-1B on the graphics chip).
 * Each guard here has a mutation check (the pull request lists them).
 */

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const desktop: DeviceAbility = {
  webAssembly: true,
  simd: true,
  worker: true,
  caches: true,
  ios: false,
  webgpu: true,
}

describe('the catalogue entry', () => {
  test('Janus-Pro-1B: a pinned commit, its six parts and its tokenizer, 1.5 GB, on the graphics chip', () => {
    const m = DEVICE_MODELS[DEVICE_IMAGE_MODEL]
    assert.equal(m.kind, 'image')
    assert.equal(m.repo, 'onnx-community/Janus-Pro-1B-ONNX')
    assert.equal(m.revision, '04efdf2e36cb07a034b0d94f7322356b292f0418')
    assert.equal(m.device, 'webgpu')
    // Exactly the parts transformers.js 4.3.2 loads for `MultiModalityCausalLM` (all six, the text
    // head too: it is loaded, never run for a picture).
    assert.deepEqual(
      m.files
        .filter((f) => f.path.endsWith('.onnx'))
        .map((f) => f.path)
        .sort(),
      [
        'onnx/gen_head_q4.onnx',
        'onnx/gen_img_embeds_q4.onnx',
        'onnx/image_decode_q4.onnx',
        'onnx/language_model_q4.onnx',
        'onnx/lm_head_q4.onnx',
        'onnx/prepare_inputs_embeds_quantized.onnx',
      ],
    )
    assert.equal(modelBytes(DEVICE_IMAGE_MODEL), 1_635_806_328)
    // The GPU runtime is what its consent counts.
    assert.equal(runtimeBytesOf(DEVICE_IMAGE_MODEL), WEBGPU_RUNTIME_BYTES)
    // The weights' hashes are the listing's LFS ids at that commit (2026-12-06).
    assert.equal(
      m.files.find((f) => f.path === 'onnx/language_model_q4.onnx')?.sha256,
      'acdf40d04c8b0a42afbc1289332ac706b9ff2a9d7dd4bbd4806a5e5c9e388ca0',
    )
  })
  test('only with a WebGPU adapter, never on a phone or a small device - said before any download', () => {
    assert.equal(deviceFit(DEVICE_IMAGE_MODEL, desktop), 'ok')
    assert.equal(deviceFit(DEVICE_IMAGE_MODEL, { ...desktop, webgpu: false }), 'no-webgpu')
    const { webgpu: _drop, ...unknown } = desktop
    assert.equal(deviceFit(DEVICE_IMAGE_MODEL, unknown), 'no-webgpu')
    assert.equal(deviceFit(DEVICE_IMAGE_MODEL, { ...desktop, ios: true }), 'too-big')
    assert.equal(deviceFit(DEVICE_IMAGE_MODEL, { ...desktop, memoryGb: 2 }), 'too-big')
  })
  test('a bound, not a measurement: 15 minutes a picture', () => {
    assert.equal(IMAGE_BOUND_MS, 15 * 60_000)
  })
})

describe('where its parts run', () => {
  test('each part on the worker’s device or on the CPU of its runtime - any other device refuses the model', () => {
    const m = DEVICE_MODELS[DEVICE_IMAGE_MODEL]
    const parts = sessionDevices(m) as Record<string, string>
    assert.equal(parts.language_model, 'webgpu')
    assert.equal(parts.prepare_inputs_embeds, 'wasm')
    assert.equal(parts.lm_head, 'wasm')
    // A model of one part: its device, as before.
    assert.equal(sessionDevices(DEVICE_MODELS['whisper-base']), 'wasm')
    assert.equal(sessionDevices(DEVICE_MODELS['whisper-large-v3-turbo']), 'webgpu')
    // A part named for another device than the worker's (or the CPU) is refused.
    assert.throws(
      () => sessionDevices({ device: 'wasm', sessions: { a: 'webgpu' } }),
      (e: unknown) => e instanceof RuntimeFileRefused && e.reason === 'device',
    )
    assert.throws(
      () => sessionDevices({ device: 'webgpu', sessions: { a: 'webnn' as 'wasm' } }),
      RuntimeFileRefused,
    )
  })
  test('the worker builds it from its parts at the pinned commit, only when kept, on its own device - and guidance as DeepSeek’s', () => {
    const worker = src('device-models/worker-main.ts')
    const painter = worker.slice(
      worker.indexOf('const painterOf'),
      worker.indexOf('const unconditionalAsJanus'),
    )
    // Janus-Pro's painter only (LCM's is `lcmOf`).
    assert.match(painter, /if \(m\.kind !== 'image' \|\| m\.painter\) throw new Missing\(\)/)
    assert.match(
      painter,
      /if \(!\(await modelKept\(m, await openCache\(\)\)\)\) throw new Missing\(\)/,
    )
    assert.match(painter, /const tf = await loadRuntime\(m\.device\)/)
    assert.match(painter, /device: sessionDevices\(m\)/)
    assert.match(painter, /revision: m\.revision/)
    // Guidance as DeepSeek's own code does it, on every model of pictures built.
    assert.match(painter, /unconditionalAsJanus\(painter\)\n\s+return painter/)
    assert.ok(
      painter.indexOf('modelKept') < painter.indexOf('loadRuntime'),
      'nothing loads for a model that is not kept',
    )
    // A model of pictures is never built as a pipeline of the others.
    assert.match(
      worker,
      /if \(m\.kind === 'image' \|\| m\.kind === 'speech' \|\| m\.kind === 'classifier'\)\s+throw new RuntimeRefused\(\)/,
    )
    // The unconditional row: the prompt's first and last tokens, pads between, attended.
    const uncond = worker.slice(worker.indexOf('const unconditionalAsJanus'))
    assert.match(uncond, /j === 0 \|\| j === n - 1 \? ids\[j\] : BigInt\(config\.pad_token_id\)/)
    assert.match(uncond, /out\.attention_mask = tf\.ones\(\[rows, n\]\)/)
    // Progress by image tokens; the picture handed over as PNG bytes.
    assert.match(worker, /post\(\{ rid, op: 'progress', loaded: steps, total \}\)/)
    assert.match(worker, /toBlob\('image\/png'\)/)
  })
})

describe('the worker’s messages for a picture', () => {
  test('a request: a description within the bound, nothing else', () => {
    assert.deepEqual(readRequest({ rid: 1, op: 'image', model: 'janus-pro-1b', prompt: 'a fox' }), {
      rid: 1,
      op: 'image',
      model: 'janus-pro-1b',
      prompt: 'a fox',
    })
    assert.equal(
      readRequest({ rid: 1, op: 'image', model: 'janus-pro-1b', prompt: ' ' }),
      undefined,
    )
    assert.equal(readRequest({ rid: 1, op: 'image', model: 'janus-pro-1b' }), undefined)
    assert.equal(
      readRequest({
        rid: 1,
        op: 'image',
        model: 'janus-pro-1b',
        prompt: 'x'.repeat(MAX_PROMPT_CHARS + 1),
      }),
      undefined,
    )
    assert.equal(readRequest({ rid: 1, op: 'image', model: 'dall-e', prompt: 'a fox' }), undefined)
  })
  test('an answer: the picture only as bytes, within the bound', () => {
    const png = new Uint8Array([137, 80, 78, 71])
    assert.deepEqual(readResponse({ rid: 2, op: 'ok', image: png }), {
      rid: 2,
      op: 'ok',
      image: png,
    })
    assert.deepEqual(readResponse({ rid: 2, op: 'ok', image: 'data:image/png;base64,AA' }), {
      rid: 2,
      op: 'ok',
    })
    assert.deepEqual(
      readResponse({ rid: 2, op: 'ok', image: new Uint8Array(MAX_IMAGE_BYTES + 1) }),
      {
        rid: 2,
        op: 'ok',
      },
    )
  })
})

describe('the page’s side: progress, Stop, the bound', () => {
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
  const use = () => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: (device) => new FakeWorker(device) as unknown as Worker,
      ability: () => desktop,
    })
  }
  const tick = () => new Promise((r) => setImmediate(r))
  afterEach(() => resetDeviceModelsForTests())

  test('the GPU worker makes it; its progress is published while it runs and cleared after', async () => {
    use()
    const running = generateImageOnDevice('janus-pro-1b', 'a fox', undefined, 60_000)
    await tick()
    const w = FakeWorker.made[0]
    assert.equal(w.device, 'webgpu')
    assert.deepEqual(w.posted[0], {
      op: 'image',
      model: 'janus-pro-1b',
      prompt: 'a fox',
      rid: w.posted[0].rid,
    })
    assert.deepEqual(deviceImageProgress(), { model: 'janus-pro-1b', done: 0, total: 0 })
    w.reply({ rid: w.posted[0].rid, op: 'progress', loaded: 288, total: 576 })
    assert.deepEqual(deviceImageProgress(), { model: 'janus-pro-1b', done: 288, total: 576 })
    const png = new Uint8Array([137, 80, 78, 71])
    w.reply({ rid: w.posted[0].rid, op: 'ok', image: png })
    assert.deepEqual(await running, png)
    await tick()
    assert.equal(deviceImageProgress(), undefined)
  })
  test('the run’s Stop TERMINATES its worker at once; the next picture starts a fresh one', async () => {
    use()
    const ctl = new AbortController()
    const running = generateImageOnDevice('janus-pro-1b', 'a fox', ctl.signal, 60_000)
    await tick()
    ctl.abort()
    await assert.rejects(running, (e: unknown) => (e as Error).name === 'AbortError')
    assert.equal(FakeWorker.made[0].terminated, true)
    assert.deepEqual(runningJobsForTests(), [])
    await tick()
    assert.equal(deviceImageProgress(), undefined)
    void generateImageOnDevice('janus-pro-1b', 'a cat', undefined, 60_000).catch(() => undefined)
    await tick()
    assert.equal(FakeWorker.made.length, 2)
  })
  test('the chat line’s Stop stops that picture: its worker terminated, the call fails as stopped', async () => {
    use()
    const running = generateImageOnDevice('janus-pro-1b', 'a fox', undefined, 60_000)
    await tick()
    stopDeviceImage()
    await assert.rejects(
      running,
      (e: unknown) => e instanceof DeviceModelError && e.kind === 'aborted',
    )
    assert.equal(FakeWorker.made[0].terminated, true)
  })
  test('over its bound: stopped, its worker terminated, the error is `timeout`', async () => {
    use()
    const running = generateImageOnDevice('janus-pro-1b', 'a fox', undefined, 20)
    await Promise.all([
      assert.rejects(
        running,
        (e: unknown) => e instanceof DeviceModelError && e.kind === 'timeout',
      ),
      new Promise((r) => setTimeout(r, 60)),
    ])
    assert.equal(FakeWorker.made[0].terminated, true)
  })
  test('an answer without a picture is a failure, never an empty picture', async () => {
    use()
    const running = generateImageOnDevice('janus-pro-1b', 'a fox', undefined, 60_000)
    await tick()
    const w = FakeWorker.made[0]
    w.reply({ rid: w.posted[0].rid, op: 'ok' })
    await assert.rejects(
      running,
      (e: unknown) => e instanceof DeviceModelError && e.kind === 'failed',
    )
  })
})

describe('the core’s image model', () => {
  const opts = (extra: Record<string, unknown> = {}) =>
    ({
      prompt: 'a fox',
      n: 1,
      size: undefined,
      aspectRatio: undefined,
      seed: undefined,
      files: undefined,
      mask: undefined,
      providerOptions: {},
      ...extra,
    }) as never
  test('one square picture from the description; a size or a ratio it cannot make is a warning; no reference pictures', async () => {
    const asked: unknown[] = []
    const png = new Uint8Array([1, 2, 3])
    const m = deviceImageModel('janus-pro-1b', async (...args) => {
      asked.push(args)
      return png
    }) as unknown as {
      maxImagesPerCall: number
      supportsFileInputs: boolean
      doGenerate: (o: never) => Promise<{ images: Uint8Array[]; warnings: { feature: string }[] }>
    }
    assert.equal(m.maxImagesPerCall, 1)
    assert.equal(m.supportsFileInputs, false)
    const r = await m.doGenerate(opts({ size: '1024x1024', aspectRatio: '16:9' }))
    assert.deepEqual(r.images, [png])
    assert.deepEqual(
      r.warnings.map((w) => w.feature),
      ['size', 'aspectRatio'],
    )
    assert.equal((asked[0] as unknown[])[1], 'a fox')
    assert.equal((asked[0] as unknown[])[3], IMAGE_BOUND_MS)
    const ok = await m.doGenerate(opts({ size: '384x384', aspectRatio: '1:1' }))
    assert.deepEqual(ok.warnings, [])
  })
  test('a failure is the device’s, in plain words with its marker - a stop passes as it is', async () => {
    const fail = (kind: 'missing' | 'timeout' | 'no-gpu' | 'failed' | 'aborted') =>
      (
        deviceImageModel('janus-pro-1b', async () => {
          throw new DeviceModelError(kind)
        }) as unknown as { doGenerate: (o: never) => Promise<unknown> }
      ).doGenerate(opts())
    await assert.rejects(fail('missing'), /not on this device .*\[device image missing\]/)
    await assert.rejects(fail('timeout'), /took too long and was stopped \[device image timeout\]/)
    await assert.rejects(fail('no-gpu'), /\[device image no-gpu\]/)
    await assert.rejects(fail('aborted'), /the person stopped .*\[device image stopped\]/)
    const stopped = deviceImageModel('janus-pro-1b', async () => {
      throw new DOMException('Aborted', 'AbortError')
    }) as unknown as { doGenerate: (o: never) => Promise<unknown> }
    await assert.rejects(
      stopped.doGenerate(opts()),
      (e: unknown) => (e as Error).name === 'AbortError',
    )
  })
})

describe('who makes the pictures', () => {
  const base = {
    enabled: true,
    engine: 'provider' as const,
    chosen: undefined,
    operator: 'anthropic' as const,
    connected: ['anthropic', 'google'] as const,
    device: undefined,
  }
  test('the device CHOSEN: the device while it can run - else nobody, never a provider instead', () => {
    assert.deepEqual(resolveImageSource({ ...base, engine: 'device', device: 'janus-pro-1b' }), {
      kind: 'device',
      model: 'janus-pro-1b',
    })
    assert.equal(resolveImageSource({ ...base, engine: 'device' }), undefined)
  })
  test('a provider (Auto): a connected provider first; the device only when none makes images', () => {
    assert.deepEqual(resolveImageSource({ ...base, device: 'janus-pro-1b' }), {
      kind: 'provider',
      provider: 'google',
    })
    assert.deepEqual(
      resolveImageSource({ ...base, connected: ['anthropic'], device: 'janus-pro-1b' }),
      { kind: 'device', model: 'janus-pro-1b' },
    )
    assert.equal(resolveImageSource({ ...base, connected: ['anthropic'] }), undefined)
  })
  test('images off: nobody, the device neither', () => {
    assert.equal(
      resolveImageSource({ ...base, enabled: false, engine: 'device', device: 'janus-pro-1b' }),
      undefined,
    )
  })
  test('the app offers the device only when its model is here, WebGPU answers and the build has the GPU worker', () => {
    const app = src('App.tsx')
    // The model chosen; one for the graphics chip only with the GPU worker and an adapter, one
    // on the processor with the models' worker - no adapter asked for it.
    assert.match(app, /const deviceImageId = deviceImageModelOf\(settings\.deviceImageModel\)/)
    assert.match(
      app,
      /deviceImageState === 'ready' &&\s+\(deviceImageOnGpu \? deviceModelsGpuBuilt\(\) : deviceModelsBuilt\(\)\)/,
    )
    assert.match(app, /const deviceImageGpu = useWebgpu\(deviceImageHere && deviceImageOnGpu\)/)
    assert.match(
      app,
      /deviceImageHere && \(!deviceImageOnGpu \|\| deviceImageGpu === true\) \? deviceImageId : undefined/,
    )
    // The agent: the device's model, no reference pictures, the core waits its bound.
    const agent = src('agent/use-app-agent.ts')
    assert.match(
      agent,
      /const imageModel = isDeviceImage\(image\)\s+\? deviceImageModel\(image\.device\)/,
    )
    assert.match(
      agent,
      /\.\.\.\(isDeviceImage\(image\) \? \{ timeoutMs: IMAGE_BOUND_MS \+ 60_000 \} : \{\}\)/,
    )
  })
})

describe('what the assistant is told, and what the person reads', () => {
  test('on the device: no key or quota in the question, and how to ask it', () => {
    const ask = pictureRule('ask', 'Janus-Pro-1B', 'device')
    assert.match(ask, /made on this device by the image model "Janus-Pro-1B"/)
    assert.doesNotMatch(ask, /with their key|key's image quota/)
    assert.match(pictureRule('ask', 'GPT Image', 'provider'), /with their key/)
    const withDevice = systemInstruction(
      'generate',
      'Janus-Pro-1B',
      false,
      false,
      undefined,
      false,
      'device',
    )
    assert.ok(withDevice.includes(DEVICE_PICTURE_LINE))
    assert.ok(!systemInstruction('generate', 'GPT Image').includes(DEVICE_PICTURE_LINE))
    assert.ok(
      !systemInstruction('generate', undefined, false, false, undefined, false, 'device').includes(
        DEVICE_PICTURE_LINE,
      ),
    )
  })
  test('the consent: the size, where from, what stays and what goes; the licence’s use restrictions', () => {
    assert.match(en['od.consentImages'], /huggingface\.co/)
    assert.match(en['od.consentImages'], /not sent anywhere/)
    assert.match(en['od.consentImages'], /to the chat’s model/)
    assert.match(en['od.imageLicence'], /Attachment A/)
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /image: 'od\.consentImages'/)
    assert.match(ui, /data-testid="device-use-restrictions"/)
  })
  test('the chat says how far a picture is, with Stop that stops that picture', () => {
    const chat = src('ui/ChatScreen.tsx')
    assert.match(chat, /<DeviceImageLine \/>/)
    assert.match(chat, /onClick=\{\(\) => stopDeviceImage\(\)\}/)
  })
})

describe('Settings → Images: the device chosen but its model missing', () => {
  test('chosen: always shown, even where the model cannot run and nothing else is offered', () => {
    const janus = { model: 'janus-pro-1b' as const, webgpu: false, offered: 1 }
    assert.equal(imagesOnDeviceShown({ ...janus, chosen: true }), true)
    assert.equal(imagesOnDeviceShown({ ...janus, chosen: true, webgpu: undefined }), true)
    // Not chosen, no adapter, nothing else: nothing to offer, hidden.
    assert.equal(imagesOnDeviceShown({ ...janus, chosen: false }), false)
  })

  test('not chosen: shown with an adapter, another model, or a model of the processor', () => {
    const base = { chosen: false, model: 'janus-pro-1b' as const, webgpu: false, offered: 1 }
    assert.equal(imagesOnDeviceShown({ ...base, webgpu: true }), true)
    assert.equal(imagesOnDeviceShown({ ...base, offered: 2 }), true)
    assert.equal(imagesOnDeviceShown({ ...base, model: 'lcm-dreamshaper-v7' }), true)
  })

  test('the part uses the rule (no hidden branch of its own)', () => {
    const part = src('ui/settings/ImagesOnDevice.tsx')
    assert.match(
      part,
      /if \(!imagesOnDeviceShown\(\{ chosen, model: id, webgpu, offered: offered\.length \}\)\) return null/,
    )
    assert.equal(part.match(/return null/g)?.length, 1)
  })
})
