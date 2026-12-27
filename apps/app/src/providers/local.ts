import { FAMILY_DATA, localClass } from '../models/families.ts'
import type { ProviderDef } from './def.ts'
import { errorObjectOf, versionOfId } from './def.ts'
import { ProviderError, type ProviderErrorCode } from './errors.ts'
import { probeNoCors, providerFetch, type Fetch } from './http.ts'
import {
  addressSpaceOf,
  checkLocalUrl,
  isUnderBase,
  type AddressSpace,
  type LocalUrlProblem,
} from './local-url.ts'
import { serverKindName, serverName } from './servers.ts'
import {
  CHAT_AND_IMAGES,
  type Credential,
  type CredentialField,
  type ServerProviderId,
} from './types.ts'

/** Chat, images and speech (read aloud) - each of the last two only with a listed model. */
const LOCAL_CAPABILITIES = { ...CHAT_AND_IMAGES, speech: true } as const

/**
 * "Local server": the person's own OpenAI-compatible server - Ollama, LM Studio, llama.cpp's
 * `llama-server`, vLLM, or any other - called straight from the page, like every provider (no
 * relay). Usually on this device (`http://localhost:<port>`, no key: nothing leaves the machine);
 * any https server works too. The base URL is checked where every URL is made (`localBaseUrlOf`,
 * `local-url.ts`), and the key - optional - goes only to that base URL (`guardedFetch`).
 *
 * What its models can do is unknown, so the person says it in the form, and the defaults are the
 * safe ones: tool calls through the core's prompted JSON (`tools: 'prompted'`: a model or a server
 * without function calling still works), no pictures, and the window the listing gives, else
 * `LOCAL_DEFAULT_WINDOW`.
 */

/**
 * The window when neither the person nor the listing says one: Ollama's own default on a machine
 * with less than 24 GiB of VRAM (docs.ollama.com/context-length, read 2026-11-30: 4k under 24 GiB,
 * 32k up to 48 GiB, 256k above). Never more than the server may really use - what Ollama does with
 * a prompt past its window (drop or cut, silently or not) is NOT checked here; the form asks for
 * the window the server was started with.
 */
export const LOCAL_DEFAULT_WINDOW = 4096
/** The bounds of a window a person may type. */
export const LOCAL_WINDOW_RANGE = { min: 2048, max: 10_000_000 } as const

/**
 * The window the form once asked for, for every model of the server: now each model's fine
 * settings (`agent/tuning.ts`). A stored credential or a backup that still has it is moved when
 * the app starts (`state/vault.ts`' `moveServerWindow`); until then the listing reads it.
 */
export const LOCAL_WINDOW_FIELD: CredentialField = {
  name: 'window',
  label: 'key.window',
  secret: false,
  required: false,
  numeric: true,
}

/** The form's fields: the address, an optional key, and what the models can do. */
export const LOCAL_FIELDS: CredentialField[] = [
  {
    name: 'baseUrl',
    label: 'key.baseUrl',
    secret: false,
    required: true,
    placeholder: 'http://localhost:11434/v1',
    hint: 'key.baseUrlHint',
  },
  {
    name: 'apiKey',
    label: 'key.apiKeyOptional',
    secret: true,
    required: false,
    hint: 'key.apiKeyOptionalHint',
  },
  {
    name: 'tools',
    label: 'key.tools',
    secret: false,
    required: true,
    defaultValue: 'prompted',
    hint: 'key.toolsHint',
    options: [
      { value: 'prompted', label: 'opt.toolsPrompted' },
      { value: 'native', label: 'opt.toolsNative' },
    ],
  },
  {
    name: 'images',
    label: 'key.images',
    secret: false,
    required: true,
    defaultValue: 'no',
    options: [
      { value: 'no', label: 'opt.imagesNo' },
      { value: 'yes', label: 'opt.imagesYes' },
    ],
  },
  {
    name: 'imageModel',
    label: 'key.imageModel',
    secret: false,
    required: false,
    placeholder: 'x/z-image-turbo',
    hint: 'key.imageModelHint',
  },
  {
    name: 'imageEdits',
    label: 'key.imageEdits',
    secret: false,
    required: true,
    defaultValue: 'no',
    options: [
      { value: 'no', label: 'opt.editsNo' },
      { value: 'yes', label: 'opt.editsYes' },
    ],
  },
  {
    name: 'headers',
    label: 'key.headers',
    secret: true,
    required: false,
    hint: 'key.headersHint',
    headers: true,
  },
  {
    name: 'speechModel',
    label: 'key.speechModel',
    secret: false,
    required: false,
    placeholder: 'tts-1-hd',
    hint: 'key.speechModelHint',
  },
]

