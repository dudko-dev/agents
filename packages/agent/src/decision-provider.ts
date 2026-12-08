import type { Experimental_DecisionModel } from 'ai'
import { decisionModelFromAiSdk, type IDecisionModel } from './decision.ts'
import { logprobsDecisionModel } from './decision-logprobs.ts'
import { createSafeFetch, type IEgressPolicy } from './safe-fetch.ts'

// `config.decisionModel` as a spec: a decision model the agent builds and calls itself. The
// request goes through `createSafeFetch` under `decisionEgressPolicy` - exactly that API's host,
// scheme and port, POST only, no redirect - whatever the model's own `egress` is.
//
// The same providers as the browser sibling's spec, plus 'typesafe' (TypeSafe's own API refuses a
// browser, not a server). Anthropic is not offered: its decision model returns no probabilities
// for a choice, and the threshold needs one. The key is in the spec, as in every stage block of
// this package (a server's config comes from its environment); it reaches the API's host only.
export interface IDecisionModelSpec {
  // 'google': the Gemini Decisions API (`@ai-sdk/google`). 'openai': OpenAI's Decisions API
  // (`@ai-sdk/openai`). 'openrouter': OpenRouter's Decisions API (`@openrouter/ai-sdk-provider`).
  // 'typesafe': TypeSafe's Jev (`@ai-sdk/typesafe-ai`). 'openai-compatible': a server of yours
  // that returns `logprobs` (no package): the question is a lettered multiple choice cut to one
  // token.
  providerType: 'google' | 'openai' | 'openrouter' | 'typesafe' | 'openai-compatible'
  // e.g. 'gemini-decision-1', 'gpt-6-luna', 'typesafe/jev-1.13', 'jev-latest', your server's model.
  model: string
  // The API key (a local server usually needs none).
  apiKey?: string
  // Replaces the public endpoint (a gateway of yours that holds the key: `apiKey` is then
  // optional). Required for 'openai-compatible': the server's `/v1` base.
  baseURL?: string
  // Extra request headers (e.g. a gateway's own).
  headers?: Record<string, string>
  // Let the API itself be on a private / loopback address (a local server). Widens nothing else.
  allowPrivateNetwork?: boolean
}

export const DECISION_PROVIDERS = [
  'google',
  'openai',
  'openrouter',
  'typesafe',
  'openai-compatible',
] as const

// The public endpoints. 'openai-compatible' has none: its `baseURL` is the server's.
const DECISION_BASE_URL: Partial<Record<IDecisionModelSpec['providerType'], string>> = {
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/alpha',
  typesafe: 'https://api.typesafe.ai/v1',
}

// An answer is a few hundred bytes; a megabyte is not an answer.
export const DECISION_MAX_RESPONSE_BYTES = 1_000_000
// The guard's own ceiling. The decision's real deadline is `decision.timeoutMs`.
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

// The policy the decision call is made under: exactly the API's host, scheme and port, POST only,
// no redirect. It is not the model's `egress` policy and takes nothing from it.
export const decisionEgressPolicy = (spec: IDecisionModelSpec): IEgressPolicy => {
  const base = decisionBaseUrl(spec)
  const protocol = base.protocol === 'https:' ? 'https' : 'http'
  return {
    allow: [base.hostname],
    protocols: [protocol],
    ports: [Number(base.port || (protocol === 'https' ? 443 : 80))],
    methods: ['POST'],
    allowPrivateNetwork: spec.allowPrivateNetwork === true,
    maxRedirects: 0,
    maxResponseBytes: DECISION_MAX_RESPONSE_BYTES,
    timeoutMs: DECISION_REQUEST_TIMEOUT_MS,
  }
}

export const isDecisionModelSpec = (input: unknown): input is IDecisionModelSpec =>
  typeof input === 'object' &&
  input !== null &&
  typeof (input as { decide?: unknown }).decide !== 'function' &&
  'providerType' in input

