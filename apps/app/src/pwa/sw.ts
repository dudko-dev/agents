// The app's service worker: an offline app shell. Built by vite.config.ts (`appShell`) into
// `sw.js` at the app's root, with the build's plan put in place of `__APP_SHELL__`; registered by
// register.ts in production builds only. The decisions are in sw-core.ts.
import {
  DEVICE_CHAT_DOWNLOADS_CACHE,
  DEVICE_MODELS_CACHE,
  assetTypeOk,
  cacheNameOf,
  cacheable,
  g2pModelAmong,
  gpuModelAmong,
  installList,
  networkOrKept,
  planFileTypeOk,
  ownCaches,
  runtimeFilesOf,
  reloadShutOut,
  WHICH_BUILD,
  staleCaches,
  strategyFor,
  type ShellPlan,
} from './sw-core.ts'

declare const __APP_SHELL__: ShellPlan
// Replaced at build time like the page's own (vite.config.ts).
declare const __STORAGE_SWITCH__: boolean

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
interface SwWindow {
  id: string
  url: string
  navigate: (url: string) => Promise<unknown>
  postMessage: (message: unknown, transfer: Transferable[]) => void
}
declare const self: {
  addEventListener(type: 'install' | 'activate', listener: (event: SwEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void
  skipWaiting: () => Promise<void>
  clients: {
    claim: () => Promise<void>
    matchAll: (options: { type: 'window'; includeUncontrolled: boolean }) => Promise<SwWindow[]>
  }
  location: Location
}

const plan = __APP_SHELL__
const CACHE = cacheNameOf(plan.version)

/**
 * Whether a model is kept on the device (the cache has an entry), and whether one for the graphics
 * chip is (an entry under `plan.gpuModels`): only looked at, never read.
 */
const deviceModelsKept = async (): Promise<{ any: boolean; gpu: boolean; g2p: boolean }> => {
  try {
    if (!(await caches.has(DEVICE_MODELS_CACHE))) return { any: false, gpu: false, g2p: false }
    const keys = (await (await caches.open(DEVICE_MODELS_CACHE)).keys()).map((r) => r.url)
    return {
      any: keys.length > 0,
      gpu: gpuModelAmong(plan, keys),
      g2p: g2pModelAmong(plan, keys),
    }
  } catch {
    return { any: false, gpu: false, g2p: false }
  }
}

/**
 * Whether a chat model of "Chat on this device" is recorded as downloaded (its record has an
 * entry): only looked at, never read. Removing the last model deletes its record, so the next
 * install no longer keeps the chat's worker.
 */
const deviceChatKept = async (): Promise<boolean> => {
  try {
    if (!(await caches.has(DEVICE_CHAT_DOWNLOADS_CACHE))) return false
    return (await (await caches.open(DEVICE_CHAT_DOWNLOADS_CACHE)).keys()).length > 0
  } catch {
    return false
  }
}

/** One file of the app fetched fresh and kept - or false. */
const keep = async (cache: Cache, url: string): Promise<boolean> => {
  const res = await fetch(url, { cache: 'no-cache' })
  const asset = url.startsWith(`${plan.scope}assets/`)
  if (!cacheable(res) || (asset && !planFileTypeOk(plan, url, res.headers.get('content-type'))))
    return false
  await cache.put(url, res)
  return true
}

/** Whether every file of the on-device runtime the kept models need is in this version's cache. */
const runtimeKept = async (gpu: boolean, g2p = false): Promise<boolean> => {
  const cache = await caches.open(CACHE)
  for (const url of runtimeFilesOf(plan, gpu, g2p))
    if (!(await cache.match(url, { ignoreVary: true }))) return false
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
        // and the model works offline after every update. The same for a chat model and the
        // chat's worker.
        const models = await deviceModelsKept()
        await Promise.all(
          installList(plan, models.any, await deviceChatKept(), models.gpu, models.g2p).map(
            async (url) => {
              if (!(await keep(cache, url)))
                throw new Error(`the app shell could not be cached: ${url}`)
            },
          ),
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
  if (__STORAGE_SWITCH__ && type === 'reload-shut-out') {
    // Told whether to ask again, so that the page does not keep this worker awake for nothing.
    event.waitUntil(reloadOld().then((again) => event.ports?.[0]?.postMessage({ again })))
    return
  }
  // A model was downloaded (`device-models/client.ts`): keep its runtime now, so it works offline from
  // this moment - and say whether it is kept. Only the plan's own files, never a URL of the page's.
  const port = event.ports?.[0]
  if (port && type === 'sync-device-chat') {
    event.waitUntil(syncDeviceChat(port))
    return
  }
  if (!port || (type !== 'keep-ondevice' && type !== 'ondevice-kept')) return
  event.waitUntil(
    (async () => {
      let kept = false
      try {
        const { gpu, g2p } = await deviceModelsKept()
        if (type === 'keep-ondevice') {
          const cache = await caches.open(CACHE)
          for (const url of runtimeFilesOf(plan, gpu, g2p))
            if (!(await cache.match(url, { ignoreVary: true }))) await keep(cache, url)
        }
        kept = await runtimeKept(gpu, g2p)
      } catch {
        kept = false
      }
      port.postMessage({ kept })
    })(),
  )
})

/** How long a window has to say which build it is. */
const ASK_MS = 10_000

const ask = (window: SwWindow): Promise<unknown> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const done = (answer: unknown) => {
      clearTimeout(limit)
      port1.close()
      resolve(answer)
    }
    const limit = setTimeout(() => done(undefined), ASK_MS)
    port1.onmessage = (event) => done(event.data)
    window.postMessage({ type: WHICH_BUILD }, [port2])
  })