/**
 * A listed model that reads text aloud (`POST /v1/audio/speech`), by its id - what the local
 * servers of speech call theirs (read 2026-12-06): openedai-speech (`tts-1`, `tts-1-hd`: XTTS v2
 * and Piper), Chatterbox TTS API, vLLM-Omni (`Qwen3-TTS`, `VoxCPM2`, Fish Speech), CosyVoice,
 * F5-TTS, Kokoro, Orpheus. A model the person names in the form (`speechModel`) is one whatever
 * its id. Speech on another address is another of the person's servers (`local:<id>`), chosen
 * in Settings → Voice like any provider.
 */
export const LOCAL_SPEECH_ID =
  /((?:^|[/:_.-])tts(?:$|[/:_.-]|\d)|text-?to-?speech|xtts|chatterbox|voxcpm|cosyvoice|f5-?tts|kokoro|orpheus|fish-?speech|openaudio|piper)/i

/** The voices OpenAI's API names, which openedai-speech and Chatterbox TTS API also take. */
export const LOCAL_BUILTIN_VOICES = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'] as const

/**
 * A listed model that makes pictures, by its id - what the servers that answer OpenAI's
 * `POST /v1/images/generations` call theirs (read 2026-12-06): Ollama's experimental image models
 * (`x/z-image-turbo`, `x/flux2-klein`), LocalAI's gallery (`stablediffusion`, `sd-1.5-ggml`,
 * `flux.1-dev`, `dreamshaper`, `sdxl-turbo`), vLLM-Omni's (Qwen-Image, HunyuanImage, Z-Image) and
 * the bridges in front of ComfyUI / AUTOMATIC1111 that answer as OpenAI's (`dall-e-3`,
 * `gpt-image-1`). A guess from the name only: nothing is generated to find out. A model the
 * person names in the form (`imageModel`) is one whatever its id.
 */
export const LOCAL_IMAGE_ID =
  /(stable-?diffusion|(?:^|[/:_.-])sd(?:xl|3|-?[12](?:[._]\d)?)(?:$|[/:_.-])|sdxl|flux|z-image|qwen-image|hunyuan-?image|dall-e|gpt-image|dreamshaper|kandinsky|pixart|hidream|playground-v|(?:^|[/:_.-])image-?gen|text-?to-?image|txt2img)/i

const URL_CODES: Record<LocalUrlProblem, ProviderErrorCode> = {
  invalid: 'local-url-invalid',
  scheme: 'local-url-scheme',
  'insecure-host': 'local-url-insecure',
  userinfo: 'local-url-userinfo',
  query: 'local-url-query',
}

/** The credential's base URL, checked: a URL that breaks a rule is refused with its reason. */
export const localBaseUrlOf = (credential: Credential): string => {
  const checked = checkLocalUrl(credential.baseUrl ?? '')
  if (!checked.ok) throw new ProviderError(URL_CODES[checked.problem])
  return checked.url
}

