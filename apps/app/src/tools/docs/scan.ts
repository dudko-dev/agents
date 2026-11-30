import type { JobWorkerLike } from './job.ts'
import type { PdfResult, ScanMessage, ScanPage, ScanRequest } from './protocol.ts'

/**
 * A scanned PDF read as PICTURES: the app has no OCR, so the pages that are only a picture go to
 * a chat model that reads images. Pure data and pure functions, but for `readScanPages` (the
 * worker job). The page side: `files/attach.ts`; the worker: `scan.worker.ts` (`scan.page.ts`).
 */
export const SCAN_LIMITS = {
  /**
   * Pages of one PDF sent as pictures with one message. 20 is the composer's own `maxImages` (a
   * message of the React package holds 20 pictures), under every provider's pictures per request
   * (Anthropic 100, OpenAI 50, Gemini far more), and about 30,000 input tokens at the size below
   * (Anthropic: width x height / 750 = ~1,500 a page). A 300-page scan is not sent whole: the
   * first 20 go, the model and the person are told which pages did not.
   */
  pages: 20,
  /**
   * One page as sent: its longest edge and its pixels - the composer's own bounds for a picture
   * (1568 px, 1.15 MP: what the providers bill for; larger only costs upload), so the composer
   * sends the page as made. A letter or A4 page at 1.15 MP is ~1270 x 900 px, ~110 dpi: print of
   * 9 pt and up stays legible.
   */
  maxDimension: 1568,
  maxPixels: 1_150_000,
  /**
   * A page's pictures are decoded only up to this many pixels in all (~4 bytes a pixel: 160 MB in
   * the worker at most, one page at a time), counted from the streams' own headers before any
   * decoder runs (`scan.decode.ts`), and their lossless filters inflate at most 8 bytes a pixel
   * of it, measured before the converter is handed the file (`scan.check.ts`). An A4 page
   * scanned at 600 dpi is 35 MP, in colour too; past this is a poster, a decompression bomb or a
   * mistake - the page is skipped and said.
   */
  maxSourcePixels: 40_000_000,
  /**
   * Pictures one page may draw and be composed of (a page in strips is a few dozen at most):
   * past it - or past `maxSourcePixels` of drawn sizes and the page together - only its largest
   * picture is sent, and the note says so.
   */
  maxDraws: 512,
  /** One page as encoded (JPEG): 20 of them stay under the message's 20 MB. */
  maxPageBytes: 800 * 1024,
  /** The JPEG quality of a page, and the one tried once more when a page is over `maxPageBytes`. */
  quality: 0.85,
  retryQuality: 0.6,
  /** One page in the worker (the worker is stopped past it, with the pages done so far kept). */
  pageTimeoutMs: 30_000,
} as const

/** Which pages of a converted PDF are read as pictures. */
export interface ScanPlan {
  /**
   * `scan`: nothing of it is text (every page a picture); `mixed`: text, and some pages that
   * are only a picture; `none`: a text PDF - nothing to read as pictures.
   */
  kind: 'scan' | 'mixed' | 'none'
  /** The pages to read as pictures (1-indexed, in order), at most `cap`. */
  pages: number[]
  /** The scanned pages past the cap: not sent. */
  unsent: number[]
  /** The document's pages. */
  pageCount: number
}

/**
 * A converted PDF's pages to read as pictures. A scan (no Markdown at all): every page - the
 * parser's `pagesNeedingOcr` when it lists them, else all. A text PDF with scanned pages (not
 * `TextBased`): those pages. The first `cap` go; the rest are `unsent`.
 */
export const scanPlan = (result: PdfResult, cap: number = SCAN_LIMITS.pages): ScanPlan => {
  const pageCount = Math.max(0, Math.floor(result.pageCount))
  const valid = (p: number) => Number.isInteger(p) && p >= 1 && p <= pageCount
  const listed = [...new Set(result.pagesNeedingOcr.filter(valid))].sort((a, b) => a - b)
  const scanned = result.markdown.trim().length === 0
  const kind: ScanPlan['kind'] = scanned
    ? 'scan'
    : result.pdfType !== 'TextBased' && listed.length > 0
      ? 'mixed'
      : 'none'
  const candidates =
    kind === 'none'
      ? []
      : kind === 'scan' && listed.length === 0
        ? Array.from({ length: pageCount }, (_, i) => i + 1)
        : listed
  const take = Math.max(0, Math.floor(cap))
  return {
    kind,
    pages: candidates.slice(0, take),
    unsent: candidates.slice(take),
    pageCount,
  }
}

