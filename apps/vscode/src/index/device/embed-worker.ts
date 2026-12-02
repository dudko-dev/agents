// The on-device model's worker thread (`dist/device/embed-worker.mjs`, started by `runtime.ts`):
// e5 on onnxruntime-web's WebAssembly build (CPU, one thread) with Hugging Face's own tokenizer
// (`@huggingface/tokenizers`, the one transformers.js uses) - never on the extension host's
// thread. No native binary, the same files on every platform: the runtime's `.mjs` and `.wasm`
// are the extension's own (`dist/device/`, copied by `scripts/build.mjs`), never a CDN.
//
// It reads only what `workerData` names (the model's files, the runtime's two files) and makes no
// requests: `fetch`, `WebSocket` and `EventSource` are replaced before the runtime loads (they throw),
// so a runtime that tried would fail - nothing here opens a socket of its own. It gets no
// environment of the host's (`runtime.ts`).
//
// The model's files are hashed HERE, as read, against the SHA-256 the catalogue pins (`workerData`):
// what runs is exactly what was checked, whatever happened to the disk since (a worker started
// again after idling reads them again, and checks them again). A mismatch loads nothing.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'
import { Tokenizer } from '@huggingface/tokenizers'
import * as ort from 'onnxruntime-web'
import { readPinned, type PinnedFile } from './pinned.ts'
import { capIds, meanPool, padBatch } from './pooling.ts'

export interface EmbedWorkerData {
  tokenizer: PinnedFile
  tokenizerConfig: PinnedFile
  model: PinnedFile
  /** The runtime's files, in the extension's own folder. */
  ortMjs: string
  ortWasm: string
}

export type EmbedRequest = { rid: number; texts: string[] }
export type EmbedResponse = { rid: number; vectors: number[][] } | { rid: number; error: string }

const refused = () => {
  throw new Error('the model worker makes no requests')
}
globalThis.fetch = (() =>
  Promise.reject(new Error('the model worker makes no requests'))) as typeof fetch
for (const name of ['WebSocket', 'EventSource'] as const) {
  Object.defineProperty(globalThis, name, { value: refused, configurable: false, writable: false })
}

const data = workerData as EmbedWorkerData
const port = parentPort!

const load = async () => {
  const [tokJson, tokConfig, model, wasm] = await Promise.all([
    readPinned(data.tokenizer),
    readPinned(data.tokenizerConfig),
    readPinned(data.model),
    readFile(data.ortWasm),
  ])
  const tokenizer = new Tokenizer(
    JSON.parse(tokJson.toString('utf8')),
    JSON.parse(tokConfig.toString('utf8')),
  )
  const pad = tokenizer.token_to_id('<pad>') ?? 1
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = {
    mjs: pathToFileURL(data.ortMjs).href,
    wasm: pathToFileURL(data.ortWasm).href,
  }
  ort.env.wasm.wasmBinary = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)
  const session = await ort.InferenceSession.create(
    new Uint8Array(model.buffer, model.byteOffset, model.byteLength),
    { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
  )
  return { tokenizer, pad, session }
}

const ready = load()
// A failure to load is answered per request (below); never an unhandled rejection.
ready.catch(() => undefined)

const embed = async (texts: string[]): Promise<number[][]> => {
  const { tokenizer, pad, session } = await ready
  const rows = texts.map((t) => capIds(tokenizer.encode(t).ids))
  const b = padBatch(rows, pad)
  const shape = [rows.length, b.length]
  const int64 = (xs: number[]) => new ort.Tensor('int64', BigInt64Array.from(xs, BigInt), shape)
  const feeds: Record<string, ort.Tensor> = {}
  for (const name of session.inputNames) {
    if (name === 'input_ids') feeds[name] = int64(b.ids)
    else if (name === 'attention_mask') feeds[name] = int64(b.mask)
    else if (name === 'token_type_ids') feeds[name] = int64(b.ids.map(() => 0))
    else throw new Error(`the model asks for an unknown input: ${name}`)
  }
  const out = await session.run(feeds)
  const hidden = out['last_hidden_state'] ?? out[session.outputNames[0]!]
  if (!hidden || hidden.dims.length !== 3) throw new Error('the model answered no hidden state')
  const [n, len, size] = hidden.dims as [number, number, number]
  return meanPool(hidden.data as Float32Array, [n, len, size], b.mask)
}

// One request at a time, in order (the host sends one batch and waits).
let queue: Promise<void> = Promise.resolve()
port.on('message', (m: EmbedRequest) => {
  queue = queue.then(async () => {
    try {
      port.postMessage({ rid: m.rid, vectors: await embed(m.texts) } satisfies EmbedResponse)
    } catch (err) {
      port.postMessage({
        rid: m.rid,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      } satisfies EmbedResponse)
    }
  })
})