/**
 * Header names a server's extra headers may never have: the ones the browser forbids a page to
 * set (Fetch's "forbidden request-header" list - it would drop them or fail the request),
 * the hop-by-hop ones, `Host`, `Cookie` and `Origin`, and the two the app sets itself
 * (`Authorization` is the key's field; `Content-Type` is the request's). `Proxy-*` and `Sec-*`
 * by their prefix.
 */
export const FORBIDDEN_HEADERS: ReadonlySet<string> = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'access-control-request-private-network',
  'authorization',
  'connection',
  'content-length',
  'content-type',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
])

/** A header name: an HTTP token (RFC 9110), not too long. */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/

/** At most this many extra headers, each value at most this long. */
export const HEADER_LIMITS = { count: 8, valueChars: 4096 } as const

/** Whether a name may be one of a server's extra headers. */
export const headerNameAllowed = (name: string): boolean => {
  if (!HEADER_NAME.test(name)) return false
  const lower = name.toLowerCase()
  return !FORBIDDEN_HEADERS.has(lower) && !lower.startsWith('proxy-') && !lower.startsWith('sec-')
}

/**
 * Whether a value may be sent: one line - no CR, LF or NUL (a header split in two, or a request
 * smuggled behind it), no other control character, nothing around it, within the limit.
 */
export const headerValueAllowed = (value: string): boolean =>
  value.length > 0 &&
  value.length <= HEADER_LIMITS.valueChars &&
  value === value.trim() &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value)

/**
 * The server's extra headers (`headers`: a JSON object of name → value in its credential, in the
 * vault - never in the settings), each checked here, where every request is made: a name or value
 * that breaks a rule refuses the whole call, with the name (`local-header`), before anything is
 * sent. Two names that differ only by case are one header, refused.
 */
export const localHeadersOf = (credential: Credential): Record<string, string> => {
  const raw = credential.headers?.trim()
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ProviderError('local-header', undefined, { name: '?' })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new ProviderError('local-header', undefined, { name: '?' })
  const entries = Object.entries(parsed as Record<string, unknown>)
  if (entries.length > HEADER_LIMITS.count)
    throw new ProviderError('local-header', undefined, { name: '…' })
  const out: Record<string, string> = {}
  const seen = new Set<string>()
  for (const [name, value] of entries) {
    const shown = name.slice(0, 64)
    if (!headerNameAllowed(name) || seen.has(name.toLowerCase()))
      throw new ProviderError('local-header', undefined, { name: shown })
    if (typeof value !== 'string' || !headerValueAllowed(value))
      throw new ProviderError('local-header', undefined, { name: shown })
    seen.add(name.toLowerCase())
    out[name] = value
  }
  return out
}

/** The key, when there is one, as a header - never in the URL - and the server's extra headers. */
export const localAuthHeaders = (credential: Credential): Record<string, string> => ({
  ...localHeadersOf(credential),
  ...(credential.apiKey ? { authorization: `Bearer ${credential.apiKey}` } : {}),
})

/** What the person said of the server's models, from the form. */
export const localFactsOf = (
  credential: Credential,
): {
  tools: boolean
  vision: boolean
  window: number | undefined
  defaultWindow: number
  /** The model the person named as the one that makes pictures (else found by its id). */
  imageModel: string | undefined
  /** The server takes reference pictures (`POST /images/edits`): the person's word. */
  imageEdits: boolean
  /** The model the person named as the one that reads aloud (else found by its id). */
  speechModel: string | undefined
} => {
  const raw = (credential.window ?? '').replace(/[\s_.,']/g, '')
  let window: number | undefined
  if (raw) {
    const n = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN
    if (!(n >= LOCAL_WINDOW_RANGE.min && n <= LOCAL_WINDOW_RANGE.max))
      throw new ProviderError('local-window')
    window = n
  }
  return {
    tools: credential.tools === 'native',
    vision: credential.images === 'yes',
    window,
    defaultWindow: LOCAL_DEFAULT_WINDOW,
    imageModel: credential.imageModel?.trim() || undefined,
    imageEdits: credential.imageEdits === 'yes',
    speechModel: credential.speechModel?.trim() || undefined,
  }
}

/** A fetch that sends no `Authorization` header (a speech model of a server without a key). */
export const withoutAuthorization =
  (fetchImpl: AnyFetch) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers)
    headers.delete('authorization')
    return fetchImpl(input, { ...init, headers })
  }

