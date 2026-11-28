/** The bounds of the workspace and of what is made from its files. Pure data. */
export const FILE_LIMITS = {
  /** One file of the workspace (the core's file system refuses a larger one). */
  maxFileBytes: 10 * 1024 * 1024,
  /** A path of the workspace, in characters. */
  maxPathChars: 240,
  /** One segment of a path (a file's name), in characters. */
  maxNameChars: 80,
  /**
   * The Markdown of an attached PDF put into the message itself. A longer document is saved whole
   * in the workspace and the message carries its beginning and the file's path.
   */
  maxInlineChars: 40_000,
  /** PDF → Markdown: one conversion (the worker is stopped past it). */
  pdfTimeoutMs: 60_000,
  /** Raster → SVG: one trace. */
  vectorizeTimeoutMs: 60_000,
  /** Raster → SVG: traced at no more than this many pixels (about 100 MiB of memory per megapixel). */
  vectorizeMaxPixels: 2_000_000,
  /** The SVG a trace may write. */
  maxSvgBytes: 5 * 1024 * 1024,
} as const

export const megabytes = (bytes: number): number => Math.round(bytes / 1024 / 1024)
