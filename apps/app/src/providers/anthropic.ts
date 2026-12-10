import { anthropicClass } from '../models/families.ts'
import { apiKeyField, errorObjectOf, type ProviderDef } from './def.ts'
import { providerFetch } from './http.ts'
import { CHAT_ONLY, withSearch } from './types.ts'

/** Anthropic's API refuses a browser's call without this opt-in. */
export const ANTHROPIC_BROWSER = { 'anthropic-dangerous-direct-browser-access': 'true' }

/**
 * The models the web search tool supports (platform.claude.com/docs/en/agents-and-tools/tool-use/
 * web-search-tool, read 2026-11-29: Claude 4.5 and later - Haiku 4.5, Sonnet 4.5 / 4.6, Opus
 * 4.5-4.8 - and every model of the 5 series, Fable and Mythos included).
 */
const ANTHROPIC_SEARCHES =
  /^claude-(?:(?:opus|sonnet|haiku)-4-[5-9]|(?:opus|sonnet|haiku|fable|mythos)-[5-9](?:-\d+)?(?:-\d{8})?$|mythos-preview)/

/** A Claude id's version: `claude-haiku-4-5-20251001` → [4, 5], `claude-opus-5` → [5, 0]. */
const claudeVersion = (id: string): number[] => {
  const m = /-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  return m ? [Number(m[1]), Number(m[2] ?? 0)] : [0, 0]
}

export const anthropic: ProviderDef = {
  id: 'anthropic',
  label: 'Anthropic',
  blurb: 'prov.anthropic',
  keyUrl: 'https://console.anthropic.com/settings/keys',
  fields: apiKeyField('sk-ant-…'),
  capabilities: withSearch(CHAT_ONLY),
  list: async (credential, fetchImpl, now) =>
    (await import('./list/anthropic.ts')).listAnthropic(credential, fetchImpl, now),
  chat: async (modelId, credential) => {
    const { createAnthropic } = await import('@ai-sdk/anthropic')
    return createAnthropic({
      apiKey: credential.apiKey,
      headers: ANTHROPIC_BROWSER,
      fetch: providerFetch,
    })(modelId)
  },
  classify: (m) => anthropicClass(m.id),
  // Every Claude model is a chat model that calls tools.
  isChat: (m) => m.tools,
  // The Messages API's web search tool, in a request of its own (`search/anthropic.ts`).
  search: {
    is: (m) => ANTHROPIC_SEARCHES.test(m.id),
    // Haiku (the cheapest) before Sonnet before Opus before Fable / Mythos; then the newest.
    rank: (m) => [
      /haiku/.test(m.id) ? 3 : /sonnet/.test(m.id) ? 2 : /opus/.test(m.id) ? 1 : 0,
      ...claudeVersion(m.id),
    ],
    api: async () => (await import('./search/anthropic.ts')).anthropicSearch,
    // An organization whose administrator switched web search off: 400 `invalid_request_error`
    // "web search is not enabled" (the docs' words; the message is read, never shown).
    failure: ({ statusCode, body }) => {
      const error = errorObjectOf(body)
      const message = typeof error?.message === 'string' ? error.message : ''
      return statusCode === 400 &&
        error?.type === 'invalid_request_error' &&
        /web search/i.test(message) &&
        /not enabled|disabled/i.test(message)
        ? 'disabled'
        : undefined
    },
  },
  // `{ type: 'error', error: { type, message } }`.
  // Extra high and Max (the SDK's `reasoning`, Anthropic's `effort`): a model without one gets
  // the nearest it has, with a warning (`agent/thinking-levels.ts`).
  thinkingAbove: () => ['xhigh', 'max'],
  isUnavailable: ({ statusCode, body }) => {
    const type = errorObjectOf(body)?.type
    return (
      (statusCode === 404 && type === 'not_found_error') ||
      (statusCode === 403 && type === 'permission_error')
    )
  },
}
