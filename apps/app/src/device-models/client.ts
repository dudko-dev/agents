import { host } from '#app-host'
import { useEffect, useSyncExternalStore } from 'react'
import { holdReload } from '../state/reload-safety.ts'
import { STORAGE } from '../storage.ts'
import type { DownloadConsent } from './download.ts'
import {
  DEVICE_MODELS,
  DEVICE_MODEL_IDS,
  browserAbility,
  fitTogether,
  modelBytes,
  modelPrefixes,
  modelUrls,
  type DeviceAbility,
  type DeviceModel,
  type DeviceModelId,
} from './models.ts'
import { readResponse, type DeviceFailure, type DeviceRequest } from './protocol.ts'

/**
 * The page's side of the on-device models: whether each is on this device (read from the cache -
 * no request), the download the person asked for (with its progress and Stop), "Delete the
 * downloaded model", and the calls that run a model. Each JOB has a worker of its own
 * (`device-models.worker.ts`), started by its first call and stopped:
 * - when it has had nothing to do for `IDLE_MS` (the download's at once) - a stopped worker takes
 *   its model out of the tab's memory, and the next call starts a fresh one;
 * - when a transcription is Stopped or runs over its bound (`transcribeBoundMs`): its worker is
 *   terminated - the only way to stop a model mid-run - and the next dictation starts another;
 * - on an iPhone or a device of 2 GB or less, when the other job's model would not fit beside
 *   this one (`fitTogether`): the calls then take turns, and each turn stops the other worker;
 * - when its job's next model runs on the other device (WebAssembly ↔ WebGPU: a worker holds ONE
 *   runtime) - a fresh worker takes it.
 * Nothing starts a worker until a download is confirmed or a model that is here is used.
 */

export type DeviceModelState =
  /** Not read yet - or the storage could not be read (never taken for "not here"). */
  | 'unknown'
  /** Not on this device (or not whole). */
  | 'missing'
  | 'downloading'
  /** Every file is here. */
  | 'ready'
  /** The download failed (`failure`), or the person stopped it (`stopped`). */
  | 'failed'
  | 'stopped'

export interface DeviceModelStatus {
  state: DeviceModelState
  loaded: number
  total: number
  failure?: DeviceFailure
}

export class DeviceModelError extends Error {
  readonly kind: DeviceFailure
  constructor(kind: DeviceFailure) {
    super(`on-device model: ${kind}`)
    this.name = 'DeviceModelError'
    this.kind = kind
  }
}

/** How long a model's worker stays when nothing asks it anything. */
export const IDLE_MS = 120_000

type Job = 'download' | 'embeddings' | 'transcription' | 'image' | 'speech' | 'decision'

interface Pending {
  resolve: (m: {
    vectors?: number[][]
    scores?: number[]
    text?: string
    image?: Uint8Array
    audio?: Float32Array
    rate?: number
  }) => void
  reject: (e: Error) => void
  progress?: (loaded: number, total: number) => void
}

interface Running {
  worker: Worker
  pending: Map<number, Pending>
  model?: DeviceModelId
  idle?: ReturnType<typeof setTimeout>
}

/** What the module reaches of the browser - replaced in the tests. */
export interface ClientEnv {
  /** A worker of the device a model runs on (WebAssembly or WebGPU). */
  makeWorker: (device: DeviceModel['device']) => Worker
  ability: () => DeviceAbility
}

const browserEnv: ClientEnv = {
  // Named by the host (`src/host/web.ts`): a host without models on this device has no worker
  // (and `browserAbility` says so: nothing is offered).
  makeWorker: (device) => {
    const make = device === 'webgpu' ? host.workers.onDeviceModelsGpu : host.workers.onDeviceModels
    if (!make) throw new Error('Models on this device are not part of this build')
    return make()
  },
  ability: browserAbility,
}
let env: ClientEnv = browserEnv

/**
 * Whether this browser has WebGPU WITH an adapter - the only way a model for the graphics chip is
 * offered (`deviceFit`'s `no-webgpu` otherwise). Asked once (`requestAdapter`, no download), never
 * read from the user agent; until it answers, the answer is no.
 */