/** The look that is going on: pages ask often, and one window is not loaded again twice over. */
let reloading: Promise<boolean> | undefined

/** Windows of an earlier release, shut out by the move: loaded again (`sw-core.ts`). */
const reloadOld = (): Promise<boolean> =>
  (reloading ??= reloadShutOut({
    windows: () => self.clients.matchAll({ type: 'window', includeUncontrolled: false }),
    held: async () => (await navigator.locks.query()).held ?? [],
    ask,
    // Without the query: an answer of a sign-in must not be read twice.
    reload: (w) => {
      const { origin, pathname } = new URL(w.url)
      return w.navigate(origin + pathname).catch(() => {})
    },
    scope: plan.scope,
  }).finally(() => {
    reloading = undefined
  }))

/**
 * "Chat on this device" changed (`device-chat/offline.ts`: a download ended, a model was deleted,
 * the provider removed): its record decides, not the message - with a chat model recorded, its
 * worker's files are kept in this version's cache now (only the plan's own files, never a URL of
 * the page's); with none, they are taken out of every cache of the app, so nothing is kept for a
 * model the person removed. Answers whether they are kept.
 */
const syncDeviceChat = async (port: MessagePort): Promise<void> => {
  let kept = false
  try {
    if (await deviceChatKept()) {
      const cache = await caches.open(CACHE)
      kept = true
      for (const url of plan.deviceChat)
        if (!(await cache.match(url, { ignoreVary: true })) && !(await keep(cache, url)))
          kept = false
      kept = kept && plan.deviceChat.length > 0
    } else {
      for (const own of ownCaches(await caches.keys(), plan.version)) {
        const cache = await caches.open(own)
        for (const url of plan.deviceChat) await cache.delete(url, { ignoreVary: true })
      }
    }
  } catch {
    kept = false
  }
  port.postMessage({ kept })
}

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
    networkOrKept(
      // Never stored at run time: a page's URL can carry an OAuth `code` and `state`.
      fetch(request),
      // Offline, or a network that does not answer: a page is the app shell as installed (the
      // scope's page, whatever the query); the manifest or an icon, as installed. Every file the
      // shell names is in the same cache (the install). A newer build is still found by the
      // update check and taken as any other.
      () => fromOwnCaches(strategy === 'navigate' ? plan.scope : request),
    ),
  )
})
