/**
 * The service worker's decisions, as pure functions (the worker itself is `sw.ts`; the tests run
 * these on Node). The rules: only this app's own files are ever cached - never a provider's API,
 * never another part of the site, never anything but a GET, never a page under its own URL (an
 * OAuth callback's `?code=…&state=…` must not land in Cache Storage) - and only from the app's
 * own `agent-app-shell-*` caches is anything answered.
 */

/** What the build hands the worker: its version (a hash of the build) and the app shell. */
export interface ShellPlan {
  version: string
  /** The app's path, e.g. `/app/`. */
  scope: string
  /**
   * Same-origin URLs to cache on install: the page, its entry scripts and styles, the workers, the
   * icons, and what an agent on your server loads.
   */
  precache: string[]
  /**
   * The on-device models' runtime (its worker's script and chunks - transformers.js,
   * onnxruntime-web - and their WebAssembly): cached on install ONLY while a model is kept on the
   * device (`deviceModelsKept`), and when a download asks for it - never for everyone.
   */
  ondevice: string[]
  /**
   * Of the on-device runtime, what only a model on the GRAPHICS CHIP needs (onnxruntime-web's
   * WebGPU build and its gzipped WebAssembly): kept like `ondevice`, but only while such a model is
   * on the device - one whose files are under a prefix of `gpuModels` (`deviceGpuModelKept`).
   */
  ondeviceGpu: string[]
  /** Where the files of the models for the graphics chip are kept (their repositories' prefixes). */
  gpuModels: string[]
  /**
   * Kokoro's phoneme data (misaki-js's files): kept like `ondevice`, but only while Kokoro is on
   * the device - its files under a prefix of `g2pModels`.
   */
  ondeviceG2p: string[]
  g2pModels: string[]
  /**
   * "Chat on this device"'s worker (`device-chat/device-chat.worker.ts`: WebLLM, ~6 MB of
   * JavaScript) and the page's chunks that start it (none of the shell's): cached on install ONLY
   * while a chat model's download is recorded on the device (`deviceChatKept`), at a download
   * (`sync-device-chat`), and taken out of the app's caches when the last one goes - never for
   * everyone.
   */
  deviceChat: string[]
}

export type Strategy = 'navigate' | 'network-first' | 'cache-first' | 'pass'

/**
 * How a request is answered.
 * - `pass`: not ours - another origin (every model provider, AI Gateway), another path of the
 *   site (`/demo/`, `/mcp/`, the docs), or not a GET. The worker does not touch it at all.
 * - `navigate`: a page of the app. The network's answer is passed through and never stored;
 *   offline, or when it takes too long (`networkOrKept`), it is the app shell - the scope's page as
 *   installed, whatever the URL's query.
 * - `cache-first`: a file under `<scope>assets/`, whose name carries its content hash.
 * - `network-first`: the other files of the app (manifest, icons): from the network, else - or when
 *   it takes too long - as installed. Not stored at run time either.
 */
export const strategyFor = (
  url: URL,
  method: string,
  origin: string,
  scope: string,
  mode = '',
): Strategy => {
  if (method !== 'GET') return 'pass'
  if (url.origin !== origin) return 'pass'
  if (!url.pathname.startsWith(scope)) return 'pass'
  if (mode === 'navigate') return 'navigate'
  if (url.pathname.startsWith(`${scope}assets/`)) return 'cache-first'
  return 'network-first'
}

/** How long the network is waited for before the installed copy of a page or file is answered. */
export const NETWORK_WAIT_MS = 4000

/**
 * The network's answer; the installed copy when the network fails, or does not answer within
 * `waitMs` (a connection that is up but dead must not leave the installed app blank). With no copy
 * the network is waited for as long as it takes. What it brings after the copy was given is
 * dropped.
 */
export const networkOrKept = async <R extends { body?: { cancel(): Promise<unknown> } | null }>(
  network: Promise<R>,
  kept: () => Promise<R | undefined>,
  waitMs = NETWORK_WAIT_MS,
): Promise<R> => {
  let limit: ReturnType<typeof setTimeout> | undefined
  const first = await Promise.race([
    network.then(
      (response) => ({ response }),
      () => ({ response: undefined }),
    ),
    new Promise<undefined>((resolve) => (limit = setTimeout(() => resolve(undefined), waitMs))),
  ])
  clearTimeout(limit)
  if (first?.response) return first.response
  const copy = await kept()
  // Without one: the answer, or the failure, as it comes.
  if (!copy) return network
  network.then(
    (late) => void late.body?.cancel().catch(() => {}),
    () => {},
  )
  return copy
}