/** A text with the secrets taken out of it. */
export const hideSecrets = (text: string, secrets: readonly string[]): string =>
  secrets
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length)
    .reduce(
      // As it is, and as JSON writes it.
      (t, s) => t.split(s).join('***').split(JSON.stringify(s).slice(1, -1)).join('***'),
      text,
    )

/**
 * A fetch whose refusals carry no secret of this server: the key and the extra headers' values
 * are taken out of an error's body, whose message the chat shows (`providerMarker`).
 */
export const withoutSecrets =
  (fetchImpl: AnyFetch, secrets: string[]) =>
  async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await fetchImpl(input, init)
    if (res.ok || !res.body) return res
    const text = hideSecrets(await res.text(), secrets)
    const headers = new Headers(res.headers)
    // Of the body as it was sent, not of this one.
    headers.delete('content-length')
    headers.delete('content-encoding')
    return new Response(text, { status: res.status, statusText: res.statusText, headers })
  }

/** A `fetch` that takes what the page's `fetch` takes (a `Request` too). */
export type AnyFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/**
 * The page's `fetch` for this server only: a request to anything but the checked base URL is
 * refused before it leaves (the key would go with it) - in words, `local-url-outside` -, and
 * redirects are errors (`providerFetch`). A `Request` goes on as it is, with its own headers and
 * body (only its URL is read here). The server's extra headers (`extra`, `localHeadersOf`) are
 * added HERE, after the check - so they reach this base and nothing else.
 */
export const guardedFetch =
  (base: string, fetchImpl: AnyFetch = providerFetch, extra: Record<string, string> = {}) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (!isUnderBase(url, base))
      return Promise.reject(new ProviderError('local-url-outside', undefined, { base }))
    const target = input instanceof URL ? input.href : input
    if (Object.keys(extra).length === 0) return fetchImpl(target, init)
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    for (const [name, value] of Object.entries(extra)) headers.set(name, value)
    return fetchImpl(target, { ...init, headers })
  }

/**
 * The page's `fetch` for the server's image model: every request under the base, as the chat's
 * (`guardedFetch`, the key with it) - and one more: a picture answered as a URL (`data[].url`,
 * LocalAI's default: `/generated-images/<file>` at the server's root, outside `/v1`) is read with
 * a GET from the server's own ORIGIN, without the key (a request outside the base never carries
 * it). A URL on any other host is refused before it leaves (`local-image-elsewhere`): nothing goes
 * to a host the person did not name.
 */
export const imageFetch =
  (base: string, fetchImpl: AnyFetch = providerFetch, extra: Record<string, string> = {}) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (isUnderBase(url, base)) return guardedFetch(base, fetchImpl, extra)(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    let sameOrigin = false
    try {
      sameOrigin = new URL(url).origin === new URL(base).origin
    } catch {
      sameOrigin = false
    }
    if (!sameOrigin || method !== 'GET' || input instanceof Request)
      return Promise.reject(new ProviderError('local-image-elsewhere', undefined, { base }))
    // Outside the base: neither the key nor the server's extra headers go with it.
    const headers = new Headers(init?.headers)
    headers.delete('authorization')
    for (const name of Object.keys(extra)) headers.delete(name)
    return fetchImpl(url, { ...init, method: 'GET', headers, body: undefined })
  }

