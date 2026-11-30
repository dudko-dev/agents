// The app's service worker: an offline app shell. Built by vite.config.ts (`appShell`) into
// `sw.js` at the app's root, with the build's plan put in place of `__APP_SHELL__`; registered by
// register.ts in production builds only. The decisions are in sw-core.ts.
import {
  DEVICE_MODELS_CACHE,
  assetTypeOk,
  cacheNameOf,
  cacheable,
  installList,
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
  ports: readonly MessagePort[]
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

/** Whether a model is kept on the device (the cache has an entry): only looked at, never read. */
const deviceModelsKept = async (): Promise<boolean> => {
  try {
    if (!(await caches.has(DEVICE_MODELS_CACHE))) return false
    return (await (await caches.open(DEVICE_MODELS_CACHE)).keys()).length > 0
  } catch {
    return false
  }
}

/** One file of the app fetched fresh and kept - or false. */
const keep = async (cache: Cache, url: string): Promise<boolean> => {
  const res = await fetch(url, { cache: 'no-cache' })
  const asset = url.startsWith(`${plan.scope}assets/`)
  if (!cacheable(res) || (asset && !assetTypeOk(res.headers.get('content-type')))) return false
  await cache.put(url, res)
  return true
}

/** Whether every file of the on-device runtime is in this version's cache. */
const runtimeKept = async (): Promise<boolean> => {
  const cache = await caches.open(CACHE)
  for (const url of plan.ondevice) if (!(await cache.match(url, { ignoreVary: true }))) return false
  return plan.ondevice.length > 0
}

// Install: every shell file fetched fresh from the network (nothing copied from another cache),
// and the install fails - the previous version stays - if any of them is not a whole 200.
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      try {
        // With a model on the device, its runtime is part of the shell: a new version keeps it,
        // and the model works offline after every update.
        await Promise.all(
          installList(plan, await deviceModelsKept()).map(async (url) => {
            if (!(await keep(cache, url)))
              throw new Error(`the app shell could not be cached: ${url}`)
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
  const type = (event.data as { type?: string } | null)?.type
  if (type === 'skip-waiting') void self.skipWaiting()
  // A model was downloaded (`device-models/client.ts`): keep its runtime now, so it works offline from
  // this moment - and say whether it is kept. Only the plan's own files, never a URL of the page's.
  const port = event.ports?.[0]
  if (!port || (type !== 'keep-ondevice' && type !== 'ondevice-kept')) return
  event.waitUntil(
    (async () => {
      let kept = false
      try {
        if (type === 'keep-ondevice') {
          const cache = await caches.open(CACHE)
          for (const url of plan.ondevice)
            if (!(await cache.match(url, { ignoreVary: true }))) await keep(cache, url)
        }
        kept = await runtimeKept()
      } catch {
        kept = false
      }
      port.postMessage({ kept })
    })(),
  )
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
