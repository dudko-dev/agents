/**
 * Pictures of pages for the model: a capture is made smaller to fit what models read at full
 * detail (`MAX_SIDE`: 1568 px, the core's `MEDIA_VIEW_MAX_SIDE`), kept per tab (the last one) so
 * that coordinates the model reads on it map back to CSS pixels of the viewport, and so that a
 * part of it can be shown enlarged (`page_zoom`) without another capture.
 *
 * The maths is pure (`fitSize`, `toCss`, `cropBox`); the encoding uses `createImageBitmap` and
 * `OffscreenCanvas` (the side panel's), never a DOM node.
 */

export const MAX_SIDE = 1568
/** The thumbnail the chat shows in the tool's result (not what the model reads). */
export const PREVIEW_SIDE = 360
/** The most bytes of one picture sent (3.75 MiB: 5 MB once in base64, Anthropic's limit). */
export const MAX_BYTES = 3_932_160
/** Pictures kept for the model at once (by id; the oldest go first). */
export const MAX_WAITING = 6

export const fitSize = (width: number, height: number, max = MAX_SIDE) => {
  const scale = Math.min(1, max / Math.max(width, height, 1))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

/**
 * The picture's geometry, kept per tab: its size in pixels, and the viewport it shows in CSS px.
 * `null` for a full-page picture - its coordinates are not the viewport's.
 */
export interface PictureGeometry {
  width: number
  height: number
  viewport: { width: number; height: number }
}

/** A point on the picture → CSS px of the viewport (what DevTools' input takes). */
export const toCss = (g: PictureGeometry, x: number, y: number) => {
  if (x < 0 || y < 0 || x > g.width || y > g.height)
    throw new Error(
      `(${x}, ${y}) is outside the last picture (${g.width}×${g.height}): use coordinates of that picture`,
    )
  return {
    x: Math.round((x * g.viewport.width) / g.width),
    y: Math.round((y * g.viewport.height) / g.height),
  }
}

/** A rectangle of the picture → the same rectangle of the ORIGINAL capture (`ratio` = original / picture). */
export const cropBox = (
  g: { width: number; height: number },
  ratio: number,
  box: { x: number; y: number; width: number; height: number },
) => {
  const x = Math.max(0, Math.min(box.x, g.width - 1))
  const y = Math.max(0, Math.min(box.y, g.height - 1))
  const width = Math.max(1, Math.min(box.width, g.width - x))
  const height = Math.max(1, Math.min(box.height, g.height - y))
  return {
    sx: Math.round(x * ratio),
    sy: Math.round(y * ratio),
    sw: Math.max(1, Math.round(width * ratio)),
    sh: Math.max(1, Math.round(height * ratio)),
  }
}

export interface EncodedPicture {
  bytes: Uint8Array
  mediaType: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

const encode = async (canvas: OffscreenCanvas): Promise<EncodedPicture> => {
  let blob = await canvas.convertToBlob({ type: 'image/png' })
  let mediaType: EncodedPicture['mediaType'] = 'image/png'
  for (const quality of [0.9, 0.8, 0.65, 0.5]) {
    if (blob.size <= MAX_BYTES) break
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    mediaType = 'image/jpeg'
  }
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mediaType,
    width: canvas.width,
    height: canvas.height,
  }
}

const bitmapOf = async (dataUrl: string): Promise<ImageBitmap> => {
  if (!/^data:image\/(png|jpeg);base64,/.test(dataUrl)) throw new Error('not a picture')
  const blob = await (await fetch(dataUrl)).blob()
  return createImageBitmap(blob)
}

const draw = (
  bitmap: ImageBitmap,
  size: { width: number; height: number },
  src?: { sx: number; sy: number; sw: number; sh: number },
) => {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  if (src) ctx.drawImage(bitmap, src.sx, src.sy, src.sw, src.sh, 0, 0, size.width, size.height)
  else ctx.drawImage(bitmap, 0, 0, size.width, size.height)
  return canvas
}

const toDataUrl = async (canvas: OffscreenCanvas): Promise<string> => {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/jpeg;base64,${btoa(binary)}`
}

export interface PreparedPicture {
  picture: EncodedPicture
  /** A small JPEG for the chat's view of the result. */
  preview: string
  /** original / picture, for `cropBox`. */
  ratio: number
  bitmap: ImageBitmap
}

/** A capture (a data URL) made into the picture the model reads, and its thumbnail. */
export const preparePicture = async (dataUrl: string): Promise<PreparedPicture> => {
  const bitmap = await bitmapOf(dataUrl)
  const fit = fitSize(bitmap.width, bitmap.height)
  const picture = await encode(draw(bitmap, fit))
  const small = fitSize(bitmap.width, bitmap.height, PREVIEW_SIDE)
  const preview = await toDataUrl(draw(bitmap, small))
  return { picture, preview, ratio: bitmap.width / fit.width, bitmap }
}

/** A part of the last picture, enlarged up to `MAX_SIDE` (at most 4×): small text made readable. */
export const zoomPicture = async (
  bitmap: ImageBitmap,
  geometry: { width: number; height: number },
  ratio: number,
  box: { x: number; y: number; width: number; height: number },
) => {
  const src = cropBox(geometry, ratio, box)
  const grow = Math.min(4, MAX_SIDE / Math.max(src.sw, src.sh))
  const size = {
    width: Math.max(1, Math.round(src.sw * grow)),
    height: Math.max(1, Math.round(src.sh * grow)),
  }
  // Both are drawn before the first await: another tab's picture may drop this bitmap meanwhile.
  const canvas = draw(bitmap, size, src)
  const small = draw(bitmap, fitSize(src.sw, src.sh, PREVIEW_SIDE), src)
  return {
    picture: await encode(canvas),
    preview: await toDataUrl(small),
  }
}
