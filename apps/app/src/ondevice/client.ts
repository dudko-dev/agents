import { useEffect, useSyncExternalStore } from 'react'
import { STORAGE } from '../storage.ts'
import type { DownloadConsent } from './download.ts'
import { DEVICE_MODEL_IDS, modelBytes, modelCacheKeys, type DeviceModelId } from './models.ts'
import { readResponse, type DeviceFailure, type DeviceRequest } from './protocol.ts'

/**
 * The page's side of the on-device models: whether each is on this device (read from the cache -
 * no request), the download the person asked for (with its progress and Stop), "Delete the
 * downloaded model", and the calls that run a model - all through ONE lazily started worker
 * (`ondevice.worker.ts`): nothing starts it until a download is confirmed or a model that is
 * here is used.
 */

export type DeviceModelState =
  /** Not read yet. */
  | 'unknown'
  /** Not on this device (or not whole). */
  | 'missing'
  | 'downloading'
  /** Every file is here: it works offline. */
  | 'ready'
  /** The download failed (`failure`), or the person stopped it (`stopped`). */
  | 'failed'
  | 'stopped'

export interface DeviceModelStatus {
  state: DeviceModelState
  loaded: number
  total: number
  failure?: DeviceFailure
}

export class DeviceModelError extends Error {
  readonly kind: DeviceFailure
  constructor(kind: DeviceFailure) {
    super(`on-device model: ${kind}`)
    this.name = 'DeviceModelError'
    this.kind = kind
  }
}

const initial = (id: DeviceModelId): DeviceModelStatus => ({
  state: 'unknown',
  loaded: 0,
  total: modelBytes(id),
})

const statuses = new Map<DeviceModelId, DeviceModelStatus>(
  DEVICE_MODEL_IDS.map((id) => [id, initial(id)]),
)
const listeners = new Set<() => void>()
const set = (id: DeviceModelId, next: DeviceModelStatus) => {
  statuses.set(id, next)
  for (const l of [...listeners]) l()
}

let worker: Worker | undefined
let nextRid = 1
const pending = new Map<
  number,
  {
    resolve: (m: { vectors?: number[][]; text?: string }) => void
    reject: (e: Error) => void
    progress?: (loaded: number, total: number) => void
  }
>()

