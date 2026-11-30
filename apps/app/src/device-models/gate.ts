import { DEVICE_MODELS, MODEL_HOST, modelFileUrl, type DeviceModel } from './models.ts'

/**
 * What the on-device worker's RUNTIME (transformers.js and onnxruntime-web) may fetch - nothing
 * from the network but the app's own files. Two gates, both pure, both tested
 * (`tests/device-models.test.ts`, each with a mutation check):
 *
 * - `runtimeFetch` is `env.fetch`, every request transformers.js makes for a model file (it reads
 *   the cache by itself first). It never reaches the network - it has no network to reach: it
 *   answers from the model cache ONLY the one probe the runtime makes (`Range: bytes=0-0` on a
 *   catalogue file - transformers.js 4.3.2 asks it of `tokenizer_config.json` at `main` whatever
 *   revision it is given), and 404 to anything else.
 * - `assetsOnlyFetch` takes the place of the worker's global `fetch` BEFORE the runtime is
 *   imported, so whatever it calls by itself - onnxruntime-web's WebAssembly, transformers.js's
 *   `fetch` bound at import (its Hugging Face hash lookup, its default `env.fetch`) - can reach
 *   the app's own `/assets/` and nothing else. The download keeps the real one, apart
 *   (`device-models.worker.ts`).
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
