import type { Translate } from '../i18n/format.ts'
import type { JobWorkerLike } from '../tools/docs/job.ts'
import { convertPdf, isScanned, pdfAttachment } from '../tools/docs/pdf.ts'
import { fileProblemMessage, fileProblemOf } from './errors.ts'
import { safeFileName } from './names.ts'
import type { Workspace } from './workspace.ts'

/** A sentence for the person, already in the UI language (the composer shows it by the file's name). */
export class AttachError extends Error {
  override readonly name = 'AttachError'
}

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

/**
 * What the chat's composer does with a file the model does not get as it is (its `convertFile`):
 *
 * - **a PDF** (every one: the composer is set to convert always) is kept in the workspace as it
 *   came, converted to Markdown in a Web Worker, and the Markdown is the message's attachment -
 *   so the model reads text, whatever it is, and pays for text. A scanned PDF has no text: said
 *   in words (there is no OCR here), and nothing is attached;
 * - **an image, or another file, the chat model cannot read** (the composer calls this for them
 *   only then): said in words, instead of the run failing at the provider.
 */
export const createAttachConverter =
  (deps: { files: Workspace; pdfWorker: () => JobWorkerLike; t: Translate }) =>
  async (file: File): Promise<{ text: string; name: string }> => {
    const { files, t } = deps
    if (!isPdf(file))
      throw new AttachError(t(file.type.startsWith('image/') ? 'att.noImages' : 'att.noFiles'))
    const name = safeFileName(file.name, 'document.pdf')
    const bytes = new Uint8Array(await file.arrayBuffer())
    try {
      // The original, next to which its Markdown goes (the conversion takes the buffer: a copy).
      await files.writeOwn(`/attachments/${name}`, bytes.slice(), { mimeType: 'application/pdf' })
    } catch (err) {
      const said = fileProblemMessage(fileProblemOf(err), file.name)
      throw new AttachError(t(said.key, said.params))
    }
    let result
    try {
      result = await convertPdf(deps.pdfWorker, bytes)
    } catch {
      // Damaged, protected with a password, or too large to finish in time: one sentence.
      throw new AttachError(t('pdf.failed'))
    }
    if (isScanned(result)) throw new AttachError(t('pdf.scanned'))
    const attachment = pdfAttachment(result, name)
    if (attachment.full) {
      try {
        await files.writeOwn(attachment.full.path, attachment.full.text, {
          mimeType: 'text/markdown',
        })
      } catch (err) {
        const said = fileProblemMessage(fileProblemOf(err), file.name)
        throw new AttachError(t(said.key, said.params))
      }
    }
    return { text: attachment.text, name: attachment.name }
  }
