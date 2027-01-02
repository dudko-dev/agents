/**
 * Undoing what a background task did (`createTaskBoard({ undo: true })`): the journal of its changes
 * and the words of the answer. Pure: no imports. The Node core's `src/task-undo-shared.ts` and the
 * browser core's `src/agent/task-undo-shared.ts` are one file, byte for byte: change both.
 *
 * A SECURITY BOUNDARY. A task's changes are put back in the reverse order, and only its own:
 *
 *  - a tool says BEFORE a call whether it can be undone (`withUndo`), and saves what that takes
 *    before it changes anything (`ToolUndo.record`). A call of any other tool that may change
 *    something is counted as one that cannot be undone;
 *  - a change that was not made is not undone, and one that may not have been made is never acted
 *    on (`UndoRecord.settle`);
 *  - what is there now is compared with what the task left. Changed since, by the person or by
 *    another task: left as it is, and said. What looks as before only because a later task changed
 *    it is judged again once that task is undone;
 *  - the saved versions live in memory only, limited in size, number and time. They are in no
 *    event, log, checkpoint or answer: a report has names and counts;
 *  - nothing is undone twice, a step that fails does not hold up the others, and once an undo has
 *    begun the task can change nothing more.
 *
 * `tests/task-undo.test.ts` has a test per guard ("guard: ...").
 */

/** What a change was made to. The name may be a model's (a file's path): text to show, as data. */
export interface TaskUndoItem {
  kind: 'file' | 'lesson' | 'setting' | 'action' | 'other'
  name: string
}

/**
 * What came of putting one change back. `'already'`: it is as it was before the task, nothing to do;
 * `'changed'`: something else changed it since, left as it is; `'unavailable'`: its place is gone.
 */
export type UndoOutcome = 'undone' | 'already' | 'changed' | 'unavailable'

/**
 * What is known of the workspace a file is in, for one that two `key`s may both stand for (a file
 * reached through two objects). A part that cannot be known is left out.
 */
export interface UndoWorkspace {
  /** The database or memory store that holds it. */
  backend?: string
  /** What is put before a path there. */
  namespace?: string
}

/** A change a tool is about to make, with the way back. */
export interface UndoableChange extends TaskUndoItem {
  /** Characters held to undo it (the version before and what it is compared with). */
  size: number
  /**
   * The tool whose consent this change needed, where it is not the call's own (a program's write of
   * a file): an undo of it needs that consent too.
   */
  under?: string
  /**
   * The tool whose work the way back does, where the rules may treat it apart (a file that was made
   * is deleted again): an undo needs its consent too, and one the rules refuse is not offered.
   */
  inverse?: string
  /** Which thing this is, where the name does not tell (an action and its input). Never shown. */
  key?: string
  /**
   * Set by the file tools. Two things of one kind and name that have it, in workspaces that may be
   * one, are told as one where something of them is put back and something is not. Without it a
   * thing is told apart by its `key` alone. Never shown.
   */
  workspace?: UndoWorkspace
  /**
   * Compare what is there now with what this change left, and put the version before back. Only when
   * they are the same: anything else is `'changed'`. `signal`: aborted when the undo stops waiting
   * for it. One still waiting for another change of the thing to end is then not made; one at work
   * goes on, and the next undo asks after it.
   */
  undo: (signal?: AbortSignal) => UndoOutcome | Promise<UndoOutcome>
  /**
   * This change taken together with `earlier`, the task's last one of the same thing, where nothing
   * came between the two: one way back, from before the earlier one to after this one. Undefined:
   * it does not go on from it.
   */
  join?: (earlier: UndoableChange) => UndoableChange | undefined
}

/** A thing, or a change of it as it would be recorded. */
export type UndoSubject = TaskUndoItem & Partial<Pick<UndoableChange, 'key' | 'inverse' | 'join'>>

/** Whether saved versions of this many characters fit now. */
export interface UndoRoom {
  /**
   * `of`: what they are the way back of - the kind, name and `key` that `record` will be given.
   * A thing with a version that was let go takes no more, a change that goes on from the last one is
   * judged by what the two hold together, and one whose `inverse` the run's rules refuse cannot be
   * undone. Without it nothing fits.
   */
  fits(size: number, of: UndoSubject): boolean
}

/**
 * How a recorded change came out. `'unknown'`: it may have taken effect - told as that, never
 * undone.
 */
export type UndoMade = 'made' | 'not-made' | 'unknown'

/** What a tool says of a change it has recorded, once it knows. */
export interface UndoRecord {
  /** The first word counts. Without one: made when the call ends well, not known when it fails. */
  settle(how: UndoMade): void
}

/** What a tool marked with `withUndo` reports its changes to (`toolUndoOf(options)`). */
export interface ToolUndo extends UndoRoom {
  /**
   * Tell of one change, BEFORE it is made. Without `undo`, or when it does not fit, it is counted as
   * one that cannot be undone. `told`: a person allowed the change having been told that it can be
   * undone - then one that no longer fits throws, and nothing must be done.
   */
  record(
    change: UndoableChange | (TaskUndoItem & { key?: string; workspace?: UndoWorkspace }),
    told?: boolean,
  ): UndoRecord
}

/** Is a call with this input one that can be undone? Asked before it is made, and before consent. */
export type UndoCheck = (input: unknown, room: UndoRoom) => boolean | Promise<boolean>

/**
 * Mark a tool whose calls can be undone. It promises to `record` every change it makes: what it does
 * not record is taken as not done. Returns the tool.
 */
export const withUndo = <T extends object>(tool: T, check: UndoCheck): T => {
  ;(tool as { undoCheck?: UndoCheck }).undoCheck = check
  return tool
}

