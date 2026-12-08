import {
  resolveDecisionModel,
  type CredentialStore,
  type IDecisionConfig,
  type IDecisionModel,
  type IDecisionModelSpec,
} from '@dudko.dev/agent-web'
import { localBaseUrlOf, localHeadersOf } from '../providers/local.ts'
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
}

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

/** A provider's decision model: its credential read at each question, the model built for it. */
export const providerDecisionModel = (
  choice: Extract<DecisionChoice, { kind: 'provider' }>,
  deps: Pick<DecisionDeps, 'credential' | 'fetch'>,
): IDecisionModel => ({
  name: `${choice.provider}:${choice.modelId}`,
  decide: async (question, options) => {
    const credential = await deps.credential(choice.provider)
    if (!credential) throw new Error('decisionModel: the provider is not connected')
    const spec = decisionSpecOf(choice, credential, deps.fetch)
    const model = await resolveDecisionModel(
      spec,
      oneKey(credentialRef(choice.provider), credential.apiKey),
    )
    return (model as IDecisionModel).decide(question, options)
  },
})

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
      decisionModel: deps.device,
      decision: { confidenceThreshold: deps.deviceThreshold ?? PROVIDER_DECISION_THRESHOLD },
      planning: 'auto',
    }
  }
  return {
    decisionModel: providerDecisionModel(choice, deps),
    decision: { confidenceThreshold: PROVIDER_DECISION_THRESHOLD },
    planning: 'auto',
  }
}
