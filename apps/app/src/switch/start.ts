// The start of a build with the storage switch: which side this page is on, and the move on the
// way there. What it asks of the browser comes in as `StartEnv` (`env.ts` is the real one), what it
// shows as `Screen`s (`SwitchScreen.tsx`), so the order of it is tested without either
// (`tests/switch-start.test.ts`).
import type { StorageBackend } from '@dudko.dev/agent-store-indexeddb'
import {
  type AddSeen,
  MoveDetached,
  MoveHalfMade,
  MoveNoRoom,
  MoveUnavailable,
  OLD_DATABASES,
  type MoveOptions,
} from '@dudko.dev/agent-store-indexeddb/move'
import { decide, type Flag, type Plan } from './decide.ts'
import type { OldFound } from './probe.ts'

/** Why this start is on the old data: said by the banner there. */
export type Why =
  | 'noRoom'
  | 'noEstimate'
  | 'ranOut'
  | 'noLocks'
  /** Another tab is on the old data: it has to be closed for the move. */
  | 'otherTab'
  | 'failed'
  | 'wontOpen'

export type Screen =
  /** `done`: how much of the move is, 0 to 1. */
  | { kind: 'moving'; resumed: boolean; done?: number }
  /**
   * Another tab of the app is moving the data, or answering a question about it. `notNow`: where
   * this page can go on with the data as it is (nothing is moving yet).
   */
  | { kind: 'waiting-tab'; notNow?: () => void }
  /**
   * An older tab holds an old database open. No way on from here but closing it: the browser keeps
   * the upgrade asked for in line, and every later open of that database waits behind it - this
   * page's and any other's.
   */
  | { kind: 'close-tabs' }
  | { kind: 'waiting-run'; notNow: () => void }
  | { kind: 'gone'; answer: (answer: 'restore' | 'empty') => void }
  | { kind: 'ask-copy'; changed: number | undefined; answer: (a: 'bring' | 'empty') => void }
  | { kind: 'ask-wiped'; answer: (answer: 'delete' | 'keep') => void }
  /** `halfMade`: a database of the old data lacks a part of itself, and nothing of it was changed. */
  | { kind: 'error'; retry: () => void; remove: () => void; halfMade?: boolean }
  /** "Delete everything" could not delete all of it yet. */
  | { kind: 'delete-held'; retry: () => void }

export type Show = (screen: Screen) => void

export interface StartEnv {
  flag: { read(): Flag; write(flag: Flag): void }
  /** The new store, opened (made where there is none). */
  openStore(): Promise<StorageBackend>
  /** Closed and deleted: a later `openStore` makes a new one. */
  deleteStore(): Promise<void>
  isComplete(backend: StorageBackend): Promise<boolean>
  markComplete(backend: StorageBackend): Promise<unknown>
  /** `countRecords`: whether to look for records in the old stores (`probeOld`). */
  probe(options: { countRecords: boolean }): Promise<OldFound>
  newestOfOld(): Promise<number | undefined>
  /**
   * The old databases named raised as the move raises them, with their stores; one raised already
   * that lacks a store is made again where it has no record, and refused where it has.
   */
  raiseOld(versions: Readonly<Record<string, number>>, blocked?: () => void): Promise<void>
  /**
   * What the old databases named hold added to a store whose move is complete; with `seen`, the
   * answer of an earlier call, only what is new or changed since that one looked.
   */
  addOld(
    backend: StorageBackend,
    versions: Readonly<Record<string, number>>,
    seen?: AddSeen,
  ): Promise<AddSeen>
  move(options: Omit<MoveOptions, 'parseSkill'>): Promise<unknown>
  /** Whether the browser has Web Locks: without them nothing is moved. */
  hasLocks: boolean
  /** Whether a tab of this origin is writing an answer. */
  answerRunning(): Promise<boolean>
  /** Held by a tab on the old data for its life; resolves once held, with the way to let go. */
  holdOldData(): Promise<() => void>
  /** The old data to oneself; null where a tab is on it. */
  takeOldData(): Promise<(() => void) | null>
  /** Whether a tab has the old data to itself: it is being moved. */
  oldDataTaken(): Promise<boolean>
  /** Resolves once no tab is moving: at once where none is. */
  afterMove(): Promise<void>
  /** One tab at a time answers a question: run `act` alone, after telling `waiting` if need be. */
  alone<T>(waiting: () => void, act: () => Promise<T>): Promise<T>
  /** `held`: not everything is gone in time (`state/wipe.ts`); it finishes when it can. */
  deleteEverything(held?: () => void): Promise<void>
  sleep(ms: number): Promise<void>
  /** `act` in `ms`, unless what is returned is called first. */
  after(ms: number, act: () => void): () => void
  reload(): void
  /** "Not now", kept for this tab over one load: it stays on the data as it is. */
  stay: { keep(): void; take(): boolean }
  /**
   * That a move ran out of room part way, kept on the device until "Try again": the check of room
   * let it through and would again, so a start that tried by itself would repeat it every time.
   */
  ranOut: { read(): boolean; write(on: boolean): void }
  /** True the first time it is asked in this tab. */
  once(what: 'detached'): boolean
}

