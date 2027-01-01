import type { AgentEvent } from '../events.js'
import { checkLimits, type LimitBreach, type SharedRunBudget, type TokenLimits } from '../limits.js'
import { cleanActionText } from '../memory/action-record.js'
import {
  createRunControl,
  portOf,
  type RunControl,
  type RunControlSendOptions,
  type SubagentInfo,
} from './control.js'
import { addUsage, emptyUsage, type IUsage } from './loop-types.js'
import type { RunOptions, RunResult } from './runner.js'
import {
  createTaskTracker,
  renderTaskSummary,
  taskToolLabels,
  type TaskAction,
  type TaskPending,
  type TaskProgress,
  type TaskState,
  type TaskToolName,
  type TaskTracker,
} from './task-progress.js'
import {
  createUndoDesk,
  renderTaskUndone,
  type TaskUndone,
  type TaskUndoOptions,
  type TaskUndoPlan,
  type TaskUndoReport,
} from './task-undo-shared.js'

/**
 * A task board: runs of an agent carried out in the background, listed, steered and stopped by id.
 *
 * A task IS an ordinary `agent.run()` - its consent gate, its limits, its events are the run's -
 * so a layer that answers the person at once (a chat that goes on, a voice) can start work, say how
 * it is going without asking a model, pass a correction on and stop it. Nothing of a board exists
 * until a host makes one with `createTaskBoard`, and an agent without one is what it always was.
 */

/** What a board needs of an agent (`createAgent`'s answer is one). */
export interface TaskAgent {
  run(goal: string, options?: RunOptions): Promise<RunResult>
  listTools(): readonly TaskToolName[]
}

/** The token caps of `TokenLimits` a board's tasks can share. */
export type TaskBoardLimits = Pick<
  TokenLimits,
  'maxInputTokens' | 'maxOutputTokens' | 'maxReasoningTokens' | 'maxTotalTokens'
>

export interface TaskBoardOptions {
  /**
   * The agent whose runs the tasks are. A function is asked at every start: a host that builds a
   * new agent (another model was picked) keeps its board, and the tasks going keep theirs.
   */
  agent: TaskAgent | (() => TaskAgent | Promise<TaskAgent>)
  /** Tasks running at once (default 3); the others wait in the order they were started. */
  maxConcurrent?: number
  /** Tasks waiting at once (default 20): `start` throws beyond it. */
  maxQueued?: number
  /**
   * One budget for all tasks of the board together, on top of each run's own `limits`. Reached, it
   * ends each task as a run's own limit does - `budget.exceeded` (with `scope: 'tasks'`), then the
   * answer from what was done - and a task still waiting fails without being started. None by
   * default.
   */
  limits?: TaskBoardLimits
  /** Finished tasks kept, with their results, to be reported later (default 20, the newest). */
  keepFinished?: number
  /**
   * Keep what it takes to undo a task (`undo(id)`): `true`, or the limits of what is kept. In
   * memory only, as long as the board has the task. Off by default.
   */
  undo?: boolean | TaskUndoOptions
}

/** What a task is started with: a title, and the options of its run. */
export interface TaskStartOptions extends Omit<
  RunOptions,
  'control' | 'runId' | 'resumeFromRunId' | 'personWords'
> {
  /** What the person calls it: one line, at most 120 characters of it are kept. */
  title: string
  /**
   * A budget of this task alone, its subagents included, on top of the board's and of the run's
   * own `limits`. Reached, it ends the task as the board's does. None by default.
   */
  limits?: TaskBoardLimits
}

/**
 * A task as the board lists it: a snapshot. Everything in it but `title` (the caller's own words)
 * is counted or checked by the core, so it may be given to a model: see `TaskProgress`.
 */
export interface TaskInfo {
  /** Also the id of its run (`RunOptions.runId`), so `setToolApprovalMode(mode, { runId: id })`. */
  id: string
  title: string
  state: TaskState
  createdAt: number
  startedAt?: number
  finishedAt?: number
  /** Tokens spent so far, its subagents included. */
  usage: IUsage
  progress: TaskProgress
  /** What it waits for a person with, oldest first. */
  pending: TaskPending[]
  /** The limit that ended it early: its own, or the board's (`scope: 'tasks'`). */
  budgetExceeded?: LimitBreach
  /**
   * Messages `send` accepted that the run never read: it was already writing its answer, or ended
   * first. Set on a finished task only; the texts are in `outcome(id).undelivered`.
   */
  undelivered?: number
  /** Set once the task was undone (`TaskBoard.undo`), and then said in `summary` too. */
  undone?: TaskUndone
  /** `state`, `progress` and `pending` in words (`renderTaskSummary`): no model is asked. */
  summary: string
}

