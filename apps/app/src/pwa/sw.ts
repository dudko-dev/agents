// The app's service worker: an offline app shell. Built by vite.config.ts (`appShell`) into
// `sw.js` at the app's root, with the build's plan put in place of `__APP_SHELL__`; registered by
// register.ts in production builds only. The decisions are in sw-core.ts.
import {
  assetTypeOk,
  cacheNameOf,
  cacheable,
  ownCaches,
  staleCaches,
  strategyFor,
  type ShellPlan,
} from './sw-core.ts'

declare const __APP_SHELL__: ShellPlan

// The few service-worker types used here (the `webworker` lib cannot sit beside `DOM` in one program).
interface SwEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void
}
interface SwFetchEvent extends SwEvent {
  request: Request
  respondWith: (response: Promise<Response> | Response) => void
}
interface SwMessageEvent extends SwEvent {
  data: unknown
}
declare const self: {
  addEventListener(type: 'install' | 'activate', listener: (event: SwEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void
  skipWaiting: () => Promise<void>
  clients: {
    claim: () => Promise<void>
    matchAll: (options: { type: 'window'; includeUncontrolled: boolean }) => Promise<unknown[]>
  }
  location: Location
}

const plan = __APP_SHELL__
const CACHE = cacheNameOf(plan.version)

// Install: every shell file fetched fresh from the network (nothing copied from another cache),
// and the install fails - the previous version stays - if any of them is not a whole 200.
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      try {
        await Promise.all(
          plan.precache.map(async (url) => {
            const res = await fetch(url, { cache: 'no-cache' })
            const asset = url.startsWith(`${plan.scope}assets/`)
            if (!cacheable(res) || (asset && !assetTypeOk(res.headers.get('content-type'))))
              throw new Error(`the app shell could not be cached: ${url} (${res.status})`)
            await cache.put(url, res)
          }),
        )
      } catch (err) {
        // A half-filled cache would be answered from later (ownCaches): none at all.
        await caches.delete(CACHE)
        throw err
      }
      // No skipWaiting here: a new version waits until the page says it may take over
      // (register.ts: at once when idle, on the person's "Reload" during a run or a draft).
    })(),
  )
})

self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'skip-waiting') void self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const name of staleCaches(await caches.keys(), plan.version, windows.length))
        await caches.delete(name)
      await self.clients.claim()
    })(),
  )
})

/**
 * A request answered from the app's own caches only (this version first) - never caches.match.
 * `ignoreVary`: what is kept here is a hashed asset or the shell page, the same bytes whatever the
 * request's headers. A server that answers `Vary: Origin` (Vite's preview does; a CDN may) would
 * otherwise make the install's copy - fetched without an Origin - miss the page's module requests,
 * which carry one: the worker went to the network, and offline the app did not start.
 */
const fromOwnCaches = async (request: Request | string): Promise<Response | undefined> => {
  for (const own of ownCaches(await caches.keys(), plan.version)) {
    const hit = await (await caches.open(own)).match(request, { ignoreVary: true })
    if (hit) return hit
  }
  return undefined
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  const strategy = strategyFor(url, request.method, self.location.origin, plan.scope, request.mode)
  if (strategy === 'pass') return
  if (strategy === 'cache-first') {
    event.respondWith(
      (async () => {
        const hit = await fromOwnCaches(request)
        if (hit) return hit
        const res = await fetch(request)
        if (cacheable(res) && assetTypeOk(res.headers.get('content-type')))
          await (await caches.open(CACHE)).put(request, res.clone())
        return res
      })(),
    )
    return
  }
  event.respondWith(
    (async () => {
      try {
        // Never stored at run time: a page's URL can carry an OAuth `code` and `state`.
        return await fetch(request)
      } catch (err) {
        // Offline: a page is the app shell as installed (the scope's page, whatever the query);
        // the manifest or an icon, as installed.
        const hit = await fromOwnCaches(strategy === 'navigate' ? plan.scope : request)
        if (hit) return hit
        throw err
      }
    })(),
  )
})