let webgpuAnswer: Promise<boolean> | undefined
let webgpuNow: boolean | undefined
const webgpuListeners = new Set<() => void>()

type ProbedAdapter = {
  features?: { has(name: string): boolean }
  limits?: { maxBufferSize?: number }
}

/**
 * What the adapter the probe found can do: `shader-f16` (a model of 16-bit math needs it) and its
 * `maxBufferSize` (a heavy model needs a big one) - read from the adapter, never the user agent.
 */
let webgpuDetails: { f16: boolean; gpuBuffer?: number } = { f16: false }
export const webgpuAbility = (): { f16: boolean; gpuBuffer?: number } => webgpuDetails

export const probeWebgpu = (
  nav: { gpu?: { requestAdapter(): Promise<unknown> } } | undefined = typeof navigator ===
  'undefined'
    ? undefined
    : (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }),
): Promise<boolean> =>
  (webgpuAnswer ??= (async () => {
    try {
      const adapter = nav?.gpu ? ((await nav.gpu.requestAdapter()) as ProbedAdapter | null) : null
      if (!adapter) return false
      const buffer = adapter.limits?.maxBufferSize
      webgpuDetails = {
        f16: adapter.features?.has('shader-f16') === true,
        ...(typeof buffer === 'number' && buffer > 0 ? { gpuBuffer: buffer } : {}),
      }
      return true
    } catch {
      return false
    }
  })().then((yes) => {
    webgpuNow = yes
    for (const l of [...webgpuListeners]) l()
    return yes
  }))

/**
 * WebGPU with an adapter, for React: undefined until asked, then the answer. `ask` false: not
 * asked by this caller (a model for the graphics chip that is not on the device needs no answer) -
 * an answer another caller got is still given.
 */
export const useWebgpu = (ask = true): boolean | undefined => {
  const value = useSyncExternalStore(
    (l) => {
      webgpuListeners.add(l)
      return () => webgpuListeners.delete(l)
    },
    () => webgpuNow,
    () => webgpuNow,
  )
  useEffect(() => {
    if (ask) void probeWebgpu()
  }, [ask])
  // A host without the WebGPU worker (the Chrome extension) runs nothing on the graphics chip.
  return value === undefined ? undefined : value && deviceModelsGpuBuilt()
}

/**
 * This browser's `DeviceAbility` with the WebGPU probe's answer (`useWebgpu`): an adapter, and
 * then what it can do (`shader-f16`, `maxBufferSize`) - not known yet is no.
 */
export const abilityWith = (webgpu: boolean | undefined): DeviceAbility => ({
  ...env.ability(),
  webgpu: webgpu === true,
  ...(webgpu === true ? webgpuAbility() : {}),
})

/** Whether this build runs models on the graphics chip (its host names that worker too). */
export const deviceModelsGpuBuilt = (): boolean => host.workers.onDeviceModelsGpu !== undefined

/** Whether this build can run models on the device at all (its host names the worker). */
export const deviceModelsBuilt = (): boolean => host.workers.onDeviceModels !== undefined

const initial = (id: DeviceModelId): DeviceModelStatus => ({
  state: 'unknown',
  loaded: 0,
  total: modelBytes(id),
})

const statuses = new Map<DeviceModelId, DeviceModelStatus>(
  DEVICE_MODEL_IDS.map((id) => [id, initial(id)]),
)
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of [...listeners]) l()
}
const set = (id: DeviceModelId, next: DeviceModelStatus) => {
  statuses.set(id, next)
  notify()
}

const abortReason = (signal: AbortSignal) =>
  signal.reason ?? new DOMException('Aborted', 'AbortError')

const jobs = new Map<Job, Running>()
let nextRid = 1

/** Stop a job's worker: every call it had fails with `kind`. */
const stop = (job: Job, kind: DeviceFailure) => {
  const r = jobs.get(job)
  if (!r) return
  jobs.delete(job)
  if (r.idle) clearTimeout(r.idle)
  r.worker.terminate()
  for (const p of r.pending.values()) p.reject(new DeviceModelError(kind))
  r.pending.clear()
}

