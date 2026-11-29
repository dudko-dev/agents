import { qwenClass } from '../models/families.ts'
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
import { CHAT_ONLY, withEmbeddings, withSearch, type Credential } from './types.ts'

/**
 * Alibaba Cloud Model Studio's OpenAI-compatible endpoints (the DashScope domains). A key is
 * made in one region and works only there. US (Virginia) is not offered: its DashScope host
 * answers a browser's preflight for `/chat/completions` with 401 and no CORS headers
 * (checked 2026-11-28), and the app never routes around a provider that refuses browsers.
 */
export const QWEN_REGIONS: readonly Region[] = [
  {
    value: 'intl',
    label: 'region.singapore',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  },
  {
    value: 'cn',
    label: 'region.beijing',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
]

export const qwenBaseUrl = (credential: Credential): string =>
  regionBaseUrl(QWEN_REGIONS, credential)

/**
 * Model Studio's JSON mode refuses a request whose messages do not contain the word "JSON"
 * ("JSON mode": `'messages' must contain the word 'json'`). When a call asks for a JSON object
 * and no message says the word, the system message says it.
 */
export const qwenRequestBody = (args: Record<string, unknown>): Record<string, unknown> => {
  const format = args.response_format as { type?: unknown } | undefined
  if (format?.type !== 'json_object' || /json/i.test(JSON.stringify(args.messages ?? '')))
    return args
  const messages = Array.isArray(args.messages) ? args.messages : []
  return { ...args, messages: [{ role: 'system', content: 'Reply in JSON.' }, ...messages] }
}

/** The codes that say "this key cannot use this model" (Model Studio's "Error messages"). */
const MODEL_CODES = new Set([
  'model_not_found',
  'ModelNotFound',
  'Model.AccessDenied',
  'Endpoint.AccessDenied',
  'AllocationQuota.FreeTierOnly',
])

export const qwen: ProviderDef = {
  id: 'qwen',
  label: 'Qwen',
  blurb: 'prov.qwen',
  keyUrl: 'https://www.alibabacloud.com/help/en/model-studio/get-api-key',
  fields: [...apiKeyField('sk-…'), regionField(QWEN_REGIONS)],
  capabilities: withEmbeddings(withSearch(CHAT_ONLY)),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/qwen.ts')).listQwen(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
    return createOpenAICompatible({
      name: 'qwen',
      baseURL: qwenBaseUrl(credential),
      apiKey: credential.apiKey,
      fetch: providerFetch,
      // The usage of a streamed answer arrives only when asked for (`stream_options`).
      includeUsage: true,
      transformRequestBody: qwenRequestBody,
    }).chatModel(modelId)
  },
  classify: (m) => qwenClass(m.id),
  // `tools` comes from the family data (`qwenFacts`): the listing has ids only.
  isChat: (m) => m.tools,
  // Model Studio's web search through its Responses API (`search/responses.ts`), at the
  // region's own host: the Qwen3.5-3.8 and Qwen4 text models (Max / Plus / Flash), and Beijing's
  // qwen-max / -plus / -flash (alibabacloud.com/help/en/model-studio/web-search, read 2026-11-29).
  search: {
    is: (m) => /^qwen(?:4|3\.[5-9])?-(?:max|plus|flash)$/.test(m.id),
    // Flash before Plus before Max (the price); then the newest.
    rank: (m) => [
      /flash/.test(m.id) ? 3 : /plus/.test(m.id) ? 2 : 1,
      ...versionOfId(m.id.replace(/^qwen-/, 'qwen0-')),
    ],
    api: async () =>
      (await import('./search/responses.ts')).responsesSearch({
        base: (call) => qwenBaseUrl(call.credential),
        vendor: 'Qwen',
      }),
  },
  // "Search by meaning": the OpenAI-compatible `POST /compatible-mode/v1/embeddings` at the
  // region's own host (both hosts answer a browser's preflight - `*`, `authorization,
  // content-type` - checked with curl 2026-11-29). text-embedding-v3 / v4 (Model Studio's
  // "Embedding" docs, read 2026-11-29): at most 10 texts a request, `dimensions` 768 among the
  // sizes they take; about $0.07 per million tokens (Singapore). The listing's other embedding
  // models (multimodal, `qwen…-text-embedding`) are not offered: their docs give another request.
  embeddings: {
    is: (m) => /^text-embedding-v[34]$/.test(m.id),
    rank: (m) => [...versionOfId(m.id.replace(/^text-embedding-v/, ''))],
    maxPerCall: 10,
    dimensions: () => 768,
    price: () => 0.072,
    build: async (modelId, credential) => {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({
        name: 'qwen',
        baseURL: qwenBaseUrl(credential),
        apiKey: credential.apiKey,
        fetch: providerFetch,
      }).embeddingModel(modelId)
    },
  },
  // `{ error: { message, type, param, code }, request_id }`.
  isUnavailable: ({ statusCode, body }) => {
    if (statusCode !== 403 && statusCode !== 404) return false
    const error = errorObjectOf(body)
    return [error?.code, error?.type].some((w) => typeof w === 'string' && MODEL_CODES.has(w))
  },
  explain: (statusCode, word) => {
    // An account in arrears is refused with a 400, not a 402.
    if (statusCode === 400 && word === 'Arrearage') return 'no-balance'
    if (
      statusCode === 400 &&
      (word === 'data_inspection_failed' || word === 'DataInspectionFailed')
    )
      return 'content-filter'
    return undefined
  },
}
