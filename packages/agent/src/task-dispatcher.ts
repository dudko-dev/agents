import { cleanActionText } from './action-record.ts'
import { cleanPageContextText } from './page-context-shared.ts'
import {
  TASK_DISPATCHER_NAME,
  TASK_DISPATCHER_NOTE,
  TASK_DISPATCHER_PROMPT,
  TASK_OPEN_MESSAGE,
  TASK_OPEN_PROMPT,
  TASK_RESULT_DESCRIPTION,
  TASK_SEPARATE_DESCRIPTION,
  TASK_START_DESCRIPTION,
  TASK_START_OPEN_DESCRIPTION,
  TASK_STATUS_DESCRIPTION,
  TASK_STEER_DESCRIPTION,
  TASK_STEER_OPEN_DESCRIPTION,
  TASK_STOP_DESCRIPTION,
  TASK_UNDO_DESCRIPTION,
  TASK_UNDO_PROMPT,
} from './prompts.ts'
import { decideToolPermission } from './approval.ts'
import {
  SCHEDULE_CANCEL_DESCRIPTION,
  SCHEDULE_CANCEL_SCHEMA,
  SCHEDULE_CANCEL_TOOL,
  SCHEDULE_LIST_DESCRIPTION,
  SCHEDULE_LIST_SCHEMA,
  SCHEDULE_LIST_TOOL,
  SCHEDULE_PROMPT,
  SCHEDULE_SET_DESCRIPTION,
  SCHEDULE_SET_SCHEMA,
  SCHEDULE_SET_TOOL,
  SCHEDULE_TOOLS,
  type ScheduleError,
  type ScheduleToolResult,
} from './schedules-shared.ts'
import type { ScheduleCaller, Schedules } from './schedules.ts'
import type { TaskBoard, TaskInfo, TaskStartOptions } from './tasks.ts'
import {
  isBuiltInTool,
  type TaskProgress,
  taskToolLabels,
  type TaskAction,
  type TaskState,
  type TaskToolName,
} from './task-progress.ts'
import {
  createUndoAsk,
  personAllowsUndo,
  renderTaskUndo,
  type TaskDispatcherUndo,
  type TaskUndoPlan,
  type TaskUndoItem,
  type TaskUndoReport,
  undoPermission,
} from './task-undo-shared.ts'

/**
 * The tools with which a fast model that talks to the person - a chat's, a realtime voice's -
 * starts, follows, corrects and stops the tasks of a board, while the work runs in them.
 *
 * A SECURITY BOUNDARY, on both sides:
 *
 *  - what the model asks for may come from overheard speech, so a call does what the board allows
 *    and no more: known tools and arguments only, ids of this board only, texts cleaned and
 *    limited, and nothing here approves, answers or changes how a run asks for consent;
 *  - what the model reads may hold a third party's words (a task's answer, an error), so every text
 *    of a task is cleaned, capped and quoted line by line ("| "), next to a note saying that it is
 *    data; of the tool calls it reads catalogue names and counts.
 *
 * A call never throws: a refusal is a result the model can explain. `tests/task-dispatcher.test.ts`
 * has a test per guard ("guard: ...").
 *
 * The browser sibling is `packages/agent-web/src/agent/task-dispatcher.ts` (and the Dart port's): the
 * same names, words and decisions - change them together.
 */

/** A tool as a function declaration: for a realtime transport's `functions` or a chat model. */
export interface TaskDispatcherTool {
  name: string
  description: string
  /** JSON Schema. Unknown arguments are refused by `execute`, though the schema does not say so. */
  parameters: Record<string, unknown>
}

export interface TaskDispatcherOptions {
  board: TaskBoard
  /**
   * The catalogue of the agent whose runs the tasks are: `() => agent.listTools()`. It tells the
   * calls that only read from those that may have changed something; a tool that is not in it, or is
   * not marked read-only, may have. Of an MCP server's tools all must be. The few tools of the
   * agent's own that it leaves out (`ask_user`, `find_tools`, `load_skill`, `read_skill_file`) are
   * counted as `other`.
   */
  tools: () => readonly (TaskToolName & { readOnly?: boolean })[]
  /**
   * What the person calls the agent: said in the prompt, so that the model knows when it is
   * addressed. One line, at most 60 characters are kept. None by default.
   */
  agentName?: string
  /** The run options of every task it starts, asked at each start. The model sets none of them. */
  runOptions?: () => Omit<TaskStartOptions, 'title'>
  /** The longest title kept (default 120, what the board keeps); a longer one is cut. */
  maxTitleChars?: number
  /** The longest instructions of a task (default 8000); longer ones are refused, never cut. */
  maxInstructionsChars?: number
  /** The longest message to a task (default 2000); a longer one is refused, never cut. */
  maxMessageChars?: number
  /** The longest result text the model is given (default 2000), its line marks included. */
  maxResultChars?: number
  /** Tasks described in one answer (default 10): those going first, then the newest finished. */
  maxTasks?: number
  /**
   * The tasks that `task_start` must not do a second time, asked at each start: those going, and
   * those the host holds unfinished. With this given, `task_start` takes `separate`, and without it
   * nothing is started while one is listed: the answer names them (`open`), and the model either
   * passes what was said on with `task_steer` or starts again with `separate: true`. A task listed
   * must take a `task_steer`: a finished one only where the host goes on with it. None by default:
   * every `task_start` starts.
   */
  openTasks?: () => readonly TaskDispatcherOpenTask[]
  /**
   * How long `task_stop` waits for a run to wind down before it answers (ms, default 5000; no more
   * than a timer can hold, 2^31 - 1).
   */
  stopWaitMs?: number
  /**
   * The tool `task_undo`, which puts back what a task changed when the person asks for it. The board
   * must keep what that takes (`createTaskBoard({ undo: true })`). Off by default.
   */
  undo?: TaskDispatcherUndo
  /**
   * Give the model `schedule_set`, `schedule_list` and `schedule_cancel` too. None by default: they
   * are then neither declared nor carried out.
   */
  schedules?: TaskDispatcherSchedules
}

