/**
 * "Chat on this device" offline, across updates of the app: its worker (WebLLM) and the page's
 * chunks that start it are lazy, which the service worker's run-time cache keeps only in the
 * version that fetched them - and an update deletes that version's cache. So the service worker
 * keeps them (`CHAT_RUNTIME_BYTES`) in every new version's shell while a chat model's download is
 * recorded here (`sw.ts`' `deviceChatKept`, `installList`), the way the models of search by meaning
 * and speech to text keep their runtime (`device-models/client.ts`' `keepRuntimeOffline`).
 *
 * After every change of the models on the device - a download ended, a model deleted, the
 * provider removed - the page asks it to bring its caches in line (`sync-device-chat`): kept with a
 * chat model recorded, taken out of every cache of the app with none. The record decides, not
 * the message: a page cannot make it keep anything nobody downloaded. No service worker (a
 * browser without one, the tests): nothing is kept, nothing to take out.
 */

/**
 * The bytes of the files the plan names for the chat, as built - its worker
 * (`device-chat.worker-*.js`) and the page's chunks that start it (`device-chat-*`, `gpu-*`,
 * `client-*`, the `run_js` sandbox's `sandbox-*`), 2026-12-25: 6,328,175 - what the consent says
 * is kept beside the model. The build fails when its files are more than 1 % away from this
 * (`vite.config.ts`), so the consent never says a stale size.
 */
export const CHAT_RUNTIME_BYTES = 6_328_175

/** Whether the chat's files are kept by the service worker for offline use now. */
export const syncChatRuntimeOffline = async (): Promise<boolean> => {
  try {
    const sw = (await navigator.serviceWorker?.getRegistration?.())?.active
    if (!sw) return false
    return await new Promise<boolean>((resolve) => {
      const channel = new MessageChannel()
      const timer = setTimeout(() => resolve(false), 120_000)
      channel.port1.onmessage = (e: MessageEvent) => {
        clearTimeout(timer)
        resolve((e.data as { kept?: unknown } | null)?.kept === true)
      }
      sw.postMessage({ type: 'sync-device-chat' }, [channel.port2])
    })
  } catch {
    return false
  }
}
