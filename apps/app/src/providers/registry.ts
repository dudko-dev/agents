import type { LanguageModel } from 'ai'
import { anthropic } from './anthropic.ts'
import { cloudflare } from './cloudflare.ts'
import { deepseek } from './deepseek.ts'
import type { ProviderDef } from './def.ts'
import { google } from './google.ts'
import { providerFetch, type Fetch } from './http.ts'
import { kimi } from './kimi.ts'
import { openai } from './openai.ts'
import { openrouter } from './openrouter.ts'
import { qwen } from './qwen.ts'
import type { Credential, Listing, ProviderId } from './types.ts'

export type { ProviderDef } from './def.ts'
export { isCloudflareAccountId, isCloudflareGatewayId } from './cloudflare.ts'

/** Every provider, by id: one module each (`providers/<id>.ts`). */
export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  google,
  anthropic,
  openai,
  openrouter,
  cloudflare,
  deepseek,
  qwen,
  kimi,
}

/** The order of the picker. */
export const PROVIDER_ORDER: ProviderId[] = [
  'google',
  'anthropic',
  'openai',
  'openrouter',
  'cloudflare',
  'deepseek',
  'qwen',
  'kimi',
]

/** Read a provider's models with a credential (= check the key). Throws a ProviderError. */
export const listModels = (
  provider: ProviderId,
  credential: Credential,
  fetchImpl: Fetch = providerFetch,
  now = Date.now(),
): Promise<Listing> => PROVIDERS[provider].list(credential, fetchImpl, now)

/** The AI SDK chat model of an id, from the credential (its SDK is a lazy chunk). */
export const buildModel = (
  provider: ProviderId,
  modelId: string,
  credential: Credential,
): Promise<LanguageModel> => PROVIDERS[provider].chat(modelId, credential)