// STORAGE.shellCache (src/storage.ts), written out: the worker is one classic script and imports
// nothing the page's chunks share (tests/storage.test.ts holds the two equal).
const PREFIX = 'agent-app-shell-'

export const cacheNameOf = (version: string): string => `${PREFIX}${version}`

// `switch/locks.ts`' ANSWER_LOCKS, written out like PREFIX (tests/pwa.test.ts holds them equal).
export const ANSWER_LOCKS = '@dudko.dev/agent-web/session:agent-app:'

/** What the worker asks a window, and what a page of a build with the storage switch answers. */
export const WHICH_BUILD = 'which-build'

type Held = readonly { name?: string; mode?: string }[]

/**
 * Whether some window is writing an answer. Which one cannot be told: a browser names the holder
 * of a lock and a worker's window differently.
 */
export const answerBeingWritten = (held: Held): boolean =>
  held.some((l) => l.name?.startsWith(ANSWER_LOCKS) && l.mode !== 'shared')

/** A page of the app: never a file of it, or the sign-in's way back. */
const appPage = (url: string, scope: string): boolean => {
  const { pathname } = new URL(url)
  return (
    pathname.startsWith(scope) &&
    !pathname.startsWith(`${scope}oauth/`) &&
    !/\.[a-z0-9]+$/i.test(pathname.replace(/\/index\.html$/, '/'))
  )
}

/**
 * What a window said of itself (`switch/which-build.ts`' BuildAnswer), where it is that it is of a
 * release without the storage switch; else null. Fields a later release adds are not looked at
 * (adding one does not raise `v`); another `v`, or anything else, is not an answer.
 */
const ofAnEarlierRelease = (answer: unknown): { mayReload: boolean } | null => {
  const said = answer as { v?: unknown; storageSwitch?: unknown; mayReload?: unknown } | null
  return said?.v === 1 && said.storageSwitch === false
    ? { mayReload: said.mayReload === true }
    : null
}

/** Whether it may be loaded again: nothing of the person's would be lost with it now. */
export const mayBeLoadedAgain = (answer: unknown): boolean =>
  ofAnEarlierRelease(answer)?.mayReload === true

/**
 * The data has moved: a window of an earlier release is shut out of the raised databases. One that
 * says it is such a window and may be loaded again is - and no other: a window that does not
 * answer (frozen in the background, still loading, or of a release that cannot) is left as it is.
 * Each is loaded as soon as it answers, while what it said still holds. While an answer is being
 * written anywhere, nobody is.
 *
 * Resolves with whether to ask again in a while (`switch/locks.ts` `tellShutOut`): a window said
 * it may not be loaded now, or an answer is being written.
 */
export const reloadShutOut = async <T extends { id: string; url: string }>(env: {
  windows: () => Promise<readonly T[]>
  held: () => Promise<Held>
  /** What the window answered to `which-build`, or undefined. */
  ask: (window: T) => Promise<unknown>
  reload: (window: T) => Promise<unknown>
  scope: string
}): Promise<boolean> => {
  if (answerBeingWritten(await env.held())) return true
  const windows = (await env.windows()).filter((w) => appPage(w.url, env.scope))
  let waits = false
  await Promise.all(
    windows.map(async (w) => {
      const said = ofAnEarlierRelease(await env.ask(w))
      if (!said) return
      // An answer begun while it was asked counts too.
      if (!said.mayReload || answerBeingWritten(await env.held())) waits = true
      else await env.reload(w)
    }),
  )
  return waits
}

// STORAGE.deviceModels (src/storage.ts), written out like PREFIX (tests/storage.test.ts holds the
// two equal): the models downloaded to the device. The worker only LOOKS whether it has an entry;
// it never answers from it, writes it or deletes it.
export const DEVICE_MODELS_CACHE = 'agent-app-device-models'