const runningOf = (job: Job, device: DeviceModel['device'] = 'wasm'): Running => {
  const had = jobs.get(job)
  if (had) return had
  const worker = env.makeWorker(device)
  const r: Running = { worker, pending: new Map() }
  worker.onmessage = (event: MessageEvent) => {
    const m = readResponse(event.data)
    if (!m) return
    const p = r.pending.get(m.rid)
    if (!p) return
    if (m.op === 'progress') return p.progress?.(m.loaded, m.total)
    r.pending.delete(m.rid)
    settled(job, r)
    if (m.op === 'ok') p.resolve(m)
    else p.reject(new DeviceModelError(m.kind))
  }
  // The worker could not start or died (memory): every call fails, the next one starts it again.
  worker.onerror = () => {
    if (jobs.get(job) === r) stop(job, 'failed')
  }
  jobs.set(job, r)
  return r
}

/** A timer that does not keep a process alive by itself (Node, in the tests). */
const later = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
  const t = setTimeout(fn, ms)
  ;(t as { unref?: () => void }).unref?.()
  return t
}

/** A call came back: with nothing more to do, the worker goes after a while (a download's at once). */
const settled = (job: Job, r: Running) => {
  if (r.pending.size > 0 || jobs.get(job) !== r) return
  if (r.idle) clearTimeout(r.idle)
  if (job === 'download') return stop(job, 'aborted')
  r.idle = later(() => {
    if (jobs.get(job) === r && r.pending.size === 0) stop(job, 'aborted')
  }, IDLE_MS)
}

type Body = DeviceRequest extends infer R
  ? R extends { rid: number }
    ? Omit<R, 'rid'>
    : never
  : never

/** The calls of a device whose two models do not fit together take turns (`fitTogether`). */
let turn: Promise<void> = Promise.resolve()

const OTHER: Partial<Record<Job, Job>> = {
  embeddings: 'transcription',
  transcription: 'embeddings',
}

const post = (
  job: Job,
  body: Body,
  options: { progress?: (loaded: number, total: number) => void; onRid?: (rid: number) => void },
  transfer: Transferable[],
) =>
  new Promise<{
    vectors?: number[][]
    scores?: number[]
    text?: string
    image?: Uint8Array
    tensor?: Uint8Array
    audio?: Float32Array
    rate?: number
  }>((resolve, reject) => {
    // A worker holds one runtime (WebAssembly or WebGPU): a model of the other kind gets a fresh one.
    const was = jobs.get(job)
    if (
      was?.model &&
      'model' in body &&
      job !== 'download' &&
      DEVICE_MODELS[was.model].device !== DEVICE_MODELS[body.model].device
    )
      stop(job, 'aborted')
    const r = runningOf(
      job,
      'model' in body && job !== 'download' ? DEVICE_MODELS[body.model].device : 'wasm',
    )
    if (r.idle) clearTimeout(r.idle)
    r.idle = undefined
    if ('model' in body && job !== 'download') r.model = body.model
    const rid = nextRid++
    r.pending.set(rid, { resolve, reject, progress: options.progress })
    options.onRid?.(rid)
    r.worker.postMessage({ ...body, rid }, transfer)
  })

const call = async (
  job: Job,
  body: Body,
  options: {
    progress?: (loaded: number, total: number) => void
    onRid?: (rid: number) => void
    /** Stopped while it waited for its turn: it is not posted at all. */
    signal?: AbortSignal
  } = {},
  transfer: Transferable[] = [],
): Promise<{
  vectors?: number[][]
  scores?: number[]
  text?: string
  image?: Uint8Array
  tensor?: Uint8Array
  audio?: Float32Array
  rate?: number
}> => {
  const other = OTHER[job]
  const model = 'model' in body ? body.model : undefined
  const otherModel = other ? jobs.get(other)?.model : undefined
  const apart =
    other &&
    model &&
    (otherModel ? !fitTogether([model, otherModel], env.ability()) : !fitsBeside(model))
  if (!apart) return post(job, body, options, transfer)
  // One model at a time: wait for the turn, stop the other job's worker, run, hand the turn on.
  const before = turn
  let release = () => {}
  turn = new Promise<void>((resolve) => (release = resolve))
  await before
  try {
    if (options.signal?.aborted) throw abortReason(options.signal)
    stop(other!, 'aborted')
    return await post(job, body, options, transfer)
  } finally {
    release()
  }
}

