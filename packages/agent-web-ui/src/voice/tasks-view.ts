/**
 * The list of background tasks as a screen draws it: the order, what is folded, the words of each
 * state and the line that sums them up. Pure functions over `VoiceChatTask`s.
 */
import type { AgentLabels } from '../labels.js'
import type { VoiceChatTask } from './tasks.js'

/** The one thing a row says of its task. */
export type VoiceTaskPhase =
  | 'approval'
  | 'answer'
  | 'working'
  | 'queued'
  /** The person has tapped Stop, and it is not over yet. */
  | 'stopping'
  | 'done'
  /** It ended, and something in it did not work. */
  | 'trouble'
  /** It ended, and not all of what was asked was done. */
  | 'unfinished'
  | 'failed'
  | 'stopped'

const NONE: ReadonlySet<string> = new Set()

export const isVoiceTaskOver = ({ state }: Pick<VoiceChatTask, 'state'>): boolean =>
  state === 'done' || state === 'failed' || state === 'stopped' || state === 'unfinished'

/** `stopping`: the ids of the tasks the person has stopped. */
export const voiceTaskPhaseOf = (
  task: VoiceChatTask,
  stopping: ReadonlySet<string> = NONE,
): VoiceTaskPhase => {
  if (stopping.has(task.id) && !isVoiceTaskOver(task)) return 'stopping'
  switch (task.state) {
    case 'queued':
      return 'queued'
    case 'running':
      return 'working'
    case 'waiting-for-approval':
      return 'approval'
    case 'waiting-for-answer':
      return 'answer'
    case 'done':
      return task.trouble ? 'trouble' : 'done'
    case 'unfinished':
    case 'failed':
    case 'stopped':
      return task.state
  }
}

/** The state of a task in words. */
export const voiceTaskStateText = (phase: VoiceTaskPhase, labels: AgentLabels): string => {
  const L = labels.voice
  switch (phase) {
    case 'approval':
      return L.taskApproval
    case 'answer':
      return L.taskAnswer
    case 'working':
      return L.taskWorking
    case 'queued':
      return L.taskQueued
    case 'stopping':
      return L.taskStopping
    case 'done':
      return L.taskDone
    case 'trouble':
      return L.taskTrouble
    case 'unfinished':
      return L.taskUnfinished
    case 'failed':
      return L.taskFailed
    case 'stopped':
      return L.taskStopped
  }
}

/** How far it is: "2 of 5 steps", "2 steps done" while the plan is not known, else nothing. */
export const voiceTaskProgressText = (
  { progress: { done, planned } }: Pick<VoiceChatTask, 'progress'>,
  labels: AgentLabels,
): string => {
  if (planned) return labels.voice.taskSteps(Math.min(done, planned), planned)
  return done > 0 ? labels.voice.taskStepsDone(done) : ''
}

/** The title as the views draw it: one line, whatever the person or a model put into it. */
export const voiceTaskTitle = ({ title }: Pick<VoiceChatTask, 'title'>): string =>
  title.replace(/\s+/g, ' ').trim()

/** How many of the ended tasks are shown, the newest ones; one that failed always is. */
export const VOICE_TASKS_ENDED = 3

export interface VoiceTasksView {
  /** In the order of the list: what waits for the person, running, queued, ended (newest first). */
  readonly shown: readonly VoiceChatTask[]
  /** Ended ones behind "4 more finished", the newest first: never one with a problem. */
  readonly folded: readonly VoiceChatTask[]
}

const RANK: Record<VoiceTaskPhase, number> = {
  approval: 0,
  answer: 0,
  working: 1,
  stopping: 1,
  queued: 2,
  done: 3,
  trouble: 3,
  unfinished: 3,
  failed: 3,
  stopped: 3,
}

