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

/**
 * A price per token (the listing's string) as US dollars per million; undefined when it is not a
 * price - absent, not a number, negative (a router's `-1`) or EMPTY: `Number('')` is 0, which
 * would call a model of unknown price free.
 */
const perMillion = (perToken: string | undefined): number | undefined => {
  if (perToken === undefined || perToken.trim() === '') return undefined
  const n = Number(perToken)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e4) / 1e4 : undefined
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

/** Read a field, or nothing: a value of another shape is unknown, never a reason to drop the model. */
const lenient = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined)

/**
 * One embedding model of `GET /api/v1/models?output_modalities=embeddings` (read live 2026-11-30:
 * 42 models, the chat listing's own shape - `id`, `name`, `created`, `context_length`,
 * `architecture.output_modalities: ["embeddings"]`, `pricing.prompt` per token as a string - `"0"`
 * and a `:free` suffix for the free ones -, `top_provider.context_length`, `supported_parameters`
 * EMPTY on every one). Only the id must be right: any other field that does not fit is unknown,
 * not a reason to leave the model out - a model left out of a listing turns "Search by meaning"
 * on with it OFF ("the model is gone"). The description is not read (free text, never shown).
 */
const EmbeddingModel = z.object({
  id,
  name: lenient(name),
  created: lenient(z.number().int().nonnegative()),
  context_length: lenient(tokens),
  top_provider: lenient(z.object({ context_length: lenient(tokens) })),
  pricing: lenient(z.object({ prompt: lenient(z.string().max(32)) })),
  architecture: lenient(z.object({ output_modalities: lenient(z.array(z.string())) })),
})

/**
 * The embedding models of that answer: only a model whose listing says it outputs embeddings (an
 * answer that ignored the query - the whole chat listing - gives none, never 300 "embedding"
 * models), never a `:batch` variant (OpenRouter's batch API only, not `/api/v1/embeddings`).
 * Each `embedding: true`, `tools: false` (never a chat model), its window the smaller of the
 * model's and its top provider's, its input price per million (`price.input`; an embedding has no
 * output - 0); a price that is not a number is unknown, never 0.
 */
export const parseOpenRouterEmbeddingModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, EmbeddingModel, body, (p) => p.data)
    .items.filter(
      (m) =>
        (m.architecture?.output_modalities ?? []).includes('embeddings') &&
        !m.id.endsWith(':batch'),
    )
    .map((m) => {
      const input = perMillion(m.pricing?.prompt)
      const windows = [m.context_length, m.top_provider?.context_length].filter(
        (n): n is number => n !== undefined,
      )
      return {
        id: m.id,
        label: m.name || m.id,
        ...(windows.length ? { contextWindow: Math.min(...windows) } : {}),
        ...(input !== undefined ? { price: { input, output: 0 } } : {}),
        ...(m.created ? { created: m.created * 1000 } : {}),
        tools: false,
        embedding: true as const,
      }
    })

/**
 * The embedding models' own request. NOT `/api/v1/embeddings/models`: a browser cannot read it
 * (checked live 2026-11-30 from Origin https://agent.dudko.dev: no `Access-Control-Allow-Origin`
 * on its GET, 404 to the preflight). The chat listing's endpoint with `output_modalities` lists
 * the same models with `Access-Control-Allow-Origin: *` (its preflight 204, `authorization`
 * allowed).
 */
export const OPENROUTER_EMBEDDINGS_LISTING =
  'https://openrouter.ai/api/v1/models?output_modalities=embeddings'

/** How long the embedding models may take before they count as not read (the chat listing waits for nothing else). */
export const EMBEDDINGS_LISTING_TIMEOUT_MS = 10_000

/**
 * The embedding models, or undefined when they could not be read: any failure (the network, a
 * status, a body that is not a listing), a listing with none in it, or no answer within `timeoutMs`
 * (the request is aborted). Never throws: the chat listing and a key check never wait on it.
 */
const readEmbeddingModels = async (
  fetchImpl: Fetch,
  init: RequestInit,
  timeoutMs: number,
): Promise<ModelInfo[] | undefined> => {
  const ctl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      ctl.abort()
      resolve(undefined)
    }, timeoutMs)
  })
  const read = requestJson(fetchImpl, OPENROUTER_EMBEDDINGS_LISTING, {
    ...init,
    signal: ctl.signal,
  })
    .then(parseOpenRouterEmbeddingModels)
    .then(
      (models) => (models.length ? models : undefined),
      () => undefined,
    )
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

export const listOpenRouter = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
  options: { embeddingsTimeoutMs?: number } = {},
): Promise<Listing> => {
  const init = { headers: { authorization: `Bearer ${credential.apiKey}` } }
  // The model list is public: the key is checked on its own endpoint first.
  await requestJson(fetchImpl, 'https://openrouter.ai/api/v1/key', init)
  // The chat models and the embedding models side by side. The embedding models never fail or
  // hold up the listing (or a key's connection): not read, the listing says so
  // (`embeddingsUnread`) and the store keeps the ones it had (`keepEmbeddings`) - "Search by
  // meaning" reads that as not known, never as its model gone.
  const [body, embeddings] = await Promise.all([
    requestJson(fetchImpl, 'https://openrouter.ai/api/v1/models', init),
    readEmbeddingModels(
      fetchImpl,
      init,
      options.embeddingsTimeoutMs ?? EMBEDDINGS_LISTING_TIMEOUT_MS,
    ),
  ])
  const models = parseOpenRouterModels(body)
  const ids = new Set(models.map((m) => m.id))
  return {
    provider: 'openrouter',
    models: [...models, ...(embeddings ?? []).filter((m) => !ids.has(m.id))],
    fetchedAt: now,
    ...(embeddings ? {} : { embeddingsUnread: true as const }),
  }
}
