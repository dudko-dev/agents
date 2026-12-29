import { toolRunContextOf, type AgentEvent } from '@dudko.dev/agent-web'
import type { AgentRunInfo } from '@dudko.dev/agent-web-react'
import type { ElicitationQueue, PendingElicitation } from '@dudko.dev/agent-web-react/mcp'
import { createRunLedger, type RunLedger } from '../capabilities/ledger.ts'
import type { SearchFailure } from './search.ts'
import type { ModelFailure } from './use-unavailable.ts'

/**
 * What the app keeps for one run of its agent. Several runs may go at once on one agent, so
 * nothing that belongs to a run is kept in one place for all of them: a record per run id, made
 * at the run's `run.start` and dropped when the run is over.
 */

/** A failure heard while runs go: a failed model, a search that did not run, a refused picture. */
export type RunFailure =
  | { of: 'model'; failure: ModelFailure }
  | { of: 'search'; failure: SearchFailure }
  | { of: 'image'; marker: string }

/** What a run that is over leaves for its chat. */
export interface EndedRun {
  runId: string
  sessionId: string
  /** The run's id and its helpers': each helper's run has an id of its own. */
  runIds: string[]
  unavailable: ModelFailure[]
  searchFailures: SearchFailure[]
  imageRefusals: string[]
}

/**
 * A failure and whose it is. The call that failed does not say which run made it, so every run
 * going then hears of it, and the runs whose own events name it (`mark` in an error they carry)
 * claim it. A failure no run claimed (an error the run recovered from) stays with all of them.
 */
interface Heard {
  failure: RunFailure
  /** What the run's error says of it; undefined: any failed `web_search` is it. */
  mark: string | undefined
  claimed: Set<string>
}

interface Run {
  sessionId: string
  /** Its own run id and its helpers'. */
  ids: Set<string>
  ledger: RunLedger
  heard: Heard[]
}

/** The run id of a helper that begins with this event, helpers of helpers included. */
const helperStarted = (event: AgentEvent): string | undefined => {
  if (event.type !== 'subagent.event') return undefined
  return event.event.type === 'run.start' ? event.event.runId : helperStarted(event.event)
}

/** The errors an event carries, its helpers' events included. */
const errorsOf = (event: AgentEvent): { text: string; tool?: string }[] => {
  if (event.type === 'subagent.event') return errorsOf(event.event)
  if (event.type === 'step.tool-result') {
    if (event.ok) return []
    const { output } = event
    const text =
      output instanceof Error
        ? output.message
        : typeof output === 'string'
          ? output
          : (JSON.stringify(output) ?? '')
    return [{ text, tool: event.name }]
  }
  if (event.type === 'error' || event.type === 'retry' || event.type === 'subagent.error')
    return [{ text: event.error }]
  return []
}

export interface AppRuns {
  /** Every event of a run this page's controller runs (`useAgent`'s `onRunEvent`). */
  observe: (event: AgentEvent, run: AgentRunInfo) => void
  /**
   * The run is over (`useAgent`'s `onRunEnd`): its record is dropped, and what it leaves goes to
   * the subscribers. Undefined for a run that never began.
   */
  end: (run: AgentRunInfo) => EndedRun | undefined
  subscribe: (listener: (ended: EndedRun) => void) => () => void
  /** A failure heard now, with what an error of its run says of it (`Heard`). */
  report: (failure: RunFailure, mark?: string) => void
  /**
   * What the person said and picked in the run a tool call belongs to (a helper's call: the run
   * that started the helper). No such run: an empty record, which allows only the defaults.
   */
  ledgerOf: (toolOptions: unknown) => RunLedger
  /** The session of a run that goes, by its id or a helper's. */
  sessionOf: (runId: string) => string | undefined
  /** No run goes. */
  idle: () => boolean
}

export const createAppRuns = (): AppRuns => {
  const going = new Map<string, Run>()
  // By a run's own id and by its helpers'.
  const byId = new Map<string, Run>()
  const listeners = new Set<(ended: EndedRun) => void>()

  const observe = (event: AgentEvent, { runId, sessionId }: AgentRunInfo): void => {
    if (!runId) return
    let run = going.get(runId)
    if (!run) {
      // A run that still waits for its session has not begun.
      if (event.type !== 'run.start') return
      run = { sessionId, ids: new Set([runId]), ledger: createRunLedger(), heard: [] }
      going.set(runId, run)
      byId.set(runId, run)
    }
    run.ledger.observe(event)
    const helper = helperStarted(event)
    if (helper) {
      run.ids.add(helper)
      byId.set(helper, run)
    }
    for (const { text, tool } of errorsOf(event))
      for (const h of run.heard)
        if (h.mark === undefined ? tool === 'web_search' : text.includes(h.mark))
          h.claimed.add(runId)
  }

  const end = ({ runId }: AgentRunInfo): EndedRun | undefined => {
    const run = runId ? going.get(runId) : undefined
    if (!runId || !run) return undefined
    going.delete(runId)
    for (const id of run.ids) byId.delete(id)
    const ended: EndedRun = {
      runId,
      sessionId: run.sessionId,
      runIds: [...run.ids],
      unavailable: [],
      searchFailures: [],
      imageRefusals: [],
    }
    for (const { failure, claimed } of run.heard) {
      if (claimed.size > 0 && !claimed.has(runId)) continue
      if (failure.of === 'model') ended.unavailable.push(failure.failure)
      else if (failure.of === 'search') ended.searchFailures.push(failure.failure)
      else ended.imageRefusals.push(failure.marker)
    }
    for (const l of [...listeners]) l(ended)
    return ended
  }

  return {
    observe,
    end,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    report: (failure, mark) => {
      const heard: Heard = { failure, mark, claimed: new Set() }
      for (const run of going.values()) run.heard.push(heard)
    },
    ledgerOf: (toolOptions) => {
      const runId = toolRunContextOf(toolOptions)?.runId
      return (runId ? byId.get(runId)?.ledger : undefined) ?? createRunLedger()
    },
    sessionOf: (runId) => byId.get(runId)?.sessionId,
    idle: () => going.size === 0,
  }
}

/**
 * Closes the SQLite databases of a run that is over: its own and its helpers'. With no run left,
 * all of them.
 */
export const closeDatabasesOf = (
  sql: { close: (runId: string) => void; closeAll: () => void },
  ended: EndedRun | undefined,
  idle: boolean,
): void => {
  for (const id of ended?.runIds ?? []) sql.close(id)
  if (idle) sql.closeAll()
}

/** A server's question, with the chat of the run whose call asks it (when a run does). */
export type RunQuestion = PendingElicitation & { sessionId?: string }

/** The question queue's handler, each question marked with its run's chat. */
export const routedQuestions =
  (
    handler: ElicitationQueue['handler'],
    sessionOf: (runId: string) => string | undefined,
  ): ElicitationQueue['handler'] =>
  (request, context) => {
    const sessionId = request.runId ? sessionOf(request.runId) : undefined
    const asked = sessionId === undefined ? request : { ...request, sessionId }
    return handler(asked, context)
  }

/** The runs of the page's agent (`use-app-agent.ts`); the MCP manager asks it whose a call is. */
export const appRuns = createAppRuns()
