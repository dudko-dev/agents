import {
  dueTimes,
  isTimeZone,
  localTime,
  nextDue,
  type ScheduleWhen,
} from './schedule-time-shared.js'
import {
  cleanScheduleText,
  describeSchedule,
  makeSchedule,
  namesNewTarget,
  readArguments,
  readScheduleCard,
  readScheduleRecord,
  SCHEDULE_CANCEL_TOOL,
  SCHEDULE_DEFAULT_LIFE_MS,
  SCHEDULE_LIST_TOOL,
  SCHEDULE_MIN_STEP_MS,
  SCHEDULE_NOTE,
  SCHEDULE_SET_TOOL,
  SCHEDULE_TOOLS,
  scheduleGoal,
  ScheduleRefused,
  scheduleStamp,
  scheduleTitle,
  viewSchedule,
  type ScheduleCard,
  type ScheduleOutcome,
  type ScheduleRecord,
  type ScheduleSetting,
  type ScheduleToolResult,
} from './schedules-shared.js'

/**
 * Schedules: what the person asked for later, again, or when a task is over. They work while the
 * app is open; there is no server and no push behind them.
 *
 * A SECURITY BOUNDARY - a schedule acts with nobody watching:
 *
 *  - only a turn the person's own words began may set, change or cancel one (`ScheduleCaller.words`);
 *    once text of others has reached the model in that turn, the person is asked, in every mode;
 *  - a run gets no more than was granted AND the chat has at that moment (`toolGrant`), and a budget;
 *  - one page or process owns a record and carries it out, and each time it comes due is claimed in
 *    the store before anything is done: never twice, not even after a crash;
 *  - what came due while nobody was there is not made up for: the person decides.
 *
 * This file is a COPY in `@dudko.dev/agent` (`src/schedules.ts`) and `@dudko.dev/agent-web`
 * (`src/agent/schedules.ts`), the same but for the paths of its imports: change both. The Node
 * package's `tests/schedules-shared.test.ts` compares them, `tests/schedules.test.ts` tests it.
 */

/** Where the records are kept. Two pages or processes may share one: `update` must be atomic. */
export interface ScheduleStore {
  /** Every record, as it was given. */
  list(): Promise<unknown[]>
  /**
   * Read the record `id`, hand it to `change` and keep what that returns, as ONE step no other
   * `update` of this record comes between (one read-write transaction of a database). `undefined`
   * means "none", both ways: returned, the record is deleted. `change` is synchronous and may be
   * called again when the step is tried again.
   */
  update(id: string, change: (record: unknown) => ScheduleRecord | undefined): Promise<void>
}

/** The host's clock. */
export interface ScheduleClock {
  now(): number
  /** Call `run` after `ms`; returns what takes it back. */
  setTimer(run: () => void, ms: number): () => void
  /** The person's time zone now ("Europe/Belgrade"). */
  timeZone(): string
}

/** What the schedules see of a background task. */
export interface ScheduleTask {
  id: string
  title: string
  state: string
  finishedAt?: number
  usage: { totalTokens: number }
  summary: string
  pending: readonly { kind: string; id: string }[]
  budgetExceeded?: object
}

/** What the schedules need of a task board (`createTaskBoard`'s answer is one). */
export interface ScheduleBoard {
  start(
    goal: string,
    options: {
      title: string
      toolGrant: string[]
      toolGrantApproved: boolean
      limits: { maxTotalTokens: number }
    },
  ): ScheduleTask
  list(): ScheduleTask[]
  get(id: string): ScheduleTask | undefined
  stop(id: string): boolean
  wait(id: string): Promise<ScheduleTask | undefined>
  subscribe(listener: (task: ScheduleTask) => void): () => void
}

export interface SchedulesOptions {
  /** The board whose tasks a report tells of and a run becomes one of; a function: per chat. */
  board: ScheduleBoard | ((chat: string) => ScheduleBoard | undefined)
  /** The tools that chat has NOW: `() => agent.listTools()`. A run gets no other. */
  tools: (chat: string) => readonly { name: string; readOnly?: boolean }[]
  /** More run options for a run of that schedule (its session; the consent mode where the core has one). */
  runOptions?: (schedule: ScheduleRecord) => object
  /** Whether the chat is still there; asked before anything is done for it. Default: it is. */
  chatExists?: (chat: string) => boolean | Promise<boolean>
  /** Where the records are kept. Default: in memory, gone with the page. */
  store?: ScheduleStore
  clock?: Partial<ScheduleClock>
  /** Active schedules at once, of all chats (default 10). */
  maxActive?: number
  /** The shortest step of a repeating one (ms, default and least 60 000). */
  minStepMs?: number
  /** How long a repeating one without an end lives (ms, default 24 hours). */
  lifeMs?: number
  /** Tokens a run may spend, and all runs of one schedule: its end is a pause. */
  tokens?: { perRun?: number; total?: number }
  /**
   * How late a time may still be carried out (ms, default 180 000); later it was missed. More than
   * `leaseMs`, so that another page can take over in time.
   */
  graceMs?: number
  /** How long a page keeps a schedule without renewing it (ms, default 150 000, 90 000 or more). */
  leaseMs?: number
  /** The store, or a handler of the host, failed. */
  onError?: (error: unknown) => void
}

/** How the chat's tasks are, without asking a model: those going, and those over since the last one. */
export interface ScheduleReport {
  tasks: { id: string; title: string; state: string; summary: string }[]
  /** The same in words, a line per task. */
  text: string
}

export type ScheduleEndReason =
  /** It fired for the last time. */
  | 'done'
  /** Its end came: the time, or its tasks are over. */
  | 'over'
  | 'cancelled'
  | 'chat-gone'
  /** The tasks it was about went with the page that ran them. */
  | 'tasks-gone'
  /** The app was closed in the middle of its last run: how far that came is not known. */
  | 'interrupted'

/** What happens to a schedule, for the host's screen and voice. `schedule` is the record after it. */
export type ScheduleEvent = { at: number; schedule: ScheduleRecord } & (
  | { type: 'schedule.created'; changed?: true }
  | {
      type: 'schedule.fired'
      /** `run`: the task on the board. */
      task?: string
      /** `report`. */
      report?: ScheduleReport
      /** Granted, but the chat does not have them now: it runs without them. */
      unavailable?: string[]
      /** The person had a missed one carried out. */
      madeUp?: true
    }
  | { type: 'schedule.skipped'; reason: 'still-running' | 'busy' | 'late'; count: number }
  | { type: 'schedule.missed'; count: number }
  | { type: 'schedule.paused'; reason: 'budget' | 'person' }
  | { type: 'schedule.ended'; reason: ScheduleEndReason }
)

