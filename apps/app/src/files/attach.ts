import type { Translate } from '../i18n/format.ts'
import type { JobWorkerLike } from '../tools/docs/job.ts'
import { convertPdf, pdfAttachment } from '../tools/docs/pdf.ts'
import {
  pageImageName,
  readScanPages,
  scanNoImagesNote,
  scanNote,
  scanPlan,
} from '../tools/docs/scan.ts'
import { FILE_LIMITS } from './limits.ts'
import { safeFileName } from './names.ts'
import type { ScanPage } from '../tools/docs/protocol.ts'
import type { ScanReadings } from './scan-reading.ts'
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

/** What the composer attaches for a file (the React package's `ConvertedFile`). */
export interface AttachedFile {
  text: string
  name: string
  /** The attachment's note, for the person (absent: the composer's "converted from …"). */
  note?: string
  /** The pages of a scan as pictures (the composer attaches them as images). */
  images?: { name: string; blob: Blob }[]
}

/**
 * What the chat's composer does with a file the model does not get as it is (its `convertFile`):
 *
 * - **a PDF** (every one: the composer is set to convert always) is converted to Markdown in a
 *   Web Worker, and the Markdown is the message's attachment - so the model reads text, whatever
 *   it is, and pays for text. Nothing is written yet: the original (and a long document's whole
 *   text) is `held` until the message is SENT (`keepSentAttachments`).
 * - **a scanned PDF** (no text: there is no OCR here), or the scanned pages of one: when the chat
 *   model reads pictures (`readsImages`), its pages - the first `SCAN_LIMITS.pages` - are read as
 *   pictures in a worker of their own (`tools/docs/scan.ts`) and go with a note that says which
 *   pages they are (and which did not go); the attachment's note tells the person how many pages
 *   the assistant sees. When it does not, no worker starts: the note says so, to the model and
 *   to the person. A long reading is said above the composer with Stop (`readings`).
 * - **an image, or another file, the chat model cannot read** (the composer calls this for them
 *   only then): said in words, instead of the run failing at the provider.
 */
