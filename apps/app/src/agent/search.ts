import {
  createGuardedFetch,
  type CredentialStore,
  type ISearchConfig,
  type ISearchEngineAnswer,
  type SearchEngine,
  modelRunContextOf,
} from '@dudko.dev/agent-web'
import { searchFailureOf } from '../models/search.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { SearchFailureKind } from '../providers/search/types.ts'
import type { Credential, ProviderId } from '../providers/types.ts'
import type { FailedCall } from '../providers/unavailable.ts'
import { credentialRef } from '../state/credentials.ts'

/**
 * `web_search` for the agent (Settings: Web search, off by default): the core's `search` config
 * for the person's choice. Google searches through the core's own provider - Google Search by
 * Gemini grounding, a separate `generateContent` call with the query only; every other provider
 * through an ENGINE of the app's: one request to that provider's own server-side search
 * (`providers/search/`), the query and a fixed instruction - nothing of the conversation.
 *
 * Every request goes through `providers/http.ts`'s `providerFetch` (the only `fetch` of the app),
 * an engine's also through the core's guarded fetch bound to that one host (POST only, no
 * redirect, no cookies or referrer, bounded in size and time). The key is the search provider's
 * OWN, decrypted at the call and put into one header: it is never kept, never in React state, an
 * error, an event or a log; no other provider's request carries it. What comes back is
 * third-party text the core cleans, caps and marks untrusted (the React package shows it as
 * plain text and safe links). What a search model spent is charged to the run (phase `search`):
 * the core's provider reports Google's tokens, an engine answers its `usage`. A failed search is
 * reported (`report`) and said in the chat; the run goes on without it.
 */

/** The search in use: whose, with which model, and the version of that provider's credential. */
export interface SearchChoice {
  provider: ProviderId
  modelId: string
  /** Its name in the listing (what the chat calls it); the id when there is none. */
  label?: string
  /** Changes when that provider's credential does (the agent is keyed on it, never the key). */
  credentialVersion: number
}

/** A search that did not run: whose, with which model, why. */
export interface SearchFailure {
  provider: ProviderId
  model: string
  kind: SearchFailureKind
  /** The HTTP status, when there was an answer. */
  status?: number
}

/** A search's whole request, in ms (a search tool runs a model: slower than a plain search API). */
export const SEARCH_TIMEOUT_MS = 45_000
/** The most of an answer that is read (Anthropic's carries every result's encrypted content). */
export const SEARCH_MAX_ANSWER_BYTES = 4_000_000

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export interface SearchDeps {
  /** The provider's credential, decrypted for the call about to use it (`state/vault.ts`). */
  credential: (provider: ProviderId) => Promise<Credential | undefined>
  /** `providerFetch`. */
  fetch: Fetch
  /** A search that failed, and the run that searched, for that run's chat to say. */
  report: (failure: SearchFailure, runId: string | undefined) => void
}

const readJson = async (res: Response): Promise<unknown> => {
  try {
    return JSON.parse(await res.text())
  } catch {
    return undefined
  }
}

const aborted = (init: RequestInit | undefined): boolean => init?.signal?.aborted === true

/** What the model reads of a failed search: the provider, the model, the status - never a body. */
export const searchFailureMessage = (
  provider: ProviderId,
  model: string,
  kind: SearchFailureKind,
  status?: number,
): string => {
  const who = `${PROVIDERS[provider].label} web search (${model})`
  const why: Record<SearchFailureKind, string> = {
    quota: 'the search quota of this model on this key is used up for now, or its plan has none',
    'not-offered': 'this model is not available to this key',
    refused: 'the key was refused',
    'no-balance': 'the account has no balance left',
    disabled: 'web search is switched off for this account',
    failed: 'the search failed',
    network: 'there was no answer',
  }
  return `web_search failed: ${who}${status ? ` answered HTTP ${status}` : ''}: ${why[kind]}. Do not search again for this answer: the person is told. Answer without it.`
}

/**
 * The fetch of the core's Google provider: `providerFetch`, and a failed answer reported with
 * what it means (the status and the API's code word, read from a copy - the core reads the
 * answer itself, and keeps the key out of what it throws).
 */
