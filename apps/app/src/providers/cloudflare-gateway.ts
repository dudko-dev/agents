import { FAMILY_DATA, gatewayClass } from '../models/families.ts'
import type { ProviderDef } from './def.ts'
import { ProviderError, type ProviderErrorCode } from './errors.ts'
import { providerFetch } from './http.ts'
import { checkGatewayUrl, type LocalUrlProblem } from './local-url.ts'
import {
  guardedFetch,
  headerValueAllowed,
  hideSecrets,
  local,
  withoutSecrets,
  type AnyFetch,
} from './local.ts'
import {
  CHAT_AND_IMAGES,
  withEmbeddings,
  withVoice,
  type Credential,
  type CredentialField,
} from './types.ts'
import type { FailedCall } from './unavailable.ts'

/**
 * "Cloudflare AI Gateway": the person's own gateway, called straight from the page. Two routes
 * under its one address (developers.cloudflare.com/ai-gateway, read 2026-12-26):
 *
 * - chat and embeddings on the OpenAI-compatible endpoint, `<gateway>/compat`, with the ids
 *   `<gateway>/compat/models` lists (`<provider>/<model>`);
 * - pictures, speech and speech to text on the Workers AI route, `<gateway>/workers-ai/<model>` -
 *   the compatible endpoint refuses those (400, `AiGatewayError` 2019). The app's own adapters
 *   are in `cloudflare-gateway-media.ts`.
 *
 * The keys of the vendors are stored at the gateway (or it bills the account), so the app holds no
 * vendor key: only, when the gateway asks for them, its token (`cf-aig-authorization`, an
 * authenticated gateway) and a Cloudflare Access service token (`CF-Access-Client-Id` and
 * `CF-Access-Client-Secret`). They go to the gateway's address and nowhere else (`guardedFetch`),
 * and are taken out of anything it answers with before it is shown (`withoutSecrets`).
 *
 * A browser can call a gateway on the person's own domain that allows this site. Cloudflare's own
 * host (`gateway.ai.cloudflare.com`) answers a browser's preflight 401 without CORS headers
 * (checked 2026-12-26), so it cannot be called from a page.
 */

export const GATEWAY_DOCS_URL = 'https://developers.cloudflare.com/ai-gateway/'

/**
 * The Workers AI picture models offered on every gateway: the listing names none. Each takes
 * `{ prompt }` as JSON (their pages, read 2026-12-26; the FLUX.2 models ask for a multipart body
 * and are not here). The first is the app's pick.
 */
export const GATEWAY_PICTURE_MODELS: readonly string[] = [
  '@cf/black-forest-labs/flux-1-schnell',
  '@cf/leonardo/lucid-origin',
  '@cf/leonardo/phoenix-1.0',
]

export const GATEWAY_FIELDS: CredentialField[] = [
  {
    name: 'baseUrl',
    label: 'cfg.address',
    secret: false,
    required: true,
    placeholder: 'https://ai.example.com',
    hint: 'cfg.addressHint',
  },
  { name: 'apiKey', label: 'cfg.token', secret: true, required: false, hint: 'cfg.tokenHint' },
  {
    name: 'accessClientId',
    label: 'cfg.accessId',
    secret: true,
    required: false,
    hint: 'cfg.accessIdHint',
  },
  {
    name: 'accessClientSecret',
    label: 'cfg.accessSecret',
    secret: true,
    required: false,
    hint: 'cfg.accessSecretHint',
  },
  {
    name: 'imageModel',
    label: 'cfg.imageModel',
    secret: false,
    required: false,
    placeholder: '@cf/black-forest-labs/flux-1-schnell',
    hint: 'cfg.imageModelHint',
  },
]

const URL_CODES: Record<LocalUrlProblem, ProviderErrorCode> = {
  invalid: 'cf-url-invalid',
  scheme: 'local-url-scheme',
  'insecure-host': 'local-url-insecure',
  userinfo: 'local-url-userinfo',
  query: 'local-url-query',
}

/** The gateway's base address, checked where every URL is made. */
export const gatewayRootOf = (credential: Credential): string => {
  const checked = checkGatewayUrl(credential.baseUrl ?? '')
  if (!checked.ok) throw new ProviderError(URL_CODES[checked.problem])
  return checked.url
}

/** The gateway's OpenAI-compatible endpoint (chat, embeddings, the listing). */
export const gatewayCompatOf = (credential: Credential): string =>
  `${gatewayRootOf(credential)}/compat`

/** The gateway token as typed, a pasted `Bearer ` taken off. */
const tokenOf = (credential: Credential): string =>
  (credential.apiKey ?? '').trim().replace(/^bearer\s+/i, '')