export const voiceTasksViewOf = (tasks: readonly VoiceChatTask[]): VoiceTasksView => {
  // Not by `stopping`: a tap on Stop does not move the row from under the finger.
  const rank = (task: VoiceChatTask) => RANK[voiceTaskPhaseOf(task)]
  const ended = (task: VoiceChatTask) => task.finishedAt ?? task.createdAt
  // (`sort` is stable: those still going keep the order they were started in.)
  const sorted = [...tasks].sort(
    (a, b) => rank(a) - rank(b) || (isVoiceTaskOver(a) ? ended(b) - ended(a) : 0),
  )
  const shown: VoiceChatTask[] = []
  const folded: VoiceChatTask[] = []
  let over = 0
  for (const task of sorted) {
    const keep =
      !isVoiceTaskOver(task) ||
      ++over <= VOICE_TASKS_ENDED ||
      task.trouble ||
      task.state === 'unfinished'
    ;(keep || task.state === 'failed' ? shown : folded).push(task)
  }
  return { shown, folded }
}

/**
 * All of them in one line: "2 working, 1 needs you". Ended ones that went well are counted once
 * nothing goes on; one that did not is always in it.
 */
export const voiceTasksSummary = (tasks: readonly VoiceChatTask[], labels: AgentLabels): string => {
  const L = labels.voice
  const count: Partial<Record<VoiceTaskPhase, number>> = {}
  for (const task of tasks) {
    const phase = voiceTaskPhaseOf(task)
    count[phase] = (count[phase] ?? 0) + 1
  }
  const some = (n: number | undefined, words: (count: number) => string) => (n ? [words(n)] : [])
  const quiet = tasks.every(isVoiceTaskOver)
  return [
    ...some(count.working, L.tasksWorking),
    ...some((count.approval ?? 0) + (count.answer ?? 0), L.tasksNeedYou),
    ...some(count.queued, L.tasksQueued),
    ...some(count.failed, L.tasksFailed),
    // (In one line a task that was not all done counts with those that had problems.)
    ...some((count.trouble ?? 0) + (count.unfinished ?? 0), L.tasksTrouble),
    ...(quiet ? some(count.done, L.tasksDone) : []),
    ...(quiet ? some(count.stopped, L.tasksStopped) : []),
  ].join(', ')
}

/** The task a request for approval is of: by its `taskId`, else by the request's own id. */
export const voiceTaskOfApproval = (
  tasks: readonly VoiceChatTask[],
  approval: { readonly id: string; readonly taskId?: string } | undefined,
): VoiceChatTask | undefined =>
  approval &&
  (tasks.find((task) => task.id === approval.taskId) ??
    tasks.find((task) => task.approvals.some(({ id }) => id === approval.id)))

/** What a screen reader has been told of a task: its state, and which requests it waits with. */
const toldOf = (task: VoiceChatTask, stopping?: ReadonlySet<string>): string => {
  const phase = voiceTaskPhaseOf(task, stopping)
  return phase === 'approval' ? [phase, ...task.approvals.map(({ id }) => id)].join(' ') : phase
}

/** The states of the tasks at a moment, by id: what `voiceTasksNews` compares with. */
export const voiceTaskPhases = (
  tasks: readonly VoiceChatTask[],
  stopping?: ReadonlySet<string>,
): ReadonlyMap<string, string> => new Map(tasks.map((task) => [task.id, toldOf(task, stopping)]))

/** What a screen reader is told: the tasks whose state is another than in `before`, or that have
 * another request. */
export const voiceTasksNews = (
  before: ReadonlyMap<string, string>,
  tasks: readonly VoiceChatTask[],
  labels: AgentLabels,
  stopping?: ReadonlySet<string>,
): string =>
  tasks
    .flatMap((task) => {
      const phase = voiceTaskPhaseOf(task, stopping)
      return before.get(task.id) === toldOf(task, stopping)
        ? []
        : [`${labels.voice.speakerLine(voiceTaskTitle(task))} ${voiceTaskStateText(phase, labels)}`]
    })
    .join('. ')