/** Whether a model fits beside ANY model of the other job (so its calls never need a turn). */
const fitsBeside = (id: DeviceModelId): boolean => {
  const kind = DEVICE_MODELS[id].kind
  return DEVICE_MODEL_IDS.filter((o) => DEVICE_MODELS[o].kind !== kind).every((o) =>
    fitTogether([id, o], env.ability()),
  )
}

const openCache = () => caches.open(STORAGE.deviceModels)

/**
 * Read whether a model is here, from the cache (no request, no worker). A storage that cannot be
 * read says nothing: the state stays what it was - `unknown` stays `unknown`, never `missing`,
 * which would turn Search by meaning off and delete its vectors over a moment's error.
 */
export const checkDeviceModel = async (id: DeviceModelId): Promise<DeviceModelState> => {
  const now = statuses.get(id) ?? initial(id)
  if (now.state === 'downloading') return now.state
  let kept: boolean
  try {
    // Reading makes nothing: no cache until a download puts a file in it.
    if (await caches.has(STORAGE.deviceModels)) {
      const cache = await openCache()
      kept = (await Promise.all(modelUrls(id).map((u) => cache.match(u)))).every(Boolean)
    } else kept = false
  } catch {
    return (statuses.get(id) ?? initial(id)).state
  }
  const after = statuses.get(id) ?? initial(id)
  if (after.state === 'downloading') return after.state
  const state: DeviceModelState = kept
    ? 'ready'
    : after.state === 'failed' || after.state === 'stopped'
      ? after.state
      : 'missing'
  if (state !== after.state) set(id, { ...after, state, ...(kept ? { loaded: after.total } : {}) })
  return state
}

const downloadsInFlight = new Map<DeviceModelId, number>()
// A reload would end a download under way (`state/reload-safety.ts`).
holdReload(() => downloadsInFlight.size > 0)

/**
 * Download a model: ONLY from the consent's confirm button, with the size the person was shown
 * (the worker refuses anything else before a request - `download.ts`). Then, where the app has a
 * service worker, the runtime is kept for offline use too (`keepRuntimeOffline`).
 */
export const downloadDeviceModel = async (consent: DownloadConsent): Promise<void> => {
  const id = consent.model as DeviceModelId
  if (!DEVICE_MODEL_IDS.includes(id) || downloadsInFlight.has(id)) return
  set(id, { state: 'downloading', loaded: 0, total: modelBytes(id) })
  try {
    await call(
      'download',
      { op: 'download', model: id, consent: { model: consent.model, bytes: consent.bytes } },
      {
        onRid: (rid) => downloadsInFlight.set(id, rid),
        progress: (loaded, total) => set(id, { state: 'downloading', loaded, total }),
      },
    )
    set(id, { state: 'ready', loaded: modelBytes(id), total: modelBytes(id) })
    void keepRuntimeOffline()
  } catch (err) {
    const kind = err instanceof DeviceModelError ? err.kind : 'failed'
    const was = statuses.get(id) ?? initial(id)
    set(id, {
      state: kind === 'aborted' ? 'stopped' : 'failed',
      loaded: was.loaded,
      total: was.total,
      ...(kind === 'aborted' ? {} : { failure: kind }),
    })
  } finally {
    downloadsInFlight.delete(id)
  }
}

/** Stop a download: the files that arrived whole stay, the one arriving is dropped. */
export const stopDeviceDownload = (id: DeviceModelId): void => {
  const rid = downloadsInFlight.get(id)
  if (rid !== undefined && jobs.has('download'))
    void call('download', { op: 'abort', target: rid }).catch(() => undefined)
}

