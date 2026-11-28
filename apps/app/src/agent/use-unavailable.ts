import { useCallback, useRef, useState } from 'react'
import type { RunGoalOptions, UseAgentReturn } from '@dudko.dev/agent-web-react'
import { TIERS, type Tier } from '../models/families.ts'
import type { TierPicks } from '../models/tiers.ts'

/** A model of the run the key cannot use, with the tiers it plays. */
export interface UnavailableModel {
  id: string
  label: string
  tiers: Tier[]
}

/** The failed model ids of a run, named with their tiers (pure). Unknown ids keep their id as label. */
export const describeUnavailable = (
  ids: readonly string[],
  picks: TierPicks | undefined,
): UnavailableModel[] =>
  [...new Set(ids)].map((id) => {
    const tiers = picks ? TIERS.filter((t) => picks[t].model.id === id) : []
    return { id, label: tiers.length ? picks![tiers[0]].model.label : id, tiers }
  })

/**
 * Runs that say, in words, when a model the run used is not available to the key
 * (`models/watch.ts` reports it, `providers/unavailable.ts` decides): the run's answer carries
 * which model and which tier, and the chat offers Models to pick another. Nothing is stored,
 * replaced or retried - the user decides.
 */
export const useUnavailableRun = (options: {
  agent: UseAgentReturn
  takeUnavailable: () => string[]
  picks: TierPicks | undefined
}) => {
  const latest = useRef(options)
  latest.current = options
  /** By assistant message id: the models its run could not use. */
  const [unavailable, setUnavailable] = useState<Record<string, UnavailableModel[]>>({})

  const run = useCallback(async (goal: string, runOptions?: RunGoalOptions) => {
    const { agent, takeUnavailable } = latest.current
    takeUnavailable() // nothing from before this run
    const from = agent.messages.length
    const result = await agent.run(goal, runOptions)
    const ids = takeUnavailable()
    if (ids.length) {
      const answer = [...latest.current.agent.messages]
        .slice(from)
        .reverse()
        .find((m) => m.role === 'assistant')
      const models = describeUnavailable(ids, latest.current.picks)
      if (answer) setUnavailable((u) => ({ ...u, [answer.id]: models }))
    }
    return result
  }, [])

  return { run, unavailable }
}
