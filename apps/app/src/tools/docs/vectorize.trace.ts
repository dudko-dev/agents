// The vectorize worker's work, apart from the worker itself (so a test runs it on Node):
// `@dudko.dev/vectorize-core`, a Rust tracer compiled to WebAssembly - the single-threaded build
// (the threaded one needs cross-origin isolation, which the site does not have).
import { traceEncoded, unsupportedFormat, type TraceOptions } from '@dudko.dev/vectorize-core'
import type { JobAnswer } from './job.ts'
import type { VectorizeRequest, VectorizeResult } from './protocol.ts'

export const traceBytes = async (
  request: VectorizeRequest,
): Promise<JobAnswer<VectorizeResult>> => {
  const { bytes, preset, detail, maxColors, transparentBackground, maxPixels } = request
  const unsupported = unsupportedFormat(bytes)
  if (unsupported)
    return { ok: false, code: 'format', error: `${unsupported} pictures cannot be traced` }
  const options: TraceOptions = {
    preset: preset as TraceOptions['preset'],
    detail: detail as TraceOptions['detail'],
    maxPixels,
    // Text stays shapes: nothing of the picture is embedded as pixels.
    text: 'off',
    ...(maxColors ? { maxColors } : {}),
    ...(transparentBackground !== undefined ? { transparentBackground } : {}),
  }
  try {
    const r = await traceEncoded(bytes, options)
    return {
      ok: true,
      result: {
        svg: r.svg,
        width: r.width,
        height: r.height,
        pathCount: r.pathCount,
        colors: r.palette.length,
      },
    }
  } catch (err) {
    return { ok: false, code: 'failed', error: String((err as Error)?.message ?? err) }
  }
}
