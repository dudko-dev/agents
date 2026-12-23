// A page asked by the service worker which build it is, and whether it may be loaded again
// (`pwa/sw-core.ts` `reloadShutOut`, in a build with the storage switch). EVERY build answers, with
// or without the switch: a released page's code cannot be changed, so what a later worker can learn
// of it is what it says here. Registered before anything is awaited: a question put while the page
// is still loading waits until then.
import { mayReload } from '../state/reload-safety.ts'

/** `pwa/sw-core.ts`' WHICH_BUILD, written out (tests/pwa.test.ts holds the two equal). */
export const WHICH_BUILD = 'which-build'

/**
 * The answer. It is read by workers of later releases, so: fields are only ever added, none changes
 * its meaning, and a reader takes what it knows and leaves the rest. No content of the person's.
 */
export interface BuildAnswer {
  v: 1
  /** Whether this build has the storage switch. */
  storageSwitch: boolean
  /** Nothing of the person's would be lost to a reload now (`state/reload-safety.ts`). */
  mayReload: boolean
}

export const answerWhichBuild = (
  storageSwitch: boolean,
  /** The app's own worker: no other is answered. */
  worker: string,
  may: () => boolean = mayReload,
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
): void => {
  if (!container) return
  container.addEventListener('message', (event: MessageEvent) => {
    if ((event.data as { type?: string } | null)?.type !== WHICH_BUILD) return
    if ((event.source as ServiceWorker | null)?.scriptURL !== worker) return
    const answer: BuildAnswer = { v: 1, storageSwitch, mayReload: may() }
    event.ports[0]?.postMessage(answer)
  })
  container.startMessages()
}