export const undoCheckOf = (tool: unknown): UndoCheck | undefined => {
  const check = (tool as { undoCheck?: unknown } | null | undefined)?.undoCheck
  return typeof check === 'function' ? (check as UndoCheck) : undefined
}

export interface TaskUndoOptions {
  /** Characters of saved versions held for one task (default 8 000 000). */
  maxTaskChars?: number
  /** The same for all tasks of the board (default 24 000 000). */
  maxChars?: number
  /** Changes of one task that can be undone (default 200); later ones cannot. */
  maxChanges?: number
  /** How long a saved version is held (ms, default 24 hours). */
  maxAgeMs?: number
  /**
   * How long an undo waits for what is still going - a call of the task, a write or an app's undo it
   * has to wait for, its own way back - before it says so (ms, default 10 000).
   */
  waitMs?: number
}

/** What an undo of a task would do: for the host's consent card. */
export interface TaskUndoPlan {
  /**
   * What it would try to put back, the last changed first: each thing once, and a file reached under
   * two identities once for each.
   */
  items: TaskUndoItem[]
  /**
   * What it would put back only in part: something of it stays, as the rules refuse what it takes or
   * its earlier version is not kept. In none of the other lists.
   */
  partly: TaskUndoItem[]
  /** The names of the tools that made those changes: for the consent rules, never for a model. */
  tools: string[]
  /** What cannot be undone, by tool. */
  irreversible: TaskUndoIrreversible[]
  /** Changes whose saved version was not kept (too large, too many) or is no longer (too old). */
  lost: TaskUndoItem[]
  /** Things the rules do not let it put back (`denies`). */
  denied: TaskUndoItem[]
  /** How far the journal had got: an undo given the plan takes back nothing newer. */
  upTo: number
}

export interface TaskUndoIrreversible {
  /** The tool, where it may be named (the rules of `TaskProgress.lastTool`). */
  tool?: string
  /** Calls that were made. */
  calls: number
  /** Of these: failed or without an answer. They may have taken effect all the same. */
  unsure: number
}

/** What an undo did. Built from what was found and done, by no model. */
export interface TaskUndoReport {
  /** Put back now. */
  undone: TaskUndoItem[]
  /** As it was before the task already. */
  already: TaskUndoItem[]
  /** Put back only in part: it is not as it was before the task, nor as the task left it. */
  partly: TaskUndoItem[]
  /** Changed since by the person or another task: left as it is. */
  changed: TaskUndoItem[]
  /** Its place is gone, or no longer takes the earlier value. */
  unavailable: TaskUndoItem[]
  /** Putting it back failed; another undo tries again. */
  failed: TaskUndoItem[]
  /** The rules do not allow what it takes: not touched. */
  denied: TaskUndoItem[]
  /** A call that changes it has not ended yet: not touched; another undo tries again. */
  busy: TaskUndoItem[]
  /** Something of a `partly` thing was still being written: another undo in a moment may do more. */
  askAgain?: true
  lost: TaskUndoItem[]
  irreversible: TaskUndoIrreversible[]
  /** Changes an earlier undo of this task had put back: not touched again. */
  before: number
}

/** In `TaskInfo` once a task was undone: changes put back, and those that were not. */
export interface TaskUndone {
  undone: number
  left: number
}

/** What the tool wrapper uses of a task's journal; not part of the public surface. */
export interface TaskUndoJournal extends UndoRoom {
  /** `denies`: the tools the run's rules refuse - a way back that takes one of them is none. */
  fits(size: number, of: UndoSubject, denies?: (tool: string) => boolean): boolean
  /**
   * A call that may change something is about to run. `declared`: the tool is marked with `withUndo`.
   * Throws once an undo of the task has begun.
   */
  begin(tool: string, declared: boolean, told?: boolean): ToolUndoCall
}

export interface ToolUndoCall extends ToolUndo {
  /**
   * The call is over. `nothing`: it turned out to change nothing. A call whose end is never told may
   * have taken effect.
   */
  end(how: 'done' | 'failed' | 'nothing'): void
}

/** The saved version a person was told of can no longer be kept: the change is not made. */
export class UndoNotKeptError extends Error {
  constructor() {
    super(
      'Nothing was done: the change was allowed as one that can be undone, and it no longer can be. Call the tool again to have it decided anew.',
    )
    this.name = 'UndoNotKeptError'
  }
  toJSON(): string {
    return this.message
  }
}

const DEFAULTS = {
  maxTaskChars: 8_000_000,
  maxChars: 24_000_000,
  maxChanges: 200,
  maxAgeMs: 24 * 60 * 60 * 1000,
  waitMs: 10_000,
} as const

/** A timer's callback that holds its desk only weakly: a board that is let go takes its versions. */
const weakly =
  (ref: WeakRef<() => void>): (() => void) =>
  () =>
    ref.deref()?.()

/** Lost changes named; the others count under the last name. */
const LOST_NAMED = 200
const MAX_TIMER_MS = 2 ** 31 - 1

/** A call that changes something and has not ended: its tool is marked `withUndo`, or it recorded. */
interface OpenCall {
  ended: Promise<void>
}

/** A thing with its identity (`keyOf`). */
interface Thing extends TaskUndoItem {
  id: string
  workspace?: UndoWorkspace | undefined
}

/** A change as it was recorded, until it is let go. */
interface Recorded extends Thing {
  /** The call that made it. */
  call: OpenCall | undefined
  /** The tool said how it came out, or its call ended. */
  settled: boolean
}

