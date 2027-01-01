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
   * Compare what is there now with what this change left, and put the version before back. Only when
   * they are the same: anything else is `'changed'`.
   */
  undo: () => UndoOutcome | Promise<UndoOutcome>
}

/** Whether saved versions of this many characters fit now. */
export interface UndoRoom {
  fits(size: number): boolean
}

/** What a tool marked with `withUndo` reports its changes to (`toolUndoOf(options)`). */
export interface ToolUndo extends UndoRoom {
  /**
   * Tell of one change, BEFORE it is made. Without `undo`, or when it does not fit, it is counted as
   * one that cannot be undone. `told`: a person allowed the change having been told that it can be
   * undone - then one that no longer fits throws, and nothing must be done.
   */
  record(change: UndoableChange | TaskUndoItem, told?: boolean): void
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
  /** How long an undo waits for a call that is still going (ms, default 10 000). */
  waitMs?: number
}

/** What an undo of a task would do: for the host's consent card. */
export interface TaskUndoPlan {
  /** What it would try to put back, each once, the last changed first. */
  items: TaskUndoItem[]
  /** The names of the tools that made those changes: for the consent rules, never for a model. */
  tools: string[]
  /** What cannot be undone, by tool. */
  irreversible: TaskUndoIrreversible[]
  /** Changes whose saved version was not kept (too large, too many) or is no longer (too old). */
  lost: TaskUndoItem[]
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
  /** A call that changes it has not ended yet: not touched; another undo tries again. */
  busy: TaskUndoItem[]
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

/** Lost changes named; the others count under the last name. */
const LOST_NAMED = 200
const MAX_TIMER_MS = 2 ** 31 - 1

/** A call that changes something and has not ended: its tool is marked `withUndo`, or it recorded. */
interface OpenCall {
  ended: Promise<void>
}

interface Change extends TaskUndoItem {
  tool: string
  under?: string | undefined
  /** The call that made it. */
  call: OpenCall | undefined
  size: number
  at: number
  undo: (() => UndoOutcome | Promise<UndoOutcome>) | undefined
  /** Its number among the changes of the task, from 1. */
  n: number
  /** The same among the changes of all tasks of the board. */
  order: number
}

interface Journal {
  /** In the order they were made: those that can still be undone. */
  changes: Change[]
  lost: TaskUndoItem[]
  /** Every thing with a version that is not kept, past the ones named too. */
  gone: Set<string>
  fixed: Map<string, { calls: number; unsure: number }>
  open: Set<OpenCall>
  chars: number
  /** Changes recorded in all. */
  recorded: number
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
  plan(id: string, label: (tool: string) => string | undefined): TaskUndoPlan
  /**
   * Undo the task: its run is over. A second call while one goes on gets the same answer. `upTo`:
   * of the plan the person was asked about.
   */
  undo(
    id: string,
    label: (tool: string) => string | undefined,
    upTo?: number,
  ): Promise<TaskUndoReport>
  /** Set once an undo was made. */
  undoneOf(id: string): TaskUndone | undefined
  /** Let go of the saved versions of a task (of all, without an id) and keep none for it later. */
  forget(id?: string): void
  /** The board no longer has the task. */
  drop(id: string): void
}

const same = (a: TaskUndoItem, b: TaskUndoItem): boolean => a.kind === b.kind && a.name === b.name
const keyOf = ({ kind, name }: TaskUndoItem): string => `${kind}\n${name}`
const itemOf = ({ kind, name }: TaskUndoItem): TaskUndoItem => ({ kind, name })
const once = (items: readonly TaskUndoItem[]): TaskUndoItem[] =>
  items.filter((item, i) => items.findIndex((x) => same(x, item)) === i).map(itemOf)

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

