/// <reference lib="webworker" />
// The Flutter web build's picture worker: the web app's OWN code for its models of pictures on the
// graphics chip (apps/app/src/device-models/flux.ts and sana.ts - imported, not copied - and
// transformers.js' Janus-Pro, as apps/app/src/device-models/worker-main.ts runs them) on
// onnxruntime-web's WebGPU build, the app's pinned copies. Bundled by tool/picture_worker.mjs into
// web/pictures/ (git-ignored); started by lib/pictures/gpu_web.dart for ONE stage of ONE picture
// and terminated after it.
//
// Nothing is fetched from anywhere but this site: the runtime's WebAssembly from next to this file
// (gzipped, unpacked and checked against its pinned SHA-256 before it is compiled), the model's
// files from the page's Cache API - only those the spec names, each checked against its SHA-256
// before it is used; transformers.js' own requests are answered from the same list or 404.
//
// Messages: in  {op: 'paint', spec: <JSON, lib/pictures/picture_worker_spec.dart>, cache, stage:
//                'encode' | 'denoise' | 'decode' | 'whole', prompt, tensor?: ArrayBuffer}
//           out {op: 'progress', done, total} | {op: 'ok', tensor: ArrayBuffer}
//               | {op: 'ok', rgb: Uint8Array, width, height}
//               | {op: 'dead', kind: 'missing' | 'failed' | 'no-gpu'}
import * as ort from 'onnxruntime-web/webgpu'
import * as tf from '@huggingface/transformers'
import { fluxDecode, fluxDenoise, fluxEncode } from '../../../app/src/device-models/flux.ts'
import {
  SANA_ROW_BYTES,
  SANA_SCALE_BYTES,
  sanaDecode,
  sanaDenoise,
  sanaEncode,
} from '../../../app/src/device-models/sana.ts'
import type { Ort, OrtSession } from '../../../app/src/device-models/nemo.ts'

declare const __RUNTIME_SHA256__: string
declare const __RUNTIME_FILE__: string

const scope = self as unknown as DedicatedWorkerGlobalScope

interface Spec {
  id: string
  painter: 'janus' | 'flux' | 'sana'
  repo: string
  revision: string
  f16: boolean
  files: { path: string; url: string; bytes: number; sha256: string }[]
  parts: Record<string, string>
  partData: Record<string, string[]>
  dtype: Record<string, string>
  sessions: Record<string, string>
}

class Dead extends Error {
  constructor(readonly kind: 'missing' | 'failed' | 'no-gpu') {
    super(kind)
  }
}

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (bytes: Uint8Array) =>
  hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))

/** The graphics chip, and its 16-bit math where the model needs it - else nothing loads. */
const needsGpu = async (spec: Spec) => {
  const gpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter(): Promise<{ features?: { has(n: string): boolean } } | null> }
    }
  ).gpu
  const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null
  if (!adapter) throw new Dead('no-gpu')
  if (spec.f16 && !adapter.features?.has('shader-f16')) throw new Dead('no-gpu')
}

/** The runtime's WebAssembly: from next to this file, unpacked, exactly the pinned build. */
const runtimeWasm = async (): Promise<Uint8Array> => {
  const res = await fetch(new URL(__RUNTIME_FILE__, import.meta.url), {
    credentials: 'same-origin',
    cache: 'no-cache',
  })
  if (!res.ok || !res.body) throw new Dead('failed')
  const unpacked = res.body.pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(unpacked).arrayBuffer())
  if ((await sha256(bytes)) !== __RUNTIME_SHA256__) throw new Dead('failed')
  return bytes
}

/**
 * A file the model needs was not whole in the cache: said as `missing` even where transformers.js
 * wraps the error on its way out (the app then reads the model's state again).
 */
let missingSeen = false

/** A file of the model from the cache, checked; anything the spec does not name is refused. */
const reader = (spec: Spec, cacheName: string) => {
  const byPath = new Map(spec.files.map((f) => [f.path, f]))
  const byUrl = new Map(spec.files.map((f) => [f.url, f]))
  const open = caches.open(cacheName)
  const read = async (file: Spec['files'][number]) => {
    const hit = await (await open).match(file.url)
    const bytes = hit ? new Uint8Array(await hit.arrayBuffer()) : null
    if (!bytes || bytes.byteLength !== file.bytes || (await sha256(bytes)) !== file.sha256) {
      missingSeen = true
      throw new Dead('missing')
    }
    return bytes
  }
  return {
    bytes: (path: string) => {
      const f = byPath.get(path)
      if (!f) throw new Dead('missing')
      return read(f)
    },
    // transformers.js' `env.fetch`: the model's own files from the cache, everything else 404.
    fetch: async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const f = byUrl.get(url)
      if (!f) return new Response(null, { status: 404 })
      const bytes = await read(f)
      return new Response(bytes, {
        status: 200,
        headers: { 'content-length': String(bytes.byteLength) },
      })
    },
  }
}