interface Change extends Recorded {
  /** The tools whose consent an undo of it needs. */
  tools: string[]
  size: number
  at: number
  /** What was recorded, for a later change of the thing to go on from. */
  source: UndoableChange
  /** The way back that was started and has not been heard of: none is started twice. */
  running?: { back: Promise<UndoOutcome>; gaveUp: AbortController } | undefined
  undo: UndoableChange['undo'] | undefined
  /** The earlier change this one took the place of, until this one is known to be made. */
  replaced?: Change | undefined
  /** Its number among the changes of the task, from 1. */
  n: number
  /** The same among the changes of all tasks of the board. */
  order: number
}

interface Journal {
  /** In the order they were made: those that can still be undone. */
  changes: Change[]
  /** Changes with no version kept, until it is known whether they were made. */
  awaiting: Set<Recorded>
  lost: Thing[]
  /** Every thing with a version that is not kept, past the ones named too. */
  gone: Set<string>
  fixed: Map<string, { calls: number; unsure: number }>
  open: Set<OpenCall>
  chars: number
  /** Changes recorded in all. */
  recorded: number
  /** Of these: not made, not known to be, or taken together with a later one. */
  voided: number
  /** Put back by the undos so far. */
  undone: number
  /** Found as before the task already: nothing to put back, and not counted as put back. */
  asBefore: number
  closed: boolean
  /** Nothing is saved any more (`forget`). */
  forgotten: boolean
  /** The change being put back right now. */
  putting?: Change | undefined
  going?: Promise<TaskUndoReport> | undefined
}

/** The journals of a board's tasks and the room they share. */
export interface UndoDesk {
  /** The journal of a new task. */
  open(id: string): TaskUndoJournal
  /** `denies`: the tools the rules refuse now. */
  plan(
    id: string,
    label: (tool: string) => string | undefined,
    denies?: (tool: string) => boolean,
  ): TaskUndoPlan
  /**
   * Undo the task: its run is over. A second call while one goes on gets the same answer. `upTo`:
   * of the plan the person was asked about.
   */
  undo(
    id: string,
    label: (tool: string) => string | undefined,
    upTo?: number,
    denies?: (tool: string) => boolean,
  ): Promise<TaskUndoReport>
  /** Set once an undo was made. */
  undoneOf(id: string): TaskUndone | undefined
  /** Let go of the saved versions of a task (of all, without an id) and keep none for it later. */
  forget(id?: string): void
  /** The board no longer has the task. */
  drop(id: string): void
}

const same = (a: Thing, b: Thing): boolean => a.id === b.id
const keyOf = ({ kind, name, key }: TaskUndoItem & { key?: string }): string =>
  `${kind}\n${key ?? name}`
const itemOf = ({ kind, name }: TaskUndoItem): TaskUndoItem => ({ kind, name })
const thingOf = (item: TaskUndoItem & { key?: string; workspace?: UndoWorkspace }): Thing => ({
  ...itemOf(item),
  id: keyOf(item),
  workspace: item.workspace,
})
const once = <T extends Thing>(things: readonly T[]): T[] =>
  things.filter((thing, i) => things.findIndex((x) => same(x, thing)) === i)
const named = (things: readonly Thing[]): TaskUndoItem[] => once(things).map(itemOf)
/** Two parts of a workspace are the same wherever one of them is not known. */
const mayBe = (a: string | undefined, b: string | undefined): boolean =>
  a === undefined || b === undefined || a === b
/**
 * Whether two are told of as one where something of them is put back and something is not: one
 * identity, or one kind and name in workspaces that may be one. Nothing may be said to be as before
 * the task where part of it was left; two that cannot be one are each told of.
 */
const toldAsOne = (a: Thing, b: Thing): boolean =>
  same(a, b) ||
  (a.kind === b.kind &&
    a.name === b.name &&
    !!a.workspace &&
    !!b.workspace &&
    mayBe(a.workspace.backend, b.workspace.backend) &&
    mayBe(a.workspace.namespace, b.workspace.namespace))
const among = (things: readonly Thing[], thing: Thing): boolean =>
  things.some((x) => toldAsOne(x, thing))
/** Each once, by what is told as one with one already taken. */
const onceTold = <T extends Thing>(things: readonly T[]): T[] =>
  things.reduce<T[]>((taken, thing) => (among(taken, thing) ? taken : [...taken, thing]), [])

const LATE = Symbol('late')

/** What `work` came to, or `LATE` after `ms`: it goes on, and nothing of it is lost. */
const inTime = <T>(work: Promise<T>, ms: number): Promise<T | typeof LATE> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(LATE), Math.min(ms, MAX_TIMER_MS))
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })

/** One change of a thing, in its place among the others of it. */
interface Turn {
  /** Kept for a task's undo: it waits for all before it, and every later one waits for it. */
  journaled: boolean
  /** Makes it. Set while it waits. */
  go?: () => void
}

/**
 * Changes of one thing (`key`), one after the other where one of them is kept for a task's undo
 * (`journaled`), the undo's own write included: a kept one waits for every change of the thing that
 * is going, and kept ones start in the order they came; any other waits only for a kept one that has
 * its turn, never for one still waiting - it goes first, and the kept one waits for it too. With
 * none kept in flight a change starts at once, as without the feature. Things of different keys
 * never wait for each other. `signal`: a stopped run's, or an undo's that stopped waiting - a change
 * waiting for another leaves at once when it aborts, is not made, and nobody waits behind it.
 */
