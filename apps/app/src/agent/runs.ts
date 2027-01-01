import { toolRunContextOf, type AgentEvent, type ToolApprovalMode } from '@dudko.dev/agent-web'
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

/**
 * The consent mode of the run that makes this call (`HostRunContext.mode`): that of its chat,
 * never of the chat on screen. A call that names no run is taken for a read-only one.
 */
export const modeOfCall = (toolOptions: unknown, readOnly: boolean): ToolApprovalMode =>
  toolRunContextOf(toolOptions)?.approvalMode?.(readOnly) ?? 'read-only'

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

interface Run {
  sessionId: string
  /** Its own run id and its helpers'. */
  ids: Set<string>
  ledger: RunLedger
  failures: RunFailure[]
}

/** The run id of a helper that begins with this event, helpers of helpers included. */
const helperStarted = (event: AgentEvent): string | undefined => {
  if (event.type !== 'subagent.event') return undefined
  return event.event.type === 'run.start' ? event.event.runId : helperStarted(event.event)
}

export interface AppRuns {
  /**
   * Every event of a run this page's controller runs (`useAgent`'s `onRunEvent`), and of a
   * background task: `sessionId` is then the chat it belongs to, and `said` the person's words for
   * it, as its events do not tell them apart (`capabilities/ledger.ts`).
   */
  observe: (event: AgentEvent, run: AgentRunInfo, said?: () => readonly string[]) => void
  /**
   * The run is over (`useAgent`'s `onRunEnd`): its record is dropped, and what it leaves goes to
   * the subscribers. Undefined for a run that never began. Never throws: a subscriber that does
   * takes nothing from the others or from the caller.
   */
  end: (run: Pick<AgentRunInfo, 'runId'>) => EndedRun | undefined
  subscribe: (listener: (ended: EndedRun) => void) => () => void
  /**
   * A failure of the run that made the failed call: `runId` as the call says it
   * (`modelRunContextOf`, `toolRunContextOf`; a helper's id is its run's). A call made outside a
   * run - a summary's writer - or by a run that is over is nobody's.
   */
  report: (failure: RunFailure, runId: string | undefined) => void
  /**
   * What the person said and picked in the run a tool call belongs to (a helper's call: the run
   * that started the helper). No such run: an empty record, which allows only the defaults.
   */
  ledgerOf: (toolOptions: unknown) => RunLedger
  /** The session of a run that goes, by its id or a helper's. */
  sessionOf: (runId: string) => string | undefined
  /**
   * The chat a tool call belongs to: its run's session, and for a background task, which runs in a
   * session of its own, the chat it was started from.
   */
  chatOf: (toolOptions: unknown) => string | undefined
  /** No run goes. */
  idle: () => boolean
}

export const createAppRuns = (): AppRuns => {
  const going = new Map<string, Run>()
  // By a run's own id and by its helpers'.
  const byId = new Map<string, Run>()
  const listeners = new Set<(ended: EndedRun) => void>()

  const observe: AppRuns['observe'] = (event, { runId, sessionId }, said) => {
    if (!runId) return
    let run = going.get(runId)
    if (!run) {
      // A run that still waits for its session has not begun.
      if (event.type !== 'run.start') return
      run = { sessionId, ids: new Set([runId]), ledger: createRunLedger(said), failures: [] }
      going.set(runId, run)
      byId.set(runId, run)
    }
    run.ledger.observe(event)
    const helper = helperStarted(event)
    if (helper) {
      run.ids.add(helper)
      byId.set(helper, run)
    }
  }

  const end = ({ runId }: Pick<AgentRunInfo, 'runId'>): EndedRun | undefined => {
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
    for (const failure of run.failures) {
      if (failure.of === 'model') ended.unavailable.push(failure.failure)
      else if (failure.of === 'search') ended.searchFailures.push(failure.failure)
      else ended.imageRefusals.push(failure.marker)
    }
    for (const l of [...listeners]) {
      try {
        l(ended)
      } catch (err) {
        console.error(err)
      }
    }
    return ended
  }

  return {
    observe,
    end,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    report: (failure, runId) => {
      if (runId) byId.get(runId)?.failures.push(failure)
    },
    ledgerOf: (toolOptions) => {
      const runId = toolRunContextOf(toolOptions)?.runId
      return (runId ? byId.get(runId)?.ledger : undefined) ?? createRunLedger()
    },
    sessionOf: (runId) => byId.get(runId)?.sessionId,
    chatOf: (toolOptions) => {
      const run = toolRunContextOf(toolOptions)
      return (run?.runId ? byId.get(run.runId)?.sessionId : undefined) ?? run?.sessionId
    },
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

/**
 * The runs of one controller - `observe` and `end` are `useAgent`'s two hooks - so that they go
 * with it: `useAgent` disposes its controller with the view, and a run that never settles after
 * that abort (a tool that ignores the signal) would keep `idle()` false, and its databases open,
 * for the page's life.
 */
export const ownRuns = (
  runs: AppRuns,
  sql: { close: (runId: string) => void; closeAll: () => void },
) => {
  const own = new Set<string>()
  const end = (run: Pick<AgentRunInfo, 'runId'>): void => {
    if (run.runId) own.delete(run.runId)
    const ended = runs.end(run)
    // Settled after its record went (`drop`): a tool that ignored the abort may have opened one.
    if (!ended && run.runId) sql.close(run.runId)
    closeDatabasesOf(sql, ended, runs.idle())
  }
  return {
    observe: ((event, run, said) => {
      if (run.runId) own.add(run.runId)
      runs.observe(event, run, said)
    }) as AppRuns['observe'],
    end,
    /** The controller is disposed: what it ran and has not ended goes now. */
    drop: (): void => {
      for (const runId of own) end({ runId })
    },
  }
}

/** What a run beside the chat's own - a background task - tells of itself: `ownRuns`' two hooks. */
export interface TaskRuns {
  observe: AppRuns['observe']
  end: (run: AgentRunInfo) => void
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

/**
 * The servers' questions the chat `sessionId` shows: those its runs asked (a helper's too, known
 * here by `sessionId`) and those of no run. Without their `runId`, by which the chat component
 * would judge them again and drop a helper's.
 */
export const questionsOf = (all: readonly RunQuestion[], sessionId: string): PendingElicitation[] =>
  all
    .filter((question) => question.sessionId === undefined || question.sessionId === sessionId)
    .map(({ runId: _run, sessionId: _chat, ...question }) => question)

/**
 * The marks of the chats not shown, with one whose server asks something as waiting for the
 * person: such a question is kept by the app, so the chat's run does not know of it. The same
 * object when none does.
 */
export const marksWithQuestions = <M extends string>(
  chats: Readonly<Record<string, M>>,
  all: readonly RunQuestion[],
): Readonly<Record<string, M | 'waiting'>> => {
  const asking = all.flatMap((question) =>
    question.sessionId && chats[question.sessionId] === 'working' ? [question.sessionId] : [],
  )
  if (!asking.length) return chats
  return { ...chats, ...Object.fromEntries(asking.map((id) => [id, 'waiting' as const])) }
}

/** The runs of the page's agent (`use-app-agent.ts`); the MCP manager asks it whose a call is. */
export const appRuns = createAppRuns()
