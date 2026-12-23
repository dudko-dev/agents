// A page of a build with the storage switch, asked by the service worker (`pwa/sw-core.ts`
// `reloadShutOut`). Registered before anything is awaited: a question put while the page is still
// loading waits until then.
/** `pwa/sw-core.ts`' WHICH_BUILD, written out (tests/pwa.test.ts holds the two equal). */
export const WHICH_BUILD = 'which-build'

export const answerWhichBuild = (
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
): void => {
  if (!container) return
  container.addEventListener('message', (event: MessageEvent) => {
    if ((event.data as { type?: string } | null)?.type === WHICH_BUILD)
      event.ports[0]?.postMessage(true)
  })
  container.startMessages()
}