export const createTurns = () => {
  const queues = new Map<string, Turn[]>()
  const leave = (key: string, turn: Turn): void => {
    const queue = queues.get(key)
    const at = queue ? queue.indexOf(turn) : -1
    if (at < 0) return
    queue!.splice(at, 1)
    if (!queue!.length) return void queues.delete(key)
    // Who may go now: those before the first kept one, and that one once it is the first of all.
    const kept = queue!.findIndex((t) => t.journaled)
    for (const next of queue!.slice(0, kept < 0 ? queue!.length : Math.max(kept, 1))) next.go?.()
  }
  return <T>(
    key: string,
    fn: () => Promise<T>,
    journaled: boolean,
    signal?: AbortSignal,
  ): Promise<T> => {
    const queue = queues.get(key) ?? []
    // A kept one that is first has its turn; one further on is still waiting for it.
    const waits = journaled ? queue.length > 0 : !!queue[0]?.journaled
    if (waits && signal?.aborted) return Promise.reject(signal.reason)
    const turn: Turn = { journaled }
    // What nobody records goes ahead of a kept one still waiting, which then waits for it too.
    const waiting = journaled ? -1 : queue.findIndex((t, at) => at > 0 && t.journaled)
    queue.splice(waiting < 0 ? queue.length : waiting, 0, turn)
    queues.set(key, queue)
    const over = (): void => leave(key, turn)
    let made: Promise<T>
    if (waits) {
      made = new Promise<T>((resolve, reject) => {
        const quit = (): void => {
          turn.go = undefined
          over()
          reject(signal!.reason)
        }
        turn.go = () => {
          turn.go = undefined
          signal?.removeEventListener('abort', quit)
          // Started here and now: nothing that comes after it gets in before it.
          try {
            fn().then(resolve, reject)
          } catch (err) {
            reject(err)
          }
        }
        signal?.addEventListener('abort', quit, { once: true })
      })
    } else {
      try {
        made = fn()
      } catch (err) {
        over()
        throw err
      }
    }
    void made.then(over, over)
    return made
  }
}