/** A task that `task_start` must not do a second time (`TaskDispatcherOptions.openTasks`). */
export interface TaskDispatcherOpenTask {
  /** Of a task of the board; another id is left out. */
  id: string
  /** What the model is told it is: `'unfinished'`, or as the board has it (the default). */
  state?: TaskState | 'unfinished'
  /** What was asked of it, in the person's words. */
  asked?: string
}

/** Such a task as the model reads it: `title` and `asked` are quoted ("| "). */
export interface TaskDispatcherOpenReport {
  id: string
  title: string
  state: TaskState | 'unfinished'
  asked?: string
}

export interface TaskDispatcherSchedules {
  /** What `createSchedules` made. */
  schedules: Schedules
  /**
   * The turn the call belongs to, asked at each call. `words`: what the PERSON said in it, as the
   * host heard it - without them nothing is set or cancelled; `foreign`: the host gave the model
   * other text in it; `turn` names it: after a `task_result` in the same turn the person is asked.
   */
  caller: () => ScheduleCaller & { turn: string | number }
  /**
   * Whether the call may be carried out, asked of each that sets, changes or cancels. `required`:
   * a person must say so, whatever the chat's mode; otherwise the mode decides (autopilot: `true`).
   * `summary` is the card. What throws, or is not `true`, is a no.
   */
  approve: (request: {
    tool: string
    summary: string
    required: boolean
  }) => boolean | 'person' | Promise<boolean | 'person'>
}

export interface TaskCallCounts {
  succeeded: number
  /**
   * Failures that stand; a rule, a mode or a time limit that refused is one too. Of a tool that may
   * change something also those after which only a call with OTHER arguments succeeded (`retried`).
   */
  failed: number
  /** No answer came (yet). Once the task is over: it may have taken effect all the same. */
  unanswered: number
  /**
   * Failed "on the way": the same call, with the same arguments, succeeded on a later try. For a
   * read-only tool any later success of it is enough.
   */
  recovered?: number
  /**
   * How many of `failed` were followed by a call of the same tool that succeeded with other
   * arguments: perhaps a corrected try, perhaps another person or item. Never for read-only tools.
   */
  retried?: number
  /** Refused by the person. */
  refused?: number
}

/** What a task's tool calls came to: catalogue names and counts, nothing else (`actions(id)`). */
export interface TaskCallDigest {
  /** Calls of catalogue tools not known to be read-only. */
  changing: TaskCallCounts
  /** Calls of read-only tools. */
  reads: TaskCallCounts
  /** Calls of built-in tools the catalogue leaves out, and of tools the board does not name. */
  other: TaskCallCounts
  /**
   * The tools of the first two: every one that may change something and has a failed or an
   * unanswered call, then the others up to 8 in all.
   */
  tools: (TaskCallCounts & { name: string; changing: boolean })[]
  /** Calls that never ran: wrong arguments, or no such tool. In no other count. */
  notRun?: number
  /** Earlier calls that succeeded, of which the board no longer has the names. */
  uncounted?: number
}

/**
 * What still stands against a task that is over. `failed`: its state is, the run came to nothing;
 * `failed-steps`: steps that failed and were not planned again with success; `failed-calls`: a call
 * that may have changed something failed, and the same call did not succeed later, whatever a new
 * plan did; `unanswered-calls`: such a call never answered; `failed-lookups`: every lookup failed.
 * What the person refused is not trouble.
 */
export type TaskTrouble =
  | 'failed'
  | 'failed-steps'
  | 'failed-calls'
  | 'failed-lookups'
  | 'unanswered-calls'
  | 'undelivered'
  | 'budget'

/** A task as the model may read it: `title` and `summary` are quoted ("| "). */
export interface TaskReport {
  id: string
  title: string
  state: TaskState
  /** The board's summary, and what the calls came to: "Not everything worked. ..." when so. */
  summary: string
  /** What waits for the person now. */
  pending: { approvals: number; questions: number }
  /** Absent while the task goes, and when nothing that went wrong still stands. */
  trouble?: TaskTrouble[]
  undelivered?: number
  budgetExceeded?: true
  calls: TaskCallDigest
}

export type TaskDispatcherError =
  | 'unknown-tool'
  | 'invalid-arguments'
  | 'too-long'
  | 'unknown-task'
  | 'busy'
  | 'open-tasks'
  | 'budget'
  | 'not-started'
  | 'not-running'
  | 'not-finished'
  | 'not-asked'
  | 'not-allowed'
  | 'cancelled'
  | 'failed'
  | ScheduleError

/** What a tool answers: hand it to the model as it is. */
export interface TaskDispatcherResult {
  ok: boolean
  error?: TaskDispatcherError
  message?: string
  /** Says that the quoted texts are data; there whenever one is. */
  note?: string
  /** `task_start`. */
  id?: string
  state?: TaskState
  /** `busy`: tasks running and waiting to start. */
  running?: number
  waiting?: number
  task?: TaskReport
  tasks?: TaskReport[]
  /** Tasks left out of `tasks`, or of `open`. */
  omitted?: number
  /** `open-tasks`: the tasks that are not over with, for the model to choose from. */
  open?: TaskDispatcherOpenReport[]
  /** `task_result`: the answer, and the error of a run that failed; both quoted and capped. */
  result?: string
  truncated?: boolean
  failure?: string
  /** `task_undo`: what became of each thing. Names are quoted; at most 10 of a kind are given. */
  undo?: TaskUndoAnswer
  /** `schedule_set`, `schedule_list`, `schedule_cancel`: see `ScheduleToolResult`. */
  now?: string
  timeZone?: string
  schedule?: ScheduleToolResult['schedule']
  schedules?: ScheduleToolResult['schedules']
  cancelled?: number
}

