/**
 * The service worker: registered in a production build only (`vite dev` serves modules the worker
 * must never cache), scoped to the app's path so it sees nothing of the rest of the site - and its
 * updates. A new version installs and waits; the page decides when it takes over (`applyUpdate`):
 * at once when nothing is going on, after the person's "Reload" when a run or a draft is
 * (`onUpdateReady` in sw-core.ts). The page reloads once the new worker controls it.
 */
let waiting: ServiceWorker | undefined
let applying = false
const listeners = new Set<() => void>()
const setWaiting = (worker: ServiceWorker | undefined) => {
  waiting = worker
  for (const l of listeners) l()
}

/** Whether a new version is installed and waiting (for `useSyncExternalStore`). */
export const updateReady = (): boolean => waiting !== undefined
export const subscribeUpdate = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Let the waiting version take over; the page reloads when it does. */
export const applyUpdate = (): void => {
  if (!waiting) return
  applying = true
  waiting.postMessage({ type: 'skip-waiting' })
}

export const registerServiceWorker = (): void => {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const base = import.meta.env.BASE_URL
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) window.location.reload()
  })
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .then((reg) => {
        // An update only when a worker already controls the page (the first install is not one).
        const watch = (worker: ServiceWorker) =>
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller)
              setWaiting(worker)
          })
        if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting)
        reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing))
        // A long-open window (an installed app) looks for a new version when it comes back.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => {})
        })
      })
      .catch(() => {
        /* no worker (a private window, a blocked origin): the app works online all the same */
      })
  })
}
