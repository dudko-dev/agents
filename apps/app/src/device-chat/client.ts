import { host } from '#app-host'
import { holdReload } from '../state/reload-safety.ts'
import { STORAGE } from '../storage.ts'
import { markDownloaded, pageCaches } from './cache.ts'
import { syncChatRuntimeOffline } from './offline.ts'
import type { FromWorker, LoadFailure, ToWorker } from './protocol.ts'

/**
 * The page's side of the on-device model's worker: ONE worker for the page, started at the first
 * download or the first call - never at load (its chunk is WebLLM's 6 MB). A Stop of a download
 * ends the worker (`terminate`): WebLLM keeps the files it had stored, so downloading again
 * fetches only the rest. Everything the page waits for settles: an answer, an error, a Stop, the
 * worker failing - never a promise left pending.
 */

export class DeviceModelError extends Error {
  readonly failure: LoadFailure
  constructor(failure: LoadFailure, message: string) {
    super(message)
    this.failure = failure
    this.name = failure === 'stopped' ? 'AbortError' : 'DeviceModelError'
  }
}

type Listener = (m: FromWorker) => void

let worker: Worker | undefined
const listeners = new Map<number, Listener>()
/** The requests that are a model's call (an answer being written), still waiting. */
const calls = new Set<number>()
let next = 1

/** Every request still waiting gets its end (`stopped`, or the worker's failure). */
const failAll = (message: string, failure: LoadFailure) => {
  for (const [id, l] of [...listeners]) l({ t: 'error', id, message, failure })
  listeners.clear()
  calls.clear()
}

const start = (): Worker => {
  if (worker) return worker
  // Named by the host (`src/host/web.ts`): a host without "Chat on this device" has no worker.
  const make = host.deviceChat?.worker
  if (!make) throw new Error('Chat on this device is not part of this build')
  const w = make()
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    if (m && typeof m === 'object' && 'id' in m) listeners.get(m.id)?.(m)
  }
  // The worker's script failed (its chunk did not load, or it threw): it answers nothing more.
  w.onerror = () => {
    if (worker === w) worker = undefined
    w.terminate()
    failAll('the worker stopped', 'other')
  }
  const init: ToWorker = { t: 'init', prefix: STORAGE.deviceChatModels }
  w.postMessage(init)
  worker = w
  return w
}

/** Whether the worker runs on this page (the tests read it: nobody who never used it starts it). */
export const workerStarted = (): boolean => worker !== undefined

/** How many calls of the model wait for the worker: what ending it would cut. */
export const workerCalls = (): number => calls.size

/** End the worker: a download in flight stops, the GPU's memory is freed, every wait ends. */
export const stopWorker = (): void => {
  const w = worker
  worker = undefined
  w?.terminate()
  failAll('stopped', 'stopped')
}

/** Send a request and hear its answers until `done` returns true. */
export const request = (
  message: (id: number) => ToWorker,
  onMessage: (m: FromWorker, done: () => void) => void,
): { id: number; cancel: () => void } => {
  const id = next++
  const done = () => {
    calls.delete(id)
    return listeners.delete(id)
  }
  listeners.set(id, (m) => onMessage(m, done))
  const sent = message(id)
  start().postMessage(sent)
  if (sent.t === 'call') calls.add(id)
  return {
    id,
    cancel: () => {
      done()
      worker?.postMessage({ t: 'abort', id } satisfies ToWorker)
    },
  }
}

/**
 * Download a model the person agreed to (the consent dialog) and load it with the window chosen
 * for this device: progress 0..1 as WebLLM reports it; once it is loaded, the app's record that
 * THIS model is on the device, with that window (`markDownloaded`). Rejects with a `DeviceModelError` - `stopped` when Stop ended it.
 */
export const downloadModel = (
  modelId: string,
  onProgress: (progress: number) => void,
  /** The window chosen for this device (`windowFor`): loaded with it, and recorded. */
  window?: number,
): Promise<void> => {
  // A reload would end it (`state/reload-safety.ts`).
  const release = holdReload(() => true)
  return new Promise<void>((resolve, reject) => {
    request(
      (id) => ({ t: 'load', id, modelId, download: true, ...(window ? { window } : {}) }),
      (m, done) => {
        if (m.t === 'progress') onProgress(Math.max(0, Math.min(1, m.progress)))
        else if (m.t === 'loaded') {
          done()
          // Recorded, then the chat's worker kept for offline use, in this version and every
          // later one while a model is here (`offline.ts`) - not waited for.
          markDownloaded(pageCaches(), modelId, window).then(() => {
            void syncChatRuntimeOffline()
            resolve()
          }, reject)
        } else if (m.t === 'error') {
          done()
          reject(new DeviceModelError(m.failure, m.message))
        }
      },
    )
  }).finally(release)
}
