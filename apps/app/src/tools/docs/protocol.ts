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
