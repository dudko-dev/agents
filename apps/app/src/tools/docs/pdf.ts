import { FILE_LIMITS } from '../../files/limits.ts'
import { runJob, type JobWorkerLike } from './job.ts'
import type { PdfRequest, PdfResult } from './protocol.ts'

/** PDF → Markdown in a worker of its own (the bytes are moved into it). */
export const convertPdf = (
  makeWorker: () => JobWorkerLike,
  bytes: Uint8Array,
  options: { pages?: number[]; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<PdfResult> =>
  runJob<PdfRequest, PdfResult>(
    makeWorker,
    { bytes, ...(options.pages?.length ? { pages: options.pages } : {}) },
    {
      timeoutMs: options.timeoutMs ?? FILE_LIMITS.pdfTimeoutMs,
      transfer: [bytes.buffer as ArrayBuffer],
      ...(options.signal ? { signal: options.signal } : {}),
    },
  )

/** A PDF with nothing to read: every page is a picture (a scan), and the app has no OCR. */
export const isScanned = (result: PdfResult): boolean => result.markdown.trim().length === 0

/**
 * The pages that look scanned in a document that is not plain text throughout. (The parser also
 * lists pages with little text on them in an ordinary text PDF: that is not worth a warning.)
 */
export const scannedPages = (result: PdfResult): number[] =>
  result.pdfType === 'TextBased' ? [] : result.pagesNeedingOcr

const pagesNote = (result: PdfResult): string => {
  const pages = scannedPages(result)
  if (pages.length === 0) return ''
  const shown = pages.slice(0, 20).join(', ')
  return `[${pages.length} of the ${result.pageCount} pages of this PDF look scanned (page ${shown}${pages.length > 20 ? ', …' : ''}): what was only a picture on them is not in this text.]\n\n`
}

/** The document as the model reads it: its Markdown, with a note of the pages that had no text. */
export const pdfMarkdown = (result: PdfResult): string => pagesNote(result) + result.markdown.trim()

export interface PdfAttachment {
  /** The text attachment of the message: the whole document, or its beginning. */
  text: string
  /** The attachment's name (the composer saves it under `/attachments/`). */
  name: string
  /** A long document, whole: saved by the app at `path`; the message carries only the beginning. */
  full?: { path: string; text: string }
}

/**
 * What an attached PDF becomes in the message. A document of up to `maxInlineChars` goes whole
 * (`report.md`). A longer one is kept whole in the workspace as `report.md`, and the message
 * carries its beginning (`report.excerpt.md`) with the path of the rest - so one PDF cannot fill
 * the model's window, and the model reads further only when the answer needs it.
 */
export const pdfAttachment = (
  result: PdfResult,
  /** The PDF's name, already one safe path segment. */
  pdfName: string,
  maxInlineChars: number = FILE_LIMITS.maxInlineChars,
  /**
   * How the model reads the rest (Settings → App and data → Tools): `run_js` (the default),
   * `fs_read` with `run_js` off, or `none` with the workspace off - then nothing is kept, and the
   * note says the rest is not here.
   */
  reader: 'run_js' | 'fs_read' | 'none' = 'run_js',
): PdfAttachment => {
  const stem = pdfName.replace(/\.pdf$/i, '') || 'document'
  const markdown = pdfMarkdown(result)
  if (markdown.length <= maxInlineChars) return { text: markdown, name: `${stem}.md` }
  const begin = `[This is the beginning of a long document: the first ${maxInlineChars} of ${markdown.length} characters of "${pdfName}", converted to Markdown.`
  if (reader === 'none')
    return {
      text: `${begin} The rest is not kept: files are off in the user's settings. Say so when the answer needs more of it.]\n\n${markdown.slice(0, maxInlineChars)}`,
      name: `${stem}.excerpt.md`,
    }
  const path = `/attachments/${stem}.md`
  const how =
    reader === 'fs_read'
      ? `with fs_read ('${path}', a range of lines)`
      : `with run_js (await fs.readFile('${path}'), then slice or search it)`
  const note = `${begin} The whole text is in the workspace file ${path} - read further ${how} only when the answer needs it.]\n\n`
  return {
    text: note + markdown.slice(0, maxInlineChars),
    name: `${stem}.excerpt.md`,
    full: { path, text: markdown },
  }
}
