// A model ON this device: WebLLM on WebGPU. The two WebLLM packages are imported HERE, with literal
// specifiers, so Vite bundles them (the core's own `import('@browser-ai/web-llm')` is a bare,
// `@vite-ignore`d specifier a bundle cannot resolve), and lazily: megabytes of JavaScript, fetched
// the first time a device model is loaded - a visitor on a cloud model never downloads them. The
// weights come from the model hosts over https (the CSP's connect-src); compiling them needs
// 'wasm-unsafe-eval' (apps/site/public/_headers). No worker: the engine runs in the page.
import { withWebLLMContextWindow } from '@dudko.dev/agent-web'
import type { WebLLMModelFactory } from '@dudko.dev/agent-web-react'

export const createDeviceModel: WebLLMModelFactory = async (modelId, options) => {
  const [{ webLLM }, { prebuiltAppConfig }] = await Promise.all([
    import('@browser-ai/web-llm'),
    import('@mlc-ai/web-llm'),
  ])
  // The window goes in engineConfig.appConfig: @browser-ai/web-llm ignores a top-level appConfig.
  const { contextWindowTokens, ...rest } = options ?? {}
  const settings = contextWindowTokens
    ? {
        ...rest,
        engineConfig: {
          ...(rest.engineConfig as object | undefined),
          appConfig: withWebLLMContextWindow(prebuiltAppConfig, modelId, contextWindowTokens),
        },
      }
    : rest
  return webLLM(modelId, settings as never) as never
}