export type Started =
  | { side: 'new'; backend: StorageBackend; restore?: boolean }
  | { side: 'old'; why?: Why; versions: Readonly<Record<string, number>> }

/** How often the run being waited for is looked at, and how long its chat is given to be saved. */
export const ANSWER_POLL_MS = 500
export const SAVE_GRACE_MS = 3000

class AnswerRunning extends Error {}
class OtherTab extends Error {}

interface Look {
  flag: Flag
  backend: StorageBackend | null
  old: OldFound
  plan: Plan
}

const NOTHING_FOUND: OldFound = {
  data: { raised: false, previous: false, records: false },
  versions: {},
  left: false,
  halfMade: [],
}

const look = async (env: StartEnv): Promise<Look> => {
  const flag = env.flag.read()
  let backend: StorageBackend | null = null
  let marker = false
  try {
    backend = await env.openStore()
    marker = await env.isComplete(backend)
  } catch {
    backend = null
  }
  let old: OldFound
  try {
    old = await env.probe({ countRecords: !marker })
  } catch {
    // The old data cannot be looked at, so nothing is concluded from it.
    const plan: Plan = marker ? 'new' : flag === 'moved' ? 'error' : 'old'
    return { flag, backend, old: NOTHING_FOUND, plan }
  }
  const store = backend ? { marker } : null
  const plan = decide({ flag, store, old: old.data, left: old.left })
  return { flag, backend, old, plan }
}

const newSide = (env: StartEnv, backend: StorageBackend, restore?: boolean): Started => {
  env.flag.write('moved')
  env.ranOut.write(false)
  return { side: 'new', backend, ...(restore ? { restore } : {}) }
}

/**
 * On the old data: the lock of those tabs is held for the life of the page (a move takes it alone),
 * after which the device is looked at again - another tab's move may have ended while this waited.
 */
const oldSide = async (env: StartEnv, show: Show, why?: Why): Promise<Started> => {
  let release: (() => void) | undefined
  if (env.hasLocks) {
    const slow = setTimeout(() => show({ kind: 'waiting-tab' }), ANSWER_POLL_MS)
    try {
      release = await env.holdOldData()
    } finally {
      clearTimeout(slow)
    }
  }
  const now = await look(env)
  if (now.plan === 'new' && now.backend) {
    release?.()
    return newSide(env, now.backend)
  }
  if (now.plan === 'error') {
    release?.()
    return stuck(env, show)
  }
  return { side: 'old', ...(why ? { why } : {}), versions: now.old.versions }
}

/** Once no tab is writing an answer (and its chat had time to be saved): true. "Not now": false. */
const answersDone = async (env: StartEnv, show: Show): Promise<boolean> => {
  if (!(await env.answerRunning())) return true
  let notNow = () => {}
  const refused = new Promise<'not-now'>((resolve) => {
    notNow = () => resolve('not-now')
  })
  show({ kind: 'waiting-run', notNow })
  const pause = async (ms: number) => (await Promise.race([refused, env.sleep(ms)])) !== 'not-now'
  for (;;) {
    if (!(await pause(ANSWER_POLL_MS))) return false
    if (await env.answerRunning()) continue
    if (!(await pause(SAVE_GRACE_MS))) return false
    if (!(await env.answerRunning())) return true
  }
}

const whyOf = (error: unknown): Why => {
  if (error instanceof MoveNoRoom) return error.reason
  if (error instanceof MoveUnavailable) return 'noLocks'
  if (error instanceof OtherTab) return 'otherTab'
  return 'failed'
}

interface Moving {
  /** A move that was cut short goes on. */
  resumed: boolean
  /** Whether to note `moving` before the first version is raised (not where the note is `moved`). */
  note: boolean
}

