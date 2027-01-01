// The Web Locks of a start with the storage switch.
import { host } from '#app-host'
import { MOVE_LOCK } from '@dudko.dev/agent-store-indexeddb/move'
import { mayReload } from '../state/reload-safety.ts'
import { STORAGE, onAskedToLetGo } from '../storage.ts'

/**
 * Every answer being written holds a lock of this prefix while it is (the core's
 * `sessionLockName` of the app's database), in the previous release too.
 */
export const ANSWER_LOCKS = `@dudko.dev/agent-web/session:${encodeURIComponent(STORAGE.core)}:`

/** Shared by every tab on the old data for its life; a move takes it alone. */
export const OLD_DATA_LOCK = 'agent-app-old-data'

/** How often the service worker is asked again about the windows it left. */
export const ASK_AGAIN_MS = 30_000

/** What `tellShutOut` uses of the page: a test gives its own. */
export interface AskEnv {
  every(act: () => void, ms: number): unknown
  stop(timer: unknown): void
  doc: EventTarget & { visibilityState: string }
  win: EventTarget
}

const page = (): AskEnv => ({
  every: (act, ms) => setInterval(act, ms),
  stop: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
  doc: document,
  win: window,
})

/**
 * The data has moved: a window of an earlier release finds its databases raised. The service
 * worker reloads those that say they may be (`pwa/sw.ts`) and says whether to ask again: it is
 * asked for as long as one with something to lose waits, and no longer, so that the worker is not
 * kept awake for good. Asked anew when this page is come back to (a window left behind may answer
 * now) and when another worker takes over, for one that does not know the question.
 *
 * A host without the PWA has none of the app's workers: what controls the extension's panel is its
 * background worker, which answers none of this and would be woken by the asking for ever.
 */
export const tellShutOut = (
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
  env?: AskEnv,
): void => {
  if (!host.features.pwa || !container) return
  const { every, stop, doc, win } = env ?? page()
  let timer: unknown
  const tell = () => {
    const { controller } = container
    if (!controller) return
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = (event) => {
      port1.close()
      if ((event.data as { again?: unknown } | null)?.again !== false || timer === undefined) return
      stop(timer)
      timer = undefined
    }
    controller.postMessage({ type: 'reload-shut-out' }, [port2])
  }
  const ask = () => {
    timer ??= every(tell, ASK_AGAIN_MS)
    tell()
  }
  container.addEventListener('controllerchange', ask)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') ask()
  })
  win.addEventListener('focus', ask)
  timer = every(tell, ASK_AGAIN_MS)
  void container.ready.then(ask)
}

/**
 * For a tab on the old data: asked, it is loaded again - which gives its share back, and it goes
 * through the start with the others - where nothing of the person's would be lost by it. Never
 * given back while the page goes on: it would write where a move is reading.
 */
export const letGoWhenAsked = (
  may: () => boolean = mayReload,
  reload: () => void = () => window.location.reload(),
): (() => void) =>
  onAskedToLetGo(() => {
    if (may()) reload()
  })

/** One tab at a time answers a start's question. */
export const ANSWER_QUESTION_LOCK = 'agent-app-answer'

/**
 * A lock like an answer's, held until the returned function is called (or the page goes): for a
 * conversation by voice, which writes to the chat also between its answers.
 */
export const holdAsAnswer = (
  locks: LockManager | undefined = globalThis.navigator?.locks,
): (() => void) => {
  if (!locks) return () => {}
  let release = (): void => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  locks.request(`${ANSWER_LOCKS}voice:${crypto.randomUUID()}`, () => held).catch(() => {})
  return release
}

export const answerRunning = async (locks: LockManager): Promise<boolean> => {
  const { held } = await locks.query()
  return (held ?? []).some((l) => l.name?.startsWith(ANSWER_LOCKS) && l.mode !== 'shared')
}

/** A share of the old data, held until the answer is called (or the page goes). */
export const holdOldData = (locks: LockManager): Promise<() => void> =>
  new Promise((resolve, reject) => {
    locks
      .request(
        OLD_DATA_LOCK,
        { mode: 'shared' },
        () => new Promise<void>((release) => resolve(release)),
      )
      .catch(reject)
  })

/** Whether a tab has the old data to itself. */
export const oldDataTaken = async (locks: LockManager): Promise<boolean> => {
  const { held } = await locks.query()
  return (held ?? []).some((l) => l.name === OLD_DATA_LOCK && l.mode !== 'shared')
}

const takeAtOnce = (locks: LockManager): Promise<(() => void) | null> =>
  new Promise((resolve, reject) => {
    locks
      .request(OLD_DATA_LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null)
        return new Promise<void>((release) => resolve(release))
      })
      .catch(reject)
  })

/** How often, and how far apart, the old data is asked for while a tab may be letting go of it. */
const TAKE_TRIES = 9
export const TAKE_AGAIN_MS = 250

/**
 * The old data to oneself, or null where a tab is on it and stays: one asked to let go is still
 * being loaded again, so it is given a moment.
 */
export const takeOldData = async (
  locks: LockManager,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<(() => void) | null> => {
  for (let tries = 1; ; tries += 1) {
    const release = await takeAtOnce(locks)
    if (release || tries === TAKE_TRIES) return release
    await sleep(TAKE_AGAIN_MS)
  }
}

/** Once no tab is moving (the move holds `MOVE_LOCK` alone for the whole of it). */
export const afterMove = async (locks: LockManager): Promise<void> => {
  await locks.request(MOVE_LOCK, { mode: 'shared' }, () => {})
}

/** `act` while no other tab runs one; `waiting` is told first when another does. */
export const oneAtATime = async <T>(
  locks: LockManager | undefined,
  waiting: () => void,
  act: () => Promise<T>,
): Promise<T> => {
  if (!locks) return act()
  return locks.request(ANSWER_QUESTION_LOCK, { ifAvailable: true }, async (lock) => {
    if (lock) return act()
    waiting()
    return locks.request(ANSWER_QUESTION_LOCK, act)
  }) as Promise<T>
}
