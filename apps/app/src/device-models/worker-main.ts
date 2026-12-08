/// <reference lib="webworker" />
import { STORAGE } from '../storage.ts'
import { DownloadRefused, downloadModel, modelKept, type ModelCache } from './download.ts'
import { assetsOnlyFetch, ownWebgpuWasm, runtimeFetch, sessionDevices } from './gate.ts'
import {
  DEVICE_MODELS,
  MODEL_HOST,
  NEMO_ARCHS,
  embeddingInput,
  modelFileUrl,
  type DeviceModel,
  type DeviceModelId,
} from './models.ts'
import { readRequest, type DeviceFailure, type DeviceResponse } from './protocol.ts'
import { loadCanary, loadNemotron, loadTdt, nemoVocab, type Ort, type OrtSession } from './nemo.ts'
import { loadTranscriber, type Runtime, type Transcriber } from './stt.ts'
import { externalTable, loadChatterboxMtl, type CbmVoice } from './chatterbox-mtl.ts'
import { clipTokenizer, loadLcm } from './lcm.ts'
import { loadQwenTts } from './qwen-tts.ts'
import { loadKitten, readVoicePacks } from './kitten.ts'
import { loadPhonon, phononVoiceFile, withByteFallback } from './phonon.ts'
import { halfRow, loadQwenAsr } from './qwen-asr.ts'
import { whisperMel } from './qwen-asr-mel.ts'
import { fromHalfBits } from './flux.ts'
import { cjkSplits, loadVoxCpm, splitCjk } from './voxcpm.ts'
import { fluxDecode, fluxDenoise, fluxEncode } from './flux.ts'
import { sanaDecode, sanaDenoise, sanaEncode, SANA_ROW_BYTES, SANA_SCALE_BYTES } from './sana.ts'
import { loadSayer, type Sayer } from './tts.ts'

/**
 * The on-device models' workers (same-origin module workers, started lazily like the document
 * workers - `LAZY_WORKER_ENTRY`): download a model's files when the person said yes
 * (`download.ts`), and run them - embeddings for Search by meaning, Whisper for speech to text -
 * with transformers.js, never on the page's thread. TWO builds of this one module, each with its
 * runtime (`vite.config.ts`' `ortForTransformers`): `device-models.worker.ts` on onnxruntime-web's
 * WebAssembly build (CPU), `device-models-gpu.worker.ts` on its WebGPU build (the graphics chip) -
 * a worker runs only models of its own device. The page starts one per job (download, embeddings,
 * speech to text: `client.ts`), of the kind its model needs, and stops it when it is idle, stopped
 * or too slow - a stopped worker takes its model's memory with it.
 *
 * The network: the download alone has the worker's real `fetch` (`network`, taken here before
 * anything else runs). The global `fetch` is replaced by `assetsOnlyFetch` before the runtime is
 * imported - transformers.js binds it at import, onnxruntime-web calls it for its WebAssembly - so
 * the runtime reaches the app's own `/assets/` and nothing else; `env.fetch` (every model file
 * transformers.js asks for) is `runtimeFetch`, answered from the cache or not at all. The
 * runtime's WebAssembly is the app's own hashed file under `/app/assets/` (`wasmPaths`), never a
 * CDN - and if the runtime has no place for it, the worker fails rather than load the default
 * (jsDelivr); its JS factory is bundled (no `blob:` or remote import - the CSP's
 * `script-src 'self'`); one thread (the site is not cross-origin isolated). The WebGPU build's
 * WebAssembly (25.6 MiB, served gzipped): fetched through the same gate only once an adapter is
 * there, and handed to the runtime as bytes only when it is exactly the pinned build's
 * (`ownWebgpuWasm`) - or nothing loads.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope
const network = scope.fetch.bind(scope)
const assets = new URL('./', scope.location.href).href
scope.fetch = assetsOnlyFetch(network, assets)

const post = (m: DeviceResponse) => scope.postMessage(m)

const openCache = async (): Promise<ModelCache> => {
  const cache = await caches.open(STORAGE.deviceModels)
  return {
    match: (url) => cache.match(url),
    put: (url, response) => cache.put(url, response),
    keys: async () => (await cache.keys()).map((r) => r.url),
    delete: (url) => cache.delete(url),
  }
}

type Pipe = ((input: unknown, options?: Record<string, unknown>) => Promise<unknown>) & {
  dispose?: () => Promise<void>
}

/** The runtime refused to be set up as the app needs it: nothing is loaded. */
class RuntimeRefused extends Error {}

type Device = DeviceModel['device']

/** What a worker's entry gives it: its device, and the app's own address of its WebAssembly. */
export interface ServedRuntime {
  device: Device
  /** `?url` of the WebAssembly the entry's build carries (for WebGPU: gzipped). */
  wasmUrl: string
  /**
   * onnxruntime-web itself - the very module transformers.js uses in this worker (its settings the
   * worker's, made by `loadRuntime`) - for the models the app runs on it directly (`nemo.ts`).
   */
  ort: () => Promise<unknown>
}

