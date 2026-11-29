/** Normalize any thrown value into a message string. */
export const errMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err)

/**
 * Calls `fn` once, `ms` after the LAST of a burst of calls (trailing): another tab writing a file
 * per tool call, or a chat per settled run, refreshes a view once, not once per notice. `cancel`
 * drops a pending call (on unmount).
 */
export const coalesce = (fn: () => void, ms = 100): { call: () => void; cancel: () => void } => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    call: () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        fn()
      }, ms)
    },
    cancel: () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}

/**
 * The core's `onStorageChange`, or a no-op where the core predates it (the hooks then work as
 * before: this tab's own changes only). One place for the guard every hook needs.
 */
export const listenToOtherTabs = (
  core: { onStorageChange?: unknown },
  dbName: string | undefined,
  listener: (change: { kind: string; op: string; key?: string; namespace?: string }) => void,
): (() => void) =>
  typeof core.onStorageChange === 'function' && dbName
    ? (core.onStorageChange as (db: string, l: typeof listener) => () => void)(dbName, listener)
    : () => undefined

/**
 * Follow another tab's writes to one database: `accept` sees every notice (and says whether it
 * matters here), `settle` runs once, ~`ms` after the last accepted one of a burst. What every hook
 * that follows other tabs uses. The returned function unsubscribes and drops a pending settle.
 */
export const followOtherTabs = (
  core: { onStorageChange?: unknown },
  dbName: string | undefined,
  accept: (change: { kind: string; op: string; key?: string; namespace?: string }) => boolean,
  settle: () => void,
  ms = 100,
): (() => void) => {
  const later = coalesce(settle, ms)
  const off = listenToOtherTabs(core, dbName, (change) => {
    if (accept(change)) later.call()
  })
  return () => {
    off()
    later.cancel()
  }
}

/**
 * What `sendRemote` makes of `watchSession().send`'s answer: `true` - that tab took it; `false`
 * while this view still watches that conversation - refused, or that run ended without it (the text
 * is offered again); `false` after the watch was closed (another conversation, the view gone) -
 * unknown: that tab may still take it, so nothing is offered.
 */
export const remoteAnswerOf = (
  ok: boolean,
  stillWatching: boolean,
): 'taken' | 'refused' | 'unknown' => (ok ? 'taken' : stillWatching ? 'refused' : 'unknown')
