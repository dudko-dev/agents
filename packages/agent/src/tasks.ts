import { randomUUID } from 'node:crypto'
import { actionRecordOf, cleanActionText } from './action-record.ts'
import {
  createRunControl,
  portOf,
  type RunControl,
  type RunControlSendOptions,
  type SubagentInfo,
} from './control.ts'
import { checkLimits, type ISharedRunBudget } from './limits.ts'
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
} from './task-progress.ts'
import {
  createUndoDesk,
  renderTaskUndone,
  type TaskUndone,
  type TaskUndoOptions,
  type TaskUndoPlan,
  type TaskUndoReport,
} from './task-undo-shared.ts'
import type {
  AgentEvent,
  BudgetKind,
  IAgentRunOptions,
  IAgentRunResult,
  ILimitBreach,
  ITokenLimits,
  IUsage,
} from './types.ts'
import { addUsage, emptyUsage } from './utils.ts'

/**
 * A task board: runs of an agent carried out in the background, listed, steered and stopped by id.
 *
 * A task IS an ordinary `agent.run()` - its consent gate, its limits, its events are the run's -
 * so a layer that answers the person at once (a chat that goes on, a voice) can start work, say how
 * it is going without asking a model, pass a correction on and stop it. Nothing of a board exists
 * until a host makes one with `createTaskBoard`, and an agent without one is what it always was.
 *
 * The browser sibling is `packages/agent-web/src/agent/tasks.ts` (and the Dart port's): the same
 * names, states and limits - change them together.
 */

/** What a board needs of an agent (`createAgent`'s answer is one). */
export interface TaskAgent {
  run(options: IAgentRunOptions): Promise<IAgentRunResult>
  listTools(): readonly TaskToolName[]
}

/** The token caps of `ITokenLimits` a board's tasks can share. */
export type TaskBoardLimits = Pick<
  ITokenLimits,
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
  IAgentRunOptions,
  'input' | 'control' | 'runId' | 'resumeFromRunId' | 'answers' | 'personWords'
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
  /** Also the id of its run (`runId` of its events, snapshots and result). */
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
  /** The limit that ended it early: the run's own (`limits`, `maxToolCalls`) or the board's. */
  budgetExceeded?: { kind: BudgetKind; tokens: number; cap: number; scope?: 'tasks' }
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
  /**
   * Absent when the run threw - a stopped one does - or the task was never started. With
   * `result.parked` the run waits for answers: see `TaskBoard.start`.
   */
  result?: IAgentRunResult
  error?: string
  /**
   * The record of what a run that threw had done, `[done: ...]` (`actionRecordOf`). It has the run's
   * OWN calls: absent when only subagents, or the nodes of a graph, called a tool. `actions(id)` has
   * them all: its absence never means that nothing was done.
   */
  actionRecord?: string
  /** The messages sent to it that it never read: send them on to another task, or say so. */
  undelivered?: string[]
}

export interface TaskBoard {
  /**
   * Start `goal` as a task and return at once. It runs in a memory session of its own
   * (`task-<id>`) unless `sessionId` names one: two runs of one session at a time do not see each
   * other's turns. Throws on an empty goal or title, and when `maxQueued` tasks wait already. A run
   * that PARKS (`persistence.journal`) ends its task as `stopped`, with `outcome(id).result.parked`:
   * the host resumes that run itself, a board starts fresh runs only.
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
   * id. It is `stopped` once its run has wound down (`wait`) - or `done`, when the run had its answer
   * already. Usage, `outcome` and `actions` (what was done) are kept. Nothing it did is undone.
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
  budgetExceeded?: TaskInfo['budgetExceeded']
  outcome: TaskOutcome
  settled: Promise<void>
  /** What its tools may be called (`taskToolLabels`). */
  labels: ReadonlyMap<string, string>
  settle: () => void
}

const checkNames = (limits: TaskBoardLimits | undefined): void => {
  for (const name of LIMIT_NAMES) {
    if (limits?.[name] !== undefined) whole(limits[name], 0, 1, `limits.${name}`)
  }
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
  const limits = options.limits ? { ...options.limits } : undefined
  checkNames(limits)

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

  const breachNow = (): ILimitBreach | undefined => {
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
  const budgetOf = (task: Task): ISharedRunBudget => ({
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
      (t.startedAt === undefined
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

  const observe = (t: Task, event: AgentEvent): void => {
    let news = t.tracker.observe(event)
    if (event.type === 'usage') {
      // Every token of the run and of its subagents passes here once, as it is charged.
      t.usage = addUsage(t.usage, event.usage)
      spent = addUsage(spent, event.usage)
      news = true
    }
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
  }

  const carryOut = async (t: Task): Promise<void> => {
    try {
      const agent = typeof options.agent === 'function' ? await options.agent() : options.agent
      if (t.abort.signal.aborted) return finish(t, 'stopped', {})
      t.labels = taskToolLabels(agent.listTools())
      t.tracker = createTaskTracker(t.labels)
      const { onEvent, signal: _signal, sessionId, ...rest } = t.options
      void _signal
      const result = await agent.run({
        ...rest,
        input: t.goal,
        runId: t.id,
        sessionId: sessionId ?? `task-${t.id}`,
        control: t.control,
        signal: t.abort.signal,
        onEvent: (event) => {
          observe(t, event)
          onEvent?.(event)
        },
      })
      if (result.parked) {
        return finish(t, 'stopped', { result, error: 'the run parked and waits for answers' })
      }
      // An answer written with no step done tells of a failure: not a success - unless the run
      // itself chose to end there (the goal was met already).
      const { done, failed } = t.tracker.progress()
      if (failed && !done && !t.tracker.choseToFinish) {
        return finish(t, 'failed', { result, error: 'no step of the task could be done' })
      }
      finish(t, 'done', { result })
    } catch (err) {
      // A stop throws here, unlike in the browser core.
      const error = err instanceof Error ? err.message : String(err)
      const actionRecord = actionRecordOf(err)
      finish(t, t.abort.signal.aborted ? 'stopped' : 'failed', {
        error,
        ...(actionRecord ? { actionRecord } : {}),
      })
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
      for (const field of [
        'input',
        'control',
        'runId',
        'resumeFromRunId',
        'answers',
        'personWords',
      ] as const) {
        if ((runOptions as Partial<IAgentRunOptions>)[field] !== undefined)
          throw new Error(`${field} is the board's own: a task cannot be started with it`)
      }
      checkNames(own)
      if (active >= maxConcurrent && queue.length >= maxQueued) {
        throw new Error(`too many tasks are waiting (maxQueued: ${maxQueued})`)
      }
      let settle = (): void => {}
      const settled = new Promise<void>((resolve) => {
        settle = resolve
      })
      const t: Task = {
        id: randomUUID(),
        title: cleanActionText(name, TITLE_CHARS),
        goal: text,
        options: runOptions,
        control: createRunControl(),
        abort: new AbortController(),
        createdAt: Date.now(),
        usage: emptyUsage(),
        inFlight: new Map(),
        ...(own ? { limits: { ...own } } : {}),
        tracker: createTaskTracker(new Map()),
        outcome: {},
        labels: new Map(),
        settled,
        settle,
      }
      const port = portOf(t.control)
      if (port && (limits || own)) port.budget = budgetOf(t)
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
  }
}