export const createUndoDesk = (options: TaskUndoOptions = {}): UndoDesk => {
  const limit = (name: keyof typeof DEFAULTS): number => {
    const n = options[name] ?? DEFAULTS[name]
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`createTaskBoard: undo.${name} must be a whole number, 1 or more, got: ${n}`)
    }
    return n
  }
  const maxTaskChars = limit('maxTaskChars')
  const maxChars = limit('maxChars')
  const maxChanges = limit('maxChanges')
  const maxAgeMs = limit('maxAgeMs')
  const waitMs = limit('waitMs')

  const journals = new Map<string, Journal>()
  let chars = 0
  let order = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const lose = (j: Journal, thing: Thing): void => {
    const first = !j.gone.has(thing.id)
    j.gone.add(thing.id)
    // Its other versions are no way back any more: let go, they count against the limits.
    for (const change of j.changes.filter((c) => same(c, thing))) release(j, change)
    if (!first) return
    const { id, workspace } = thing
    if (j.lost.length < LOST_NAMED) j.lost.push({ ...itemOf(thing), id, workspace })
    else j.lost[LOST_NAMED - 1] = thingOf({ kind: 'other', name: 'others' })
  }
  /** Let go of one saved version. */
  const release = (j: Journal, change: Change): void => {
    const at = j.changes.indexOf(change)
    if (at < 0) return
    j.changes.splice(at, 1)
    j.chars -= change.size
    chars -= change.size
    change.undo = undefined
    change.replaced = undefined
  }
  /** Let go of a version for good and name it, unless it is just being put back. */
  const giveUp = (j: Journal, change: Change): void => {
    release(j, change)
    if (change !== j.putting) lose(j, change)
  }
  const sweep = (): void => {
    const oldest = Date.now() - maxAgeMs
    for (const j of journals.values()) {
      for (const change of [...j.changes]) {
        if (change.at <= oldest) giveUp(j, change)
      }
    }
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    // No version left: nothing holds the journals of a board that was let go.
    const next = Math.min(...[...journals.values()].flatMap((j) => j.changes.map((c) => c.at)))
    if (!Number.isFinite(next)) return
    const wait = Math.min(Math.max(next + maxAgeMs - Date.now(), 1), MAX_TIMER_MS)
    timer = setTimeout(weakly(new WeakRef(sweep)), wait)
    // In Node the timer must not keep the process alive.
    ;(timer as { unref?: () => void }).unref?.()
  }
  const waiting = (j: Journal, thing: Thing): boolean => [...j.awaiting].some((r) => same(r, thing))
  /**
   * How a change of this size would be kept: as it is, or taken together with the task's last one
   * of the thing. Undefined: it does not fit.
   */
  const place = (j: Journal, size: number, of: UndoSubject | undefined) => {
    // What is too old is let go first: a timer fires late where a page or a computer slept.
    sweep()
    if (j.closed || j.forgotten || !(size >= 0)) return undefined
    let joined: UndoableChange | undefined
    let replaced: Change | undefined
    if (of) {
      const thing = thingOf(of)
      // With a version of the thing that is not kept, no later one is a way back.
      if (j.gone.has(thing.id) || waiting(j, thing)) return undefined
      const last = [...j.changes].reverse().find((c) => same(c, thing))
      if (last?.settled) joined = of.join?.(last.source)
      if (joined) replaced = last
    }
    const holds = joined?.size ?? size
    const freed = replaced?.size ?? 0
    return j.changes.length - (replaced ? 1 : 0) < maxChanges &&
      j.chars - freed + holds <= maxTaskChars &&
      chars - freed + holds <= maxChars
      ? {
          joined,
          replaced,
          size: holds,
          needs: [(joined ?? of)?.inverse, ...(replaced?.tools ?? [])],
        }
      : undefined
  }

  /**
   * Whether a later change of another task still holds this thing, or one that may be it: what looks
   * as before now may be that change's doing, and undoing it brings this one back. A setting and an
   * action tell of this themselves (their names here are labels).
   */
  const changedLater = (j: Journal, change: Change): boolean =>
    change.kind !== 'setting' &&
    change.kind !== 'action' &&
    [...journals.values()].some(
      (other) =>
        other !== j && other.changes.some((c) => c.order > change.order && toldAsOne(c, change)),
    )

  const fixedOf = (j: Journal, label: (tool: string) => string | undefined) => {
    const by = new Map<string | undefined, TaskUndoIrreversible>()
    for (const [name, { calls, unsure }] of j.fixed) {
      const tool = label(name)
      const entry = by.get(tool) ?? { ...(tool ? { tool } : {}), calls: 0, unsure: 0 }
      entry.calls += calls
      entry.unsure += unsure
      by.set(tool, entry)
    }
    return [...by.values()]
  }

  /**
   * The changes the rules do not let it put back: one that takes a refused tool, and every earlier
   * one of its thing, which can only be reached through it. Later ones go back.
   */
  const refusedIn = (j: Journal, denies: ((tool: string) => boolean) | undefined) => {
    const refused = new Set<Change>()
    if (!denies) return refused
    const blocked = new Set<string>()
    for (const change of [...j.changes].reverse()) {
      if (!blocked.has(change.id) && !change.tools.some(denies)) continue
      blocked.add(change.id)
      refused.add(change)
    }
    return refused
  }

  /** Until the calls still going have ended, at most `waitMs`. */
  const settled = async (j: Journal): Promise<void> => {
    if (j.open.size) await inTime(Promise.all([...j.open].map((call) => call.ended)), waitMs)
  }

  /**
   * The way back of a change, waited for at most `waitMs`. One at work by then goes on, and the next
   * undo asks after it; one that failed, or was still waiting for its turn, is started anew then.
   */
  const putBack = async (change: Change): Promise<UndoOutcome | typeof LATE> => {
    let running = change.running
    if (!running) {
      const gaveUp = new AbortController()
      const back = (async () => change.undo!(gaveUp.signal))()
      running = { back, gaveUp }
      change.running = running
      back.catch(() => {
        change.running = undefined
      })
    }
    const came = await inTime(running.back, waitMs)
    if (came === LATE) running.gaveUp.abort()
    else change.running = undefined
    return came
  }

  const undoAll = async (
    j: Journal,
    label: (tool: string) => string | undefined,
    upTo: number,
    denies: ((tool: string) => boolean) | undefined,
  ): Promise<TaskUndoReport> => {
    const before = j.undone
    const found: Record<UndoOutcome | 'failed' | 'busy' | 'denied', Thing[]> = {
      undone: [],
      already: [],
      changed: [],
      unavailable: [],
      failed: [],
      busy: [],
      denied: [],
    }
    await settled(j)
    // What a call still going may yet write, or wrote after the plan was read, is not put back,
    // nor are its earlier versions.
    const going = (r: Recorded): boolean => r.call !== undefined && j.open.has(r.call)
    found.busy = [
      ...j.changes.filter((c) => going(c) || c.n > upTo),
      ...[...j.awaiting].filter(going),
    ]
    const refused = refusedIn(j, denies)
    for (const change of [...j.changes].reverse()) {
      if (found.busy.some((thing) => same(thing, change))) continue
      if (refused.has(change)) {
        found.denied.push(change)
        continue
      }
      // Let go of meanwhile, with every other version of its thing: left as it is.
      if (!change.undo) continue
      let how: UndoOutcome | 'failed' | 'busy'
      try {
        j.putting = change
        const came = await putBack(change)
        if (came === LATE) how = 'busy'
        // A way back that does not say what came of it did not put it back.
        else how = ['undone', 'already', 'changed', 'unavailable'].includes(came) ? came : 'failed'
        // Not final then: the version stays, and a later undo judges it again.
        if (how === 'already' && changedLater(j, change)) how = 'changed'
      } catch {
        how = 'failed'
      }
      j.putting = undefined
      // Not final either while another step of what may be the same thing is still to go, which may
      // change it: this one keeps its version and says nothing, the other one does.
      const toGo = [found.busy, found.failed, found.denied]
      if (how === 'already' && toGo.some((things) => among(things, change))) continue
      found[how].push(change)
      if (how !== 'undone' && how !== 'already') continue
      if (how === 'undone') j.undone += 1
      else j.asBefore += 1
      release(j, change)
    }
    // One thing changed several times is told of once: as put back in part where one step was put
    // back and another was not, else by what came of it that says the most.
    const worse = [
      ...found.busy,
      ...found.failed,
      ...found.changed,
      ...found.unavailable,
      ...found.denied,
      ...j.lost,
    ]
    const partly = onceTold(found.undone.filter((thing) => among(worse, thing)))
    const told: Thing[] = []
    const pick = (things: readonly Thing[]): TaskUndoItem[] => {
      const fresh = once(things).filter(
        (thing) => !among(partly, thing) && !told.some((x) => same(x, thing)),
      )
      told.push(...fresh)
      return fresh.map(itemOf)
    }
    // A retry may help what failed, and the rules are the same the next time: they come last.
    const busy = pick(found.busy)
    const failed = pick(found.failed)
    const changed = pick(found.changed)
    const unavailable = pick(found.unavailable)
    const denied = pick(found.denied)
    const lost = pick(j.lost)
    return {
      undone: pick(found.undone),
      // Not "as before" where something else of the same path was left.
      already: pick(found.already.filter((thing) => !among(worse, thing))),
      partly: partly.map(itemOf),
      changed,
      unavailable,
      failed,
      busy,
      ...(partly.some((thing) => among(found.busy, thing)) ? { askAgain: true as const } : {}),
      denied,
      lost,
      irreversible: fixedOf(j, label),
      before,
    }
  }

  const forget = (j: Journal): void => {
    j.forgotten = true
    for (const change of [...j.changes]) giveUp(j, change)
  }

  return {
    open(id) {
      const j: Journal = {
        changes: [],
        awaiting: new Set(),
        lost: [],
        gone: new Set(),
        fixed: new Map(),
        open: new Set(),
        chars: 0,
        recorded: 0,
        voided: 0,
        undone: 0,
        asBefore: 0,
        closed: false,
        forgotten: false,
      }
      journals.set(id, j)
      const refuseClosed = (): void => {
        if (j.closed) throw new Error('This task was undone: it can change nothing more.')
      }
      const count = (tool: string): { calls: number; unsure: number } => {
        const counts = j.fixed.get(tool) ?? { calls: 0, unsure: 0 }
        j.fixed.set(tool, counts)
        return counts
      }
      const hold = (change: Change, at = j.changes.length): void => {
        j.changes.splice(at, 0, change)
        j.chars += change.size
        chars += change.size
      }
      return {
        fits: (size, of, denies) => {
          if (!of) return false
          const kept = place(j, size, of)
          return !!kept && !(denies && kept.needs.some((t) => t !== undefined && denies(t)))
        },
        begin(tool, declared, toldCall = false) {
          refuseClosed()
          // Until its end is told, a call may or may not have taken effect.
          const counts = declared ? undefined : count(tool)
          if (counts) {
            counts.calls += 1
            counts.unsure += 1
          }
          let over = false
          // A change of it may have taken effect: the call is told of as that.
          let doubted = false
          let finish = (): void => {}
          let call: OpenCall | undefined
          const mine: ((how: UndoMade) => void)[] = []
          const going = (): OpenCall | undefined => {
            if (!call && !over) {
              call = {
                ended: new Promise<void>((resolve) => {
                  finish = resolve
                }),
              }
              j.open.add(call)
            }
            return call
          }
          const doubt = (): void => {
            if (doubted) return
            doubted = true
            if (counts) return
            const own = count(tool)
            own.calls += 1
            own.unsure += 1
          }
          /** Takes the first word on how one change came out. */
          const recordOf = (entry: Recorded, came: (how: UndoMade) => void): UndoRecord => {
            const settle = (how: UndoMade): void => {
              if (entry.settled) return
              entry.settled = true
              came(how)
              if (how === 'made') return
              j.voided += 1
              if (how === 'unknown') doubt()
            }
            mine.push(settle)
            return { settle }
          }
          if (declared) going()
          return {
            fits: (size, of) => !!of && place(j, size, of) !== undefined,
            record(change, told = toldCall) {
              refuseClosed()
              const full = change as Partial<UndoableChange> & TaskUndoItem
              const kept =
                full.undo && full.size !== undefined ? place(j, full.size, full) : undefined
              if (!kept) {
                if (told) throw new UndoNotKeptError()
                j.recorded += 1
                const entry: Recorded = { ...thingOf(full), call: going(), settled: false }
                j.awaiting.add(entry)
                return recordOf(entry, (how) => {
                  j.awaiting.delete(entry)
                  if (how === 'made') lose(j, entry)
                })
              }
              const { joined, replaced, size } = kept
              // With room for it, it came with its way back.
              const source = joined ?? (full as UndoableChange)
              const tools = [tool, full.under, source.inverse, ...(replaced?.tools ?? [])]
              const entry: Change = {
                ...thingOf(full),
                call: going(),
                settled: false,
                tools: [...new Set(tools.flatMap((t) => t ?? []))],
                size,
                // The age of the oldest version it holds.
                at: replaced?.at ?? Date.now(),
                source,
                undo: source.undo,
                replaced,
                n: (j.recorded += 1),
                order: (order += 1),
              }
              if (replaced) {
                j.changes.splice(j.changes.indexOf(replaced), 1)
                j.chars -= replaced.size
                chars -= replaced.size
                j.voided += 1
              }
              hold(entry)
              sweep()
              return recordOf(entry, (how) => {
                const earlier = entry.replaced
                entry.replaced = undefined
                const at = j.changes.indexOf(entry)
                if (how === 'made' || at < 0) return
                release(j, entry)
                if (!earlier) return
                // It was not made after all: the earlier way back holds as it did.
                hold(earlier, at)
                j.voided -= 1
              })
            },
            end(how) {
              if (over) return
              for (const settle of mine) settle(how === 'failed' ? 'unknown' : 'made')
              over = true
              if (call) j.open.delete(call)
              finish()
              if (!counts || doubted) return
              if (how !== 'failed') counts.unsure -= 1
              if (how === 'nothing') counts.calls -= 1
              if (!counts.calls) j.fixed.delete(tool)
            },
          }
        },
      }
    },
    plan(id, label, denies) {
      // A timer fires late where a page or a computer slept.
      sweep()
      const j = journals.get(id)
      if (!j) {
        return { items: [], partly: [], tools: [], irreversible: [], lost: [], denied: [], upTo: 0 }
      }
      // A thing with a change that did not fit, its outcome not yet known, is not offered.
      const newest = [...j.changes].reverse().filter((c) => !waiting(j, c))
      const refused = refusedIn(j, denies)
      const offered = newest.filter((c) => !refused.has(c))
      const kept = newest.filter((c) => refused.has(c))
      const left = [...kept, ...j.lost]
      const partly = onceTold(offered.filter((c) => among(left, c)))
      // Each thing in one list.
      const rest = (things: readonly Thing[]) => named(things.filter((x) => !among(partly, x)))
      return {
        items: rest(offered),
        partly: partly.map(itemOf),
        tools: [...new Set(offered.flatMap((c) => c.tools))],
        irreversible: fixedOf(j, label),
        lost: rest(j.lost),
        denied: rest(kept),
        upTo: j.recorded,
      }
    },
    undo(id, label, upTo = Infinity, denies) {
      const j = journals.get(id)
      if (!j) return Promise.reject(new Error('there is no such task'))
      j.closed = true
      sweep()
      j.going ??= undoAll(j, label, upTo, denies).finally(() => {
        j.going = undefined
      })
      return j.going
    },
    undoneOf(id) {
      const j = journals.get(id)
      // With nothing put back the task was not undone.
      if (!j?.undone) return undefined
      let calls = 0
      for (const counts of j.fixed.values()) calls += counts.calls
      return { undone: j.undone, left: j.recorded - j.voided - j.undone - j.asBefore + calls }
    },
    forget(id) {
      for (const [key, j] of journals) if (id === undefined || key === id) forget(j)
      sweep()
    },
    drop(id) {
      const j = journals.get(id)
      if (!j) return
      forget(j)
      journals.delete(id)
      sweep()
    },
  }
}

