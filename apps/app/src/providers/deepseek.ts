import { FAMILY_DATA, deepseekDirectClass } from '../models/families.ts'
import { apiKeyField, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY } from './types.ts'

/** The DeepSeek API (OpenAI-compatible): `GET /models`, `POST /chat/completions`. */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'

export const deepseek: ProviderDef = {
  id: 'deepseek',
  label: 'DeepSeek',
  blurb: 'prov.deepseek',
  keyUrl: 'https://platform.deepseek.com/api_keys',
  fields: apiKeyField('sk-…'),
  capabilities: CHAT_ONLY,
  unreachable: 'network',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/deepseek.ts')).listDeepSeek(credential, fetchImpl, now),
  // `@ai-sdk/deepseek` sends `reasoning_content` back on every assistant turn, which the API
  // requires of a request with tools (thinking is on by default).
  chat: async (modelId, credential) => {
    const { createDeepSeek } = await import('@ai-sdk/deepseek')
    return createDeepSeek({
      apiKey: credential.apiKey,
      baseURL: DEEPSEEK_BASE_URL,
      fetch: providerFetch,
    })(modelId)
  },
  classify: (m) => deepseekDirectClass(m.id),
  isChat: (m) => m.tools && !(FAMILY_DATA.deepseek.retired as readonly string[]).includes(m.id),
  // `{ error: { message, type, param, code } }`. The error table has no "unknown model" row; the
  // API answers one with 400 "Model Not Exist" (not in the docs: seen, and kept narrow).
  isUnavailable: ({ statusCode, body }) => {
    if (statusCode !== 400 && statusCode !== 404) return false
    const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
    const message =
      error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined
    return typeof message === 'string' && /\bmodel not exist\b/i.test(message)
  },
  // 402 "Insufficient Balance". The rest of the error table (401, 429, 500, 503) is said by its
  // status; a content filter is a finish reason of a 200 there, not an error.
  explain: (statusCode) => (statusCode === 402 ? 'no-balance' : undefined),
}
