import { anthropicClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY } from './types.ts'

/** Anthropic's API refuses a browser's call without this opt-in. */
export const ANTHROPIC_BROWSER = { 'anthropic-dangerous-direct-browser-access': 'true' }

export const anthropic: ProviderDef = {
  id: 'anthropic',
  label: 'Anthropic',
  blurb: 'prov.anthropic',
  keyUrl: 'https://console.anthropic.com/settings/keys',
  fields: apiKeyField('sk-ant-…'),
  capabilities: CHAT_ONLY,
  unreachable: 'network',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/anthropic.ts')).listAnthropic(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createAnthropic } = await import('@ai-sdk/anthropic')
    return createAnthropic({
      apiKey: credential.apiKey,
      headers: ANTHROPIC_BROWSER,
      fetch: providerFetch,
    })(modelId)
  },
  classify: (m) => anthropicClass(m.id),
  // Every Claude model is a chat model that calls tools.
  isChat: (m) => m.tools,
  // `{ type: 'error', error: { type, message } }`.
  isUnavailable: ({ statusCode, body }) => {
    const type = errorObjectOf(body)?.type
    return (
      (statusCode === 404 && type === 'not_found_error') ||
      (statusCode === 403 && type === 'permission_error')
    )
  },
}
