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
    .object({ prompt: z.string().max(32).optional(), completion: z.string().max(32).optional() })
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
 * `GET /api/v1/models` of OpenRouter: the models that write text and take `tools`, and the ones
 * that make images (`image: true`; `tools` is what makes a model a chat model for the tiers).
 */
export const parseOpenRouterModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data)
    .items.filter((m) => isChat(m) || makesImages(m))
    .map((m) => {
      const input = perMillion(m.pricing?.prompt)
      const output = perMillion(m.pricing?.completion)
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
      }
    })

export const listOpenRouter = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const init = { headers: { authorization: `Bearer ${credential.apiKey}` } }
  // The model list is public: the key is checked on its own endpoint first.
  await requestJson(fetchImpl, 'https://openrouter.ai/api/v1/key', init, 'network')
  const body = await requestJson(fetchImpl, 'https://openrouter.ai/api/v1/models', init, 'network')
  return {
    provider: 'openrouter',
    models: parseOpenRouterModels(body),
    source: 'live',
    fetchedAt: now,
  }
}
