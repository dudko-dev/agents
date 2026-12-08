import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import {
  decisionModelFromAiSdk,
  logprobsDecisionModel,
  parseDecisionModelSpec,
  type IAgentConfig,
  type IDecisionConfig,
  type IDecisionModel,
} from '@dudko.dev/agent'
import { ConfigError, optionalInt, str, type Env } from './env.ts'

// AGENT_DECISION_MODEL: the agent's decision model - the `dd-agent` CLI's variable, the same form
// (`<provider>:<model>`, or `openai-compatible:<base URL>#<model>` for a server of yours read
// through token logprobs), parsed by the core's `parseDecisionModelSpec`. Off when unset. The key:
// AGENT_DECISION_API_KEY, else AGENT_API_KEY when the decision model is on the agent's own provider
// (one key, one provider - never another provider's). AGENT_DECISION_THRESHOLD (0..1, default 0.8)
// and AGENT_DECISION_TIMEOUT_MS go to `decision`. Only the providers whose packages this example
// installs; Anthropic is not a decision model (no probabilities).
export const DECISION_PROVIDERS = ['google', 'openai', 'openai-compatible'] as const
export type DecisionProvider = (typeof DECISION_PROVIDERS)[number]

export interface IDecisionLine {
  providerType: DecisionProvider
  model: string
  baseURL?: string
  apiKey?: string
}

export const decisionLineFromEnv = (
  env: Env,
  main: { providerType: string; apiKey: string },
  key: string | undefined,
): { line?: IDecisionLine; decision?: IDecisionConfig } => {
  const raw = str(env, 'AGENT_DECISION_MODEL')
  const threshold = str(env, 'AGENT_DECISION_THRESHOLD')
  const timeout = str(env, 'AGENT_DECISION_TIMEOUT_MS')
  if (!raw || ['off', 'false', '0', 'no'].includes(raw.toLowerCase())) {
    const stray = [
      threshold && 'AGENT_DECISION_THRESHOLD',
      timeout && 'AGENT_DECISION_TIMEOUT_MS',
      key && 'AGENT_DECISION_API_KEY',
    ].filter(Boolean)
    if (stray.length) {
      throw new ConfigError(`${stray.join(', ')} set but AGENT_DECISION_MODEL is not`)
    }
    return {}
  }
  let parsed: ReturnType<typeof parseDecisionModelSpec>
  try {
    parsed = parseDecisionModelSpec(raw)
  } catch (err) {
    throw new ConfigError(`AGENT_DECISION_MODEL: ${(err as Error).message}`)
  }
  const providerType = parsed.providerType as DecisionProvider
  if (!DECISION_PROVIDERS.includes(providerType)) {
    throw new ConfigError(
      `AGENT_DECISION_MODEL=${parsed.providerType}:...: its SDK package is not installed in this example (installed: ${DECISION_PROVIDERS.join(', ')})`,
    )
  }
  const apiKey = key ?? (providerType === main.providerType ? main.apiKey : undefined)
  if (!apiKey && providerType !== 'openai-compatible') {
    throw new ConfigError(
      `AGENT_DECISION_MODEL=${providerType}:... needs AGENT_DECISION_API_KEY (AGENT_API_KEY serves only when AGENT_PROVIDER_TYPE=${providerType})`,
    )
  }
  const confidenceThreshold = threshold === undefined ? undefined : Number(threshold)
  if (
    confidenceThreshold !== undefined &&
    !(Number.isFinite(confidenceThreshold) && confidenceThreshold >= 0 && confidenceThreshold <= 1)
  ) {
    throw new ConfigError(`AGENT_DECISION_THRESHOLD must be a number 0..1, got: ${threshold}`)
  }
  const timeoutMs = optionalInt(env, 'AGENT_DECISION_TIMEOUT_MS', { min: 0 })
  const decision: IDecisionConfig = {
    ...(confidenceThreshold !== undefined ? { confidenceThreshold } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  }
  return {
    line: {
      providerType,
      model: parsed.model,
      ...(parsed.baseURL ? { baseURL: parsed.baseURL } : {}),
      ...(apiKey ? { apiKey } : {}),
    },
    ...(Object.keys(decision).length ? { decision } : {}),
  }
}

const PUBLIC_BASE: Record<Exclude<DecisionProvider, 'openai-compatible'>, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
}

// The core's safe fetch does its own DNS lookup, which workerd does not offer: here the request is
// pinned by the URL instead - the API's origin exactly (scheme, host, port), POST only, a redirect
// refused (`redirect: 'error'`) - the rules of the core's `decisionEgressPolicy`, but for the
// address check, which is workerd's own (a Worker reaches no private network).
export const pinnedDecisionFetch = (base: string): typeof fetch => {
  const origin = new URL(base).origin
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (url.origin !== origin || method !== 'POST') {
      return Promise.reject(
        new Error(`decisionModel: ${method} ${url.origin} refused (only POST ${origin})`),
      )
    }
    return fetch(input, { ...init, redirect: 'error' })
  }) as typeof fetch
}

// Built HERE, as the agent's model is (agent-config.ts: the bundle imports its providers).
export const decisionModelOf = (line: IDecisionLine): IDecisionModel => {
  const name = `${line.providerType}:${line.model}`
  const apiKey = line.apiKey ?? 'none'
  if (line.providerType === 'openai-compatible') {
    return logprobsDecisionModel({
      baseURL: line.baseURL as string,
      model: line.model,
      fetch: pinnedDecisionFetch(line.baseURL as string),
      ...(line.apiKey ? { apiKey: line.apiKey } : {}),
      name,
    })
  }
  const baseURL = line.baseURL ?? PUBLIC_BASE[line.providerType]
  const fetch = pinnedDecisionFetch(baseURL)
  const model =
    line.providerType === 'google'
      ? createGoogleGenerativeAI({ apiKey, baseURL, fetch }).decisionModel(line.model)
      : createOpenAI({ apiKey, baseURL, fetch }).decisionModel(line.model)
  return decisionModelFromAiSdk(model, { name })
}

export const decisionFromEnv = (
  env: Env,
  main: { providerType: string; apiKey: string },
  key: string | undefined,
): Pick<IAgentConfig, 'decisionModel' | 'decision'> => {
  const { line, decision } = decisionLineFromEnv(env, main, key)
  if (!line) return {}
  return { decisionModel: decisionModelOf(line), ...(decision ? { decision } : {}) }
}
