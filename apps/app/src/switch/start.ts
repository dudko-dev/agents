// The start of a build with the storage switch: which side this page is on, and the move on the
// way there. What it asks of the browser comes in as `StartEnv` (`env.ts` is the real one), what it
// shows as `Screen`s (`SwitchScreen.tsx`), so the order of it is tested without either
// (`tests/switch-start.test.ts`).
import type { StorageBackend } from '@dudko.dev/agent-store-indexeddb'
import {
  MoveNoRoom,
  MoveUnavailable,
  type MoveOptions,
  type MoveProgress,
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
  | { kind: 'moving'; resumed: boolean; progress?: MoveProgress }
  /** Another tab of the app is moving the data, or answering a question about it. */
  | { kind: 'waiting-tab' }
  /** An older tab holds an old database open. */
  | { kind: 'close-tabs' }
  | { kind: 'waiting-run'; notNow: () => void }
  | { kind: 'gone'; answer: (answer: 'restore' | 'empty') => void }
  | { kind: 'ask-copy'; changed: number | undefined; answer: (a: 'bring' | 'empty') => void }
  | { kind: 'ask-wiped'; answer: (answer: 'delete' | 'keep') => void }
  | { kind: 'error'; retry: () => void; remove: () => void }

export type Show = (screen: Screen) => void

export interface StartEnv {
  flag: { read(): Flag; write(flag: Flag): void }
  /** The new store, opened (made where there is none). */
  openStore(): Promise<StorageBackend>
  /** Closed and deleted: a later `openStore` makes a new one. */
  deleteStore(): Promise<void>
  isComplete(backend: StorageBackend): Promise<boolean>
  markComplete(backend: StorageBackend): Promise<unknown>
  probe(): Promise<OldFound>
  newestOfOld(): Promise<number | undefined>
  /** The old databases at the previous version raised as the move raises them. */
  raiseOld(versions: Readonly<Record<string, number>>): Promise<void>
  move(options: Omit<MoveOptions, 'parseSkill'>): Promise<unknown>
  /** Whether the browser has Web Locks: without them nothing is moved. */
  hasLocks: boolean
  /** Whether a tab of this origin is writing an answer. */
  answerRunning(): Promise<boolean>
  /** Held by a tab on the old data for its life; resolves once held, with the way to let go. */
  holdOldData(): Promise<() => void>
  /** The old data to oneself; null where a tab is on it. */
  takeOldData(): Promise<(() => void) | null>
  /** One tab at a time answers a question: run `act` alone, after telling `waiting` if need be. */
  alone<T>(waiting: () => void, act: () => Promise<T>): Promise<T>
  deleteEverything(): Promise<void>
  sleep(ms: number): Promise<void>
  reload(): void
}

export type Started =
  | { side: 'new'; backend: StorageBackend; restore?: boolean }
  | { side: 'old'; why?: Why; versions: Readonly<Record<string, number>> }

/** How often the run being waited for is looked at, and how long its chat is given to be saved. */
export const ANSWER_POLL_MS = 500
export const SAVE_GRACE_MS = 3000

class NotNow extends Error {}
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
    old = await env.probe()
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
  if (!(await answersDone(env, show))) return oldSide(env, show)
  const moving: Screen = { kind: 'moving', resumed }
  let release: (() => void) | null = null
  let current = backend
  try {
    show(moving)
    await env.move({
      backend: current,
      // Under the move's lock, after the room check and before anything is changed.
      freezeOldTabs: async () => {
        if (!(await answersDone(env, show))) throw new NotNow()
        release = await env.takeOldData()
        if (!release) throw new OtherTab()
        if (note) env.flag.write('moving')
        show(moving)
      },
      discard: async () => {
        await env.deleteStore()
        current = await env.openStore()
        return current
      },
      hooks: {
        onWaiting: () => show({ kind: 'waiting-tab' }),
        onBlocked: () => show({ kind: 'close-tabs' }),
        onProgress: (progress) => show({ ...moving, progress }),
      },
    })
    return newSide(env, current)
  } catch (error) {
    // Given back before the old side asks for its share of it.
    ;(release as (() => void) | null)?.()
    release = null
    if (error instanceof NotNow) return oldSide(env, show)
    console.warn('[app] the data was not moved', error)
    return oldSide(env, show, whyOf(error))
  } finally {
    ;(release as (() => void) | null)?.()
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

/** The person cannot be served from either side. */
const stuck = (env: StartEnv, show: Show): Promise<never> => {
  show({ kind: 'error', retry: env.reload, remove: () => void env.deleteEverything() })
  return new Promise<never>(() => {})
}

const follow = async (env: StartEnv, show: Show, found: Look): Promise<Started> => {
  const { plan, backend, flag, old } = found
  if (plan === 'old') return oldSide(env, show, 'wontOpen')
  if (plan === 'error' || !backend) return stuck(env, show)
  if (plan === 'new') return newSide(env, backend)
  if (plan === 'move') return move(env, show, backend, { resumed: flag === 'moving', note: true })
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
      await env.deleteEverything()
      return new Promise<never>(() => {})
    }
    await env.raiseOld(old.versions)
    return newSide(env, now.backend!)
  })
}

export const start = async (env: StartEnv, show: Show): Promise<Started> =>
  follow(env, show, await look(env))
