import { createWebLLMEngine, type LocalModelEngine } from '@dudko.dev/agent-web-react'
import type { ModelOption } from './models'
import { createLocalModel } from './providers'

/**
 * The on-device runtimes the demo can run, as engines for `useLocalModel`:
 * WebLLM (WebGPU) and the browser's built-in model. Each runtime's package is imported when a model of it is loaded, so
 * nobody downloads a runtime they never pick.
 */

/** WebLLM, with the statically-imported factory a bundler needs (providers.ts). */
const webLLM = createWebLLMEngine({ create: createLocalModel })

/**
 * Chrome's built-in model (Gemini Nano, the Prompt API) via `@browser-ai/core`.
 * The page downloads nothing: Chrome fetches the model once for every site.
 */
const builtIn: LocalModelEngine = {
  create: async () => {
    const { browserAI } = await import('@browser-ai/core')
    return browserAI('text', { expectedInputs: [{ type: 'text' }, { type: 'image' }] })
  },
  warmUp: async (model, { onProgress }) => {
    const m = model as unknown as {
      availability: () => Promise<string>
      createSessionWithProgress: (cb: (p: number) => void) => Promise<unknown>
    }
    const availability = await m.availability()
    if (availability === 'unavailable') {
      throw new Error(
        'Chrome says its built-in model is unavailable here: it needs Chrome 148+ on desktop with ~22 GB free disk and a GPU with 4+ GB (or 16 GB RAM).',
      )
    }
    await m.createSessionWithProgress((p) =>
      onProgress({
        progress: p,
        text:
          availability === 'available'
            ? 'Starting the built-in model'
            : 'Chrome is downloading its model',
      }),
    )
  },
  supported: () => typeof globalThis !== 'undefined' && 'LanguageModel' in globalThis,
  unsupportedMessage:
    "This browser has no built-in model — it's Chrome's Prompt API (Chrome 148+ on desktop).",
  contextWindowOf: (model) =>
    (model as unknown as { getContextWindow?: () => number | undefined }).getContextWindow?.(),
}

/** The engine that runs a local model option (cloud options never load). */
export const engineFor = (option: ModelOption): LocalModelEngine => {
  switch (option.runtime) {
    case 'built-in':
      return builtIn
    default:
      return webLLM
  }
}
