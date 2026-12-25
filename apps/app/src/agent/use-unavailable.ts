import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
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

/** What the runs of this page said about their answers, by `<chat>|<message id>`. */
interface Notes {
  unavailable: Record<string, UnavailableModel[]>
  imageRefusals: Record<string, string[]>
  searchFailures: Record<string, SearchFailure[]>
}
let notes: Notes = { unavailable: {}, imageRefusals: {}, searchFailures: {} }
const listeners = new Set<() => void>()
const note = <K extends keyof Notes>(kind: K, key: string, value: Notes[K][string]): void => {
  notes = { ...notes, [kind]: { ...notes[kind], [key]: value } }
  for (const l of [...listeners]) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The notes of one chat, by message id (message ids repeat from chat to chat). Pure. */
export const notesOfChat = <T>(all: Record<string, T>, chat: string): Record<string, T> =>
  Object.fromEntries(
    Object.entries(all)
      .filter(([key]) => key.startsWith(`${chat}|`))
      .map(([key, value]) => [key.slice(chat.length + 1), value]),
  )

/**
 * Runs that say, in words, when a model the run used failed it on its provider - not available
 * to the key, no balance, the key refused (`models/watch.ts` reports it, `providers/unavailable.ts`
 * and `user-error.ts` decide): the run's answer carries which model, on which provider, in which
 * role, and the chat offers Models to pick another. Nothing is replaced or retried - the person
 * decides. The notes stay for as long as the page does (`notes`): the way to Models and back does
 * not lose them.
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

  /** `go` starts a run (or nothing): what failed in it is noted under its answer. */
  const watch = useCallback(async <T>(go: () => T | Promise<T>): Promise<T> => {
    const { agent, takeUnavailable } = latest.current
    takeUnavailable() // nothing from before this run
    latest.current.takeImageRefusals?.()
    latest.current.takeSearchFailures?.()
    const from = agent.messages.length
    const chat = agent.sessionId
    const result = await go()
    const failures = takeUnavailable()
    const refused = latest.current.takeImageRefusals?.() ?? []
    const searches = distinctSearchFailures(latest.current.takeSearchFailures?.() ?? [])
    const now = latest.current.agent
    if (now.sessionId === chat && (failures.length || refused.length || searches.length)) {
      const answer = [...now.messages]
        .slice(from)
        .reverse()
        .find((m) => m.role === 'assistant')
      const key = `${chat}|${answer?.id}`
      const models = describeUnavailable(failures, latest.current.picks, latest.current.helpers)
      if (answer && failures.length) note('unavailable', key, models)
      // One sentence per different refusal, not per call.
      if (answer && refused.length) note('imageRefusals', key, [...new Set(refused)])
      if (answer && searches.length) note('searchFailures', key, searches)
    }
    return result
  }, [])
  const run = useCallback(
    (goal: string, runOptions?: RunGoalOptions) =>
      watch(() => latest.current.agent.run(goal, runOptions)),
    [watch],
  )

  const all = useSyncExternalStore(subscribe, () => notes)
  const chat = options.agent.sessionId
  const own = useMemo(
    () => ({
      /** By assistant message id: the models its run could not use. */
      unavailable: notesOfChat(all.unavailable, chat),
      /** By assistant message id: the images its run asked for and the provider refused (markers). */
      imageRefusals: notesOfChat(all.imageRefusals, chat),
      /** By assistant message id: the web searches of its run that did not run (each reason once). */
      searchFailures: notesOfChat(all.searchFailures, chat),
    }),
    [all, chat],
  )
  return { run, watch, ...own }
}

/** The failed searches of a run, each provider, model and reason once (pure). */
export const distinctSearchFailures = (failures: readonly SearchFailure[]): SearchFailure[] => [
  ...new Map(failures.map((f) => [`${f.provider}|${f.model}|${f.kind}`, f])).values(),
]