/** A picture's size scaled down (never up) to fit `maxDimension` and `maxPixels`. */
export const fitSize = (
  width: number,
  height: number,
  maxDimension: number = SCAN_LIMITS.maxDimension,
  maxPixels: number = SCAN_LIMITS.maxPixels,
): { width: number; height: number } => {
  const scale = Math.min(
    1,
    maxDimension / Math.max(width, height, 1),
    Math.sqrt(maxPixels / Math.max(1, width * height)),
  )
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}

/** The pictures of a page as the converter lists them (its `ExtractedImage`, the fields used). */
export interface PagePicture {
  width: number
  height: number
  format: string
  refs: readonly { page: number; source: string }[]
}

/**
 * The picture that IS the page of a scan: the largest one the page draws (a scanner writes one
 * picture a page; a logo or a stamp on it is smaller). Figures drawn as vectors are not pictures
 * of the page. Undefined: the page draws none.
 */
export const pagePicture = <P extends PagePicture>(
  pictures: readonly P[],
  page: number,
): P | undefined => {
  let best: P | undefined
  for (const p of pictures) {
    if (p.format === 'svg' || !p.refs.some((r) => r.page === page && r.source !== 'vector'))
      continue
    if (!best || p.width * p.height > best.width * best.height) best = p
  }
  return best
}

/** Pages as the model reads a list of them: "1-3, 5". */
export const pageList = (pages: readonly number[]): string => {
  const out: string[] = []
  for (let i = 0; i < pages.length; i++) {
    let j = i
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++
    out.push(j > i ? `${pages[i]}-${pages[j]}` : `${pages[i]}`)
    i = j
  }
  return out.join(', ')
}

/** The file name of a page's picture: `scan-page-3.jpg`. */
export const pageImageName = (stem: string, page: number): string => `${stem}-page-${page}.jpg`

/** What became of the plan: the pages sent as pictures, those that could not be read, a stop. */
export interface ScanOutcome {
  sent: number[]
  /** A page with no picture, too large to decode, or one that failed. */
  unread: number[]
  /** Pages sent as their largest picture only: they draw more than `SCAN_LIMITS.maxDraws`. */
  partial?: number[]
  /** Pages not read because the PDF is encrypted (a password or restrictions): not in `unread`. */
  protected?: number[]
  /** Planned pages not reached: the person stopped it, or a page took too long. */
  notReached: number[]
  stopped: boolean
}

/**
 * The note the model reads with the pictures (its text attachment): what the document is, which
 * pages are attached as which pictures, and which are not - and what to tell the person about
 * those. English, like every note of the app to the model.
 */
export const scanNote = (
  name: string,
  plan: ScanPlan,
  outcome: ScanOutcome,
  stem: string,
): string => {
  const lines: string[] = []
  const what =
    plan.kind === 'scan'
      ? `"${name}" is a scanned PDF of ${plan.pageCount} page${plan.pageCount === 1 ? '' : 's'}: pictures of pages, with no text in them (this app has no text recognition).`
      : `${plan.pages.length + plan.unsent.length} of the ${plan.pageCount} pages of "${name}" are scanned: pictures with no text in them, so they are not in the text above.`
  lines.push(what)
  if (outcome.sent.length > 0) {
    const first = pageImageName(stem, outcome.sent[0])
    const last = pageImageName(stem, outcome.sent[outcome.sent.length - 1])
    lines.push(
      `Page${outcome.sent.length === 1 ? '' : 's'} ${pageList(outcome.sent)} ${outcome.sent.length === 1 ? 'is' : 'are'} attached to this message as ${outcome.sent.length === 1 ? 'a picture' : 'pictures'} (${outcome.sent.length === 1 ? first : `${first} … ${last}`}, one per page, in order): read the text from them.`,
    )
  }
  const partial = outcome.partial ?? []
  if (partial.length > 0)
    lines.push(
      `Page${partial.length === 1 ? '' : 's'} ${pageList(partial)} ${partial.length === 1 ? 'draws' : 'draw'} more pictures than this app puts together (over ${SCAN_LIMITS.maxDraws}): only the largest picture of ${partial.length === 1 ? 'it' : 'each'} is attached, so parts of ${partial.length === 1 ? 'that page' : 'those pages'} may be missing - say so to the user if the answer needs them.`,
    )
  const locked = outcome.protected ?? []
  if (locked.length > 0)
    lines.push(
      `Page${locked.length === 1 ? '' : 's'} ${pageList(locked)} ${locked.length === 1 ? 'was' : 'were'} not read: this PDF is password-protected or restricted, so its scanned pages are not read here. Tell the user so, and that a copy saved without protection (for example, printed to PDF) can be read.`,
    )
  if (outcome.unread.length > 0)
    lines.push(
      `Page${outcome.unread.length === 1 ? '' : 's'} ${pageList(outcome.unread)} could not be read as a picture.`,
    )
  const missing = [...outcome.notReached, ...plan.unsent]
  if (outcome.notReached.length > 0)
    lines.push(
      `Page${outcome.notReached.length === 1 ? '' : 's'} ${pageList(outcome.notReached)} ${outcome.notReached.length === 1 ? 'was' : 'were'} not read: ${outcome.stopped ? 'the user stopped the reading' : 'reading took too long'}.`,
    )
  if (plan.unsent.length > 0)
    lines.push(
      `Page${plan.unsent.length === 1 ? '' : 's'} ${pageList(plan.unsent)} ${plan.unsent.length === 1 ? 'was' : 'were'} not sent: at most ${SCAN_LIMITS.pages} pages of a scan go with one message.`,
    )
  if (missing.length > 0)
    lines.push(
      'Do not guess what is on the pages you did not get: tell the user which pages you could not see, and that they can attach a PDF of just those pages.',
    )
  return `[${lines.join(' ')}]`
}