/** The runtime set up as the web app sets it up: its WebAssembly given, one thread, no proxy. */
const setUp = async (fetchModel: (input: RequestInfo | URL) => Promise<Response>) => {
  const wasm = await runtimeWasm()
  const own = new URL(__RUNTIME_FILE__, import.meta.url).href
  for (const w of [ort.env.wasm, (tf.env.backends.onnx as { wasm?: typeof ort.env.wasm }).wasm]) {
    if (!w) continue
    w.wasmPaths = { wasm: own }
    w.wasmBinary = wasm
    w.numThreads = 1
    w.proxy = false
  }
  const env = tf.env
  env.allowRemoteModels = true
  env.remoteHost = 'https://huggingface.co/'
  env.allowLocalModels = false
  env.useBrowserCache = false
  env.useCustomCache = false
  env.useWasmCache = false
  env.fetch = fetchModel as typeof fetch
}

/** One part of a model of stages, with its external data (its shards) under their own names. */
const sessionOf = async (
  spec: Spec,
  bytes: (path: string) => Promise<Uint8Array>,
  part: string,
): Promise<OrtSession> => {
  const path = spec.parts[part]
  if (!path) throw new Dead('missing')
  const shards = spec.partData[part] ?? []
  const externalData = await Promise.all(
    shards.map(async (d) => ({ path: d.split('/').pop()!, data: await bytes(d) })),
  )
  return (await ort.InferenceSession.create(await bytes(path), {
    executionProviders: ['webgpu'],
    ...(externalData.length ? { externalData } : {}),
  })) as unknown as OrtSession
}

const tokenizerOf = async (bytes: (path: string) => Promise<Uint8Array>, path: string) => {
  const json = JSON.parse(new TextDecoder().decode(await bytes(path)))
  const tokenizer = new tf.PreTrainedTokenizer(json, {})
  return (text: string) => tokenizer.encode(text, { add_special_tokens: false }) as number[]
}

const post = (message: unknown, transfer: Transferable[] = []) =>
  scope.postMessage(message, transfer)

const progress = (done: number, total: number) => post({ op: 'progress', done, total })

const okTensor = (bytes: ArrayBufferView) => {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  post({ op: 'ok', tensor: copy.buffer }, [copy.buffer])
}

const okPicture = (rgb: ArrayLike<number>, width: number, height: number) => {
  const out = Uint8Array.from(rgb)
  post({ op: 'ok', rgb: out, width, height }, [out.buffer])
}

/**
 * Classifier-free guidance as DeepSeek's own Janus generation does it (the web app's
 * `unconditionalAsJanus`, worker-main.ts): the unconditional row is the prompt with every token but
 * the first and the last replaced by the pad token, attended.
 */
const unconditionalAsJanus = (model: {
  prepare_inputs_for_generation(...args: unknown[]): Record<string, unknown>
}) => {
  const prepare = model.prepare_inputs_for_generation.bind(model)
  model.prepare_inputs_for_generation = (...args: unknown[]) => {
    const inputs = args[1] as { past_key_values?: unknown }
    const config = args[2] as { pad_token_id?: unknown }
    const first = !inputs.past_key_values
    const out = prepare(...args) as {
      input_ids: { dims: number[]; data: BigInt64Array }
      attention_mask: unknown
    }
    if (!first || out.input_ids.dims[0] !== 2 || typeof config.pad_token_id !== 'number') return out
    const [rows, n] = out.input_ids.dims
    const ids = out.input_ids.data.slice()
    for (let j = 0; j < n; j++)
      ids[n + j] = j === 0 || j === n - 1 ? ids[j] : BigInt(config.pad_token_id)
    out.input_ids = new tf.Tensor('int64', ids, [rows, n]) as never
    out.attention_mask = tf.ones([rows, n])
    return out
  }
}

/** The guidance DeepSeek's Janus-Pro examples use (`cfg_weight`), as the web app. */
const GUIDANCE = 5

