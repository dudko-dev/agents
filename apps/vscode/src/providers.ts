// The settings of the three stages (executor = `dudkoAgent.model.*`, `planner.*`,
// `synthesizer.*`) → the models. Bring your own key: each provider's key is in VS Code's
// SecretStorage (`keys.ts`), never in a setting. The models are built here (the AI SDK's provider
// packages, bundled) and given to the agent as model objects, so nothing is imported at run time.
import { createAnthropic } from '@ai-sdk/anthropic'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createXai } from '@ai-sdk/xai'
import type { AgentModel } from '@dudko.dev/agent'

export {
  PROVIDERS,
  PROVIDER_LABELS,
  isProvider,
  keyOptional,
  type ProviderId,
} from './setup-names.ts'
import { isProvider, type ModelRole, type ProviderId } from './setup-names.ts'

/** One stage's settings as read (empty strings = inherit). */
export interface StageSetting {
  provider: string
  id: string
  baseUrl: string
}

export interface AgentSettings {
  model: StageSetting
  planner: StageSetting
  synthesizer: StageSetting
  maxIterations: number
  /** The model's context window in tokens (`dudkoAgent.model.contextWindow`); 0 / absent: the core's. */
  contextWindow?: number
}

/** The bounds of `dudkoAgent.model.contextWindow` (below: no agent fits; above: no model has it). */
export const CONTEXT_WINDOW_BOUNDS = { min: 4096, max: 2_000_000 } as const

/** The window the agent compacts against: the setting within its bounds, else the core's own. */
export const contextWindowOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.max(Math.floor(value), CONTEXT_WINDOW_BOUNDS.min), CONTEXT_WINDOW_BOUNDS.max)
    : undefined

/** One stage, resolved. */
export interface StageModel {
  provider: ProviderId
  modelId: string
  baseURL?: string
}

export type Stage = 'executor' | 'planner' | 'synthesizer'

/**
 * The chat cannot start yet: no key, or no model. The chat shows its setup card for it (never a
 * message telling the person to run a command).
 */
export class SetupNeededError extends Error {
  readonly missing: 'key' | 'model'
  constructor(missing: 'key' | 'model', message: string) {
    super(message)
    this.name = 'SetupNeededError'
    this.missing = missing
  }
}

/** A setting the person must fix; the message names it. */
export class SettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsError'
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * A base URL: `https://` anywhere, `http://` only on this machine (a local model server). No
 * credentials in it. `''` → undefined (the provider's own endpoint).
 */
export const checkBaseUrl = (raw: string, setting: string): string | undefined => {
  const value = raw.trim()
  if (!value) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new SettingsError(`${setting} is not a URL`)
  }
  if (url.username || url.password) throw new SettingsError(`${setting} must not carry credentials`)
  if (url.protocol === 'https:') return value.replace(/(?<!\/)\/+$/, '')
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname))
    return value.replace(/(?<!\/)\/+$/, '')
  throw new SettingsError(`${setting} must be https:// (or http:// on localhost)`)
}

/**
 * A custom address belongs to the provider the person set it for in their user settings (`user`).
 * Where the effective provider (`now`: a workspace's settings win) is another one, that address is
 * not used, so no key goes to an address meant for another provider; an OpenAI-compatible server
 * has its own setting (`localServer`). `withheld`: the roles whose address was set aside.
 */
export const ownAddresses = (
  now: AgentSettings,
  user: AgentSettings,
  localServer = '',
): { settings: AgentSettings; withheld: ModelRole[] } => {
  const providerOf = (s: AgentSettings, of: keyof typeof ROLES) =>
    s[of].provider.trim() || s.model.provider.trim()
  const settings = { ...now }
  const withheld: ModelRole[] = []
  for (const stage of ['model', 'planner', 'synthesizer'] as const) {
    const provider = providerOf(now, stage)
    if (provider === providerOf(user, stage)) continue
    if (now[stage].baseUrl.trim()) withheld.push(ROLES[stage])
    // A role on the model's provider takes the model's address (`resolveStages`).
    const own = stage === 'model' || provider !== providerOf(now, 'model')
    const baseUrl = provider === 'openai-compatible' && own ? localServer : ''
    settings[stage] = { ...now[stage], baseUrl }
  }
  return { settings, withheld }
}

