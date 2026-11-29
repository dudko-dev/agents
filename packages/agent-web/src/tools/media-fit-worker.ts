import { serveFitReferenceWorker } from './media-fit.js'

/**
 * The Web Worker side of `fitReferenceInWorker`: the entry
 * `@dudko.dev/agent-web/fit-reference-worker`. Loaded as a worker it serves `fitReferenceImage`
 * by itself - a reference picture over the bounds decoded, scaled and encoded off the page's
 * thread:
 *
 * ```ts
 * // Vite
 * import FitWorker from '@dudko.dev/agent-web/fit-reference-worker?worker'
 * createAgent({ media: { imageModel, fitReference: fitReferenceInWorker(() => new FitWorker()) } })
 * ```
 *
 * One worker fits one picture and is terminated by the page when it has answered, or at the
 * agent's time bound. Web APIs only (`createImageBitmap`, `OffscreenCanvas`); nothing else is
 * imported, so the worker's chunk is a few kilobytes.
 */
export { serveFitReferenceWorker, fitReferenceImage } from './media-fit.js'

// Served only inside a worker (not when a page, or a test, imports the module).
const inWorker = (): boolean => {
  const g = globalThis as { WorkerGlobalScope?: unknown; document?: unknown }
  return typeof g.WorkerGlobalScope !== 'undefined' && typeof g.document === 'undefined'
}

if (inWorker()) serveFitReferenceWorker()
