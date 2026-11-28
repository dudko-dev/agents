import { FAMILY_DATA, openaiClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY } from './types.ts'

export const openai: ProviderDef = {
  id: 'openai',
  label: 'OpenAI',
  blurb: 'prov.openai',
  keyUrl: 'https://platform.openai.com/api-keys',
  fields: apiKeyField('sk-…'),
  capabilities: CHAT_ONLY,
  unreachable: 'network',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/openai.ts')).listOpenAI(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createOpenAI } = await import('@ai-sdk/openai')
    return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch })(modelId)
  },
  classify: (m) => openaiClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.openai.nonChat.test(m.id),
  // `{ error: { message, type, param, code } }`.
  isUnavailable: ({ statusCode, body }) => {
    const error = errorObjectOf(body)
    const code = typeof error?.code === 'string' ? error.code : ''
    const message = typeof error?.message === 'string' ? error.message : ''
    if (code === 'model_not_found') return statusCode === 404 || statusCode === 403
    // 403 without that code: a model the project may not use ("does not have access to model").
    if (statusCode === 403) return /\bmodel\b/i.test(message) && /\baccess\b/i.test(message)
    if (statusCode === 404) return /\bmodel\b/i.test(message)
    return false
  },
}
