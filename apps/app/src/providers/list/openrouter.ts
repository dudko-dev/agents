import './common.ts'
import { z } from 'zod'
import { requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, name, pageOf, tokens } from './common.ts'

const Model = z.object({
  id,
  name: name.optional(),
  created: z.number().int().nonnegative().optional(),
  context_length: tokens.optional().nullable(),
  pricing: z
    .object({
      prompt: z.string().max(32).optional(),
      completion: z.string().max(32).optional(),
      audio: z.string().max(32).optional(),
    })
    .optional(),
  supported_parameters: z.array(z.string()).optional(),
  architecture: z
    .object({
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .optional(),
})
const Page = z.object({ data: z.array(z.unknown()).optional() })

const perMillion = (perToken: string | undefined): number | undefined => {
  const n = Number(perToken)
  return perToken !== undefined && Number.isFinite(n) && n >= 0
    ? Math.round(n * 1e6 * 1e4) / 1e4
    : undefined
}

type Listed = z.infer<typeof Model>
/** A chat model the tiers may use: it writes text and takes `tools`. */
const isChat = (m: Listed) =>
  (m.supported_parameters ?? []).includes('tools') &&
  (m.architecture?.output_modalities ?? ['text']).includes('text')
/** A model that makes images (kept for `generate_image`, never for a tier). */
const makesImages = (m: Listed) => (m.architecture?.output_modalities ?? []).includes('image')
/**
 * A model that takes audio and writes text (kept for speech to text, `openrouter-voice.ts`): by
 * the listing's own `input_modalities` - no list of names.
 */
const hearsAudio = (m: Listed) =>
  (m.architecture?.input_modalities ?? []).includes('audio') &&
  (m.architecture?.output_modalities ?? ['text']).includes('text')

/**
 * OpenRouter's `:batch` variants serve its batch API only: on `chat/completions` - the one endpoint
 * the app calls - they answer 404 "cannot be used with the chat/completions endpoint" (checked
 * 2026-11-29 on `google/gemini-3.5-flash-lite:batch`; the listing had 65 of them, 63 with
 * `tools`). Never kept: no role, menu or choice can land on one.
 */
const isBatch = (m: Listed) => m.id.endsWith(':batch')

/**
 * `GET /api/v1/models` of OpenRouter: the models that write text and take `tools`, the ones that
 * make images (`image: true`) and the ones that take audio (`audio: true`); `tools` is what makes
 * a model a chat model for the tiers.
 */
export const parseOpenRouterModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data)
    .items.filter((m) => !isBatch(m) && (isChat(m) || makesImages(m) || hearsAudio(m)))
    .map((m) => {
      const input = perMillion(m.pricing?.prompt)
      const output = perMillion(m.pricing?.completion)
      const audioPrice = hearsAudio(m) ? perMillion(m.pricing?.audio) : undefined
      const reads = m.architecture?.input_modalities
      return {
        id: m.id,
        label: m.name || m.id,
        ...(m.context_length ? { contextWindow: m.context_length } : {}),
        ...(input !== undefined && output !== undefined ? { price: { input, output } } : {}),
        ...(m.created ? { created: m.created * 1000 } : {}),
        tools: isChat(m),
        ...(makesImages(m) ? { image: true as const } : {}),
        ...(reads ? { vision: reads.includes('image') } : {}),
        ...(hearsAudio(m) ? { audio: true as const } : {}),
        ...(audioPrice !== undefined ? { audioPrice } : {}),
      }
    })

/**
 * One model of `GET /api/v1/embeddings/models` (OpenRouter's listing of embedding models - the
 * main `/api/v1/models` has none; checked live 2026-11-30: 40 models, each `id`, `canonical_slug`,
 * `hugging_face_id`, `name`, `created`, `description`, `context_length`, `architecture`, `pricing`
 * with `prompt` per token as a string - `"0"` and a `:free` suffix for the free ones). Only what
 * the app uses is read; the description is not (free text, never shown or trusted).
 */
const EmbeddingModel = z.object({
  id,
  name: name.optional(),
  created: z.number().int().nonnegative().optional(),
  context_length: tokens.optional().nullable(),
  pricing: z.object({ prompt: z.string().max(32).optional() }).optional(),
})

/**
 * `GET /api/v1/embeddings/models` of OpenRouter: every model it lists embeds (`embedding: true`,
 * never a chat model: no `tools`), with its input price per million tokens (`price.input`; an
 * embedding has no output - 0). A model without a readable price keeps none (its cost unknown).
 */
export const parseOpenRouterEmbeddingModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, EmbeddingModel, body, (p) => p.data).items.map((m) => {
    const input = perMillion(m.pricing?.prompt)
    return {
      id: m.id,
      label: m.name || m.id,
      ...(m.context_length ? { contextWindow: m.context_length } : {}),
      ...(input !== undefined ? { price: { input, output: 0 } } : {}),
      ...(m.created ? { created: m.created * 1000 } : {}),
      tools: false,
      embedding: true as const,
    }
  })

export const listOpenRouter = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const init = { headers: { authorization: `Bearer ${credential.apiKey}` } }
  // The model list is public: the key is checked on its own endpoint first.
  await requestJson(fetchImpl, 'https://openrouter.ai/api/v1/key', init)
  const body = await requestJson(fetchImpl, 'https://openrouter.ai/api/v1/models', init)
  // The embedding models are a listing of their own, read with the chat one and stored with it
  // (`LISTING_SCHEMA` 5). Its failure fails the whole listing - the stored one is kept - rather
  // than storing a listing without them: "Search by meaning" on with an OpenRouter model would
  // read that as the model gone and turn itself off.
  const embeddings = await requestJson(
    fetchImpl,
    'https://openrouter.ai/api/v1/embeddings/models',
    init,
  )
  const models = parseOpenRouterModels(body)
  const ids = new Set(models.map((m) => m.id))
  return {
    provider: 'openrouter',
    models: [
      ...models,
      ...parseOpenRouterEmbeddingModels(embeddings).filter((m) => !ids.has(m.id)),
    ],
    fetchedAt: now,
  }
}