let served: ServedRuntime | undefined

/** No WebGPU adapter in this worker: a model for the graphics chip cannot run here. */
class NoGpu extends Error {}

/**
 * The WebGPU build's WebAssembly, as the runtime gets it: an adapter first (nothing fetched for
 * nothing), then the app's own file through the gated global `fetch`, checked byte for byte.
 */
const webgpuWasm = async (own: string): Promise<Uint8Array> => {
  if (!(await adapterOf())) throw new NoGpu()
  return ownWebgpuWasm(await scope.fetch(own))
}

type Adapter = { features?: { has(name: string): boolean } }
const adapterOf = async (): Promise<Adapter | null> => {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu
  return gpu ? gpu.requestAdapter().catch(() => null) : null
}

/**
 * A model of 16-bit math (`f16`) runs only where the adapter has `shader-f16`: asked before
 * anything of it loads, else `no-gpu` - never run where onnxruntime-web would fail on it, or
 * fall back to anything else.
 */
const needsF16 = async (m: DeviceModel): Promise<void> => {
  if (!m.f16) return
  const adapter = await adapterOf()
  if (!adapter?.features?.has('shader-f16')) throw new NoGpu()
}

/** The runtime of this worker, set up as the app needs or not at all. */
let runtime: Promise<typeof import('@huggingface/transformers')> | undefined
const loadRuntime = (device: Device) => {
  // A worker runs the models of its own device: the page starts the other kind for the others.
  if (!served || served.device !== device) return Promise.reject(new RuntimeRefused())
  const { wasmUrl } = served
  runtime ??= (async () => {
    const own = new URL(wasmUrl, scope.location.href).href
    const binary = device === 'webgpu' ? await webgpuWasm(own) : undefined
    const tf = await import('@huggingface/transformers')
    const env = tf.env
    // "Remote" on only because it refuses to load with both off: every file is read from the
    // cache first (by its Hugging Face address at the pinned commit), and `env.fetch` answers
    // anything else 404 - so a file missing from the cache fails, and nothing goes out.
    env.allowRemoteModels = true
    env.remoteHost = `${MODEL_HOST}/`
    env.allowLocalModels = false
    env.useBrowserCache = true
    env.useCustomCache = false
    env.useWasmCache = false
    env.experimental_useCrossOriginStorage = false
    env.cacheKey = STORAGE.deviceModels
    env.fetch = runtimeFetch(await openCache()) as unknown as typeof fetch
    const onnx = env.backends.onnx as {
      wasm?: { wasmPaths?: unknown; wasmBinary?: unknown; numThreads?: number; proxy?: boolean }
    }
    // Fail closed: without its WebAssembly settings the runtime would take its own default, a
    // CDN (jsDelivr) - never.
    if (!onnx?.wasm || typeof onnx.wasm !== 'object') throw new RuntimeRefused()
    onnx.wasm.wasmPaths = { wasm: own }
    // The WebGPU build's: the checked bytes themselves (the file is served gzipped).
    if (binary) onnx.wasm.wasmBinary = binary
    onnx.wasm.numThreads = 1
    onnx.wasm.proxy = false
    if ((onnx.wasm.wasmPaths as { wasm?: unknown }).wasm !== own) throw new RuntimeRefused()
    if (binary && onnx.wasm.wasmBinary !== binary) throw new RuntimeRefused()
    return tf
  })()
  const made = runtime
  // A runtime that failed to set up is not kept: the next call tries again.
  made.catch(() => {
    if (runtime === made) runtime = undefined
  })
  return made
}

