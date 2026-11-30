/// <reference lib="webworker" />
import { webLLM } from '@browser-ai/web-llm'
import { prebuiltAppConfig } from '@mlc-ai/web-llm'
import { WEBLLM_MODELS } from './catalogue-data.ts'
import { LocalGateError, guardFetch, namespacedCaches } from './gate.ts'
import type { FromWorker, LoadFailure, ToWorker } from './protocol.ts'

/**
 * The local model's worker: WebLLM (`@mlc-ai/web-llm`, through `@browser-ai/web-llm`'s AI SDK
 * model) on WebGPU, in this thread. A same-origin module worker, started by `client.ts` only when
 * a person downloads or uses a model. The page calls it through `model.ts`.
 *
 * Its two guards (`gate.ts`), set before anything else: its `fetch` is closed until the page says
 * the person agreed to a download, and then open to that model's files only; its `caches` are the
 * app's own names. WebLLM fetches the model library as bytes and instantiates it as WebAssembly
 * (`'wasm-unsafe-eval'`) - no script is loaded from anywhere.
 */

declare const self: DedicatedWorkerGlobalScope

const { fetch: guarded, gate } = guardFetch(self.fetch.bind(self))
self.fetch = guarded
const realCaches = self.caches
let named = false

type Model = ReturnType<typeof webLLM>
let current: { modelId: string; model: Model } | undefined
const calls = new Map<number, AbortController>()

const post = (m: FromWorker) => self.postMessage(m)

const failureOf = (err: unknown): LoadFailure => {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err)
  if (err instanceof LocalGateError || /nothing may be downloaded/.test(text)) return 'missing'
  if (/webgpu|gpu|adapter|shader-f16|device/i.test(text)) return 'gpu'
  if (/fetch|network|status|load failed|\b[45]\d\d\b|model file/i.test(text)) return 'network'
  return 'other'
}

/** Qwen3 thinks aloud by default: off - the window is small, and the agent plans already. */
const callOptions = (modelId: string, options: Record<string, unknown>, signal: AbortSignal) => ({
  ...options,
  abortSignal: signal,
  ...(/^Qwen3-/.test(modelId)
    ? { providerOptions: { 'web-llm': { extra_body: { enable_thinking: false } } } }
    : {}),
})

const unload = async () => {
  const engine = (current?.model as { engine?: { unload?: () => Promise<void> } } | undefined)
    ?.engine
  current = undefined
  try {
    await engine?.unload?.()
  } catch {
    /* best effort */
  }
}

const load = async (id: number, modelId: string, download: boolean) => {
  const record = WEBLLM_MODELS.find((r) => r.id === modelId)
  if (!record) throw new Error('not a model of the catalogue')
  if (current?.modelId === modelId) return
  await unload()
  if (download) gate.allow(record)
  try {
    const model = webLLM(
      modelId as Parameters<typeof webLLM>[0],
      {
        engineConfig: { appConfig: prebuiltAppConfig, logLevel: 'SILENT' },
        initProgressCallback: (r: { progress: number; text: string }) =>
          post({ t: 'progress', id, progress: r.progress, text: r.text }),
      } as Parameters<typeof webLLM>[1],
    )
    await model.createSessionWithProgress()
    current = { modelId, model }
  } finally {
    gate.close()
  }
}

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
  if (m.t === 'unload') return void unload()
  // Nothing runs before the caches are the app's own.
  if (!named) return post({ t: 'error', id: m.id, message: 'not ready', failure: 'other' })
  if (m.t === 'load') {
    try {
      await load(m.id, m.modelId, m.download === true)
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
      await load(m.id, m.modelId, false)
      const model = current!.model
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
      } else {
        const { stream } = await model.doStream(options as Parameters<Model['doStream']>[0])
        const reader = stream.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          post({ t: 'part', id: m.id, part: serialError(value as Record<string, unknown>) })
        }
        post({ t: 'end', id: m.id })
      }
    } catch (err) {
      post({ t: 'error', id: m.id, message: String(err), failure: failureOf(err) })
    } finally {
      calls.delete(m.id)
    }
  }
}
