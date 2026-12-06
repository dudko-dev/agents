// The providers' own model listings (the quick start, the settings panel's Models) and the model picked
// by default from one: the newest middle-tier chat model - never an id written here, which would
// rot the day the provider retires it. A port of the app's listing (`apps/app/src/providers/list`,
// `models/families.ts`), cut to the providers this extension builds models for and to one pick.
// No `vscode` here: tested in Node (`tests/models.test.ts`) on recorded-shape answers.
//
// What is sent: the key, to that provider's own API (or the base URL the person set for it - the
// same address the chat's calls go to), and nothing else. What comes back is checked: an id and a
// name, bounded strings; anything else is dropped.
import { checkBaseUrl, type ProviderId } from './providers.ts'

export { KEY_URLS } from './setup-names.ts'

/** One model of a listing: what the settings panel and the setup card show and what is passed on. */
export interface ListedModel {
  id: string
  label: string
  /** Milliseconds since 1970, when the listing says. */
  created?: number
}

const DEFAULT_BASE: Record<ProviderId, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  deepseek: 'https://api.deepseek.com',
  xai: 'https://api.x.ai/v1',
  'openai-compatible': '',
}

export const LISTING_LIMITS = {
  /** Models kept of one listing. */
  models: 500,
  /** Characters of an id / a name. */
  idChars: 200,
  /** Pages followed at most. */
  pages: 10,
  /** How long one request may take (ms). */
  timeoutMs: 15_000,
} as const

/** A listing that could not be read, in words a person can act on. */
export class ListingError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ListingError'
    this.status = status
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= LISTING_LIMITS.idChars && !/\s/.test(v)
    ? v
    : undefined
const labelOf = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.trim() && v.length <= LISTING_LIMITS.idChars ? v.trim() : fallback
const arrayOf = (body: unknown, key: string): unknown[] => {
  if (!isRecord(body)) throw new ListingError('the provider answered with something else')
  const list = body[key]
  return Array.isArray(list) ? list : []
}

/** `GET /v1/models` of Anthropic: `{ data: [{ id, display_name, created_at }] }`. */
export const parseAnthropic = (body: unknown): ListedModel[] =>
  arrayOf(body, 'data').flatMap((raw) => {
    if (!isRecord(raw)) return []
    const id = idOf(raw.id)
    if (!id) return []
    const created = typeof raw.created_at === 'string' ? Date.parse(raw.created_at) : NaN
    return [
      {
        id,
        label: labelOf(raw.display_name, id),
        ...(Number.isFinite(created) ? { created } : {}),
      },
    ]
  })

/** OpenAI's shape (OpenAI, DeepSeek, xAI, an OpenAI-compatible server): `{ data: [{ id, created }] }`. */
export const parseOpenAI = (body: unknown): ListedModel[] =>
  arrayOf(body, 'data').flatMap((raw) => {
    if (!isRecord(raw)) return []
    const id = idOf(raw.id)
    if (!id) return []
    const created =
      typeof raw.created === 'number' && Number.isFinite(raw.created) && raw.created > 0
        ? raw.created * 1000
        : undefined
    return [{ id, label: labelOf(raw.name, id), ...(created ? { created } : {}) }]
  })