/**
 * The headers a request to the gateway carries: its token and the Access service token, each only
 * when given - and the service token's two halves only together. No `Authorization`: the vendors'
 * keys are the gateway's.
 */
export const gatewayHeadersOf = (credential: Credential): Record<string, string> => {
  const token = tokenOf(credential)
  const id = (credential.accessClientId ?? '').trim()
  const secret = (credential.accessClientSecret ?? '').trim()
  if (Boolean(id) !== Boolean(secret)) throw new ProviderError('cf-access-pair')
  const headers: Record<string, string> = {
    ...(token ? { 'cf-aig-authorization': `Bearer ${token}` } : {}),
    ...(id ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {}),
  }
  for (const [name, value] of Object.entries(headers))
    if (!headerValueAllowed(value)) throw new ProviderError('local-header', undefined, { name })
  return headers
}

/** What of the connection is secret: never in an error. */
const secretsOf = (credential: Credential): string[] =>
  [
    tokenOf(credential),
    (credential.accessClientId ?? '').trim(),
    (credential.accessClientSecret ?? '').trim(),
  ].filter(Boolean)

/** The page's `fetch` for this gateway only, its headers on it and its secrets out of refusals. */
export const gatewayFetch = (
  credential: Credential,
  fetchImpl: AnyFetch = providerFetch,
): AnyFetch =>
  withoutSecrets(
    guardedFetch(gatewayRootOf(credential), fetchImpl, gatewayHeadersOf(credential)),
    secretsOf(credential),
  )

/**
 * A Workers AI model's id as the native route takes it: `@cf/…` (a listed `workers-ai/@cf/…`
 * without its prefix). Undefined for anything else - no segment may start with a dot, so an id
 * never leaves the route.
 */
