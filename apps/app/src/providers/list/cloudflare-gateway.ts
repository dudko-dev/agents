import './common.ts'
import {
  GATEWAY_PICTURE_MODELS,
  gatewayHeadersOf,
  gatewayRootOf,
  workersModelOf,
} from '../cloudflare-gateway.ts'
import { ProviderError } from '../errors.ts'
import { probeNoCors, requestJson, type Fetch } from '../http.ts'
import { isCloudflareGatewayHost } from '../local-url.ts'
import { localNetworkDenied } from '../local.ts'
import type { Credential, Listing, ModelInfo } from '../types.ts'
import {
  ListedModel,
  MAX_LOCAL_MODELS,
  itemsOf,
  saysNoTools,
  saysNonChat,
  windowOf,
} from './local.ts'

/**
 * `GET <gateway>/compat/models`: every model the gateway knows of, `<provider>/<model>` - a few
 * thousand, most of which it cannot serve (no key of that provider), so which of them are used is
 * the person's choice (`models/in-use.ts`). It names no Workers AI picture model: the built-in
 * ones and the one typed in the form are added. It says nothing of windows or tools. It names
 * `workers-ai/` ids without the `@` of a Workers AI model too, which the route does not know
 * (400, 5007 "No such model"): they are left out (`servedId`).
 */

/** The Deepgram voices the Workers AI route takes as JSON. */
const SPEAKS = /^workers-ai\/@cf\/deepgram\/aura-/
/** The one speech-to-text model that takes a recording inside JSON. */
const TRANSCRIBES = 'workers-ai/@cf/openai/whisper-large-v3-turbo'
const RERANKS = /rerank/i
const EMBEDS = /embed|\bbge-/i

/**
 * What the app calls natively (speech, speech to text, pictures) is in use whatever the person's
 * choice of the gateway's models is (`named`): these are the app's own, known to be served.
 */
const kindOfListed = (id: string): Partial<ModelInfo> => {
  if (SPEAKS.test(id)) return { speech: true, named: true, tools: false }
  if (id === TRANSCRIBES) return { audio: true, named: true, tools: false }
  if (RERANKS.test(id)) return { listedNonChat: true, tools: false }
  if (EMBEDS.test(id)) return { embedding: true, tools: false }
  return {}
}

/** A Workers AI model's id is `@cf/…` or `@hf/…`: a `workers-ai/` id without the `@` is none. */
const servedId = (id: string): boolean => !/^workers-ai\/(?!@)/.test(id)

/** The picture model typed in the form, as `@cf/…`; another kind of id is refused. */
const typedPictureModel = (credential: Credential): string | undefined => {
  const typed = credential.imageModel?.trim()
  if (!typed) return undefined
  const model = workersModelOf(typed)
  if (!model) throw new ProviderError('cf-model')
  return model
}

export const parseGatewayModels = (body: unknown, credential: Credential = {}): ModelInfo[] => {
  const typed = typedPictureModel(credential)
  const byId = new Map<string, ModelInfo>()
  for (const raw of itemsOf(body)) {
    const one = ListedModel.safeParse(raw)
    if (!one.success) continue
    const m = one.data
    const id = m.id ?? m.model ?? m.name
    if (!id || byId.has(id) || !servedId(id)) continue
    const window = windowOf(m)
    byId.set(id, {
      id,
      label: id,
      ...(window !== undefined ? { contextWindow: window } : {}),
      ...(saysNoTools(m) ? { listedNoTools: true as const } : {}),
      ...(saysNonChat(m) ? { listedNonChat: true as const } : {}),
      ...(m.created ? { created: m.created * 1000 } : {}),
      tools: true,
      ...kindOfListed(id),
    })
    if (byId.size >= MAX_LOCAL_MODELS) break
  }
  if (!byId.size) return []
  const pictures = new Set([...(typed ? [typed] : []), ...GATEWAY_PICTURE_MODELS])
  for (const model of pictures) {
    const id = `workers-ai/${model}`
    byId.set(id, {
      ...(byId.get(id) ?? { id, label: id }),
      tools: false,
      image: true,
      named: true,
      ...(model === typed ? { preferred: true as const } : {}),
    })
  }
  return [...byId.values()]
}

/**
 * Why the listing was not read, in words: a refusal names the token and the Access service token;
 * no answer is Cloudflare's own host (no browser can call it), the browser's permission, a page
 * this gateway does not allow, or nothing at the address.
 */
const failureOf = async (err: unknown, root: string, fetchImpl: Fetch): Promise<unknown> => {
  if (!(err instanceof ProviderError)) return err
  if (err.code === 'unauthorized' || err.code === 'forbidden')
    return new ProviderError('cf-refused', err.status)
  if (err.code !== 'network' && err.code !== 'offline') return err
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    return new ProviderError('offline')
  const origin = typeof location === 'undefined' ? 'https://agent.dudko.dev' : location.origin
  if (isCloudflareGatewayHost(root)) return new ProviderError('cf-host', undefined, { origin })
  if (await localNetworkDenied(root))
    return new ProviderError('local-blocked', undefined, { url: root })
  return (await probeNoCors(`${root}/compat/models`, fetchImpl))
    ? new ProviderError('cf-cors', undefined, { url: root, origin })
    : new ProviderError('cf-unreachable', undefined, { url: root })
}

export const listGateway = async (
  credential: Credential,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<Listing> => {
  // What was typed is checked before any request.
  const root = gatewayRootOf(credential)
  const headers = gatewayHeadersOf(credential)
  typedPictureModel(credential)
  let body: unknown
  try {
    body = await requestJson(fetchImpl, `${root}/compat/models`, { headers })
  } catch (err) {
    throw await failureOf(err, root, fetchImpl)
  }
  const models = parseGatewayModels(body, credential)
  if (!models.length) throw new ProviderError('no-models')
  return { provider: 'cloudflare-gateway', models, fetchedAt: now }
}
