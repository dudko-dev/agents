/**
 * What the page and the on-device model's worker (`device-chat.worker.ts`) say to each other. The worker
 * holds WebLLM and the GPU; the page holds a thin AI SDK model (`model.ts`) that forwards each
 * call - so WebLLM's 6 MB load in the worker only, and only once a person uses an on-device model.
 */

/** The page to the worker. */
export type ToWorker =
  /** First: the Cache Storage prefix the worker names WebLLM's caches under (`STORAGE.deviceChatModels`). */
  | { t: 'init'; prefix: string }
  /**
   * Load a model. `download`: the person agreed to download it (the consent in Settings) - the
   * worker's fetch gate opens for that model's files until the load ends. Without it nothing may
   * be fetched: a model that is not all on the device fails with `missing`.
   */
  | {
      t: 'load'
      id: number
      modelId: string
      download: boolean
      /** The window to load it with (`windowFor`; the worker allows only the catalogue's steps). */
      window?: number
    }
  /** A model call: `doStream` / `doGenerate` with the AI SDK's options (no abort signal). */
  | {
      t: 'call'
      id: number
      kind: 'stream' | 'generate'
      modelId: string
      options: unknown
      /** The window the model is loaded with for it (as `load`'s). */
      window?: number
    }
  | { t: 'abort'; id: number }
  /** Free the GPU's memory. */
  | { t: 'unload' }

/** Why a load failed, as the UI says it. */
export type LoadFailure = 'missing' | 'gpu' | 'network' | 'stopped' | 'other'

/** The worker to the page. */
export type FromWorker =
  | { t: 'progress'; id: number; progress: number; text: string }
  | { t: 'loaded'; id: number }
  | { t: 'part'; id: number; part: unknown }
  | { t: 'result'; id: number; result: unknown }
  | { t: 'end'; id: number }
  | { t: 'error'; id: number; message: string; failure: LoadFailure }
