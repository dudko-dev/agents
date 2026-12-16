// Reading aloud on this device, on the web: a module Web Worker of the demo's own that runs a voice
// model's ONNX parts (Kokoro's and Kitten's one model, Phonon's flow and decoder, Supertonic's three) on
// onnxruntime-web's WebAssembly (MIT, Microsoft) and keeps tensors between runs (Phonon's caches).
// The model's loop and its phonemes run in the page (lib/tts/sayers.dart): this worker only runs
// what it is handed. A TEMPLATE: tool/ort_worker.mjs writes it to web/ort/tts-worker.js with the
// runtime's SHA-256 filled in, next to the runtime it shares with the other workers.
//
// Nothing is fetched from anywhere else: the runtime from next to this file (checked against its
// SHA-256 before it is compiled), the model from the page's Cache API (the files the download put
// there, checked against their SHA-256 before a session is made). Plain WebAssembly on one thread.
//
// Messages: in  {op: 'load', cache, parts: {model | flow | mimi | text_encoder | latent_denoiser | voice_decoder: {url, sha256}}}
//               {op: 'run', id, part, feeds: [{name, type, dims, data} | {name, kept}],
//                fetch: [name], keep: [[name, as]]}
//               {op: 'clear'}
//           out {op: 'ready'} | {op: 'dead', kind: 'missing' | 'failed'}
//               | {op: 'ok', id, outputs: [{name, dims, data: Float32Array}]} | {op: 'error', id}
//               (an int64 output - Kitten's durations - as numbers in a Float32Array)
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

const PARTS = new Set(['model', 'flow', 'mimi', 'text_encoder', 'latent_denoiser', 'voice_decoder'])
const sessions = {}
const kept = new Map()

const load = async ({ cache, parts }) => {
  ort.env.wasm.wasmBinary = await runtime()
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  const store = await caches.open(cache)
  for (const [part, { url, sha256: expected }] of Object.entries(parts)) {
    if (!PARTS.has(part)) throw new Dead('failed')
    const file = await store.match(url)
    if (!file) throw new Dead('missing')
    const model = new Uint8Array(await file.arrayBuffer())
    if ((await sha256(model)) !== expected) throw new Dead('missing')
    sessions[part] = await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
  }
}

const tensorOf = ({ type, dims, data }) => {
  if (type === 'float32') return new ort.Tensor('float32', data, dims)
  if (type === 'int64') return new ort.Tensor('int64', BigInt64Array.from(data, (x) => BigInt(x)), dims)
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
    if (!t || (t.type !== 'float32' && t.type !== 'int64')) throw new Error('output')
    const data = t.type === 'int64' ? Float32Array.from(t.data, Number) : new Float32Array(t.data)
    outputs.push({ name, dims: Array.from(t.dims), data })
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