const ROLES = { model: 'main', planner: 'planner', synthesizer: 'synthesizer' } as const

/** The three stages: the planner and the synthesizer inherit what they leave empty. */
export const resolveStages = (s: AgentSettings): Record<Stage, StageModel> => {
  if (!s.model.provider.trim()) {
    throw new SetupNeededError('key', 'Pick a provider and paste its API key: the chat shows how.')
  }
  if (!isProvider(s.model.provider)) {
    throw new SettingsError('dudkoAgent.model.provider is not a known provider')
  }
  if (!s.model.id.trim()) {
    throw new SetupNeededError('model', 'Pick a model to start: the chat shows the choice.')
  }
  const executorBase = checkBaseUrl(s.model.baseUrl, 'dudkoAgent.model.baseUrl')
  if (s.model.provider === 'openai-compatible' && !executorBase) {
    throw new SettingsError('An OpenAI-compatible server needs dudkoAgent.model.baseUrl')
  }
  const executor: StageModel = {
    provider: s.model.provider,
    modelId: s.model.id.trim(),
    ...(executorBase ? { baseURL: executorBase } : {}),
  }
  const inherit = (name: 'planner' | 'synthesizer', st: StageSetting): StageModel => {
    const provider = st.provider.trim() || executor.provider
    if (!isProvider(provider)) {
      throw new SettingsError(`dudkoAgent.${name}.provider is not a known provider`)
    }
    const same = provider === executor.provider
    const modelId = st.id.trim() || (same ? executor.modelId : '')
    if (!modelId) throw new SettingsError(`Set dudkoAgent.${name}.id for the ${provider} provider`)
    const baseURL =
      checkBaseUrl(st.baseUrl, `dudkoAgent.${name}.baseUrl`) ??
      (same ? executor.baseURL : undefined)
    if (provider === 'openai-compatible' && !baseURL) {
      throw new SettingsError(`An OpenAI-compatible server needs dudkoAgent.${name}.baseUrl`)
    }
    return { provider, modelId, ...(baseURL ? { baseURL } : {}) }
  }
  return {
    executor,
    planner: inherit('planner', s.planner),
    synthesizer: inherit('synthesizer', s.synthesizer),
  }
}

/** The providers the stages use (each needs its key, but `openai-compatible`). */
export const providersOf = (stages: Record<Stage, StageModel>): ProviderId[] => [
  ...new Set([stages.executor.provider, stages.planner.provider, stages.synthesizer.provider]),
]

/** A model object for one stage. */
export const buildModel = (stage: StageModel, apiKey: string | undefined): AgentModel => {
  const base = stage.baseURL ? { baseURL: stage.baseURL } : {}
  const key = apiKey ? { apiKey } : {}
  switch (stage.provider) {
    case 'anthropic':
      return createAnthropic({ ...base, ...key })(stage.modelId)
    case 'openai':
      return createOpenAI({ ...base, ...key })(stage.modelId)
    case 'google':
      return createGoogleGenerativeAI({ ...base, ...key })(stage.modelId)
    case 'deepseek':
      return createDeepSeek({ ...base, ...key })(stage.modelId)
    case 'xai':
      return createXai({ ...base, ...key })(stage.modelId)
    case 'openai-compatible':
      return createOpenAICompatible({
        name: 'openai-compatible',
        baseURL: stage.baseURL!,
        ...key,
        // `stream_options.include_usage` (Ollama, LM Studio, vLLM, llama.cpp take it): without it
        // a streamed call reports no tokens, and the usage and the compaction count nothing.
        includeUsage: true,
      })(stage.modelId)
  }
}
