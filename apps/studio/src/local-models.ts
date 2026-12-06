// The models the in-browser mode offers: the person's own key of a cloud provider, or their own
// OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM - http on this machine, or https).
// Every call goes from this page straight to that provider (no relay); the key is kept in the
// core's encrypted vault (database `agent-studio`, beside the executor's record) under its own ref
// and sent to its provider only - never to an executor. The provider SDKs are imported with literal
// specifiers so Vite makes each its own chunk, fetched the first time a model of it is used. The
// pure parts (the choice, the node model ids, the server address rule) are tested in
// tests/local-models.test.ts.
import type { LanguageModel } from 'ai'

export type LocalProvider =
  'google' | 'anthropic' | 'openai' | 'openrouter' | 'compatible' | 'device'

/**
 * Models that run ON this device (WebLLM on WebGPU): downloaded once from the model hosts, then no
 * call leaves the device. Each loads with its own window (WebLLM's default is 4096).
 */
const APACHE = { name: 'Apache License 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' }
const MIT = {
  name: 'MIT License',
  url: 'https://huggingface.co/microsoft/Phi-4-mini-instruct/resolve/main/LICENSE',
}
const LLAMA = {
  name: 'Llama 3.1 Community License',
  url: 'https://www.llama.com/llama3_1/license/',
}

/**
 * The licence of each is named beside it (apps/site's /terms/ lists them too). About 4B and up
 * (the owner's call of 2026-12-06: a tiny model cannot drive a node's tool calls), the sizes as
 * the app's catalogue records them (WebLLM 0.2.89's `tensor-cache.json`, `vram_required_MB`).
 */
export const DEVICE_MODELS: readonly {
  id: string
  label: string
  /** The name alone (the list of models on this device shows the size beside it). */
  name: string
  /** Bytes of the weights (WebLLM's `tensor-cache.json`, as the app's catalogue records them). */
  bytes: number
  /** WebLLM's `vram_required_MB`. */
  memoryMB: number
  contextWindow: number
  licence: { name: string; url: string }
}[] = [
  {
    id: 'Qwen3-4B-q4f16_1-MLC',
    label: 'Qwen3 4B · ~2.1 GB',
    name: 'Qwen3 4B',
    bytes: 2_262_920_192,
    memoryMB: 3_432,
    contextWindow: 16_384,
    licence: APACHE,
  },
  {
    id: 'Phi-4-mini-instruct-q4f16_1-MLC',
    label: 'Phi-4 mini · ~2 GB',
    name: 'Phi-4 mini',
    bytes: 2_158_049_280,
    memoryMB: 3_438,
    contextWindow: 16_384,
    licence: MIT,
  },
  {
    id: 'Qwen3.5-4B-q4f16_1-MLC',
    label: 'Qwen3.5 4B · ~2.2 GB',
    name: 'Qwen3.5 4B',
    bytes: 2_367_117_312,
    memoryMB: 3_868,
    contextWindow: 16_384,
    licence: APACHE,
  },
  {
    id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.1 8B · ~4.2 GB',
    name: 'Llama 3.1 8B',
    bytes: 4_517_404_672,
    memoryMB: 5_001,
    contextWindow: 8_192,
    licence: LLAMA,
  },
  {
    id: 'Qwen3-8B-q4f16_1-MLC',
    label: 'Qwen3 8B · ~4.3 GB',
    name: 'Qwen3 8B',
    bytes: 4_607_731_712,
    memoryMB: 5_696,
    contextWindow: 16_384,
    licence: APACHE,
  },
  {
    id: 'Qwen3.5-9B-q4f16_1-MLC',
    label: 'Qwen3.5 9B · ~4.7 GB',
    name: 'Qwen3.5 9B',
    bytes: 5_038_040_064,
    memoryMB: 6_433,
    contextWindow: 16_384,
    licence: APACHE,
  },
]

export interface ProviderInfo {
  id: LocalProvider
  label: string
  /** Suggested models (the field takes any id the provider knows). */
  models: string[]
  /** Where the key comes from, and the host it is sent to. */
  keyHint: string
  host: string
  /** A key is needed (a server on this machine usually takes none). */
  keyRequired: boolean
  placeholder: string
}

export const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: 'google',
    label: 'Google Gemini',
    models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview'],
    keyHint: 'aistudio.google.com',
    host: 'generativelanguage.googleapis.com',
    keyRequired: true,
    placeholder: 'AIza…',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    models: ['claude-sonnet-5-5', 'claude-haiku-4-5', 'claude-opus-5-5'],
    keyHint: 'console.anthropic.com',
    host: 'api.anthropic.com',
    keyRequired: true,
    placeholder: 'sk-ant-…',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    models: ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-astra'],
    keyHint: 'platform.openai.com',
    host: 'api.openai.com',
    keyRequired: true,
    placeholder: 'sk-…',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    models: ['moonshotai/kimi-k3', 'deepseek/deepseek-v4-pro'],
    keyHint: 'openrouter.ai',
    host: 'openrouter.ai',
    keyRequired: true,
    placeholder: 'sk-or-…',
  },
  {
    id: 'device',
    label: 'On this device (WebLLM)',
    models: DEVICE_MODELS.map((m) => m.id),
    keyHint: 'no key',
    host: 'no provider: it runs on this device after one download',
    keyRequired: false,
    placeholder: '',
  },
  {
    id: 'compatible',
    label: 'Your OpenAI-compatible server',
    models: [],
    keyHint: 'your server',
    host: 'the server address below',
    keyRequired: false,
    placeholder: 'optional',
  },
]

