import './common.ts'
import { z } from 'zod'
import { cloudflareBaseUrl, cloudflareHeaders } from '../cloudflare.ts'
import { CLOUDFLARE_MODELS, CLOUDFLARE_PROBE_MODEL } from '../cloudflare-models.ts'
import { readJsonCapped, requestJson, type Fetch } from '../http.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import { id, pageOf } from './common.ts'

const Model = z.object({ id })
const Page = z.object({ data: z.array(z.unknown()).optional() })

/**
 * An OpenAI-style `GET …/compat/models` of AI Gateway, IF the gateway answers one to a browser
 * (not verified): the Workers AI models of it, matched to the built-in list for window and price.
 */
export const parseCloudflareModels = (body: unknown): ModelInfo[] =>
  pageOf(Page, Model, body, (p) => p.data)
    .items.map((m) => m.id)
    .filter((i) => i.startsWith('workers-ai/@cf/') || i.startsWith('workers-ai/@hf/'))
    .map((i) => i.slice('workers-ai/'.length))
    .map((i) => CLOUDFLARE_MODELS.find((m) => m.id === i) ?? { id: i, label: i, tools: true })

/**
 * Check a Cloudflare credential: one chat completion of one output token on the cheapest model,
 * through AI Gateway's OpenAI-compatible endpoint - the only request it answers that proves the
 * account, the gateway and the token together.
 */
export const checkCloudflare = async (credential: Credential, fetchImpl: Fetch): Promise<void> => {
  await requestJson(
    fetchImpl,
    `${cloudflareBaseUrl(credential)}/chat/completions`,
    {
      method: 'POST',
      headers: { ...cloudflareHeaders(credential), 'content-type': 'application/json' },
      body: JSON.stringify({
        model: `workers-ai/${CLOUDFLARE_PROBE_MODEL}`,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
    },
    'cloudflare',
  )
}

export const listCloudflare = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  await checkCloudflare(credential, fetchImpl)
  // Workers AI's own listing (api.cloudflare.com) refuses browsers; try the gateway's, and fall
  // back to the built-in list when it does not answer.
  try {
    const res = await fetchImpl(`${cloudflareBaseUrl(credential)}/models`, {
      headers: cloudflareHeaders(credential),
      redirect: 'error',
    })
    if (res.ok) {
      const models = parseCloudflareModels(await readJsonCapped(res))
      if (models.length) return { provider: 'cloudflare', models, source: 'live', fetchedAt: now }
    }
  } catch {
    /* no listing a browser may read: the built-in one */
  }
  return { provider: 'cloudflare', models: CLOUDFLARE_MODELS, source: 'static', fetchedAt: now }
}
