/**
 * Load the page again for a newer build. The service worker holds a copy of the build it was
 * installed by: it is asked for its update first, and the new one let take over, so that what
 * comes - also from the cache, later offline - is not the old page. Offline, with no worker, or
 * when it takes too long: a plain reload.
 */
const WAIT_MS = 15_000

/** The new version installed and in charge; at once when there is none. */
const takeOver = async (): Promise<void> => {
  const registration = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
  if (!registration) return
  await registration.update()
  const next = registration.installing ?? registration.waiting
  if (!next) return
  await new Promise<void>((resolve) => {
    const follow = () => {
      // It waits for the page's word (`pwa/sw.ts`): no run and no draft to lose here.
      if (next.state === 'installed') next.postMessage({ type: 'skip-waiting' })
      if (next.state === 'activated' || next.state === 'redundant') resolve()
    }
    next.addEventListener('statechange', follow)
    follow()
  })
}

export const reloadForUpdate = async (): Promise<void> => {
  let limit: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    takeOver().catch(() => {}),
    new Promise<void>((resolve) => (limit = setTimeout(resolve, WAIT_MS))),
  ])
  clearTimeout(limit)
  window.location.reload()
}