  const lose = (j: Journal, item: TaskUndoItem): void => {
    j.gone.add(keyOf(item))
    if (j.lost.length < LOST_NAMED) j.lost.push(itemOf(item))
    else j.lost[LOST_NAMED - 1] = { kind: 'other', name: 'others' }
  }
  /** Let go of one saved version. */
  const release = (j: Journal, change: Change): void => {
    const at = j.changes.indexOf(change)
    if (at < 0) return
    j.changes.splice(at, 1)
    j.chars -= change.size
    chars -= change.size
    change.undo = undefined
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
        if (change.at > oldest) break
        giveUp(j, change)
      }
    }
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    const next = Math.min(...[...journals.values()].flatMap((j) => j.changes[0]?.at ?? []))
    if (!Number.isFinite(next)) return
    timer = setTimeout(sweep, Math.min(Math.max(next + maxAgeMs - Date.now(), 1), MAX_TIMER_MS))
    // In Node the timer must not keep the process alive.
    ;(timer as { unref?: () => void }).unref?.()
  }
  const fits = (j: Journal, size: number): boolean =>
    !j.closed &&
    !j.forgotten &&
    j.changes.length < maxChanges &&
    size >= 0 &&
    j.chars + size <= maxTaskChars &&
    chars + size <= maxChars

  /**
   * Whether a later change of another task still holds this thing: what looks as before now may be
   * that change's doing, and undoing it brings this one back. A setting and an action tell of this
   * themselves (their names here are labels).
   */
  const changedLater = (j: Journal, change: Change): boolean =>
    change.kind !== 'setting' &&
    change.kind !== 'action' &&
    [...journals.values()].some(
      (other) =>
        other !== j && other.changes.some((c) => c.order > change.order && same(c, change)),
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

  /** Until the calls still going have ended, at most `waitMs`. */
  const settled = async (j: Journal): Promise<void> => {
    if (!j.open.size) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all([...j.open].map((call) => call.ended)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.min(waitMs, MAX_TIMER_MS))
      }),
    ])
    clearTimeout(timer)
  }

  const undoAll = async (
    j: Journal,
    label: (tool: string) => string | undefined,
    upTo: number,
  ): Promise<TaskUndoReport> => {
    const before = j.undone
    const found: Record<UndoOutcome | 'failed' | 'busy', TaskUndoItem[]> = {
      undone: [],
      already: [],
      changed: [],
      unavailable: [],
      failed: [],
      busy: [],
    }
    await settled(j)
    // What a call still going may yet write, or wrote after the plan was read, is not put back,
    // nor are its earlier versions.
    found.busy = j.changes.filter((c) => (c.call && j.open.has(c.call)) || c.n > upTo).map(itemOf)
    for (const change of [...j.changes].reverse()) {
      if (found.busy.some((item) => same(item, change))) continue
      // With a version that is not kept (let go of meanwhile too), an older or a newer one is no
      // way back: the thing is left as it is.
      if (!change.undo || j.gone.has(keyOf(change))) continue
      let how: UndoOutcome | 'failed'
      try {
        j.putting = change
        how = await change.undo()
        // Not final then: the version stays, and a later undo judges it again.
        if (how === 'already' && changedLater(j, change)) how = 'changed'
      } catch {
        how = 'failed'
      }
      j.putting = undefined
      found[how].push(itemOf(change))
      if (how !== 'undone' && how !== 'already') continue
      if (how === 'undone') j.undone += 1
      else j.asBefore += 1
      release(j, change)
    }
    // One thing changed several times is told of once: as put back in part where one step was put
    // back and another was not, else by the worst that came of it.
    const told: TaskUndoItem[] = []
    const pick = (items: readonly TaskUndoItem[]): TaskUndoItem[] => {
      const fresh = once(items).filter((item) => !told.some((x) => same(x, item)))
      told.push(...fresh)
      return fresh
    }
    const worse = [
      ...found.busy,
      ...found.failed,
      ...found.changed,
      ...found.unavailable,
      ...j.lost,
    ]
    const partly = pick(found.undone.filter((item) => worse.some((x) => same(x, item))))
    const busy = pick(found.busy)
    const failed = pick(found.failed)
    const changed = pick(found.changed)
    const unavailable = pick(found.unavailable)
    const lost = pick(j.lost)
    return {
      undone: pick(found.undone),
      already: pick(found.already),
      partly,
      changed,
      unavailable,
      failed,
      busy,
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
        lost: [],
        gone: new Set(),
        fixed: new Map(),
        open: new Set(),
        chars: 0,
        recorded: 0,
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
      return {
        fits: (size) => fits(j, size),
        begin(tool, declared, toldCall = false) {
          refuseClosed()
          // Until its end is told, a call may or may not have taken effect.
          const counts = declared ? undefined : count(tool)
          if (counts) {
            counts.calls += 1
            counts.unsure += 1
          }
          let over = false
          let finish = (): void => {}
          let call: OpenCall | undefined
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
          if (declared) going()
          return {
            fits: (size) => fits(j, size),
            record(change, told = toldCall) {
              refuseClosed()
              const { undo, size, under } = change as Partial<UndoableChange>
              if (undo && size !== undefined && fits(j, size)) {
                j.changes.push({
                  ...itemOf(change),
                  tool,
                  under,
                  call: going(),
                  size,
                  at: Date.now(),
                  undo,
                  n: (j.recorded += 1),
                  order: (order += 1),
                })
                j.chars += size
                chars += size
                if (j.changes.length === 1) sweep()
                return
              }
              if (told) throw new UndoNotKeptError()
              j.recorded += 1
              lose(j, change)
            },
            end(how) {
              if (over) return
              over = true
              if (call) j.open.delete(call)
              finish()
              if (!counts) return
              if (how !== 'failed') counts.unsure -= 1
              if (how === 'nothing') counts.calls -= 1
              if (!counts.calls) j.fixed.delete(tool)
            },
          }
        },
      }
    },
    plan(id, label) {
      // A timer fires late where a page or a computer slept.
      sweep()
      const j = journals.get(id)
      if (!j) return { items: [], tools: [], irreversible: [], lost: [], upTo: 0 }
      // A thing with a version that is not kept is left as it is: it is not offered.
      const newest = [...j.changes].reverse().filter((c) => !j.gone.has(keyOf(c)))
      return {
        items: once(newest),
        tools: [...new Set(newest.flatMap((c) => (c.under ? [c.tool, c.under] : [c.tool])))],
        irreversible: fixedOf(j, label),
        lost: once(j.lost),
        upTo: j.recorded,
      }
    },
    undo(id, label, upTo = Infinity) {
      const j = journals.get(id)
      if (!j) return Promise.reject(new Error('there is no such task'))
      j.closed = true
      sweep()
      j.going ??= undoAll(j, label, upTo).finally(() => {
        j.going = undefined
      })
      return j.going
    },
    undoneOf(id) {
      const j = journals.get(id)
      if (!j?.undone && !(j?.closed && !j.going)) return undefined
      let calls = 0
      for (const counts of j.fixed.values()) calls += counts.calls
      const left = j.recorded - j.undone - j.asBefore + calls
      return j.undone + left ? { undone: j.undone, left } : undefined
    },
    forget(id) {
      for (const [key, j] of journals) if (id === undefined || key === id) forget(j)
    },
    drop(id) {
      const j = journals.get(id)
      if (!j) return
      forget(j)
      journals.delete(id)
    },
  }
}

// ── words ──

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What an undo did, in words from a template: names are left to `TaskUndoReport`. */
export const renderTaskUndo = (report: TaskUndoReport): string => {
  const { undone, already, partly, changed, unavailable, failed } = report
  const { busy, lost, irreversible, before } = report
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
      ? `Put back only in part, so not as it was before the task (the rest had been changed since, or could not be put back): ${plural(partly.length, 'thing')}.`
      : '',
    changed.length
      ? `Not put back, because it is not as the task left it (changed since, or its write failed): ${plural(changed.length, 'thing')}, left as it is now.`
      : '',
    busy.length
      ? `Still being written, or written just now, so not put back yet: ${plural(busy.length, 'thing')}. Ask again in a moment.`
      : '',
    failed.length ? `Could not be put back, an error: ${plural(failed.length, 'thing')}.` : '',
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
        'they ask to undo, revert, cancel or take back what was done, or to put things back as they were: for this task, or without naming one where no other task can be meant',
    },
    {
      id: 'several',
      description:
        'they ask to take back more than one task, or everything, and this task is among them',
    },
    {
      id: 'no',
      description:
        'anything else: a question, other work, only to stop, to keep it, another task, or it is not clear which task they mean',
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