/** The settings that let a page of another origin call each server, by its usual port. */
export const LOCAL_SERVERS = [
  { name: 'Ollama', port: 11434, fix: (origin: string) => `OLLAMA_ORIGINS=${origin}` },
  { name: 'LM Studio', port: 1234, fix: () => 'lms server start --cors' },
  // CORS is on by default (`--cors-origins *`); it falls back to localhost only with `--tools`,
  // `--agent` or MCP (its README, read 2026-11-30) - then name ONE origin (that a list would be
  // sent as one header value is NOT checked).
  {
    name: 'llama.cpp',
    port: 9931,
    fix: (origin: string) => `llama-server --cors-origins ${origin}`,
  },
  {
    name: 'llama.cpp',
    port: 8080,
    fix: (origin: string) => `llama-server --cors-origins ${origin}`,
  },
  {
    name: 'vLLM',
    port: 8000,
    fix: (origin: string) => `vllm serve … --allowed-origins '["${origin}"]'`,
  },
] as const

/** The setting to change for the server at a base URL (guessed by its port), or all of them. */
export const corsFixFor = (base: string, origin: string): string => {
  let port = ''
  try {
    port = new URL(base).port
  } catch {
    /* checked before */
  }
  const known = LOCAL_SERVERS.find((s) => String(s.port) === port)
  return known
    ? `${known.name}: ${known.fix(origin)}`
    : LOCAL_SERVERS.filter((s) => s.port !== 8080)
        .map((s) => `${s.name}: ${s.fix(origin)}`)
        .join('; ')
}

/** The page's origin (what a server must allow). */
const pageOrigin = (): string =>
  typeof location === 'undefined' ? 'https://agent.dudko.dev' : location.origin

/** The browser's permission for each place a host can be (`addressSpaceOf`); none for public. */
export const PERMISSION_OF: Record<AddressSpace, 'loopback-network' | 'local-network' | undefined> =
  {
    loopback: 'loopback-network',
    local: 'local-network',
    public: undefined,
  }

/**
 * Whether the browser's permission for this site to reach the server's host is refused - Chrome's
 * Local Network Access: `loopback-network` for this device, `local-network` for the local network
 * (chosen by the host, `addressSpaceOf`, never by the scheme), nothing at all for a public host
 * (no such permission applies to it). The legacy name `local-network-access` is NEVER queried: in
 * older Chrome that query crashes the renderer, and a try / catch cannot stop it (Chrome's LNA
 * guide, developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access, read
 * 2026-11-30). Unknown (another browser, no such permission): false.
 */
export const localNetworkDenied = async (base: string): Promise<boolean> => {
  const name = PERMISSION_OF[addressSpaceOf(base)]
  if (!name) return false
  const permissions = typeof navigator === 'undefined' ? undefined : navigator.permissions
  if (!permissions?.query) return false
  try {
    const status = await permissions.query({ name } as unknown as PermissionDescriptor)
    return status.state === 'denied'
  } catch {
    return false
  }
}

/**
 * Why a request to the server got no answer, in words: the browser's local-network permission is
 * refused; or something answered a plain (no-cors, no key) request there - the server runs but
 * refused this page by CORS; or nothing did - not running, or another address.
 */
export const unreachableError = async (base: string, fetchImpl: Fetch): Promise<ProviderError> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    return new ProviderError('offline')
  if (await localNetworkDenied(base))
    return new ProviderError('local-blocked', undefined, { url: base })
  const reached = await probeNoCors(`${base}/models`, fetchImpl)
  return reached
    ? new ProviderError('local-cors', undefined, {
        url: base,
        origin: pageOrigin(),
        fix: corsFixFor(base, pageOrigin()),
      })
    : new ProviderError('local-unreachable', undefined, { url: base })
}

/**
 * The `local` KIND - "Your server (OpenAI-compatible)" - as a `ProviderDef`: the template every
 * one of the person's servers is made from (`serverDef`). Never a connected provider itself: its
 * `id` is that of no server, and its listing says so (`list` needs a server's id).
 */
