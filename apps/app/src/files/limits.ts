/** The bounds of the workspace and of what is made from its files. Pure data. */
export const FILE_LIMITS = {
  /**
   * One file of the workspace (the core's file system refuses a larger one) - and what an
   * attachment may be when it is SENT: a photo is judged after the composer made it smaller, a
   * PDF by its Markdown. A PDF's original over it is not kept (its text is: `files/attach.ts`).
   */
  maxFileBytes: 10 * 1024 * 1024,
  /**
   * The original of an attachment the composer transforms: a picture it makes smaller (1568 px /
   * 1.15 MP; JPEG for photos) - phones write 3-15 MB, 20-40 MB in a 108 / 200 MP mode - or a PDF
   * read as Markdown in the worker. Past this it is not read at all. A picture's pixels: the
   * React package's bound (200 MP, read from the file's header).
   */
  maxSourceBytes: 50 * 1024 * 1024,
  /** A path of the workspace, in characters. */
  maxPathChars: 240,
  /** One segment of a path (a file's name), in characters. */
  maxNameChars: 80,
  /**
   * The Markdown of an attached PDF put into the message itself. A longer document is saved whole
   * in the workspace and the message carries its beginning and the file's path.
   */
  maxInlineChars: 40_000,
  /**
   * The message box (the composer's `longText`): typing stops here, and a paste (or a dictation)
   * that would take the box over it is attached whole as a `.txt` instead. A text attachment
   * longer than this goes to the model as its beginning - this many characters - and its path;
   * the whole text is in `/attachments/`, written when the message is sent.
   */
  maxMessageChars: 4_000,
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