/** The parts of a `TaskUndoReport` that hold something: "| file /report.md". */
export type TaskUndoAnswer = Partial<
  Record<
    | 'undone'
    | 'already'
    | 'partly'
    | 'changed'
    | 'unavailable'
    | 'failed'
    | 'busy'
    | 'denied'
    | 'lost',
    string[]
  >
>

/** A change of a task that is worth saying aloud. */
export interface TaskDispatcherEvent {
  reason: 'finished' | 'failed' | 'stopped' | 'needs-approval' | 'needs-answer'
  id: string
  /** The task as `task_status` gives it: may be handed to the model, with `note`. */
  task: TaskReport
  note: string
  /** The tool the approval is for, where it may be named. */
  tool?: string
  /** `task_stop` ended it: its answer says so. */
  asked?: true
}

export interface TaskDispatcher {
  /**
   * For the model's system prompt, next to the host's own words: `TASK_DISPATCHER_PROMPT`, after a
   * line with the agent's name when it has one.
   */
  readonly prompt: string
  readonly tools: readonly TaskDispatcherTool[]
  /**
   * Carry out a call of the model. Never rejects. An aborted `signal` (the model took the call
   * back) keeps a call that has not begun from doing anything and ends the waiting of `task_stop`;
   * it never stops a task.
   */
  execute(
    name: string,
    args: unknown,
    options?: { signal?: AbortSignal } | null,
  ): Promise<TaskDispatcherResult>
  /**
   * Hear when a task finishes, fails, is stopped or needs the person, once each, from now on.
   * Returns what ends it.
   */
  subscribe(listener: (event: TaskDispatcherEvent) => void): () => void
}

const DIGEST_TOOLS = 8
const NAMED = 3
/** The longest error text of a failed task the model is given. */
const FAILURE_CHARS = 300
/** The most of what was asked of an open task, its line marks included. */
const ASKED_CHARS = 200
/** The longest wait a timer can hold: a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1
const ID_CHARS = 128
const NAME_CHARS = 60

const TOO_MANY = 'No more tasks can be taken now. One must finish, or be stopped, first.'
const NO_BUDGET = "The tasks' shared token budget is used up: nothing was started."
const NOT_STARTED = 'The task could not be started.'
const NO_SUCH_TASK =
  'There is no task with this id (old finished ones are dropped). task_status without an id lists them.'
const CANCELLED = 'The call was taken back before it began: nothing was done.'
const UNEXPECTED = 'The call failed. task_status shows how the tasks are.'
const STEERED =
  'Accepted, not read yet: the task considers it at its next step, or not at all if it is already writing its answer.'
const STEERED_QUEUED = 'Accepted: the task has not started yet and reads it when it does.'
const NOT_GOING = 'The task is over or stopping: it did not get the message.'
const STOPPED = 'Stopped. What was already done is not undone.'
const STOPPED_LATE = 'It ended by itself before the stop took effect.'
const FAILED_FIRST = 'It failed before the stop took effect.'
const STOPPING =
  'Told to stop, but not ended yet: more may still turn out to be done. Check with task_status.'
const NOTHING_GOING = 'No task was running or waiting.'
const CAN_UNDO = 'task_undo can put back what can be, if the person asks for it.'
const NOT_ASKED =
  'Nothing was undone: the person has not clearly asked, in their own words of this turn, to undo this task. Ask them to say what to undo.'
const UNDO_NOT_ALLOWED = 'Nothing was undone: it was not allowed.'
const UNDO_TAKEN_BACK = 'Nothing was undone: the call was taken back.'
const UNDO_STOPPED = 'The task itself was stopped.'
const UNDO_LATER =
  'Nothing was undone: the task was told to stop but has not ended yet. Say so, and try again when it has.'
const NOT_ALLOWED = 'The person did not allow it: nothing was done.'
const NO_TEXT = 'The task left no answer.'
const GOING_ON = 'The task is not finished: there is no result yet.'
const WHICH_TASK = 'Give either the id of one task or "all": true.'

const UNDO_NAMED = 10
const UNDO_NAME_CHARS = 120

const undoAnswerOf = (report: TaskUndoReport): TaskUndoAnswer => {
  const named = (items: readonly TaskUndoItem[]): string[] =>
    items
      .slice(0, UNDO_NAMED)
      .map(({ kind, name }) => `| ${kind} ${cleanActionText(name, UNDO_NAME_CHARS)}`)
  const kinds = [
    'undone',
    'already',
    'partly',
    'changed',
    'unavailable',
    'failed',
    'busy',
    'denied',
    'lost',
  ] as const
  return Object.fromEntries(
    kinds.flatMap((kind) => (report[kind].length ? [[kind, named(report[kind])]] : [])),
  )
}

const string = (description: string, maxLength?: number) => ({
  type: 'string',
  description,
  ...(maxLength === undefined ? {} : { maxLength }),
})
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
})

const whole = (value: number | undefined, fallback: number, least: number, name: string) => {
  const n = value ?? fallback
  if (!Number.isInteger(n) || n < least) {
    throw new Error(
      `createTaskDispatcher: ${name} must be a whole number, ${least} or more, got: ${n}`,
    )
  }
  return n
}

// What the page context's cleaner leaves of the characters nobody sees (tags, variation selectors,
// fillers); the line and paragraph separators and lone surrogates too.
const UNSEEN = /\p{Default_Ignorable_Code_Point}|\p{Surrogate}/gu
const cleanLines = (text: string): string =>
  cleanPageContextText(text.replace(/[\u2028\u2029]/g, '\n').replace(UNSEEN, ''))

/** A task's text as data: cleaned, every line marked, at most `max` characters in all. */
const quote = (value: string, max: number): { text: string; truncated: boolean } => {
  const lines = cleanLines(value)
  if (!lines) return { text: '', truncated: false }
  const text = `| ${lines.replace(/\n/g, '\n| ')}`
  if (text.length <= max) return { text, truncated: false }
  // Not between the halves of a pair.
  const high = text.charCodeAt(max - 1)
  return {
    text: text.slice(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max),
    truncated: true,
  }
}

