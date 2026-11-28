import './common.ts'
import { z } from 'zod'
import { requestJson, type Fetch } from '../http.ts'
import { kimiBaseUrl } from '../kimi.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, pageOf, tokens } from './common.ts'

const Model = z.object({
  id,
  created: z.number().int().nonnegative().optional(),
  context_length: tokens.optional(),
  supports_image_in: z.boolean().optional(),
})
const Page = z.object({ data: z.array(z.unknown()).optional() })

/**
 * `GET /v1/models` of the Kimi API: the id, the window and whether a model reads images. Every
 * model it lists is a chat model that calls tools (the docs' "Model List"); the listing has no
 * flag for it.
 */
export const parseKimiModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data).items.map((m) => ({
    id: m.id,
    label: m.id,
    ...(m.context_length ? { contextWindow: m.context_length } : {}),
    ...(m.created ? { created: m.created * 1000 } : {}),
    tools: true,
    ...(m.supports_image_in !== undefined ? { vision: m.supports_image_in } : {}),
  }))

export const listKimi = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const body = await requestJson(
    fetchImpl,
    `${kimiBaseUrl(credential)}/models`,
    { headers: { authorization: `Bearer ${credential.apiKey}` } },
    'network',
  )
  return { provider: 'kimi', models: parseKimiModels(body), source: 'live', fetchedAt: now }
}