/** Gemini's `GET /v1beta/models`: the models that generate content only. */
export const parseGoogle = (body: unknown): ListedModel[] =>
  arrayOf(body, 'models').flatMap((raw) => {
    if (!isRecord(raw)) return []
    const methods = Array.isArray(raw.supportedGenerationMethods)
      ? raw.supportedGenerationMethods
      : []
    if (!methods.includes('generateContent')) return []
    const id = idOf(typeof raw.name === 'string' ? raw.name.replace(/^models\//, '') : undefined)
    if (!id) return []
    return [{ id, label: labelOf(raw.displayName, id) }]
  })

export type ListFetch = (url: string, init: RequestInit) => Promise<Response>

const request = async (
  fetchImpl: ListFetch,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> => {
  let res: Response
  try {
    res = await fetchImpl(url, {
      headers: { accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(LISTING_LIMITS.timeoutMs),
      redirect: 'error',
    })
  } catch (err) {
    throw new ListingError(
      `could not reach the provider: ${err instanceof Error ? err.message : String(err)}`.slice(
        0,
        300,
      ),
    )
  }
  if (res.status === 401 || res.status === 403) {
    throw new ListingError('the provider refused the key - check it and paste it again', res.status)
  }
  if (!res.ok) throw new ListingError(`the provider answered ${res.status}`, res.status)
  try {
    return (await res.json()) as unknown
  } catch {
    throw new ListingError('the provider answered with something else')
  }
}

/**
 * The provider's models, read with the key. `baseURL`: the person's own address for it (a proxy,
 * an OpenAI-compatible server), checked as the chat's base URL is.
 */
export const listModels = async (
  provider: ProviderId,
  key: string | undefined,
  options: { baseURL?: string; fetch?: ListFetch } = {},
): Promise<ListedModel[]> => {
  const fetchImpl = options.fetch ?? ((url, init) => fetch(url, init))
  const base = checkBaseUrl(options.baseURL ?? '', 'the base URL') ?? DEFAULT_BASE[provider] ?? ''
  if (!base) throw new ListingError('an OpenAI-compatible server needs its base URL')
  const bearer: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {}
  const out: ListedModel[] = []
  if (provider === 'anthropic') {
    let after = ''
    for (let page = 0; page < LISTING_LIMITS.pages; page++) {
      const url = new URL(`${base}/models`)
      url.searchParams.set('limit', '1000')
      if (after) url.searchParams.set('after_id', after)
      const body = await request(fetchImpl, url.toString(), {
        ...(key ? { 'x-api-key': key } : {}),
        'anthropic-version': '2023-06-01',
      })
      out.push(...parseAnthropic(body))
      const next = isRecord(body) && body.has_more === true ? idOf(body.last_id) : undefined
      if (!next || next === after) break
      after = next
    }
  } else if (provider === 'google') {
    let token = ''
    for (let page = 0; page < LISTING_LIMITS.pages; page++) {
      const url = new URL(`${base}/models`)
      url.searchParams.set('pageSize', '1000')
      if (token) url.searchParams.set('pageToken', token)
      const body = await request(fetchImpl, url.toString(), key ? { 'x-goog-api-key': key } : {})
      out.push(...parseGoogle(body))
      const next =
        isRecord(body) && typeof body.nextPageToken === 'string' ? body.nextPageToken : ''
      if (!next || next === token || next.length > 2000) break
      token = next
    }
  } else {
    out.push(...parseOpenAI(await request(fetchImpl, `${base}/models`, bearer)))
  }
  const seen = new Set<string>()
  return out.filter((m) => !seen.has(m.id) && seen.add(m.id)).slice(0, LISTING_LIMITS.models)
}

// ── which of them drive the agent, and which is picked ─────────────────────────────────────────

/** Models that are not chat models that call tools (pictures, speech, embeddings, …). */
const NON_CHAT =
  /(embed|tts|whisper|transcri|audio|realtime|image|dall-e|moderation|search|computer-use|babbage|davinci|sora|aqa|imagen|veo|lyria|live|robotics|native-audio|banana|deep-research|gemma|guard|rerank|ocr|vision-exp)/i

/**
 * What a local server lists that is not a chat model: embedding and reranking models (Ollama and
 * LM Studio list them with the rest), speech and vision encoders.
 * Names of KINDS of model, never ids; anything else a server lists stays (a name we do not know is
 * the person's model).
 */
const LOCAL_NON_CHAT =
  /(embed|(^|[/:_-])(bge|e5|gte|minilm|mpnet|snowflake-arctic-embed|paraphrase)([/:_.-]|$)|rerank|whisper|(^|[/:_-])(llama-guard|shieldgemma|kokoro|outetts)|(^|[/:_-])tts([/:_-]|$)|(^|[/:_-])clip([/:_-]|$))/i

/** Chat models of a listing, the ones a person may pick for the agent. */
export const chatModels = (provider: ProviderId, models: readonly ListedModel[]): ListedModel[] =>
  models.filter((m) => !(provider === 'openai-compatible' ? LOCAL_NON_CHAT : NON_CHAT).test(m.id))

/** The version numbers an id names, most significant first (`family-5-5` → [5, 5]). */
export const versionOf = (id: string): number[] => {
  // A snapshot date (8 digits) is not a version.
  const clean = id.replace(/\d{8}/g, '').replace(/\d{4}-\d{2}-\d{2}/g, '')
  return (clean.match(/\d+(?:\.\d+)*/g) ?? [])
    .flatMap((v) => v.split('.').map(Number))
    .filter((n) => Number.isFinite(n) && n < 1000)
}

const compareVersions = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

const PREVIEW = /(preview|exp|beta|alpha|latest)/i

/** Newer first: the version in the id, a stable release over a preview, then the listing's date. */
const newerFirst = (a: ListedModel, b: ListedModel): number =>
  compareVersions(versionOf(b.id), versionOf(a.id)) ||
  Number(PREVIEW.test(a.id)) - Number(PREVIEW.test(b.id)) ||
  (b.created ?? 0) - (a.created ?? 0) ||
  a.id.length - b.id.length

/**
 * The middle tier of each provider's own naming, best first: the everyday model of the vendor -
 * strong enough to plan and call tools, not its dearest. Family NAMES, never ids: the newest
 * member of a family is found in the listing.
 */
const MIDDLE: Record<ProviderId, RegExp[]> = {
  anthropic: [/sonnet/i],
  openai: [/^gpt-[\d.]+-(?:mini|sol)(?:-|$)/i, /^gpt-[\d.]+(?:-|$)/i],
  google: [/^gemini-[\d.]+-neon/i, /^gemini-[\d.]+-flash(?!-lite)/i, /^gemini-[\d.]+-pro/i],
  deepseek: [/flash/i, /chat/i],
  xai: [/^grok-[\d.]+-fast(?!.*non)/i, /^grok-[\d.]+(?:-|$)/i],
  'openai-compatible': [],
}
/** Never picked on its own (the vendor's dearest, or a variant for another purpose). */
const NOT_DEFAULT = /(opus|fable|-pro(?:-|$)|astra|-nano|-luna|lite|haiku|codex|reasoner|-max)/i

/**
 * The model picked by default from a listing: the newest of the provider's middle family, else the
 * newest chat model that is not its dearest, else the first listed. `undefined`: nothing to pick.
 */
export const pickDefaultModel = (
  provider: ProviderId,
  models: readonly ListedModel[],
): ListedModel | undefined => {
  const chat = chatModels(provider, models)
  if (chat.length === 0) return undefined
  if (provider === 'openai-compatible') return chat[0]
  for (const family of MIDDLE[provider]) {
    const members = chat.filter((m) => family.test(m.id) && !/(-pro|astra|nano|luna)/i.test(m.id))
    const stable = members.filter((m) => !PREVIEW.test(m.id))
    const pool = stable.length ? stable : members
    if (pool.length) return [...pool].sort(newerFirst)[0]
  }
  const ordinary = chat.filter((m) => !NOT_DEFAULT.test(m.id))
  return [...(ordinary.length ? ordinary : chat)].sort(newerFirst)[0]
}