const validate = (spec: IDecisionModelSpec): void => {
  if (!(DECISION_PROVIDERS as readonly string[]).includes(spec.providerType)) {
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
  if (spec.providerType !== 'openai-compatible' && !spec.apiKey && !spec.baseURL) {
    throw new Error(`decisionModel: provider "${spec.providerType}" needs an apiKey`)
  }
}

const PEER: Record<Exclude<IDecisionModelSpec['providerType'], 'openai-compatible'>, string> = {
  google: '@ai-sdk/google',
  openai: '@ai-sdk/openai',
  openrouter: '@openrouter/ai-sdk-provider',
  typesafe: '@ai-sdk/typesafe-ai',
}

const loadPeer = async <T>(provider: string, pkg: string): Promise<T> => {
  try {
    return (await import(pkg)) as T
  } catch {
    throw new Error(
      `decisionModel: provider "${provider}" needs the package "${pkg}" (npm install ${pkg})`,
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

// Build the model of a validated spec (imports its optional peer).
const buildDecisionModel = async (spec: IDecisionModelSpec): Promise<IDecisionModel> => {
  const fetch = createSafeFetch(decisionEgressPolicy(spec)) as typeof globalThis.fetch
  const base = decisionBaseUrl(spec).href.replace(/(?<!\/)\/+$/, '')
  const name = `${spec.providerType}:${spec.model}`
  if (spec.providerType === 'openai-compatible') {
    return logprobsDecisionModel({
      baseURL: base,
      model: spec.model,
      fetch,
      ...(spec.apiKey ? { apiKey: spec.apiKey } : {}),
      ...(spec.headers ? { headers: spec.headers } : {}),
      name,
    })
  }
  // A gateway that holds the key is sent none of ours; the SDKs want a value all the same.
  const apiKey = spec.apiKey ?? 'none'
  const headers = spec.headers ? { headers: spec.headers } : {}
  const pkg = PEER[spec.providerType]
  let model: Experimental_DecisionModel
  if (spec.providerType === 'google') {
    const m = await loadPeer<typeof import('@ai-sdk/google')>(spec.providerType, pkg)
    model = m
      .createGoogleGenerativeAI({ baseURL: base, apiKey, ...headers, fetch })
      .decisionModel(spec.model)
  } else if (spec.providerType === 'openai') {
    const m = await loadPeer<typeof import('@ai-sdk/openai')>(spec.providerType, pkg)
    model = m.createOpenAI({ baseURL: base, apiKey, ...headers, fetch }).decisionModel(spec.model)
  } else if (spec.providerType === 'typesafe') {
    const m = await loadPeer<typeof import('@ai-sdk/typesafe-ai')>(spec.providerType, pkg)
    model = m
      .createTypeSafeAi({ baseURL: base, apiKey, ...headers, fetch })
      .decisionModel(spec.model)
  } else {
    const m = await loadPeer<typeof import('@openrouter/ai-sdk-provider')>(spec.providerType, pkg)
    model = openRouterDecisionModel(
      m.createOpenRouter({ apiKey, decisionsBaseURL: base, ...headers, fetch }),
      spec.model,
    )
  }
  return decisionModelFromAiSdk(model, { name })
}

// One model per spec object: the peer is imported once, on the first question.
const built = new WeakMap<IDecisionModelSpec, IDecisionModel>()

// `config.decisionModel` -> the model the agent asks, or undefined when the feature is off. An
// `IDecisionModel` passes through untouched (its requests are the host's, like a tool's). A spec
// is checked HERE (createAgent calls this, so a spec that cannot work is a configuration error)
// and built on its first question: a missing package is then that question's error, and the
// ordinary model call runs.
export const resolveDecisionModel = (
  input: IDecisionModel | IDecisionModelSpec | undefined,
): IDecisionModel | undefined => {
  if (input === undefined || input === null) return undefined
  if (!isDecisionModelSpec(input)) {
    if (typeof (input as IDecisionModel).decide !== 'function') {
      throw new Error('decisionModel: expected an object with `decide`, or a provider spec')
    }
    return input
  }
  const cached = built.get(input)
  if (cached) return cached
  validate(input)
  let model: Promise<IDecisionModel> | undefined
  const lazy: IDecisionModel = {
    name: `${input.providerType}:${input.model}`,
    decide: async (question, options) => {
      model ??= buildDecisionModel(input)
      // A failed build is not cached: the next question tries again.
      model.catch(() => {
        model = undefined
      })
      return (await model).decide(question, options)
    },
  }
  built.set(input, lazy)
  return lazy
}

// A decision model named in one line, as an environment carries it (the CLI's
// AGENT_DECISION_MODEL, the swarms' DECISION_MODEL): `<provider>:<model>`, and for your own server
// `openai-compatible:<base URL>#<model>`. The key is NOT in the line: the host adds it. Throws
// with the accepted forms on anything else.
export const parseDecisionModelSpec = (
  value: string,
): Pick<IDecisionModelSpec, 'providerType' | 'model' | 'baseURL'> => {
  const text = value.trim()
  const at = text.indexOf(':')
  const provider = at > 0 ? text.slice(0, at).trim() : ''
  const rest = at > 0 ? text.slice(at + 1).trim() : ''
  const forms = `${DECISION_PROVIDERS.filter((p) => p !== 'openai-compatible')
    .map((p) => `${p}:<model>`)
    .join(', ')} or openai-compatible:<base URL>#<model>`
  if (!(DECISION_PROVIDERS as readonly string[]).includes(provider) || !rest) {
    throw new Error(`a decision model is ${forms}; got "${text.slice(0, 80)}"`)
  }
  if (provider === 'openai-compatible') {
    const hash = rest.lastIndexOf('#')
    const baseURL = hash > 0 ? rest.slice(0, hash).trim() : ''
    const model = hash > 0 ? rest.slice(hash + 1).trim() : ''
    if (!baseURL || !model) {
      throw new Error(
        `a decision model on your own server is openai-compatible:<base URL>#<model>; got "${text.slice(0, 80)}"`,
      )
    }
    decisionBaseUrl({ providerType: 'openai-compatible', model, baseURL })
    return { providerType: 'openai-compatible', model, baseURL }
  }
  return { providerType: provider as IDecisionModelSpec['providerType'], model: rest }
}
