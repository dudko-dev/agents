import { estimateMessagesTokens } from '@dudko.dev/agent-web'
import type { LanguageModel } from 'ai'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProviderListing, RolePick, RolePicks } from '../models/rank.ts'
import { eligibleModels } from '../models/tiers.ts'
import { isOnDeviceProvider, type ProviderId } from '../providers/types.ts'
import type { RoleModel } from '../models/roles.ts'
import {
  fitHistory,
  knownRunWindow,
  knownWindow,
  type FitOutcome,
  type FittingStore,
  type Summariser,
} from './fit-history.ts'

/** What the chat says after a fitting: the outcome and the model it was for. */
export interface FitNotice {
  outcome: Exclude<FitOutcome, { kind: 'none' }>
  model: string
  /** The model runs on this device ("Chat on this device"): the notice says so. */
  onDevice?: boolean
  /** The chat and the window it was made for (a notice of another is not shown). */
  key: string
}

/** The bound on the summary's call (a long transcript, a slow model). */
const SUMMARY_TIMEOUT_MS = 120_000

/** A model that may summarise, before it is built. */
interface Candidate {
  provider: ProviderId
  id: string
  label: string
  window: number
}

/** The model of a role as a candidate, when its window is known. */
const candidateOf = (pick: RolePick | undefined): Candidate | undefined => {
  const window = pick ? knownWindow(pick.model) : undefined
  return pick && window
    ? { provider: pick.provider, id: pick.model.id, label: pick.model.label, window }
    : undefined
}

/** Each connected provider's chat model with the largest known window. */
const largestOf = (listings: readonly ProviderListing[]): Candidate[] =>
  listings.flatMap(({ provider, models }) => {
    let best: Candidate | undefined
    for (const m of eligibleModels(provider, models)) {
      if (m.gone) continue
      const window = knownWindow(m)
      if (window && (!best || window > best.window))
        best = { provider, id: m.id, label: m.label, window }
    }
    return best ? [best] : []
  })

/**
 * The chat's conversation fitted to the run's window (`fit-history.ts`): at a switch of the
 * models (the menu, Settings, Auto) and, at the latest, before the next run. The model the chat
 * ran on before is the first to summarise; `size` is the conversation's estimated size now, for
 * the menu's "too small for this chat".
 */
export const useFitHistory = (input: {
  store: FittingStore
  sessionId: string
  picks: RolePicks | undefined
  listings: readonly ProviderListing[]
  overhead: number
  running: boolean
  build: (provider: ProviderId, id: string) => Promise<LanguageModel>
  /** The share of the window a conversation may fill (Advanced; default the core's 0.85). */
  ratio?: number
  /** The model the person chose to summarise (Advanced). */
  summariser?: RoleModel
  /** Auto-compaction off (Advanced): nothing is summarised to fit either. */
  off?: boolean
}) => {
  const { store, sessionId, picks, listings, overhead, running, build, ratio } = input
  const window = input.off ? undefined : knownRunWindow(picks)
  // The roles before the last change: their Smart model is the first to summarise.
  const current = useRef(picks)
  const previous = useRef<RolePicks | undefined>(undefined)
  if (current.current !== picks) {
    if (current.current && picks && current.current.smart.model.id !== picks.smart.model.id)
      previous.current = current.current
    current.current = picks
  }
  const [notice, setNotice] = useState<FitNotice | undefined>()
  const [size, setSize] = useState(0)
  const inFlight = useRef<{ key: string; done: Promise<void> } | undefined>(undefined)
  const latest = useRef({ listings, overhead, build, summariser: input.summariser })
  latest.current = { listings, overhead, build, summariser: input.summariser }

  const measure = useCallback(async () => {
    const all = await store.full(sessionId).catch(() => [])
    setSize(estimateMessagesTokens(all))
  }, [store, sessionId])

  const prepare = useCallback((): Promise<void> => {
    const key = `${sessionId}|${window ?? 'unknown'}|${ratio ?? ''}`
    if (inFlight.current?.key === key) return inFlight.current.done
    const label = picks?.smart.model.label ?? ''
    const done = (async () => {
      const { listings, overhead, build, summariser } = latest.current
      const asSummariser = (c: Candidate): Summariser => ({
        label: c.label,
        window: c.window,
        // Built only when it writes, with its own provider's credential.
        model: () => build(c.provider, c.id),
      })
      const before = candidateOf(previous.current?.smart)
      const chosenInfo = summariser
        ? listings
            .find((l) => l.provider === summariser.provider)
            ?.models.find((m) => m.id === summariser.id)
        : undefined
      const chosen =
        summariser && chosenInfo
          ? candidateOf({ provider: summariser.provider, model: chosenInfo } as RolePick)
          : undefined
      const outcome = await fitHistory({
        store,
        sessionId,
        window,
        overhead,
        previous: before ? asSummariser(before) : undefined,
        others: largestOf(listings).map(asSummariser),
        timeoutMs: SUMMARY_TIMEOUT_MS,
        ...(ratio !== undefined ? { ratio } : {}),
        ...(chosen ? { chosen: asSummariser(chosen) } : {}),
      }).catch((): FitOutcome => ({ kind: 'none' }))
      // Said until the chat or the window changes (a later look that finds it fitted keeps it).
      if (outcome.kind !== 'none')
        setNotice({
          outcome,
          model: label,
          key,
          ...(picks && isOnDeviceProvider(picks.smart.provider) ? { onDevice: true } : {}),
        })
      await measure()
    })()
    inFlight.current = { key, done }
    void done.finally(() => {
      if (inFlight.current?.done === done) inFlight.current = undefined
    })
    return done
  }, [store, sessionId, window, picks, measure, ratio])

  // At a switch of the models (or of the chat), while nothing runs: said at once.
  useEffect(() => {
    if (!running) void prepare()
    // `prepare` changes with the window and the chat.
  }, [prepare, running])
  useEffect(() => {
    if (!running) void measure()
  }, [measure, running])

  return {
    /** Await before a run: the conversation fitted to the run's window. */
    prepare,
    notice:
      notice?.key === `${sessionId}|${window ?? 'unknown'}|${ratio ?? ''}` ? notice : undefined,
    dismiss: () => setNotice(undefined),
    /** The conversation's estimated size, in tokens. */
    size,
  }
}