export const workersModelOf = (id: string): string | undefined => {
  const model = id.trim().replace(/^workers-ai\//, '')
  return /^@(?:cf|hf)\/[\w-][\w.-]*\/[\w-][\w.-]*$/.test(model) ? model : undefined
}

/** The native URL of a Workers AI model: the `@` and the slashes as they are. */
export const gatewayModelUrl = (credential: Credential, id: string): string => {
  const model = workersModelOf(id)
  if (!model) throw new ProviderError('cf-model')
  return `${gatewayRootOf(credential)}/workers-ai/${model}`
}

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/**
 * A chat request as Workers AI takes it: a message's content is a string there, so parts that are
 * text only are joined into one, and on a Workers AI model the `null` an assistant's tool call is
 * sent with becomes ''. A content with a picture or a file goes as it is: a model that reads none
 * refuses it in its own words.
 */
export const gatewayRequestBody = (args: Record<string, unknown>): Record<string, unknown> => {
  if (!Array.isArray(args.messages)) return args
  const workers = String(args.model ?? '').startsWith('workers-ai/')
  return {
    ...args,
    messages: args.messages.map((raw) => {
      const message = asObject(raw)
      const { content } = message
      if (workers && content === null) return { ...message, content: '' }
      if (!Array.isArray(content)) return raw
      const texts = content.map((part) => {
        const p = asObject(part)
        return p.type === 'text' && typeof p.text === 'string' ? p.text : undefined
      })
      return texts.includes(undefined) ? raw : { ...message, content: texts.join('\n\n') }
    }),
  }
}

/**
 * The errors an answer of Workers AI or of the gateway holds: at the top of the body on `/compat`
 * (`internalCode`, `message`), in its `errors` / `error` list on the native route (`code`).
 */
const errorsOf = (body: unknown): { code: number; message: string }[] => {
  const top = asObject(body)
  const listed = [top.errors, top.error].flatMap((v) => (Array.isArray(v) ? v : []))
  return [top, ...listed].map((raw) => {
    const e = asObject(raw)
    return { code: Number(e.internalCode ?? e.code), message: String(e.message ?? '') }
  })
}

/**
 * A model that is gone for good, as Workers AI says it: retired (410, code 5028) or no such model
 * (5007). `/compat/models` goes on listing such ids.
 */
export const gatewayModelGone = (call: FailedCall): boolean =>
  call.statusCode === 410 || errorsOf(call.body).some((e) => [5007, 5028].includes(e.code))

/**
 * A model behind a licence the account has not accepted (403, code 5016 "Model Agreement"). The
 * answer asks for the prompt `agree`: accepting is the person's act, and the app never sends it.
 * A 403 without the code or those words is the key's refusal, and stays one.
 */
export const gatewayModelGated = (call: FailedCall): boolean =>
  errorsOf(call.body).some(
    (e) => e.code === 5016 || (call.statusCode === 403 && /\bModel Agreement\b/.test(e.message)),
  )

/** The media adapters' code: a lazy chunk. */
const media = () => import('./cloudflare-gateway-media.ts')

/** A media adapter of one Workers AI model: its URL, the gateway's `fetch`, what to hide. */
const nativeOf = (modelId: string, credential: Credential) => ({
  modelId,
  url: gatewayModelUrl(credential, modelId),
  fetch: gatewayFetch(credential),
  hide: (text: string) => hideSecrets(text, secretsOf(credential)),
})

const builtinAt = (id: string): number => GATEWAY_PICTURE_MODELS.indexOf(workersModelOf(id) ?? '')

export const cloudflareGateway: ProviderDef = {
  id: 'cloudflare-gateway',
  label: 'Cloudflare AI Gateway',
  blurb: 'prov.cloudflareGateway',
  keyUrl: GATEWAY_DOCS_URL,
  fields: GATEWAY_FIELDS,
  form: {
    test: true,
    help: 'gateway',
    shownAddress: (credential) => {
      const checked = checkGatewayUrl(credential.baseUrl ?? '')
      return checked.ok ? checked.url : (credential.baseUrl ?? '')
    },
  },
  capabilities: withEmbeddings(withVoice(CHAT_AND_IMAGES)),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/cloudflare-gateway.ts')).listGateway(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const baseURL = gatewayCompatOf(credential)
    const fetch = gatewayFetch(credential)
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
    return createOpenAICompatible({
      name: 'cloudflare-gateway',
      baseURL,
      fetch,
      includeUsage: true,
      transformRequestBody: gatewayRequestBody,
    }).chatModel(modelId)
  },
  classify: (m) => gatewayClass(m.id),
  isChat: (m) =>
    !m.image && !m.speech && !m.audio && !m.embedding && !FAMILY_DATA.local.nonChat.test(m.id),
  // The gateway's own refusals (`AiGatewayError`: 2008 unknown provider or model, 2020 the
  // provider does not do this, 2049 no key of that provider and no unified billing) and Workers
  // AI's of a model that is gone; else what an OpenAI-compatible server says of a model it does
  // not have.
  isUnavailable: (call) => gatewayModelGone(call) || local.isUnavailable(call),
  isGone: gatewayModelGone,
  isGated: gatewayModelGated,
  image: {
    onlyListed: true,
    is: (m) => m.image === true,
    // The model typed in the form, then the built-in ones in their order.
    rank: (m) => [m.preferred ? 1 : 0, -builtinAt(m.id)],
    references: () => false,
    build: async (modelId, credential) =>
      (await media()).gatewayImageModel(nativeOf(modelId, credential)),
  },
  // Deepgram's voices on Workers AI (`aura-1`, `aura-2-en`, `aura-2-es`), where the listing has
  // one. Each speaks with its own default speaker: the speakers differ from model to model.
  speech: {
    onlyListed: true,
    is: (m) => m.speech === true,
    rank: (m) => [/aura-2-en$/.test(m.id) ? 2 : /aura-1$/.test(m.id) ? 1 : 0],
    build: async (modelId, credential) =>
      (await media()).gatewaySpeechModel(nativeOf(modelId, credential)),
    voices: [],
    defaultVoice: '',
    format: 'mp3',
    cost: 'voice.ttsCostCloudflare',
  },
  // Whisper large v3 turbo alone takes the recording inside JSON; the other speech-to-text models
  // of Workers AI ask for a raw body, which a gateway with unified billing refuses (7003).
  transcription: {
    is: (m) => m.audio === true,
    rank: () => [0],
    build: async (modelId, credential) =>
      (await media()).gatewayTranscriptionModel(nativeOf(modelId, credential)),
    cost: 'voice.sttCostCloudflare',
  },
  embeddings: {
    is: (m) => m.embedding === true,
    // BGE-M3 (multilingual, on Workers AI) before OpenAI's small one; else the person chooses.
    rank: (m) => [/\/bge-m3$/.test(m.id) ? 2 : /\/text-embedding-3-small$/.test(m.id) ? 1 : 0],
    defaultable: (m) => /\/(?:bge-m3|text-embedding-3-small)$/.test(m.id),
    maxPerCall: 32,
    dimensions: () => undefined,
    price: () => undefined,
    build: async (modelId, credential) => {
      const baseURL = gatewayCompatOf(credential)
      const fetch = gatewayFetch(credential)
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({ name: 'cloudflare-gateway', baseURL, fetch }).embeddingModel(
        modelId,
      )
    },
  },
}
