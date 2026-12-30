import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onUpdateReady, takeWhenIdle } from './update-policy.ts'
import { applyUpdate, subscribeUpdate, updateReady } from './register.ts'
import { mayReload } from '../state/reload-safety.ts'

/**
 * A new version of the app: taken at once when nothing is going on; while a run is, or anything a
 * reload would throw away (`state/reload-safety.ts`), `offer` is true and the UI shows
 * "Update ready - Reload" (which calls `apply`) - and it is taken by itself once that has gone.
 */
export const useUpdate = (running: boolean) => {
  const ready = useSyncExternalStore(subscribeUpdate, updateReady, () => false)
  const [held, setHeld] = useState(false)
  const run = useRef(running)
  run.current = running
  useEffect(() => {
    if (!ready) return
    const busy = () => onUpdateReady({ running: run.current, draft: !mayReload() }) === 'offer'
    return takeWhenIdle(busy, setHeld, () => applyUpdate(busy))
  }, [ready, running])
  return { offer: ready && held, apply: () => applyUpdate() }
}