const isOver = (state: TaskState): boolean =>
  state === 'done' || state === 'failed' || state === 'stopped'

/** The names of the catalogue as the board shows them, and those only read-only tools go by. */
interface CatalogNames {
  listed: ReadonlySet<string>
  readOnly: ReadonlySet<string>
}

const digestOf = (
  actions: readonly TaskAction[],
  dropped: TaskProgress['dropped'],
  { listed: catalogued, readOnly }: CatalogNames,
): TaskCallDigest => {
  const none = (): TaskCallCounts => ({ succeeded: 0, failed: 0, unanswered: 0 })
  const digest = { changing: none(), reads: none(), other: none() }
  const byName = new Map<string, TaskCallCounts & { name: string; changing: boolean }>()
  let notRun = 0
  for (const { tool, ok, failure } of actions) {
    if (failure === 'not-run') {
      notRun += 1
      continue
    }
    // A question is no work; the board's summary says that it got no answer.
    if (failure === 'no-answer') continue
    const changing = tool === undefined || !readOnly.has(tool)
    const retried = failure === 'retried' && changing
    const kind = retried ? 'failed' : failure === 'retried' ? 'recovered' : (failure ?? 'failed')
    const how = ok === undefined ? 'unanswered' : ok ? 'succeeded' : kind
    const count = (counts: TaskCallCounts): void => {
      counts[how] = (counts[how] ?? 0) + 1
      if (retried) counts.retried = (counts.retried ?? 0) + 1
    }
    // The board names every built-in tool; the catalogue does not have them all.
    if (tool === undefined || (isBuiltInTool(tool) && !catalogued.has(tool))) {
      count(digest.other)
      continue
    }
    count(digest[changing ? 'changing' : 'reads'])
    const entry = byName.get(tool) ?? { name: tool, changing, ...none() }
    count(entry)
    byName.set(tool, entry)
  }
  // Of these the names are gone: what they may have changed is not known.
  digest.other.failed += dropped?.failed ?? 0
  digest.other.unanswered += dropped?.unanswered ?? 0
  const all = [...byName.values()]
  const stands = (t: TaskCallCounts): boolean => t.failed + t.unanswered > 0
  const rank = (t: (typeof all)[number]): number =>
    (stands(t) ? 0 : t.recovered || t.refused ? 2 : 4) + (t.changing ? 0 : 1)
  const sorted = all.sort((a, b) => rank(a) - rank(b))
  // A write that failed is never left out.
  const tools = sorted.slice(0, Math.max(DIGEST_TOOLS, sorted.filter((t) => !rank(t)).length))
  const uncounted = dropped?.succeeded
  return {
    ...digest,
    tools,
    ...(notRun ? { notRun } : {}),
    ...(uncounted ? { uncounted } : {}),
  }
}

