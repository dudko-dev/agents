import './common.ts'
import { z } from 'zod'
import { qwenFacts } from '../../models/families.ts'
import { requestJson, type Fetch } from '../http.ts'
import { qwenBaseUrl } from '../qwen.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, pageOf } from './common.ts'

const Model = z.object({ id, created: z.number().int().nonnegative().optional() })
const Page = z.object({ data: z.array(z.unknown()).optional() })

/**
 * `GET /compatible-mode/v1/models` of Alibaba Cloud Model Studio, in OpenAI's shape: ids only.
 * Whether a model calls tools, its window and whether it reads images come from the family data
 * (`qwenFacts`: what the docs publish), not from the listing.
 */
export const parseQwenModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data).items.map((m) => ({
    id: m.id,
    label: m.id,
    ...(m.created ? { created: m.created * 1000 } : {}),
    ...qwenFacts(m.id),
  }))

export const listQwen = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const body = await requestJson(
    fetchImpl,
    `${qwenBaseUrl(credential)}/models`,
    { headers: { authorization: `Bearer ${credential.apiKey}` } },
    'network',
  )
  return { provider: 'qwen', models: parseQwenModels(body), source: 'live', fetchedAt: now }
}