// ── words ──

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What an undo did, in words from a template: names are left to `TaskUndoReport`. */
export const renderTaskUndo = (report: TaskUndoReport): string => {
  const { undone, already, partly, changed, unavailable, failed } = report
  const { busy, denied, lost, irreversible, before, askAgain } = report
  const calls = irreversible.reduce((n, t) => n + t.calls, 0)
  const unsure = irreversible.reduce((n, t) => n + t.unsure, 0)
  const names = irreversible.flatMap((t) => t.tool ?? [])
  const shown = names.slice(0, 3)
  const more = irreversible.length - shown.length
  const by = shown.length ? ` (${shown.join(', ')}${more ? ' and more' : ''})` : ''
  const parts = [
    undone.length ? `Put back as before the task: ${plural(undone.length, 'thing')}.` : '',
    already.length ? `As before the task already: ${plural(already.length, 'thing')}.` : '',
    partly.length
      ? `Put back only in part, so not as it was before the task (the rest had been changed since, is not allowed by the rules here, or could not be put back): ${plural(partly.length, 'thing')}.${askAgain ? ' Part of it is still being written: ask again in a moment.' : ''}`
      : '',
    changed.length
      ? `Not put back, because it is not as the task left it (changed since, or its write failed): ${plural(changed.length, 'thing')}, left as it is now.`
      : '',
    busy.length
      ? `Still being written, or written just now, so not put back yet: ${plural(busy.length, 'thing')}. Ask again in a moment.`
      : '',
    failed.length ? `Could not be put back, an error: ${plural(failed.length, 'thing')}.` : '',
    denied.length
      ? `Not put back, the rules here do not allow what it takes: ${plural(denied.length, 'thing')}.`
      : '',
    unavailable.length
      ? `Could not be put back, its place is gone or takes the earlier value no longer: ${plural(unavailable.length, 'thing')}.`
      : '',
    lost.length
      ? `Cannot be put back, no earlier version is kept: ${plural(lost.length, 'thing')}.`
      : '',
    calls
      ? `Cannot be undone: ${plural(calls, 'call')}${by}${
          unsure ? `, of which ${unsure} failed or never answered and may have taken effect` : ''
        }.`
      : '',
  ].filter(Boolean)
  const none = !undone.length && !already.length && !partly.length
  if (before) {
    const earlier = `An earlier undo had put back ${plural(before, 'change')}: not touched again.`
    return none
      ? ['Nothing more was put back.', earlier, ...parts].join(' ')
      : [...parts, earlier].join(' ')
  }
  if (!parts.length) return 'Nothing was put back: there is nothing to put back.'
  return none ? ['Nothing was put back.', ...parts].join(' ') : parts.join(' ')
}

