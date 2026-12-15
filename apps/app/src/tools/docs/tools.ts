import {
  defineTool,
  toolRunContextOf,
  type AgentToolSet,
  type VirtualFileSystem,
} from '@dudko.dev/agent-web'
import { z } from 'zod'
import { REPLACE_TOOL } from '../../agent/consent.ts'
import { FILE_LIMITS, megabytes } from '../../files/limits.ts'
import { PathError, outputPath, workspacePath } from '../../files/names.ts'
import { readBytes } from '../../files/workspace.ts'
import { JobError, runJob, type JobWorkerLike } from './job.ts'
import { convertPdf, isScanned, pdfMarkdown, scannedPages } from './pdf.ts'
import type { VectorizeRequest, VectorizeResult } from './protocol.ts'
import { rasterTypeOf } from './sniff.ts'
import { svgRefusal } from './svg.ts'

export interface DocToolsOptions {
  files: VirtualFileSystem
  pdfWorker: () => JobWorkerLike
  vectorizeWorker: () => JobWorkerLike
}

export const PRESETS = ['logo', 'clipart', 'photo', 'sketch', 'bw', 'pixel', 'stamp'] as const
export const DETAILS = ['low', 'medium', 'high'] as const

export const PDF_TO_MARKDOWN_DESCRIPTION = `Convert a PDF file of the workspace to Markdown and save it next to the PDF (the same name ending in .md), so you can read its text with fs_read (a range of lines at a time). Works on PDFs that contain text; a scanned PDF (pictures of pages) has no text to extract and there is no OCR here - say so to the user. Runs in the browser: nothing is uploaded. Returns { path, pages, characters }, not the text. A PDF the user attached to a message is already converted - look for its .md file before converting again.`

export const VECTORIZE_IMAGE_DESCRIPTION = `Trace a raster picture of the workspace (PNG, JPEG, GIF, WebP or BMP, up to ${megabytes(FILE_LIMITS.maxFileBytes)} MB) into an SVG file saved next to it (the same name ending in .svg): a logo, an icon, a drawing, a signature, a scan of line art. "preset" picks the look: logo (flat marks, icons, UI - the default), clipart (drawn artwork, stickers), photo (photographs, paintings), sketch (pencil, greyscale), bw (line art and scans, black and white), pixel (pixel art), stamp (a stamp, a signature or handwriting in one ink on a transparent ground). "detail" low / medium / high keeps fewer or more shapes. Runs in the browser: nothing is uploaded. Returns { path, width, height, paths, colors, bytes }. The user sees the file in Files and under your answer; do not paste the SVG into the chat.`

const failure = (err: unknown, what: string): { ok: false; error: string } => {
  // A refusal of the person's is the run's to record as one, not a failure of the tool.
  if ((err as Error)?.name === 'ToolDeniedError') throw err
  if (err instanceof PathError) return { ok: false, error: err.message }
  if (err instanceof JobError) {
    if (err.code === 'timeout') return { ok: false, error: `${what} was stopped: ${err.message}.` }
    if (err.code === 'aborted') return { ok: false, error: `${what} was stopped.` }
    return { ok: false, error: `${what} failed: ${err.message}.` }
  }
  return { ok: false, error: `${what} failed: ${String((err as Error)?.message ?? err)}` }
}

/**
 * `pdf_to_markdown` and `vectorize_image`: a workspace file in, a workspace file out, the work in
 * a Web Worker of its own. Making a NEW file does not ask (`agent/consent.ts`); replacing a file
 * that is there does, as `fs_write` of that path would (`replaceConsent`), before any work. The
 * path the model gives can name only a file of the workspace, and what is written has the
 * extension of what was made (`files/names.ts`).
 */
