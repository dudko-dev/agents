import type { Credential } from '../types.ts'

/**
 * Why a web search did not run, as the chat says it (`ui/ChatScreen.tsx`): the quota of the
 * search model on the key, the model not offered to the key, the key refused, no balance, web
 * search switched off for the account, any other answer, or no answer at all.
 */
export type SearchFailureKind =
  'quota' | 'not-offered' | 'refused' | 'no-balance' | 'disabled' | 'failed' | 'network'

/** One search, as an engine is asked for it: the query and nothing of the conversation. */
export interface SearchCall {
  query: string
  maxResults: number
  freshness?: 'day' | 'week' | 'month' | 'year'
  /** The model that runs the provider's search tool. */
  model: string
  /** The provider's credential, decrypted for this call (its key goes into a header only). */
  credential: Credential
}

/** The one HTTP request of a search: POST, JSON, the key in a header - never in the URL. */
export interface SearchHttp {
  url: string
  headers: Record<string, string>
  body: string
}

/** What a provider answered, parsed: raw third-party values until the core cleans them. */
export interface SearchParsed {
  /** `{ title, url, snippet, date? }` as the provider gave them. */
  results: unknown[]
  /** The model's answer from its sources (the core shows it only when no result has a snippet). */
  summary?: string
  /** The search model's tokens, as the provider reported them. */
  usage?: { inputTokens: number; outputTokens: number; reasoningTokens: number }
  /** The search ran and failed inside a 200 (Anthropic's `web_search_tool_result_error`). */
  failure?: SearchFailureKind
}

/**
 * A provider's server-side web search as a request builder and a parser - pure, and unit-tested
 * on recorded-shape fixtures (`tests/search.test.ts`). The request is made by `agent/search.ts`.
 */
export interface SearchApi {
  request: (call: SearchCall) => SearchHttp
  parse: (json: unknown) => SearchParsed
  /** What the results are, for the model (the core's `note`): whose search, what a snippet is. */
  note: (model: string) => string
}