/** The calls in words, from a template: '' when there is nothing to say. */
const wordsOf = (calls: TaskCallDigest, over: boolean): string => {
  type Kind = keyof TaskCallCounts
  const names = (kind: Kind, changing?: boolean): string => {
    const used = calls.tools.filter(
      (t) => (changing === undefined || t.changing === changing) && t[kind],
    )
    // A write that failed or may have happened is always named.
    const most = changing && (kind === 'failed' || kind === 'unanswered') ? used.length : NAMED
    const shown = used.slice(0, most).map((t) => t.name)
    return shown.length ? ` (${shown.join(', ')}${used.length > most ? ' and more' : ''})` : ''
  }
  const line = (head: string, counts: TaskCallCounts, named: boolean): string => {
    const part = (kind: Kind, words: string): string =>
      counts[kind] ? `${counts[kind]} ${words}${named ? names(kind, true) : ''}` : ''
    const parts = [
      part('failed', 'failed'),
      part('unanswered', over ? 'never answered and may have taken effect' : 'not answered yet'),
      part('succeeded', 'succeeded'),
    ].filter(Boolean)
    return parts.length ? `${head}: ${parts.join(', ')}.` : ''
  }
  const { changing, reads, other, notRun = 0, uncounted = 0 } = calls
  const all = (kind: Kind): number =>
    (changing[kind] ?? 0) + (reads[kind] ?? 0) + (other[kind] ?? 0)
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  const recovered = all('recovered')
  const refused = all('refused')
  const retried = all('retried')
  return [
    line('Calls that may change something', changing, true),
    line('Other calls', other, false),
    retried
      ? `After ${retried} failed call${retried === 1 ? '' : 's'}${names('retried')} a later one with ` +
        'other details worked, so it is not certain that what failed was made good.'
      : '',
    reads.failed ? `${plural(reads.failed, 'lookup')} failed${names('failed', false)}.` : '',
    recovered ? `${plural(recovered, 'call')} failed on the way${names('recovered')}.` : '',
    refused ? `The person refused ${plural(refused, 'call')}${names('refused')}.` : '',
    notRun
      ? `${plural(notRun, 'call')} never ran: wrong arguments, or a tool that does not exist.`
      : '',
    uncounted ? `Not counted here: ${uncounted} earlier that succeeded.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

const refusal = (error: TaskDispatcherError, message: string): TaskDispatcherResult => ({
  ok: false,
  error,
  message,
})
class Refused extends Error {
  readonly result: TaskDispatcherResult
  constructor(result: TaskDispatcherResult) {
    super(result.message)
    this.result = result
  }
}
/** What the chat's rules and mode say of a change made with a tool. */
const permitted =
  (undo: TaskDispatcherUndo, mode: ReturnType<TaskDispatcherUndo['mode']>) => (name: string) =>
    decideToolPermission({ name, readOnly: false, mode, rules: undo.rules }).permission
const invalid = (message: string): Refused => new Refused(refusal('invalid-arguments', message))

/** Make the tools of a model that manages the tasks of `board`: see `TaskDispatcher`. */
export const createTaskDispatcher = (options: TaskDispatcherOptions): TaskDispatcher => {
  const { board } = options
  const name = cleanActionText((options.agentName ?? '').replace(/"/g, "'"), NAME_CHARS)
  const maxTitle = whole(options.maxTitleChars, 120, 2, 'maxTitleChars')
  const maxInstructions = whole(options.maxInstructionsChars, 8000, 1, 'maxInstructionsChars')
  const maxMessage = whole(options.maxMessageChars, 2000, 1, 'maxMessageChars')
  const maxResult = whole(options.maxResultChars, 2000, 10, 'maxResultChars')
  const maxTasks = whole(options.maxTasks, 10, 1, 'maxTasks')
  const stopWaitMs = Math.min(whole(options.stopWaitMs, 5000, 0, 'stopWaitMs'), MAX_TIMER_MS)

  const { undo } = options
  if (undo && !board.keepsUndo) {
    throw new Error(
      'createTaskDispatcher: `undo` needs a board made with createTaskBoard({ undo })',
    )
  }
  const stoppedWords = undo ? `${STOPPED} ${CAN_UNDO}` : STOPPED
  const askUndo = undo ? createUndoAsk(undo) : undefined

  const idOf = 'The id of the task, as task_start or task_status gave it.'
  const tools: TaskDispatcherTool[] = [
    {
      name: 'task_start',
      description: options.openTasks
        ? `${TASK_START_DESCRIPTION} ${TASK_START_OPEN_DESCRIPTION}`
        : TASK_START_DESCRIPTION,
      parameters: object(
        {
          title: string('A few words the person knows the work by.'),
          instructions: string(
            'All the task needs to know: it does not hear the conversation.',
            maxInstructions,
          ),
          ...(options.openTasks
            ? { separate: { type: 'boolean', description: TASK_SEPARATE_DESCRIPTION } }
            : {}),
        },
        ['title', 'instructions'],
      ),
    },
    {
      name: 'task_status',
      description: TASK_STATUS_DESCRIPTION,
      parameters: object({ id: string(`${idOf} Leave it out for all tasks.`) }),
    },
    {
      name: 'task_steer',
      description: options.openTasks ? TASK_STEER_OPEN_DESCRIPTION : TASK_STEER_DESCRIPTION,
      parameters: object(
        { id: string(idOf), message: string('What the task is to take into account.', maxMessage) },
        ['id', 'message'],
      ),
    },
    {
      name: 'task_stop',
      description: TASK_STOP_DESCRIPTION,
      parameters: object({
        id: string(idOf),
        all: { type: 'boolean', description: 'true: stop every task.' },
      }),
    },
    {
      name: 'task_result',
      description: TASK_RESULT_DESCRIPTION,
      parameters: object({ id: string(idOf) }, ['id']),
    },
    ...(undo
      ? [
          {
            name: 'task_undo',
            description: TASK_UNDO_DESCRIPTION,
            parameters: object({ id: string(idOf) }, ['id']),
          },
        ]
      : []),
    ...(options.schedules
      ? [
          {
            name: SCHEDULE_SET_TOOL,
            description: SCHEDULE_SET_DESCRIPTION,
            parameters: SCHEDULE_SET_SCHEMA,
          },
          {
            name: SCHEDULE_LIST_TOOL,
            description: SCHEDULE_LIST_DESCRIPTION,
            parameters: SCHEDULE_LIST_SCHEMA,
          },
          {
            name: SCHEDULE_CANCEL_TOOL,
            description: SCHEDULE_CANCEL_DESCRIPTION,
            parameters: SCHEDULE_CANCEL_SCHEMA,
          },
        ]
      : []),
  ]

  // ── what the model reads ──

  const catalogNames = (): CatalogNames => {
    try {
      const catalog = options.tools()
      const labels = taskToolLabels(catalog)
      const labelled = (some: typeof catalog): Set<string> =>
        new Set(some.flatMap(({ name }) => labels.get(name) ?? []))
      const listed = labelled(catalog)
      const changing = labelled(catalog.filter((t) => t.readOnly !== true))
      return { listed, readOnly: new Set([...listed].filter((name) => !changing.has(name))) }
    } catch {
      // No catalogue: every call may have changed something.
      return { listed: new Set(), readOnly: new Set() }
    }
  }

  const reportOf = (info: TaskInfo): TaskReport => {
    const over = isOver(info.state)
    const calls = digestOf(board.actions(info.id), info.progress.dropped, catalogNames())
    const { changing, reads, other } = calls
    // Only of a task that is over: one that goes may still put right what failed.
    const trouble: TaskTrouble[] = over
      ? [
          ...(info.state === 'failed' ? (['failed'] as const) : []),
          ...(info.progress.failed ? (['failed-steps'] as const) : []),
          ...(changing.failed + other.failed ? (['failed-calls'] as const) : []),
          ...(reads.failed && !reads.succeeded && !calls.uncounted
            ? (['failed-lookups'] as const)
            : []),
          ...(changing.unanswered + other.unanswered ? (['unanswered-calls'] as const) : []),
          ...(info.undelivered ? (['undelivered'] as const) : []),
          ...(info.budgetExceeded ? (['budget'] as const) : []),
        ]
      : []
    const summary = [
      // The board counts steps, and a step may end well around a call that did not.
      info.state === 'done' && trouble.length ? 'Not everything worked.' : '',
      info.summary,
      wordsOf(calls, over),
    ]
      .filter(Boolean)
      .join(' ')
    const waits = (kind: string): number => info.pending.filter((p) => p.kind === kind).length
    return {
      id: info.id,
      title: `| ${cleanActionText(info.title, maxTitle)}`,
      state: info.state,
      summary: `| ${summary}`,
      pending: { approvals: waits('approval'), questions: waits('question') },
      ...(trouble.length ? { trouble } : {}),
      ...(info.undelivered ? { undelivered: info.undelivered } : {}),
      ...(info.budgetExceeded ? { budgetExceeded: true as const } : {}),
      calls,
    }
  }

  const listed = (reports: TaskReport[]): TaskDispatcherResult => ({
    ok: true,
    ...(reports.length ? { note: TASK_DISPATCHER_NOTE } : {}),
    tasks: reports.slice(0, maxTasks),
    ...(reports.length > maxTasks ? { omitted: reports.length - maxTasks } : {}),
  })

  // ── what the model asks ──

  const read = (name: string, args: unknown): Record<string, unknown> => {
    const { parameters } = tools.find((t) => t.name === name) as TaskDispatcherTool
    const { properties, required = [] } = parameters as {
      properties: Record<string, { type: string }>
      required?: string[]
    }
    const given = args ?? {}
    if (typeof given !== 'object' || Array.isArray(given)) {
      throw invalid('The arguments must be an object.')
    }
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(given)) {
      // Models send null for "none".
      if (value === null || value === undefined) continue
      if (!Object.hasOwn(properties, key)) {
        throw invalid(`${name} takes only: ${Object.keys(properties).join(', ')}.`)
      }
      const { type } = properties[key]
      if (typeof value !== type) throw invalid(`"${key}" must be a ${type}.`)
      out[key] = value
    }
    for (const key of required) {
      if (out[key] === undefined) throw invalid(`"${key}" is missing.`)
    }
    return out
  }

  const textOf = (value: unknown, key: string, max: number): string => {
    const text = cleanLines(value as string)
    if (!text) throw invalid(`"${key}" is empty.`)
    if (text.length > max) {
      throw new Refused(
        refusal('too-long', `"${key}" is too long: at most ${max} characters. Say it shorter.`),
      )
    }
    return text
  }

  const taskOf = (id: unknown): TaskInfo => {
    const key = (id as string).trim()
    const info = key && key.length <= ID_CHARS ? board.get(key) : undefined
    if (!info) throw new Refused(refusal('unknown-task', NO_SUCH_TASK))
    return info
  }

  const going = (): TaskInfo[] => board.list().filter((t) => !isOver(t.state))

  /** The tasks the host says must not be started again, as the model reads them. */
  const openNow = (): TaskDispatcherOpenReport[] =>
    (options.openTasks?.() ?? []).flatMap(({ id, state, asked }) => {
      const info = board.get(id)
      if (!info) return []
      const said = quote(asked ?? '', ASKED_CHARS).text
      return [
        {
          id: info.id,
          title: `| ${cleanActionText(info.title, maxTitle)}`,
          state: state ?? info.state,
          ...(said ? { asked: said } : {}),
        },
      ]
    })

  const start = (args: Record<string, unknown>): TaskDispatcherResult => {
    const title = cleanActionText(args.title, maxTitle)
    if (title === '?') throw invalid('"title" is empty.')
    const instructions = textOf(args.instructions, 'instructions', maxInstructions)
    // Asked for the rest of a task, or for it again: that one goes on, no second one begins.
    const open = args.separate === true ? [] : openNow()
    if (open.length) {
      return {
        ...refusal('open-tasks', TASK_OPEN_MESSAGE),
        note: TASK_DISPATCHER_NOTE,
        open: open.slice(0, maxTasks),
        ...(open.length > maxTasks ? { omitted: open.length - maxTasks } : {}),
      }
    }
    // What the board says of a task that ended at once: this answer says it, not an event too.
    const heard: TaskInfo[] = []
    let info!: TaskInfo
    startHeard = heard
    try {
      info = board.start(instructions, { ...options.runOptions?.(), title })
    } catch (err) {
      // The board's own refusal; anything else is the host's options, and not for the model.
      if (!(err instanceof Error && err.message.startsWith('too many tasks are waiting'))) {
        return refusal('not-started', NOT_STARTED)
      }
      const now = going()
      const running = now.filter((t) => t.startedAt !== undefined).length
      return { ...refusal('busy', TOO_MANY), running, waiting: now.length - running }
    } finally {
      startHeard = undefined
      for (const t of heard) {
        // Undefined when the board refused.
        if (t.id === (info as TaskInfo | undefined)?.id) told.add(t.id)
        else hear(t)
      }
    }
    if (isOver(info.state)) {
      return info.budgetExceeded
        ? refusal('budget', NO_BUDGET)
        : refusal('not-started', NOT_STARTED)
    }
    return { ok: true, id: info.id, state: info.state }
  }

  const status = (args: Record<string, unknown>): TaskDispatcherResult => {
    if (args.id !== undefined) {
      return { ok: true, note: TASK_DISPATCHER_NOTE, task: reportOf(taskOf(args.id)) }
    }
    const over = board.list().filter((t) => isOver(t.state))
    over.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
    return listed([...going(), ...over].map(reportOf))
  }

  const steer = (args: Record<string, unknown>): TaskDispatcherResult => {
    const message = textOf(args.message, 'message', maxMessage)
    const { id, state } = taskOf(args.id)
    if (!board.send(id, message)) return { ...refusal('not-running', NOT_GOING), state }
    return { ok: true, state, message: state === 'queued' ? STEERED_QUEUED : STEERED }
  }

  // The tasks `task_stop` is ending, and in how many calls, for the events.
  const asked = new Map<string, number>()

  /** Stop these and say how each ended - or still goes, when it takes longer than `stopWaitMs`. */
  const stopAndWait = async (ids: string[], signal?: AbortSignal): Promise<TaskReport[]> => {
    // Read at the end itself: a board that keeps few finished tasks may drop it right after.
    const ended = new Map<string, TaskReport>()
    const unsubscribe = board.subscribe((t) => {
      if (ids.includes(t.id) && isOver(t.state)) ended.set(t.id, reportOf(t))
    })
    try {
      for (const id of ids) {
        asked.set(id, (asked.get(id) ?? 0) + 1)
        board.stop(id)
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, stopWaitMs)
        const finish = (): void => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', finish)
          resolve()
        }
        signal?.addEventListener('abort', finish, { once: true })
        void Promise.all(ids.map((id) => board.wait(id))).then(finish)
      })
      return ids.flatMap((id) => {
        const info = board.get(id)
        return ended.get(id) ?? (info ? reportOf(info) : [])
      })
    } finally {
      unsubscribe()
      // One that ends after this answer was not told of in it.
      for (const id of ids) {
        const calls = (asked.get(id) ?? 1) - 1
        if (calls) asked.set(id, calls)
        else asked.delete(id)
      }
    }
  }

  const stop = async (
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<TaskDispatcherResult> => {
    if ((args.id === undefined) === (args.all !== true)) throw invalid(WHICH_TASK)
    if (args.id !== undefined) {
      const { id } = taskOf(args.id)
      const [task] = await stopAndWait([id], signal)
      const message =
        task.state === 'stopped'
          ? stoppedWords
          : task.state === 'failed'
            ? FAILED_FIRST
            : isOver(task.state)
              ? STOPPED_LATE
              : STOPPING
      return { ok: true, note: TASK_DISPATCHER_NOTE, message, task }
    }
    // Those that began first: the others have done nothing.
    const now = going()
    const begun = now.filter((t) => t.startedAt !== undefined)
    const ids = [...begun, ...now.filter((t) => t.startedAt === undefined)].map((t) => t.id)
    if (!ids.length) return { ...listed([]), message: NOTHING_GOING }
    const reports = await stopAndWait(ids, signal)
    const stopped = reports.filter((t) => t.state === 'stopped').length
    const goes = reports.filter((t) => !isOver(t.state)).length
    const failed = reports.filter((t) => t.state === 'failed').length
    const late = reports.length - stopped - goes - failed
    const message =
      stopped === reports.length
        ? stoppedWords
        : [
            stopped ? `${stopped} stopped.` : '',
            failed ? `${failed} failed first.` : '',
            late ? `${late} ended by ${late === 1 ? 'itself' : 'themselves'} first.` : '',
            goes
              ? `${goes} told to stop, but not ended yet: more may still turn out to be done, check with task_status.`
              : '',
            'What was already done is not undone.',
            undo ? CAN_UNDO : '',
          ]
            .filter(Boolean)
            .join(' ')
    return { ...listed(reports), message }
  }

  const takeBack = async (
    args: Record<string, unknown>,
    undo: TaskDispatcherUndo,
    signal?: AbortSignal,
  ): Promise<TaskDispatcherResult> => {
    const { id, title } = taskOf(args.id)
    const permission = (names: readonly string[], items?: TaskUndoPlan['items']) =>
      undoPermission(names, permitted(undo, undo.mode()), items)
    // Refused by the mode or a rule: the task is not even stopped.
    if (permission(['task_undo']) === 'deny') return refusal('not-allowed', UNDO_NOT_ALLOWED)
    // What else the words could mean: the other tasks that changed something, newest first - also
    // one with nothing that can be put back, or "undo that" meant for it would take an older one.
    const changedSomething = (other: string): boolean => {
      const p = board.undoable(other)
      return !!p && [p.items, p.partly, p.irreversible, p.lost].some((list) => list.length > 0)
    }
    const others = board
      .list()
      .filter((t) => t.id !== id && changedSomething(t.id))
      .reverse()
      .map((t) => t.title)
    if (!(await askUndo?.(id, title, others, signal))) {
      return signal?.aborted ? refusal('cancelled', CANCELLED) : refusal('not-asked', NOT_ASKED)
    }
    if (signal?.aborted) return refusal('cancelled', CANCELLED)
    // A refusal after this says that the task was stopped for the undo.
    let stopped = ''
    if (!isOver(taskOf(id).state)) {
      const [task] = await stopAndWait([id], signal)
      if (!isOver(task.state)) {
        return { ...refusal('not-finished', UNDO_LATER), note: TASK_DISPATCHER_NOTE, task }
      }
      stopped = ` ${UNDO_STOPPED}`
    }
    // What putting a thing back takes may be refused where making the change was not.
    const denies = (tool: string): boolean => permitted(undo, undo.mode())(tool) === 'deny'
    const plan = board.undoable(id, denies)
    if (!plan) return refusal('unknown-task', NO_SUCH_TASK + stopped)
    const back = [...plan.items, ...plan.partly]
    if (!back.length && plan.denied.length) {
      return refusal('not-allowed', UNDO_NOT_ALLOWED + stopped)
    }
    // With nothing to put back nobody is asked: the answer only says what there was.
    if (back.length) {
      const needs = permission(['task_undo', ...plan.tools], back)
      const allowed =
        needs === 'allow' ||
        (needs === 'ask' && (await personAllowsUndo(undo, { id, title, plan }, signal)))
      if (!allowed) return refusal('not-allowed', UNDO_NOT_ALLOWED + stopped)
    }
    if (signal?.aborted) return refusal('cancelled', UNDO_TAKEN_BACK + stopped)
    // Only what was asked about: a tool still writing while the card was open is left for later.
    const report = await board.undo(id, plan, denies)
    if (!report) return refusal('unknown-task', NO_SUCH_TASK + stopped)
    return {
      ok: true,
      note: TASK_DISPATCHER_NOTE,
      message: renderTaskUndo(report),
      undo: undoAnswerOf(report),
    }
  }

  const result = (args: Record<string, unknown>): TaskDispatcherResult => {
    const info = taskOf(args.id)
    const outcome = board.outcome(info.id)
    const task = reportOf(info)
    if (!outcome) {
      return { ...refusal('not-finished', GOING_ON), note: TASK_DISPATCHER_NOTE, task }
    }
    const text = outcome.result?.text
    const answer = quote(typeof text === 'string' ? text : '', maxResult)
    // A stopped run throws here: that is no failure to report. A parked one is a stop with a reason.
    const stopped = info.state === 'stopped' && !outcome.result?.parked
    const failure = quote(stopped ? '' : (outcome.error ?? ''), Math.min(FAILURE_CHARS, maxResult))
    return {
      ok: true,
      note: TASK_DISPATCHER_NOTE,
      task,
      ...(answer.text
        ? { result: answer.text, truncated: answer.truncated }
        : { message: NO_TEXT }),
      ...(failure.text ? { failure: failure.text } : {}),
    }
  }

  // The turn in which the model last read what a task wrote.
  let resultRead: string | number | undefined

  const schedule = async (
    { schedules, caller, approve }: TaskDispatcherSchedules,
    tool: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<TaskDispatcherResult> => {
    const { turn, ...given } = caller()
    const by = {
      ...given,
      foreign: given.foreign === true || resultRead === turn,
      // The model keeps a task's answer in front of it in the turns after.
      earlier: given.earlier === true || resultRead !== undefined,
    }
    const asked = await schedules.prepare(tool, args, by)
    if ('answer' in asked) return asked.answer
    let approved: string | undefined
    if (tool !== SCHEDULE_LIST_TOOL) {
      const yes = await approve({ tool, summary: asked.summary ?? '', required: asked.ask })
      if (yes !== true && yes !== 'person') return refusal('refused', NOT_ALLOWED)
      if (yes === 'person') approved = asked.shown
    }
    if (signal?.aborted) return refusal('cancelled', CANCELLED)
    return schedules.call(tool, args, approved !== undefined ? { ...by, approved } : by)
  }

  // ── what the host hears ──

  const listeners = new Set<(event: TaskDispatcherEvent) => void>()
  // The finished tasks that were told of (a run may still emit after its end), and the requests
  // each task waits with: `kind:id`, as often as it is there.
  const told = new Set<string>()
  const waiting = new Map<string, string[]>()
  let unsubscribe: (() => void) | undefined
  // Set while `task_start` asks the board: tasks that ended meanwhile wait here.
  let startHeard: TaskInfo[] | undefined

  const requestsOf = (info: TaskInfo): string[] => info.pending.map((p) => `${p.kind}:${p.id}`)
  const tell = (event: Omit<TaskDispatcherEvent, 'id' | 'task' | 'note'>, info: TaskInfo): void => {
    const whole = { ...event, id: info.id, task: reportOf(info), note: TASK_DISPATCHER_NOTE }
    for (const listener of [...listeners]) {
      // One before it may have ended this one.
      if (!listeners.has(listener)) continue
      try {
        listener(whole)
      } catch {
        /* a bad listener must not break the others */
      }
    }
  }
  const hear = (info: TaskInfo): void => {
    const { id, state } = info
    if (told.has(id)) return
    if (state === 'done' || state === 'failed' || state === 'stopped') {
      if (startHeard) return void startHeard.push(info)
      told.add(id)
      waiting.delete(id)
      const byModel = asked.has(id) && state === 'stopped'
      const reason = state === 'done' ? 'finished' : state
      return tell({ reason, ...(byModel ? { asked: true as const } : {}) }, info)
    }
    const before = [...(waiting.get(id) ?? [])]
    waiting.set(id, requestsOf(info))
    for (const { kind, id: request, tool } of info.pending) {
      const at = before.indexOf(`${kind}:${request}`)
      if (at >= 0) before.splice(at, 1)
      else
        tell(
          {
            reason: kind === 'approval' ? 'needs-approval' : 'needs-answer',
            ...(tool ? { tool } : {}),
          },
          info,
        )
    }
  }

  return {
    prompt: [
      ...(name === '?' ? [] : [TASK_DISPATCHER_NAME.replace('{name}', () => name)]),
      TASK_DISPATCHER_PROMPT,
      ...(options.openTasks ? [TASK_OPEN_PROMPT] : []),
      ...(options.schedules ? [SCHEDULE_PROMPT] : []),
      ...(undo ? [TASK_UNDO_PROMPT] : []),
    ].join('\n'),
    tools,
    async execute(name, args, given) {
      const signal = given?.signal
      if (!tools.some((t) => t.name === name)) {
        return refusal(
          'unknown-tool',
          `There is no such tool. There are: ${tools.map((t) => t.name).join(', ')}.`,
        )
      }
      if (signal?.aborted) return refusal('cancelled', CANCELLED)
      try {
        if (options.schedules && SCHEDULE_TOOLS.includes(name)) {
          return await schedule(options.schedules, name, args, signal)
        }
        const input = read(name, args)
        switch (name) {
          case 'task_start':
            return start(input)
          case 'task_status':
            return status(input)
          case 'task_steer':
            return steer(input)
          case 'task_stop':
            return await stop(input, signal)
          case 'task_undo':
            return await takeBack(input, undo as TaskDispatcherUndo, signal)
          default:
            // What a task wrote may quote anybody.
            resultRead = options.schedules?.caller().turn
            return result(input)
        }
      } catch (err) {
        return err instanceof Refused ? err.result : refusal('failed', UNEXPECTED)
      }
    },
    subscribe(listener) {
      // One subscription per call, also for a function given twice.
      const own = (event: TaskDispatcherEvent): void => listener(event)
      if (!listeners.size) {
        // From now on: what is over or waits already is no change.
        told.clear()
        waiting.clear()
        for (const info of board.list()) {
          if (isOver(info.state)) told.add(info.id)
          else waiting.set(info.id, requestsOf(info))
        }
        unsubscribe = board.subscribe(hear)
      }
      listeners.add(own)
      return () => {
        if (listeners.delete(own) && !listeners.size) unsubscribe?.()
      }
    },
  }
}
