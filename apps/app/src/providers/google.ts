import { FAMILY_DATA, googleClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, versionOfId, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES, withSearch, type ModelInfo } from './types.ts'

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

/**
 * The model the core's Google provider grounds with by default (`SEARCH_GOOGLE_DEFAULT_MODEL`,
 * `tests/search.test.ts` keeps the two equal): the cheapest that answered a grounded search -
 * on older accounts. Measured 2026-11-29 with five free-tier keys: it (and gemini-2.5-flash)
 * grounded on three and answered 404 "no longer available to new users" on the two newest; every
 * 3.x model (3.1 / 3.5 Flash-Lite, 3.8 Flash, 3 Flash preview, flash-lite-latest) answered 429
 * on all five with grounding and 200 without it. The listing names all of them on every key, so
 * the app cannot tell beforehand: a 404 or a 429 is said in the chat, with the model, and the
 * person picks another (Settings: Web search) - never switched silently.
 */
export const GOOGLE_SEARCH_DEFAULT = 'gemini-2.5-flash-lite'

/** The Gemini text models (not images, speech, live, embeddings or tools of their own). */
const googleGrounds = (m: ModelInfo): boolean =>
  /^gemini-/.test(m.id) &&
  m.tools &&
  !FAMILY_DATA.google.nonChat.test(m.id) &&
  !/omni|customtools|transcribe|^gemini-4-/.test(m.id)

export const google: ProviderDef = {
  id: 'google',
  label: 'Google AI',
  blurb: 'prov.google',
  keyUrl: 'https://aistudio.google.com/apikey',
  fields: apiKeyField('AIza…'),
  capabilities: withSearch(CHAT_AND_IMAGES),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/google.ts')).listGoogle(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch })(modelId)
  },
  classify: (m) => googleClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.google.nonChat.test(m.id),
  isUnavailable: googleUnavailable,
  // Google Search through Gemini grounding: the core's built-in provider (`search.provider:
  // 'google'`), a separate generateContent call with the query only. No `api` here.
  search: {
    is: googleGrounds,
    // The measured default first; then Flash-Lite before Flash before Pro (the price); a
    // released model before a preview or a `-latest` alias; then the newest.
    // A key that is refused as a key (Google answers 400 `API_KEY_INVALID`, not a 401).
    failure: ({ body }) => {
      const details = errorObjectOf(body)?.details
      return Array.isArray(details) &&
        details.some((d) => KEY_REASONS.has(String((obj(d) ?? {}).reason)))
        ? 'refused'
        : undefined
    },
    rank: (m) => [
      m.id === GOOGLE_SEARCH_DEFAULT ? 1 : 0,
      /flash-lite/.test(m.id) ? 3 : /flash/.test(m.id) ? 2 : 1,
      /preview|exp|latest/.test(m.id) ? 0 : 1,
      ...versionOfId(m.id),
    ],
  },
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
    // A Gemini image model takes pictures with the prompt and edits or composes from them
    // (Google's image generation docs, read 2026-11-29: up to 14 reference images for Gemini 3.1
    // Flash Image and 3 Pro Image - objects, characters, style; the Lite model takes them too, "not
    // optimized for multiple reference inputs"). `@ai-sdk/google` 4.0.128 declares it only for the
    // ids it knows (`gemini-2.5-flash-image`, `gemini-3-pro-image-preview`,
    // `gemini-3.1-flash-image-preview`, `gemini-nano-banana-2.1`): a released id would be "unknown".
    references: (m) => /^gemini-.*image/.test(m.id),
    build: async (modelId, credential) => {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch }).image(
        modelId,
      )
    },
  },
}