/**
 * "Delete the downloaded model": the worker that runs it stopped (its memory freed), then every
 * file of its repositories (`modelPrefixes`) out of the cache - any revision.
 */
export const deleteDeviceModel = async (id: DeviceModelId): Promise<void> => {
  stopDeviceDownload(id)
  for (const [job, r] of [...jobs]) if (r.model === id) stop(job, 'aborted')
  try {
    if (await caches.has(STORAGE.deviceModels)) {
      const cache = await openCache()
      const prefixes = modelPrefixes(id)
      for (const req of await cache.keys())
        if (prefixes.some((p) => req.url.startsWith(p))) await cache.delete(req.url)
    }
  } catch {
    /* no Cache API here */
  }
  set(id, { state: 'missing', loaded: 0, total: modelBytes(id) })
}

/**
 * The entailment logits of each hypothesis by the on-device classifier (the Decisions role, here
 * in its worker). Short: Stop (the core's abort) does not wait for it, and its answer is dropped.
 */
export const classifyOnDevice = async (
  id: DeviceModelId,
  premise: string,
  hypotheses: string[],
  signal?: AbortSignal,
): Promise<number[]> => {
  if (signal?.aborted) throw abortReason(signal)
  const running = call('decision', { op: 'classify', model: id, premise, hypotheses }, { signal })
  const scores = (r: { scores?: number[] }) => {
    if (!r.scores || r.scores.length !== hypotheses.length) throw new DeviceModelError('failed')
    return r.scores
  }
  if (!signal) return scores(await running)
  return new Promise<number[]>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) => {
        try {
          resolve(scores(r))
        } catch (err) {
          reject(err)
        }
      },
      (e: unknown) => reject(e),
    )
    void running.finally(() => signal.removeEventListener('abort', onAbort)).catch(() => undefined)
  })
}

/** Vectors of texts by an on-device embedding model (here, in its worker). */
export const embedOnDevice = async (
  id: DeviceModelId,
  texts: string[],
  purpose: 'document' | 'query',
  signal?: AbortSignal,
): Promise<number[][]> => {
  if (signal?.aborted) throw abortReason(signal)
  const running = call('embeddings', { op: 'embed', model: id, texts, purpose }, { signal })
  if (!signal) return (await running).vectors ?? []
  // A batch is short: Stop does not wait for it, and its answer is dropped.
  return new Promise<number[][]>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) => resolve(r.vectors ?? []),
      (e: unknown) => reject(e),
    )
    void running.finally(() => signal.removeEventListener('abort', onAbort)).catch(() => undefined)
  })
}

/**
 * Text of 16 kHz mono samples by an on-device Whisper model (here, in its worker). Stop, or a run
 * over `boundMs`, TERMINATES its worker - the model stops working at once, its memory is freed,
 * and the next call starts a fresh one.
 */
export const transcribeOnDevice = async (
  id: DeviceModelId,
  samples: Float32Array,
  language: string | undefined,
  signal: AbortSignal | undefined,
  boundMs: number,
): Promise<string> => {
  if (signal?.aborted) throw abortReason(signal)
  const running = call(
    'transcription',
    { op: 'transcribe', model: id, samples, ...(language ? { language } : {}) },
    { ...(signal ? { signal } : {}) },
    [samples.buffer],
  )
  return new Promise<string>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal!))
      stop('transcription', 'aborted')
    }
    const timer = later(() => {
      reject(new DeviceModelError('timeout'))
      stop('transcription', 'timeout')
    }, boundMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) => resolve(r.text ?? ''),
      (e: unknown) => reject(e),
    )
    void running
      .finally(() => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      })
      .catch(() => undefined)
  })
}

/** A picture being made on this device: how far it is (image tokens made of all), for the chat. */
export interface DeviceImageProgress {
  model: DeviceModelId
  /** Image tokens made so far, and of how many (0 of 0 while the model is loaded). */
  done: number
  total: number
}