const move = async (
  env: StartEnv,
  show: Show,
  backend: StorageBackend,
  { resumed, note }: Moving,
): Promise<Started> => {
  if (!env.hasLocks) return oldSide(env, show, 'noLocks')
  const moving: Screen = { kind: 'moving', resumed }
  let current = backend
  for (;;) {
    if (!(await answersDone(env, show))) return oldSide(env, show)
    let release: (() => void) | null = null
    let stopWaiting = () => {}
    try {
      let done = 0
      show({ ...moving, done })
      await env.move({
        backend: current,
        // Under the move's lock, after the room check and before anything is changed.
        freezeOldTabs: async () => {
          stopWaiting()
          // Not waited for in here: every other tab would wait behind the move's lock.
          if (await env.answerRunning()) throw new AnswerRunning()
          release = await env.takeOldData()
          if (!release) throw new OtherTab()
          if (note) env.flag.write('moving')
          show({ ...moving, done })
        },
        discard: async () => {
          await env.deleteStore()
          current = await env.openStore()
          return current
        },
        hooks: {
          onWaiting: () => {
            stopWaiting = behind(env, show, note)
          },
          onBlocked: () => show({ kind: 'close-tabs' }),
          onUnblocked: () => show({ ...moving, done }),
          onWork: (fraction) => show({ ...moving, done: (done = fraction) }),
        },
      })
      return newSide(env, current)
    } catch (error) {
      // Given back before the old side asks for its share of it.
      ;(release as (() => void) | null)?.()
      release = null
      if (error instanceof AnswerRunning) continue
      console.warn('[app] the data was not moved', error)
      // Neither side can be used over such a database: said, with nothing changed.
      if (error instanceof MoveHalfMade) throw error
      // Deleted or upgraded from outside: what this page saw of the old data no longer holds, and
      // going on with it would make deleted databases again. Looked at anew, once.
      if (error instanceof MoveDetached && env.once('detached')) {
        env.reload()
        return new Promise<never>(() => {})
      }
      if (error instanceof MoveNoRoom && error.reason === 'ranOut') env.ranOut.write(true)
      return oldSide(env, show, whyOf(error))
    } finally {
      stopWaiting()
      ;(release as (() => void) | null)?.()
    }
  }
}

/** An answer from the person: the screen's buttons settle it. */
const asked = <A>(show: Show, screen: (answer: (a: A) => void) => Screen): Promise<A> =>
  new Promise<A>((resolve) => show(screen(resolve)))

/**
 * What a person's answer does, one tab at a time. Another tab may have answered meanwhile: then
 * what it did stands, and the start is made again (outside the lock: that may ask in its turn).
 */
const answered = async (
  env: StartEnv,
  show: Show,
  plan: Plan,
  act: (now: Look) => Promise<Started>,
): Promise<Started> => {
  const out = await env.alone(
    () => show({ kind: 'waiting-tab' }),
    async () => {
      const now = await look(env)
      return now.plan === plan ? { done: await act(now) } : { now }
    },
  )
  return 'done' in out ? out.done! : follow(env, show, out.now)
}

/** This page is loaded again, onto the data as it is. */
const leave = (env: StartEnv) => {
  env.stay.keep()
  env.reload()
}

/**
 * Waiting behind another tab's move. While that one has not taken the old data yet, nothing is
 * moving and this page may go on with it: looked at again and again. What is returned stops it.
 */
const behind = (env: StartEnv, show: Show, safe: boolean): (() => void) => {
  let on = true
  let cancel = () => {}
  const look = async () => {
    const taken = await env.oldDataTaken().catch(() => true)
    if (!on) return
    show({
      kind: 'waiting-tab',
      ...(safe && !taken ? { notNow: () => leave(env) } : {}),
    })
    cancel = env.after(ANSWER_POLL_MS, () => void look())
  }
  show({ kind: 'waiting-tab' })
  void look()
  return () => {
    on = false
    cancel()
  }
}

/** "Delete everything" from a screen of the start: said where not all of it goes in time. */
export const wipe = (env: StartEnv, show: Show): Promise<void> =>
  env.deleteEverything(() => show({ kind: 'delete-held', retry: () => void wipe(env, show) }))

/** The person cannot be served from either side. */
const stuck = (env: StartEnv, show: Show): Promise<never> => {
  show({ kind: 'error', retry: env.reload, remove: () => void wipe(env, show) })
  return new Promise<never>(() => {})
}

/**
 * A question, or the error screen, from a look made in the middle of another tab's move (two tabs
 * started together: the databases raised, its note or its marker not seen yet) would be a wrong
 * one. So once no tab is moving, another look. Without Web Locks nothing is moved.
 */