/** Who calls a tool, and in what turn. */
export interface ScheduleCaller {
  /** The chat the call is made in. */
  chat: string
  /**
   * What the PERSON said that began this turn, word for word. Without it nothing can be set,
   * changed or cancelled: a turn begun by a page, a file, a task or a schedule has none.
   */
  words?: string
  /** Text the person did not write has reached the model in this turn. */
  foreign?: boolean
  /** The model has earlier turns of the chat in front of it: what they hold is not this turn's. */
  earlier?: boolean
  /** The person read the card of THIS call and said yes: the `shown` that `prepare` gave. */
  approved?: string
}

/** A call that was checked: what it would do, and whether the person must be asked. */
export type SchedulePrepared =
  | { answer: ScheduleToolResult }
  | {
      /** Ask the person, even where the chat asks nothing. */
      ask: boolean
      /** What the person reads on the card. */
      summary?: string
      /** Stands for that card: give it back as `ScheduleCaller.approved` after their yes. */
      shown?: string
    }

export interface Schedules {
  /** Check a call without doing anything: what its card says, or why it is refused. */
  prepare(name: string, args: unknown, caller: ScheduleCaller): Promise<SchedulePrepared>
  /** Carry out a call, once the chat's consent rules allowed it. Never rejects. */
  call(name: string, args: unknown, caller: ScheduleCaller): Promise<ScheduleToolResult>
  list(chat?: string): Promise<ScheduleRecord[]>
  /** End it, also in the middle of a run. `false`: there is none with this id. */
  cancel(id: string): Promise<boolean>
  /** Hold it, and stop its run, until `resume`. */
  pause(id: string): Promise<boolean>
  /** Go on; what it may spend starts anew. `false`: it is not paused, or too many are active. */
  resume(id: string): Promise<boolean>
  /** Stop the run going now; the schedule goes on. */
  stop(id: string): Promise<boolean>
  /** The person decided about what was missed: carry it out once now, or not at all. */
  settleMissed(id: string, how: 'run' | 'skip'): Promise<boolean>
  /** The chat was deleted: so are its schedules. */
  removeChat(chat: string): Promise<void>
  /** Look at the store again: another page changed it, or the page is back from sleep. */
  refresh(): Promise<void>
  subscribe(listener: (event: ScheduleEvent) => void): () => void
  /** Stop its runs, hand its schedules over to another page, do nothing more. */
  dispose(): Promise<void>
}

export const SCHEDULE_MAX_ACTIVE = 10
export const SCHEDULE_TOKENS_PER_RUN = 100_000
export const SCHEDULE_TOKENS_TOTAL = 1_000_000
export const SCHEDULE_GRACE_MS = 180_000
export const SCHEDULE_LEASE_MS = 150_000
/** The store is looked at this often: another page may have changed it. */
const LOOK_MS = 30_000
/** Looks in a row without a pause; what is due needs one or two for each schedule. */
const HASTY_LOOKS = 100
const REPORT_TASKS = 10

const NOT_ASKED =
  'Nothing was done: only the person can ask for this, in their own words, and this turn was not begun by them.'
const NONE = 'There is no schedule with this id in this chat. schedule_list shows them.'
const SET =
  'Set. Tell the person now, in their language: what will happen and when, until when, and everything it may do without asking them.'

const SET_PAUSED =
  'Changed. It is paused and stays so: nothing of it happens until it is resumed in the app. Tell the person.'
const TIME_PASSED =
  'The time on the card passed while the person was deciding. Nothing was set: ask them again.'
const CHANGED_MEANWHILE =
  'It changed while the person was deciding, so nothing was done. schedule_list shows it as it is now; ask again if it is still wanted.'
const ELSEWHERE =
  'Another window of this app looks after it and has the tasks it is about: decide it there. Nothing was done.'

/** A store in memory: for one page, and gone with it. */
export const createMemoryScheduleStore = (): ScheduleStore => {
  const records = new Map<string, string>()
  return {
    list: async () => [...records.values()].map((text) => JSON.parse(text) as unknown),
    update: async (id, change) => {
      const text = records.get(id)
      const next = change(text === undefined ? undefined : JSON.parse(text))
      if (next) records.set(id, JSON.stringify(next))
      else records.delete(id)
    },
  }
}

const systemClock: ScheduleClock = {
  now: () => Date.now(),
  setTimer: (run, ms) => {
    const timer = setTimeout(run, ms)
    // A schedule keeps no Node process alive.
    ;(timer as { unref?: () => void }).unref?.()
    return () => clearTimeout(timer)
  },
  timeZone: () => new Intl.DateTimeFormat().resolvedOptions().timeZone,
}

const whole = (value: number | undefined, fallback: number, least: number, name: string) => {
  const n = value ?? fallback
  if (!Number.isSafeInteger(n) || n < least) {
    throw new Error(`createSchedules: ${name} must be a whole number, ${least} or more, got: ${n}`)
  }
  return n
}

