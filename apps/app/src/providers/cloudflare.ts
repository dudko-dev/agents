import { cloudflareClass } from '../models/families.ts'
import type { ProviderDef } from './def.ts'
import { ProviderError } from './errors.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY, type Credential } from './types.ts'

/** A Cloudflare account ID: 32 hexadecimal characters. */
export const isCloudflareAccountId = (value: string): boolean =>
  /^[0-9a-f]{32}$/i.test(value.trim())

/** An AI Gateway id as Cloudflare allows them: letters, digits, `-` and `_`, at most 64. */
export const isCloudflareGatewayId = (value: string): boolean =>
  /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/i.test(value.trim())

/**
 * AI Gateway's OpenAI-compatible base for a credential - checked HERE, not only in the form: an
 * account or gateway id that is not one (a `/`, a `?`, `..`) never becomes part of the URL.
 */
export const cloudflareBaseUrl = (credential: Credential): string => {
  const account = (credential.accountId ?? '').trim()
  const gateway = (credential.gatewayId ?? '').trim() || 'default'
  if (!isCloudflareAccountId(account) || !isCloudflareGatewayId(gateway))
    throw new ProviderError('invalid-credential')
  return `https://gateway.ai.cloudflare.com/v1/${account}/${gateway}/compat`
}

/** The headers of a call through AI Gateway: the API token, and the gateway's own when it has one. */
export const cloudflareHeaders = (credential: Credential): Record<string, string> => ({
  authorization: `Bearer ${credential.apiToken}`,
  ...(credential.gatewayToken
    ? { 'cf-aig-authorization': `Bearer ${credential.gatewayToken}` }
    : {}),
})

export const cloudflare: ProviderDef = {
  id: 'cloudflare',
  label: 'Cloudflare',
  blurb: 'prov.cloudflare',
  keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  fields: [
    { name: 'accountId', label: 'cf.accountId', secret: false, required: true },
    {
      name: 'gatewayId',
      label: 'cf.gatewayId',
      secret: false,
      required: true,
      defaultValue: 'default',
    },
    { name: 'apiToken', label: 'cf.apiToken', secret: true, required: true },
    {
      name: 'gatewayToken',
      label: 'cf.gatewayToken',
      secret: true,
      required: false,
      hint: 'cf.gatewayTokenHint',
    },
  ],
  capabilities: CHAT_ONLY,
  // Its browser access is unverified: an unanswered request is said in Cloudflare's own sentence.
  unreachable: 'cloudflare',
  list: async (credential, fetchImpl, now) =>
    (await import('./list/cloudflare.ts')).listCloudflare(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
    return createOpenAICompatible({
      name: 'cloudflare',
      baseURL: cloudflareBaseUrl(credential),
      apiKey: credential.apiToken,
      fetch: providerFetch,
      ...(credential.gatewayToken
        ? { headers: { 'cf-aig-authorization': `Bearer ${credential.gatewayToken}` } }
        : {}),
    }).chatModel(`workers-ai/${modelId}`)
  },
  classify: (m) => cloudflareClass(m.id),
  isChat: (m) => m.tools,
  isUnavailable: ({ statusCode, body }) => {
    if (statusCode === 404) return true
    if (statusCode !== 400) return false
    const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    const errors = Array.isArray(o.errors) ? (o.errors as Record<string, unknown>[]) : []
    const message = [
      (o.error as Record<string, unknown> | undefined)?.message,
      ...errors.map((e) => e?.message),
      typeof o.error === 'string' ? o.error : undefined,
    ]
      .filter((m): m is string => typeof m === 'string')
      .join(' ')
    // Workers AI's "No such model" (code 5007).
    return errors.some((e) => e?.code === 5007) || /no such model/i.test(message)
  },
}
