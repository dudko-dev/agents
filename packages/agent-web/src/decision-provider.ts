import type { Experimental_DecisionModel } from 'ai'
import type { IDecisionModel } from './decision.js'
import { decisionModelFromAiSdk } from './decision-run.js'
import { logprobsDecisionModel } from './decision-logprobs.js'
import type { CredentialStore } from './secrets/store.js'
import { createGuardedFetch, type IEgressPolicy } from './tools/egress.js'

/**
 * `config.decisionModel` as a spec: a decision model the agent calls itself, with the user's key.
 * The key is never written here: `credentialRef` names it in the agent's `CredentialStore`. The
 * request goes through the guarded fetch under `decisionEgressPolicy` - it can reach that API's
 * host and nothing else, POST only, no redirect.
 *
 * Only APIs that answer a page are built in (checked with a preflight, see docs/capabilities.md):
 * Google's and OpenAI's Decisions APIs, OpenRouter's (Jev and the others it routes to), and an
 * OpenAI-compatible server of yours that returns token logprobs. TypeSafe's own API refuses
 * cross-origin calls ("Disallowed CORS origin"): reach Jev through OpenRouter, or a gateway of
 * yours with an `IDecisionModel`. Anthropic is not offered: its decision model returns no
 * probabilities for a choice, and the threshold needs one.
 */
export interface IDecisionModelSpec {
  /**
   * 'google': the Gemini Decisions API (optional peer `@ai-sdk/google`). 'openai': OpenAI's
   * Decisions API (`@ai-sdk/openai`). 'openrouter': OpenRouter's Decisions API
   * (`@openrouter/ai-sdk-provider`). 'openai-compatible': a server of yours that returns
   * `logprobs` (no package): the question is a lettered multiple choice cut to one token.
   */
  providerType: 'google' | 'openai' | 'openrouter' | 'openai-compatible'
  /** e.g. 'gemini-decision-1', 'gpt-6-luna', 'typesafe/jev-1.13', or your server's model. */
  model: string
  /** Where the API key is kept in the agent's `CredentialStore` (a local server needs none). */
  credentialRef?: string
  /**
   * Replaces the public endpoint (a gateway of yours that holds the key: `credentialRef` is then
   * optional). Required for 'openai-compatible': the server's `/v1` base.
   */
  baseURL?: string
  /** Extra request headers (e.g. a gateway's own). */
  headers?: Record<string, string>
  /** Let the API itself be on a private / loopback address (a local server). Widens nothing else. */
  allowPrivateNetwork?: boolean
  /** The fetch under the guard (default `globalThis.fetch`). */
  fetch?: typeof fetch
}

export const DECISION_PROVIDERS = ['google', 'openai', 'openrouter', 'openai-compatible'] as const

/** The public endpoints. 'openai-compatible' has none: its `baseURL` is the server's. */
const DECISION_BASE_URL: Partial<Record<IDecisionModelSpec['providerType'], string>> = {
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/alpha',
}

/** An answer is a few hundred bytes; a megabyte is not an answer. */
export const DECISION_MAX_RESPONSE_BYTES = 1_000_000
/** The guard's own ceiling. The decision's real deadline is `decision.timeoutMs`. */
export const DECISION_REQUEST_TIMEOUT_MS = 15_000

export const decisionBaseUrl = (spec: IDecisionModelSpec): URL => {
  const raw = spec.baseURL ?? DECISION_BASE_URL[spec.providerType]
  if (!raw) {
    throw new Error(
      `decisionModel: provider "${spec.providerType}" needs a baseURL (your server's /v1)`,
    )
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`decisionModel: baseURL "${String(raw).slice(0, 80)}" is not a URL`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('decisionModel: baseURL must be http(s)')
  }
  return url
}

/**
 * The policy the decision call is made under: exactly the API's host, scheme and port, POST only,
 * no redirect. It is not the model's `egress` policy and takes nothing from it.
 */
export const decisionEgressPolicy = (spec: IDecisionModelSpec): IEgressPolicy => {
  const base = decisionBaseUrl(spec)
  const protocol = base.protocol === 'https:' ? 'https' : 'http'
  return {
    allow: [base.hostname],
    protocols: [protocol],
    ports: [Number(base.port || (protocol === 'https' ? 443 : 80))],
    methods: ['POST'],
    allowPrivateNetwork: spec.allowPrivateNetwork === true,
    followRedirects: false,
    maxResponseBytes: DECISION_MAX_RESPONSE_BYTES,
    timeoutMs: DECISION_REQUEST_TIMEOUT_MS,
    ...(spec.fetch ? { fetch: spec.fetch } : {}),
  }
}

export const isDecisionModelSpec = (input: unknown): input is IDecisionModelSpec =>
  typeof input === 'object' &&
  input !== null &&
  typeof (input as { decide?: unknown }).decide !== 'function' &&
  'providerType' in input