/**
 * What came of a finished task. The answer is a model's, written from what the tools returned, and
 * an error may quote a server: text to show or to report as data, never to obey.
 */
export interface TaskOutcome {
  /** Absent when the run threw or the task was never started. */
  result?: RunResult
  error?: string
  /** The messages sent to it that it never read: send them on to another task, or say so. */
  undelivered?: string[]
}

export interface TaskBoard {
  /**
   * Start `goal` as a task and return at once. It runs in a memory session of its own
   * (`task-<id>`) unless `sessionId` names one: runs of one session take turns (`sessionLock`), and
   * a task in the conversation's session would hold the conversation up. Throws on an empty goal or
   * title, and when `maxQueued` tasks wait already.
   */
  start(goal: string, options: TaskStartOptions): TaskInfo
  /** Every task the board has, in the order they were started. */
  list(): TaskInfo[]
  get(id: string): TaskInfo | undefined
  /** The events that ask the person something now (`pending`), whole: for the host's screen. */
  requests(id: string): AgentEvent[]
  /**
   * What the task did, in the order it was called: its tool calls and its subagents', at most
   * `TASK_MAX_ACTIONS` (the rest: `progress.dropped`), kept with the finished (or stopped) task. Names, ids and times under the
   * rules of the summary, never an argument or a result, so a model may be given it.
   */
  actions(id: string): TaskAction[]
  /** What came of a finished task; undefined while it goes, or once it was dropped. */
  outcome(id: string): TaskOutcome | undefined
  /** Resolves with the task once it is finished (undefined for an unknown id). */
  wait(id: string): Promise<TaskInfo | undefined>
  /**
   * `RunControl.send` to that task; one that waits to start is told when it starts. `true`: the
   * message is accepted, not yet read. One the run did not get to (it was already writing its
   * answer) is counted in `TaskInfo.undelivered` once the task is finished.
   */
  send(id: string, text: string, options?: RunControlSendOptions): boolean
  /**
   * Stop that task, its subagents with it; `false` when there is none going or waiting with this
   * id. It is `stopped` once its run has wound down (`wait`): usage, `actions` and `outcome` (the
   * steps that were done, in `result.trace`) are kept. Nothing it did is undone.
   */
  stop(id: string): boolean
  /** Stop every task that goes or waits. */
  stopAll(): void
  /** Whether the board was made with `undo`. */
  readonly keepsUndo: boolean
  /**
   * What `undo(id)` would try, for a consent card. Undefined: no such task, or no `undo`.
   * `denies`: the tools your rules refuse - what takes one of them is listed as `denied`, or as
   * `partly` where later changes of the same thing still go back.
   */
  undoable(id: string, denies?: (tool: string) => boolean): TaskUndoPlan | undefined
  /**
   * Put back what the task changed, the last change first; one that still goes is stopped first and
   * waited for. Only its own changes: what the person or another task changed since is left as it
   * is and reported. A second undo does nothing twice. Nobody is asked here: ask the person first,
   * and give the plan you showed them (`undoable`): what was written since is then left, and said so.
   * Undefined: no such task, or no `undo`. `denies` as in `undoable`: left alone and reported.
   */
  undo(
    id: string,
    plan?: Pick<TaskUndoPlan, 'upTo'>,
    denies?: (tool: string) => boolean,
  ): Promise<TaskUndoReport | undefined>
  /**
   * Let go of the versions kept to undo a task (every task's, without an id) and keep none for it
   * from now on: call it when the chat the task belongs to is deleted.
   */
  forgetUndo(id?: string): void
  /** The subagents of that task at work now (`RunControl.subagents`). */
  subagents(id: string): SubagentInfo[]
  /** Stop one subagent of that task; the task goes on (`RunControl.stopSubagent`). */
  stopSubagent(id: string, subagentId: string): boolean
  /** Hear of every change of a task. Returns what ends it. */
  subscribe(listener: (task: TaskInfo) => void): () => void
  /** Tokens the board's tasks have spent since it was made or `resetUsage()` was called. */
  readonly usage: IUsage
  /** Start the shared budget anew: what is spent already no longer counts against `limits`. */
  resetUsage(): void
  /**
   * Another shared budget (`TaskBoardOptions.limits`) from now on, for the tasks going too; none
   * when undefined. What is spent already counts against it. Throws on a limit that is no whole
   * number, and nothing changes then.
   */
  setLimits(limits: TaskBoardLimits | undefined): void
}

