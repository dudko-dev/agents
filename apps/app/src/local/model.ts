import type { LanguageModel } from 'ai'
import { LocalModelError, request } from './client.ts'
import { recordOf } from './catalogue.ts'

/**
 * A downloaded local model as an AI SDK model (spec v4) for the core: every call is forwarded to
 * the worker (`client.ts`), which runs it on WebLLM. Its `provider` is `web-llm`, as
 * `@browser-ai/web-llm`'s own is, so the core treats it as the local model it is:
 * `selectToolMode` → the prompted tool protocol (small models are unreliable at native function
 * calling), and `contextWindowOf` reads its window from `config` - the window WebLLM loads it with
 * (`catalogue-data.ts`), so compaction and the output caps follow the real one. It reads no images
 * (`supportedUrls` empty; the listing says `vision: false`).
 */

type CallOptions = Record<string, unknown> & { abortSignal?: AbortSignal }

/** What a structured clone can carry of the AI SDK's call options: no signal, no functions. */
const portable = (options: CallOptions): Record<string, unknown> => {
  const { abortSignal: _signal, headers: _headers, ...rest } = options
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>
}

const failed = (m: { message: string; failure: LocalModelError['failure'] }) =>
  new LocalModelError(m.failure, m.message)

export const createLocalModel = (modelId: string): LanguageModel => {
  const window = recordOf(modelId)?.window ?? 4096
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
        const call = request(
          (id) => ({ t: 'call', id, kind: 'generate', modelId, options: portable(options) }),
          (m, done) => {
            if (m.t === 'result') {
              done()
              resolve(m.result)
            } else if (m.t === 'error') {
              done()
              reject(failed(m))
            }
          },
        )
        options.abortSignal?.addEventListener('abort', call.cancel, { once: true })
      }),
    doStream: async (options: CallOptions) => {
      let call: { cancel: () => void } | undefined
      const stream = new ReadableStream({
        start(controller) {
          call = request(
            (id) => ({ t: 'call', id, kind: 'stream', modelId, options: portable(options) }),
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
                controller.close()
              } else if (m.t === 'error') {
                done()
                controller.error(failed(m))
              }
            },
          )
          options.abortSignal?.addEventListener(
            'abort',
            () => {
              call?.cancel()
              try {
                controller.close()
              } catch {
                /* closed already */
              }
            },
            { once: true },
          )
        },
        cancel() {
          call?.cancel()
        },
      })
      return { stream }
    },
  }
  return model as unknown as LanguageModel
}