export const createDocTools = (options: DocToolsOptions): AgentToolSet => {
  const { files } = options
  const announce = (opts: unknown, path: string, mediaType: string, bytes: number) => {
    const run = toolRunContextOf(opts)
    run?.emit({
      type: 'file.written',
      path,
      mediaType,
      bytes,
      ...(run.step ? { step: run.step } : {}),
    })
  }
  const signalOf = (opts: unknown) => (opts as { abortSignal?: AbortSignal })?.abortSignal
  /**
   * Before a file that exists is replaced: the run's consent gate, as a write of that path
   * (the mode decides: `ask-writes` asks, `read-only` refuses). Throws when the person says no.
   */
  const replaceConsent = async (opts: unknown, tool: string, source: string, out: string) => {
    if (!(await files.read(out))) return
    await toolRunContextOf(opts)?.approve(
      REPLACE_TOOL,
      { path: out, replacedBy: tool, source },
      false,
    )
  }

  return {
    pdf_to_markdown: defineTool({
      description: PDF_TO_MARKDOWN_DESCRIPTION,
      inputSchema: z.object({
        path: z.string().describe('The PDF in the workspace, e.g. "/attachments/report.pdf".'),
        pages: z
          .array(z.number().int().positive())
          .optional()
          .describe('Only these pages (1 is the first). All pages when left out.'),
      }),
      promptHint: '{ path: string, pages?: number[] }',
      execute: async ({ path, pages }, opts) => {
        try {
          const source = workspacePath(path)
          const out = outputPath(source, '.md')
          const file = await readBytes(files, source)
          if (!file) return { ok: false, error: `There is no file ${source} in the workspace.` }
          await replaceConsent(opts, 'pdf_to_markdown', source, out)
          const result = await convertPdf(options.pdfWorker, file.bytes, {
            ...(pages ? { pages: pages.slice(0, 2000) } : {}),
            ...(signalOf(opts) ? { signal: signalOf(opts) } : {}),
          })
          if (isScanned(result))
            return {
              ok: false,
              scanned: true,
              pages: result.pageCount,
              error:
                'This PDF has no text in it: its pages are pictures (a scan), and there is no OCR here. Nothing was written. Tell the user the document cannot be read as text.',
            }
          const markdown = pdfMarkdown(result)
          const info = await files.write(out, markdown, { mimeType: 'text/markdown' })
          announce(opts, info.path, info.mimeType, info.size)
          return {
            ok: true,
            path: info.path,
            pages: result.pageCount,
            characters: markdown.length,
            ...(scannedPages(result).length
              ? { pagesThatLookScanned: scannedPages(result).slice(0, 50) }
              : {}),
          }
        } catch (err) {
          return failure(err, 'The conversion')
        }
      },
    }),

    vectorize_image: defineTool({
      description: VECTORIZE_IMAGE_DESCRIPTION,
      inputSchema: z.object({
        path: z.string().describe('The picture in the workspace, e.g. "/attachments/logo.png".'),
        preset: z.enum(PRESETS).optional().describe('The look to trace for. Default: logo.'),
        detail: z.enum(DETAILS).optional().describe('How much to keep. Default: medium.'),
        colors: z
          .number()
          .int()
          .min(2)
          .max(64)
          .optional()
          .describe('At most this many colours. Left out: the tracer decides.'),
        transparentBackground: z
          .boolean()
          .optional()
          .describe('Clear the ground the picture stands on.'),
        output: z
          .string()
          .optional()
          .describe('Where to save the SVG (must end in .svg). Default: next to the picture.'),
      }),
      promptHint:
        '{ path: string, preset?: "logo"|"clipart"|"photo"|"sketch"|"bw"|"pixel"|"stamp", detail?: "low"|"medium"|"high", colors?: number, transparentBackground?: boolean, output?: string }',
      execute: async ({ path, preset, detail, colors, transparentBackground, output }, opts) => {
        try {
          const source = workspacePath(path)
          const out = outputPath(source, '.svg', output)
          const file = await readBytes(files, source)
          if (!file) return { ok: false, error: `There is no file ${source} in the workspace.` }
          // What the file IS, from its bytes: an SVG or an HTML page named .png is not traced.
          if (!rasterTypeOf(file.bytes))
            return {
              ok: false,
              error: `${source} is not a picture this can trace (PNG, JPEG, GIF, WebP or BMP).`,
            }
          await replaceConsent(opts, 'vectorize_image', source, out)
          const request: VectorizeRequest = {
            bytes: file.bytes,
            preset: preset ?? 'logo',
            detail: detail ?? 'medium',
            maxPixels: FILE_LIMITS.vectorizeMaxPixels,
            ...(colors ? { maxColors: colors } : {}),
            ...(transparentBackground !== undefined ? { transparentBackground } : {}),
          }
          const result = await runJob<VectorizeRequest, VectorizeResult>(
            options.vectorizeWorker,
            request,
            {
              timeoutMs: FILE_LIMITS.vectorizeTimeoutMs,
              transfer: [file.bytes.buffer as ArrayBuffer],
              ...(signalOf(opts) ? { signal: signalOf(opts) } : {}),
            },
          )
          const refused = svgRefusal(result.svg)
          if (refused) return { ok: false, error: `The SVG was not saved: ${refused}.` }
          const bytes = new TextEncoder().encode(result.svg).length
          if (bytes > FILE_LIMITS.maxSvgBytes)
            return {
              ok: false,
              error: `The SVG would be ${megabytes(bytes)} MB (the limit is ${megabytes(FILE_LIMITS.maxSvgBytes)} MB): trace with detail "low", fewer colours, or another preset.`,
            }
          const info = await files.write(out, result.svg, { mimeType: 'image/svg+xml' })
          announce(opts, info.path, info.mimeType, info.size)
          return {
            ok: true,
            path: info.path,
            width: result.width,
            height: result.height,
            paths: result.pathCount,
            colors: result.colors,
            bytes: info.size,
          }
        } catch (err) {
          return failure(err, 'The tracing')
        }
      },
    }),
  }
}
