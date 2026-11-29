// `media.fitReference` in a worker thread. This package ships no image codec (a host that makes
// reference pictures smaller brings its own), and the hook is awaited on the event loop: work that
// blocks it - a pure-JS decode and resize - holds up every run of the process, and no time bound
// can stop it. `fitReferenceInWorker(module)` runs the host's own module in a `worker_threads`
// Worker instead: one worker per picture, the bytes transferred (not copied) both ways, the worker
// terminated when it has answered - or at once when the call's signal aborts (the agent's time
// bound, a stopped run), which stops even a synchronous loop. No dependency; `node:*` only.
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { Worker, type ResourceLimits } from 'node:worker_threads'
import type { IFittedReference, MediaFitReference } from './media-shared.ts'
import { workerExecArgv } from './subagent.ts'

export interface IFitReferenceWorkerOptions {
  // The export of the module that fits a picture. Default 'fitReference', else the default export.
  exportName?: string
  // The worker's own limits (its V8 heap; a native codec's memory is not counted there).
  resourceLimits?: ResourceLimits
}

// The worker: CommonJS evaluated by Node (`eval: true`), so there is no file to resolve next to
// the library - the same code from the sources, the ESM and CJS builds and the CLI bundle. It
// imports the host's module, calls its function once and posts the answer back.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const own = (b) =>
  b.byteOffset === 0 && b.byteLength === b.buffer.byteLength && !(b.buffer instanceof SharedArrayBuffer)
    ? b
    : b.slice()
parentPort.once('message', async (msg) => {
  try {
    const mod = await import(workerData.href)
    const name = workerData.exportName
    const fit =
      typeof mod[name] === 'function'
        ? mod[name]
        : mod.default && typeof mod.default[name] === 'function'
          ? mod.default[name]
          : typeof mod.default === 'function'
            ? mod.default
            : undefined
    if (!fit) throw new Error('the module has no "' + name + '" function and no default export')
    const out = await fit(msg.picture, msg.bounds, { signal: new AbortController().signal })
    if (!out || !(out.bytes instanceof Uint8Array)) {
      parentPort.postMessage({ ok: true })
      return
    }
    const bytes = own(out.bytes)
    parentPort.postMessage(
      { ok: true, bytes, mediaType: typeof out.mediaType === 'string' ? out.mediaType : undefined },
      [bytes.buffer],
    )
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) })
  }
})
`

// Bytes that own their whole buffer are handed over as they are; a view (a pooled Buffer) is
// copied first, so that transferring it can never take the bytes around it.
const ownBytes = (bytes: Uint8Array): Uint8Array =>
  bytes.byteOffset === 0 &&
  bytes.byteLength === bytes.buffer.byteLength &&
  !(bytes.buffer instanceof SharedArrayBuffer)
    ? bytes
    : bytes.slice()

// The workers this process has started for fitReferenceInWorker, and those still running (tests
// assert that a stopped one is gone).
export const fitReferenceWorkerStats = { started: 0, running: 0 }

const moduleHref = (module: string | URL): string => {
  if (module instanceof URL) {
    return module.href
  }
  if (typeof module === 'string' && /^file:\/\//.test(module)) {
    return new URL(module).href
  }
  if (typeof module === 'string' && path.isAbsolute(module)) {
    return pathToFileURL(module).href
  }
  throw new Error(
    'fitReferenceInWorker: pass the module as an absolute path or a file: URL (e.g. new URL("./fit.js", import.meta.url))',
  )
}

// `media.fitReference` that runs `module`'s fit function (by default its `fitReference` export, a
// `MediaFitReference`; it is given `(picture, bounds)` and a signal that never fires - the worker
// is terminated instead) in a worker thread. The module is imported in each worker; with `sharp`:
//
//   // fit-reference.js
//   import sharp from 'sharp'
//   export const fitReference = async (picture, { maxSide, maxBytes }) => {
//     for (const quality of [85, 70, 55]) {
//       const { data, info } = await sharp(picture.bytes)
//         .rotate()
//         .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
//         .jpeg({ quality })
//         .toBuffer({ resolveWithObject: true })
//       if (data.length <= maxBytes) return { bytes: data, mediaType: `image/${info.format}` }
//     }
//     return undefined
//   }
//
//   media: { imageModel, fitReference: fitReferenceInWorker(new URL('./fit-reference.js', import.meta.url)) }
export const fitReferenceInWorker = (
  module: string | URL,
  options: IFitReferenceWorkerOptions = {},
): MediaFitReference => {
  const href = moduleHref(module)
  const exportName = options.exportName ?? 'fitReference'
  if (typeof exportName !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(exportName)) {
    throw new Error('fitReferenceInWorker: exportName must be a plain identifier')
  }
  return (picture, bounds, callOptions) =>
    new Promise<IFittedReference | undefined>((resolve, reject) => {
      const signal = callOptions?.signal
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('aborted'))
        return
      }
      let worker: Worker
      try {
        const execArgv = workerExecArgv()
        worker = new Worker(WORKER_SOURCE, {
          eval: true,
          workerData: { href, exportName },
          ...(execArgv ? { execArgv } : {}),
          ...(options.resourceLimits ? { resourceLimits: options.resourceLimits } : {}),
        })
      } catch (err) {
        reject(err)
        return
      }
      fitReferenceWorkerStats.started += 1
      fitReferenceWorkerStats.running += 1
      worker.once('exit', () => {
        fitReferenceWorkerStats.running -= 1
      })
      let settled = false
      const finish = (fn: () => void): void => {
        if (settled) {
          return
        }
        settled = true
        signal?.removeEventListener('abort', onAbort)
        void worker.terminate()
        fn()
      }
      const onAbort = (): void => finish(() => reject(signal?.reason ?? new Error('aborted')))
      signal?.addEventListener('abort', onAbort, { once: true })
      worker.on(
        'message',
        (a: { ok?: boolean; bytes?: unknown; mediaType?: unknown; error?: unknown }) => {
          if (!a || a.ok !== true) {
            const why = String(a?.error ?? 'no answer').slice(0, 200)
            finish(() => reject(new Error(`fitReferenceInWorker: ${why}`)))
            return
          }
          finish(() =>
            resolve(
              a.bytes instanceof Uint8Array
                ? {
                    bytes: a.bytes,
                    ...(typeof a.mediaType === 'string' ? { mediaType: a.mediaType } : {}),
                  }
                : undefined,
            ),
          )
        },
      )
      worker.on('error', (err) =>
        finish(() =>
          reject(new Error(`fitReferenceInWorker: the worker failed (${(err as Error).message})`)),
        ),
      )
      worker.on('exit', (code) =>
        finish(() => reject(new Error(`fitReferenceInWorker: the worker exited (code ${code})`))),
      )
      const bytes = ownBytes(picture.bytes)
      worker.postMessage(
        {
          picture: {
            bytes,
            mediaType: picture.mediaType,
            width: picture.width,
            height: picture.height,
            path: picture.path,
          },
          bounds: { maxSide: bounds.maxSide, maxBytes: bounds.maxBytes },
        },
        [bytes.buffer as ArrayBuffer],
      )
    })
}