const watchedFetch =
  (choice: SearchChoice, deps: SearchDeps) =>
  async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // The run that searches: the core marks the request it hands over (nothing of it is sent).
    const runId = modelRunContextOf(init)?.rootRunId
    let res: Response
    try {
      res = await deps.fetch(String(input instanceof Request ? input.url : input), init)
    } catch (err) {
      if (!aborted(init))
        deps.report({ provider: choice.provider, model: choice.modelId, kind: 'network' }, runId)
      throw err
    }
    if (!res.ok) {
      const call: FailedCall = { statusCode: res.status, body: await readJson(res.clone()) }
      deps.report(
        {
          provider: choice.provider,
          model: choice.modelId,
          kind: searchFailureOf(choice.provider, call),
          status: res.status,
        },
        runId,
      )
    }
    return res
  }

/**
 * The credential store the core's Google provider reads its key from: the Google credential of
 * the vault, decrypted at each call, under the app's own ref - and nothing else (any other ref is
 * no key; nothing is ever written through it).
 */
export const searchCredentials = (deps: Pick<SearchDeps, 'credential'>): CredentialStore => {
  const ref = credentialRef('google')
  return {
    getApiKey: async (asked) =>
      asked === ref ? (await deps.credential('google'))?.apiKey : undefined,
    setApiKey: async () => {
      throw new Error('read-only')
    },
    deleteApiKey: async () => {
      throw new Error('read-only')
    },
  }
}

/**
 * An engine: one request to the provider's own search, with its own key, to its own host only.
 * Throws (a tool error the model reads) when the search did not run - and reports why.
 */
export const searchEngine = (choice: SearchChoice, deps: SearchDeps): SearchEngine => {
  const { provider, modelId: model } = choice
  return async (query, options): Promise<ISearchEngineAnswer> => {
    const { maxResults, freshness, signal } = options
    const fail = (kind: SearchFailureKind, status?: number): never => {
      deps.report(
        { provider, model, kind, ...(status ? { status } : {}) },
        modelRunContextOf(options)?.rootRunId,
      )
      throw new Error(searchFailureMessage(provider, model, kind, status))
    }
    const api = await PROVIDERS[provider].search?.api?.()
    if (!api)
      throw new Error(`web_search failed: ${PROVIDERS[provider].label} does not search here`)
    const credential = await deps.credential(provider)
    if (!credential?.apiKey) return fail('refused')
    const http = api.request({
      query,
      maxResults,
      ...(freshness ? { freshness } : {}),
      model,
      credential,
    })
    // Bound to the host the request was built for - the provider's constant one, or its region's
    // (checked where it is made, `regionBaseUrl`): https, POST only, no redirect followed, nothing
    // of the user's (cookies, referrer) sent along, the answer bounded in size and time.
    const guarded = createGuardedFetch({
      allow: [new URL(http.url).hostname],
      methods: ['POST'],
      maxResponseBytes: SEARCH_MAX_ANSWER_BYTES,
      timeoutMs: SEARCH_TIMEOUT_MS,
      fetch: deps.fetch as typeof fetch,
    })
    let res: Response
    try {
      res = await guarded(http.url, {
        method: 'POST',
        headers: http.headers,
        body: http.body,
        ...(signal ? { signal } : {}),
      })
    } catch (err) {
      if (signal?.aborted) throw err
      return fail('network')
    }
    const json = await readJson(res)
    if (!res.ok)
      return fail(searchFailureOf(provider, { statusCode: res.status, body: json }), res.status)
    const parsed = api.parse(json)
    if (parsed.failure) return fail(parsed.failure, res.status)
    return {
      results: parsed.results as ISearchEngineAnswer['results'],
      ...(parsed.usage
        ? {
            usage: {
              ...parsed.usage,
              totalTokens: parsed.usage.inputTokens + parsed.usage.outputTokens,
            },
          }
        : {}),
      ...(parsed.summary ? { summary: parsed.summary } : {}),
      note: api.note(model),
    }
  }
}

/**
 * The core's config for a search choice: Google's built-in provider (with the store its key is
 * read from), or an engine. Undefined without a choice - search is off, and the agent has no
 * `web_search` at all.
 */
export const searchConfig = (
  choice: SearchChoice | undefined,
  deps: SearchDeps,
): { search: ISearchConfig; credentials?: CredentialStore } | undefined => {
  const search = choice ? PROVIDERS[choice.provider].search : undefined
  if (!choice || !search) return undefined
  if (!search.api) {
    // Only Google searches without an engine of the app's: through the core's own provider.
    if (choice.provider !== 'google') return undefined
    return {
      search: {
        provider: 'google',
        credentialRef: credentialRef('google'),
        model: choice.modelId,
        fetch: watchedFetch(choice, deps) as typeof fetch,
      },
      credentials: searchCredentials(deps),
    }
  }
  return { search: { engine: searchEngine(choice, deps) } }
}
