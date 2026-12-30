import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { UseAgentReturn } from '@dudko.dev/agent-web-react'
import { TIERS, type Tier } from '../models/families.ts'
import type { RolePicks } from '../models/rank.ts'
import type { ProviderId } from '../providers/types.ts'
import type { AppRuns, EndedRun } from './runs.ts'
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

/** What the runs of this page said about their answers, by `<chat>|<run id>`. */
export interface Notes {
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
/** The notes as they are now. */
export const runNotes = (): Notes => notes

/**
 * What a run that is over says about its answer, noted for the chat that ran it - whichever chat
 * is on screen.
 */
export const noteRun = (
  ended: EndedRun,
  picks: RolePicks | undefined,
  helpers?: Parameters<typeof describeUnavailable>[2],
): void => {
  const key = `${ended.sessionId}|${ended.runId}`
  if (ended.unavailable.length)
    note('unavailable', key, describeUnavailable(ended.unavailable, picks, helpers))
  // One sentence per different refusal, not per call.
  if (ended.imageRefusals.length) note('imageRefusals', key, [...new Set(ended.imageRefusals)])
  const searches = distinctSearchFailures(ended.searchFailures)
  if (searches.length) note('searchFailures', key, searches)
}

/** The notes of one chat, by the id of each run's answer in it. Pure. */
export const notesOfChat = <T>(
  all: Record<string, T>,
  chat: string,
  messages: readonly { id: string; role: string; runId?: string | undefined }[],
): Record<string, T> => {
  const own: Record<string, T> = {}
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.runId) continue
    const value = all[`${chat}|${m.runId}`]
    if (value !== undefined) own[m.id] = value
  }
  return own
}

/**
 * Runs that say, in words, when a model the run used failed it on its provider - not available
 * to the key, no balance, the key refused (`models/watch.ts` reports it, `providers/unavailable.ts`
 * and `user-error.ts` decide): the run's answer carries which model, on which provider, in which
 * role, and the chat offers Models to pick another. Nothing is replaced or retried - the person
 * decides. The notes stay for as long as the page does (`notes`): the way to Models and back does
 * not lose them.
 */
export const useUnavailableRun = (options: {
  agent: Pick<UseAgentReturn, 'sessionId' | 'messages'>
  /** The runs of the page's agent (`runs.ts`): each, once over, leaves what failed in it. */
  runs: Pick<AppRuns, 'subscribe'>
  picks: RolePicks | undefined
  helpers?: readonly { name: string; provider: ProviderId; model: { id: string; label: string } }[]
}) => {
  const latest = useRef(options)
  latest.current = options
  const { runs } = options
  useEffect(
    () => runs.subscribe((ended) => noteRun(ended, latest.current.picks, latest.current.helpers)),
    [runs],
  )

  const all = useSyncExternalStore(subscribe, runNotes)
  const chat = options.agent.sessionId
  const { messages } = options.agent
  return useMemo(
    () => ({
      /** By assistant message id: the models its run could not use. */
      unavailable: notesOfChat(all.unavailable, chat, messages),
      /** By assistant message id: the images its run asked for and the provider refused (markers). */
      imageRefusals: notesOfChat(all.imageRefusals, chat, messages),
      /** By assistant message id: the web searches of its run that did not run (each reason once). */
      searchFailures: notesOfChat(all.searchFailures, chat, messages),
    }),
    [all, chat, messages],
  )
}

/** The failed searches of a run, each provider, model and reason once (pure). */
export const distinctSearchFailures = (failures: readonly SearchFailure[]): SearchFailure[] => [
  ...new Map(failures.map((f) => [`${f.provider}|${f.model}|${f.kind}`, f])).values(),
]
