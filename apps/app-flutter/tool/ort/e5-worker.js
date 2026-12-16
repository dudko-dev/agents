// Search by meaning's model on this device, on the web: a module Web Worker of the demo's own
// that runs multilingual-e5-small on onnxruntime-web's WebAssembly (MIT, Microsoft). A TEMPLATE:
// tool/ort_worker.mjs writes it to web/ort/e5-worker.js with the runtime's SHA-256 filled in, next
// to the runtime it pins (ort.wasm.bundle.min.mjs, ort-wasm-simd-threaded.wasm.gz) - all served
// from the demo's own origin, loaded only when the model first runs.
//
// Nothing is fetched from anywhere else: the runtime from next to this file (checked against its
// SHA-256 before it is compiled), the model from the page's Cache API (the files the download put
// there, checked against their SHA-256 before a session is made). Plain WebAssembly on one thread
// (no WebGPU, no SharedArrayBuffer, no nested worker).
//
// Messages: in  {op: 'load', cache, url, sha256}  then  {op: 'run', id, ids: Int32Array,
//                mask: Uint8Array, rows, columns}
//           out {op: 'ready'} | {op: 'dead', kind: 'missing' | 'failed'}
//               | {op: 'ok', id, data: Float32Array, dims} | {op: 'error', id}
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

// The runtime's WebAssembly, kept gzipped next to this file (the site's budget); a server that
// unpacked it on the way (Content-Encoding) hands it over whole - either way it must be the
// pinned one.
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

let session

const load = async ({ cache, url, sha256: expected }) => {
  const wasm = await runtime()
  ort.env.wasm.wasmBinary = wasm
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  const kept = await (await caches.open(cache)).match(url)
  if (!kept) throw new Dead('missing')
  const model = new Uint8Array(await kept.arrayBuffer())
  if ((await sha256(model)) !== expected) throw new Dead('missing')
  session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  if (!session.inputNames.includes('input_ids') || !session.outputNames.includes('last_hidden_state'))
    throw new Dead('failed')
}

const run = async ({ ids, mask, rows, columns }) => {
  const n = rows * columns
  if (ids.length !== n || mask.length !== n) throw new Error('shape')
  const shape = [rows, columns]
  const tensor = (fill) => {
    const a = new BigInt64Array(n)
    for (let i = 0; i < n; i++) a[i] = BigInt(fill(i))
    return new ort.Tensor('int64', a, shape)
  }
  const feeds = {}
  for (const name of session.inputNames) {
    feeds[name] =
      name === 'input_ids'
        ? tensor((i) => ids[i])
        : name === 'attention_mask'
          ? tensor((i) => mask[i])
          : tensor(() => 0) // token_type_ids: all zero
  }
  const out = (await session.run(feeds, ['last_hidden_state'])).last_hidden_state
  return { data: out.data, dims: out.dims }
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
  if (m?.op === 'run') {
    try {
      if (!session) throw new Error('not loaded')
      const out = await run(m)
      const data = new Float32Array(out.data)
      const dims = out.dims
      self.postMessage({ op: 'ok', id: m.id, data, dims: Array.from(dims) }, [data.buffer])
    } catch {
      self.postMessage({ op: 'error', id: m.id })
    }
  }
}
