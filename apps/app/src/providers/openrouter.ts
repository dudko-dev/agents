import type { LanguageModel } from 'ai'
import { openrouterClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES, withSearch, withTranscription } from './types.ts'

export const openrouter: ProviderDef = {
  id: 'openrouter',
  label: 'OpenRouter',
  blurb: 'prov.openrouter',
  keyUrl: 'https://openrouter.ai/keys',
  fields: apiKeyField('sk-or-…'),
  capabilities: withTranscription(withSearch(CHAT_AND_IMAGES)),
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
  },
  // The `web` plugin (Exa) on a chat completion of its own (`search/openrouter.ts`): any text
  // model the listing keeps.
  search: {
    is: (m) => m.tools,
    // A priced model before a free one (free models are rate-limited; the search is billed all
    // the same); the cheapest, by the listing's price; then the newest.
    rank: (m) => [
      m.price && m.price.input + m.price.output > 0 ? 1 : 0,
      m.price ? -(m.price.input + m.price.output) : Number.NEGATIVE_INFINITY,
      m.created ?? 0,
    ],
    api: async () => (await import('./search/openrouter.ts')).openrouterSearch,
  },
  // `@openrouter/ai-sdk-provider`'s image model (OpenRouter's images API, the same host).
  image: {
    is: (m) => m.image === true,
    // One key, many vendors: the most recently released.
    rank: (m) => [m.created ?? 0],
    // Where the listing says the model reads images (`input_modalities`), it takes them with the
    // prompt: `@openrouter/ai-sdk-provider` 3.1.0 sends them as `input_references` of the images API.
    references: (m) => m.vision === true,
    build: async (modelId, credential) => {
      const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
      return createOpenRouter({ apiKey: credential.apiKey, fetch: providerFetch }).imageModel(
        modelId,
      )
    },
  },
  // Speech to text: no transcription model in `@openrouter/ai-sdk-provider` 3.1.0, so a chat
  // model the listing says takes audio, asked for the words alone (`openrouter-voice.ts`). No
  // speech model and no audio output in the package: Listen stays on the device's voices.
  transcription: {
    is: (m) => m.audio === true,
    // A priced model before a free one (free models are rate-limited); the cheapest input (the
    // audio is billed as input), by the listing's price; then the newest.
    rank: (m) => [
      m.price && m.price.input + m.price.output > 0 ? 1 : 0,
      m.price ? -m.price.input : Number.NEGATIVE_INFINITY,
      m.created ?? 0,
    ],
    build: async (modelId, credential) => {
      const [{ createOpenRouter }, { chatTranscriptionModel }] = await Promise.all([
        import('@openrouter/ai-sdk-provider'),
        import('./openrouter-voice.ts'),
      ])
      const chat = createOpenRouter({ apiKey: credential.apiKey, fetch: providerFetch }).chat(
        modelId,
      ) as LanguageModel
      return chatTranscriptionModel(modelId, chat)
    },
    cost: 'voice.sttCostOpenrouter',
  },
}