export const local: ProviderDef = {
  id: 'local:',
  get label() {
    return serverKindName()
  },
  blurb: 'prov.local',
  keyUrl: 'https://github.com/dudko-dev/agents/tree/main/apps/app#your-server-openai-compatible',
  fields: LOCAL_FIELDS,
  form: {
    test: true,
    help: 'local',
    // The address as the app will use it (a pasted endpoint is cut to its base, no path → /v1).
    shownAddress: (credential) => {
      const checked = checkLocalUrl(credential.baseUrl ?? '')
      return checked.ok ? checked.url : (credential.baseUrl ?? '')
    },
  },
  capabilities: LOCAL_CAPABILITIES,
  list: async (credential, fetchImpl, now) =>
    (await import('./list/local.ts')).listLocal('local:', credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const base = localBaseUrlOf(credential)
    const extra = localHeadersOf(credential)
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
    return createOpenAICompatible({
      name: 'local',
      baseURL: base,
      // No key: no Authorization header at all (the SDK sends one only with a key).
      ...(credential.apiKey ? { apiKey: credential.apiKey } : {}),
      fetch: withoutSecrets(guardedFetch(base, providerFetch, extra), [
        ...(credential.apiKey ? [credential.apiKey] : []),
        ...Object.values(extra),
      ]),
      includeUsage: true,
    }).chatModel(modelId)
  },
  classify: (m) => localClass(m.id),
  // Every listed model but the ones that do not chat (an image model neither); whether its tool
  // calls are native is the person's choice (`tools`), and a model without them runs in the
  // core's prompted mode.
  isChat: (m) => !m.image && !m.speech && !FAMILY_DATA.local.nonChat.test(m.id),
  // Ollama: 404 `{ error: { message: 'model "x" not found, try pulling it first' } }`; vLLM and
  // LM Studio: 404 with `model_not_found` / "does not exist". Cloudflare's AI Gateway lists models
  // it does not serve and says so with a list of errors (`error: [{ code, message }]`, seen
  // 2026-12-26): 2008 "Invalid provider" / "Model not found", 2020 "This provider does not support
  // Chat completion", 2049 no key of that provider and no unified billing for the model.
  isUnavailable: ({ statusCode, body }) => {
    const top = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    if (top.name === 'AiGatewayError' && [2008, 2020, 2049].includes(Number(top.internalCode)))
      return true
    if (statusCode !== 404 && statusCode !== 400) return false
    const error = errorObjectOf(body)
    const words = [error?.code, error?.type, error?.message, top.error, top.message]
    return words.some(
      (w) =>
        typeof w === 'string' &&
        /model_not_found|model .*not found|does not exist|no model/i.test(w),
    )
  },
  // Pictures through the server's own `POST /images/generations` (OpenAI's shape: LocalAI,
  // Ollama's experimental endpoint, vLLM-Omni, the OpenAI-compatible bridges of ComfyUI and
  // AUTOMATIC1111), on `@ai-sdk/openai-compatible`'s image model: `b64_json` or `url` in the
  // answer (`imageFetch`). Only where the listing has an image model (`onlyListed`: found by its
  // id, or named in the form) - a server says nothing of what it can do.
  image: {
    onlyListed: true,
    is: (m) => m.image === true,
    // The newest-looking version (a model the person named is the only one marked).
    rank: (m) => versionOfId(m.id),
    // `POST /images/edits` (multipart, the pictures as `image`): only where the person said the
    // server has it - Ollama's and vLLM-Omni's documented endpoints are generations only (read
    // 2026-12-06).
    references: (m) => m.imageEdits === true,
    build: async (modelId, credential) => {
      const base = localBaseUrlOf(credential)
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({
        name: 'local',
        baseURL: base,
        ...(credential.apiKey ? { apiKey: credential.apiKey } : {}),
        fetch: imageFetch(base, providerFetch, localHeadersOf(credential)),
      }).imageModel(modelId)
    },
  },
  // Read aloud through the server's own `POST /audio/speech` (OpenAI's shape: openedai-speech,
  // Chatterbox TTS API, vLLM-Omni), on `@ai-sdk/openai`'s speech model - every request under the
  // server's base (`guardedFetch`), its own key only. Only where the listing has a speech model
  // (`onlyListed`). Speech on another address is another server, picked in Settings → Voice.
  // The voices: OpenAI's names (the two servers that take them) and the person's own
  // (Settings → Voice, "A voice of your own": `settings.ownVoices`).
  speech: {
    onlyListed: true,
    is: (m) => m.speech === true,
    rank: (m) => [/-hd/.test(m.id) ? 1 : 0, ...versionOfId(m.id)],
    build: async (modelId, credential) => {
      const base = localBaseUrlOf(credential)
      const key = credential.apiKey || undefined
      const { createOpenAI } = await import('@ai-sdk/openai')
      const fetch = guardedFetch(base, providerFetch, localHeadersOf(credential))
      return createOpenAI({
        baseURL: base,
        // The package needs a key to build: with none, a placeholder that never leaves - the
        // header is taken off every request.
        apiKey: key ?? 'none',
        fetch: key ? fetch : withoutAuthorization(fetch),
      }).speech(modelId)
    },
    voices: LOCAL_BUILTIN_VOICES,
    defaultVoice: 'alloy',
    format: 'mp3',
    cost: 'voice.ttsCostLocal',
  },
}

