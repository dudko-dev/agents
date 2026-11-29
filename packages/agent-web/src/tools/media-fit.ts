// `media.fitReference` for the browser: a reference picture over the bounds made small enough to
// send, with the browser's own codecs - `createImageBitmap` decodes and scales, an
// `OffscreenCanvas` encodes. Web APIs only (no DOM, no `node:*`): it works in a page and in a
// Web Worker. On a page's thread the encode is a long task (about 200 ms for a 4096 px JPEG), so a
// host runs it in a worker: `fitReferenceInWorker(() => new Worker(...))` with the
// `@dudko.dev/agent-web/fit-reference-worker` entry, which serves `fitReferenceImage` by itself.
//
// Types only from the shared file: the worker entry stays a few kilobytes.
import type {
  IFittedReference,
  IFitReferenceOptions,
  IReferenceBounds,
  IReferencePicture,
  MediaFitReference,
} from './media-shared.js'

/** JPEG qualities tried at each size, best first. */
const QUALITIES = [0.85, 0.72, 0.6]
/** How much smaller each next size is (on each side), and how many sizes are tried. */
const STEP = 0.75
const SIZES = 6

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** Width and height scaled by `scale`, rounded DOWN (never over the bound), at least 1. */
const scaled = (width: number, height: number, scale: number) => ({
  width: Math.max(1, Math.floor(width * scale)),
  height: Math.max(1, Math.floor(height * scale)),
})

const isPortrait = (w: number, h: number) => w < h

/**
 * The picture decoded and scaled so that its longer side is at most `maxSide`, as the browser
 * shows it (EXIF orientation applied).
 *
 * Only the SHORTER side is asked for (`resizeWidth` or `resizeHeight`): the browser keeps the
 * aspect, so the picture is never stretched. The header's width and height are the stored ones; a
 * phone's portrait photo is stored landscape with an orientation tag, and the browser turns it -
 * then the side asked for was the longer one of the turned picture and the result is smaller than
 * it could be (never larger), so it is decoded once more with the side it really has.
 *
 * A browser that ignores the resize options hands back the picture at its full size: it is then
 * scaled when it is drawn (`drawImage`, smoothing 'high') - the same result, with the full-size
 * bitmap held in memory meanwhile.
 */
const decodeScaled = async (
  blob: Blob,
  width: number,
  height: number,
  maxSide: number,
): Promise<ImageBitmap> => {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const target = scaled(width, height, scale)
  const decode = (portrait: boolean, w: number, h: number) =>
    createImageBitmap(
      blob,
      portrait
        ? { resizeWidth: w, resizeQuality: 'high' }
        : { resizeHeight: h, resizeQuality: 'high' },
    )
  const first = await decode(isPortrait(width, height), target.width, target.height)
  const turned =
    width !== height &&
    isPortrait(first.width, first.height) !== isPortrait(width, height) &&
    Math.max(first.width, first.height) < Math.max(target.width, target.height)
  if (!turned) return first
  first.close()
  // The browser turned it: the stored height is its width now.
  const again = scaled(height, width, scale)
  return decode(isPortrait(height, width), again.width, again.height)
}

/** What fits in `maxSide`, from the bitmap as it is (in case the resize options were ignored). */
const fitSide = (bitmap: ImageBitmap, maxSide: number) =>
  scaled(bitmap.width, bitmap.height, Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height)))

const draw = (bitmap: ImageBitmap, width: number, height: number, opaque: boolean) => {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('fitReferenceImage: no 2D canvas')
  if (opaque) {
    // JPEG has no transparency: what was transparent becomes white, not black.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, width, height)
  return canvas
}

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer())

