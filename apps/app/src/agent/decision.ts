import {
  createGuardedFetch,
  decisionEgressPolicy,
  decisionModelFromAiSdk,
  resolveDecisionModel,
  type CredentialStore,
  type IDecisionConfig,
  type IDecisionModel,
  type IDecisionModelSpec,
} from '@dudko.dev/agent-web'
import { backendId, type Backend } from '../capabilities/registry.ts'
import type { ProviderListing } from '../models/rank.ts'
import { localBaseUrlOf, localHeadersOf } from '../providers/local.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type Credential, type ProviderId } from '../providers/types.ts'
import { credentialRef } from '../state/credentials.ts'

/**
 * The Decisions role (Settings → Models, off by default): a decision model answers the agent's
 * closed questions - does a message need a plan (the core's `planning: 'auto'`), continue or
 * finish after a failed step - with a choice and a probability, in place of a model call. Below
 * the threshold, on an error or a timeout, the ordinary call runs (the core's `askDecisionModel`).
 *
 * Who answers:
 * - a cloud decision API of a connected provider (`DECISION_MODELS`: Google's and OpenAI's
 *   Decisions APIs, OpenRouter's) - its key, the provider's own, read from the vault AT EACH
 *   QUESTION and given to the core's spec for that one call (never kept, never in React state);
 *   the request through the core's guarded fetch under `decisionEgressPolicy` (that API's host,
 *   POST, no redirect) over `providerFetch`;
 * - one of the person's own servers ("Your server"): a model of its listing read through token
 *   logprobs (the core's `openai-compatible` spec - a lettered question cut to one token), with the
 *   server's own address, key and headers; a server that returns no logprobs is said once and
 *   not asked again (the event's error);
 * - the classifier on this device (`device-models/`, `deviceDecisionModel`): nothing sent.
 *
 * Never a gate: the core does not consult it for consent, egress or anything that lets the model
 * do more. Anthropic is not offered (its decision model gives no probabilities).
 */

/** The decision model each provider offers (its id in its Decisions API). */
export const DECISION_MODELS: Partial<
  Record<ProviderId, { model: string; spec: 'google' | 'openai' | 'openrouter' }>
> = {
  google: { model: 'gemini-decision-1', spec: 'google' },
  openai: { model: 'gpt-6-luna', spec: 'openai' },
  openrouter: { model: 'typesafe/jev-1.13', spec: 'openrouter' },
}

/** Whether a provider can answer as a decision model here (a cloud API, or a server of yours). */
export const offersDecisions = (provider: ProviderId): boolean =>
  isServerProvider(provider) || DECISION_MODELS[provider] !== undefined

/** A server's models that can answer as a decision model: its chat models (not its pictures,
 * voices or embeddings). */
const serverDecisionModels = (provider: ProviderId, listings: readonly ProviderListing[]) =>
  (listings.find((l) => l.provider === provider)?.models ?? []).filter(
    (m) => !m.image && !m.speech && !m.embedding,
  )

/**
 * The registry's decision models from providers (`usePublishRegistry`'s `decisionBackends`): each
 * connected provider's cloud Decisions API (paid with its key), and each model of the person's
 * servers read through logprobs (free). The classifier on this device is the registry's own
 * device backend (`device:<id>`, its download state with it).
 */
export const decisionBackends = (
  connected: readonly ProviderId[],
  listings: readonly ProviderListing[],
): Backend[] => {
  const out: Backend[] = []
  for (const provider of connected) {
    const cloud = DECISION_MODELS[provider]
    const label = PROVIDERS[provider].label
    const models = cloud
      ? [{ id: cloud.model, label: cloud.model }]
      : isServerProvider(provider)
        ? serverDecisionModels(provider, listings)
        : []
    for (const m of models)
      out.push({
        id: backendId(provider, m.id),
        capability: 'decisions',
        label: m.label || m.id,
        kind: cloud ? 'cloud' : 'server',
        billing: cloud ? 'paid' : 'free',
        state: { s: 'ready' },
        provider,
        modelId: m.id,
        note: cloud
          ? `${label}'s Decisions API, paid with the key's quota`
          : `the person's own server (${label}) read through token logprobs, no provider's bill`,
        isDefault: false,
      })
  }
  return out
}