const pipes = new Map<DeviceModelId, Promise<Pipe>>()
const pipeOf = (id: DeviceModelId): Promise<Pipe> => {
  const had = pipes.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    // A model of pictures or of a voice is no pipeline of these (`painterOf`, `speakerOf`):
    // asked as one, it is refused.
    if (m.kind === 'image' || m.kind === 'speech' || m.kind === 'classifier')
      throw new RuntimeRefused()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    await needsF16(m)
    const tf = await loadRuntime(m.device)
    // Built from its parts (its `pipeline()` looks files up on the network first), at the pinned
    // commit: the cache keeps each file under that address (`modelFileUrl`) - on the device its
    // entry names, never another.
    const options = { revision: m.revision }
    const model = { revision: m.revision, dtype: m.dtype, device: sessionDevices(m) }
    if (m.kind === 'embeddings') {
      // A multimodal model on text only: its encoders of pictures and sound dropped from its
      // config, so the runtime loads (and asks for) its text model alone.
      const config = m.textOnly
        ? Object.assign(await tf.AutoConfig.from_pretrained(m.repo, options), {
            vision_config: null,
            audio_config: null,
          })
        : undefined
      const [tokenizer, net] = await Promise.all([
        tf.AutoTokenizer.from_pretrained(m.repo, options),
        tf.AutoModel.from_pretrained(m.repo, { ...model, ...(config ? { config } : {}) }),
      ])
      return new tf.FeatureExtractionPipeline({
        task: 'feature-extraction',
        model: net,
        tokenizer,
      }) as unknown as Pipe
    }
    // Speech to text: each kind of model by its own adapter (`stt.ts`; NeMo's apart, `nemo.ts`).
    const transcriber = NEMO_ARCHS.includes(m.arch ?? 'whisper')
      ? await nemoTranscriber(m)
      : m.arch === 'qwen3-asr'
        ? await qwenAsrTranscriber(m, tf)
        : await loadTranscriber(tf as unknown as Runtime, m, options, model)
    const pipe = ((input: unknown, o?: Record<string, unknown>) =>
      transcriber.run(input as Float32Array, o?.language as string | undefined)) as Pipe
    pipe.dispose = async () => void (await transcriber.dispose?.())
    return pipe
  })()
  pipes.set(id, made)
  made.catch(() => pipes.delete(id))
  return made
}

class Missing extends Error {}

/**
 * The Decisions role's classifier (`nli.ts`): its tokenizer and its sequence-classification model,
 * built from the cache at the pinned commit, kept for the worker's life. Each (premise,
 * hypothesis) pair is one row of a batch; the ENTAILMENT logit of each row is the answer (the page
 * makes the distribution). Nothing here reaches the network: the runtime's `fetch` is the cache.
 */
type Classify = (premise: string, hypotheses: string[]) => Promise<number[]>
const classifiers = new Map<DeviceModelId, Promise<Classify>>()
const classifierOf = (id: DeviceModelId): Promise<Classify> => {
  const had = classifiers.get(id)
  if (had) return had
  const made = (async (): Promise<Classify> => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'classifier') throw new RuntimeRefused()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime(m.device)
    const options = { revision: m.revision }
    const [tokenizer, net, config] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(m.repo, options),
      tf.AutoModelForSequenceClassification.from_pretrained(m.repo, {
        revision: m.revision,
        dtype: m.dtype as 'q8',
        device: sessionDevices(m) as 'wasm',
      }),
      tf.AutoConfig.from_pretrained(m.repo, options),
    ])
    const label2id = (config as unknown as { label2id?: Record<string, number> }).label2id ?? {}
    const entail = label2id.entailment ?? 0
    return async (premise, hypotheses) => {
      const inputs = tokenizer(
        hypotheses.map(() => premise),
        { text_pair: hypotheses, padding: true, truncation: true, max_length: 512 },
      )
      const { logits } = (await net(inputs)) as { logits: { tolist(): number[][] } }
      return logits.tolist().map((row) => row[entail] as number)
    }
  })()
  classifiers.set(id, made)
  made.catch(() => classifiers.delete(id))
  return made
}

/**
 * A model's parts on onnxruntime-web itself: each part's bytes read from the cache at its pinned
 * address (a part not among the model's files, or not kept, is `Missing`), a session on the
 * worker's own device; never a request.
 */
const ortPartsOf = async (m: DeviceModel) => {
  const parts = m.nemoParts
  if (!parts || !served) throw new Missing()
  const cache = await openCache()
  const bytes = async (path: string) => {
    if (!m.files.some((f) => f.path === path)) throw new Missing()
    const hit = await cache.match(modelFileUrl(m, path))
    if (!hit) throw new Missing()
    return new Uint8Array(await hit.arrayBuffer())
  }
  const ort = (await served.ort()) as Ort & {
    InferenceSession: {
      create(model: Uint8Array, options: Record<string, unknown>): Promise<OrtSession>
    }
  }
  // A part whose weights are apart (`<part>.data`, or `<part>_data` - the name its exporter gave,
  // among the model's files) gets them as its external data, under the name its graph gives them.
  const session = async (part: string) => {
    const path = parts[part] ?? ''
    const data = [`${path}.data`, `${path}_data`].find((d) => m.files.some((f) => f.path === d))
    // Or in shards (`partData`: FLUX.2 klein's, each under 2 GiB), each under its own name.
    const shards = m.partData?.[part]
    const external = data
      ? [{ path: data.split('/').pop(), data: await bytes(data) }]
      : shards
        ? await Promise.all(
            shards.map(async (d) => ({ path: d.split('/').pop(), data: await bytes(d) })),
          )
        : undefined
    return ort.InferenceSession.create(await bytes(path), {
      executionProviders: [m.device],
      ...(external ? { externalData: external } : {}),
    })
  }
  return { parts, bytes, ort, session }
}

