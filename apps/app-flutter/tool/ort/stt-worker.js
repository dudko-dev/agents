// Speech to text on this device, on the web: a module Web Worker of the demo's own that runs a
// speech model's ONNX parts (an encoder and a decoder; NVIDIA's models a preprocessor, a joint...:
// the parts of PARTS only) on onnxruntime-web's WebAssembly (MIT, Microsoft) and keeps tensors
// between runs (the encoder's output, the decoder's cache). The model's loop runs in the page
// (lib/speech/asr.dart, lib/speech/nemo_asr.dart): this worker only runs what it is handed. A
// TEMPLATE: tool/ort_worker.mjs writes it to web/ort/stt-worker.js with the runtime's SHA-256
// filled in, next to the runtime it shares with the embedding model's worker.
//
// Nothing is fetched from anywhere else: the runtime from next to this file (checked against its
// SHA-256 before it is compiled), the model from the page's Cache API (the files the download put
// there, checked against their SHA-256 before a session is made - a graph's weights kept apart,
// `data`, too, handed to onnxruntime under the name the graph gives them). Plain WebAssembly on one
// thread.
//
// Messages: in  {op: 'load', cache, parts: {<part>: {url, sha256, data?: {url, sha256, path}}}}
//               {op: 'run', id, part, feeds: [{name, type, dims, data} | {name, kept}],
//                fetch: [name], keep: [[name, as]]}
//               {op: 'clear'}
//           out {op: 'ready'} | {op: 'dead', kind: 'missing' | 'failed'}
//               | {op: 'ok', id, outputs: [{name, type, dims, data}]} | {op: 'error', id}
//               (an output float32 as a Float32Array, int64 as an Int32Array - lengths and counts:
//               one past 32 bits is an error, never cut)
import * as ort from './ort.wasm.bundle.min.mjs'

const RUNTIME_SHA256 = '%RUNTIME_SHA256%'

const hex = (buffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes))

class Dead extends Error {
  constructor(kind) {
    super(kind)
    this.kind = kind
  }
}

const runtime = async () => {
  const res = await fetch(new URL('ort-wasm-simd-threaded.wasm.gz', import.meta.url), {
    credentials: 'same-origin',
    cache: 'no-cache',
  })
  if (!res.ok) throw new Dead('failed')
  let bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const unpacked = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    bytes = new Uint8Array(await new Response(unpacked).arrayBuffer())
  }
  if ((await sha256(bytes)) !== RUNTIME_SHA256) throw new Dead('failed')
  return bytes
}

// The parts a model of the catalogues has (lib/speech/stt_catalog.dart, and the models whose loop
// the page runs over this worker: the Decisions role's classifier, lib/decisions/decision_catalog.dart,
// and pictures, lib/pictures/picture_catalog.dart; test/stt_nemo_test.dart holds the lists equal):
// anything else is refused before a byte is read.
const PARTS = [
  'encoder',
  'decoder',
  'model',
  'preprocessor',
  'decoder_joint',
  'joint',
  'text',
  'unet',
  'vae',
]

const sessions = {}
const kept = new Map()

const load = async ({ cache, parts }) => {
  ort.env.wasm.wasmBinary = await runtime()
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  const store = await caches.open(cache)
  for (const part of Object.keys(parts)) if (!PARTS.includes(part)) throw new Dead('failed')
  const read = async (url, expected) => {
    const file = await store.match(url)
    if (!file) throw new Dead('missing')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if ((await sha256(bytes)) !== expected) throw new Dead('missing')
    return bytes
  }
  for (const [part, { url, sha256: expected, data }] of Object.entries(parts)) {
    const model = await read(url, expected)
    const externalData = data
      ? [{ path: String(data.path), data: await read(data.url, data.sha256) }]
      : undefined
    sessions[part] = await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
      ...(externalData ? { externalData } : {}),
    })
  }
}

const tensorOf = ({ type, dims, data }) => {
  if (type === 'float32') return new ort.Tensor('float32', data, dims)
  if (type === 'int64') return new ort.Tensor('int64', BigInt64Array.from(data, (x) => BigInt(x)), dims)
  if (type === 'int32') return new ort.Tensor('int32', Int32Array.from(data), dims)
  if (type === 'bool') return new ort.Tensor('bool', Uint8Array.from(data), dims)
  throw new Error('type')
}

const run = async ({ part, feeds, fetch: wanted, keep }) => {
  const session = sessions[part]
  if (!session) throw new Error('not loaded')
  const inputs = {}
  for (const f of feeds) {
    if (f.kept !== undefined) {
      const t = kept.get(f.kept)
      if (!t) throw new Error('nothing kept')
      inputs[f.name] = t
    } else {
      inputs[f.name] = tensorOf(f)
    }
  }
  const out = await session.run(inputs)
  const outputs = []
  for (const name of wanted) {
    const t = out[name]
    if (!t) throw new Error('output')
    if (t.type === 'float32') {
      outputs.push({ name, type: 'float32', dims: Array.from(t.dims), data: new Float32Array(t.data) })
    } else if (t.type === 'int64') {
      const ints = new Int32Array(t.data.length)
      for (let i = 0; i < ints.length; i++) {
        const v = t.data[i]
        if (v > 2147483647n || v < -2147483648n) throw new Error('output')
        ints[i] = Number(v)
      }
      outputs.push({ name, type: 'int64', dims: Array.from(t.dims), data: ints })
    } else {
      throw new Error('output')
    }
  }
  const fed = new Set(Object.values(inputs))
  for (const [name, as] of keep) {
    const t = out[name]
    if (!t) throw new Error('output')
    const old = kept.get(as)
    kept.set(as, t)
    if (old && old !== t && !fed.has(old)) old.dispose?.()
  }
  return outputs
}

let loading
self.onmessage = async ({ data: m }) => {
  if (m?.op === 'load') {
    loading ??= load(m)
    try {
      await loading
      self.postMessage({ op: 'ready' })
    } catch (e) {
      self.postMessage({ op: 'dead', kind: e instanceof Dead ? e.kind : 'failed' })
    }
    return
  }
  if (m?.op === 'clear') {
    for (const t of kept.values()) t.dispose?.()
    kept.clear()
    return
  }
  if (m?.op === 'run') {
    try {
      const outputs = await run(m)
      self.postMessage(
        { op: 'ok', id: m.id, outputs },
        outputs.map((o) => o.data.buffer),
      )
    } catch {
      self.postMessage({ op: 'error', id: m.id })
    }
  }
}
