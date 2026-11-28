import { useEffect, useSyncExternalStore } from 'react'
import { onUpdateReady } from './update-policy.ts'
import { applyUpdate, subscribeUpdate, updateReady } from './register.ts'

/** The text in the composer: a draft the person would lose to a reload. */
const hasDraft = (): boolean =>
  Array.from(document.querySelectorAll('textarea')).some((t) => t.value.trim() !== '')

/**
 * A new version of the app: taken at once when nothing is going on; while a run or a draft is,
 * `offer` is true and the UI shows "Update ready - Reload" (which calls `apply`).
 */
export const useUpdate = (running: boolean) => {
  const ready = useSyncExternalStore(subscribeUpdate, updateReady, () => false)
  const offer = ready && onUpdateReady({ running, draft: hasDraft() }) === 'offer'
  useEffect(() => {
    if (ready && !offer) applyUpdate()
  }, [ready, offer])
  return { offer, apply: applyUpdate }
}