/**
 * `media.fitReference` with the browser's codecs. The longer side is brought to at most
 * `maxSide`; a PNG stays a PNG when it then fits in `maxBytes` (a screenshot keeps sharp text),
 * anything else - and a PNG that does not fit - becomes a JPEG (on white where it was
 * transparent), at falling quality and then falling size until it fits. undefined when this
 * browser cannot do it (no `createImageBitmap` / `OffscreenCanvas`), cannot decode the picture, or
 * nothing it tried fits: the agent then refuses the picture. Stops when `options.signal` aborts.
 *
 * Decoding (`createImageBitmap` of a Blob) happens off the calling thread in Chromium and Safari;
 * the encode (`convertToBlob`) does not on a page's thread - run this in a worker
 * (`fitReferenceInWorker`) on a page that must keep answering.
 */
export const fitReferenceImage: MediaFitReference = async (
  picture: IReferencePicture,
  bounds: IReferenceBounds,
  options?: IFitReferenceOptions,
): Promise<IFittedReference | undefined> => {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    return undefined
  }
  const { maxSide, maxBytes } = bounds ?? ({} as IReferenceBounds)
  if (!positive(maxSide) || !positive(maxBytes)) return undefined
  if (
    !(picture?.bytes instanceof Uint8Array) ||
    !positive(picture.width) ||
    !positive(picture.height)
  )
    return undefined
  const signal = options?.signal
  signal?.throwIfAborted()
  let bitmap: ImageBitmap
  try {
    bitmap = await decodeScaled(
      new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: picture.mediaType }),
      picture.width,
      picture.height,
      maxSide,
    )
  } catch {
    signal?.throwIfAborted()
    return undefined // a picture this browser cannot decode
  }
  try {
    let size = fitSide(bitmap, maxSide)
    if (picture.mediaType === 'image/png') {
      signal?.throwIfAborted()
      const png = await draw(bitmap, size.width, size.height, false).convertToBlob({
        type: 'image/png',
      })
      if (png.size <= maxBytes) return { bytes: await bytesOf(png), mediaType: 'image/png' }
    }
    for (let step = 0; step < SIZES; step++) {
      const canvas = draw(bitmap, size.width, size.height, true)
      for (const quality of QUALITIES) {
        signal?.throwIfAborted()
        const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality })
        if (jpeg.size <= maxBytes) return { bytes: await bytesOf(jpeg), mediaType: jpeg.type }
      }
      size = scaled(size.width, size.height, STEP)
    }
    return undefined
  } finally {
    bitmap.close()
  }
}

// ── in a Web Worker ──────────────────────────────────────────────────────────

/** What the page posts to the worker, and what the worker answers. */
interface FitRequest {
  type: 'fit-reference'
  picture: IReferencePicture
  bounds: IReferenceBounds
}
type FitAnswer =
  | { type: 'fit-reference'; ok: true; bytes?: Uint8Array; mediaType?: string }
  | { type: 'fit-reference'; ok: false; error: string }

/** The slice of a Worker this needs (a `Worker`, or anything shaped like one in a test). */
export interface FitReferenceWorker {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (ev: any) => void): void
  terminate(): void
}

/** Bytes that own their whole buffer can be handed over as they are; a view is copied first. */
const ownBytes = (bytes: Uint8Array): Uint8Array =>
  bytes.byteOffset === 0 &&
  bytes.byteLength === bytes.buffer.byteLength &&
  !(typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer)
    ? bytes
    : bytes.slice()

/**
 * `media.fitReference` that runs in a Web Worker: one worker per picture, from `createWorker`,
 * terminated when it has answered - or at once when the call's signal aborts (the agent's time
 * bound, a stopped run), so a stuck decode is stopped, not just left behind. The picture's bytes
 * are transferred to the worker, not copied. The worker is the `fit-reference-worker` entry (or a
 * script that calls `serveFitReferenceWorker`):
 *
 * ```ts
 * // Vite
 * import FitWorker from '@dudko.dev/agent-web/fit-reference-worker?worker'
 * media: { imageModel, fitReference: fitReferenceInWorker(() => new FitWorker()) }
 * // bundlers that follow `new URL(..., import.meta.url)`
 * fitReferenceInWorker(
 *   () =>
 *     new Worker(new URL('@dudko.dev/agent-web/fit-reference-worker', import.meta.url), {
 *       type: 'module',
 *     }),
 * )
 * ```
 */
