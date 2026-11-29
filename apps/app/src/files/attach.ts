import type { Translate } from '../i18n/format.ts'
import type { JobWorkerLike } from '../tools/docs/job.ts'
import { convertPdf, isScanned, pdfAttachment } from '../tools/docs/pdf.ts'
import { FILE_LIMITS } from './limits.ts'
import { safeFileName } from './names.ts'
import type { Workspace } from './workspace.ts'

/** A sentence for the person, already in the UI language (the composer shows it by the file's name). */
export class AttachError extends Error {
  override readonly name = 'AttachError'
}

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

/** A converted PDF that is in the composer, not sent yet: nothing of it is in the workspace. */
export interface HeldPdf {
  /** The message's attachment, as the composer got it: what is recognised at send time. */
  text: string
  /**
   * The original, to keep next to its Markdown - `bytes` absent when it is over the workspace's
   * cap: it is not held, and the send says it was not kept (its text is).
   */
  pdf: { path: string; bytes?: Uint8Array }
  /** A long document, whole (the message carries its beginning). */
  full?: { path: string; text: string }
}

/** What is held for drafts at most: the newest PDFs, up to this many bytes of originals. */
export const HELD_LIMITS = { entries: 12, bytes: 64 * 1024 * 1024 } as const

/**
 * The PDFs converted for a message that has not been sent: kept in MEMORY only. One taken out
 * of the composer before sending, or left in a draft when the page is closed, leaves nothing on
 * the device. Bounded: past the limits the oldest is forgotten (were it sent after all, its
 * Markdown still goes with the message - only the original's copy is not kept).
 */
export class HeldAttachments {
  private held: HeldPdf[] = []

  hold(entry: HeldPdf): void {
    this.held.push(entry)
    const bytes = () => this.held.reduce((n, e) => n + (e.pdf.bytes?.length ?? 0), 0)
    while (
      this.held.length > 1 &&
      (this.held.length > HELD_LIMITS.entries || bytes() > HELD_LIMITS.bytes)
    )
      this.held.shift()
  }

  /** The held PDF whose attachment this text is - once: it is then the workspace's. */
  take(text: string): HeldPdf | undefined {
    const at = this.held.findIndex((e) => e.text === text)
    return at < 0 ? undefined : this.held.splice(at, 1)[0]
  }

  get size(): number {
    return this.held.length
  }
}

/**
 * What the chat's composer does with a file the model does not get as it is (its `convertFile`):
 *
 * - **a PDF** (every one: the composer is set to convert always) is converted to Markdown in a
 *   Web Worker, and the Markdown is the message's attachment - so the model reads text, whatever
 *   it is, and pays for text. Nothing is written yet: the original (and a long document's whole
 *   text) is `held` until the message is SENT (`keepSentAttachments`). A scanned PDF has no
 *   text: said in words (there is no OCR here), and nothing is attached;
 * - **an image, or another file, the chat model cannot read** (the composer calls this for them
 *   only then): said in words, instead of the run failing at the provider.
 */
export const createAttachConverter =
  (deps: {
    held: HeldAttachments
    pdfWorker: () => JobWorkerLike
    t: Translate
    /** The largest original kept in the workspace (default: its cap, `FILE_LIMITS.maxFileBytes`). */
    keepUpTo?: number
  }) =>
  async (file: File): Promise<{ text: string; name: string }> => {
    const { t } = deps
    if (!isPdf(file))
      throw new AttachError(t(file.type.startsWith('image/') ? 'att.noImages' : 'att.noFiles'))
    const name = safeFileName(file.name, 'document.pdf')
    const bytes = new Uint8Array(await file.arrayBuffer())
    // The original, kept for the send (the conversion takes the buffer: a copy) - unless the
    // workspace could not keep it: then it is not held at all, and only its text goes and stays.
    const keeps = bytes.length <= (deps.keepUpTo ?? FILE_LIMITS.maxFileBytes)
    const original = keeps ? bytes.slice() : undefined
    let result
    try {
      result = await convertPdf(deps.pdfWorker, bytes)
    } catch {
      // Damaged, protected with a password, or too large to finish in time: one sentence.
      throw new AttachError(t('pdf.failed'))
    }
    if (isScanned(result)) throw new AttachError(t('pdf.scanned'))
    const attachment = pdfAttachment(result, name)
    deps.held.hold({
      text: attachment.text,
      pdf: { path: `/attachments/${name}`, ...(original ? { bytes: original } : {}) },
      ...(attachment.full ? { full: attachment.full } : {}),
    })
    return { text: attachment.text, name: attachment.name }
  }

/**
 * Sending is when a PDF becomes a file: the composer saves a sent message's attachments into the
 * workspace (`/attachments/…`), and the Markdown of a held PDF arriving there is the signal - its
 * original, and a long document's whole text, are written with it, before the run starts (the
 * composer awaits its write). One that cannot be kept (the size cap, the browser's quota) is said
 * by the workspace (`onWriteFailure`); an original over the cap, never held, is said the same way
 * (`not-kept`: its text was kept); the message still goes. Returns how to stop.
 */
export const keepSentAttachments = (files: Workspace, held: HeldAttachments): (() => void) =>
  files.onWritten(async (path, content) => {
    if (typeof content !== 'string' || !path.startsWith('/attachments/')) return
    const entry = held.take(content)
    if (!entry) return
    if (!entry.pdf.bytes) files.report({ path: entry.pdf.path, problem: 'not-kept' })
    const writes: [string, string | Uint8Array, string][] = [
      ...(entry.pdf.bytes
        ? ([[entry.pdf.path, entry.pdf.bytes, 'application/pdf']] as [string, Uint8Array, string][])
        : []),
      ...(entry.full
        ? ([[entry.full.path, entry.full.text, 'text/markdown']] as [string, string, string][])
        : []),
    ]
    for (const [to, what, mimeType] of writes) {
      // A failure is reported by the workspace itself; the other file is still tried.
      // Placed, like the attachment itself: never over another message's file.
      await files.placeAttachment(to, what, { mimeType }).catch(() => {})
    }
  })
