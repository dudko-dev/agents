/// <reference lib="webworker" />
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { STORAGE } from '../storage.ts'
import { DownloadRefused, downloadModel, modelKept, type ModelCache } from './download.ts'
import { assetsOnlyFetch, runtimeFetch } from './gate.ts'
import { DEVICE_MODELS, MODEL_HOST, e5Input, type DeviceModelId } from './models.ts'
import { readRequest, type DeviceFailure, type DeviceResponse } from './protocol.ts'

/**
 * The on-device models' worker (same-origin module worker, started lazily like the document
 * workers - `LAZY_WORKER_ENTRY`): downloads a model's files when the person said yes
 * (`download.ts`), and runs them - embeddings for Search by meaning, Whisper for speech to text -
 * with transformers.js on onnxruntime-web's WebAssembly, never on the page's thread. The page
 * starts one per job (download, embeddings, speech to text: `client.ts`) and stops it when it is
 * idle, stopped or too slow - a stopped worker takes its model's memory with it.
 *
 * The network: the download alone has the worker's real `fetch` (`network`, taken here before
 * anything else runs). The global `fetch` is replaced by `assetsOnlyFetch` before the runtime is
 * imported - transformers.js binds it at import, onnxruntime-web calls it for its WebAssembly - so
 * the runtime reaches the app's own `/assets/` and nothing else; `env.fetch` (every model file
 * transformers.js asks for) is `runtimeFetch`, answered from the cache or not at all. The
 * runtime's WebAssembly is the app's own hashed file under `/app/assets/` (`wasmPaths`), never a
 * CDN - and if the runtime has no place for it, the worker fails rather than load the default
 * (jsDelivr); its JS factory is bundled (no `blob:` or remote import - the CSP's
 * `script-src 'self'`); one thread (the site is not cross-origin isolated).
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

let runtime: Promise<typeof import('@huggingface/transformers')> | undefined
const loadRuntime = () =>
  (runtime ??= import('@huggingface/transformers').then(async (tf) => {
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
      wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean }
    }
    // Fail closed: without its WebAssembly settings the runtime would take its own default, a
    // CDN (jsDelivr) - never.
    if (!onnx?.wasm || typeof onnx.wasm !== 'object') throw new RuntimeRefused()
    const own = new URL(wasmUrl, scope.location.href).href
    onnx.wasm.wasmPaths = { wasm: own }
    onnx.wasm.numThreads = 1
    onnx.wasm.proxy = false
    if ((onnx.wasm.wasmPaths as { wasm?: unknown }).wasm !== own) throw new RuntimeRefused()
    return tf
  }))

const pipes = new Map<DeviceModelId, Promise<Pipe>>()
const pipeOf = (id: DeviceModelId): Promise<Pipe> => {
  const had = pipes.get(id)
  if (had) return had
  const made = (async () => {
    const m = DEVICE_MODELS[id]
    if (!(await modelKept(m, await openCache()))) throw new Missing()
    const tf = await loadRuntime()
    // Built from its parts (its `pipeline()` looks files up on the network first), at the pinned
    // commit: the cache keeps each file under that address (`modelFileUrl`).
    const options = { revision: m.revision }
    const model = { revision: m.revision, dtype: m.dtype, device: 'wasm' as const }
    if (m.kind === 'embeddings') {
      const [tokenizer, net] = await Promise.all([
        tf.AutoTokenizer.from_pretrained(m.repo, options),
        tf.AutoModel.from_pretrained(m.repo, model),
      ])
      return new tf.FeatureExtractionPipeline({
        task: 'feature-extraction',
        model: net,
        tokenizer,
      }) as unknown as Pipe
    }
    const [tokenizer, processor, net] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(m.repo, options),
      tf.AutoProcessor.from_pretrained(m.repo, options),
      tf.AutoModelForSpeechSeq2Seq.from_pretrained(m.repo, model),
    ])
    return new tf.AutomaticSpeechRecognitionPipeline({
      task: 'automatic-speech-recognition',
      model: net,
      tokenizer,
      processor,
    }) as unknown as Pipe
  })()
  pipes.set(id, made)
  made.catch(() => pipes.delete(id))
  return made
}

class Missing extends Error {}

const failureOf = (err: unknown): DeviceFailure =>
  err instanceof Missing
    ? 'missing'
    : (err as Error)?.name === 'AbortError'
      ? 'aborted'
      : err instanceof DownloadRefused || err instanceof TypeError
        ? 'download'
        : 'failed'

const downloads = new Map<number, AbortController>()

scope.onmessage = async (event: MessageEvent) => {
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
    const pipe = await pipeOf(req.model)
    if (req.op === 'embed') {
      const out = (await pipe(
        req.texts.map((t) => e5Input(req.purpose, t)),
        { pooling: 'mean', normalize: true },
      )) as { tolist(): number[][] }
      return post({ rid, op: 'ok', vectors: out.tolist() })
    }
    const out = (await pipe(req.samples, {
      task: 'transcribe',
      ...(req.language ? { language: req.language } : {}),
      chunk_length_s: 30,
      stride_length_s: 5,
    })) as { text?: unknown }
    return post({ rid, op: 'ok', text: typeof out.text === 'string' ? out.text.trim() : '' })
  } catch (err) {
    post({ rid, op: 'error', kind: failureOf(err) })
  }
}