export const fitReferenceInWorker =
  (createWorker: () => FitReferenceWorker): MediaFitReference =>
  (picture, bounds, options) =>
    new Promise<IFittedReference | undefined>((resolve, reject) => {
      const signal = options?.signal
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('aborted'))
        return
      }
      let worker: FitReferenceWorker
      try {
        worker = createWorker()
      } catch (err) {
        reject(err)
        return
      }
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        worker.terminate()
        fn()
      }
      const onAbort = () => finish(() => reject(signal?.reason ?? new Error('aborted')))
      signal?.addEventListener('abort', onAbort, { once: true })
      worker.addEventListener('message', (ev: MessageEvent) => {
        const a = ev.data as FitAnswer | undefined
        if (!a || a.type !== 'fit-reference') return
        if (!a.ok) {
          finish(() => reject(new Error(`fitReferenceInWorker: ${String(a.error).slice(0, 200)}`)))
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
      })
      worker.addEventListener('error', (ev: ErrorEvent) =>
        finish(() =>
          reject(new Error(`fitReferenceInWorker: the worker failed (${ev?.message ?? 'error'})`)),
        ),
      )
      worker.addEventListener('messageerror', () =>
        finish(() => reject(new Error('fitReferenceInWorker: the answer could not be read'))),
      )
      const bytes = ownBytes(picture.bytes)
      const request: FitRequest = {
        type: 'fit-reference',
        picture: {
          bytes,
          mediaType: picture.mediaType,
          width: picture.width,
          height: picture.height,
          path: picture.path,
        },
        bounds: { maxSide: bounds.maxSide, maxBytes: bounds.maxBytes },
      }
      try {
        worker.postMessage(request, [bytes.buffer])
      } catch (err) {
        finish(() => reject(err))
      }
    })

/** The slice of a worker scope this needs. */
export interface FitReferenceWorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (ev: MessageEvent) => void): void
}

export interface ServeFitReferenceOptions {
  /** The message endpoint (default: the worker global scope). */
  scope?: FitReferenceWorkerScope
  /** What fits a picture (default: `fitReferenceImage`). */
  fit?: MediaFitReference
}

/**
 * The worker side of `fitReferenceInWorker`: answers each request with `fit` (default
 * `fitReferenceImage`), the result's bytes transferred back. The `fit-reference-worker` entry
 * calls it when it is loaded.
 */
export const serveFitReferenceWorker = (opts: ServeFitReferenceOptions = {}): void => {
  const scope = opts.scope ?? (globalThis as unknown as FitReferenceWorkerScope)
  const fit = opts.fit ?? fitReferenceImage
  scope.addEventListener('message', (ev: MessageEvent) => {
    const req = ev.data as FitRequest | undefined
    if (!req || req.type !== 'fit-reference') return
    const answer = (a: FitAnswer, transfer: Transferable[] = []) => scope.postMessage(a, transfer)
    // The page terminates the worker at its time bound: this signal never fires on its own.
    const signal = new AbortController().signal
    Promise.resolve()
      .then(() => fit(req.picture, req.bounds, { signal }))
      .then(
        (out) => {
          if (!out || !(out.bytes instanceof Uint8Array)) {
            answer({ type: 'fit-reference', ok: true })
            return
          }
          const bytes = ownBytes(out.bytes)
          answer(
            {
              type: 'fit-reference',
              ok: true,
              bytes,
              ...(typeof out.mediaType === 'string' ? { mediaType: out.mediaType } : {}),
            },
            [bytes.buffer],
          )
        },
        (err) =>
          answer({
            type: 'fit-reference',
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
      )
  })
}
