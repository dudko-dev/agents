/**
 * The service worker: registered in a production build only (`vite dev` serves modules the worker
 * must never cache), scoped to the app's path so it sees nothing of the rest of the site - and its
 * updates. A new version installs and waits; the page decides when it takes over (`applyUpdate`):
 * at once when nothing is going on, after the person's "Reload" when a run or a draft is
 * (`onUpdateReady` in update-policy.ts). The page reloads once the new worker controls it.
 */
import { storageKey } from '../storage.ts'
import { reloadTurn } from '../switch/detached.ts'
import { lookForUpdates } from './update-policy.ts'

/** How long the new worker is given to take over before the page is loaded again without it. */
export const TAKE_OVER_MS = 10_000

export interface UpdateEnv {
  reload(): void
  later(act: () => void, ms: number): unknown
  cancel(timer: unknown): void
  /**
   * Whether a reload that nobody pressed for may be made now, after the new worker did not take
   * over: once in a while, never round and round.
   */
  turn(): boolean
}

export const createUpdates = (env: UpdateEnv) => {
  let registration: ServiceWorkerRegistration | undefined
  /** The worker in charge of this page, as last seen. */
  let controller: ServiceWorker | null = null
  /** A newer worker took over (another tab's "Reload") and this page is still the build before. */
  let replaced = false
  /** A take-over asked for and not done yet; `busy` is absent where the person pressed. */
  let taking: { worker?: ServiceWorker; busy?: () => boolean; timer?: unknown } | undefined
  const watched = new WeakSet<ServiceWorker>()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const l of listeners) l()
  }

  /**
   * Whether there is a version newer than this page to take: one installed and waiting beside the
   * one in charge (a first install is not one), or one that is in charge already - activated, also
   * before it has claimed this page.
   */
  const ready = (): boolean => {
    const active = registration?.active
    if (replaced) return true
    return Boolean(active && (registration?.waiting || (controller && controller !== active)))
  }

  /** The live waiting worker: a later deployment's takes the place of the one before. */
  const askToTakeOver = () => {
    const next = registration?.waiting
    if (!taking || !next || next === taking.worker) return
    taking.worker = next
    next.postMessage({ type: 'skip-waiting' })
  }

  const watch = (worker: ServiceWorker | null) => {
    if (!worker || watched.has(worker)) return
    watched.add(worker)
    worker.addEventListener('statechange', () => {
      askToTakeOver()
      emit()
    })
  }

  const giveUp = () => {
    const was = taking
    taking = undefined
    if (!was) return
    // The person pressed: the page is loaded again whatever became of the worker.
    if (!was.busy || (!was.busy() && env.turn())) env.reload()
  }

  return {
    ready,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /**
     * Take the new version: the page is loaded again once it is in charge. `busy` (no press) is
     * asked here and again at the moment of loading; without it, the person pressed "Reload", and
     * the page is loaded again whether or not the worker takes over.
     */
    apply: (busy?: () => boolean): void => {
      if (busy?.()) return
      if (taking) {
        if (!busy) taking.busy = undefined
        return
      }
      if (replaced || !registration?.waiting) {
        if (replaced || !busy) env.reload()
        return
      }
      taking = { busy, timer: env.later(giveUp, TAKE_OVER_MS) }
      askToTakeOver()
    },
    /** From the start of the page: who is in charge of it, and every change of that. */
    follow: (container: ServiceWorkerContainer): void => {
      controller = container.controller
      container.addEventListener('controllerchange', () => {
        const before = controller
        controller = container.controller
        // The first worker claiming the page it was installed from is no other version.
        if (!taking && (!before || before === controller)) return
        const was = taking
        taking = undefined
        if (was) env.cancel(was.timer)
        // Asked again now: something may have been typed since the worker was asked.
        if (was && !was.busy?.()) return env.reload()
        replaced = true
        emit()
      })
    },
    registered: (reg: ServiceWorkerRegistration): void => {
      registration = reg
      // A page loaded past its worker (a hard reload) has no controller, yet has one before it.
      controller ??= reg.active
      // `installing` too: the browser's own check, after the navigation, can find the new version
      // before anything here listens for `updatefound`.
      watch(reg.installing)
      watch(reg.waiting)
      reg.addEventListener('updatefound', () => watch(reg.installing))
      emit()
    },
  }
}

const updates = createUpdates({
  reload: () => window.location.reload(),
  later: (act, ms) => setTimeout(act, ms),
  cancel: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  turn: () => reloadTurn(() => sessionStorage, storageKey('reloaded-for-update'), Date.now()),
})

/** Whether a new version is there to be taken (for `useSyncExternalStore`). */
export const updateReady = updates.ready
export const subscribeUpdate = updates.subscribe
export const applyUpdate = updates.apply

export const registerServiceWorker = (): void => {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const base = import.meta.env.BASE_URL
  updates.follow(navigator.serviceWorker)
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .then((reg) => {
        updates.registered(reg)
        lookForUpdates(() => reg.update(), {
          doc: document,
          win: window,
          now: () => Date.now(),
          every: (act, ms) => setInterval(act, ms),
        })
      })
      .catch(() => {
        /* no worker (a private window, a blocked origin): the app works online all the same */
      })
  })
}
