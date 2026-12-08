import { parseDecisionModelSpec, type IAgentConfig, type IDecisionConfig } from '@dudko.dev/agent'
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

// The core builds it (a spec: plain data, its request pinned to the API's host by the core's safe
// fetch; a server of yours may be on a private address - the URL is yours).
export const decisionFromEnv = (
  env: Env,
  main: { providerType: string; apiKey: string },
  key: string | undefined,
): Pick<IAgentConfig, 'decisionModel' | 'decision'> => {
  const { line, decision } = decisionLineFromEnv(env, main, key)
  if (!line) return {}
  return {
    decisionModel: {
      ...line,
      ...(line.providerType === 'openai-compatible' ? { allowPrivateNetwork: true } : {}),
    },
    ...(decision ? { decision } : {}),
  }
}
