import { backendId, type Backend } from '../capabilities/registry.ts'
import type { ProviderListing } from '../models/rank.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'

/**
 * The Decisions role's models from providers - a list only, with nothing of the core: `App` (the
 * main chunk) publishes them to the capability registry, and importing the core there would bring
 * zod into the main chunk before its `jitless` config (a CSP violation) and the core's weight with
 * it. `decision.ts` builds the models (in the agent's chunk).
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
