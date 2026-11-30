import type { LanguageModel } from 'ai'
import { openrouterClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import {
  CHAT_AND_IMAGES,
  withEmbeddings,
  withSearch,
  withTranscription,
  type ModelInfo,
} from './types.ts'

/**
 * The embedding models OpenRouter lists whose vendor's own docs say they are multilingual (read
 * 2026-11-30): BAAI bge-m3 ("more than 100 working languages", huggingface.co/BAAI/bge-m3),
 * intfloat multilingual-e5-large ("100 languages"), Qwen3-Embedding ("100+ Languages",
 * huggingface.co/Qwen/Qwen3-Embedding-8B), Voyage 4 and 4-large ("multilingual retrieval",
 * docs.voyageai.com/docs/embeddings), Cohere Embed 5 ("Languages: 100+",
 * docs.cohere.com/docs/cohere-embed), Gemini Embedding 2 ("over 100 languages"). Only these can
 * be the DEFAULT: the person writes Russian. Not here, though the person may pick them: the
 * English-only families (`ENGLISH_ONLY`), and what the docs do not call multilingual -
 * pplx-embed-v1 / v2 (not stated), Titan Text V2 ("optimized for English", cross-language
 * "sub-optimal"), voyage-4-lite / -code-4 / -multimodal-3.5, Mistral's, OpenAI's, Nemotron's
 * (the documented model is another id), gemini-embedding-001 (not stated on the page read).
 */
const MULTILINGUAL =
  /^(?:baai\/bge-m3|intfloat\/multilingual-e5-|qwen\/qwen3-embedding-|mongodb\/voyage-4(?:-large)?$|cohere\/embed-5-|google\/gemini-embedding-2)/
/** English-only by their model cards: never a default, whatever a description says. */
export const ENGLISH_ONLY =
  /^(?:sentence-transformers\/|thenlper\/gte-|intfloat\/e5-|baai\/bge-(?:base|large|small)-en)/
/** Whether an OpenRouter embedding model may be the default (documented multilingual). */
export const openrouterEmbedsMultilingual = (id: string): boolean =>
  MULTILINGUAL.test(id) && !ENGLISH_ONLY.test(id)

/**
 * The models OpenRouter's embeddings endpoint is known to give a 768-long vector when asked
 * (`dimensions`): OpenAI's text-embedding-3, checked live 2026-11-30 (`dimensions: 768` → two
 * 768-long vectors). Other vendors document shorter outputs of their own (Qwen3, Voyage, Cohere,
 * Gemini), but whether OpenRouter passes `dimensions` on to them was not checked: their native
 * size, keyed as such (`embeddingKey`).
 */
const OPENROUTER_DIMENSIONS = /^openai\/text-embedding-3-/
const OPENROUTER_EMBEDDING_DIMENSIONS = 768

const priceOf = (m: ModelInfo): number | undefined => m.price?.input

export const openrouter: ProviderDef = {
  id: 'openrouter',
  label: 'OpenRouter',
  blurb: 'prov.openrouter',
  keyUrl: 'https://openrouter.ai/keys',
  fields: apiKeyField('sk-or-…'),
  capabilities: withEmbeddings(withTranscription(withSearch(CHAT_AND_IMAGES))),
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
    // Not a router (`openrouter/auto…`: no fixed price - the listing's `-1` -, it routes to some
    // model): the newest image model would otherwise be one of them (checked 2026-11-29).
    is: (m) => m.image === true && m.price !== undefined,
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
  // "Search by meaning": `POST openrouter.ai/api/v1/embeddings`, OpenAI-compatible (`{ model,
  // input, dimensions? }` → `{ data: [{ embedding }], usage: { prompt_tokens, cost } }`; its
  // preflight from https://agent.dudko.dev answers 204, `*`, `authorization, content-type,
  // http-referer, x-title` - checked live 2026-11-30). `@openrouter/ai-sdk-provider` 3.1.0's
  // `textEmbeddingModel` posts exactly that, but sends no `dimensions` of the AI SDK's: it goes in
  // the model's `extraBody`. Its models are a listing of their own (`list/openrouter.ts`).
  embeddings: {
    is: (m) => m.embedding === true,
    // Only a documented multilingual model is a default (never an English-only one); a priced
    // model before one of unknown price before a free one (free models are rate-limited); the
    // cheapest by the listing's price; then one that takes `dimensions` (768 fits the store).
    rank: (m) => {
      const price = priceOf(m)
      return [
        openrouterEmbedsMultilingual(m.id) ? 1 : 0,
        price === undefined ? 1 : price > 0 ? 2 : 0,
        -(price ?? Number.POSITIVE_INFINITY),
        OPENROUTER_DIMENSIONS.test(m.id) ? 1 : 0,
      ]
    },
    defaultable: (m) => openrouterEmbedsMultilingual(m.id),
    // OpenRouter documents no bound (the package's `maxEmbeddingsPerCall` is undefined), and the
    // vendors behind it differ: the app's own bound (32).
    maxPerCall: 32,
    dimensions: (id) =>
      OPENROUTER_DIMENSIONS.test(id) ? OPENROUTER_EMBEDDING_DIMENSIONS : undefined,
    // The listing's own price (`pricing.prompt`, per token → per million), read with the listing.
    price: (_id, m) => (m ? priceOf(m) : undefined),
    build: async (modelId, credential) => {
      const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
      const dimensions = OPENROUTER_DIMENSIONS.test(modelId)
        ? OPENROUTER_EMBEDDING_DIMENSIONS
        : undefined
      return createOpenRouter({
        apiKey: credential.apiKey,
        fetch: providerFetch,
      }).textEmbeddingModel(modelId, dimensions ? { extraBody: { dimensions } } : {})
    },
  },
  // Speech to text: no transcription model in `@openrouter/ai-sdk-provider` 3.1.0, so a chat
  // model the listing says takes audio, asked for the words alone (`openrouter-voice.ts`). No
  // speech model and no audio output in the package: Listen stays on the device's voices.
  transcription: {
    // Not a router (no fixed price: `openrouter/auto…` routes the audio to some model).
    is: (m) => m.audio === true && m.price !== undefined,
    // A model whose listing bills audio (`pricing.audio`) first: it hears it. One that takes audio
    // by its modalities but bills none heard NOTHING when tried (`meta/muse-ember`, 2026-11-29: 0
    // audio tokens, an empty answer) - while it was the cheapest by its text price. Then a priced
    // model before a free one (free models are rate-limited); the cheapest AUDIO (the text price
    // says nothing of it: Voxtral's text is the cheapest, its audio among the dearest); the newest.
    rank: (m) => [
      m.audioPrice !== undefined ? 1 : 0,
      m.price && m.price.input + m.price.output > 0 ? 1 : 0,
      -(m.audioPrice ?? m.price?.input ?? Number.POSITIVE_INFINITY),
      m.created ?? 0,
    ],
    build: async (modelId, credential) => {
      const [{ createOpenRouter }, { chatTranscriptionModel }] = await Promise.all([
        import('@openrouter/ai-sdk-provider'),
        import('./openrouter-voice.ts'),
      ])
      const chat = createOpenRouter({ apiKey: credential.apiKey, fetch: providerFetch }).chat(
        modelId,
      )
      return chatTranscriptionModel(modelId, chat)
    },
    cost: 'voice.sttCostOpenrouter',
  },
}
