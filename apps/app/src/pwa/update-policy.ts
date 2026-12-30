// The page's side of an update, as pure parts (sw-core.ts is the worker's: the two share no chunk).

/** What the page does when a new version is ready: reload now, or offer it (a run or a draft is in progress). */
export const onUpdateReady = (busy: { running: boolean; draft: boolean }): 'reload' | 'offer' =>
  busy.running || busy.draft ? 'offer' : 'reload'

/** While a new version waits for a busy page, the page is looked at again this often. */
export const IDLE_LOOK_MS = 1000

/** An open page looks for a new version this often while it is shown... */
export const LOOK_EVERY_MS = 30 * 60_000
/** ...and not sooner than this after the last look, however often it is come back to. */
export const LOOK_MIN_MS = 60_000

/** What `lookForUpdates` uses of the page: a test gives its own. */
export interface LookEnv {
  doc: {
    visibilityState: string
    addEventListener(type: 'visibilitychange', listener: () => void): void
  }
  win: { addEventListener(type: 'online', listener: () => void): void }
  now(): number
  every(act: () => void, ms: number): unknown
}

/**
 * A page that stays open looks for a new version: on coming back to it, as the network comes
 * back, and every half hour while it is shown (a window that stays visible on a desktop is never
 * "come back to"). Never while it is hidden. A look that failed (no network) does not count
 * against the next one.
 */
export const lookForUpdates = (look: () => Promise<unknown>, env: LookEnv): void => {
  let last: number | undefined
  const now = () => {
    if (env.doc.visibilityState === 'hidden') return
    // Either way from the last one: a clock set back does not stop the looking.
    if (last !== undefined && Math.abs(env.now() - last) < LOOK_MIN_MS) return
    last = env.now()
    look().catch(() => {
      last = undefined
    })
  }
  env.doc.addEventListener('visibilitychange', now)
  env.win.addEventListener('online', now)
  env.every(now, LOOK_EVERY_MS)
}

export interface Ticks {
  every(act: () => void, ms: number): unknown
  stop(timer: unknown): void
}

const ticks: Ticks = {
  every: (act, ms) => setInterval(act, ms),
  stop: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
}

/**
 * While a new version waits: taken as soon as the page has nothing to lose, without a press. The
 * page is asked again and again, since what held it can go with no event (a field cleared, a
 * dialog closed, the seconds in which a run's chat is saved). Returns how to stop.
 */
export const takeWhenIdle = (
  busy: () => boolean,
  held: (busy: boolean) => void,
  take: () => void,
  env: Ticks = ticks,
): (() => void) => {
  const look = () => {
    const now = busy()
    held(now)
    if (!now) take()
  }
  look()
  const timer = env.every(look, IDLE_LOOK_MS)
  return () => env.stop(timer)
}
