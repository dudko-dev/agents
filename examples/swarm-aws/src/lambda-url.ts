// A fetch-style handler behind a Lambda FUNCTION URL in RESPONSE_STREAM mode: the gateway's API,
// event streams included, as a Lambda function. The Node.js runtime gives a streaming function
// its response as a writable stream (`awslambda.streamifyResponse`); this turns the URL's event
// into a `Request`, and writes the `Response` to that stream chunk by chunk - an SSE frame
// reaches the client when it is written, not when the function returns.
//
// What a function is not: a server. One invocation serves ONE request, lasts at most the
// function's timeout (15 minutes at most), and is billed for every second of it - an open event
// stream is an invocation that runs. Shortly before the timeout the stream is ended on purpose;
// the client reconnects with `Last-Event-ID` (an `EventSource` does it by itself) and misses
// nothing. For many long-lived streams the container behind a load balancer is the cheaper
// gateway (README "Lambda or containers").
import type { Writable } from 'node:stream'

// What a Function URL sends (payload format 2.0), as far as it is read here.
export interface IUrlEvent {
  rawPath?: string
  rawQueryString?: string
  headers?: Record<string, string | undefined>
  body?: string
  isBase64Encoded?: boolean
  requestContext?: { domainName?: string; http?: { method?: string } }
}

export interface IUrlContext {
  getRemainingTimeInMillis: () => number
}

// The runtime's `awslambda.HttpResponseStream.from`: sets the status and the headers of a
// streamed response.
export type ResponseStreamFrom = (
  stream: Writable,
  prelude: { statusCode: number; headers: Record<string, string> },
) => Writable

export interface IUrlHandlerDeps {
  fetch: (request: Request) => Promise<Response>
  from: ResponseStreamFrom
  // Called shortly before the invocation's time is up: end the open event streams.
  closeStreams?: () => void
  // How long before the timeout the streams are ended.
  marginMs?: number
  // The timer that ends them: returns how to take it down (tests fire it themselves).
  setTimer?: (fire: () => void, ms: number) => () => void
  // The most one response writes (URL_STREAM_MAX_BYTES): a stream is ended after the frame that
  // passes it, cleanly, before Lambda's own limit cuts it.
  maxBytes?: number
}

// Lambda streams a response of 200 MB at most (the first 6 MB at full speed, the rest at 2 MB a
// second - "Response streaming for Lambda functions"). A replay from the start of a long
// session's stream can be larger: one response ends after the frame that passes this, and the
// client goes on from the last frame it got (Last-Event-ID) - in the next invocation.
export const URL_STREAM_MAX_BYTES = 150 * 1024 * 1024

// A test seam, as the core's own (`Symbol.for('@dudko.dev/agent:run-lease-test-time')`): the
// tests that run the BUILT gateway function (tests/lambda-entry.test.ts) cannot hand it a
// `setTimer`, so they put theirs here and end its streams themselves - never by a clock. Nothing
// in a function sets it; unset, the process's own timer is used.
export const URL_TIMER_TEST_SEAM = Symbol.for('swarm-aws:lambda-url-test-timer')

const realTimer = (fire: () => void, ms: number): (() => void) => {
  const seam = (globalThis as Record<symbol, unknown>)[URL_TIMER_TEST_SEAM]
  if (typeof seam === 'function') return (seam as typeof realTimer)(fire, ms)
  const timer = setTimeout(fire, ms)
  return () => clearTimeout(timer)
}

export const requestOf = (event: IUrlEvent, signal: AbortSignal): Request => {
  const method = (event.requestContext?.http?.method ?? 'GET').toUpperCase()
  const host = event.requestContext?.domainName ?? event.headers?.host ?? 'localhost'
  const query = event.rawQueryString ? `?${event.rawQueryString}` : ''
  const headers = new Headers()
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(name, value)
  }
  const body =
    event.body === undefined || method === 'GET' || method === 'HEAD'
      ? undefined
      : event.isBase64Encoded
        ? Buffer.from(event.body, 'base64')
        : event.body
  return new Request(`https://${host}${event.rawPath ?? '/'}${query}`, {
    method,
    headers,
    signal,
    ...(body !== undefined ? { body } : {}),
  })
}

const write = (stream: Writable, chunk: Uint8Array): Promise<void> =>
  new Promise((resolve, reject) => {
    const onError = (err: Error): void => reject(err)
    stream.once('error', onError)
    const done = (): void => {
      stream.removeListener('error', onError)
      resolve()
    }
    // Backpressure: the next frame waits until this one was taken.
    if (stream.write(chunk)) done()
    else stream.once('drain', done)
  })

export const createUrlHandler =
  (deps: IUrlHandlerDeps) =>
  async (event: IUrlEvent, responseStream: Writable, context: IUrlContext): Promise<void> => {
    const gone = new AbortController()
    // The client went away (or the runtime closed the stream): the handler's stream ends.
    responseStream.once('close', () => gone.abort())
    responseStream.once('error', () => gone.abort())
    const clearTimer = deps.closeStreams
      ? (deps.setTimer ?? realTimer)(
          deps.closeStreams,
          Math.max(0, context.getRemainingTimeInMillis() - (deps.marginMs ?? 5000)),
        )
      : undefined
    try {
      const response = await deps.fetch(requestOf(event, gone.signal))
      const headers: Record<string, string> = {}
      response.headers.forEach((value, name) => {
        headers[name] = value
      })
      const out = deps.from(responseStream, { statusCode: response.status, headers })
      if (response.body) {
        const reader = response.body.getReader()
        // The client is gone: the body is cancelled (an event stream ends, its subscription
        // closes) - whether or not the handler ends it by itself.
        const onGone = (): void => void reader.cancel().catch(() => {})
        if (gone.signal.aborted) onGone()
        else gone.signal.addEventListener('abort', onGone, { once: true })
        const max = deps.maxBytes ?? URL_STREAM_MAX_BYTES
        let bytes = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done || gone.signal.aborted) break
            await write(out, value)
            // A chunk is whole frames (the event stream writes a frame at a time).
            bytes += value.byteLength
            if (bytes >= max) {
              await reader.cancel().catch(() => {})
              break
            }
          }
        } catch {
          await reader.cancel().catch(() => {})
        } finally {
          gone.signal.removeEventListener('abort', onGone)
        }
      }
      if (!gone.signal.aborted && !out.destroyed) {
        await new Promise<void>((resolve) => out.end(resolve))
      }
    } finally {
      clearTimer?.()
    }
  }
