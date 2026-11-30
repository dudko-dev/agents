/** Page → the PDF worker: the document's bytes (moved). */
export interface PdfRequest {
  bytes: Uint8Array
  /** 1-indexed pages to convert; all of them when absent. */
  pages?: number[]
}

/** The PDF worker → the page. */
export interface PdfResult {
  /** Empty for a document with no text layer. */
  markdown: string
  pdfType: 'TextBased' | 'Scanned' | 'ImageBased' | 'Mixed'
  pageCount: number
  /** 1-indexed pages that are pictures of text: this app does no OCR. */
  pagesNeedingOcr: number[]
  title?: string
}

/** Page → the vectorize worker: an encoded picture (moved) and how to trace it. */
export interface VectorizeRequest {
  bytes: Uint8Array
  preset: string
  detail: string
  maxColors?: number
  transparentBackground?: boolean
  maxPixels: number
}

/** The vectorize worker → the page. */
export interface VectorizeResult {
  svg: string
  width: number
  height: number
  pathCount: number
  colors: number
}

/** Page → the scan worker: a PDF's bytes (moved) and the pages to read as pictures. */
export interface ScanRequest {
  bytes: Uint8Array
  /** 1-indexed, in order; at most `SCAN_LIMITS.pages` (`tools/docs/scan.ts`). */
  pages: number[]
}

/** One page read as a picture, or why it could not be. */
export type ScanPage =
  | {
      kind: 'page'
      page: number
      ok: true
      /** The page's picture as sent (JPEG, moved): within `SCAN_LIMITS`' size. */
      bytes: Uint8Array
      mediaType: string
      width: number
      height: number
      /** The page drew more pictures than are composed (`SCAN_LIMITS.maxDraws`): its largest. */
      largestOnly?: true
    }
  | {
      kind: 'page'
      page: number
      ok: false
      /**
       * `no-picture`: the page draws none; `too-large`: over `maxSourcePixels`; `protected`: the
       * PDF is encrypted (a password or restrictions) - its streams cannot be measured, so they
       * are not decoded; `failed`.
       */
      reason: 'no-picture' | 'too-large' | 'protected' | 'failed'
    }

/** The scan worker → the page: a page as it is done, then `done` (or `failed`: none after it). */
export type ScanMessage = ScanPage | { kind: 'done' } | { kind: 'failed' }
