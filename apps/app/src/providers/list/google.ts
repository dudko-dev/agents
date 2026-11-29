import './common.ts'
import { z } from 'zod'
import { requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { MAX_PAGES, id, name, pageOf, tokens } from './common.ts'

const Model = z.object({
  name: id,
  displayName: name.optional(),
  inputTokenLimit: tokens.optional(),
  supportedGenerationMethods: z.array(z.string()).optional(),
})
const Page = z.object({
  models: z.array(z.unknown()).optional(),
  nextPageToken: z.string().optional(),
})

/**
 * `GET /v1beta/models` of the Gemini API: the models that generate content, and the ones that
 * make embeddings (`embedContent`: kept with `embedding: true` and no tools - never a chat model;
 * "Search by meaning" picks from them).
 */
export const parseGoogleModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.models)
    .items.filter((m) => {
      const methods = m.supportedGenerationMethods ?? []
      return methods.includes('generateContent') || methods.includes('embedContent')
    })
    .map((m) => {
      const modelId = m.name.replace(/^models\//, '')
      const generates = (m.supportedGenerationMethods ?? []).includes('generateContent')
      return {
        id: modelId,
        label: m.displayName || modelId,
        ...(m.inputTokenLimit ? { contextWindow: m.inputTokenLimit } : {}),
        // The Gemini API takes function declarations on every Gemini model; Gemma's are prompted.
        tools: generates && !modelId.startsWith('gemma'),
        ...(generates ? {} : { embedding: true as const }),
      }
    })

export const listGoogle = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  const models: ModelInfo[] = []
  let token = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models')
    url.searchParams.set('pageSize', '1000')
    if (token) url.searchParams.set('pageToken', token)
    const body = await requestJson(fetchImpl, url.toString(), {
      headers: { 'x-goog-api-key': credential.apiKey },
    })
    models.push(...parseGoogleModels(body))
    const next = Page.safeParse(body).data?.nextPageToken
    if (!next || next === token) break
    token = next
  }
  return { provider: 'google', models, fetchedAt: now }
}
