import { FAMILY_DATA, googleClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, versionOfId, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES, withEmbeddings, withSearch, withVoice, type ModelInfo } from './types.ts'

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

/** The size of the vectors asked of a Gemini embedding model (`outputDimensionality`). */
export const GOOGLE_EMBEDDING_DIMENSIONS = 768

/** The Gemini text models (not images, speech, live, embeddings or tools of their own). */
const googleGrounds = (m: ModelInfo): boolean =>
  /^gemini-/.test(m.id) &&
  m.tools &&
  !FAMILY_DATA.google.nonChat.test(m.id) &&
  !/omni|customtools|transcribe|^gemini-4-/.test(m.id)

/**
 * The Gemini API's own voices (ai.google.dev/gemini-api/docs/speech-generation, read
 * 2026-11-29): the prebuilt voices its TTS models take.
 */
export const GOOGLE_VOICES = [
  'Kore',
  'Puck',
  'Zephyr',
  'Charon',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
] as const

/**
 * Speech to text: the Gemini transcription models (`gemini-3.5-transcribe`, the Interactions
 * API's `POST /v1beta/interactions` - its preflight answers the page's origin with `content-type,
 * x-goog-api-key`, checked with curl 2026-11-29; a real transcription of a WebM / Opus and an MP4 /
 * AAC recording answered on a free-tier key that day). Not the `-live` ones: they stream over a
 * WebSocket. Text to speech: the Gemini TTS models (`generateContent` with audio out, a WAV).
 */
const googleTranscribes = (m: ModelInfo): boolean =>
  /^gemini-[\w.-]*transcribe/.test(m.id) && !/live/.test(m.id)
const googleSpeaks = (m: ModelInfo): boolean => /^gemini-[\w.-]*-tts\b/.test(m.id)

/**
 * The Gemini models that take thinking level `xhigh`: `@ai-sdk/google`'s own rule
 * (`googleModelCapabilities`' `reasoning.efforts`; `tests/thinking-levels.test.ts` holds this to
 * it for every model the SDK lists).
 */
export const GOOGLE_XHIGH = /(^|[/.])gemini-4-(?:hydrogen|neon)(?:-|$)/i

export const google: ProviderDef = {
  id: 'google',
  label: 'Google AI',
  blurb: 'prov.google',
  keyUrl: 'https://aistudio.google.com/apikey',
  fields: apiKeyField('AIza…'),
  capabilities: withEmbeddings(withVoice(withSearch(CHAT_AND_IMAGES))),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/google.ts')).listGoogle(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch })(modelId)
  },
  classify: (m) => googleClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.google.nonChat.test(m.id),
  // Extra high only on the models `@ai-sdk/google` lists with it (`GOOGLE_XHIGH`); no Max.
  thinkingAbove: (id) => (GOOGLE_XHIGH.test(id) ? ['xhigh'] : []),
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
  transcription: {
    is: googleTranscribes,
    // A released model before a preview; then the newest.
    rank: (m) => [/preview|exp/.test(m.id) ? 0 : 1, ...versionOfId(m.id)],
    build: async (modelId, credential) => {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({
        apiKey: credential.apiKey,
        fetch: providerFetch,
      }).transcription(modelId)
    },
    cost: 'voice.sttCostGoogle',
  },
  speech: {
    is: googleSpeaks,
    // A released model before a preview; Flash-Lite (the cheapest) before Flash before Pro;
    // then the newest.
    rank: (m) => [
      /preview|exp/.test(m.id) ? 0 : 1,
      /flash-lite/.test(m.id) ? 3 : /flash/.test(m.id) ? 2 : 1,
      ...versionOfId(m.id),
    ],
    build: async (modelId, credential) => {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({ apiKey: credential.apiKey, fetch: providerFetch }).speech(
        modelId,
      )
    },
    voices: GOOGLE_VOICES,
    defaultVoice: 'Kore',
    // Gemini 2.5 / 3.1 TTS take their input as a PROMPT (the SDK puts this before the text,
    // `${it}: text`): an answer ending in "tell me and I will fix it" can be answered, not read.
    // 3.8 takes a TRANSCRIPT (the text is read; `instructions` would become its speaking style).
    instructions: (id) =>
      /^gemini-(2\.5|3\.1)-/.test(id)
        ? 'Read the following text aloud exactly as written, word for word, in the language it is written in. Do not answer it, comment on it, translate it or add anything'
        : undefined,
    cost: 'voice.ttsCostGoogle',
  },
  // "Search by meaning": the Gemini embedding models the listing keeps (`embedContent`), through
  // `batchEmbedContents` (its preflight answers the page's origin with `content-type,
  // x-goog-api-key`, checked with curl 2026-11-29). 768 dimensions: both models are trained so a
  // shorter vector keeps the meaning (Matryoshka; 768 is one of the sizes Google recommends) - a
  // quarter of 3,072 on the device. Prices from the Gemini API's pricing, read 2026-11-29.
  embeddings: {
    is: (m) => m.embedding === true && /^gemini-embedding-/.test(m.id),
    // A released model before a preview; then the cheaper (001) before the newer.
    rank: (m) => [/preview|exp/.test(m.id) ? 0 : 1, m.id === 'gemini-embedding-001' ? 1 : 0],
    // `batchEmbedContents` takes 100 texts (`@ai-sdk/google`'s bound).
    maxPerCall: 100,
    dimensions: () => GOOGLE_EMBEDDING_DIMENSIONS,
    // gemini-embedding-001 reads a task type: the index's texts as documents, a search as a query.
    options: (id, purpose) =>
      id === 'gemini-embedding-001'
        ? { google: { taskType: purpose === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' } }
        : undefined,
    price: (id) =>
      id === 'gemini-embedding-001' ? 0.15 : /^gemini-embedding-2/.test(id) ? 0.2 : undefined,
    build: async (modelId, credential) => {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
      return createGoogleGenerativeAI({
        apiKey: credential.apiKey,
        fetch: providerFetch,
      }).embeddingModel(modelId)
    },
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
