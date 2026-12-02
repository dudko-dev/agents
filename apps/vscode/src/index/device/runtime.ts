// The model on this device as the code index's manager sees it (`DeviceModelHost`, `manager.ts`):
// its catalogue entry, whether its files are kept and checked, the download (only with the
// consent the manager makes after the person's yes - `download.ts` refuses anything else), and the
// embedder on a worker thread. No `vscode` here: `vscode-index.ts` gives the folder (the
// extension's global storage), the worker's and the runtime's files (the extension's own `dist/`)
// and the progress notification.
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Embedder } from '../code-index.ts'
import { E5_MODEL, type DeviceModel } from './catalog.ts'
import {
  downloadModel,
  modelDir,
  modelSizesHold,
  removeModel,
  verifyModel,
  type DownloadConsent,
  type FetchLike,
} from './download.ts'
import type { EmbedWorkerData } from './embed-worker.ts'
import { createDeviceEmbedder, type DeviceEmbedder, type WorkerLike } from './embedder.ts'

export interface DeviceModelHost {
  model: DeviceModel
  /**
   * Every file kept: by size (cheap, before a start - the worker hashes what it loads), or with
   * `full` by size AND hash. A file that does not hold is deleted.
   */
  verify(opts?: { full?: boolean }): Promise<boolean>
  /**
   * Download what is missing - only with the person's yes (`consent`). The host shows the
   * progress and a Stop; `false` when stopped (by the person, or `signal`).
   */
  download(consent: DownloadConsent, signal?: AbortSignal): Promise<boolean>
  /** Delete the model's files (every revision). */
  remove(): Promise<void>
  /** The embedder (its worker started at its first call). */
  embedder(id: string): Embedder & { dispose(): void }
}

export interface DeviceRuntimeOptions {
  /** Where models are kept (`<globalStorage>/device-models`). */
  root: string
  /** `dist/device/`: the worker and the runtime's `.mjs` / `.wasm`. */
  distDir: string
  fetch?: FetchLike
  /** Runs the download with a progress report and a Stop (`vscode.window.withProgress`). */
  withProgress: (
    title: string,
    work: (report: (loaded: number, total: number) => void, signal: AbortSignal) => Promise<void>,
  ) => Promise<void>
  model?: DeviceModel
  spawn?: (data: EmbedWorkerData) => WorkerLike
}

/** The worker bundle and the runtime's files in `dist/device/` (`scripts/build.mjs`). */
export const DEVICE_DIST_FILES = {
  worker: 'embed-worker.mjs',
  ortMjs: 'ort-wasm-simd-threaded.mjs',
  ortWasm: 'ort-wasm-simd-threaded.wasm',
} as const

export const createDeviceRuntime = (o: DeviceRuntimeOptions): DeviceModelHost => {
  const model = o.model ?? E5_MODEL
  const dir = () => modelDir(o.root, model)
  const pinned = (p: string) => {
    const f = model.files.find((x) => x.path === p)
    if (!f) throw new Error(`${model.id} has no ${p}`)
    return { path: path.join(dir(), ...p.split('/')), sha256: f.sha256 }
  }
  const data = (): EmbedWorkerData => ({
    tokenizer: pinned('tokenizer.json'),
    tokenizerConfig: pinned('tokenizer_config.json'),
    model: pinned('onnx/model_quantized.onnx'),
    ortMjs: path.join(o.distDir, DEVICE_DIST_FILES.ortMjs),
    ortWasm: path.join(o.distDir, DEVICE_DIST_FILES.ortWasm),
  })
  const spawn =
    o.spawn ??
    ((d: EmbedWorkerData): WorkerLike =>
      new Worker(path.join(o.distDir, DEVICE_DIST_FILES.worker), {
        workerData: d,
        // No environment of the host's (keys of other tools), no stdin.
        env: {},
        stdin: false,
      }) as unknown as WorkerLike)
  let inFlight: { done: Promise<boolean>; signal?: AbortSignal } | undefined
  const download = async (consent: DownloadConsent, signal?: AbortSignal): Promise<boolean> => {
    // One download at a time (never two writers). A second ask while one runs shares it - unless
    // that one was stopped (a rebuild stops the old one and asks again): then it waits for the old
    // one to settle and starts its own, never handed the stopped one's "no".
    while (inFlight) {
      if (!inFlight.signal?.aborted) return inFlight.done
      await inFlight.done.catch(() => undefined)
    }
    const mine: { done: Promise<boolean>; signal?: AbortSignal } = {
      done: run(consent, signal).finally(() => {
        if (inFlight === mine) inFlight = undefined
      }),
      ...(signal ? { signal } : {}),
    }
    inFlight = mine
    return mine.done
  }
  return {
    model,
    verify: (opts) => (opts?.full ? verifyModel(o.root, model) : modelSizesHold(o.root, model)),
    download,
    remove: async () => {
      while (inFlight) await inFlight.done.catch(() => undefined)
      await removeModel(o.root, model)
    },
    embedder: (id): DeviceEmbedder => createDeviceEmbedder({ id, spawn: () => spawn(data()) }),
  }
  async function run(consent: DownloadConsent, outer?: AbortSignal): Promise<boolean> {
    let stopped = false
    await o.withProgress(
      `Agent: downloading ${model.label} for the code index`,
      (report, shown) => {
        const signal = outer ? AbortSignal.any([outer, shown]) : shown
        return downloadModel(model, {
          root: o.root,
          consent,
          fetch: o.fetch ?? ((url, init) => fetch(url, init)),
          signal,
          onProgress: report,
        }).catch((err) => {
          if (signal.aborted) {
            stopped = true
            return
          }
          throw err
        })
      },
    )
    return !stopped
  }
}
