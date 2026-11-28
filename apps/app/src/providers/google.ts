import { FAMILY_DATA, googleClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, versionOfId, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES } from './types.ts'

/** ErrorInfo reasons that are about the key or the project, never one model. */
const KEY_REASONS = new Set([
  'API_KEY_INVALID',
  'API_KEY_SERVICE_BLOCKED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_ANDROID_APP_BLOCKED',
  'API_KEY_IOS_APP_BLOCKED',
  'SERVICE_DISABLED',
  'CONSUMER_SUSPENDED',
])

const obj = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

/** Gemini API: `{ error: { code, message, status, details[] } }`. */
export const googleUnavailable: ProviderDef['isUnavailable'] = ({ statusCode, body }) => {
  const error = errorObjectOf(body)
  const status = typeof error?.status === 'string' ? error.status : ''
  const message = typeof error?.message === 'string' ? error.message : ''
  const details = Array.isArray(error?.details) ? error.details.map(obj) : []
  const reasons = details.map((d) => d?.reason).filter((r): r is string => typeof r === 'string')
  if (reasons.some((r) => KEY_REASONS.has(r))) return false
  if (statusCode === 404) return status === 'NOT_FOUND' || status === ''
  if (statusCode === 403) return status === 'PERMISSION_DENIED'
  if (statusCode === 429) {
    // A quota whose limit is zero: the key's plan has no use of this model at all (Gemini's free
    // tier and Pro, say). A quota with a limit above zero is an ordinary rate limit.
    const violations = details.flatMap((d) =>
      Array.isArray(d?.violations) ? d.violations.map(obj) : [],
    )
    const zeroValue = violations.some((v) => v?.quotaValue === '0' || v?.quotaValue === 0)
    const zeroInText = /\blimit:\s*0(?![\d.])/.test(message)
    return status === 'RESOURCE_EXHAUSTED' && (zeroValue || zeroInText)
  }
  return false
}

export const google: ProviderDef = {
  id: 'google',
  label: 'Google AI',
  blurb: 'prov.google',
  keyUrl: 'https://aistudio.google.com/apikey',
  fields: apiKeyField('AIza…'),
  capabilities: CHAT_AND_IMAGES,
  unreachable: 'network',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/google.ts')).listGoogle(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch })(modelId)
  },
  classify: (m) => googleClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.google.nonChat.test(m.id),
  isUnavailable: googleUnavailable,
  // `@ai-sdk/google` makes images with the Gemini image models only (its Imagen support is gone).
  image: {
    is: (m) => /^gemini-.*image/.test(m.id),
    // A released model before a preview; Flash (the everyday one) before Flash-Lite before Pro
    // (several times the price); then the newest.
    rank: (m) => [
      /preview|exp/.test(m.id) ? 0 : 1,
      /flash-lite/.test(m.id) ? 2 : /flash/.test(m.id) ? 3 : 1,
      ...versionOfId(m.id),
    ],
    build: async (modelId, credential) => {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch }).image(
        modelId,
      )
    },
  },
}