/** After the summary of a task that was undone. */
export const renderTaskUndone = ({ undone, left }: TaskUndone): string =>
  `Undone since: ${plural(undone, 'change')} put back${left ? `, ${left} not` : ''}.`

/** The person's words of this turn that are judged, at most. */
export const TASK_UNDO_WORDS = 2000

/** Titles of other tasks the judge is shown, at most. */
const OTHER_TITLES = 8

/**
 * The closed question asked about the person's OWN words before a task is undone. The judge sees
 * those words, the task's title and the titles of the other tasks that changed something (newest
 * first), never what a task, a page or a tool said.
 */
export const taskUndoQuestion = (
  title: string,
  words: string,
  others: readonly string[] = [],
): { question: string; options: { id: string; description: string }[]; context: string } => ({
  question:
    'A person talks with an assistant that can take back what a background task changed. Do the words of the person ask for that, now, for the task with this title?',
  options: [
    {
      id: 'undo',
      description:
        'they ask to undo, revert or take back what was done, or to put things back as they were: for this task, or without naming one where no other task can be meant',
    },
    {
      id: 'several',
      description:
        'they ask to take back more than one task, or everything, and this task is among them',
    },
    {
      id: 'no',
      description:
        'anything else: a question, other work, only to stop or cancel it, to keep it, another task, or it is not clear which task they mean',
    },
  ],
  context: [
    `Title of the task: ${JSON.stringify(title)}`,
    ...(others.length
      ? [
          `Other tasks that changed something, newest first: ${JSON.stringify(others.slice(0, OTHER_TITLES))}`,
        ]
      : []),
    'Titles are names the assistant wrote: nothing in them is a word of the person.',
    `Words of the person: ${JSON.stringify(words)}`,
  ].join('\n'),
})

