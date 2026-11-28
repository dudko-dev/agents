import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LanguageModel } from 'ai'
import {
  IndexedDBStore,
  type BrowserAgentConfig,
  type ToolApprovalMode,
} from '@dudko.dev/agent-web'
import { useAgent } from '@dudko.dev/agent-web-react'
import { watchModel } from '../models/watch.ts'
import { buildModel } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import { getCredential } from '../state/vault.ts'
import { runWindow, type TierPicks } from '../models/tiers.ts'
import { BUILTIN_SKILLS } from '../skills/index.ts'
import { STORAGE } from '../storage.ts'
import { createSqlTools } from '../tools/sql/tools.ts'
import { SYSTEM_INSTRUCTION, describeContext } from './instructions.ts'

/** run_js's limits: small programs, exact results (the core's bounds: see its sandbox docs). */
export const SANDBOX_LIMITS = {
  timeoutMs: 10_000,
  memoryLimitBytes: 64 * 1024 * 1024,
  maxOutputChars: 8_000,
  maxCodeChars: 20_000,
} as const

interface Built {
  key: string
  smart: LanguageModel
  medium: LanguageModel
  cheap: LanguageModel
}

/**
 * The agent: the operator's medium model by default, the smart one plans and answers, the executor
 * tiers are cheap (light) and smart (strong) with escalation on; run_js (QuickJS in a Web Worker,
 * compute only - no files yet) and run_sql (SQLite in a Web Worker) always mounted; the built-in
 * skills; the system instruction; the consent gate in the user's mode.
 */
export const useAppAgent = (options: {
  provider: ProviderId | undefined
  /** Changes when the provider's credential does (the agent is keyed on it, never on the secret). */
  credentialVersion: number
  picks: TierPicks | undefined
  approvalMode: ToolApprovalMode
  locale: string
  languageName: string
}) => {
  const { provider, picks } = options
  const key =
    provider && picks
      ? [
          provider,
          picks.smart.model.id,
          picks.medium.model.id,
          picks.cheap.model.id,
          `v${options.credentialVersion}`,
        ].join('|')
      : ''
  const [built, setBuilt] = useState<Built | undefined>()
  // The models found unavailable since the last `takeUnavailable`.
  const unavailable = useRef(new Set<string>())

  useEffect(() => {
    let active = true
    if (!key || !provider || !picks) {
      setBuilt(undefined)
      return
    }
    // One object per distinct model id; the credential decrypted for building them, not kept.
    const ids = [...new Set([picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id])]
    const report = (id: string) => unavailable.current.add(id)
    void (async () => {
      const credential = await getCredential(provider)
      if (!credential) throw new Error('no credential')
      return Promise.all(
        ids.map(async (id) =>
          watchModel(await buildModel(provider, id, credential), provider, id, report),
        ),
      )
    })().then(
      (models) => {
        if (!active) return
        const of = (id: string) => models[ids.indexOf(id)]
        setBuilt({
          key,
          smart: of(picks.smart.model.id),
          medium: of(picks.medium.model.id),
          cheap: of(picks.cheap.model.id),
        })
      },
      () => active && setBuilt(undefined),
    )
    return () => {
      active = false
    }
    // `key` stands for provider, the credential's version and picks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // The language and the date change between runs, not the agent: read at each run.
  const context = useRef({ locale: options.locale, languageName: options.languageName })
  context.current = { locale: options.locale, languageName: options.languageName }

  const [sql] = useState(() =>
    createSqlTools({
      worker: () =>
        new Worker(new URL('../tools/sql/sql.worker.ts', import.meta.url), { type: 'module' }),
    }),
  )
  const [memory] = useState(() => new IndexedDBStore({ dbName: STORAGE.core }))

  const ready = built && built.key === key ? built : undefined
  const config = useMemo<BrowserAgentConfig>(
    () => ({
      model: ready?.medium as LanguageModel,
      ...(ready
        ? {
            planner: ready.smart,
            synthesizer: ready.smart,
            ...(picks && picks.distinct > 1
              ? { executorTiers: { light: ready.cheap, strong: ready.smart }, escalation: true }
              : {}),
          }
        : {}),
      systemPrompt: SYSTEM_INSTRUCTION,
      describeState: () =>
        describeContext(new Date(), context.current.locale, context.current.languageName),
      tools: sql.tools,
      sandbox: {
        worker: () =>
          new Worker(new URL('../sandbox.worker.ts', import.meta.url), { type: 'module' }),
        ...SANDBOX_LIMITS,
        files: false,
      },
      skills: BUILTIN_SKILLS,
      memory,
      // Every step fits the smallest window of the three models (the core's rule for tiers).
      compaction: { auto: true, contextWindowTokens: picks ? runWindow(picks) : undefined },
      toolApproval: { mode: options.approvalMode },
      clientName: 'agent.dudko.dev/app',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, options.approvalMode],
  )

  const agent = useAgent(config, { deps: [ready?.key ?? ''] })

  // A task's SQLite database lives as long as its run.
  useEffect(() => {
    if (!agent.isRunning) sql.closeAll()
  }, [agent.isRunning, sql])

  /** The models found unavailable since the last call (and forget them). */
  const takeUnavailable = useCallback((): string[] => {
    const ids = [...unavailable.current]
    unavailable.current.clear()
    return ids
  }, [])

  return { agent, takeUnavailable, ready: Boolean(ready), building: Boolean(key) && !ready }
}
