import { FAMILY_DATA, openaiClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, versionOfId, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_AND_IMAGES, withEmbeddings, withSearch, withVoice } from './types.ts'

/** The API the app's chat and search call. */
export const OPENAI_BASE_URL = 'https://api.openai.com/v1'

/**
 * The models the Responses API's `web_search` takes (developers.openai.com/api/docs/guides/
 * tools-web-search, read 2026-11-29): GPT-4o, GPT-4.1 and GPT-5 and later, o3 / o4-mini; not the
 * nano models, the search-preview models of Chat Completions, Pro, Codex or the chat aliases.
 */
const OPENAI_SEARCHES = /^(?:gpt-(?:4\.1|4o|[5-9])|o[34])(?:[.-]|$)/
const OPENAI_NOT_SEARCH =
  /nano|pro|codex|chat-latest|search|realtime|audio|tts|transcribe|image|instruct/
/**
 * Speech to text and text to speech (developers.openai.com/api/docs/guides/speech-to-text and
 * text-to-speech, read 2026-11-29; CORS: `POST /v1/audio/transcriptions` and `/v1/audio/speech`
 * answer a browser's preflight with the page's origin, checked with curl that day): the
 * `*-transcribe` models and `whisper-1`; the `*-tts` models and `tts-1` / `tts-1-hd`. Not the
 * diarizing one (it answers speaker turns, not a text) and not a live or realtime one (a
 * streaming session, which the file endpoint does not serve). OpenAI retires these models: only
 * what the key's list has is used, and a call that is refused moves to the next
 * (`agent/voice.ts`).
 */
const OPENAI_TRANSCRIBES = (id: string): boolean =>
  (/^gpt-[\w.-]*transcribe(?:-\d{4}-\d{2}-\d{2})?$/.test(id) &&
    !/diarize|live|realtime/.test(id)) ||
  id === 'whisper-1'
/** The file model the others give way to (`response_format` json only, $0.0045 a minute). */
const OPENAI_TRANSCRIBE_FIRST = /^gpt-transcribe(?:-\d{4}-\d{2}-\d{2})?$/
const OPENAI_SPEAKS = (id: string): boolean =>
  /^gpt-[\w.-]*-tts(?:-\d{4}-\d{2}-\d{2})?$/.test(id) || /^tts-1(?:-hd)?$/.test(id)
/** The voices every OpenAI speech model takes (`tts-1` has fewer than the gpt ones). */
export const OPENAI_VOICES = [
  'alloy',
  'ash',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
] as const

/** The embedding models (developers.openai.com/api/docs/guides/embeddings, read 2026-11-29). */
const OPENAI_EMBEDS = /^text-embedding-(?:3-small|3-large|ada-002)$/
/** US dollars per million input tokens (OpenAI's pricing, read 2026-11-29). */
const OPENAI_EMBEDDING_PRICE: Record<string, number> = {
  'text-embedding-3-small': 0.02,
  'text-embedding-3-large': 0.13,
  'text-embedding-ada-002': 0.1,
}

/** A reasoning model (GPT-5 and later, the o series): it takes a reasoning effort. */
const reasons = (id: string): boolean => /^(?:gpt-[5-9]|o\d)/.test(id)

