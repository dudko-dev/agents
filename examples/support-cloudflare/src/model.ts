// The models, built here as AI SDK objects (the core takes them as they are). One provider for
// everything - SUPPORT_AGENT_PROVIDER - and, with SUPPORT_AGENT_AI_GATEWAY_ID or
// SUPPORT_AGENT_AI_GATEWAY_URL, every call goes through Cloudflare AI Gateway:
//
//   anthropic   @ai-sdk/anthropic, base URL = <gateway>/anthropic + '/v1'
//   google      @ai-sdk/google,    base URL = <gateway>/google-ai-studio + '/v1beta'
//   cloudflare  workers-ai-provider over the AI binding, `{ gateway: { id } }`
//
// <gateway>/<provider> is either env.AI.gateway(id).getUrl(provider) (the binding knows the
// account: https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/<provider>), asked once per
// isolate when the first call is made, or - with SUPPORT_AGENT_AI_GATEWAY_URL, which wins - the
// gateway's custom domain + '/' + provider. On a custom domain the host names the account and the
// gateway, so the path drops both: https://ai.example.com/<provider>/... (Cloudflare's docs,
// https://developers.cloudflare.com/ai-gateway/configuration/custom-domains/ - their example is
// https://ai.example.com/openai/v1/chat/completions). The provider is given a placeholder base
// and a `fetch` that puts the gateway's in its place.
//
// Security boundary: the gateway's credentials go ONLY on requests this fetch sends, and it sends
// only to the gateway, under the provider's path (a request elsewhere, or one whose path climbs
// out of it, is refused before anything leaves). Nothing else in the Worker (Turnstile, e-mail)
// is given them. They are:
//   - SUPPORT_AGENT_AI_GATEWAY_TOKEN, an Authenticated Gateway's token: `cf-aig-authorization`;
//   - SUPPORT_AGENT_CF_ACCESS_CLIENT_ID / _SECRET, a Cloudflare Access service token for a custom
//     domain behind Access: `CF-Access-Client-Id` / `CF-Access-Client-Secret`;
//   - SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS, which stored key (BYOK) to use: `cf-aig-byok-alias`
//     (https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/).
// The provider's key may live in the gateway (BYOK): then no key is sent at all (the SDK's header
// is dropped; the gateway adds the stored key only when that header is absent). No error this
// file raises carries a header's value.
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
  // The gateway by its id (the binding gives its URL) ...
  ai?: IAiBinding | undefined
  gatewayId?: string
  // ... or at its custom domain (config.ts parsed it: https, no trailing slash). Wins.
  gatewayUrl?: string
  provider: keyof typeof KEY_HEADER
  // The provider's key, or none (the gateway holds it).
  key?: string
  token?: string
  access?: { clientId: string; clientSecret: string }
  keyAlias?: string
  fetch?: typeof fetch
}): typeof fetch => {
  let base: Promise<string> | undefined
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a))
  const resolve = (): Promise<string> => {
    if (o.gatewayUrl) return Promise.resolve(`${o.gatewayUrl}/${o.provider}`)
    if (!o.ai || !o.gatewayId) {
      throw new ConfigError(
        'SUPPORT_AGENT_AI_GATEWAY_ID needs the AI binding (wrangler.jsonc "ai")',
      )
    }
    return o.ai
      .gateway(o.gatewayId)
      .getUrl(o.provider)
      .then((u) => u.replace(/\/+$/, ''))
  }
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith(`${GATEWAY_PLACEHOLDER}/`)) {
      throw new Error('gateway fetch: a request outside the provider API')
    }
    base ??= resolve()
    base.catch(() => (base = undefined))
    const root = await base
    const target = new URL(root + url.slice(GATEWAY_PLACEHOLDER.length))
    // Only under the provider's path ('..' would climb out of it). The host cannot change: what
    // is appended to the gateway's URL starts with '/' (checked above).
    const rootUrl = new URL(root)
    if (!target.pathname.startsWith(`${rootUrl.pathname.replace(/\/+$/, '')}/`)) {
      throw new Error('gateway fetch: a request outside the provider API')
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    if (!o.key) headers.delete(KEY_HEADER[o.provider])
    if (o.token) headers.set('cf-aig-authorization', `Bearer ${o.token}`)
    if (o.keyAlias) headers.set('cf-aig-byok-alias', o.keyAlias)
    if (o.access) {
      headers.set('CF-Access-Client-Id', o.access.clientId)
      headers.set('CF-Access-Client-Secret', o.access.clientSecret)
    }
    return doFetch(target.href, { ...init, headers })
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
  const gw = cfg.gatewayId !== undefined || cfg.gatewayUrl !== undefined
  const via = (provider: keyof typeof KEY_HEADER, key: string | undefined) =>
    gatewayFetch({
      ai,
      provider,
      ...(cfg.gatewayUrl ? { gatewayUrl: cfg.gatewayUrl } : {}),
      ...(cfg.gatewayId ? { gatewayId: cfg.gatewayId } : {}),
      ...(key ? { key } : {}),
      ...(cfg.gatewayToken ? { token: cfg.gatewayToken } : {}),
      ...(cfg.gatewayAccess ? { access: cfg.gatewayAccess } : {}),
      ...(cfg.gatewayKeyAlias ? { keyAlias: cfg.gatewayKeyAlias } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    })
  switch (cfg.provider) {
    case 'anthropic': {
      const p = createAnthropic({
        apiKey: cfg.anthropicKey ?? NO_KEY,
        ...(gw
          ? {
              baseURL: `${GATEWAY_PLACEHOLDER}/v1`,
              fetch: via('anthropic', cfg.anthropicKey),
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
              fetch: via('google-ai-studio', cfg.googleKey),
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
        ...(cfg.gatewayId ? { gateway: { id: cfg.gatewayId } } : {}),
      })
      return {
        model: p(cfg.model as Parameters<typeof p>[0]),
        classifier: p(cfg.classifierModel as Parameters<typeof p>[0]),
      }
    }
  }
}