/** The decision model in use. */
export type DecisionChoice =
  | {
      kind: 'provider'
      provider: ProviderId
      /** The cloud API's model, or the server's model id. */
      modelId: string
      /** Changes when that provider's credential does (the agent is keyed on it, never the key). */
      credentialVersion: number
    }
  | { kind: 'device' }

/**
 * The thresholds. A cloud decision model's probabilities are its own (the core's default). The
 * classifier on this device is weaker: its threshold is the one measured on the agent's own
 * questions (`tests/decision-device.test.ts`, `DEVICE_DECISION_THRESHOLD`).
 */
export const PROVIDER_DECISION_THRESHOLD = 0.8

export interface DecisionDeps {
  /** The provider's credential, decrypted for the call about to use it (`state/vault.ts`). */
  credential: (provider: ProviderId) => Promise<Credential | undefined>
  /** `providerFetch`. */
  fetch: typeof fetch
  /** The classifier on this device (absent where the host has no on-device models). */
  device?: IDecisionModel
  /** Its threshold. */
  deviceThreshold?: number
  /** Its backend id in the capability registry (`device:<id>`). */
  deviceBackend?: string
  /**
   * Whether the registry's Decisions backend in use is this one and ready, read at EACH question
   * (`registrySnapshot()`): a model that left (a disconnected key, a deleted download) is not
   * asked - the ordinary model call runs. Absent: not checked (tests).
   */
  inUse?: (backendId: string) => boolean
}

/** The model, asked only while the registry says it is the Decisions backend in use and ready. */
const whileInUse = (
  model: IDecisionModel,
  id: string,
  inUse: DecisionDeps['inUse'],
): IDecisionModel =>
  inUse
    ? {
        ...(model.name ? { name: model.name } : {}),
        decide: async (question, options) => {
          if (!inUse(id))
            throw new Error('decisionModel: not the Decisions model in use, or not ready here')
          return model.decide(question, options)
        },
      }
    : model

/** A store that gives one key, for one ref, once: nothing is kept. */
const oneKey = (ref: string, key: string | undefined): CredentialStore => ({
  getApiKey: async (asked) => (asked === ref ? key : undefined),
  setApiKey: async () => {
    throw new Error('read-only')
  },
  deleteApiKey: async () => {
    throw new Error('read-only')
  },
})

/** The core's spec for a provider choice and its credential (exported for the tests). */
export const decisionSpecOf = (
  choice: Extract<DecisionChoice, { kind: 'provider' }>,
  credential: Credential,
  fetchImpl: typeof fetch,
): IDecisionModelSpec => {
  const ref = credentialRef(choice.provider)
  if (isServerProvider(choice.provider)) {
    const headers = localHeadersOf(credential)
    return {
      providerType: 'openai-compatible',
      model: choice.modelId,
      baseURL: localBaseUrlOf(credential),
      ...(credential.apiKey ? { credentialRef: ref } : {}),
      ...(Object.keys(headers).length ? { headers } : {}),
      // The person's own server: on this machine or their network, as its chat calls are.
      allowPrivateNetwork: true,
      fetch: fetchImpl,
    }
  }
  const offered = DECISION_MODELS[choice.provider]
  if (!offered) throw new Error(`${choice.provider} offers no decision model here`)
  return {
    providerType: offered.spec,
    model: choice.modelId,
    credentialRef: ref,
    fetch: fetchImpl,
  }
}

/** The cloud Decisions APIs' addresses (the core's defaults; its guard allows exactly that host). */
const CLOUD_BASE: Record<'google' | 'openai' | 'openrouter', string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/alpha',
}

/**
 * A cloud decision model, built by the app as its chat models are: the provider's SDK imported by
 * its NAME (the core's spec loads an optional peer by a variable specifier, which a bundled app
 * cannot resolve), its requests through the core's guarded fetch under `decisionEgressPolicy`
 * (that API's host and port, POST, no redirect, bounded) over `providerFetch`.
 */