/**
 * One of the person's servers as a provider: the kind's every rule (`local`), its own id - the
 * listing is filed under it, a marker names it - and its own name, the person's
 * (`servers.ts`). Its credential is its own (`app:local:<id>` in the vault): what it builds sends
 * to ITS base URL only, with ITS key only.
 */
export const serverDef = (id: ServerProviderId): ProviderDef => {
  const def: ProviderDef = Object.create(local) as ProviderDef
  Object.defineProperties(def, {
    id: { value: id, enumerable: true },
    label: { get: () => serverName(id), enumerable: true },
    list: {
      value: async (credential: Credential, fetchImpl: Fetch, now?: number) =>
        (await import('./list/local.ts')).listLocal(id, credential, fetchImpl, now),
      enumerable: true,
    },
  })
  return def
}

const headersObject = (raw: string | undefined): Record<string, unknown> => {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/**
 * What a server's form shows again when it is edited: its values with NO secret (the key and the
 * headers' values stay in the vault), and its extra headers' names.
 */
export const serverFormOf = (
  stored: Credential,
): { values: Credential; headerNames: string[] } => ({
  values: Object.fromEntries(
    LOCAL_FIELDS.filter((f) => !f.secret && stored[f.name] !== undefined).map((f) => [
      f.name,
      stored[f.name]!,
    ]),
  ),
  headerNames: Object.keys(headersObject(stored.headers)),
})

/**
 * A server's form as typed over its stored credential: a secret left empty (the key, a header's
 * value) is the stored one ONLY while the address is the same checked base URL - a key given for
 * one address never goes to another because a field was left empty. With another address it is
 * dropped (the person types it again). A header removed from the form is gone.
 */
export const mergeServerEdit = (stored: Credential, typed: Credential): Credential => {
  const before = checkLocalUrl(stored.baseUrl ?? '')
  const now = checkLocalUrl(typed.baseUrl ?? '')
  const sameAddress = before.ok && now.ok && before.url === now.url
  const out: Credential = { ...typed }
  if (!out.apiKey && sameAddress && stored.apiKey) out.apiKey = stored.apiKey
  if (typed.headers !== undefined) {
    const kept = headersObject(stored.headers)
    const merged: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(headersObject(typed.headers))) {
      if (value !== '') merged[name] = value
      else if (sameAddress && typeof kept[name] === 'string') merged[name] = kept[name]
    }
    if (Object.keys(merged).length) out.headers = JSON.stringify(merged)
    else delete out.headers
  }
  return out
}