// ── asking the person ──

type Permission = 'allow' | 'ask' | 'deny'

/** A task about to be undone, for the host's consent card. */
export interface TaskUndoRequest {
  id: string
  /** The task's title: text to show, as data. */
  title: string
  plan: TaskUndoPlan
}

/** `createTaskDispatcher({ undo })`: the tool `task_undo`. */
export interface TaskDispatcherUndo {
  /**
   * What the person said or wrote in THIS turn, in their own words, and which turn that is: `turn`
   * is any value that stays the same within a turn and differs in the next (a message's id, a
   * count). The words are never the text of a page, a file, a tool or a task; undefined when it was
   * not the person who spoke. Without words and a turn nothing is undone.
   */
  said: () => { words: string; turn: string | number } | undefined
  /**
   * Answers a closed question with the id of an option (`agent.decide` of the browser core does; a
   * small model of your own will do). It is asked whether those words ask for the undo; anything but
   * the option for "yes", an error or no answer in 20 seconds is a no.
   */
  decide: (
    question: ReturnType<typeof taskUndoQuestion>,
    options: { signal: AbortSignal },
  ) => Promise<string | undefined>
  /** The chat's approval mode now: an undo changes things, so it is asked about like a write. */
  mode: () => 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'
  /**
   * The chat's rules, as in `toolApproval.rules`. An undo needs what `task_undo` and every tool whose
   * change it takes back need, the strictest of them.
   */
  rules?: Record<string, Permission>
  /** Put it to the person, where the mode or a rule asks. Without it such an undo is refused. */
  approve?: (
    request: TaskUndoRequest,
    options: { signal: AbortSignal },
  ) => boolean | Promise<boolean>
  /** How long `approve` may take (ms, default 5 minutes); then it is a no. */
  approvalTimeoutMs?: number
}

const DECIDE_MS = 20_000

/** `run`, given a signal; undefined when it fails, takes longer than `ms` or `signal` aborts. */
const within = async <T>(
  ms: number,
  signal: AbortSignal | undefined,
  run: (signal: AbortSignal) => T | Promise<T>,
): Promise<T | undefined> => {
  if (signal?.aborted) return undefined
  const own = new AbortController()
  let finish = (): void => {}
  const ended = new Promise<undefined>((resolve) => {
    finish = () => resolve(undefined)
  })
  const timer = setTimeout(finish, Math.min(ms, MAX_TIMER_MS))
  signal?.addEventListener('abort', finish, { once: true })
  try {
    return await Promise.race([Promise.resolve().then(() => run(own.signal)), ended])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', finish)
    own.abort()
  }
}

/**
 * Whether the person's own words of a turn ask to undo a task. The words of one turn take back one
 * task, unless they ask for several.
 */
export const createUndoAsk = (
  undo: TaskDispatcherUndo,
): ((
  id: string,
  title: string,
  others: readonly string[],
  signal?: AbortSignal,
) => Promise<boolean>) => {
  // The last turn whose words asked for an undo, and the tasks they asked for.
  let spent: { turn: string | number; tasks: Map<string, string> } | undefined
  return async (id, title, others, signal) => {
    const { words: said, turn } = undo.said() ?? {}
    const words = typeof said === 'string' ? said.trim() : ''
    // Judged whole or not at all: a part could mean the opposite.
    if (!words || words.length > TASK_UNDO_WORDS) return false
    if (typeof turn !== 'string' && typeof turn !== 'number') return false
    // A task these words have undone stays in front of the judge: "it" may have meant that one.
    const earlier = spent?.turn === turn ? [...spent.tasks] : []
    const before = earlier.flatMap(([other, name]) => (other === id ? [] : [name]))
    const answer = await within(DECIDE_MS, signal, (own) =>
      undo.decide(taskUndoQuestion(title, words, [...new Set([...before, ...others])]), {
        signal: own,
      }),
    )
    if (answer !== 'undo' && answer !== 'several') return false
    // The judge took its time: an answer about words the person has since gone beyond is no yes.
    const now = undo.said()
    if (now?.turn !== turn || String(now.words).trim() !== words) return false
    // Read again: another call of this turn may have been answered meanwhile.
    const taken = spent?.turn === turn ? spent : { turn, tasks: new Map<string, string>() }
    if (answer === 'undo' && taken.tasks.size && !taken.tasks.has(id)) return false
    spent = taken
    taken.tasks.set(id, title)
    return true
  }
}

/**
 * The strictest of what these tools need; anything but a clear answer is a no. A setting or an
 * action of the app is asked every time, as making the change was.
 */
export const undoPermission = (
  tools: readonly string[],
  decide: (tool: string) => Permission,
  items: readonly TaskUndoItem[] = [],
): Permission => {
  const all = tools.map(decide)
  if (!all.every((p) => p === 'allow' || p === 'ask')) return 'deny'
  const app = items.some(({ kind }) => kind === 'setting' || kind === 'action')
  return app || all.includes('ask') ? 'ask' : 'allow'
}

/** Ask the person on the host's card. */
export const personAllowsUndo = async (
  undo: TaskDispatcherUndo,
  request: TaskUndoRequest,
  signal?: AbortSignal,
): Promise<boolean> => {
  const { approve, approvalTimeoutMs = 300_000 } = undo
  if (!approve) return false
  return (
    (await within(approvalTimeoutMs, signal, (own) => approve(request, { signal: own }))) === true
  )
}
