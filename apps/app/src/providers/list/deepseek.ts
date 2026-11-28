import './common.ts'
import { z } from 'zod'
import { DEEPSEEK_BASE_URL } from '../deepseek.ts'
import { requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, name, pageOf, tokens } from './common.ts'

const Model = z.object({
  id,
  name: name.optional(),
  context_window: tokens.optional(),
  input_modalities: z.array(z.string()).optional(),
  output_modalities: z.array(z.string()).optional(),
})
const Page = z.object({ data: z.array(z.unknown()).optional() })

/**
 * `GET /models` of the DeepSeek API: the id, the display name, the window and what a model reads.
 * A model that does not write text is left out; every chat model of the API calls tools
 * ("Models & Pricing": Tool Calls ✓), which the listing itself does not say.
 */
export const parseDeepSeekModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data)
    .items.filter((m) => (m.output_modalities ?? ['text']).includes('text'))
    .map((m) => ({
      id: m.id,
      label: m.name || m.id,
      ...(m.context_window ? { contextWindow: m.context_window } : {}),
      tools: true,
      ...(m.input_modalities ? { vision: m.input_modalities.includes('image') } : {}),
    }))

export const listDeepSeek = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const body = await requestJson(
    fetchImpl,
    `${DEEPSEEK_BASE_URL}/models`,
    { headers: { authorization: `Bearer ${credential.apiKey}` } },
    'network',
  )
  return { provider: 'deepseek', models: parseDeepSeekModels(body), source: 'live', fetchedAt: now }
}
