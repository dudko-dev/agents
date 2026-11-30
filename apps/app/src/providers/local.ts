import { FAMILY_DATA, localClass } from '../models/families.ts'
import type { ProviderDef } from './def.ts'
import { errorObjectOf } from './def.ts'
import { ProviderError, type ProviderErrorCode } from './errors.ts'
import { probeNoCors, providerFetch, type Fetch } from './http.ts'
import { checkLocalUrl, isLoopbackUrl, isUnderBase, type LocalUrlProblem } from './local-url.ts'
import { CHAT_ONLY, type Credential, type CredentialField } from './types.ts'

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

/** The window when neither the person nor the listing says one (Ollama's default is 4,096). */
export const LOCAL_DEFAULT_WINDOW = 8192
/** The bounds of a window a person may type. */
export const LOCAL_WINDOW_RANGE = { min: 2048, max: 10_000_000 } as const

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
    name: 'window',
    label: 'key.window',
    secret: false,
    required: false,
    placeholder: String(LOCAL_DEFAULT_WINDOW),
    hint: 'key.windowHint',
    numeric: true,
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
]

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

/** The key, when there is one, as a header - never in the URL. */
export const localAuthHeaders = (credential: Credential): Record<string, string> =>
  credential.apiKey ? { authorization: `Bearer ${credential.apiKey}` } : {}

/** What the person said of the server's models, from the form. */
export const localFactsOf = (
  credential: Credential,
): { tools: boolean; vision: boolean; window: number | undefined; defaultWindow: number } => {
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
  }
}

/**
 * The page's `fetch` for this server only: a request to anything but the checked base URL is
 * refused before it leaves (the key would go with it), and redirects are errors (`providerFetch`).
 */
export const guardedFetch =
  (base: string, fetchImpl: Fetch = providerFetch) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    if (!isUnderBase(url, base)) return Promise.reject(new ProviderError('local-url-invalid'))
    return fetchImpl(url, init)
  }

/** The settings that let a page of another origin call each server, by its usual port. */
export const LOCAL_SERVERS = [
  { name: 'Ollama', port: 11434, fix: (origin: string) => `OLLAMA_ORIGINS=${origin}` },
  { name: 'LM Studio', port: 1234, fix: () => 'Enable CORS (lms server start --cors)' },
  // CORS is on by default (`--cors-origins *`); it falls back to localhost only with `--tools`,
  // `--agent` or MCP - then ONE origin must be named (a list is sent as one header value).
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

/**
 * Whether the browser's permission for this site to reach this device (`loopback-network`) or the
 * local network (`local-network`) is refused - Chrome's Local Network Access, split in two since
 * Chrome 145. The legacy name `local-network-access` is NEVER queried: in older Chrome that query
 * crashes the renderer, and a try / catch cannot stop it (Chrome's LNA guide, read 2026-11-30).
 * Unknown (another browser, no such permission): false.
 */
export const localNetworkDenied = async (loopback: boolean): Promise<boolean> => {
  const permissions = typeof navigator === 'undefined' ? undefined : navigator.permissions
  if (!permissions?.query) return false
  try {
    const name = loopback ? 'loopback-network' : 'local-network'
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
  if (await localNetworkDenied(isLoopbackUrl(base)))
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

/** The name in the UI ("Local server"), in the UI's language: set by the i18n provider. */
let localName = 'Local server'
export const setLocalServerName = (name: string): void => {
  localName = name
}

export const local: ProviderDef = {
  id: 'local',
  get label() {
    return localName
  },
  blurb: 'prov.local',
  keyUrl: 'https://github.com/dudko-dev/agents/tree/main/apps/app#a-local-server',
  fields: LOCAL_FIELDS,
  form: { test: true, help: 'local' },
  capabilities: CHAT_ONLY,
  list: async (credential, fetchImpl, now) =>
    (await import('./list/local.ts')).listLocal(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const base = localBaseUrlOf(credential)
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
    return createOpenAICompatible({
      name: 'local',
      baseURL: base,
      // No key: no Authorization header at all (the SDK sends one only with a key).
      ...(credential.apiKey ? { apiKey: credential.apiKey } : {}),
      fetch: guardedFetch(base),
      includeUsage: true,
    }).chatModel(modelId)
  },
  classify: (m) => localClass(m.id),
  // Every listed model but the ones that do not chat; whether its tool calls are native is the
  // person's choice (`tools`), and a model without them runs in the core's prompted mode.
  isChat: (m) => !FAMILY_DATA.local.nonChat.test(m.id),
  // Ollama: 404 `{ error: { message: 'model "x" not found, try pulling it first' } }`; vLLM and
  // LM Studio: 404 with `model_not_found` / "does not exist".
  isUnavailable: ({ statusCode, body }) => {
    if (statusCode !== 404 && statusCode !== 400) return false
    const error = errorObjectOf(body)
    const top = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    const words = [error?.code, error?.type, error?.message, top.error, top.message]
    return words.some(
      (w) =>
        typeof w === 'string' &&
        /model_not_found|model .*not found|does not exist|no model/i.test(w),
    )
  },
}