// STORAGE.deviceChatModels + `downloads` (`device-chat/cache.ts`' `DEVICE_CACHES.downloads`),
// written out like PREFIX (tests/device-chat.test.ts holds the two equal): the app's record of the
// chat models downloaded here. The worker only LOOKS whether it has an entry; it never answers
// from it, writes it or deletes it.
export const DEVICE_CHAT_DOWNLOADS_CACHE = 'agent-app-device-chat-downloads'

/**
 * What a new version caches on install: the shell, the on-device models' runtime while one of
 * those models is kept (and its WebGPU part while a model for the graphics chip is), and the chat's
 * worker while a chat model is - each only then.
 */
export const installList = (
  plan: ShellPlan,
  modelKept: boolean,
  chatKept: boolean,
  gpuModelKept = false,
  g2pModelKept = false,
): string[] => {
  const out = [...plan.precache]
  for (const url of [
    ...(modelKept ? plan.ondevice : []),
    ...(modelKept && gpuModelKept ? plan.ondeviceGpu : []),
    ...(modelKept && g2pModelKept ? plan.ondeviceG2p : []),
    ...(chatKept ? plan.deviceChat : []),
  ])
    if (!out.includes(url)) out.push(url)
  return out
}

/**
 * Whether a model for the graphics chip is among the addresses the models' cache holds (its keys,
 * only looked at): one under a prefix of `plan.gpuModels`.
 */
export const gpuModelAmong = (plan: ShellPlan, keys: readonly string[]): boolean =>
  keys.some((k) => plan.gpuModels.some((p) => k.startsWith(p)))

/** Whether Kokoro is among the addresses the models' cache holds (only looked at). */
export const g2pModelAmong = (plan: ShellPlan, keys: readonly string[]): boolean =>
  keys.some((k) => plan.g2pModels.some((p) => k.startsWith(p)))

/**
 * The runtime files a kept model needs: the WebGPU part only with a model for the graphics chip,
 * Kokoro's phoneme data only with Kokoro.
 */
export const runtimeFilesOf = (
  plan: ShellPlan,
  gpuModelKept: boolean,
  g2pModelKept = false,
): string[] => [
  ...plan.ondevice,
  ...(gpuModelKept ? plan.ondeviceGpu : []),
  ...(g2pModelKept ? plan.ondeviceG2p : []),
]

/**
 * Whether a file of the plan may be kept with this type: an asset's of `assetTypeOk`, and Kokoro's
 * phoneme data also as JSON or bytes - only those files, named by the plan.
 */
export const planFileTypeOk = (plan: ShellPlan, url: string, contentType: string | null): boolean =>
  assetTypeOk(contentType) ||
  (plan.ondeviceG2p.includes(url) &&
    /^application\/(json|octet-stream)/i.test((contentType ?? '').trim()))

/** The app's own caches among the origin's: this version's first, then the earlier ones. */
export const ownCaches = (names: string[], version: string): string[] => [
  ...names.filter((n) => n === cacheNameOf(version)),
  ...names.filter((n) => n.startsWith(PREFIX) && n !== cacheNameOf(version)),
]

/**
 * The caches an earlier version of the app left behind - to delete only when no other window may
 * still run that version (`windows` counts the open windows of the app, this one included). Kept
 * otherwise: an older tab's lazy chunks are answered from them until the next activation.
 */
export const staleCaches = (names: string[], version: string, windows = 0): string[] =>
  windows > 1 ? [] : names.filter((n) => n.startsWith(PREFIX) && n !== cacheNameOf(version))

/** Whether a response may be kept: a whole, successful, same-origin answer. */
export const cacheable = (res: { ok: boolean; status: number; type: string }): boolean =>
  res.ok && res.status === 200 && (res.type === 'basic' || res.type === 'default')

/**
 * Whether a file under `/assets/` may be kept under its hashed name: a script, a style sheet,
 * WebAssembly (or gzipped WebAssembly - the on-device WebGPU runtime's), a font or an image - never a page (a server's 200 HTML fallback for a missing
 * file would otherwise be cached for good under the name of a script).
 */
export const assetTypeOk = (contentType: string | null): boolean =>
  /^(text\/javascript|application\/javascript|text\/css|application\/wasm|application\/(x-)?gzip|font\/|image\/)/i.test(
    (contentType ?? '').trim(),
  )