/**
 * A model of stages (FLUX.2 klein, SANA-Sprint): ONE of its parts (its stage's), kept first, the
 * runtime, then that part's session from the cache with its shards - never the other parts (each
 * stage is a worker of its own, which the page ends after it). The encoder's comes with its
 * tokenizer - and SANA's with the rows of its 4-bit embedding table.
 */
const stagedPartOf = async (m: DeviceModel, part: 'encoder' | 'transformer' | 'vae') => {
  if (m.kind !== 'image' || (m.painter !== 'flux' && m.painter !== 'sana')) throw new Missing()
  if (!(await modelKept(m, await openCache()))) throw new Missing()
  await needsF16(m)
  const tf = await loadRuntime(m.device)
  const { parts, bytes, ort, session } = await ortPartsOf(m)
  const built = await session(part)
  let tokenize = (_text: string): number[] => {
    throw new Error('no tokenizer')
  }
  let rowOf = async (_id: number): Promise<{ q: Uint8Array; scales: Uint8Array }> => {
    throw new Error('no table')
  }
  if (part === 'encoder') {
    const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
    const tokenizer = new tf.PreTrainedTokenizer(json, {})
    tokenize = (text) => tokenizer.encode(text, { add_special_tokens: false })
    if (m.painter === 'sana') {
      const table = await bytes(parts.table ?? '')
      const scales = await bytes(parts.scales ?? '')
      rowOf = async (id) => ({
        q: table.subarray(id * SANA_ROW_BYTES, (id + 1) * SANA_ROW_BYTES),
        scales: scales.subarray(id * SANA_SCALE_BYTES, (id + 1) * SANA_SCALE_BYTES),
      })
    }
  }
  return { ort, session: built, tokenize, rowOf, tf }
}

/** A NeMo model on onnxruntime-web itself (`ortPartsOf`). */
const nemoTranscriber = async (m: DeviceModel): Promise<Transcriber> => {
  const { parts, bytes, ort, session } = await ortPartsOf(m)
  const vocab = nemoVocab(new TextDecoder().decode(await bytes(parts.vocab ?? '')))
  if (m.arch === 'nemotron')
    return loadNemotron(
      ort,
      {
        encoder: await session('encoder'),
        decoder: await session('decoder'),
        joint: await session('joint'),
      },
      vocab,
    )
  if (m.arch === 'canary')
    return loadCanary(
      ort,
      { encoder: await session('encoder'), decoder: await session('decoder') },
      vocab,
    )
  return loadTdt(
    ort,
    {
      preprocessor: await session('preprocessor'),
      encoder: await session('encoder'),
      decoder_joint: await session('decoder_joint'),
    },
    vocab,
  )
}

/**
 * Qwen3-ASR on onnxruntime-web itself (`qwen-asr.ts`): its encoder and merged decoder from the
 * cache, its 16-bit embedding table read once, its tokenizer from its own file; the features are
 * the app's own (`qwen-asr-mel.ts`).
 */
const qwenAsrTranscriber = async (
  m: DeviceModel,
  tf: typeof import('@huggingface/transformers'),
): Promise<Transcriber> => {
  const { parts, bytes, ort, session } = await ortPartsOf(m)
  const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
  const tokenizer = new tf.PreTrainedTokenizer(json, {})
  const table = await bytes(parts.embed ?? '')
  return loadQwenAsr(
    ort,
    { encoder: await session('encoder'), decoder: await session('decoder') },
    (id) => halfRow(table, id, fromHalfBits),
    async (samples) => whisperMel(samples),
    (ids) => tokenizer.decode(ids, { skip_special_tokens: true }),
  )
}

/** A model that makes pictures, built from its parts (Janus: the processor and the six sessions). */
interface Painter {
  processor: ((conversation: unknown, options: Record<string, unknown>) => Promise<unknown>) & {
    num_image_tokens?: unknown
  }
  model: {
    generate_images(
      options: Record<string, unknown>,
    ): Promise<{ toBlob(type?: string): Promise<Blob> }[]>
    prepare_inputs_for_generation(...args: unknown[]): Record<string, unknown>
  }
  tf: typeof import('@huggingface/transformers')
}

/**
 * LCM-Dreamshaper: the app's own pipeline (`lcm.ts`) on onnxruntime-web itself - its parts read
 * from the cache (`ortPartsOf`), its CLIP tokenizer from its own vocabulary and merges.
 */
const lcms = new Map<
  DeviceModelId,
  Promise<{ lcm: ReturnType<typeof loadLcm>; tf: typeof import('@huggingface/transformers') }>
