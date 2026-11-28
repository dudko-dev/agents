import './common.ts'
import { z } from 'zod'
import { openaiWindow } from '../../models/families.ts'
import { requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, pageOf } from './common.ts'

const Model = z.object({ id, created: z.number().int().nonnegative().optional() })
const Page = z.object({ data: z.array(z.unknown()).optional() })

/** `GET /v1/models` of the OpenAI API: ids only; the chat families are told apart by name later. */
export const parseOpenAIModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data).items.map((m) => {
    const window = openaiWindow(m.id)
    return {
      id: m.id,
      label: m.id,
      ...(window ? { contextWindow: window } : {}),
      ...(m.created ? { created: m.created * 1000 } : {}),
      tools: true,
    }
  })

export const listOpenAI = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const body = await requestJson(
    fetchImpl,
    'https://api.openai.com/v1/models',
    { headers: { authorization: `Bearer ${credential.apiKey}` } },
    'network',
  )
  return { provider: 'openai', models: parseOpenAIModels(body), source: 'live', fetchedAt: now }
}
