// The models, built here as AI SDK objects (the core takes them as they are). One provider for
// everything - SUPPORT_AGENT_PROVIDER - and, with SUPPORT_AGENT_AI_GATEWAY_ID, every call goes
// through Cloudflare AI Gateway:
//
//   anthropic   @ai-sdk/anthropic, base URL = env.AI.gateway(id).getUrl('anthropic') + '/v1'
//   google      @ai-sdk/google,    base URL = env.AI.gateway(id).getUrl('google-ai-studio') + '/v1beta'
//   cloudflare  workers-ai-provider over the AI binding, `{ gateway: { id } }`
//
// The gateway's URL is asked of the binding (it knows the account) once per isolate, when the first
// call is made: the provider is given a placeholder base and a `fetch` that puts the gateway's in
// its place. The provider's key may live in the gateway (BYOK): then no key is sent at all (the
// SDK's header is dropped, the gateway adds the stored one). SUPPORT_AGENT_AI_GATEWAY_TOKEN, for
// an Authenticated Gateway, goes as `cf-aig-authorization`.
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { LanguageModel } from 'ai'
import { ConfigError } from 'swarm-cloudflare/worker'
import { createWorkersAI } from 'workers-ai-provider'
import type { ISupportConfig } from './config.ts'

// The binding as far as this file uses it.
export interface IAiBinding {
  gateway: (id: string) => { getUrl: (provider?: string) => Promise<string> }
}

// A base that is never fetched: the gateway's fetch replaces it before the request leaves.
export const GATEWAY_PLACEHOLDER = 'https://ai-gateway.invalid'

// The SDKs refuse to start without a key; with BYOK this stands in and is never sent.
const NO_KEY = 'stored-in-the-gateway'

const KEY_HEADER = { anthropic: 'x-api-key', 'google-ai-studio': 'x-goog-api-key' } as const

export const gatewayFetch = (o: {
  ai: IAiBinding | undefined
  gatewayId: string
  provider: keyof typeof KEY_HEADER
  // The provider's key, or none (the gateway holds it).
  key?: string
  token?: string
  fetch?: typeof fetch
}): typeof fetch => {
  let base: Promise<string> | undefined
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a))
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (!o.ai)
      throw new ConfigError(
        'SUPPORT_AGENT_AI_GATEWAY_ID needs the AI binding (wrangler.jsonc "ai")',
      )
    base ??= o.ai
      .gateway(o.gatewayId)
      .getUrl(o.provider)
      .then((u) => u.replace(/\/+$/, ''))
    base.catch(() => (base = undefined))
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith(`${GATEWAY_PLACEHOLDER}/`)) {
      throw new Error('gateway fetch: a request outside the provider API')
    }
    const target = (await base) + url.slice(GATEWAY_PLACEHOLDER.length)
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    if (!o.key) headers.delete(KEY_HEADER[o.provider])
    if (o.token) headers.set('cf-aig-authorization', `Bearer ${o.token}`)
    return doFetch(target, { ...init, headers })
  }) as typeof fetch
}

export interface IModels {
  model: LanguageModel
  classifier: LanguageModel
}

export const buildModels = (
  cfg: ISupportConfig,
  ai: IAiBinding | undefined,
  o: { fetch?: typeof fetch } = {},
): IModels => {
  const gw = cfg.gatewayId
  switch (cfg.provider) {
    case 'anthropic': {
      const p = createAnthropic({
        apiKey: cfg.anthropicKey ?? NO_KEY,
        ...(gw
          ? {
              baseURL: `${GATEWAY_PLACEHOLDER}/v1`,
              fetch: gatewayFetch({
                ai,
                gatewayId: gw,
                provider: 'anthropic',
                ...(cfg.anthropicKey ? { key: cfg.anthropicKey } : {}),
                ...(cfg.gatewayToken ? { token: cfg.gatewayToken } : {}),
                ...(o.fetch ? { fetch: o.fetch } : {}),
              }),
            }
          : {
              ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
              ...(o.fetch ? { fetch: o.fetch } : {}),
            }),
      })
      return { model: p(cfg.model), classifier: p(cfg.classifierModel) }
    }
    case 'google': {
      const p = createGoogleGenerativeAI({
        apiKey: cfg.googleKey ?? NO_KEY,
        ...(gw
          ? {
              baseURL: `${GATEWAY_PLACEHOLDER}/v1beta`,
              fetch: gatewayFetch({
                ai,
                gatewayId: gw,
                provider: 'google-ai-studio',
                ...(cfg.googleKey ? { key: cfg.googleKey } : {}),
                ...(cfg.gatewayToken ? { token: cfg.gatewayToken } : {}),
                ...(o.fetch ? { fetch: o.fetch } : {}),
              }),
            }
          : {
              ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
              ...(o.fetch ? { fetch: o.fetch } : {}),
            }),
      })
      return { model: p(cfg.model), classifier: p(cfg.classifierModel) }
    }
    case 'cloudflare': {
      if (!ai) {
        throw new ConfigError(
          'SUPPORT_AGENT_PROVIDER=cloudflare needs the AI binding (wrangler.jsonc "ai")',
        )
      }
      const p = createWorkersAI({
        binding: ai as unknown as Ai,
        ...(gw ? { gateway: { id: gw } } : {}),
      })
      return {
        model: p(cfg.model as Parameters<typeof p>[0]),
        classifier: p(cfg.classifierModel as Parameters<typeof p>[0]),
      }
    }
  }
}
