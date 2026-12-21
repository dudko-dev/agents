// The Web Locks API as a function: a lock held while a body runs, in one tab at a time across every
// tab, window and worker of the origin; the browser frees a closed or crashed tab's locks.
//
// What it is for: a section no two tabs may be in together (the move of an older store's data, a
// session's run). The contract's operations never need it: a call is one IndexedDB transaction.

/** Whether this context has Web Locks (a secure context of a browser that has them). */
export const webLocksAvailable = (): boolean =>
  typeof globalThis.navigator !== 'undefined' &&
  typeof globalThis.navigator.locks?.request === 'function'

export interface WebLockOptions {
  /**
   * A lock someone else holds is not waited for: the body does not run and the answer is null (so
   * is the answer of a body that answers null: tell them apart by what the body returns).
   */
  ifAvailable?: boolean
  /** A shared lock is held by any number of holders, never beside an exclusive one. */
  shared?: boolean
  /** Gives up waiting when it fires: the call fails with the signal's reason. */
  signal?: AbortSignal
}

/**
 * Runs `body` holding the lock `name` and answers what it answers; the lock is released when it
 * finishes, by an error too. The answer of this function is "done and released", never "done, the
 * lock still held": the browser has taken the lock back by the time it settles.
 */
export const withWebLock = async <T>(
  name: string,
  body: () => Promise<T>,
  options: WebLockOptions = {},
): Promise<T | null> => {
  if (!webLocksAvailable()) throw new Error('Web Locks are not available in this context')
  let value: T | null = null
  let failure: { error: unknown } | null = null
  const request: LockOptions = { mode: options.shared ? 'shared' : 'exclusive' }
  if (options.ifAvailable) request.ifAvailable = true
  if (options.signal) request.signal = options.signal
  await globalThis.navigator.locks.request(name, request, async (lock) => {
    if (lock === null) return
    try {
      value = await body()
    } catch (error) {
      failure = { error }
    }
  })
  if (failure !== null) throw (failure as { error: unknown }).error
  return value
}
