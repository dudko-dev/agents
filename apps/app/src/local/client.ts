import { STORAGE } from '../storage.ts'
import type { FromWorker, LoadFailure, ToWorker } from './protocol.ts'

/**
 * The page's side of the local model's worker: ONE worker for the page, started at the first
 * download or the first call - never at load (its chunk is WebLLM's 6 MB). A Stop of a download
 * ends the worker (`terminate`): WebLLM keeps the files it had stored, so downloading again
 * fetches only the rest.
 */

export class LocalModelError extends Error {
  readonly failure: LoadFailure
  constructor(failure: LoadFailure, message: string) {
    super(message)
    this.failure = failure
    this.name = 'LocalModelError'
  }
}

type Listener = (m: FromWorker) => void

let worker: Worker | undefined
const listeners = new Map<number, Listener>()
let next = 1

const start = (): Worker => {
  if (worker) return worker
  const w = new Worker(new URL('./local.worker.ts', import.meta.url), {
    type: 'module',
    name: 'local-model',
  })
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    if (m && typeof m === 'object' && 'id' in m) listeners.get(m.id)?.(m)
  }
  w.onerror = () => {
    for (const [id, l] of listeners)
      l({ t: 'error', id, message: 'the worker stopped', failure: 'other' })
  }
  const init: ToWorker = { t: 'init', prefix: STORAGE.localModels }
  w.postMessage(init)
  worker = w
  return w
}

/** Whether the worker runs on this page (the tests read it: nobody who never used it starts it). */
export const workerStarted = (): boolean => worker !== undefined

/** End the worker: a download in flight stops, the GPU's memory is freed. */
export const stopWorker = (): void => {
  const w = worker
  worker = undefined
  w?.terminate()
  for (const [id, l] of [...listeners]) l({ t: 'error', id, message: 'stopped', failure: 'other' })
  listeners.clear()
}

/** Send a request and hear its answers until `done` returns true. */
export const request = (
  message: (id: number) => ToWorker,
  onMessage: (m: FromWorker, done: () => void) => void,
): { id: number; cancel: () => void } => {
  const id = next++
  const done = () => listeners.delete(id)
  listeners.set(id, (m) => onMessage(m, done))
  start().postMessage(message(id))
  return {
    id,
    cancel: () => {
      done()
      worker?.postMessage({ t: 'abort', id } satisfies ToWorker)
    },
  }
}

/**
 * Download a model the person agreed to (Settings' consent) and load it: progress 0..1 as WebLLM
 * reports it. Rejects with a `LocalModelError`.
 */
export const downloadModel = (
  modelId: string,
  onProgress: (progress: number) => void,
): Promise<void> =>
  new Promise((resolve, reject) => {
    request(
      (id) => ({ t: 'load', id, modelId, download: true }),
      (m, done) => {
        if (m.t === 'progress') onProgress(Math.max(0, Math.min(1, m.progress)))
        else if (m.t === 'loaded') {
          done()
          resolve()
        } else if (m.t === 'error') {
          done()
          reject(new LocalModelError(m.failure, m.message))
        }
      },
    )
  })
