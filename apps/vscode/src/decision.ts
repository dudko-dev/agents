// `dudkoAgent.decisionModel`: a decision model for the agent's closed questions (a direct answer
// or a plan, continue or finish), in the core's one-line form - `<provider>:<model>` for Google's
// or OpenAI's Decisions API, `openai-compatible:<base URL>#<model>` for a server of yours read
// through token logprobs. Off when empty. Its key is that provider's key in SecretStorage, the
// SAME entry the chat's models use (`keys.ts`) - never another provider's, never a setting. The
// model is built here, as the chat's models are (the provider packages are bundled), and its
// request goes through the core's safe fetch under `decisionEgressPolicy`: that API's host,
// scheme and port, POST only, no redirect. Never consulted for approval, writes or commands.
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import {
  createSafeFetch,
  decisionEgressPolicy,
  decisionModelFromAiSdk,
  logprobsDecisionModel,
  parseDecisionModelSpec,
  type IDecisionConfig,
  type IDecisionModel,
} from '@dudko.dev/agent'
import { checkBaseUrl, SettingsError, SetupNeededError, type ProviderId } from './providers.ts'

export const DECISION_SETTING = 'dudkoAgent.decisionModel'
export const DECISION_THRESHOLD_SETTING = 'dudkoAgent.decisionThreshold'

/** The providers this extension bundles a decision model for. */
export const DECISION_PROVIDERS = ['google', 'openai', 'openai-compatible'] as const
type DecisionProvider = (typeof DECISION_PROVIDERS)[number]

export interface DecisionSetting {
  provider: DecisionProvider
  model: string
  baseURL?: string
}

/** The setting, read: undefined = off. Throws a `SettingsError` that names what is wrong. */
export const readDecisionSetting = (raw: unknown): DecisionSetting | undefined => {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  let line: ReturnType<typeof parseDecisionModelSpec>
  try {
    line = parseDecisionModelSpec(raw)
  } catch (err) {
    throw new SettingsError(`${DECISION_SETTING}: ${(err as Error).message}`)
  }
  const provider = line.providerType as DecisionProvider
  if (!DECISION_PROVIDERS.includes(provider)) {
    throw new SettingsError(
      `${DECISION_SETTING}: "${line.providerType}" is not offered here (${DECISION_PROVIDERS.join(', ')})`,
    )
  }
  // A server of yours: https anywhere, http on this machine only, no credentials in the URL.
  const baseURL = line.baseURL ? checkBaseUrl(line.baseURL, DECISION_SETTING) : undefined
  return { provider, model: line.model, ...(baseURL ? { baseURL } : {}) }
}

/** The threshold setting: a number 0..1, else the core's default. */
export const decisionConfigOf = (threshold: unknown): IDecisionConfig =>
  typeof threshold === 'number' && Number.isFinite(threshold) && threshold >= 0 && threshold <= 1
    ? { confidenceThreshold: threshold }
    : {}

/** The model, with its provider's key (`undefined`: a server that needs none). */
export const buildDecisionModel = (
  setting: DecisionSetting,
  key: string | undefined,
): IDecisionModel => {
  const name = `${setting.provider}:${setting.model}`
  if (!key && setting.provider !== 'openai-compatible') {
    throw new SetupNeededError(
      'key',
      `${DECISION_SETTING} names ${setting.provider}: add its API key (the setup card).`,
    )
  }
  const spec = {
    providerType: setting.provider,
    model: setting.model,
    ...(setting.baseURL ? { baseURL: setting.baseURL } : {}),
    // checkBaseUrl let only loopback through on http.
    ...(setting.provider === 'openai-compatible' ? { allowPrivateNetwork: true } : {}),
  }
  const fetch = createSafeFetch(decisionEgressPolicy(spec)) as typeof globalThis.fetch
  if (setting.provider === 'openai-compatible') {
    return logprobsDecisionModel({
      baseURL: setting.baseURL as string,
      model: setting.model,
      fetch,
      ...(key ? { apiKey: key } : {}),
      name,
    })
  }
  const model =
    setting.provider === 'google'
      ? createGoogleGenerativeAI({ apiKey: key as string, fetch }).decisionModel(setting.model)
      : createOpenAI({ apiKey: key as string, fetch }).decisionModel(setting.model)
  return decisionModelFromAiSdk(model, { name })
}

/** The key's provider (the same SecretStorage entry as the chat's). */
export const decisionKeyProvider = (setting: DecisionSetting): ProviderId => setting.provider