export const providerInfo = (id: LocalProvider): ProviderInfo =>
  PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0]!

/** The vault's ref of a provider's key (never the executor's record: `executor-connection`). */
export const credentialRef = (p: LocalProvider): string => `provider:${p}`

export interface ModelChoice {
  provider: LocalProvider
  model: string
  /** The compatible server's address. */
  baseURL?: string
}

export const DEFAULT_CHOICE: ModelChoice = { provider: 'google', model: 'gemini-3.8-flash' }
const CHOICE_KEY = 'agent-studio:local-model'

/** The stored choice (not a secret: which provider and model), checked; anything else: the default. */
export const parseChoice = (raw: string | null | undefined): ModelChoice => {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<ModelChoice> | null
    if (v && PROVIDERS.some((p) => p.id === v.provider) && typeof v.model === 'string') {
      return {
        provider: v.provider as LocalProvider,
        model: v.model,
        ...(typeof v.baseURL === 'string' ? { baseURL: v.baseURL } : {}),
      }
    }
  } catch {
    // not JSON
  }
  return DEFAULT_CHOICE
}

export const readChoice = (): ModelChoice => {
  try {
    return parseChoice(localStorage.getItem(CHOICE_KEY))
  } catch {
    return DEFAULT_CHOICE
  }
}

export const saveChoice = (c: ModelChoice): void => {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(c))
  } catch {
    // private mode
  }
}

/** A compatible server's address: https anywhere, http on this machine only. */
export const serverUrlProblem = (url: string): string | undefined => {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'not an address'
  }
  if (u.protocol === 'https:') return undefined
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    return undefined
  return 'https, or http on this machine (localhost)'
}

/** What a node names in its Model field: `<provider>:<model>` (a cloud provider's, by its key). */
export const nodeModelId = (p: LocalProvider, model: string): string => `${p}:${model}`

export const parseNodeModel = (
  id: string,
): { provider: LocalProvider; model: string } | undefined => {
  const at = id.indexOf(':')
  if (at <= 0) return undefined
  const provider = id.slice(0, at) as LocalProvider
  const model = id.slice(at + 1)
  if (
    !model ||
    provider === 'compatible' ||
    provider === 'device' ||
    !PROVIDERS.some((p) => p.id === provider)
  )
    return undefined
  return { provider, model }
}

export const choiceLabel = (c: ModelChoice): string =>
  `${providerInfo(c.provider)
    .label.replace('Your OpenAI-compatible server', 'Your server')
    .replace(' (WebLLM)', '')} · ${c.model}`

export const buildModel = async (
  c: ModelChoice,
  key: string | undefined,
): Promise<LanguageModel> => {
  const apiKey = key ?? ''
  switch (c.provider) {
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({ apiKey })(c.model)
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic')
      return createAnthropic({
        apiKey,
        // Anthropic refuses direct browser calls without this opt-in header.
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })(c.model)
    }
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey })(c.model)
    }
    case 'openrouter': {
      const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
      return createOpenRouter({ apiKey }).chat(c.model) as LanguageModel
    }
    case 'device':
      // Loaded by the page (useWebLLMModel), after the person asks: never built here.
      throw new Error('A model on this device is loaded from the Model panel.')
    case 'compatible': {
      const problem = c.baseURL ? serverUrlProblem(c.baseURL) : 'no address'
      if (problem || !c.baseURL) throw new Error(`The server's address: ${problem}`)
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({
        name: 'server',
        baseURL: c.baseURL.replace(/(?<!\/)\/+$/, ''),
        ...(key ? { apiKey: key } : {}),
      })(c.model)
    }
  }
}

/**
 * The image model a node's "Generate images" uses: Google's (Gemini image) when a Google key is
 * saved, else OpenAI's - each on the person's own key, called from the page. Undefined without one:
 * the node is told it has no generate_image tool and draws SVG instead.
 */
export const IMAGE_MODELS = {
  google: 'gemini-3.1-flash-image',
  openai: 'gpt-image-1',
} as const

export const imageProviderFor = (
  keyed: ReadonlySet<LocalProvider>,
): 'google' | 'openai' | undefined =>
  keyed.has('google') ? 'google' : keyed.has('openai') ? 'openai' : undefined

export const buildImageModel = async (provider: 'google' | 'openai', apiKey: string) => {
  if (provider === 'google') {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    return createGoogleGenerativeAI({ apiKey }).image(IMAGE_MODELS.google)
  }
  const { createOpenAI } = await import('@ai-sdk/openai')
  return createOpenAI({ apiKey }).image(IMAGE_MODELS.openai)
}

/** The Gemini model that runs a node's web search (Google Search grounding, on a Google key). */
export const SEARCH_MODEL = 'gemini-3.5-flash-lite'