let imageProgress: DeviceImageProgress | undefined
let imageSeq = 0
const imageListeners = new Set<() => void>()
const noteImage = (next: DeviceImageProgress | undefined) => {
  imageProgress = next
  for (const l of [...imageListeners]) l()
}

/** The picture being made now (undefined when none is). */
export const deviceImageProgress = (): DeviceImageProgress | undefined => imageProgress

/** The picture being made now, for React (undefined when none is). */
export const useDeviceImageProgress = (): DeviceImageProgress | undefined =>
  useSyncExternalStore(
    (l) => {
      imageListeners.add(l)
      return () => imageListeners.delete(l)
    },
    () => imageProgress,
    () => imageProgress,
  )

/**
 * Stop the picture being made: its worker is TERMINATED (the only way to stop a model mid-run -
 * its memory goes with it), the call fails as stopped, and the next picture starts a fresh one.
 */
export const stopDeviceImage = (): void => stop('image', 'aborted')

/**
 * A picture (PNG bytes) from a description, by an on-device model of pictures (in its worker, on
 * the graphics chip). Its progress is published (`useDeviceImageProgress`); Stop - the run's
 * signal, the chat's Stop on the line - or a run over `boundMs` TERMINATES its worker.
 */
export const generateImageOnDevice = async (
  id: DeviceModelId,
  prompt: string,
  signal: AbortSignal | undefined,
  boundMs: number,
): Promise<Uint8Array> => {
  if (signal?.aborted) throw abortReason(signal)
  const mine = ++imageSeq
  const note = (next: DeviceImageProgress | undefined) => {
    if (imageSeq === mine) noteImage(next)
  }
  note({ model: id, done: 0, total: 0 })
  const running =
    DEVICE_MODELS[id].painter === 'flux' || DEVICE_MODELS[id].painter === 'sana'
      ? stagedPicture(id, prompt, signal, note)
      : call(
          'image',
          { op: 'image', model: id, prompt },
          {
            ...(signal ? { signal } : {}),
            progress: (done, total) => note({ model: id, done, total }),
          },
        )
  return new Promise<Uint8Array>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal!))
      stop('image', 'aborted')
    }
    const timer = later(() => {
      reject(new DeviceModelError('timeout'))
      stop('image', 'timeout')
    }, boundMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) => (r.image ? resolve(r.image) : reject(new DeviceModelError('failed'))),
      (e: unknown) => reject(e),
    )
    void running
      .finally(() => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        note(undefined)
      })
      .catch(() => undefined)
  })
}

/**
 * A picture of a model of stages (FLUX.2 klein, SANA-Sprint): its three stages one after another,
 * EACH IN A FRESH WORKER ended as soon as its stage is done - onnxruntime's WebGPU backend does not
 * give back the graphics memory of a session that has run, and only ending the worker frees it
 * (FLUX's card). What a stage gives (the prompt's embeddings, then the latents) goes to the next
 * through the page. Progress: the encoder is step 1, the transformer's steps (FLUX 4, SANA 2)
 * after it, the decoder last.
 */
const stagedPicture = async (
  id: DeviceModelId,
  prompt: string,
  signal: AbortSignal | undefined,
  note: (next: DeviceImageProgress | undefined) => void,
): Promise<{ image?: Uint8Array }> => {
  const steps = DEVICE_MODELS[id].painter === 'sana' ? 2 : 4
  const total = steps + 2
  const stage = async (body: Body) => {
    try {
      return await call('image', body, {
        ...(signal ? { signal } : {}),
        progress: (done) => note({ model: id, done: 1 + done, total }),
      })
    } finally {
      // Whatever the stage did, its worker goes: the next stage starts with the chip's memory free.
      stop('image', 'aborted')
    }
  }
  const embeds = await stage({ op: 'image', model: id, prompt, stage: 'encode' })
  if (!embeds.tensor) throw new DeviceModelError('failed')
  note({ model: id, done: 1, total })
  const latents = await stage({
    op: 'image',
    model: id,
    prompt,
    stage: 'denoise',
    tensor: embeds.tensor,
  })
  if (!latents.tensor) throw new DeviceModelError('failed')
  note({ model: id, done: 1 + steps, total })
  return stage({ op: 'image', model: id, prompt, stage: 'decode', tensor: latents.tensor })
}