const settled = async (env: StartEnv, show: Show, found: Look): Promise<Look> => {
  const { plan } = found
  if (!env.hasLocks || plan === 'new' || plan === 'move' || plan === 'old') return found
  const cancel = env.after(ANSWER_POLL_MS, () => show({ kind: 'waiting-tab' }))
  try {
    await env.afterMove()
  } finally {
    cancel()
  }
  return look(env)
}

const follow = async (env: StartEnv, show: Show, seen: Look): Promise<Started> => {
  const found = await settled(env, show, seen)
  const { plan, backend, flag } = found
  if (plan === 'old') return oldSide(env, show, 'wontOpen')
  if (plan === 'error' || !backend) return stuck(env, show)
  if (plan === 'new') return newSide(env, backend)
  if (plan === 'move') {
    if (env.ranOut.read()) return oldSide(env, show, 'ranOut')
    return move(env, show, backend, { resumed: flag === 'moving', note: true })
  }
  if (plan === 'gone') {
    const answer = await asked<'restore' | 'empty'>(show, (answer) => ({ kind: 'gone', answer }))
    return answered(env, show, plan, async (now) => {
      await env.markComplete(now.backend!)
      return newSide(env, now.backend!, answer === 'restore')
    })
  }
  if (plan === 'ask-copy') {
    const changed = await env.newestOfOld().catch(() => undefined)
    const answer = await asked<'bring' | 'empty'>(show, (answer) => ({
      kind: 'ask-copy',
      changed,
      answer,
    }))
    return answered(env, show, plan, async (now) => {
      // The note stays `moved` until the marker is written: a death in between asks again.
      if (answer === 'bring') return move(env, show, now.backend!, { resumed: false, note: false })
      // Start empty: what a try at bringing the copy back left in the store goes first.
      await env.deleteStore()
      const fresh = await env.openStore()
      await env.markComplete(fresh)
      return newSide(env, fresh)
    })
  }
  const answer = await asked<'delete' | 'keep'>(show, (answer) => ({ kind: 'ask-wiped', answer }))
  return answered(env, show, plan, async (now) => {
    if (answer === 'delete') {
      // Reloads the page: nothing follows it.
      await wipe(env, show)
      return new Promise<never>(() => {})
    }
    return keep(env, show, now)
  })
}

/**
 * "Keep it". A database at the previous version was made by a tab of the release before after it
 * had deleted everything: what it wrote there since is added to what is kept - before the database
 * is raised (a failure asks again) and once more after, for what was written meanwhile. Only that:
 * the raise can wait long, and what a tab on the new store deleted by then stays deleted.
 */
const keep = async (env: StartEnv, show: Show, now: Look): Promise<Started> => {
  const raisedTo: Readonly<Record<string, number>> = OLD_DATABASES
  const since = Object.entries(now.old.versions).filter(([name, v]) => v < raisedTo[name]!)
  const backend = now.backend!
  const seen = since.length > 0 ? await env.addOld(backend, Object.fromEntries(since)) : undefined
  await env.raiseOld(now.old.versions, () => show({ kind: 'close-tabs' }))
  if (seen) {
    const raised = Object.fromEntries(since.map(([name]) => [name, raisedTo[name]!]))
    await env.addOld(backend, raised, seen)
  }
  return newSide(env, backend)
}

/**
 * The first look. Where another tab is moving the data the old databases may not open before it is
 * done (a tab holds one of them, and the upgrade stands in line): said, rather than a blank page.
 */
const firstLook = async (env: StartEnv, show: Show): Promise<Look> => {
  let looking = true
  const cancel = env.hasLocks
    ? env.after(ANSWER_POLL_MS, () => {
        void env.oldDataTaken().then(
          (taken) => taken && looking && show({ kind: 'waiting-tab' }),
          () => {},
        )
      })
    : () => {}
  try {
    return await look(env)
  } finally {
    looking = false
    cancel()
  }
}

export const start = async (env: StartEnv, show: Show): Promise<Started> => {
  const stay = env.stay.take()
  let found = await firstLook(env, show)
  if (found.old.halfMade.length > 0) {
    const names = found.old.halfMade
    await env.alone(
      () => show({ kind: 'waiting-tab' }),
      () =>
        env.raiseOld(Object.fromEntries(names.map((name) => [name, found.old.versions[name]!]))),
    )
    found = await look(env)
  }
  // "Not now" was pressed and this is the page that came of it: no move is tried.
  if (stay && found.plan === 'move') return oldSide(env, show)
  return follow(env, show, found)
}