const paint = async (data: {
  spec: string
  cache: string
  stage: string
  prompt: string
  tensor?: ArrayBuffer
}) => {
  const spec = JSON.parse(data.spec) as Spec
  await needsGpu(spec)
  const { bytes, fetch: fetchModel } = reader(spec, data.cache)
  await setUp(fetchModel)
  const o = ort as unknown as Ort
  if (spec.painter === 'janus' && data.stage === 'whole') {
    const options = { revision: spec.revision }
    const [processor, model] = (await Promise.all([
      tf.AutoProcessor.from_pretrained(spec.repo, options),
      tf.MultiModalityCausalLM.from_pretrained(spec.repo, {
        revision: spec.revision,
        dtype: spec.dtype,
        device: spec.sessions,
      } as never),
    ])) as unknown as [
      ((c: unknown, o: Record<string, unknown>) => Promise<Record<string, unknown>>) & {
        num_image_tokens?: unknown
      },
      {
        generate_images(o: Record<string, unknown>): Promise<tf.RawImage[]>
        prepare_inputs_for_generation(...args: unknown[]): Record<string, unknown>
      },
    ]
    unconditionalAsJanus(model)
    const inputs = await processor([{ role: '<|User|>', content: data.prompt }], {
      chat_template: 'text_to_image',
    })
    const total = typeof processor.num_image_tokens === 'number' ? processor.num_image_tokens : 0
    if (!(total > 0)) throw new Dead('failed')
    let steps = -1 // the first `put` is the prompt
    class Progress extends tf.BaseStreamer {
      put() {
        steps += 1
        if (steps > 0 && (steps % 8 === 0 || steps === total)) progress(steps, total)
      }
      end() {}
    }
    const [picture] = await model.generate_images({
      ...inputs,
      min_new_tokens: total,
      max_new_tokens: total,
      do_sample: true,
      guidance_scale: GUIDANCE,
      streamer: new Progress(),
    })
    if (!picture) throw new Dead('failed')
    const rgb = picture.rgb()
    return okPicture(rgb.data, rgb.width, rgb.height)
  }
  if (spec.painter === 'flux') {
    if (data.stage === 'encode') {
      const tokenize = await tokenizerOf(bytes, spec.parts.tokenizer ?? '')
      const bits = await fluxEncode(
        o,
        await sessionOf(spec, bytes, 'encoder'),
        tokenize,
        data.prompt,
      )
      return okTensor(bits)
    }
    if (data.stage === 'denoise' && data.tensor && data.tensor.byteLength % 2 === 0) {
      const x = await fluxDenoise(
        o,
        await sessionOf(spec, bytes, 'transformer'),
        new Uint16Array(data.tensor),
        Math.random,
        progress,
      )
      return okTensor(x)
    }
    if (data.stage === 'decode' && data.tensor && data.tensor.byteLength % 4 === 0) {
      const p = await fluxDecode(
        o,
        await sessionOf(spec, bytes, 'vae'),
        new Float32Array(data.tensor),
      )
      return okPicture(p.rgb, p.width, p.height)
    }
  }
  if (spec.painter === 'sana') {
    if (data.stage === 'encode') {
      const tokenize = await tokenizerOf(bytes, 'tokenizer/tokenizer.json')
      const table = await bytes('text_encoder/embed_tokens_q4.bin')
      const scales = await bytes('text_encoder/embed_tokens_q4_scales.bin')
      const rowOf = async (id: number) => ({
        q: table.subarray(id * SANA_ROW_BYTES, (id + 1) * SANA_ROW_BYTES),
        scales: scales.subarray(id * SANA_SCALE_BYTES, (id + 1) * SANA_SCALE_BYTES),
      })
      const caption = await sanaEncode(
        o,
        await sessionOf(spec, bytes, 'encoder'),
        tokenize,
        rowOf,
        data.prompt,
      )
      return okTensor(caption)
    }
    if (data.stage === 'denoise' && data.tensor && data.tensor.byteLength % 4 === 0) {
      const x = await sanaDenoise(
        o,
        await sessionOf(spec, bytes, 'transformer'),
        new Float32Array(data.tensor),
        Math.random,
        progress,
      )
      return okTensor(x)
    }
    if (data.stage === 'decode' && data.tensor && data.tensor.byteLength % 4 === 0) {
      const p = await sanaDecode(
        o,
        await sessionOf(spec, bytes, 'vae'),
        new Float32Array(data.tensor),
      )
      return okPicture(p.rgb, p.width, p.height)
    }
  }
  throw new Dead('failed')
}

scope.onmessage = async (event: MessageEvent) => {
  const data = event.data as { op?: unknown }
  if (!data || data.op !== 'paint') return
  missingSeen = false
  try {
    await paint(event.data)
  } catch (err) {
    post({ op: 'dead', kind: err instanceof Dead ? err.kind : missingSeen ? 'missing' : 'failed' })
  }
}
