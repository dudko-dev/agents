/// <reference lib="webworker" />
import { webLLM } from '@browser-ai/web-llm'
import { prebuiltAppConfig } from '@mlc-ai/web-llm'
import { THINKS_BY_DEFAULT, allowedWindow, appConfigFor, recordOf } from './catalogue.ts'
import { DOWNLOAD_IDLE_MS, createEngineSlot } from './engine.ts'
import { DownloadGateError, guardFetch, namespacedCaches } from './gate.ts'
import type { FromWorker, LoadFailure, ToWorker } from './protocol.ts'

/**
 * The on-device model's worker: WebLLM (`@mlc-ai/web-llm`, through `@browser-ai/web-llm`'s AI SDK
 * model) on WebGPU, in this thread. A same-origin module worker, started by `client.ts` only when
 * a person downloads or uses a model. The page calls it through `model.ts`.
 *
 * Its guards (`gate.ts`), set before anything else runs: its `fetch` is closed until the page says
 * the person agreed to a download, and then open to that model's files only; its `caches` are the
 * app's own names. WebLLM fetches the model library as bytes and instantiates it as WebAssembly
 * (`'wasm-unsafe-eval'`) - no script is loaded from anywhere. Its app config is the ONE record of
 * the shipped catalogue the page named (`appConfigFor`), with the Cache API as its store.
 *
 * One engine (`engine.ts`): loads and calls one after another, the model on the GPU kept for the
 * next stage, a downloaded model nobody chats with unloaded after a minute.
 */

declare const self: DedicatedWorkerGlobalScope

const { fetch: guarded, gate } = guardFetch(self.fetch.bind(self))
self.fetch = guarded
const realCaches = self.caches
let named = false

type Model = ReturnType<typeof webLLM>
const calls = new Map<number, AbortController>()

const post = (m: FromWorker) => self.postMessage(m)

const failureOf = (err: unknown): LoadFailure => {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err)
  if (err instanceof Error && err.name === 'AbortError') return 'stopped'
  if (err instanceof DownloadGateError || /nothing may be downloaded/.test(text)) return 'missing'
  if (/webgpu|gpu|adapter|shader-f16|device/i.test(text)) return 'gpu'
  if (/fetch|network|status|load failed|\b[45]\d\d\b|model file/i.test(text)) return 'network'
  return 'other'
}

/** Thinking off for the models that think by default (`THINKS_BY_DEFAULT`). */

const callOptions = (modelId: string, options: Record<string, unknown>, signal: AbortSignal) => ({
  ...options,
  abortSignal: signal,
  ...(THINKS_BY_DEFAULT.test(modelId)
    ? { providerOptions: { 'web-llm': { extra_body: { enable_thinking: false } } } }
    : {}),
})

const engineOf = (model: Model) =>
  (model as unknown as { engine?: { unload?: () => Promise<void> } }).engine

/**
 * The engine's key for a model loaded with a window (`id@window`): the same model with another
 * window is another engine (its KV cache is sized at load). The window is the catalogue's allowed
 * one (`allowedWindow`) - a message names no other size.
 */
const keyOf = (modelId: string, window: unknown): string => {
  const record = recordOf(modelId)
  return record ? `${modelId}@${allowedWindow(record, window)}` : modelId
}
const parseKey = (key: string): { modelId: string; window: number | undefined } => {
  const at = key.lastIndexOf('@')
  return at < 0
    ? { modelId: key, window: undefined }
    : { modelId: key.slice(0, at), window: Number(key.slice(at + 1)) }
}

const slot = createEngineSlot<{ model: Model; unload: () => Promise<void> }>({
  recordOf: (key) => recordOf(parseKey(key).modelId),
  gate,
  idleMs: DOWNLOAD_IDLE_MS,
  create: async (key, onProgress) => {
    const { modelId, window } = parseKey(key)
    const model = webLLM(
      modelId as Parameters<typeof webLLM>[0],
      {
        engineConfig: {
          appConfig: appConfigFor(modelId, prebuiltAppConfig, window),
          logLevel: 'SILENT',
        },
        initProgressCallback: (r: { progress: number; text: string }) =>
          onProgress(r.progress, r.text),
      } as Parameters<typeof webLLM>[1],
    )
    await model.createSessionWithProgress()
    return { model, unload: async () => engineOf(model)?.unload?.() }
  },
})

const serialError = (part: Record<string, unknown>) =>
  part.type === 'error'
    ? {
        type: 'error',
        error: part.error instanceof Error ? part.error.message : String(part.error),
      }
    : part

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (!m || typeof m !== 'object') return
  if (m.t === 'init') {
    if (!named && typeof m.prefix === 'string' && m.prefix) {
      named = true
      Object.defineProperty(self, 'caches', {
        value: namespacedCaches(realCaches, m.prefix, guarded),
        configurable: true,
      })
    }
    return
  }
  if (m.t === 'abort') return calls.get(m.id)?.abort()
  if (m.t === 'unload') return void slot.unload()
  // Nothing runs before the caches are the app's own.
  if (!named) return post({ t: 'error', id: m.id, message: 'not ready', failure: 'other' })
  if (m.t === 'load') {
    try {
      await slot.load(keyOf(m.modelId, m.window), m.download === true, (progress, text) =>
        post({ t: 'progress', id: m.id, progress, text }),
      )
      post({ t: 'loaded', id: m.id })
    } catch (err) {
      post({ t: 'error', id: m.id, message: String(err), failure: failureOf(err) })
    }
    return
  }
  if (m.t === 'call') {
    const controller = new AbortController()
    calls.set(m.id, controller)
    try {
      await slot.use(keyOf(m.modelId, m.window), controller.signal, async ({ model }) => {
        const options = callOptions(
          m.modelId,
          (m.options ?? {}) as Record<string, unknown>,
          controller.signal,
        )
        if (m.kind === 'generate') {
          const r = await model.doGenerate(options as Parameters<Model['doGenerate']>[0])
          post({
            t: 'result',
            id: m.id,
            result: {
              content: r.content,
              finishReason: r.finishReason,
              usage: r.usage,
              warnings: r.warnings,
            },
          })
          return
        }
        const { stream } = await model.doStream(options as Parameters<Model['doStream']>[0])
        const reader = stream.getReader()
        for (;;) {
          if (controller.signal.aborted) {
            await reader.cancel().catch(() => undefined)
            break
          }
          const { done, value } = await reader.read()
          if (done) break
          post({ t: 'part', id: m.id, part: serialError(value as Record<string, unknown>) })
        }
        post({ t: 'end', id: m.id })
      })
    } catch (err) {
      post({ t: 'error', id: m.id, message: String(err), failure: failureOf(err) })
    } finally {
      calls.delete(m.id)
    }
  }
}
