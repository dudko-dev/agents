// The PDF worker's work, apart from the worker itself (so a test runs it on Node):
// `@dudko.dev/pdf-to-md-core`, a Rust parser compiled to WebAssembly. No OCR.
import { convert, looksLikePdf } from '@dudko.dev/pdf-to-md-core'
import type { JobAnswer } from './job.ts'
import type { PdfRequest, PdfResult } from './protocol.ts'

export const convertPdfBytes = async ({
  bytes,
  pages,
}: PdfRequest): Promise<JobAnswer<PdfResult>> => {
  if (!looksLikePdf(bytes)) return { ok: false, code: 'not-pdf', error: 'it is not a PDF file' }
  try {
    // 'compact' spends fewer tokens than the default 'fidelity'.
    const r = await convert(bytes, { profile: 'compact', ...(pages?.length ? { pages } : {}) })
    return {
      ok: true,
      result: {
        markdown: r.markdown ?? '',
        pdfType: r.pdfType,
        pageCount: r.pageCount,
        pagesNeedingOcr: r.pagesNeedingOcr,
        ...(r.title ? { title: r.title } : {}),
      },
    }
  } catch (err) {
    return { ok: false, code: 'failed', error: String((err as Error)?.message ?? err) }
  }
}
