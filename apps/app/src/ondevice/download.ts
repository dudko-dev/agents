import {
  DEVICE_MODELS,
  MODEL_HOST,
  isDeviceModelId,
  modelBytes,
  modelCacheKey,
  modelFileUrl,
  type DeviceModelId,
} from './models.ts'

/**
 * The ONE place a model's files are downloaded (in the on-device worker), and its guards:
 *
 * - **Nothing without the person's yes.** `downloadModel` needs a `DownloadConsent` naming the
 *   model AND the bytes Settings showed (`modelBytes`): without it - or for another size - it
 *   throws before any request. The page sends one only from the confirm button of the consent
 *   (`ui/settings/DeviceModel.tsx`).
 * - **Only the model's own files.** Each request is one of the catalogue's addresses
 *   (`modelFileUrl`: Hugging Face, the pinned commit, a listed path) - `isModelFileUrl` - and the
 *   answer must have come from Hugging Face or its CDN (`*.hf.co`) over https after the redirects
 *   (`landedOnHub`). No cookie, no referrer.
 * - **No more than listed.** A file over its listed size (or over the size its own header gave) is
 *   refused while it arrives; a short one too. Nothing is kept of a file that did not arrive whole:
 *   it is put in the cache only once it did, so Stop (the signal) leaves only whole files - under
 *   `modelCacheKey`, the address the runtime reads it at.
 */

export interface DownloadConsent {
  model: DeviceModelId
  /** The size the person was shown - it must be the model's. */
  bytes: number
}

export class DownloadRefused extends Error {
  readonly reason: 'consent' | 'address' | 'landed' | 'status' | 'size'
  constructor(reason: DownloadRefused['reason']) {
    super(`model download refused: ${reason}`)
    this.name = 'DownloadRefused'
    this.reason = reason
  }
}

/** Whether a consent is the person's yes to exactly this model at the size shown. */
export const consentHolds = (id: DeviceModelId, consent: DownloadConsent | undefined): boolean =>
  !!consent &&
  isDeviceModelId(consent.model) &&
  consent.model === id &&
  consent.bytes === modelBytes(id)

/** Whether an address is one of a model's files, exactly as the catalogue makes it. */
export const isModelFileUrl = (id: DeviceModelId, url: string): boolean =>
  DEVICE_MODELS[id].files.some((f) => modelFileUrl(id, f.path) === url)

/** Whether an answer came from Hugging Face itself or its CDN (`*.hf.co`), over https. */
export const landedOnHub = (url: string): boolean => {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const host = u.hostname.toLowerCase()
  return host === new URL(MODEL_HOST).hostname || host === 'hf.co' || host.endsWith('.hf.co')
}

/** What the download needs of the Cache API (the cache named `STORAGE.deviceModels`). */
export interface ModelCache {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
}

export interface DownloadDeps {
  consent: DownloadConsent | undefined
  fetch: (url: string, init: RequestInit) => Promise<Response>
  cache: ModelCache
  signal: AbortSignal
  /** Bytes so far and in all (files already kept count as done). */
  onProgress?: (loaded: number, total: number) => void
}

const aborted = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError')

/** Download every file of a model not kept yet, into the cache. Throws on any refusal. */
export const downloadModel = async (id: DeviceModelId, deps: DownloadDeps): Promise<void> => {
  // The gate: the person's yes to this model at this size, before any request.
  if (!consentHolds(id, deps.consent)) throw new DownloadRefused('consent')
  const model = DEVICE_MODELS[id]
  const total = modelBytes(id)
  let done = 0
  const todo: { url: string; key: string; bytes: number }[] = []
  for (const f of model.files) {
    const key = modelCacheKey(id, f.path)
    if (await deps.cache.match(key)) done += f.bytes
    else todo.push({ url: modelFileUrl(id, f.path), key, bytes: f.bytes })
  }
  deps.onProgress?.(done, total)
  for (const file of todo) {
    if (deps.signal.aborted) throw aborted(deps.signal)
    if (!isModelFileUrl(id, file.url)) throw new DownloadRefused('address')
    const res = await deps.fetch(file.url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'follow',
      cache: 'no-store',
      signal: deps.signal,
    })
    if (!landedOnHub(res.url || file.url)) throw new DownloadRefused('landed')
    if (res.status !== 200 || !res.body) throw new DownloadRefused('status')
    const header = Number(res.headers.get('content-length'))
    const said = Number.isFinite(header) && header > 0 ? header : undefined
    if (said !== undefined && said > file.bytes) throw new DownloadRefused('size')
    const limit = said ?? file.bytes
    const reader = res.body.getReader()
    const parts: Uint8Array[] = []
    let got = 0
    try {
      for (;;) {
        const { done: end, value } = await reader.read()
        if (end) break
        got += value.byteLength
        if (got > limit) throw new DownloadRefused('size')
        parts.push(value)
        deps.onProgress?.(done + got, total)
      }
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      throw deps.signal.aborted ? aborted(deps.signal) : err
    }
    if (deps.signal.aborted) throw aborted(deps.signal)
    if (got === 0 || (said !== undefined && got !== said)) throw new DownloadRefused('size')
    await deps.cache.put(
      file.key,
      new Response(new Blob(parts as BlobPart[]), {
        status: 200,
        headers: {
          'content-type': res.headers.get('content-type') ?? 'application/octet-stream',
          'content-length': String(got),
        },
      }),
    )
    done += file.bytes
    deps.onProgress?.(done, total)
  }
}

/** Whether every file of a model is kept (no request: the cache only). */
export const modelKept = async (id: DeviceModelId, cache: ModelCache): Promise<boolean> => {
  for (const f of DEVICE_MODELS[id].files)
    if (!(await cache.match(modelCacheKey(id, f.path)))) return false
  return true
}
