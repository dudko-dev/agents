import type { LanguageModel } from 'ai'
import { anthropic } from './anthropic.ts'
import { deepseek } from './deepseek.ts'
import type { ProviderDef } from './def.ts'
import { google } from './google.ts'
import { providerFetch, type Fetch } from './http.ts'
import { kimi } from './kimi.ts'
import { local } from './local.ts'
import { openai } from './openai.ts'
import { openrouter } from './openrouter.ts'
import { qwen } from './qwen.ts'
import { webllm } from './webllm.ts'
import type { Credential, Listing, ProviderId } from './types.ts'

export type { ProviderDef } from './def.ts'

/** Every provider, by id: one module each (`providers/<id>.ts`). */
export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  google,
  anthropic,
  openai,
  openrouter,
  deepseek,
  qwen,
  kimi,
  local,
  webllm,
}

/**
 * A provider's name as a person reads it: its brand, or - for one that is not a brand ("On this
 * device") - its catalog text.
 */
export const providerName = (
  t: (key: NonNullable<ProviderDef['labelKey']>) => string,
  id: ProviderId,
): string => {
  const key = PROVIDERS[id].labelKey
  return key ? t(key) : PROVIDERS[id].label
}

/** The order of the picker. */
export const PROVIDER_ORDER: ProviderId[] = [
  'google',
  'anthropic',
  'openai',
  'openrouter',
  'deepseek',
  'qwen',
  'kimi',
  'local',
  'webllm',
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
