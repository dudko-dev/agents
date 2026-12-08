import type { LanguageModel } from 'ai'
import { DeviceModelError, request } from './client.ts'
import { allowedWindow, recordOf } from './catalogue.ts'
import { abortError } from './engine.ts'

/**
 * A downloaded on-device model as an AI SDK model (spec v4) for the core: every call is forwarded
 * to the worker (`client.ts`), which runs it on WebLLM. Its `provider` is `web-llm`, as
 * `@browser-ai/web-llm`'s own is, so the core treats it as the model on the device it is:
 * `contextWindowOf` reads its window from `config` - the window WebLLM loads it with (chosen for
 * this device: `windowFor`, recorded with the download; every call names it, and the worker loads
 * the model with it) - so compaction, tool search and the output caps follow the real one, and
 * `selectToolMode` gives the prompted tool protocol (the run is prompted anyway: the listing has
 * `tools: false`, `runFacts().prompted`). It reads no images (`supportedUrls` empty; the listing
 * says `vision: false`).
 *
 * A call ends, always: its answer, its error, or - when the core's signal aborts it (Stop, the
 * core's per-call time limit) - an `AbortError` at once, and the worker is told to stop it.
 */

type CallOptions = Record<string, unknown> & { abortSignal?: AbortSignal }

/** What a structured clone can carry of the AI SDK's call options: no signal, no functions. */
const portable = (options: CallOptions): Record<string, unknown> => {
  const { abortSignal: _signal, headers: _headers, ...rest } = options
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>
}

const failed = (m: { message: string; failure: DeviceModelError['failure'] }) =>
  new DeviceModelError(m.failure, m.message)

export const createDeviceModel = (modelId: string, chosen?: number): LanguageModel => {
  // The window chosen for this device (`windowOf`), as the worker allows it - the one it loads.
  const record = recordOf(modelId)
  const window = record ? allowedWindow(record, chosen) : 4096
  const model = {
    specificationVersion: 'v4' as const,
    provider: 'web-llm',
    modelId,
    supportedUrls: {},
    // The shape the core's `webLLMContextWindow` reads (the app config the model is loaded with).
    config: {
      options: {
        engineConfig: {
          appConfig: {
            model_list: [{ model_id: modelId, overrides: { context_window_size: window } }],
          },
        },
      },
    },
    doGenerate: (options: CallOptions) =>
      new Promise((resolve, reject) => {
        const signal = options.abortSignal
        if (signal?.aborted) return reject(abortError())
        const onAbort = () => {
          call.cancel()
          reject(abortError())
        }
        const call = request(
          (id) => ({
            t: 'call',
            id,
            kind: 'generate',
            modelId,
            window,
            options: portable(options),
          }),
          (m, done) => {
            if (m.t === 'result') {
              done()
              signal?.removeEventListener('abort', onAbort)
              resolve(m.result)
            } else if (m.t === 'error') {
              done()
              signal?.removeEventListener('abort', onAbort)
              reject(failed(m))
            }
          },
        )
        signal?.addEventListener('abort', onAbort, { once: true })
      }),
    doStream: async (options: CallOptions) => {
      const signal = options.abortSignal
      if (signal?.aborted) throw abortError()
      let call: { cancel: () => void } | undefined
      let onAbort: (() => void) | undefined
      const stream = new ReadableStream({
        start(controller) {
          const end = (fn: () => void) => {
            if (onAbort) signal?.removeEventListener('abort', onAbort)
            try {
              fn()
            } catch {
              /* the stream ended already */
            }
          }
          call = request(
            (id) => ({
              t: 'call',
              id,
              kind: 'stream',
              modelId,
              window,
              options: portable(options),
            }),
            (m, done) => {
              if (m.t === 'part') {
                const part = m.part as { type?: string; error?: unknown }
                controller.enqueue(
                  part.type === 'error'
                    ? { type: 'error', error: new Error(String(part.error)) }
                    : part,
                )
              } else if (m.t === 'end') {
                done()
                end(() => controller.close())
              } else if (m.t === 'error') {
                done()
                end(() => controller.error(failed(m)))
              }
            },
          )
          onAbort = () => {
            call?.cancel()
            end(() => controller.error(abortError()))
          }
          signal?.addEventListener('abort', onAbort, { once: true })
        },
        cancel() {
          if (onAbort) signal?.removeEventListener('abort', onAbort)
          call?.cancel()
        },
      })
      return { stream }
    },
  }
  return model as unknown as LanguageModel
}