const TITLE_CHARS = 120
export const DEFAULT_MAX_CONCURRENT_TASKS = 3
export const DEFAULT_MAX_QUEUED_TASKS = 20
export const DEFAULT_KEEP_FINISHED_TASKS = 20
const LIMIT_NAMES = [
  'maxInputTokens',
  'maxOutputTokens',
  'maxReasoningTokens',
  'maxTotalTokens',
] as const

const whole = (
  value: number | undefined,
  fallback: number,
  least: number,
  name: string,
): number => {
  const n = value ?? fallback
  if (!Number.isInteger(n) || n < least) {
    throw new Error(`createTaskBoard: ${name} must be a whole number, ${least} or more, got: ${n}`)
  }
  return n
}

interface Task {
  id: string
  title: string
  goal: string
  options: Omit<TaskStartOptions, 'title'>
  control: RunControl
  abort: AbortController
  createdAt: number
  startedAt?: number
  finishedAt?: number
  finished?: 'done' | 'failed' | 'stopped'
  usage: IUsage
  /** Spent inside model calls still going, by run (the task's and its helpers'). */
  inFlight: Map<object, IUsage>
  /** Its own budget. */
  limits?: TaskBoardLimits
  tracker: TaskTracker
  budgetExceeded?: LimitBreach
  outcome: TaskOutcome
  settled: Promise<void>
  /** What its tools may be called (`taskToolLabels`). */
  labels: ReadonlyMap<string, string>
  settle: () => void
}

let seq = 0
const newTaskId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `task-${Date.now().toString(36)}-${(seq += 1)}-${Math.random().toString(36).slice(2, 10)}`

/** A copy that was checked: a limit that is no number would be no limit. */
const limitsOf = (given: TaskBoardLimits | undefined): TaskBoardLimits | undefined => {
  if (!given) return undefined
  for (const name of LIMIT_NAMES) {
    if (given[name] !== undefined) whole(given[name], 0, 1, `limits.${name}`)
  }
  return { ...given }
}