>()
const lcmOf = (id: DeviceModelId) => {
  const had = lcms.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'image' || m.painter !== 'lcm') throw new Missing()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime(m.device)
    const { parts, bytes, ort, session } = await ortPartsOf(m)
    const text = (path: string) => bytes(path).then((b) => new TextDecoder().decode(b))
    const tokenize = clipTokenizer(
      JSON.parse(await text(parts.vocab ?? '')) as Record<string, number>,
      await text(parts.merges ?? ''),
    )
    const lcm = loadLcm(
      ort,
      { text: await session('text'), unet: await session('unet'), vae: await session('vae') },
      tokenize,
    )
    return { lcm, tf }
  })()
  lcms.set(id, made)
  made.catch(() => lcms.delete(id))
  return made
}

const painters = new Map<DeviceModelId, Promise<Painter>>()
const painterOf = (id: DeviceModelId): Promise<Painter> => {
  const had = painters.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'image' || m.painter) throw new Missing()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime(m.device)
    const [processor, model] = await Promise.all([
      tf.AutoProcessor.from_pretrained(m.repo, { revision: m.revision }),
      tf.MultiModalityCausalLM.from_pretrained(m.repo, {
        revision: m.revision,
        dtype: m.dtype,
        device: sessionDevices(m),
      } as never),
    ])
    const painter = { processor, model, tf } as unknown as Painter
    unconditionalAsJanus(painter)
    return painter
  })()
  painters.set(id, made)
  made.catch(() => painters.delete(id))
  return made
}

/**
 * Classifier-free guidance as DeepSeek's own Janus generation does it: the unconditional row is
 * the prompt with every token but the first and the last replaced by the pad token, ATTENDED.
 * transformers.js 4.3.2 pads the whole row and masks it out (`attention_mask` 0) - onnxruntime's
 * GroupQueryAttention then has no position for it (its CPU kernel refuses outright: "seqlens_k
 * = -1 is out of range", checked 2026-12-06), so the guidance has nothing to subtract.
 */
const unconditionalAsJanus = ({ model, tf }: Painter) => {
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

/** A voice model (Chatterbox): its processor and model, and the speakers of the clips it read. */
interface Speaker {
  processor: (text: string) => Promise<Record<string, unknown>>
  model: {
    encode_speech(audio: unknown): Promise<Record<string, unknown>>
    generate(options: Record<string, unknown>): Promise<{ data: Float32Array }>
  }
  tf: typeof import('@huggingface/transformers')
  /** The speaker of the clip last read (its key from the page): read once, used for every piece. */
  voice?: { key: string; outputs: Record<string, unknown> }
}

const speakers = new Map<DeviceModelId, Promise<Speaker>>()
const speakerOf = (id: DeviceModelId): Promise<Speaker> => {
  const had = speakers.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'speech' || m.tts || m.clone) throw new Missing()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime(m.device)
    const [processor, model] = await Promise.all([
      tf.AutoProcessor.from_pretrained(m.repo, { revision: m.revision }),
      tf.ChatterboxModel.from_pretrained(m.repo, {
        revision: m.revision,
        dtype: m.dtype,
        device: sessionDevices(m),
      } as never),
    ])
    return { processor, model, tf } as unknown as Speaker
  })()
  speakers.set(id, made)
  made.catch(() => speakers.delete(id))
  return made
}

/**
 * Chatterbox Multilingual: the app's own loop (`chatterbox-mtl.ts`) on onnxruntime-web itself -
 * its parts from the cache (`ortPartsOf`), its tokenizer from its own file, the text positions
 * read from its embedding graph's own table; and the voice of the clip last read.
 */
const mtls = new Map<
  DeviceModelId,
  Promise<{
    model: ReturnType<typeof loadChatterboxMtl>
    voice?: { key: string; read: CbmVoice }
  }>
>()
const mtlOf = (id: DeviceModelId) => {
  const had = mtls.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'speech' || m.clone !== 'mtl') throw new Missing()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime(m.device)
    const { parts, bytes, ort, session } = await ortPartsOf(m)
    const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
    const tokenizer = new tf.PreTrainedTokenizer(json, {})
    const embedPath = parts.embed ?? ''
    const positions = externalTable(
      await bytes(embedPath),
      await bytes(`${embedPath}_data`),
      'text_pos_emb.weight',
    )
    const model = loadChatterboxMtl(
      ort,
      {
        speech: await session('speech'),
        embed: await session('embed'),
        lm: await session('lm'),
        decoder: await session('decoder'),
      },
      (text) => tokenizer.encode(text, { add_special_tokens: false }),
      positions.row,
    )
    return { model } as { model: typeof model; voice?: { key: string; read: CbmVoice } }
  })()
  mtls.set(id, made)
  made.catch(() => mtls.delete(id))
  return made
}

