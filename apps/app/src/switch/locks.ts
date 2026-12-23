// The Web Locks of a start with the storage switch.
import { STORAGE } from '../storage.ts'

/**
 * Every answer being written holds a lock of this prefix while it is (the core's
 * `sessionLockName` of the app's database), in the previous release too.
 */
export const ANSWER_LOCKS = `@dudko.dev/agent-web/session:${encodeURIComponent(STORAGE.core)}:`

/** Shared by every tab on the old data for its life; a move takes it alone. */
export const OLD_DATA_LOCK = 'agent-app-old-data'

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
