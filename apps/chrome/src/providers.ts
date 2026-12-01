import type { LanguageModel } from 'ai'

/**
 * The providers the panel offers: each a cloud API that answers a browser's call (CORS) with the
 * person's own key. The SDKs are BUNDLED into the extension (Manifest V3 runs no remote code), each
 * in a chunk of its own, loaded when that provider is used.
 *
 * The core's registry imports a provider by a variable specifier (for pages with an import map);
 * an extension page has no import map, so the panel builds the model itself, as the app does
 * (`apps/app/src/providers/*`): the key is read from the vault for the build and kept only by the
 * model object.
 */

export const PROVIDER_IDS = ['google', 'anthropic', 'openai', 'openrouter'] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

export interface ProviderInfo {
  id: ProviderId
  label: string
  /** Where the person gets a key (shown as a link). */
  keyUrl: string
  /** A model id that works with a fresh key; the person may type another. */
  defaultModel: string
  /** A few ids offered in the model field's list. */
  suggestions: string[]
  keyPlaceholder: string
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  google: {
    id: 'google',
    label: 'Google (Gemini)',
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash',
    suggestions: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
    keyPlaceholder: 'AIza…',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-5',
    suggestions: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-5'],
    keyPlaceholder: 'sk-ant-…',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-5-mini',
    suggestions: ['gpt-5-mini', 'gpt-5', 'gpt-5-nano'],
    keyPlaceholder: 'sk-…',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'google/gemini-2.5-flash',
    suggestions: ['google/gemini-2.5-flash', 'anthropic/claude-sonnet-4.5', 'openai/gpt-5-mini'],
    keyPlaceholder: 'sk-or-…',
  },
}

export const isProviderId = (value: unknown): value is ProviderId =>
  typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value)

/** The vault's id for a provider's key (`VaultCredentialStore.setApiKey(ref, key)`). */
export const credentialRefOf = (provider: ProviderId): string => `provider:${provider}`

/** Anthropic's API refuses a browser's call without this opt-in. */
const ANTHROPIC_BROWSER = { 'anthropic-dangerous-direct-browser-access': 'true' }

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

/**
 * Every provider call: a redirect is an error, never followed - a key in a header must not travel
 * on to wherever a 3xx points (the app's `providerFetch`).
 */
export const providerFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  fetch(input, { ...init, redirect: 'error' })

/** The AI SDK model for a provider, a model id and the person's key. */
export const buildModel = async (
  provider: ProviderId,
  modelId: string,
  apiKey: string,
): Promise<LanguageModel> => {
  switch (provider) {
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({ apiKey, fetch: providerFetch })(modelId)
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic')
      return createAnthropic({ apiKey, headers: ANTHROPIC_BROWSER, fetch: providerFetch })(modelId)
    }
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey, fetch: providerFetch })(modelId)
    }
    case 'openrouter': {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({
        name: 'openrouter',
        baseURL: OPENROUTER_BASE_URL,
        apiKey,
        fetch: providerFetch,
      })(modelId)
    }
  }
}