/** A model that reads aloud in voices of its own (Supertonic): its adapter (`tts.ts`). */
const sayers = new Map<DeviceModelId, Promise<Sayer>>()
const sayerOf = (id: DeviceModelId): Promise<Sayer> => {
  const had = sayers.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (m.kind !== 'speech' || !m.tts) throw new Missing()
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    await needsF16(m)
    const tf = await loadRuntime(m.device)
    // Qwen3-TTS: the app's own loop on onnxruntime-web itself, its tokenizer from its own file.
    if (m.tts === 'qwen3') {
      const { parts, bytes, ort, session } = await ortPartsOf(m)
      const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
      const tokenizer = new tf.PreTrainedTokenizer(json, {})
      return loadQwenTts(
        ort,
        {
          text: await session('text'),
          codec: await session('codec'),
          talker: await session('talker'),
          predictor: await session('predictor'),
          decoder: await session('decoder'),
        },
        (text) => tokenizer.encode(text, { add_special_tokens: false }),
      )
    }
    // VoxCPM2: the app's own loop too; its tokenizer from its own file, with its one change (a
    // token of several Chinese characters read as its characters - `cjkSplits`).
    if (m.tts === 'voxcpm') {
      const { parts, bytes, ort, session } = await ortPartsOf(m)
      const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
      const tokenizer = new tf.PreTrainedTokenizer(json, {})
      const splits = cjkSplits(json.model?.vocab ?? {})
      return loadVoxCpm(
        ort,
        {
          text: await session('text'),
          base: await session('base'),
          bridge: await session('bridge'),
          residual: await session('residual'),
          encoder: await session('encoder'),
          dit: await session('dit'),
          vae: await session('vae'),
        },
        (text) => splitCjk(tokenizer.encode(text, { add_special_tokens: false }), splits),
      )
    }
    // Kitten TTS (English): the app's own adapter on onnxruntime-web itself, its voices and
    // vocabulary from its own files, its phonemes from misaki-js as Kokoro's.
    if (m.tts === 'kitten') {
      const { parts, bytes, ort, session } = await ortPartsOf(m)
      const vocab = JSON.parse(new TextDecoder().decode(await bytes(parts.vocab ?? '')))
      const packs = readVoicePacks(await bytes(parts.voices ?? ''))
      const g2p = (await import('./kokoro-g2p.ts')).kokoroG2p((url) => scope.fetch(url), assets)
      return loadKitten(ort, await session('model'), vocab, packs, g2p)
    }
    // Phonon: the app's own loop on onnxruntime-web itself, its tokenizer from its own file (with
    // the byte fallback transformers.js does not apply), a word's start by its `▁`.
    if (m.tts === 'phonon') {
      const { parts, bytes, ort, session } = await ortPartsOf(m)
      const json = JSON.parse(new TextDecoder().decode(await bytes(parts.tokenizer ?? '')))
      const tokenizer = new tf.PreTrainedTokenizer(json, {})
      const unigram = (tokenizer as unknown as { _tokenizer?: { model?: unknown } })._tokenizer
        ?.model as Parameters<typeof withByteFallback>[0] | undefined
      if (unigram?.tokens_to_ids) withByteFallback(unigram)
      const pieces: string[] = (json.model?.vocab ?? []).map((p: [string, number]) => p[0])
      return loadPhonon(
        ort,
        { flow: await session('flow'), mimi: await session('mimi') },
        (text) => tokenizer.encode(text, { add_special_tokens: false }),
        (id) => pieces[id]?.startsWith('▁') === true,
      )
    }
    // Kokoro's phonemes: misaki-js and its data, loaded only for it (a chunk of its own).
    const g2p =
      m.tts === 'kokoro'
        ? (await import('./kokoro-g2p.ts')).kokoroG2p((url) => scope.fetch(url), assets)
        : undefined
    return loadSayer(
      tf as unknown as Runtime,
      m,
      { revision: m.revision },
      { revision: m.revision, dtype: m.dtype, device: sessionDevices(m) },
      { ...(g2p ? { g2p } : {}) },
    )
  })()
  sayers.set(id, made)
  made.catch(() => sayers.delete(id))
  return made
}

/**
 * A preset voice's style, read from the model's own files in the cache (at the pinned address):
 * only a voice the catalogue lists - never a path the page made up.
 */
const presetVoice = async (m: DeviceModel, voice: string): Promise<Float32Array> => {
  if (!m.voices?.includes(voice)) throw new Missing()
  // Qwen3-TTS's speakers are in the model itself: the name is the voice (`say`'s 4th argument).
  if (m.tts === 'qwen3') return new Float32Array(0)
  // Kitten TTS's voices are packs in one file its sayer read once: the name is the voice.
  if (m.tts === 'kitten') return new Float32Array(0)
  // VoxCPM2's voices are descriptions its loop reads by the name, as Qwen3-TTS's speakers.
  if (m.tts === 'voxcpm') return new Float32Array(0)
  // Phonon's voices by name, each its file (`PHONON_VOICES`).
  const path = m.tts === 'phonon' ? phononVoiceFile(voice) : `voices/${voice}.bin`
  if (!path) throw new Missing()
  const hit = await (await openCache()).match(modelFileUrl(m, path))
  if (!hit) throw new Missing()
  return new Float32Array(await hit.arrayBuffer())
}