/** The note when the model answering reads no pictures: nothing of a scan reaches it. */
export const scanNoImagesNote = (name: string, plan: ScanPlan): string =>
  plan.kind === 'scan'
    ? `["${name}" is a scanned PDF of ${plan.pageCount} page${plan.pageCount === 1 ? '' : 's'}: pictures of pages with no text in them. The model answering cannot read pictures, so nothing of its content is here. Do not guess what it says: tell the user to choose a model that reads images (the model menu) and attach it again.]`
    : `[${plan.pages.length + plan.unsent.length} of the ${plan.pageCount} pages of "${name}" (page ${pageList([...plan.pages, ...plan.unsent])}) are scanned pictures with no text, and the model answering cannot read pictures: they are not here. Say so if the answer needs them.]`

/**
 * The pages of a PDF read as pictures, in a Web Worker of its own: one request (the document's
 * bytes, moved), one answer a page as it is done (`onPage`), then `done`. Stopped - and the pages
 * done so far kept - when `signal` aborts or a page takes longer than `pageTimeoutMs`; the worker
 * is terminated in every case, which gives its WebAssembly memory back.
 */
export const readScanPages = (
  makeWorker: () => JobWorkerLike,
  request: ScanRequest,
  options: {
    signal?: AbortSignal
    pageTimeoutMs?: number
    onPage?: (page: ScanPage, done: number) => void
  } = {},
): Promise<{ pages: ScanPage[]; end: 'done' | 'stopped' | 'timeout' | 'failed' }> =>
  new Promise((resolve) => {
    const pages: ScanPage[] = []
    if (options.signal?.aborted) return resolve({ pages, end: 'stopped' })
    let worker: JobWorkerLike
    try {
      worker = makeWorker()
    } catch {
      return resolve({ pages, end: 'failed' })
    }
    const timeoutMs = options.pageTimeoutMs ?? SCAN_LIMITS.pageTimeoutMs
    let timer: ReturnType<typeof setTimeout> | undefined
    let settled = false
    const finish = (end: 'done' | 'stopped' | 'timeout' | 'failed') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      resolve({ pages, end })
    }
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => finish('timeout'), timeoutMs)
    }
    const onAbort = () => finish('stopped')
    options.signal?.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('message', (event: MessageEvent<ScanMessage>) => {
      const m = event.data
      if (settled) return
      if (m.kind === 'page') {
        // Only a page that was asked for, once: the worker's answer is checked like any input.
        if (!request.pages.includes(m.page) || pages.some((p) => p.page === m.page)) return
        pages.push(m)
        arm()
        options.onPage?.(m, pages.length)
        if (pages.length === request.pages.length) finish('done')
      } else finish(m.kind === 'done' ? 'done' : 'failed')
    })
    worker.addEventListener('error', () => finish('failed'))
    arm()
    worker.postMessage(request, [request.bytes.buffer as ArrayBuffer])
  })
