import type { LanguageModel } from 'ai'
import { openrouterClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES } from './types.ts'

export const openrouter: ProviderDef = {
  id: 'openrouter',
  label: 'OpenRouter',
  blurb: 'prov.openrouter',
  keyUrl: 'https://openrouter.ai/keys',
  fields: apiKeyField('sk-or-…'),
  capabilities: CHAT_AND_IMAGES,
  unreachable: 'network',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/openrouter.ts')).listOpenRouter(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
    return createOpenRouter({ apiKey: credential.apiKey, fetch: providerFetch }).chat(
      modelId,
    ) as LanguageModel
  },
  classify: (m) => openrouterClass(m.id),
  // The listing keeps models that take tools, and - apart from them - the ones that make images.
  isChat: (m) => m.tools,
  // `{ error: { code, message, metadata? } }`.
  isUnavailable: ({ statusCode, body }) => {
    const metadata = errorObjectOf(body)?.metadata as Record<string, unknown> | undefined
    // 402: the account cannot pay for this model (free models still answer); 404: no endpoint
    // of the model serves this request (tools, data policy) or the model is gone.
    if (statusCode === 402 || statusCode === 404) return true
    // 403 is also moderation ("your input was flagged"): that is the input, not the model.
    if (statusCode === 403) return !metadata?.reasons && !metadata?.flagged_input
    return false
  }, // `@openrouter/ai-sdk-provider`'s image model (OpenRouter's images API, the same host).
  image: {
    is: (m) => m.image === true,
    // One key, many vendors: the most recently released.
    rank: (m) => [m.created ?? 0],
    build: async (modelId, credential) => {
      const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
      return createOpenRouter({ apiKey: credential.apiKey, fetch: providerFetch }).imageModel(
        modelId,
      )
    },
  },
}
