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
  architecture: z.object({ output_modalities: z.array(z.string()).optional() }).optional(),
})
const Page = z.object({ data: z.array(z.unknown()).optional() })

const perMillion = (perToken: string | undefined): number | undefined => {
  const n = Number(perToken)
  return perToken !== undefined && Number.isFinite(n) && n >= 0
    ? Math.round(n * 1e6 * 1e4) / 1e4
    : undefined
}

/** `GET /api/v1/models` of OpenRouter: only models that write text and take `tools`. */
export const parseOpenRouterModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data)
    .items.filter(
      (m) =>
        (m.supported_parameters ?? []).includes('tools') &&
        (m.architecture?.output_modalities ?? ['text']).includes('text'),
    )
    .map((m) => {
      const input = perMillion(m.pricing?.prompt)
      const output = perMillion(m.pricing?.completion)
      return {
        id: m.id,
        label: m.name || m.id,
        ...(m.context_length ? { contextWindow: m.context_length } : {}),
        ...(input !== undefined && output !== undefined ? { price: { input, output } } : {}),
        ...(m.created ? { created: m.created * 1000 } : {}),
        tools: true,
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
