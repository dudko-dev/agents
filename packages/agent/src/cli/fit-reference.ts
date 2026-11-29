// The REPL's `media.fitReference`: a reference picture over 4096 px or 8 MiB made smaller with
// `sharp`, when it is installed. The library ships no image codec (its README, "Media"); the CLI
// is a host, and sharp is the host codec the README names - an OPTIONAL peer, imported only here,
// only when an image model is set, and only if it resolves. Not installed: the REPL starts as
// before and such a picture is refused, as it always was. sharp is asynchronous (libvips on the
// libuv threadpool), so nothing here blocks the event loop.
import type { IMediaConfig } from '../media.ts'
import {
  MEDIA_MAX_REFERENCE_SOURCE_PIXELS,
  type IFittedReference,
  type MediaFitReference,
} from '../media-shared.ts'

// AGENT_MEDIA_FIT_REFERENCE: `auto` (the default: sharp when installed), `on` (sharp required -
// the REPL does not start without it), `off` (never: a picture over the bounds is refused).
export type FitReferenceMode = 'auto' | 'on' | 'off'

export const parseFitReferenceMode = (raw: string | undefined): FitReferenceMode => {
  const v = raw?.trim().toLowerCase()
  if (!v || v === 'auto') {
    return 'auto'
  }
  if (['on', 'true', '1', 'yes', 'sharp'].includes(v)) {
    return 'on'
  }
  if (['off', 'false', '0', 'no'].includes(v)) {
    return 'off'
  }
  throw new Error(`AGENT_MEDIA_FIT_REFERENCE must be auto | on | off, got: ${raw}`)
}

// The part of sharp's API used here (structural: the library is not imported for its types).
export interface ISharpPipeline {
  rotate(): ISharpPipeline
  resize(
    width: number,
    height: number,
    options: { fit: 'inside'; withoutEnlargement: true },
  ): ISharpPipeline
  flatten(options: { background: string }): ISharpPipeline
  png(options: { compressionLevel: number }): ISharpPipeline
  jpeg(options: { quality: number }): ISharpPipeline
  toBuffer(): Promise<Uint8Array>
}
export type SharpFactory = (
  input: Uint8Array,
  options: { limitInputPixels: number },
) => ISharpPipeline

// The JPEG qualities tried in turn until the copy fits the bytes it may take.
export const FIT_JPEG_QUALITIES = [85, 70, 55] as const

// A fitter on sharp. A PNG stays a PNG when its smaller copy fits (a screenshot keeps its sharp
// edges and its transparency); everything else - and a PNG that does not fit - becomes a JPEG on
// white (a JPEG has no transparency: without `flatten` it would be black). EXIF orientation is
// applied (`rotate()`), so a phone's portrait photo goes upright. sharp is told the same source
// bound the agent already checked from the header (`limitInputPixels`): a second line, in case a
// header lied. `undefined` = it could not be made small enough: the agent refuses the picture.
export const sharpFitReference =
  (sharp: SharpFactory): MediaFitReference =>
  async (picture, { maxSide, maxBytes }, { signal }): Promise<IFittedReference | undefined> => {
    const smaller = () =>
      sharp(picture.bytes, { limitInputPixels: MEDIA_MAX_REFERENCE_SOURCE_PIXELS })
        .rotate()
        .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
    if (picture.mediaType === 'image/png') {
      signal.throwIfAborted()
      const png = await smaller().png({ compressionLevel: 9 }).toBuffer()
      if (png.byteLength <= maxBytes) {
        return { bytes: png, mediaType: 'image/png' }
      }
    }
    for (const quality of FIT_JPEG_QUALITIES) {
      signal.throwIfAborted()
      const jpeg = await smaller().flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer()
      if (jpeg.byteLength <= maxBytes) {
        return { bytes: jpeg, mediaType: 'image/jpeg' }
      }
    }
    return undefined
  }

export type SharpLoad =
  { ok: true; sharp: SharpFactory } | { ok: false; reason: 'missing' | 'broken'; message: string }

// `import('sharp')`, told apart: not installed (`missing`), or installed and failing to load - a
// native binary for another platform (`broken`, with sharp's own message, which says how to fix
// it). The specifier is a variable so that no bundler pulls sharp in.
const SHARP = 'sharp'
export const loadSharp = async (
  importer: () => Promise<unknown> = () => import(SHARP),
): Promise<SharpLoad> => {
  try {
    const mod = (await importer()) as { default?: unknown }
    const sharp = (mod && typeof mod.default === 'function' ? mod.default : mod) as unknown
    if (typeof sharp !== 'function') {
      return { ok: false, reason: 'broken', message: 'the sharp module has no default export' }
    }
    return { ok: true, sharp: sharp as SharpFactory }
  } catch (err) {
    const e = err as { code?: string; message?: string }
    const missing =
      (e?.code === 'ERR_MODULE_NOT_FOUND' || e?.code === 'MODULE_NOT_FOUND') &&
      /['"]sharp['"]/.test(String(e?.message ?? ''))
    return missing
      ? { ok: false, reason: 'missing', message: 'sharp is not installed' }
      : { ok: false, reason: 'broken', message: String(e?.message ?? err).split('\n')[0] }
  }
}

// What the REPL says about it at start (only when an image model is set).
export type FitReferenceStatus = 'sharp' | 'off' | 'missing' | 'broken' | 'no-image-model'

// Sets `media.fitReference` on sharp when it should: an image model is set, the mode is not
// `off`, the host has not set one already, and sharp loads. `on` without a working sharp throws
// (the REPL does not start). Returns what happened, for the start line.
export const applyFitReference = async (
  media: IMediaConfig | undefined,
  mode: FitReferenceMode,
  load: () => Promise<SharpLoad> = loadSharp,
): Promise<{ status: FitReferenceStatus; message?: string }> => {
  if (!media?.imageModel) {
    return { status: 'no-image-model' }
  }
  if (mode === 'off') {
    return { status: 'off' }
  }
  if (media.fitReference) {
    return { status: 'sharp' }
  }
  const loaded = await load()
  if (!loaded.ok) {
    if (mode === 'on') {
      throw new Error(
        loaded.reason === 'missing'
          ? 'AGENT_MEDIA_FIT_REFERENCE=on but sharp is not installed - npm install sharp'
          : `AGENT_MEDIA_FIT_REFERENCE=on but sharp does not load: ${loaded.message}`,
      )
    }
    return { status: loaded.reason, message: loaded.message }
  }
  media.fitReference = sharpFitReference(loaded.sharp)
  return { status: 'sharp' }
}

// The REPL's start line for it.
export const describeFitReference = (
  status: FitReferenceStatus,
  message?: string,
): string | undefined => {
  switch (status) {
    case 'sharp':
      return '[media]   a reference picture over 4096 px / 8 MiB is sent as a smaller copy (sharp)'
    case 'off':
      return '[media]   a reference picture over 4096 px / 8 MiB is refused (AGENT_MEDIA_FIT_REFERENCE=off)'
    case 'missing':
      return '[media]   a reference picture over 4096 px / 8 MiB is refused - npm install sharp to send a smaller copy'
    case 'broken':
      return `[media]   a reference picture over 4096 px / 8 MiB is refused - sharp does not load: ${message ?? ''}`
    default:
      return undefined
  }
}
