import { FAMILY_DATA, kimiClass } from '../models/families.ts'
import {
  apiKeyField,
  errorObjectOf,
  regionBaseUrl,
  regionField,
  versionOfId,
  type ProviderDef,
  type Region,
} from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY, withSearch, type Credential } from './types.ts'

/**
 * Moonshot AI's two platforms: the international one (platform.kimi.ai) and China's
 * (platform.kimi.com). Accounts, balances and keys are separate: a key works only on its own.
 */
export const KIMI_REGIONS: readonly Region[] = [
  { value: 'intl', label: 'region.international', baseUrl: 'https://api.moonshot.ai/v1' },
  { value: 'cn', label: 'region.china', baseUrl: 'https://api.moonshot.cn/v1' },
]

export const kimiBaseUrl = (credential: Credential): string =>
  regionBaseUrl(KIMI_REGIONS, credential)

export const kimi: ProviderDef = {
  id: 'kimi',
  label: 'Kimi',
  blurb: 'prov.kimi',
  keyUrl: 'https://platform.kimi.ai/console/api-keys',
  fields: [...apiKeyField('sk-…'), regionField(KIMI_REGIONS)],
  capabilities: withSearch(CHAT_ONLY),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/kimi.ts')).listKimi(credential, fetchImpl, now),
  // `@ai-sdk/moonshotai` knows the K3 series: it leaves out the sampling parameters the API
  // fixes (a `temperature` is an error there) and passes `reasoning_content` back, as K3 requires.
  chat: async (modelId, credential) => {
    const { createMoonshotAI } = await import('@ai-sdk/moonshotai')
    return createMoonshotAI({
      apiKey: credential.apiKey,
      baseURL: kimiBaseUrl(credential),
      fetch: providerFetch,
    })(modelId)
  },
  classify: (m) => kimiClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.kimi.retired.test(m.id),
  // The Responses API's `web_search` (`search/responses.ts`), on the K3 models only - the ones
  // its docs name for `/v1/responses` (platform.kimi.ai/docs/api/responses, read 2026-11-29).
  search: {
    is: (m) => /^kimi-k3(?:[.-]|$)/.test(m.id),
    // The standard model before the high-speed one (the price); then the newest.
    rank: (m) => [/highspeed/.test(m.id) ? 0 : 1, ...versionOfId(m.id)],
    api: async () =>
      (await import('./search/responses.ts')).responsesSearch({
        base: (call) => kimiBaseUrl(call.credential),
        vendor: 'Kimi',
        // K3 reasons at `max` unless told: a search needs little.
        extra: () => ({ reasoning: { effort: 'low' } }),
      }),
  },
  // `{ error: { type, message } }`. 404 `resource_not_found_error`: "Model not found, or this
  // account does not have permission to access the model".
  isUnavailable: ({ statusCode, body }) =>
    statusCode === 404 && errorObjectOf(body)?.type === 'resource_not_found_error',
  explain: (statusCode, word) => {
    // "Account balance is insufficient" / "Token quota is insufficient": a 429 that is not a rate limit.
    if (statusCode === 429 && word === 'exceeded_current_quota_error') return 'no-balance'
    if (statusCode === 400 && word === 'content_filter') return 'content-filter'
    return undefined
  },
}