let seq = 0
const newId = (prefix: string): string =>
  `${prefix}-${
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${(seq += 1)}-${Math.random().toString(36).slice(2, 12)}`
  }`

const isOver = (task: ScheduleTask | undefined): boolean =>
  !task || task.state === 'done' || task.state === 'failed' || task.state === 'stopped'
const isTimed = (when: ScheduleWhen): boolean => when.kind !== 'finished' && when.kind !== 'waiting'

export const createSchedules = (options: SchedulesOptions): Schedules => {
  const store = options.store ?? createMemoryScheduleStore()
  const clock: ScheduleClock = { ...systemClock, ...options.clock }
  const maxActive = whole(options.maxActive, SCHEDULE_MAX_ACTIVE, 1, 'maxActive')
  const minStepMs = whole(
    options.minStepMs,
    SCHEDULE_MIN_STEP_MS,
    SCHEDULE_MIN_STEP_MS,
    'minStepMs',
  )
  const lifeMs = whole(options.lifeMs, SCHEDULE_DEFAULT_LIFE_MS, SCHEDULE_MIN_STEP_MS, 'lifeMs')
  const leaseMs = whole(options.leaseMs, SCHEDULE_LEASE_MS, 3 * LOOK_MS, 'leaseMs')
  const graceMs = whole(options.graceMs, SCHEDULE_GRACE_MS, leaseMs, 'graceMs')
  const tokens = {
    perRun: whole(options.tokens?.perRun, SCHEDULE_TOKENS_PER_RUN, 1, 'tokens.perRun'),
    total: whole(options.tokens?.total, SCHEDULE_TOKENS_TOTAL, 1, 'tokens.total'),
  }

  const me = newId('owner')
  const listeners = new Set<(event: ScheduleEvent) => void>()
  const boards = new Map<ScheduleBoard, () => void>()
  /** The runs of this page, by schedule. */
  const running = new Map<string, { board: ScheduleBoard; task: string }>()
  /** Told to end or to hold here: nothing of them starts, whatever the store still says. */
  const halted = new Set<string>()
  /** Of those, the ones the store did not take: a later change by the person lifts the hold. */
  const unsaved = new Set<string>()
  /** Runs being started right now, and those of them that `stop` was called for. */
  const starting = new Set<string>()
  const stopping = new Set<string>()
  /** Since when the tasks wait for the person, by schedule, and whether that was told. */
  const waits = new Map<string, Map<string, { since: number; told: boolean }>>()
  /** Tasks that were on a board here: gone from it, they are over, not lost with another page. */
  const known = new Set<string>()
  // Records another page left, about tasks this one lacks: since when this one saw them so.
  const orphaned = new Map<string, { since: number; at: number }>()
  let disposed = false
  let cancelTimer: (() => void) | undefined

  const failed = (error: unknown): void => {
    try {
      options.onError?.(error)
    } catch {
      /* a bad handler must not break the schedules */
    }
  }
  type Detail = ScheduleEvent extends infer E
    ? E extends ScheduleEvent
      ? Omit<E, 'at' | 'schedule'>
      : never
    : never
  const emit = (schedule: ScheduleRecord, detail: Detail): void => {
    for (const listener of [...listeners]) {
      try {
        listener({
          ...detail,
          at: clock.now(),
          schedule: structuredClone(schedule),
        } as ScheduleEvent)
      } catch (err) {
        failed(err)
      }
    }
  }
  const zoneNow = (): string => {
    const zone = clock.timeZone()
    return isTimeZone(zone) ? zone : 'UTC'
  }
  const catalog = (chat: string): Map<string, boolean> =>
    new Map(options.tools(chat).map((t) => [t.name, t.readOnly === true]))

  const boardOf = (chat: string): ScheduleBoard | undefined => {
    const board = typeof options.board === 'function' ? options.board(chat) : options.board
    if (board && !boards.has(board) && !disposed) {
      // Every token of a run is a change of its task: only what a schedule can wait for counts.
      const seen = new Map<string, string>()
      const heard = (task: ScheduleTask): void => {
        const now = `${task.state} ${task.pending.map((p) => p.id).join(' ')}`
        if (seen.get(task.id) === now) return
        if (isOver(task)) seen.delete(task.id)
        else seen.set(task.id, now)
        wake()
      }
      boards.set(board, board.subscribe(heard))
    }
    return board
  }

  // One thing at a time: a call, a look at the store, the end of a run.
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = queue.then(work)
    queue = done.catch(() => {})
    return done
  }

  /** `change` the record in one step of the store; what it is then, undefined when it is gone. */
  const update = async (
    id: string,
    change: (record: ScheduleRecord) => ScheduleRecord | undefined,
  ): Promise<ScheduleRecord | undefined> => {
    let after: ScheduleRecord | undefined
    await store.update(id, (stored) => {
      const record = readScheduleRecord(stored)
      after = record && change(record)
      // What is not of this shape is not touched.
      return record ? after : (stored as ScheduleRecord | undefined)
    })
    return after
  }
  /** The same, for the page that owns it; undefined when that is not this one (any more). */
  const mine = async (
    id: string,
    change: (record: ScheduleRecord) => ScheduleRecord | undefined,
  ): Promise<ScheduleRecord | undefined> => {
    let own = false
    const after = await update(id, (r) => {
      own = r.owner?.by === me
      return own ? change(r) : r
    })
    return own ? after : undefined
  }
  const records = async (): Promise<ScheduleRecord[]> =>
    (await store.list()).flatMap((value) => readScheduleRecord(value) ?? [])
  const find = async (id: string): Promise<ScheduleRecord | undefined> =>
    (await records()).find((r) => r.id === id)
  const lease = () => ({ by: me, until: clock.now() + leaseMs })

  const stopRun = (id: string): boolean => {
    const run = running.get(id)
    return run ? run.board.stop(run.task) : false
  }
  /** Out of the store, and told of, once. */
  const end = async (id: string, reason: ScheduleEndReason): Promise<boolean> => {
    let gone: ScheduleRecord | undefined
    await update(id, (r) => {
      gone = r
      return undefined
    })
    waits.delete(id)
    if (gone) emit(gone, { type: 'schedule.ended', reason })
    return gone !== undefined
  }

  // ── a firing ──

  const reportOf = (record: ScheduleRecord): ScheduleReport => {
    const since = record.last?.at ?? record.createdAt
    const tasks = (boardOf(record.chat)?.list() ?? [])
      .filter((t) => !isOver(t) || (t.finishedAt ?? 0) >= since)
      .slice(-REPORT_TASKS)
      .map(({ id, title, state, summary }) => ({ id, title, state, summary }))
    return {
      tasks,
      text: tasks.length
        ? tasks.map((t) => `${scheduleTitle(t.title)}: ${t.summary}`).join('\n')
        : 'No background task is going.',
    }
  }

  const withoutNext = ({ nextAt: _, ...rest }: ScheduleRecord): ScheduleRecord => rest
  /** The tasks a record is about. */
  const tasksOf = (r: ScheduleRecord): string[] => [
    ...(r.when.kind === 'finished' || r.when.kind === 'waiting' ? r.when.tasks : []),
    ...(r.end.tasks ?? []),
  ]
  // A board forgets a finished task: what was seen here stays this page's.
  const hasTask = (r: ScheduleRecord, t: string): boolean =>
    boardOf(r.chat)?.get(t) !== undefined || known.has(t)
  /** Tasks live in the page that started them: one that lacks them cannot judge the record. */
  const tasksHere = (r: ScheduleRecord): boolean => tasksOf(r).every((t) => hasTask(r, t))
  /** "Waiting" that names no task: about whatever waits in the page that has it. */
  const unnamed = (r: ScheduleRecord): boolean =>
    r.when.kind === 'waiting' && tasksOf(r).length === 0
  /** About tasks of which this page has none. */
  const aboutOthers = (r: ScheduleRecord): boolean => {
    const about = tasksOf(r)
    return unnamed(r) || (about.length > 0 && !about.some((t) => hasTask(r, t)))
  }
  const livesElsewhere = (r: ScheduleRecord): boolean =>
    r.owner !== undefined && r.owner.by !== me && r.owner.until > clock.now()
  /** Whether this page may take it over from whoever has it: never from under a run. */
  const mayTake = (r: ScheduleRecord): boolean =>
    !livesElsewhere(r) || (!r.running && !unnamed(r) && tasksHere(r))
  /** Its next time after `now`, if it has one within its end. */
  const moved = (record: ScheduleRecord, now: number): ScheduleRecord => {
    const next = nextDue(record.when, now)
    const over = next === undefined || (record.end.at !== undefined && next > record.end.at)
    return over ? withoutNext(record) : { ...record, nextAt: next }
  }
  const firedOut = (r: ScheduleRecord): boolean =>
    r.end.times !== undefined && r.fired >= r.end.times
  /** Whether it would fire again after what it has fired. */
  const comesAgain = (r: ScheduleRecord): boolean =>
    !firedOut(r) &&
    (r.when.kind === 'finished'
      ? r.fired === 0
      : r.when.kind === 'waiting' || r.nextAt !== undefined)
  /** Nothing is to come any more. */
  const isDone = (r: ScheduleRecord): boolean =>
    r.state === 'active' && !r.running && !r.missed && !comesAgain(r)
  /** A change cannot take back a firing that is going and was the only one. */
  const changeable = (before: ScheduleRecord, after: ScheduleRecord): void => {
    if (before.running && !comesAgain(after)) {
      throw new ScheduleRefused(
        'refused',
        'It is running now and does not come again: let it finish, or cancel it and set a new one. Nothing was changed.',
      )
    }
  }

  /**
   * Carry `record` out once. The claim is in the store before anything is done, so that no other
   * page does the same; `claim` says no when it is not to be made (any more). Whether it was made.
   */
  const fire = async (
    record: ScheduleRecord,
    claim: (r: ScheduleRecord) => ScheduleRecord | undefined,
    madeUp = false,
  ): Promise<'done' | 'busy' | false> => {
    starting.add(record.id)
    try {
      return await carryOut(record, claim, madeUp)
    } finally {
      starting.delete(record.id)
      stopping.delete(record.id)
    }
  }
  const carryOut = async (
    record: ScheduleRecord,
    claim: (r: ScheduleRecord) => ScheduleRecord | undefined,
    madeUp: boolean,
  ): Promise<'done' | 'busy' | false> => {
    const now = clock.now()
    let claimed: ScheduleRecord | undefined
    let before = record
    await mine(record.id, (r) => {
      before = r
      const next = r.state === 'active' && !r.running ? claim(r) : undefined
      claimed = next && {
        ...next,
        fired: r.fired + 1,
        // What it does is what it says NOW, not when it was read.
        ...(next.action === 'run'
          ? { running: { at: now, tokens: 0 } }
          : { last: { at: now, outcome: 'reported' as const } }),
      }
      return claimed ?? r
    })
    if (!claimed) return false
    // Cancelled or paused while the claim was written: nothing begins, and it is as it was.
    if (halted.has(record.id) || disposed) {
      await mine(record.id, () => before)
      return false
    }
    if (claimed.action !== 'run') {
      const report = reportOf(claimed)
      emit(claimed, {
        type: 'schedule.fired',
        report,
        ...(madeUp ? { madeUp: true as const } : {}),
      })
      return 'done'
    }
    // `stop` was called while this was being claimed: it does not start.
    if (stopping.delete(record.id)) {
      await settle(record.id, undefined)
      return 'done'
    }
    const board = boardOf(record.chat)
    let task: ScheduleTask | undefined
    let unavailable: string[] = []
    try {
      // The host's answer: a throw here is a run that did not start, never one that is over.
      const has = catalog(record.chat)
      const grant = claimed.tools.filter((t) => has.has(t))
      unavailable = claimed.tools.filter((t) => !has.has(t))
      // The card called it only reading and it can write now: the yes is not to that.
      const grown = (claimed.reads ?? []).some((t) => has.get(t) === false)
      task = board?.start(scheduleGoal(claimed), {
        ...options.runOptions?.(structuredClone(claimed)),
        title: claimed.title,
        toolGrant: grant,
        toolGrantApproved: claimed.approved === true && !grown,
        limits: {
          maxTotalTokens: Math.min(
            claimed.tokens.perRun,
            claimed.tokens.total - claimed.tokens.spent,
          ),
        },
      })
    } catch (err) {
      failed(err)
    }
    if (!board || !task) {
      // What the person asked to have made up for is still waiting.
      if (madeUp) {
        await mine(record.id, () => before)
        return 'busy'
      }
      // The board takes no more now. A single one is not lost: the person decides.
      const after = await mine(record.id, ({ running: _, ...r }) =>
        isTimed(r.when) && r.nextAt !== undefined
          ? { ...r, fired: r.fired - 1 }
          : { ...r, missed: { count: 1, first: now, last: now } },
      )
      if (after) emit(after, { type: 'schedule.skipped', reason: 'busy', count: 1 })
      if (after?.missed) emit(after, { type: 'schedule.missed', count: 1 })
      return 'busy'
    }
    const { id } = task
    running.set(record.id, { board, task: id })
    emit(
      { ...claimed, running: { at: now, tokens: 0, task: id } },
      {
        type: 'schedule.fired',
        task: id,
        ...(unavailable.length ? { unavailable } : {}),
        ...(madeUp ? { madeUp: true as const } : {}),
      },
    )
    void board
      .wait(id)
      .then((ended) => inTurn(() => settle(record.id, ended ?? board.get(id))))
      .catch(failed)
      .finally(wake)
    await mine(record.id, (r) => (r.running ? { ...r, running: { ...r.running, task: id } } : r))
    return 'done'
  }

  /** The run of `id` is over (undefined: it never began): what it spent, and what follows. */
  const settle = async (id: string, task: ScheduleTask | undefined): Promise<void> => {
    running.delete(id)
    const outcome: ScheduleOutcome =
      task?.state === 'done' || task?.state === 'failed' ? task.state : 'stopped'
    let paused = false
    let finished = false
    const after = await mine(id, ({ running: run, ...stored }) => {
      // A pause that crossed the end of its only run asks nothing of the person any more.
      const { missed, ...rest } = stored
      finished = outcome !== 'stopped' && !comesAgain(stored)
      const r = { ...rest, ...(missed && !(run && finished && missed.cut) ? { missed } : {}) }
      if (!run) return r
      const spent = r.tokens.spent + (task?.usage.totalTokens ?? 0)
      paused =
        r.state === 'active' &&
        // Its last one: nothing is left to hold.
        comesAgain(r) &&
        // A run cut off in its last step does not say that it was.
        (task?.budgetExceeded !== undefined || (task?.usage.totalTokens ?? 0) >= r.tokens.perRun)
      return {
        ...r,
        tokens: { ...r.tokens, spent },
        last: { at: clock.now(), outcome },
        ...(paused ? { state: 'paused' as const, paused: 'budget' as const } : {}),
      }
    })
    if (!after) return
    if (paused) emit(after, { type: 'schedule.paused', reason: 'budget' })
    else if (isDone(after) || (finished && after.state === 'paused' && !after.missed))
      await end(id, 'done')
  }

  // ── what is due ──

  /** Look at one record; when to look at it again. */
  const look = async (given: ScheduleRecord): Promise<number> => {
    let record = given
    const { id } = record
    const now = clock.now()
    const later = now + LOOK_MS
    if (record.owner && record.owner.by !== me && record.owner.until > now) {
      // Another page has it: a run of this one has no right to go on.
      stopRun(id)
      return Math.min(later, record.owner.until + 1)
    }
    if (record.state === 'paused' || halted.has(id)) {
      stopRun(id)
      // Its tasks are in this page: the lease stays, so that no other takes it and finds them gone.
      const lapsing = record.owner?.by !== me || record.owner.until - now < leaseMs - LOOK_MS / 2
      const ours =
        (tasksOf(record).length > 0 && tasksHere(record)) ||
        (unnamed(record) && record.owner?.by === me)
      if (!halted.has(id) && lapsing && ours) {
        await update(id, (r) =>
          r.state === 'paused' && !livesElsewhere(r) ? { ...r, owner: lease() } : r,
        )
      }
      if (!halted.has(id) && record.end.at !== undefined && now >= record.end.at) {
        await end(id, 'over')
      }
      return later
    }
    const run = running.get(id)
    // Asked from another page: to stop it, or it changed under the run.
    if (run && record.running?.stop) stopRun(id)
    const spent = run?.board.get(run.task)?.usage.totalTokens ?? 0
    if (record.owner && record.owner.by !== me && aboutOthers(record)) {
      // Its page may only be asleep: it gets a lease's time, awake here, to come back for it.
      const seen = orphaned.get(id)
      const since = seen && now - seen.at <= 3 * LOOK_MS ? seen.since : now
      orphaned.set(id, { since, at: now })
      if (now - since < leaseMs) return later
    }
    orphaned.delete(id)
    if (record.owner?.by !== me || record.owner.until - now < leaseMs - LOOK_MS / 2) {
      // Take it, or keep it - if nobody was quicker.
      const seen = record.owner
      let interrupted = false
      const taken = await update(id, (r) => {
        if (r.owner?.by !== seen?.by || r.owner?.until !== seen?.until || r.state !== 'active')
          return r
        interrupted = r.running !== undefined && !running.has(id)
        const { running: before, ...rest } = r
        return {
          ...rest,
          owner: lease(),
          ...(interrupted && before
            ? {
                tokens: { ...r.tokens, spent: r.tokens.spent + before.tokens },
                last: { at: now, outcome: 'interrupted' as const },
              }
            : before
              ? { running: { ...before, tokens: spent } }
              : {}),
        }
      })
      if (taken?.owner?.by !== me) {
        stopRun(id)
        return later
      }
      record = taken
      if (interrupted && isDone(record)) {
        await end(id, 'interrupted')
        return later
      }
    } else if (record.running && !run) {
      // The end of its run could not be written then.
      await settle(
        id,
        record.running.task ? boardOf(record.chat)?.get(record.running.task) : undefined,
      )
      return now
    }
    if (options.chatExists && !(await options.chatExists(record.chat))) {
      stopRun(id)
      await end(id, 'chat-gone')
      return later
    }
    const { when } = record
    const board = boardOf(record.chat)
    const named = [...(when.kind === 'finished' || when.kind === 'waiting' ? when.tasks : [])]
    const about = [...named, ...(record.end.tasks ?? [])]
    for (const id of about) if (board?.get(id)) known.add(id)
    if (about.length && !record.running && !record.missed && !about.some((t) => known.has(t))) {
      await end(id, record.fired ? 'over' : 'tasks-gone')
      return later
    }
    if (record.action === 'run' && !record.running && record.tokens.spent >= record.tokens.total) {
      const held = await mine(id, (r) => ({ ...r, state: 'paused', paused: 'budget' }))
      if (held) emit(held, { type: 'schedule.paused', reason: 'budget' })
      return later
    }

    // The person's clock may have moved to another zone since: a time of day goes with them.
    const zone = zoneNow()
    // What is due already is dealt with first: moving its time would lose it.
    const overdue = record.nextAt !== undefined && record.nextAt <= now
    if (when.kind === 'daily' && when.zone !== zone && !overdue) {
      const there = await mine(id, (r) =>
        r.when.kind === 'daily' ? moved({ ...r, when: { ...r.when, zone } }, now) : r,
      )
      return there ? now : later
    }

    // The end the person set holds whatever else is open: a notice waits, a run still goes.
    const allOver = (ids: readonly string[]) => ids.every((t) => isOver(board?.get(t)))
    const reached =
      firedOut(record) ||
      (record.end.tasks !== undefined && allOver(record.end.tasks)) ||
      (when.kind === 'waiting' && named.length > 0 && allOver(named))
    // Nothing more is to come; what the person has not decided stays theirs.
    if (reached && record.missed && record.nextAt !== undefined) {
      const left = await mine(id, (r) => (r.nextAt === undefined ? r : withoutNext(r)))
      return left ? now : later
    }

    // `finished` and `waiting` first: the end of the tasks is also when it is over.
    if (when.kind === 'finished') {
      if (record.fired === 0 && when.tasks.every((t) => isOver(board?.get(t)))) {
        await fire(record, (r) => (r.fired === 0 ? r : undefined))
        return now
      }
    }
    let soon = later
    if (when.kind === 'waiting') {
      const seen = waits.get(id) ?? new Map<string, { since: number; told: boolean }>()
      waits.set(id, seen)
      const own = record.running?.task
      const open = (board?.list() ?? [])
        .filter((t) => (named.length ? named.includes(t.id) : t.id !== own) && !isOver(t))
        .flatMap((t) => t.pending.map((p) => `${t.id}:${p.kind}:${p.id}`))
      for (const key of seen.keys()) if (!open.includes(key)) seen.delete(key)
      for (const key of open) if (!seen.has(key)) seen.set(key, { since: now, told: false })
      const untold = [...seen.values()].filter((w) => !w.told)
      const due = untold.filter((w) => now - w.since >= when.after)
      if (due.length && !reached) {
        for (const w of due) w.told = true
        if (record.running) {
          emit(record, { type: 'schedule.skipped', reason: 'still-running', count: 1 })
        } else await fire(record, (r) => r)
        return now
      }
      for (const w of untold) soon = Math.min(soon, w.since + when.after)
    }

    const limit = Math.min(now, record.end.at ?? now)
    if (!reached && isTimed(when) && record.nextAt !== undefined && record.nextAt <= limit) {
      const due = record.nextAt
      const { count, last } = dueTimes(when, due, limit)
      if (now - due > graceMs) {
        const times = record.end.times === undefined ? count : record.end.times - record.fired
        const missed = Math.min(count, times)
        const after = await mine(id, (r) =>
          r.nextAt !== due
            ? r
            : moved(
                {
                  ...r,
                  missed: {
                    count: (r.missed?.count ?? 0) + missed,
                    first: r.missed?.first ?? due,
                    last,
                  },
                },
                now,
              ),
        )
        if (after?.missed && after.nextAt !== due) {
          emit(after, { type: 'schedule.missed', count: after.missed.count })
        }
        return now
      }
      if (record.running) {
        const after = await mine(id, (r) => (r.nextAt === due ? moved(r, now) : r))
        if (after) emit(after, { type: 'schedule.skipped', reason: 'still-running', count })
        return now
      }
      const made = await fire(record, (r) => (r.nextAt === due ? moved(r, now) : undefined))
      if (made === 'done' && count > 1)
        emit(record, { type: 'schedule.skipped', reason: 'late', count: count - 1 })
      return now
    }

    if (!record.running && !record.missed) {
      if (isDone(record)) {
        await end(id, 'done')
        return later
      }
      const { at, tasks } = record.end
      if (
        (at !== undefined && now >= at) ||
        (tasks && tasks.every((t) => isOver(board?.get(t)))) ||
        (when.kind === 'waiting' && named.length && named.every((t) => isOver(board?.get(t))))
      ) {
        await end(id, 'over')
        return later
      }
    }
    // Only what is still to come: an end that passed while its run goes is no reason to hurry.
    const coming = [soon, record.nextAt, record.end.at].filter(
      (t): t is number => t !== undefined && t > now,
    )
    return Math.min(later, ...coming)
  }

  /** Everything that is due, and a timer for what comes next. */
  const tick = async (): Promise<void> => {
    if (disposed) return
    cancelTimer?.()
    cancelTimer = undefined
    let next: number | undefined
    try {
      const all = await records()
      // Deleted in another page: its run here ends too.
      for (const id of running.keys()) if (!all.some((r) => r.id === id)) stopRun(id)
      for (const record of all) {
        if (disposed) return
        try {
          const again = await look(record)
          next = Math.min(next ?? again, again)
        } catch (err) {
          failed(err)
          next = Math.min(next ?? Infinity, clock.now() + LOOK_MS)
        }
      }
    } catch (err) {
      failed(err)
      next = clock.now() + LOOK_MS
    }
    if (next !== undefined && !disposed) {
      const wait = Math.max(0, next - clock.now())
      hasty = wait ? 0 : hasty + 1
      // A store that does not keep what it is given must not make the page spin.
      cancelTimer = clock.setTimer(wake, hasty > HASTY_LOOKS ? LOOK_MS : wait)
    }
  }
  let hasty = 0
  let waking = false
  const wake = (): void => {
    if (waking || disposed) return
    waking = true
    void inTurn(async () => {
      waking = false
      await tick()
    })
  }

  // ── what the model asks ──

  /** The record a `schedule_set` would make; throws the refusal. */
  const planned = async (
    args: Record<string, unknown>,
    caller: ScheduleCaller,
    due?: number,
    ends?: number,
  ): Promise<{ record: ScheduleRecord; setting: ScheduleSetting; before?: ScheduleRecord }> => {
    const all = await records()
    const before =
      args.id === undefined
        ? undefined
        : all.find((r) => r.id === args.id && r.chat === caller.chat)
    if (args.id !== undefined && !before) throw new ScheduleRefused('unknown-schedule', NONE)
    const active = all.filter((r) => r.state === 'active' && r.id !== before?.id).length
    if (before?.state !== 'paused' && active >= maxActive) {
      throw new ScheduleRefused(
        'too-many',
        `There are ${maxActive} schedules already: one must be cancelled first. Nothing was set.`,
      )
    }
    const setting: ScheduleSetting = {
      id: newId('schedule'),
      chat: caller.chat,
      said: caller.words as string,
      now: clock.now(),
      zone: zoneNow(),
      ...(due === undefined ? {} : { due }),
      ...(ends === undefined ? {} : { ends }),
      tools: new Set(catalog(caller.chat).keys()),
      tasks: (boardOf(caller.chat)?.list() ?? []).filter((t) => !isOver(t)).map((t) => t.id),
      tokens,
      minStepMs,
      lifeMs,
    }
    const record = makeSchedule(args, setting, before)
    if (before) changeable(before, record)
    return { record, setting, ...(before ? { before } : {}) }
  }

  /** The arguments, once the turn is one that may ask for this. */
  const asked = (name: string, args: unknown, caller: ScheduleCaller): Record<string, unknown> => {
    if (!SCHEDULE_TOOLS.includes(name)) {
      throw new ScheduleRefused(
        'unknown-tool',
        `There is no such tool. There are: ${SCHEDULE_TOOLS.join(', ')}.`,
      )
    }
    if (
      name !== SCHEDULE_LIST_TOOL &&
      !(typeof caller.words === 'string' && cleanScheduleText(caller.words))
    ) {
      throw new ScheduleRefused('not-asked', NOT_ASKED)
    }
    const given = readArguments(name, args)
    if (name === SCHEDULE_CANCEL_TOOL && (given.id === undefined) === (given.all !== true)) {
      throw new ScheduleRefused(
        'invalid-arguments',
        'Give either the id of one schedule or "all": true.',
      )
    }
    if (name === SCHEDULE_SET_TOOL && given.missed !== undefined) {
      if (
        given.id === undefined ||
        Object.keys(given).some((k) => !['id', 'missed', 'words'].includes(k))
      )
        throw new ScheduleRefused('invalid-arguments', '"missed" goes with "id" and nothing else.')
    }
    return given
  }
  const refusalOf = (err: unknown): ScheduleToolResult => {
    if (err instanceof ScheduleRefused) return err.result
    failed(err)
    return {
      ok: false,
      error: 'failed',
      message: 'The call failed. schedule_list shows what is set.',
    }
  }
  const chosen = async (
    given: Record<string, unknown>,
    caller: ScheduleCaller,
  ): Promise<ScheduleRecord[]> => {
    const ours = (await records()).filter((r) => r.chat === caller.chat)
    const some = given.all === true ? ours : ours.filter((r) => r.id === given.id)
    if (!some.length && given.all !== true) throw new ScheduleRefused('unknown-schedule', NONE)
    return some
  }

  const prepare: Schedules['prepare'] = async (name, args, caller) => {
    try {
      const given = asked(name, args, caller)
      if (name === SCHEDULE_LIST_TOOL) return { ask: false }
      const foreign = caller.foreign === true
      // An answer of an earlier turn may repeat what a page or a tool said.
      const earlier = foreign || caller.earlier === true
      if (name === SCHEDULE_CANCEL_TOOL || given.missed !== undefined) {
        const some = await chosen(given, caller)
        const doing =
          given.missed === undefined
            ? 'Cancel'
            : given.missed === 'run'
              ? 'Carry out once now, having been missed'
              : 'Skip what was missed of'
        return {
          ask: earlier,
          summary: some.map((r) => `${doing}: ${r.title}`).join('\n') || 'There is no schedule.',
          shown: JSON.stringify({ reads: [] } satisfies ScheduleCard),
        }
      }
      const { record, before } = await planned(given, caller)
      const readOnly = catalog(caller.chat)
      return {
        // A new report does nothing but tell; a run, or a change, is asked about after earlier
        // turns. An address the person did not name is their decision too.
        ask:
          foreign ||
          (earlier && (record.action === 'run' || before !== undefined)) ||
          namesNewTarget(`${record.note ?? ''}\n${record.title}`, record.words),
        summary: describeSchedule(record, zoneNow(), (t) => readOnly.get(t) === true, !!before),
        shown: JSON.stringify({
          ...(before ? { was: scheduleStamp(before) } : {}),
          // A time the call names, not one the record had already.
          ...(record.when.kind === 'once' && record.when !== before?.when
            ? { due: record.when.at }
            : {}),
          ...(given.until === undefined ? {} : { ends: record.end.at }),
          reads: record.tools.filter((t) => readOnly.get(t) === true),
        } satisfies ScheduleCard),
      }
    } catch (err) {
      return { answer: refusalOf(err) }
    }
  }

  const stamp = (): Pick<ScheduleToolResult, 'now' | 'timeZone' | 'note'> => {
    const zone = zoneNow()
    return { note: SCHEDULE_NOTE, now: localTime(clock.now(), zone), timeZone: zone }
  }
  const viewOf = (record: ScheduleRecord) => {
    const has = catalog(record.chat)
    return viewSchedule(record, zoneNow(), (t) => has.has(t))
  }

  const set = async (
    given: Record<string, unknown>,
    caller: ScheduleCaller,
  ): Promise<ScheduleToolResult> => {
    const card = caller.approved === undefined ? undefined : readScheduleCard(caller.approved)
    const passed = (at: number | undefined) => at !== undefined && at <= clock.now()
    if (passed(card?.due) || passed(card?.ends)) {
      throw new ScheduleRefused('refused', TIME_PASSED)
    }
    const { record, setting, before } = await planned(given, caller, card?.due, card?.ends)
    let written: ScheduleRecord | undefined
    let refused: unknown
    await store.update(record.id, (stored) => {
      written = undefined
      refused = undefined
      const kept = stored as ScheduleRecord | undefined
      const now = readScheduleRecord(stored)
      // Cancelled meanwhile: a change does not bring it back.
      if (before && !now) return kept
      try {
        // The yes is to what the card showed, not to what another call has made of it since.
        if (card && now && card.was !== scheduleStamp(now)) {
          throw new ScheduleRefused('refused', CHANGED_MEANWHILE)
        }
        // Made from what is there NOW: a claim made since it was read stays made.
        const next = now ? makeSchedule(given, setting, now) : record
        if (now) changeable(now, next)
        const { running: run, ...rest } = next
        // Another page that lives keeps it: the tasks it is about are there. It moves here only
        // when it is about tasks, all of them are here, and nothing of it is running there.
        const held = now && livesElsewhere(now) ? now.owner : undefined
        const moves = !held || (!run && tasksOf(next).length > 0 && tasksHere(next))
        const had = now ? tasksOf(now) : []
        if (!moves && tasksOf(next).some((t) => !had.includes(t))) {
          throw new ScheduleRefused(
            'refused',
            'Another window of this app looks after it and does not have that task: change it there. Nothing was changed.',
          )
        }
        written = {
          ...rest,
          ...(card
            ? { approved: true as const, ...(card.reads.length ? { reads: card.reads } : {}) }
            : {}),
          // What goes was granted what may hold no longer: its page stops it.
          ...(run ? { running: { ...run, stop: true as const } } : {}),
          owner: moves ? lease() : held,
        }
        return written
      } catch (err) {
        refused = err
        return kept
      }
    })
    if (refused) throw refused
    if (!written) throw new ScheduleRefused('unknown-schedule', NONE)
    // A pause that could not be saved holds it no longer: this is the person's later word.
    if (unsaved.delete(written.id)) halted.delete(written.id)
    const { when, end: ends, chat } = written
    for (const id of [...('tasks' in when ? when.tasks : []), ...(ends.tasks ?? [])]) {
      if (boardOf(chat)?.get(id)) known.add(id)
    }
    waits.delete(written.id)
    emit(written, { type: 'schedule.created', ...(before ? { changed: true as const } : {}) })
    return {
      ok: true,
      message: written.state === 'paused' ? SET_PAUSED : SET,
      ...stamp(),
      schedule: viewOf(written),
    }
  }

  const call: Schedules['call'] = async (name, args, caller) => {
    try {
      const given = asked(name, args, caller)
      if (name === SCHEDULE_LIST_TOOL) {
        const ours = (await records()).filter((r) => r.chat === caller.chat)
        return { ok: true, ...stamp(), schedules: ours.map(viewOf) }
      }
      if (name === SCHEDULE_CANCEL_TOOL) {
        let cancelled = 0
        for (const { id } of await chosen(given, caller)) if (await cancel(id)) cancelled += 1
        return {
          ok: true,
          cancelled,
          message: cancelled ? 'Cancelled. What was already done is not undone.' : 'None was set.',
        }
      }
      if (given.missed !== undefined) {
        const [record] = await chosen(given, caller)
        const made = await decide(record.id, given.missed as 'run' | 'skip')
        if (made === 'done') {
          return { ok: true, message: given.missed === 'run' ? 'Started.' : 'Skipped.' }
        }
        return {
          ok: false,
          error: 'refused',
          message:
            made === 'busy'
              ? 'Too many tasks are going: nothing was started, and what was missed still waits.'
              : made === 'elsewhere'
                ? ELSEWHERE
                : 'Nothing of it waits for a decision now.',
        }
      }
      return await inTurn(() => set(given, caller))
    } catch (err) {
      return refusalOf(err)
    } finally {
      wake()
    }
  }

  // ── what the person and the host ask ──

  /** A hold the store did not take stays: note it, for a later change by the person. */
  const held = <T>(id: string, work: Promise<T>): Promise<T> =>
    work.catch((err: unknown) => {
      unsaved.add(id)
      throw err
    })
  const cancel = (id: string, reason: ScheduleEndReason = 'cancelled'): Promise<boolean> => {
    // At once, whatever is being done now: nothing of it begins any more, what goes is stopped.
    halted.add(id)
    stopRun(id)
    return held(
      id,
      inTurn(async () => {
        stopRun(id)
        const gone = await end(id, reason)
        halted.delete(id)
        return gone
      }),
    )
  }

  const decide = (
    id: string,
    how: 'run' | 'skip',
  ): Promise<'done' | 'busy' | 'elsewhere' | false> =>
    inTurn(async () => {
      const record = await find(id)
      if (!record?.missed || record.state !== 'active' || record.running) return false
      if (how === 'skip') {
        const after = await update(id, ({ missed: _, ...r }) => r)
        if (after && isDone(after)) await end(id, 'done')
        return 'done' as const
      }
      // The person is at THIS page - but the tasks it is about may be in another.
      if (!mayTake(record)) return 'elsewhere' as const
      await update(id, (r) => (r.running || !mayTake(r) ? r : { ...r, owner: lease() }))
      const made = await fire(record, ({ missed, ...r }) => (missed ? r : undefined), true)
      const after = await find(id)
      if (after && isDone(after)) await end(id, 'done')
      return made
    }).finally(wake)

  // What came due while the app was closed is seen now, not at the next call.
  wake()

  return {
    prepare,
    call,
    list: async (chat) => (await records()).filter((r) => chat === undefined || r.chat === chat),
    cancel: (id) => cancel(id),
    pause: (id) => {
      halted.add(id)
      stopRun(id)
      return held(
        id,
        inTurn(async () => {
          stopRun(id)
          let done = false
          const after = await update(id, (r) => {
            done = r.state === 'active'
            if (!done) return r
            // The only firing, cut off, is not done with: the person says whether it is still
            // wanted - it never starts again by itself.
            const at = clock.now()
            const cut = r.running !== undefined && !comesAgain(r)
            return {
              ...r,
              state: 'paused',
              paused: 'person',
              // For its page, should it be resumed before that one has looked.
              ...(r.running ? { running: { ...r.running, stop: true as const } } : {}),
              // An earlier notice already asks the person, and says of what.
              ...(cut && !r.missed
                ? { missed: { count: 1, first: at, last: at, cut: true as const } }
                : {}),
            }
          })
          if (after && done) emit(after, { type: 'schedule.paused', reason: 'person' })
          halted.delete(id)
          return done
        }),
      )
    },
    resume: (id) =>
      inTurn(async () => {
        // A pause or a cancel that the store did not take holds it here no longer.
        halted.delete(id)
        unsaved.delete(id)
        const all = await records()
        if (all.filter((r) => r.state === 'active').length >= maxActive) return false
        const now = clock.now()
        let done = false
        const after = await update(id, ({ paused: _, ...r }) => {
          done = r.state === 'paused'
          if (!done) return r
          const next = moved(r, now)
          // A single one whose time passed meanwhile: the person says whether it is still wanted.
          const past = r.when.kind === 'once' && r.fired === 0 && next.nextAt === undefined
          return {
            ...next,
            state: 'active',
            // Not away from a page that has its tasks.
            owner: mayTake(r) ? lease() : r.owner,
            tokens: { ...r.tokens, spent: 0 },
            ...(past && r.when.kind === 'once'
              ? { missed: { count: 1, first: r.when.at, last: r.when.at } }
              : {}),
          }
        })
        if (done && after?.missed) {
          emit(after, { type: 'schedule.missed', count: after.missed.count })
        }
        return done
      }).finally(wake),
    stop: async (id) => {
      if (stopRun(id)) return true
      // Being started right now: it does not start.
      if (starting.has(id)) {
        stopping.add(id)
        return true
      }
      // The run is another page's: it is told at that page's next look.
      let told = false
      await update(id, (r) => {
        told = r.running !== undefined && (r.owner?.by ?? me) !== me
        return told && r.running ? { ...r, running: { ...r.running, stop: true } } : r
      })
      return told
    },
    settleMissed: async (id, how) => (await decide(id, how)) === 'done',
    removeChat: async (chat) => {
      for (const { id } of (await records()).filter((r) => r.chat === chat)) {
        await cancel(id, 'chat-gone')
      }
    },
    refresh: () => inTurn(tick),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose: () => {
      disposed = true
      cancelTimer?.()
      for (const unsubscribe of boards.values()) unsubscribe()
      boards.clear()
      for (const id of running.keys()) stopRun(id)
      return inTurn(async () => {
        for (const { id, owner } of await records()) {
          if (owner?.by === me) await mine(id, ({ owner: _, ...r }) => r)
        }
      }).catch(failed)
    },
  }
}
