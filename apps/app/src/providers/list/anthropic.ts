import './common.ts'
import { z } from 'zod'
import { anthropicWindow } from '../../models/families.ts'
import { ANTHROPIC_BROWSER } from '../anthropic.ts'
import { requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { MAX_PAGES, id, name, pageOf, tokens } from './common.ts'

const Model = z.object({
  id,
  display_name: name.optional(),
  created_at: z.string().max(64).optional(),
  max_input_tokens: tokens.optional(),
})
const Page = z.object({
  data: z.array(z.unknown()).optional(),
  has_more: z.boolean().optional(),
  last_id: z.string().optional(),
})

/** `GET /v1/models` of the Anthropic API. Every Claude model calls tools. */
export const parseAnthropicModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data).items.map((m) => {
    const created = m.created_at ? Date.parse(m.created_at) : NaN
    return {
      id: m.id,
      label: m.display_name || m.id,
      contextWindow: m.max_input_tokens ?? anthropicWindow(m.id),
      ...(Number.isFinite(created) ? { created } : {}),
      tools: true,
    }
  })

export const listAnthropic = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const models: ModelInfo[] = []
  let after = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL('https://api.anthropic.com/v1/models')
    url.searchParams.set('limit', '1000')
    if (after) url.searchParams.set('after_id', after)
    const body = await requestJson(
      fetchImpl,
      url.toString(),
      {
        headers: {
          'x-api-key': credential.apiKey,
          'anthropic-version': '2023-06-01',
          ...ANTHROPIC_BROWSER,
        },
      },
      'network',
    )
    models.push(...parseAnthropicModels(body))
    const p = Page.safeParse(body).data
    if (!p?.has_more || !p.last_id || p.last_id === after) break
    after = p.last_id
  }
  return { provider: 'anthropic', models, source: 'live', fetchedAt: now }
}