const startWorker = (): Worker => {
  if (worker) return worker
  const w = new Worker(new URL('./ondevice.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (event) => {
    const m = readResponse(event.data)
    if (!m) return
    const p = pending.get(m.rid)
    if (!p) return
    if (m.op === 'progress') return p.progress?.(m.loaded, m.total)
    pending.delete(m.rid)
    if (m.op === 'ok') p.resolve(m)
    else p.reject(new DeviceModelError(m.kind))
  }
  w.onerror = () => {
    // The worker could not start or died (memory): every call fails, the next one starts it again.
    for (const p of pending.values()) p.reject(new DeviceModelError('failed'))
    pending.clear()
    w.terminate()
    if (worker === w) worker = undefined
  }
  worker = w
  return w
}

type Body = DeviceRequest extends infer R
  ? R extends { rid: number }
    ? Omit<R, 'rid'>
    : never
  : never

const call = (
  body: Body,
  options: {
    progress?: (loaded: number, total: number) => void
    onRid?: (rid: number) => void
  } = {},
  transfer: Transferable[] = [],
): Promise<{ vectors?: number[][]; text?: string }> =>
  new Promise((resolve, reject) => {
    const rid = nextRid++
    pending.set(rid, { resolve, reject, progress: options.progress })
    options.onRid?.(rid)
    startWorker().postMessage({ ...body, rid }, transfer)
  })

const openCache = () => caches.open(STORAGE.deviceModels)

/** Read whether a model is here, from the cache (no request, no worker). */
export const checkDeviceModel = async (id: DeviceModelId): Promise<DeviceModelState> => {
  const now = statuses.get(id) ?? initial(id)
  if (now.state === 'downloading') return now.state
  let kept = false
  try {
    // Reading makes nothing: no cache until a download puts a file in it.
    if (await caches.has(STORAGE.deviceModels)) {
      const cache = await openCache()
      kept = (await Promise.all(modelCacheKeys(id).map((u) => cache.match(u)))).every(Boolean)
    }
  } catch {
    kept = false
  }
  const after = statuses.get(id) ?? initial(id)
  if (after.state === 'downloading') return after.state
  const state: DeviceModelState = kept
    ? 'ready'
    : after.state === 'failed' || after.state === 'stopped'
      ? after.state
      : 'missing'
  if (state !== after.state) set(id, { ...after, state, ...(kept ? { loaded: after.total } : {}) })
  return state
}

const downloadsInFlight = new Map<DeviceModelId, number>()

/**
 * Download a model: ONLY from the consent's confirm button, with the size the person was shown
 * (the worker refuses anything else before a request - `download.ts`).
 */
export const downloadDeviceModel = async (consent: DownloadConsent): Promise<void> => {
  const id = consent.model
  if (downloadsInFlight.has(id)) return
  set(id, { state: 'downloading', loaded: 0, total: modelBytes(id) })
  try {
    await call(
      { op: 'download', model: id, consent: { model: consent.model, bytes: consent.bytes } },
      {
        onRid: (rid) => downloadsInFlight.set(id, rid),
        progress: (loaded, total) => set(id, { state: 'downloading', loaded, total }),
      },
    )
    set(id, { state: 'ready', loaded: modelBytes(id), total: modelBytes(id) })
  } catch (err) {
    const kind = err instanceof DeviceModelError ? err.kind : 'failed'
    const was = statuses.get(id) ?? initial(id)
    set(id, {
      state: kind === 'aborted' ? 'stopped' : 'failed',
      loaded: was.loaded,
      total: was.total,
      ...(kind === 'aborted' ? {} : { failure: kind }),
    })
  } finally {
    downloadsInFlight.delete(id)
  }
}

/** Stop a download: the files that arrived whole stay, the one arriving is dropped. */
export const stopDeviceDownload = (id: DeviceModelId): void => {
  const rid = downloadsInFlight.get(id)
  if (rid !== undefined && worker) void call({ op: 'abort', target: rid }).catch(() => undefined)
}

/** "Delete the downloaded model": its files out of the cache (and out of the worker's memory). */
export const deleteDeviceModel = async (id: DeviceModelId): Promise<void> => {
  stopDeviceDownload(id)
  if (worker) await call({ op: 'unload', model: id }).catch(() => undefined)
  try {
    if (await caches.has(STORAGE.deviceModels)) {
      const cache = await openCache()
      for (const url of modelCacheKeys(id)) await cache.delete(url)
    }
  } catch {
    /* no Cache API here */
  }
  set(id, { state: 'missing', loaded: 0, total: modelBytes(id) })
}

const rejectOnAbort = <T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> =>
  !signal
    ? promise
    : new Promise<T>((resolve, reject) => {
        if (signal.aborted)
          return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
      })

/** Vectors of texts by an on-device embedding model (here, in its worker). */
export const embedOnDevice = async (
  id: DeviceModelId,
  texts: string[],
  purpose: 'document' | 'query',
  signal?: AbortSignal,
): Promise<number[][]> => {
  const r = await rejectOnAbort(call({ op: 'embed', model: id, texts, purpose }), signal)
  return r.vectors ?? []
}

/** Text of 16 kHz mono samples by an on-device Whisper model (here, in its worker). */
export const transcribeOnDevice = async (
  id: DeviceModelId,
  samples: Float32Array,
  language: string | undefined,
  signal?: AbortSignal,
): Promise<string> => {
  const r = await rejectOnAbort(
    call({ op: 'transcribe', model: id, samples, ...(language ? { language } : {}) }, {}, [
      samples.buffer,
    ]),
    signal,
  )
  return r.text ?? ''
}

export const deviceModelStatus = (id: DeviceModelId): DeviceModelStatus =>
  statuses.get(id) ?? initial(id)

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

// Another tab may have downloaded or deleted a model: read again when this one comes back.
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    for (const [id, s] of statuses) if (s.state !== 'unknown') void checkDeviceModel(id)
  })

/** A model's status for React; the first read checks the cache. */
export const useDeviceModel = (id: DeviceModelId): DeviceModelStatus => {
  const status = useSyncExternalStore(
    subscribe,
    () => deviceModelStatus(id),
    () => deviceModelStatus(id),
  )
  const unknown = status.state === 'unknown'
  useEffect(() => {
    if (unknown) void checkDeviceModel(id)
  }, [id, unknown])
  return status
}

/** For the tests: as at load. */
export const resetDeviceModelsForTests = (): void => {
  for (const id of DEVICE_MODEL_IDS) statuses.set(id, initial(id))
  worker?.terminate()
  worker = undefined
  pending.clear()
  downloadsInFlight.clear()
}
