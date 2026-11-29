import { useCallback, useRef, useState } from 'react'
import type { RunGoalOptions, UseAgentReturn } from '@dudko.dev/agent-web-react'
import { TIERS, type Tier } from '../models/families.ts'
import type { RolePicks } from '../models/rank.ts'
import type { ProviderId } from '../providers/types.ts'
import type { SearchFailure } from './search.ts'

/**
 * Why a model of the run failed it: not available to the key, the account's balance used up, or
 * the key refused (`models/watch.ts` reports each, with the provider).
 */
export type FailureKind = 'unavailable' | 'no-balance' | 'refused'

/** One report of a failed model: whose, which, why. */
export interface ModelFailure {
  provider: ProviderId
  id: string
  kind: FailureKind
}

/** A model of the run that failed, with the roles it plays (and the helpers it ran). */
export interface UnavailableModel {
  provider: ProviderId
  id: string
  label: string
  kind: FailureKind
  tiers: Tier[]
  /** The helper profiles (`ask_model`) that ran on it, when it plays no role. */
  helpers: string[]
}

/**
 * The failed models of a run, named with their roles (pure): each once per provider, model and
 * kind. A model of no role keeps its id as label, unless a helper profile names it.
 */
export const describeUnavailable = (
  failures: readonly ModelFailure[],
  picks: RolePicks | undefined,
  helpers: readonly {
    name: string
    provider: ProviderId
    model: { id: string; label: string }
  }[] = [],
): UnavailableModel[] => {
  const seen = new Map<string, ModelFailure>()
  for (const f of failures) seen.set(`${f.provider}|${f.id}|${f.kind}`, f)
  return [...seen.values()].map((f) => {
    const tiers = picks
      ? TIERS.filter((t) => picks[t].provider === f.provider && picks[t].model.id === f.id)
      : []
    const own = helpers.filter((h) => h.provider === f.provider && h.model.id === f.id)
    const label = tiers.length ? picks![tiers[0]].model.label : (own[0]?.model.label ?? f.id)
    return {
      provider: f.provider,
      id: f.id,
      label,
      kind: f.kind,
      tiers,
      helpers: tiers.length ? [] : own.map((h) => h.name),
    }
  })
}

/**
 * Runs that say, in words, when a model the run used failed it on its provider - not available
 * to the key, no balance, the key refused (`models/watch.ts` reports it, `providers/unavailable.ts`
 * and `user-error.ts` decide): the run's answer carries which model, on which provider, in which
 * role, and the chat offers Models to pick another. Nothing is stored, replaced or retried - the
 * person decides.
 */
export const useUnavailableRun = (options: {
  agent: UseAgentReturn
  takeUnavailable: () => ModelFailure[]
  /** The markers of the images a provider refused during the run (`models/watch.ts`). */
  takeImageRefusals?: () => string[]
  /** The web searches of the run that did not run (`agent/search.ts`). */
  takeSearchFailures?: () => SearchFailure[]
  picks: RolePicks | undefined
  helpers?: readonly { name: string; provider: ProviderId; model: { id: string; label: string } }[]
}) => {
  const latest = useRef(options)
  latest.current = options
  /** By assistant message id: the models its run could not use. */
  const [unavailable, setUnavailable] = useState<Record<string, UnavailableModel[]>>({})
  /** By assistant message id: the images its run asked for and the provider refused (markers). */
  const [imageRefusals, setImageRefusals] = useState<Record<string, string[]>>({})
  /** By assistant message id: the web searches of its run that did not run (each reason once). */
  const [searchFailures, setSearchFailures] = useState<Record<string, SearchFailure[]>>({})

  const run = useCallback(async (goal: string, runOptions?: RunGoalOptions) => {
    const { agent, takeUnavailable } = latest.current
    takeUnavailable() // nothing from before this run
    latest.current.takeImageRefusals?.()
    latest.current.takeSearchFailures?.()
    const from = agent.messages.length
    const result = await agent.run(goal, runOptions)
    const failures = takeUnavailable()
    const refused = latest.current.takeImageRefusals?.() ?? []
    const searches = distinctSearchFailures(latest.current.takeSearchFailures?.() ?? [])
    if (failures.length || refused.length || searches.length) {
      const answer = [...latest.current.agent.messages]
        .slice(from)
        .reverse()
        .find((m) => m.role === 'assistant')
      const models = describeUnavailable(failures, latest.current.picks, latest.current.helpers)
      if (answer && failures.length) setUnavailable((u) => ({ ...u, [answer.id]: models }))
      // One sentence per different refusal, not per call.
      if (answer && refused.length)
        setImageRefusals((u) => ({ ...u, [answer.id]: [...new Set(refused)] }))
      if (answer && searches.length) setSearchFailures((u) => ({ ...u, [answer.id]: searches }))
    }
    return result
  }, [])

  return { run, unavailable, imageRefusals, searchFailures }
}

/** The failed searches of a run, each provider, model and reason once (pure). */
export const distinctSearchFailures = (failures: readonly SearchFailure[]): SearchFailure[] => [
  ...new Map(failures.map((f) => [`${f.provider}|${f.model}|${f.kind}`, f])).values(),
]
