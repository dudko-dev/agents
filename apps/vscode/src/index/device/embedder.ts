// The code index's `Embedder` on this device: every text in pieces that fit e5's window whole
// (`splitForWindow`), each with e5's prefix ("passage: " for the code, "query: " for a search), sent
// in small batches to the model's worker thread (`embed-worker.ts`), a text's vector the mean of its
// pieces'. The worker is started at the first call and stopped when idle, on Stop (the signal: a
// running batch cannot be interrupted, so the thread is terminated and the next call starts
// another) and on dispose. The code never leaves this process.
//
// `splitForWindow` and `meanVector` are copies of the app's (`apps/app/src/device-models/adapters.ts`)
// - CHANGE BOTH.
import { estimateTokens } from '@dudko.dev/agent'
import type { Embedder } from '../code-index.ts'
import { E5_DIMENSIONS, E5_WINDOW, e5Input } from './catalog.ts'
import type { EmbedRequest, EmbedResponse } from './embed-worker.ts'
import { meanVector } from './pooling.ts'

/** Texts one call carries to the worker: small, so Stop and other work are never held long. */
export const DEVICE_EMBED_BATCH = 8
/** A worker nobody asked anything of for this long is stopped (its model's memory with it). */
export const DEVICE_IDLE_MS = 10 * 60_000

/**
 * A text in pieces of at most `maxChars` characters AND `maxEstimatedTokens` by the core's
 * estimate, cut at a space where there is one: together they are the whole text, so nothing of it
 * falls past the model's 512 tokens. A text that fits is one piece.
 */
export const splitForWindow = (
  text: string,
  window: { maxChars: number; maxEstimatedTokens: number } = E5_WINDOW,
): string[] => {
  const fits = (s: string) =>
    s.length <= window.maxChars && estimateTokens(s) <= window.maxEstimatedTokens
  if (fits(text)) return [text]
  const pieces: string[] = []
  let rest = text
  while (rest.length > 0) {
    if (fits(rest)) {
      pieces.push(rest)
      break
    }
    // The longest head that fits (the estimate grows with the length), then back to a space.
    let lo = 1
    let hi = Math.min(rest.length, window.maxChars)
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(rest.slice(0, mid))) lo = mid
      else hi = mid - 1
    }
    const space = rest.lastIndexOf(' ', lo - 1)
    const cut = space > lo / 2 ? space + 1 : lo
    pieces.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  return pieces
}

/** What the embedder needs of a worker thread (`node:worker_threads`' Worker; a fake in tests). */
export interface WorkerLike {
  postMessage(m: EmbedRequest): void
  on(event: 'message', fn: (m: EmbedResponse) => void): unknown
  on(event: 'error', fn: (err: Error) => void): unknown
  on(event: 'exit', fn: (code: number) => void): unknown
  terminate(): Promise<number>
}

export interface DeviceEmbedder extends Embedder {
  dispose(): void
}

const isVector = (v: unknown): v is number[] =>
  Array.isArray(v) &&
  v.length === E5_DIMENSIONS &&
  v.every((x) => typeof x === 'number' && Number.isFinite(x))

export const createDeviceEmbedder = (o: {
  id: string
  spawn: () => WorkerLike
  batch?: number
  idleMs?: number
}): DeviceEmbedder => {
  const batch = Math.max(1, o.batch ?? DEVICE_EMBED_BATCH)
  let worker: WorkerLike | undefined
  let rid = 0
  const pending = new Map<
    number,
    { resolve: (v: number[][]) => void; reject: (e: unknown) => void; size: number }
  >()
  let idle: ReturnType<typeof setTimeout> | undefined

  const stop = (reason: unknown) => {
    const w = worker
    worker = undefined
    clearTimeout(idle)
    for (const p of pending.values()) p.reject(reason)
    pending.clear()
    if (w) void w.terminate().catch(() => undefined)
  }
  const workerOf = (): WorkerLike => {
    if (worker) return worker
    const w = o.spawn()
    worker = w
    w.on('message', (m) => {
      const p = pending.get(m?.rid)
      if (!p) return
      pending.delete(m.rid)
      if ('vectors' in m && Array.isArray(m.vectors) && m.vectors.length === p.size) {
        if (m.vectors.every(isVector)) p.resolve(m.vectors)
        else p.reject(new Error('the model on this device answered vectors of another size'))
      } else {
        p.reject(
          new Error(
            `the model on this device failed: ${'error' in m ? String(m.error) : 'a wrong answer'}`,
          ),
        )
      }
      if (pending.size === 0) {
        clearTimeout(idle)
        idle = setTimeout(() => stop(new Error('idle')), o.idleMs ?? DEVICE_IDLE_MS)
        idle.unref?.()
      }
    })
    w.on('error', (err) => {
      if (worker === w) stop(new Error(`the model on this device failed: ${err.message}`))
    })
    w.on('exit', () => {
      if (worker === w) stop(new Error('the model on this device stopped'))
    })
    return w
  }

  const call = (texts: string[], signal?: AbortSignal): Promise<number[][]> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      clearTimeout(idle)
      const w = workerOf()
      const id = ++rid
      // An abort ends THIS call only. The worker is shared - the index's build, its updates and
      // the searches - so it is ended (and the CPU it holds freed) only when nothing else waits on
      // it; otherwise its late answer to this call is ignored (no longer pending).
      const onAbort = () => {
        const reason = signal?.reason ?? new DOMException('Aborted', 'AbortError')
        const p = pending.get(id)
        if (!p) return
        if (pending.size === 1) return stop(reason)
        pending.delete(id)
        p.reject(reason)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(id, {
        size: texts.length,
        resolve: (v) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(v)
        },
        reject: (e) => {
          signal?.removeEventListener('abort', onAbort)
          reject(e)
        },
      })
      w.postMessage({ rid: id, texts })
    })

  return {
    id: o.id,
    embed: async (texts, signal, purpose = 'document') => {
      const split = texts.map((t) => splitForWindow(t))
      const pieces = split.flat().map((p) => e5Input(purpose, p))
      const vectors: number[][] = []
      for (let at = 0; at < pieces.length; at += batch)
        vectors.push(...(await call(pieces.slice(at, at + batch), signal)))
      let n = 0
      return split.map((s) => meanVector(vectors.slice(n, (n += s.length))))
    },
    dispose: () => stop(new Error('disposed')),
  }
}
