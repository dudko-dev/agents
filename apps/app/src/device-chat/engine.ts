import type { CatalogueRecord } from './catalogue.ts'
import type { DownloadGate } from './gate.ts'

/**
 * The worker's ONE engine (`device-chat.worker.ts`), pure so that it is tested with a fake: which
 * model is on the GPU, and every load and every call one after another.
 *
 * - Serialized: a load, a download and a call each wait for the one before to end - two engines
 *   are never built at once (a GPU holds one model of gigabytes), a call never runs on a model
 *   another load is replacing, and the download gate (`gate.ts`) is never opened by one load while
 *   another runs.
 * - One engine for the stages: a call for the model on the GPU uses it as it is - the planner,
 *   the executor and the synthesizer on the same model load it once. Only another model id
 *   unloads it and builds the next.
 * - The gate opens only for a download, only while its engine is being built, and closes when
 *   that ends - whatever the end.
 * - After a download nobody chats with, the model leaves the GPU (`idleMs`): a download is not a
 *   reason to hold gigabytes of its memory. A call before that keeps it.
 * - A call cancelled while it waits never starts (`AbortError`).
 */

/** What the slot holds of a model: something it can unload. */
export interface Unloadable {
  unload?: () => Promise<void>
}

export interface EngineSlotOptions<M extends Unloadable> {
  /** A model of the catalogue by id (`recordOf`), or undefined: refused. */
  recordOf: (id: string) => Pick<CatalogueRecord, 'id' | 'repo' | 'lib'> | undefined
  /** Build and load the engine of a model: from the cache, or - with the gate open - the network. */
  create: (id: string, onProgress: (progress: number, text: string) => void) => Promise<M>
  gate: DownloadGate
  /** How long a downloaded model stays on the GPU with no call (ms). */
  idleMs: number
  timers?: {
    set: (fn: () => void, ms: number) => unknown
    clear: (handle: unknown) => void
  }
}

export const abortError = (): Error => {
  const e = new Error('The operation was aborted.')
  e.name = 'AbortError'
  return e
}

/** How long a downloaded model stays on the GPU when no chat follows (`EngineSlotOptions.idleMs`). */
export const DOWNLOAD_IDLE_MS = 60_000

export const createEngineSlot = <M extends Unloadable>(options: EngineSlotOptions<M>) => {
  const timers = options.timers ?? {
    set: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  }
  let current: { id: string; model: M } | undefined
  let chain: Promise<unknown> = Promise.resolve()
  let idle: unknown

  /** One after another: `fn` starts when everything queued before it has ended. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn)
    chain = run.catch(() => undefined)
    return run
  }

  const clearIdle = () => {
    if (idle !== undefined) timers.clear(idle)
    idle = undefined
  }

  const release = async () => {
    const model = current?.model
    current = undefined
    try {
      await model?.unload?.()
    } catch {
      /* best effort: the GPU's memory is the browser's to take back */
    }
  }

  const ensure = async (
    id: string,
    download: boolean,
    onProgress: (progress: number, text: string) => void,
  ): Promise<M> => {
    const record = options.recordOf(id)
    if (!record) throw new Error('not a model of the catalogue')
    if (current?.id === id) return current.model
    await release()
    if (download) options.gate.allow(record)
    try {
      const model = await options.create(id, onProgress)
      current = { id, model }
      return model
    } finally {
      options.gate.close()
    }
  }

  return {
    /** Load a model (`download`: the person agreed to fetch what is missing). */
    load: (id: string, download: boolean, onProgress: (progress: number, text: string) => void) =>
      serial(async () => {
        clearIdle()
        await ensure(id, download, onProgress)
        if (download) idle = timers.set(() => void serial(release), options.idleMs)
      }),
    /** Run `fn` on a model, loaded from the device only (the gate stays closed). */
    use: <T>(id: string, signal: AbortSignal, fn: (model: M) => Promise<T>): Promise<T> =>
      serial(async () => {
        if (signal.aborted) throw abortError()
        clearIdle()
        const model = await ensure(id, false, () => undefined)
        if (signal.aborted) throw abortError()
        return fn(model)
      }),
    /** Free the GPU's memory. */
    unload: () =>
      serial(async () => {
        clearIdle()
        await release()
      }),
    /** The model on the GPU now (the tests read it). */
    get loaded(): string | undefined {
      return current?.id
    },
  }
}