export const createAttachConverter =
  (deps: {
    held: HeldAttachments
    pdfWorker: () => JobWorkerLike
    /** The worker that reads a scan's pages as pictures. */
    scanWorker: () => JobWorkerLike
    /** Whether the chat model reads pictures NOW (asked at each file: the model can change). */
    readsImages: () => boolean
    /** The reading in progress, for the line above the composer and its Stop. */
    readings?: ScanReadings
    t: Translate
    /** The largest original kept in the workspace (default: its cap, `FILE_LIMITS.maxFileBytes`). */
    keepUpTo?: number
    /**
     * How the model reads the rest of a long document (`pdfAttachment`'s `reader`): read at each
     * file - the tools can be switched while the composer is open. Default `run_js`.
     */
    reader?: () => 'run_js' | 'fs_read' | 'none'
  }) =>
  /** `of.chat`: the chat whose box the file goes into (several are answered at once). */
  async (file: File, of?: { chat?: string }): Promise<AttachedFile> => {
    const { t } = deps
    if (!isPdf(file))
      throw new AttachError(t(file.type.startsWith('image/') ? 'att.noImages' : 'att.noFiles'))
    const name = safeFileName(file.name, 'document.pdf')
    const stem = name.replace(/\.pdf$/i, '') || 'document'
    const bytes = new Uint8Array(await file.arrayBuffer())
    // The original, kept for the send (each worker takes its own copy of the buffer) - unless the
    // workspace could not keep it: then it is not held at all, and only its text goes and stays.
    const keeps = bytes.length <= (deps.keepUpTo ?? FILE_LIMITS.maxFileBytes)
    let result
    try {
      result = await convertPdf(deps.pdfWorker, bytes.slice())
    } catch {
      // Damaged, protected with a password, or too large to finish in time: one sentence.
      throw new AttachError(t('pdf.failed'))
    }
    const hold = (text: string, full?: { path: string; text: string }) =>
      deps.held.hold({
        text,
        pdf: { path: `/attachments/${name}`, ...(keeps ? { bytes } : {}) },
        ...(full ? { full } : {}),
      })
    const plan = scanPlan(result)
    if (plan.kind === 'none') {
      const attachment = pdfAttachment(result, name, undefined, deps.reader?.())
      hold(attachment.text, attachment.full)
      return { text: attachment.text, name: attachment.name }
    }
    const scannedCount = plan.pages.length + plan.unsent.length
    // A text PDF with scanned pages: its text, whatever comes of the pictures.
    const textPart =
      plan.kind === 'mixed' ? pdfAttachment(result, name, undefined, deps.reader?.()) : undefined
    const textName = textPart?.name ?? `${stem}.scan.md`
    // The gate: a model that reads no pictures gets none - no worker is started, and both the
    // model and the person are told.
    if (!deps.readsImages()) {
      const note = scanNoImagesNote(name, plan)
      const text = textPart ? `${note}\n\n${textPart.text}` : note
      hold(text, textPart?.full)
      return {
        text,
        name: textName,
        note: textPart ? t('pdf.mixedNoImages', { pages: scannedCount }) : t('pdf.scanNoImages'),
      }
    }
    const reading = deps.readings?.start(name, plan.pages.length, of?.chat)
    const { pages, end } = await readScanPages(
      deps.scanWorker,
      { bytes: bytes.slice(), pages: plan.pages },
      {
        ...(reading ? { signal: reading.signal } : {}),
        onPage: (_, done) => reading?.step(done),
      },
    ).finally(() => reading?.end())
    const sent = pages.filter((p) => p.ok)
    // In a text PDF, a page the parser listed that draws no picture is not a scanned page (a page
    // of little text): it is left out of the count and the note. In a scan it is a page unread.
    const notScanned = (p: ScanPage) => textPart !== undefined && !p.ok && p.reason === 'no-picture'
    const read = pages.filter((p) => !notScanned(p))
    const planned = textPart
      ? {
          ...plan,
          pages: plan.pages.filter((n) => !pages.some((p) => p.page === n && notScanned(p))),
        }
      : plan
    const locked = (p: ScanPage) => !p.ok && p.reason === 'protected'
    const outcome = {
      sent: sent.map((p) => p.page),
      unread: read.filter((p) => !p.ok && !locked(p)).map((p) => p.page),
      protected: read.filter(locked).map((p) => p.page),
      partial: sent.filter((p) => p.ok && p.largestOnly).map((p) => p.page),
      notReached: plan.pages.filter((p) => !pages.some((r) => r.page === p)),
      stopped: end === 'stopped',
    }
    const scannedSeen = planned.pages.length + planned.unsent.length
    if (textPart && scannedSeen === 0) {
      // Nothing of it was a picture after all: the text PDF as it is.
      hold(textPart.text, textPart.full)
      return { text: textPart.text, name: textPart.name }
    }
    // An encrypted PDF: why nothing of it is seen, and what to do, in the person's words.
    const protectedOnly = sent.length === 0 && outcome.protected.length > 0
    if (sent.length === 0 && !textPart)
      throw new AttachError(
        outcome.stopped
          ? t('pdf.scanStopped', { name })
          : protectedOnly
            ? t('pdf.scanProtected')
            : t('pdf.scanUnreadable'),
      )
    const note = scanNote(name, planned, outcome, stem)
    const text = textPart ? `${note}\n\n${textPart.text}` : note
    hold(text, textPart?.full)
    return {
      text,
      name: textName,
      note: textPart
        ? protectedOnly
          ? t('pdf.scanProtected')
          : t('pdf.mixedSeen', { shown: sent.length, pages: scannedSeen })
        : t('pdf.scanSeen', { shown: sent.length, total: plan.pageCount }),
      images: sent.map((p) => ({
        name: pageImageName(stem, p.page),
        blob: new Blob([(p as { bytes: Uint8Array<ArrayBuffer> }).bytes], {
          type: (p as { mediaType: string }).mediaType,
        }),
      })),
    }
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
    // (What an earlier send of this path left unread is not this one's.)
    files.takeMoves([path])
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
      await files.placeAttachment(to, what, { mimeType }, path).catch(() => {})
    }
  })