const cloudDecisionModel = async (
  spec: IDecisionModelSpec,
  apiKey: string,
): Promise<IDecisionModel> => {
  const kind = spec.providerType
  if (kind !== 'google' && kind !== 'openai' && kind !== 'openrouter')
    throw new Error(`decisionModel: ${kind} is not a cloud Decisions API`)
  const fetchImpl = createGuardedFetch(decisionEgressPolicy(spec)) as typeof fetch
  const baseURL = CLOUD_BASE[kind]
  const name = `${kind}:${spec.model}`
  if (kind === 'google') {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    return decisionModelFromAiSdk(
      createGoogleGenerativeAI({ baseURL, apiKey, fetch: fetchImpl }).decisionModel(spec.model),
      { name },
    )
  }
  if (kind === 'openai') {
    const { createOpenAI } = await import('@ai-sdk/openai')
    return decisionModelFromAiSdk(
      createOpenAI({ baseURL, apiKey, fetch: fetchImpl }).decisionModel(spec.model),
      { name },
    )
  }
  const { createOpenRouter } = await import('@openrouter/ai-sdk-provider')
  const provider = createOpenRouter({ apiKey, decisionsBaseURL: baseURL, fetch: fetchImpl })
  return decisionModelFromAiSdk(openRouterDecisionModel(provider, spec.model), { name })
}

type AiSdkDecisionModel = Parameters<typeof decisionModelFromAiSdk>[0]

/**
 * OpenRouter's provider (3.x) offers its Decisions API as `evaluationModel` - the AI SDK's former
 * name of the contract (`doEvaluate` is the deprecated `doDecide`); as the core reads it.
 */
const openRouterDecisionModel = (provider: unknown, modelId: string): AiSdkDecisionModel => {
  const p = provider as {
    decisionModel?: (id: string) => AiSdkDecisionModel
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
  } as unknown as AiSdkDecisionModel
}

/** A provider's decision model: its credential read at each question, the model built for it. */
export const providerDecisionModel = (
  choice: Extract<DecisionChoice, { kind: 'provider' }>,
  deps: Pick<DecisionDeps, 'credential' | 'fetch'>,
): IDecisionModel => {
  // The model is built anew for each question (its key is not kept), so what the core's logprobs
  // model remembers - a server that answered without logprobs is not asked again - is kept here,
  // for this choice and credential (the agent, and this, is rebuilt when either changes).
  let refused: Error | undefined
  return {
    name: `${choice.provider}:${choice.modelId}`,
    decide: async (question, options) => {
      if (refused) throw refused
      const credential = await deps.credential(choice.provider)
      if (!credential) throw new Error('decisionModel: the provider is not connected')
      const spec = decisionSpecOf(choice, credential, deps.fetch)
      const model = isServerProvider(choice.provider)
        ? await resolveDecisionModel(
            spec,
            oneKey(credentialRef(choice.provider), credential.apiKey),
          )
        : await cloudDecisionModel(spec, credential.apiKey ?? '')
      try {
        return await (model as IDecisionModel).decide(question, options)
      } catch (err) {
        if (isServerProvider(choice.provider) && NO_LOGPROBS.test(String(err)))
          refused = err as Error
        throw err
      }
    },
  }
}

/** The core's words for a server that answered without logprobs (it is not asked again). */
const NO_LOGPROBS = /answered without logprobs/

/**
 * The core's config for the choice: the model, its threshold, and `planning: 'auto'` - with a
 * decision model the triage ("does this need a plan?") is asked of it first. Undefined: off.
 */
export const decisionConfig = (
  choice: DecisionChoice | undefined,
  deps: DecisionDeps,
): { decisionModel: IDecisionModel; decision: IDecisionConfig; planning: 'auto' } | undefined => {
  if (!choice) return undefined
  if (choice.kind === 'device') {
    if (!deps.device) return undefined
    return {
      decisionModel: whileInUse(deps.device, deps.deviceBackend ?? 'device', deps.inUse),
      decision: { confidenceThreshold: deps.deviceThreshold ?? PROVIDER_DECISION_THRESHOLD },
      planning: 'auto',
    }
  }
  return {
    decisionModel: whileInUse(
      providerDecisionModel(choice, deps),
      backendId(choice.provider, choice.modelId),
      deps.inUse,
    ),
    decision: { confidenceThreshold: PROVIDER_DECISION_THRESHOLD },
    planning: 'auto',
  }
}
