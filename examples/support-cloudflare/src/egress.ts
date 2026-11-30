// What reaches a visitor (security boundary): never an internal error's text. Every answer of the
// gateway passes here:
//
//   - a 5xx: replaced by a fixed body (`unavailable`, "try again later"), CORS and Retry-After
//     kept - whatever the runtime said (a misconfiguration, a store) stays in the log;
//   - JSON (a session's state): every `error` field is the fixed text;
//   - an event stream: every frame's event is cleaned the same way - an `error` field (a failed
//     turn's `turn.ended`, the core's `error` event, a failed tool) becomes the fixed text - and
//     the core's `log` events are dropped (they may quote a provider or a tool).
export const GENERIC_ERROR = 'Something went wrong. Please try again later.'

const KEEP_ON_5XX = [
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-expose-headers',
  'vary',
  'retry-after',
]

// Every `error` (a string, or an object with a message) in `value`, replaced - a flag (`error:
// true`) stays; a new value.
export const scrubErrors = (value: unknown, depth = 0): unknown => {
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => scrubErrors(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (
      (k === 'error' || k === 'errorText') &&
      (typeof v === 'string' || (v && typeof v === 'object'))
    ) {
      out[k] = typeof v === 'object' ? { name: 'Error', message: GENERIC_ERROR } : GENERIC_ERROR
    } else {
      out[k] = scrubErrors(v, depth + 1)
    }
  }
  return out
}

// One SSE frame (without its blank line): cleaned, or undefined to drop it.
export const cleanFrame = (frame: string): string | undefined => {
  const lines = frame.split('\n')
  const at = lines.findIndex((l) => l.startsWith('data:'))
  if (at < 0) return frame
  let parsed: { event?: { type?: unknown } }
  try {
    parsed = JSON.parse(lines[at]!.slice(5).trim()) as typeof parsed
  } catch {
    return undefined
  }
  if (parsed?.event?.type === 'log') return undefined
  lines[at] = `data: ${JSON.stringify(scrubErrors(parsed))}`
  return lines.join('\n')
}

const cleanStream = (body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        buffer += decoder.decode(chunk, { stream: true })
        let end: number
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const clean = cleanFrame(frame)
          if (clean !== undefined) controller.enqueue(encoder.encode(`${clean}\n\n`))
        }
      },
      flush: (controller) => {
        const clean = buffer ? cleanFrame(buffer) : undefined
        if (clean) controller.enqueue(encoder.encode(clean))
      },
    }),
  )
}

export const cleanResponse = async (res: Response): Promise<Response> => {
  if (res.status >= 500) {
    await res.body?.cancel().catch(() => {})
    const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' })
    for (const h of KEEP_ON_5XX) {
      const v = res.headers.get(h)
      if (v !== null) headers.set(h, v)
    }
    return new Response(
      JSON.stringify({ error: { code: 'unavailable', message: GENERIC_ERROR } }),
      { status: res.status === 503 ? 503 : 500, headers },
    )
  }
  const type = res.headers.get('content-type') ?? ''
  if (type.startsWith('text/event-stream') && res.body) {
    return new Response(cleanStream(res.body), { status: res.status, headers: res.headers })
  }
  if (type.startsWith('application/json') && res.status < 300) {
    const text = await res.text()
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return new Response(text, { status: res.status, headers: res.headers })
    }
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return new Response(JSON.stringify(scrubErrors(body)), { status: res.status, headers })
  }
  return res
}