/**
 * A piece of text read in the person's own voice by the on-device voice model (in its worker, on
 * the graphics chip): 24 kHz samples. The clip goes to that worker only. Stop (the Listen button's
 * signal) or a piece over `boundMs` TERMINATES its worker; the next piece starts a fresh one.
 */
export const speakOnDevice = async (
  id: DeviceModelId,
  text: string,
  voice: { name: string; clip: Float32Array },
  signal: AbortSignal | undefined,
  boundMs: number,
  language?: string,
): Promise<Float32Array> => {
  if (signal?.aborted) throw abortReason(signal)
  const clip = voice.clip.slice()
  const running = call(
    'speech',
    { op: 'speak', model: id, text, clip, voice: voice.name, ...(language ? { language } : {}) },
    { ...(signal ? { signal } : {}) },
    [clip.buffer],
  )
  return new Promise<Float32Array>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal!))
      stop('speech', 'aborted')
    }
    const timer = later(() => {
      reject(new DeviceModelError('timeout'))
      stop('speech', 'timeout')
    }, boundMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) => (r.audio ? resolve(r.audio) : reject(new DeviceModelError('failed'))),
      (e: unknown) => reject(e),
    )
    void running
      .finally(() => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      })
      .catch(() => undefined)
  })
}

/**
 * A piece of text read in one of a model's own voices (Supertonic) in its worker: the samples
 * and their rate. Only the text goes to that worker. Stop or a piece over `boundMs` TERMINATES it.
 */
export const sayOnDevice = async (
  id: DeviceModelId,
  text: string,
  voice: string,
  language: string | undefined,
  signal: AbortSignal | undefined,
  boundMs: number,
): Promise<{ audio: Float32Array; rate: number }> => {
  if (signal?.aborted) throw abortReason(signal)
  const running = call(
    'speech',
    { op: 'say', model: id, text, voice, ...(language ? { language } : {}) },
    { ...(signal ? { signal } : {}) },
  )
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal!))
      stop('speech', 'aborted')
    }
    const timer = later(() => {
      reject(new DeviceModelError('timeout'))
      stop('speech', 'timeout')
    }, boundMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    running.then(
      (r) =>
        r.audio && r.rate
          ? resolve({ audio: r.audio, rate: r.rate })
          : reject(new DeviceModelError('failed')),
      (e: unknown) => reject(e),
    )
    void running
      .finally(() => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      })
      .catch(() => undefined)
  })
}

/** Whether every file of the on-device runtime is kept by the service worker (offline use). */
let runtimeOffline: boolean | undefined
const offlineListeners = new Set<() => void>()

const askServiceWorker = async (type: 'keep-ondevice' | 'ondevice-kept'): Promise<boolean> => {
  const reg = await navigator.serviceWorker?.getRegistration?.()
  const sw = reg?.active
  if (!sw) return false
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel()
    const timer = later(() => resolve(false), 120_000)
    channel.port1.onmessage = (e: MessageEvent) => {
      clearTimeout(timer)
      resolve((e.data as { kept?: unknown } | null)?.kept === true)
    }
    sw.postMessage({ type }, [channel.port2])
  })
}

const noteOffline = (kept: boolean) => {
  runtimeOffline = kept
  for (const l of [...offlineListeners]) l()
}

/**
 * After a download: ask the service worker to keep the runtime (the worker's script, transformers
 * and onnxruntime-web, its WebAssembly) now, so the model works offline from this moment; every
 * later version of the app keeps it too while a model is on the device (`sw.ts`). No service
 * worker (a browser without one, the tests): nothing is kept, and Settings promises no offline.
 */
export const keepRuntimeOffline = async (): Promise<boolean> => {
  let kept = false
  try {
    kept = await askServiceWorker('keep-ondevice')
  } catch {
    kept = false
  }
  noteOffline(kept)
  return kept
}