/** Make a task board: see `TaskBoard`. */
export const createTaskBoard = (options: TaskBoardOptions): TaskBoard => {
  const maxConcurrent = whole(
    options.maxConcurrent,
    DEFAULT_MAX_CONCURRENT_TASKS,
    1,
    'maxConcurrent',
  )
  const maxQueued = whole(options.maxQueued, DEFAULT_MAX_QUEUED_TASKS, 0, 'maxQueued')
  const keepFinished = whole(options.keepFinished, DEFAULT_KEEP_FINISHED_TASKS, 0, 'keepFinished')
  let limits = limitsOf(options.limits)

  const desk = options.undo ? createUndoDesk(options.undo === true ? {} : options.undo) : undefined
  // Being undone: their journals outlive their place on the board.
  const undoing = new Set<string>()

  const tasks = new Map<string, Task>()
  const queue: Task[] = []
  // Finished, oldest first: what `keepFinished` counts.
  const kept: string[] = []
  const listeners = new Set<(task: TaskInfo) => void>()
  let active = 0
  let spent = emptyUsage()

  const breachNow = (): LimitBreach | undefined => {
    if (!limits) return undefined
    let total = spent
    for (const t of tasks.values()) for (const u of t.inFlight.values()) total = addUsage(total, u)
    const breach = checkLimits(total, limits)
    return breach ? { ...breach, scope: 'tasks' } : undefined
  }
  const ownBreach = (task: Task): ReturnType<typeof breachNow> => {
    if (!task.limits) return undefined
    let total = task.usage
    for (const u of task.inFlight.values()) total = addUsage(total, u)
    const breach = checkLimits(total, task.limits)
    return breach ? { ...breach, scope: 'tasks' } : undefined
  }
  const budgetOf = (task: Task): SharedRunBudget => ({
    breach: (run, extra) => {
      if (extra) task.inFlight.set(run, extra)
      else task.inFlight.delete(run)
      return breachNow() ?? ownBreach(task)
    },
    settle: (run) => {
      task.inFlight.delete(run)
    },
  })

  const infoOf = (t: Task): TaskInfo => {
    const pending = t.tracker.pending()
    const state: TaskState =
      t.finished ??
      (t.startedAt === undefined || t.tracker.waitsForSession
        ? 'queued'
        : pending.some((p) => p.kind === 'approval')
          ? 'waiting-for-approval'
          : pending.length
            ? 'waiting-for-answer'
            : 'running')
    const lost = t.outcome.undelivered?.length
    const undone = desk?.undoneOf(t.id)
    const seen = {
      state,
      progress: t.tracker.progress(),
      pending,
      ...(t.budgetExceeded ? { budgetExceeded: { ...t.budgetExceeded } } : {}),
      ...(lost ? { undelivered: lost } : {}),
    }
    return {
      id: t.id,
      title: t.title,
      createdAt: t.createdAt,
      ...(t.startedAt !== undefined ? { startedAt: t.startedAt } : {}),
      ...(t.finishedAt !== undefined ? { finishedAt: t.finishedAt } : {}),
      usage: { ...t.usage },
      ...seen,
      ...(undone ? { undone } : {}),
      summary: [renderTaskSummary(seen), undone && renderTaskUndone(undone)]
        .filter(Boolean)
        .join(' '),
    }
  }
  const changed = (t: Task): void => {
    for (const listener of [...listeners]) {
      try {
        listener(infoOf(t))
      } catch {
        /* a bad listener must not break the task */
      }
    }
  }

  const finish = (t: Task, how: 'done' | 'failed' | 'stopped', outcome: TaskOutcome): void => {
    t.finished = how
    // What the run left in its control's queue; the same list as `RunResult.undelivered`.
    const undelivered = t.control.pending()
    t.outcome = { ...outcome, ...(undelivered.length ? { undelivered } : {}) }
    t.finishedAt = Date.now()
    t.tracker.end()
    // Its place is free before anybody hears of it: a listener may start the next task.
    if (t.startedAt !== undefined) active -= 1
    changed(t)
    t.settle()
    kept.push(t.id)
    while (kept.length > keepFinished) {
      const id = kept.shift() as string
      tasks.delete(id)
      if (!undoing.has(id)) desk?.drop(id)
    }
  }

  const observe = (t: Task, event: AgentEvent): string | undefined => {
    let failure: string | undefined
    let news = t.tracker.observe(event)
    if (event.type === 'usage') {
      // Every token of the run and of its subagents passes here once, as it is charged.
      t.usage = addUsage(t.usage, event.usage)
      spent = addUsage(spent, event.usage)
      news = true
    } else if (event.type === 'error' && event.phase === 'run') failure = event.error
    // The shared budget may end a node or a helper, not the run itself: it is the task's end too.
    let inner = event
    while (inner.type === 'subagent.event') inner = inner.event
    if (inner.type === 'budget.exceeded' && (inner === event || inner.scope === 'tasks')) {
      t.budgetExceeded ??= {
        kind: inner.kind,
        tokens: inner.tokens,
        cap: inner.cap,
        ...(inner.scope ? { scope: inner.scope } : {}),
      }
      news = true
    }
    if (news) changed(t)
    return failure
  }

  const carryOut = async (t: Task): Promise<void> => {
    let failure: string | undefined
    try {
      const agent = typeof options.agent === 'function' ? await options.agent() : options.agent
      if (t.abort.signal.aborted) return finish(t, 'stopped', {})
      t.labels = taskToolLabels(agent.listTools())
      t.tracker = createTaskTracker(t.labels)
      const { onEvent, signal: _signal, sessionId, ...rest } = t.options
      void _signal
      const result = await agent.run(t.goal, {
        ...rest,
        runId: t.id,
        sessionId: sessionId ?? `task-${t.id}`,
        control: t.control,
        signal: t.abort.signal,
        onEvent: (event) => {
          failure = observe(t, event) ?? failure
          onEvent?.(event)
        },
      })
      if (result.budgetExceeded) t.budgetExceeded ??= { ...result.budgetExceeded }
      // An answer written with no step done tells of a failure: not a success - unless the run
      // itself chose to end there (the goal was met already).
      const { done, failed } = t.tracker.progress()
      if (failure === undefined && failed && !done && !result.stopped && !t.tracker.choseToFinish)
        failure = 'no step of the task could be done'
      finish(t, result.stopped ? 'stopped' : failure !== undefined ? 'failed' : 'done', {
        result,
        ...(failure !== undefined ? { error: failure } : {}),
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      finish(t, t.abort.signal.aborted ? 'stopped' : 'failed', { error })
    }
  }

  const pump = (): void => {
    while (active < maxConcurrent && queue.length) {
      const t = queue.shift() as Task
      const breach = breachNow()
      if (breach) {
        t.budgetExceeded = breach
        finish(t, 'failed', { error: `the tasks' shared budget is used up (${breach.kind})` })
        continue
      }
      active += 1
      t.startedAt = Date.now()
      changed(t)
      void carryOut(t).finally(pump)
    }
  }

  const going = (id: string): Task | undefined => {
    const t = tasks.get(id)
    return t && !t.finished ? t : undefined
  }

  const stop = (id: string): boolean => {
    const t = going(id)
    if (!t || t.abort.signal.aborted) return false
    t.abort.abort()
    const at = queue.indexOf(t)
    if (at >= 0) {
      queue.splice(at, 1)
      finish(t, 'stopped', {})
    }
    return true
  }

  return {
    start(goal, given) {
      const text = typeof goal === 'string' ? goal.trim() : ''
      if (!text) throw new Error('a task needs a goal')
      const { title, limits: own, ...runOptions } = given
      const name = typeof title === 'string' && title.trim() ? title : ''
      if (!name) throw new Error('a task needs a title')
      for (const field of ['control', 'runId', 'resumeFromRunId', 'personWords'] as const) {
        if ((runOptions as RunOptions)[field] !== undefined)
          throw new Error(`${field} is the board's own: a task cannot be started with it`)
      }
      const ownLimits = limitsOf(own)
      if (active >= maxConcurrent && queue.length >= maxQueued) {
        throw new Error(`too many tasks are waiting (maxQueued: ${maxQueued})`)
      }
      let settle = (): void => {}
      const settled = new Promise<void>((resolve) => {
        settle = resolve
      })
      const t: Task = {
        id: newTaskId(),
        title: cleanActionText(name, TITLE_CHARS),
        goal: text,
        options: runOptions,
        control: createRunControl(),
        abort: new AbortController(),
        createdAt: Date.now(),
        usage: emptyUsage(),
        inFlight: new Map(),
        ...(ownLimits ? { limits: ownLimits } : {}),
        tracker: createTaskTracker(new Map()),
        outcome: {},
        labels: new Map(),
        settled,
        settle,
      }
      const port = portOf(t.control)
      // Also with no limits: they may be set while it goes.
      if (port) port.budget = budgetOf(t)
      if (port && desk) port.undo = desk.open(t.id)
      tasks.set(t.id, t)
      queue.push(t)
      const signal = runOptions.signal
      if (signal) {
        const onAbort = (): void => void stop(t.id)
        signal.addEventListener('abort', onAbort, { once: true })
        void settled.then(() => signal.removeEventListener('abort', onAbort))
        if (signal.aborted) onAbort()
      }
      if (!t.finished) {
        pump()
        if (queue.includes(t)) changed(t)
      }
      return infoOf(t)
    },
    list: () => [...tasks.values()].map(infoOf),
    get: (id) => {
      const t = tasks.get(id)
      return t && infoOf(t)
    },
    requests: (id) => tasks.get(id)?.tracker.requests() ?? [],
    actions: (id) => tasks.get(id)?.tracker.actions() ?? [],
    outcome: (id) => {
      const t = tasks.get(id)
      return t?.finished ? { ...t.outcome } : undefined
    },
    wait: async (id) => {
      const t = tasks.get(id)
      if (!t) return undefined
      await t.settled
      return infoOf(t)
    },
    send: (id, text, sendOptions) => {
      const t = going(id)
      // A task told to stop reads nothing more.
      return t && !t.abort.signal.aborted ? t.control.send(text, sendOptions) : false
    },
    stop,
    stopAll: () => {
      for (const t of [...tasks.values()]) stop(t.id)
    },
    keepsUndo: desk !== undefined,
    undoable: (id, denies) => {
      const t = tasks.get(id)
      return t && desk?.plan(id, (tool) => t.labels.get(tool), denies)
    },
    undo: async (id, plan, denies) => {
      const t = tasks.get(id)
      if (!t || !desk) return undefined
      undoing.add(id)
      try {
        stop(id)
        await t.settled
        const report = await desk.undo(id, (tool) => t.labels.get(tool), plan?.upTo, denies)
        changed(t)
        return report
      } finally {
        undoing.delete(id)
        if (!tasks.has(id)) desk.drop(id)
      }
    },
    forgetUndo: (id) => desk?.forget(id),
    subagents: (id) => going(id)?.control.subagents() ?? [],
    stopSubagent: (id, subagentId) => going(id)?.control.stopSubagent(subagentId) ?? false,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get usage() {
      return { ...spent }
    },
    resetUsage: () => {
      spent = emptyUsage()
    },
    setLimits: (given) => {
      limits = limitsOf(given)
    },
  }
}
