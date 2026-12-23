// The Web Locks of a start with the storage switch.
import { MOVE_LOCK } from '@dudko.dev/agent-store-indexeddb/move'
import { STORAGE } from '../storage.ts'

/**
 * Every answer being written holds a lock of this prefix while it is (the core's
 * `sessionLockName` of the app's database), in the previous release too.
 */
export const ANSWER_LOCKS = `@dudko.dev/agent-web/session:${encodeURIComponent(STORAGE.core)}:`

/** Shared by every tab on the old data for its life; a move takes it alone. */
export const OLD_DATA_LOCK = 'agent-app-old-data'

/** How often the service worker is asked again about the windows it left. */
export const ASK_AGAIN_MS = 30_000

/**
 * The data has moved: a window of an earlier release finds its databases raised. The service
 * worker reloads those that say they may be (`pwa/sw.ts`) - asked for as long as this page is
 * open, since one with something to lose says so for now only, and when another worker takes
 * over, for one that does not know the question.
 */
export const tellShutOut = (
  container: ServiceWorkerContainer | undefined = navigator.serviceWorker,
  every: (act: () => void, ms: number) => unknown = setInterval,
): void => {
  if (!container) return
  const tell = () => container.controller?.postMessage({ type: 'reload-shut-out' })
  container.addEventListener('controllerchange', tell)
  void container.ready.then(tell)
  every(tell, ASK_AGAIN_MS)
}

/** One tab at a time answers a start's question. */
export const ANSWER_QUESTION_LOCK = 'agent-app-answer'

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

/** The old data to oneself, or null at once where a tab is on it. */
export const takeOldData = (locks: LockManager): Promise<(() => void) | null> =>
  new Promise((resolve, reject) => {
    locks
      .request(OLD_DATA_LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null)
        return new Promise<void>((release) => resolve(release))
      })
      .catch(reject)
  })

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