/** Speech tokens a piece may take at most (25 a second: a minute of speech). */
const MAX_SPEECH_TOKENS = 1_500

/** The guidance DeepSeek's Janus-Pro examples use (`cfg_weight`). */
const GUIDANCE = 5

const failureOf = (err: unknown): DeviceFailure =>
  err instanceof Missing
    ? 'missing'
    : err instanceof NoGpu
      ? 'no-gpu'
      : (err as Error)?.name === 'AbortError'
        ? 'aborted'
        : err instanceof DownloadRefused || err instanceof TypeError
          ? 'download'
          : 'failed'

const downloads = new Map<number, AbortController>()

/** Start serving the page's requests, on the entry's runtime (`device-models*.worker.ts`). */
export const serveDeviceModels = (runtime: ServedRuntime): void => {
  served = runtime
  scope.onmessage = onMessage
}

const onMessage = async (event: MessageEvent) => {
  const req = readRequest(event.data)
  if (!req) return
  const { rid } = req
  try {
    if (req.op === 'abort') {
      downloads.get(req.target)?.abort()
      return post({ rid, op: 'ok' })
    }
    if (req.op === 'download') {
      const ctl = new AbortController()
      downloads.set(rid, ctl)
      try {
        await downloadModel(DEVICE_MODELS[req.model], {
          consent: req.consent,
          fetch: (url, init) => network(url, init),
          cache: await openCache(),
          signal: ctl.signal,
          onProgress: (loaded, total) => post({ rid, op: 'progress', loaded, total }),
        })
      } finally {
        downloads.delete(rid)
      }
      return post({ rid, op: 'ok' })
    }
    if (req.op === 'speak' && DEVICE_MODELS[req.model].clone === 'mtl') {
      const mtl = await mtlOf(req.model)
      // The person's clip is read once per voice: its speaker is kept for the next pieces.
      if (mtl.voice?.key !== req.voice)
        mtl.voice = { key: req.voice, read: await mtl.model.voice(req.clip) }
      const audio = await mtl.model.speak(req.text, req.language ?? 'en', mtl.voice.read)
      return scope.postMessage({ rid, op: 'ok', audio } satisfies DeviceResponse, [audio.buffer])
    }
    if (req.op === 'speak') {
      const speaker = await speakerOf(req.model)
      const { processor, model, tf } = speaker
      // The person's clip is read once per voice: its speaker is kept for the next pieces.
      if (speaker.voice?.key !== req.voice) {
        const audio = new tf.Tensor('float32', req.clip, [1, req.clip.length])
        speaker.voice = { key: req.voice, outputs: await model.encode_speech(audio) }
      }
      const { input_values: _clip, ...text } = await processor(req.text)
      const wave = await model.generate({
        ...text,
        ...speaker.voice.outputs,
        exaggeration: 0.5,
        max_new_tokens: MAX_SPEECH_TOKENS,
      })
      const audio = new Float32Array(wave.data)
      return scope.postMessage({ rid, op: 'ok', audio } satisfies DeviceResponse, [audio.buffer])
    }
    if (req.op === 'say') {
      const m = DEVICE_MODELS[req.model]
      const sayer = await sayerOf(req.model)
      const { audio, rate } = await sayer.say(
        req.text,
        await presetVoice(m, req.voice),
        req.language,
        req.voice,
      )
      const out = new Float32Array(audio)
      return scope.postMessage({ rid, op: 'ok', audio: out, rate } satisfies DeviceResponse, [
        out.buffer,
      ])
    }
    if (req.op === 'image' && DEVICE_MODELS[req.model].painter === 'sana') {
      // SANA-Sprint: the ONE stage asked, its ONE part built (the page ends this worker after).
      const m = DEVICE_MODELS[req.model]
      if (req.stage === 'encode') {
        const { ort, session, tokenize, rowOf } = await stagedPartOf(m, 'encoder')
        const caption = await sanaEncode(ort, session, tokenize, rowOf, req.prompt)
        const tensor = new Uint8Array(caption.buffer)
        return scope.postMessage({ rid, op: 'ok', tensor } satisfies DeviceResponse, [
          tensor.buffer,
        ])
      }
      if (req.stage === 'denoise' && req.tensor && req.tensor.byteLength % 4 === 0) {
        const { ort, session } = await stagedPartOf(m, 'transformer')
        const caption = new Float32Array(req.tensor.slice().buffer)
        const x = await sanaDenoise(ort, session, caption, Math.random, (d, t) =>
          post({ rid, op: 'progress', loaded: d, total: t }),
        )
        const tensor = new Uint8Array(x.buffer)
        return scope.postMessage({ rid, op: 'ok', tensor } satisfies DeviceResponse, [
          tensor.buffer,
        ])
      }
      if (req.stage === 'decode' && req.tensor && req.tensor.byteLength % 4 === 0) {
        const { ort, session, tf } = await stagedPartOf(m, 'vae')
        const picture = await sanaDecode(ort, session, new Float32Array(req.tensor.slice().buffer))
        const raw = new tf.RawImage(picture.rgb, picture.width, picture.height, 3)
        const png = new Uint8Array(await (await raw.toBlob('image/png')).arrayBuffer())
        return scope.postMessage({ rid, op: 'ok', image: png } satisfies DeviceResponse, [
          png.buffer,
        ])
      }
      throw new Error('not a stage of this model')
    }
    if (req.op === 'image' && DEVICE_MODELS[req.model].painter === 'flux') {
      // FLUX.2 klein: the ONE stage asked, its ONE part built (the page ends this worker after).
      const m = DEVICE_MODELS[req.model]
      if (req.stage === 'encode') {
        const { ort, session, tokenize } = await stagedPartOf(m, 'encoder')
        const bits = await fluxEncode(ort, session, tokenize, req.prompt)
        const tensor = new Uint8Array(bits.buffer, bits.byteOffset, bits.byteLength)
        return scope.postMessage({ rid, op: 'ok', tensor } satisfies DeviceResponse, [
          tensor.buffer,
        ])
      }
      if (req.stage === 'denoise' && req.tensor && req.tensor.byteLength % 2 === 0) {
        const { ort, session } = await stagedPartOf(m, 'transformer')
        const embeds = new Uint16Array(req.tensor.slice().buffer)
        const x = await fluxDenoise(ort, session, embeds, Math.random, (d, t) =>
          post({ rid, op: 'progress', loaded: d, total: t }),
        )
        const tensor = new Uint8Array(x.buffer)
        return scope.postMessage({ rid, op: 'ok', tensor } satisfies DeviceResponse, [
          tensor.buffer,
        ])
      }
      if (req.stage === 'decode' && req.tensor && req.tensor.byteLength % 4 === 0) {
        const { ort, session, tf } = await stagedPartOf(m, 'vae')
        const picture = await fluxDecode(ort, session, new Float32Array(req.tensor.slice().buffer))
        const raw = new tf.RawImage(picture.rgb, picture.width, picture.height, 3)
        const png = new Uint8Array(await (await raw.toBlob('image/png')).arrayBuffer())
        return scope.postMessage({ rid, op: 'ok', image: png } satisfies DeviceResponse, [
          png.buffer,
        ])
      }
      throw new Error('not a stage of this model')
    }
    if (req.op === 'image' && DEVICE_MODELS[req.model].painter === 'lcm') {
      const { lcm, tf } = await lcmOf(req.model)
      const picture = await lcm.paint(req.prompt, (loaded, total) =>
        post({ rid, op: 'progress', loaded, total }),
      )
      const raw = new tf.RawImage(picture.rgb, picture.width, picture.height, 3)
      const png = new Uint8Array(await (await raw.toBlob('image/png')).arrayBuffer())
      return scope.postMessage({ rid, op: 'ok', image: png } satisfies DeviceResponse, [png.buffer])
    }
    if (req.op === 'image') {
      const { processor, model, tf } = await painterOf(req.model)
      const inputs = (await processor([{ role: '<|User|>', content: req.prompt }], {
        chat_template: 'text_to_image',
      })) as Record<string, unknown>
      const total = typeof processor.num_image_tokens === 'number' ? processor.num_image_tokens : 0
      if (!(total > 0)) throw new Error('no image tokens')
      let steps = -1 // the first `put` is the prompt
      class Progress extends tf.BaseStreamer {
        put() {
          steps += 1
          if (steps > 0 && (steps % 8 === 0 || steps === total))
            post({ rid, op: 'progress', loaded: steps, total })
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
      if (!picture) throw new Error('no picture')
      const png = new Uint8Array(await (await picture.toBlob('image/png')).arrayBuffer())
      return scope.postMessage({ rid, op: 'ok', image: png } satisfies DeviceResponse, [png.buffer])
    }
    if (req.op === 'classify') {
      const classify = await classifierOf(req.model)
      return post({ rid, op: 'ok', scores: await classify(req.premise, req.hypotheses) })
    }
    const pipe = await pipeOf(req.model)
    if (req.op === 'embed') {
      const out = (await pipe(
        req.texts.map((t) => embeddingInput(req.model, req.purpose, t)),
        { pooling: 'mean', normalize: true },
      )) as { tolist(): number[][] }
      return post({ rid, op: 'ok', vectors: out.tolist() })
    }
    const text = (await pipe(req.samples, req.language ? { language: req.language } : {})) as string
    return post({ rid, op: 'ok', text: text.trim() })
  } catch (err) {
    post({ rid, op: 'error', kind: failureOf(err) })
  }
}