export const openai: ProviderDef = {
  id: 'openai',
  label: 'OpenAI',
  blurb: 'prov.openai',
  keyUrl: 'https://platform.openai.com/api-keys',
  fields: apiKeyField('sk-…'),
  capabilities: withEmbeddings(withVoice(withSearch(CHAT_AND_IMAGES))),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/openai.ts')).listOpenAI(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createOpenAI } = await import('@ai-sdk/openai')
    return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch })(modelId)
  },
  classify: (m) => openaiClass(m.id),
  isChat: (m) => m.tools && !FAMILY_DATA.openai.nonChat.test(m.id),
  // `{ error: { message, type, param, code } }`.
  // Extra high and Max (the SDK's `reasoning`, OpenAI's `reasoning_effort`): a model without one
  // gets the nearest it has, with a warning (Max is its highest, Extra high on GPT-5.2).
  thinkingAbove: () => ['xhigh', 'max'],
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
  // The Responses API's hosted web search, in a request of its own (`search/responses.ts`).
  search: {
    is: (m) => OPENAI_SEARCHES.test(m.id) && !OPENAI_NOT_SEARCH.test(m.id),
    // A mini before the full model (the price); a reasoning model before one without (its
    // searches cost $10 per 1,000, not $25); then the newest.
    rank: (m) => [/mini/.test(m.id) ? 1 : 0, reasons(m.id) ? 1 : 0, ...versionOfId(m.id)],
    api: async () =>
      (await import('./search/responses.ts')).responsesSearch({
        base: () => OPENAI_BASE_URL,
        vendor: 'OpenAI',
        // A search is forced; a reasoning model thinks briefly (web search needs more than
        // `minimal`); the response is not stored at OpenAI.
        extra: (model) => ({
          tool_choice: 'required',
          store: false,
          ...(reasons(model) ? { reasoning: { effort: 'low' } } : {}),
        }),
      }),
  },
  // The audio API (multipart upload of the recording; a JSON request for speech).
  transcription: {
    is: (m) => OPENAI_TRANSCRIBES(m.id),
    // `gpt-transcribe` first; then a mini (the cheapest), a gpt model before whisper-1, the newest.
    rank: (m) =>
      OPENAI_TRANSCRIBE_FIRST.test(m.id)
        ? [1]
        : [0, /mini/.test(m.id) ? 1 : 0, m.id.startsWith('gpt-') ? 1 : 0, ...versionOfId(m.id)],
    build: async (modelId, credential) => {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch }).transcription(
        modelId,
      )
    },
    cost: 'voice.sttCostOpenai',
  },
  speech: {
    is: (m) => OPENAI_SPEAKS(m.id),
    // A gpt model (it follows the voice's tone) and its mini first; tts-1 before tts-1-hd.
    rank: (m) => [
      m.id.startsWith('gpt-') ? 1 : 0,
      /mini/.test(m.id) ? 1 : 0,
      /-hd/.test(m.id) ? 0 : 1,
      ...versionOfId(m.id),
    ],
    build: async (modelId, credential) => {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch }).speech(modelId)
    },
    voices: OPENAI_VOICES,
    defaultVoice: 'alloy',
    format: 'mp3',
    cost: 'voice.ttsCostOpenai',
  },
  // "Search by meaning": `POST /v1/embeddings` (its preflight answers the page's origin with
  // `authorization, content-type`, checked with curl 2026-11-29). The text-embedding-3 models take
  // `dimensions` (768: a shorter vector of the same model, as OpenAI documents); ada-002 does not
  // (1,536). Prices from OpenAI's pricing page, read 2026-11-29.
  embeddings: {
    is: (m) => OPENAI_EMBEDS.test(m.id),
    // small (the cheapest, $0.02) before large before ada-002.
    rank: (m) => [/-3-small$/.test(m.id) ? 2 : /-3-large$/.test(m.id) ? 1 : 0],
    maxPerCall: 2048,
    dimensions: (id) => (/^text-embedding-3-/.test(id) ? 768 : undefined),
    price: (id) => OPENAI_EMBEDDING_PRICE[id],
    build: async (modelId, credential) => {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch }).embeddingModel(
        modelId,
      )
    },
  },
  image: {
    is: (m) => /^(gpt-image-|dall-e-)/.test(m.id),
    // GPT Image before DALL·E; the full model before its mini; then the newest.
    rank: (m) => [
      m.id.startsWith('gpt-image-') ? 2 : 1,
      /mini|nano/.test(m.id) ? 0 : 1,
      ...versionOfId(m.id),
    ],
    // GPT Image takes reference pictures through the image edits endpoint (OpenAI's API reference,
    // "Create image edit", read 2026-11-29: GPT Image models, up to 16 images); `@ai-sdk/openai`
    // 4.0.125 sends them there (`supportsFileInputs` true for the gpt-image ids it lists). Not
    // DALL·E: DALL·E 3 has no edits, and DALL·E 2's edit takes one square PNG whose transparent
    // part it repaints - not a reference.
    references: (m) => /^gpt-image-/.test(m.id),
    build: async (modelId, credential) => {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey: credential.apiKey, fetch: providerFetch }).image(modelId)
    },
  },
}