/** Whether the runtime is kept for offline use (asked of the service worker once). */
export const useRuntimeOffline = (): boolean | undefined => {
  const value = useSyncExternalStore(
    (l) => {
      offlineListeners.add(l)
      return () => offlineListeners.delete(l)
    },
    () => runtimeOffline,
    () => runtimeOffline,
  )
  useEffect(() => {
    if (runtimeOffline !== undefined) return
    void askServiceWorker('ondevice-kept')
      .catch(() => false)
      .then((kept) => noteOffline(kept))
  }, [])
  return value
}

/** Room for a download, as the browser states it (`navigator.storage.estimate`). */
export interface StorageRoom {
  /** Bytes the site may still store, when the browser says. */
  free?: number
}

export const storageRoom = async (): Promise<StorageRoom> => {
  try {
    const e = await navigator.storage?.estimate?.()
    if (!e || typeof e.quota !== 'number') return {}
    return { free: Math.max(0, e.quota - (e.usage ?? 0)) }
  } catch {
    return {}
  }
}

/** Whether the room the browser states takes a model (with a tenth spare). */
export const roomFor = (room: StorageRoom, bytes: number): boolean =>
  room.free === undefined || room.free >= bytes * 1.1

/** After the person's yes: ask the browser to keep the site's storage (it may say no). */
export const askToKeepStorage = (): void => {
  try {
    void navigator.storage?.persist?.().catch(() => false)
  } catch {
    /* no Storage API */
  }
}

/** Whether the browser said it keeps the site's storage (`navigator.storage.persisted`). */
export const storageKept = async (): Promise<boolean | undefined> => {
  try {
    return await navigator.storage?.persisted?.()
  } catch {
    return undefined
  }
}

export const deviceModelStatus = (id: DeviceModelId): DeviceModelStatus =>
  statuses.get(id) ?? initial(id)

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

// Another tab may have downloaded or deleted a model: read again when this one comes back.
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    for (const [id, s] of statuses) if (s.state !== 'unknown') void checkDeviceModel(id)
  })

/** A model's status for React; the first read checks the cache. */
export const useDeviceModel = (id: DeviceModelId): DeviceModelStatus => {
  const status = useSyncExternalStore(
    subscribe,
    () => deviceModelStatus(id),
    () => deviceModelStatus(id),
  )
  const unknown = status.state === 'unknown'
  useEffect(() => {
    if (unknown) void checkDeviceModel(id)
  }, [id, unknown])
  return status
}

/**
 * The states of several models at once (a picker of the models on the device): each read from the
 * cache as `useDeviceModel` reads one. `ids` is the same list for the component's life.
 */
export const useDeviceModelStates = (
  ids: readonly DeviceModelId[],
): Record<string, DeviceModelStatus['state']> => {
  const key = useSyncExternalStore(
    subscribe,
    () => ids.map((id) => deviceModelStatus(id).state).join('|'),
    () => ids.map((id) => deviceModelStatus(id).state).join('|'),
  )
  useEffect(() => {
    for (const id of ids) if (deviceModelStatus(id).state === 'unknown') void checkDeviceModel(id)
    // `ids` is the same list for the component's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join('|')])
  const states = key.split('|')
  return Object.fromEntries(ids.map((id, i) => [id, states[i] as DeviceModelStatus['state']]))
}

/** For the tests: as at load, with the browser's parts replaced. */
export const resetDeviceModelsForTests = (replace: Partial<ClientEnv> = {}): void => {
  for (const id of DEVICE_MODEL_IDS) statuses.set(id, initial(id))
  for (const job of [...jobs.keys()]) stop(job, 'aborted')
  downloadsInFlight.clear()
  runtimeOffline = undefined
  imageProgress = undefined
  webgpuAnswer = undefined
  webgpuNow = undefined
  webgpuDetails = { f16: false }
  turn = Promise.resolve()
  env = { ...browserEnv, ...replace }
}

/** For the tests: which jobs have a worker now. */
export const runningJobsForTests = (): string[] => [...jobs.keys()].sort()