const validate = (spec: IDecisionModelSpec, credentials: CredentialStore | undefined): void => {
  if ('apiKey' in spec) {
    throw new Error(
      'decisionModel: an API key is never written into the config - store it in the CredentialStore and name it with `credentialRef`',
    )
  }
  if (!DECISION_PROVIDERS.includes(spec.providerType)) {
    throw new Error(
      `decisionModel: unknown provider "${String(spec.providerType)}" (known: ${DECISION_PROVIDERS.join(', ')}); pass an IDecisionModel for anything else`,
    )
  }
  if (typeof spec.model !== 'string' || !spec.model) {
    throw new Error('decisionModel: `model` is required')
  }
  if (spec.providerType === 'openai-compatible' && !spec.baseURL) {
    throw new Error(
      'decisionModel: provider "openai-compatible" needs a baseURL (your server\'s /v1)',
    )
  }
  decisionBaseUrl(spec)
  if (spec.credentialRef) {
    if (!credentials) {
      throw new Error(
        `decisionModel: credentialRef "${spec.credentialRef}" is set but no CredentialStore was provided to the agent`,
      )
    }
  } else if (!spec.baseURL) {
    throw new Error('decisionModel: a hosted decision API needs a credentialRef')
  }
}

/**
 * `config.decisionModel` -> the model the agent asks, or undefined when the feature is off. An
 * `IDecisionModel` passes through untouched (its requests are the host's, like a tool's).
 */
export const resolveDecisionModel = async (
  input: IDecisionModel | IDecisionModelSpec | undefined,
  credentials?: CredentialStore,
): Promise<IDecisionModel | undefined> => {
  if (input === undefined || input === null) return undefined
  if (!isDecisionModelSpec(input)) {
    if (typeof (input as IDecisionModel).decide !== 'function') {
      throw new Error('decisionModel: expected an object with `decide`, or a provider spec')
    }
    return input
  }
  validate(input, credentials)
  const apiKey = input.credentialRef
    ? await (credentials as CredentialStore).getApiKey(input.credentialRef)
    : undefined
  if (input.credentialRef && !apiKey) {
    throw new Error(
      `decisionModel: no API key found in the CredentialStore for credentialRef "${input.credentialRef}"`,
    )
  }
  const guarded = createGuardedFetch(decisionEgressPolicy(input)) as typeof fetch
  const base = decisionBaseUrl(input).href.replace(/(?<!\/)\/+$/, '')
  const name = `${input.providerType}:${input.model}`
  if (input.providerType === 'openai-compatible') {
    return logprobsDecisionModel({
      baseURL: base,
      model: input.model,
      fetch: guarded,
      ...(apiKey ? { apiKey } : {}),
      ...(input.headers ? { headers: input.headers } : {}),
      name,
    })
  }
  // A gateway that holds the key is sent none of ours; the SDKs want a value all the same.
  const key = apiKey ?? 'none'
  const headers = input.headers ? { headers: input.headers } : {}
  let model: Experimental_DecisionModel
  if (input.providerType === 'google') {
    const google = await loadPeer<typeof import('@ai-sdk/google')>('google', '@ai-sdk/google')
    model = google
      .createGoogleGenerativeAI({ baseURL: base, apiKey: key, ...headers, fetch: guarded })
      .decisionModel(input.model)
  } else if (input.providerType === 'openai') {
    const openai = await loadPeer<typeof import('@ai-sdk/openai')>('openai', '@ai-sdk/openai')
    model = openai
      .createOpenAI({ baseURL: base, apiKey: key, ...headers, fetch: guarded })
      .decisionModel(input.model)
  } else {
    const openrouter = await loadPeer<typeof import('@openrouter/ai-sdk-provider')>(
      'openrouter',
      '@openrouter/ai-sdk-provider',
    )
    model = openRouterDecisionModel(
      openrouter.createOpenRouter({
        apiKey: key,
        decisionsBaseURL: base,
        ...headers,
        fetch: guarded,
      }),
      input.model,
    )
  }
  return decisionModelFromAiSdk(model, { name })
}

// A variable import with both bundler hints, as in providers/registry.ts: the optional peer is
// left to the runtime, so a host that never uses it builds without it.
const loadPeer = async <T>(provider: string, pkg: string): Promise<T> => {
  try {
    return (await import(/* webpackIgnore: true */ /* @vite-ignore */ pkg)) as T
  } catch {
    throw new Error(
      `decisionModel: provider "${provider}" needs the package "${pkg}". Add it to your app: npm install ${pkg}`,
    )
  }
}

// OpenRouter's provider (3.x) offers its Decisions API as `evaluationModel` - the AI SDK's former
// name of the same contract (`doEvaluate` is the deprecated `doDecide`). A later version that has
// `decisionModel` is used as it is.
const openRouterDecisionModel = (
  provider: unknown,
  modelId: string,
): Experimental_DecisionModel => {
  const p = provider as {
    decisionModel?: (id: string) => Experimental_DecisionModel
    evaluationModel: (id: string) => {
      specificationVersion: 'v4'
      provider: string
      modelId: string
      supportedQuestionTypes: readonly string[]
      doEvaluate: (options: unknown) => PromiseLike<unknown>
    }
  }
  if (typeof p.decisionModel === 'function') return p.decisionModel(modelId)
  const m = p.evaluationModel(modelId)
  return {
    specificationVersion: m.specificationVersion,
    provider: m.provider,
    modelId: m.modelId,
    supportedQuestionTypes: m.supportedQuestionTypes,
    doDecide: (options: unknown) => m.doEvaluate(options),
  } as unknown as Experimental_DecisionModel
}
