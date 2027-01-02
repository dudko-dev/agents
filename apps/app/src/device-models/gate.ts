import { DEVICE_MODELS, MODEL_HOST, WEBGPU_WASM, modelFileUrl, type DeviceModel } from './models.ts'
import { Sha256 } from './sha256.ts'

/**
 * What the on-device worker's RUNTIME (transformers.js and onnxruntime-web) may fetch - nothing
 * from the network but the app's own files. Two gates, both pure, both tested
 * (`tests/device-models.test.ts`, each with a mutation check):
 *
 * - `runtimeFetch` is `env.fetch`, every request transformers.js makes for a model file (it reads
 *   the cache by itself first). It never reaches the network - it has no network to reach: it
 *   answers from the model cache ONLY the one probe the runtime makes (`Range: bytes=0-0` on a
 *   catalogue file - transformers.js asks it of `tokenizer_config.json`), and 404 to anything
 *   else. 4.4.0 also keys that one file's cache entry anew (`?__transformersjs_cache_version=1`):
 *   it finds the app's file as the older copy, asks for the whole file to replace it, gets the
 *   404 and reads the kept one (a warning in the console). An answer there would be stored under
 *   the new key and the app's own entry DELETED - so a whole file is never answered.
 * - `assetsOnlyFetch` takes the place of the worker's global `fetch` BEFORE the runtime is
 *   imported, so whatever it calls by itself - onnxruntime-web's WebAssembly, transformers.js's
 *   `fetch` bound at import (its default `env.fetch`) - can reach
 *   the app's own `/assets/` and nothing else. The download keeps the real one, apart
 *   (`device-models.worker.ts`).
 * - `ownWebgpuWasm`: the WebGPU build's WebAssembly - fetched through `assetsOnlyFetch` from the
 *   app's own `/assets/` (gzipped: the file is over 25 MiB) - is handed to the runtime only when,
 *   unpacked, it is EXACTLY the pinned build's (`WEBGPU_WASM`: size and SHA-256).
 */

const notHere = () => new Response(null, { status: 404, statusText: 'Not Found' })

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

const headerOf = (input: RequestInfo | URL, init: RequestInit | undefined, name: string) => {
  const fromInit = init?.headers ? new Headers(init.headers).get(name) : null
  if (fromInit !== null) return fromInit
  return typeof input === 'object' && 'headers' in input ? input.headers.get(name) : null
}

/** The catalogue file an address names - at its pinned revision, or at `main` (the probe). */
export const catalogueFileOf = (
  url: string,
  models: readonly DeviceModel[] = Object.values(DEVICE_MODELS),
): { model: DeviceModel; path: string } | undefined => {
  for (const model of models)
    for (const f of model.files) {
      if (url === modelFileUrl(model, f.path)) return { model, path: f.path }
      if (url === `${MODEL_HOST}/${model.repo}/resolve/main/${f.path}`)
        return { model, path: f.path }
    }
  return undefined
}

/** `env.fetch`: the runtime's requests for model files, answered from the cache or not at all. */
export const runtimeFetch =
  (cache: { match(url: string): Promise<Response | undefined> }) =>
  async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (
      init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
    ).toUpperCase()
    if (method !== 'GET') return notHere()
    const file = catalogueFileOf(urlOf(input))
    if (!file || headerOf(input, init, 'range') !== 'bytes=0-0') return notHere()
    const kept = await cache.match(modelFileUrl(file.model, file.path))
    if (!kept) return notHere()
    const size = file.model.files.find((f) => f.path === file.path)?.bytes ?? 0
    // What a server gives for that range: the first byte and the whole size.
    const first = new Uint8Array(await kept.arrayBuffer()).subarray(0, 1)
    return new Response(first, {
      status: 206,
      headers: {
        'content-range': `bytes 0-0/${size}`,
        'content-length': String(first.byteLength),
        'content-type': kept.headers.get('content-type') ?? 'application/octet-stream',
      },
    })
  }

/**
 * The worker's global `fetch` while the runtime runs: a GET of a file under `assets` (the
 * directory the worker itself is served from, `/app/assets/`) on the worker's own origin goes
 * through `inner`; anything else is answered 404 without a request.
 */
export const assetsOnlyFetch =
  (inner: typeof fetch, assets: string): typeof fetch =>
  async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = urlOf(input)
    let u: URL
    try {
      u = new URL(raw, assets)
    } catch {
      return notHere()
    }
    const base = new URL(assets)
    const method = (
      init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
    ).toUpperCase()
    if (
      method !== 'GET' ||
      u.origin !== base.origin ||
      !u.pathname.startsWith(base.pathname) ||
      u.pathname.includes('/../') ||
      u.search ||
      u.username ||
      u.password
    )
      return notHere()
    return inner(u.href, init)
  }

/** The WebGPU WebAssembly the app serves was not the pinned build's: nothing is loaded. */
export class RuntimeFileRefused extends Error {
  readonly reason: 'status' | 'size' | 'hash' | 'device'
  constructor(reason: RuntimeFileRefused['reason']) {
    super(`runtime file refused: ${reason}`)
    this.name = 'RuntimeFileRefused'
    this.reason = reason
  }
}

/** gzip's first two bytes. */
const gzipped = (b: Uint8Array) => b.byteLength >= 2 && b[0] === 0x1f && b[1] === 0x8b

/**
 * The WebGPU build's WebAssembly from the app's answer (`/assets/…asyncify….wasm.gz`): unpacked when
 * it is gzip (a server that sent it with `content-encoding: gzip` gave it unpacked already), then
 * counted - refused the moment it passes the pinned size - and hashed; only EXACTLY the pinned
 * bytes with the pinned SHA-256 come back. Anything else throws, and nothing is loaded.
 */
export const ownWebgpuWasm = async (
  res: Response,
  expected: { bytes: number; sha256: string } = WEBGPU_WASM,
): Promise<Uint8Array> => {
  if (res.status !== 200 || !res.body) throw new RuntimeFileRefused('status')
  const packed = new Uint8Array(await res.arrayBuffer())
  const stream = gzipped(packed)
    ? new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    : new Blob([packed as BlobPart]).stream()
  const reader = stream.getReader()
  const out = new Uint8Array(expected.bytes)
  const hash = new Sha256()
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (got + value.byteLength > expected.bytes) {
      await reader.cancel().catch(() => undefined)
      throw new RuntimeFileRefused('size')
    }
    out.set(value, got)
    hash.update(value)
    got += value.byteLength
  }
  if (got !== expected.bytes) throw new RuntimeFileRefused('size')
  if (hash.hex() !== expected.sha256) throw new RuntimeFileRefused('hash')
  return out
}

/**
 * Where each part of a model runs, as the runtime is given it: its entry's `device`, or one per
 * part (`sessions`). A part may run only on the device of the model's own worker or on the CPU of
 * that worker's runtime (onnxruntime-web's WebGPU build carries its WebAssembly backend too) -
 * a part named for any other device refuses the model before anything loads.
 */
export const sessionDevices = (
  m: Pick<DeviceModel, 'device' | 'sessions'>,
): DeviceModel['device'] | Record<string, DeviceModel['device']> => {
  if (!m.sessions) return m.device
  const out: Record<string, DeviceModel['device']> = {}
  for (const [part, d] of Object.entries(m.sessions)) {
    if (d !== m.device && d !== 'wasm') throw new RuntimeFileRefused('device')
    out[part] = d
  }
  return out
}
