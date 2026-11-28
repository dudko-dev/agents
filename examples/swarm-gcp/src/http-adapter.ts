// node:http <-> fetch: the gateway's handler (swarm-shared's `createGatewayHandler`) and the
// worker's (worker.ts) are both `(request: Request) => Promise<Response>`; this serves one on a
// node:http server (Cloud Run) or behind a Firebase function's (req, res). examples/swarm's
// gateway.ts adapter, for any such handler:
//
//   node:http request -> Request   the URL, the headers as node:http joined them, the body
//                                  streamed - read from the socket only if a route reads it -, a
//                                  signal aborted when the client goes away before its answer
//   Response -> node:http          the status and the headers, the body written chunk by chunk,
//                                  waiting for 'drain' (an event stream's backpressure); a client
//                                  gone cancels the body (an event stream ends, its subscription
//                                  closes)
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { errorMessage, errorResponse, HttpError, type ILogger } from 'swarm-shared'

export interface IFetchHandler {
  fetch: (request: Request) => Promise<Response>
}

export type NodeHandler = (req: IncomingMessage, res: ServerResponse) => void

// The request's body, read from node:http only when the handler reads it (a route that takes no
// body leaves it to node:http, which discards it after the answer). Its cancel - a body refused
// half way - ends the read as an early exit from `for await` over the request does: the request
// is destroyed, its socket kept for the answer (a 413 says `connection: close`).
const bodyOf = (req: IncomingMessage): ReadableStream<Uint8Array> => {
  // A Firebase function is handed a request whose body was read already (`rawBody`).
  const raw = (req as { rawBody?: unknown }).rawBody
  if (raw instanceof Uint8Array) {
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        if (raw.byteLength) controller.enqueue(new Uint8Array(raw))
        controller.close()
      },
    })
  }
  let chunks: AsyncIterator<Buffer> | undefined
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        chunks ??= (req as AsyncIterable<Buffer>)[Symbol.asyncIterator]()
        const next = await chunks.next()
        if (next.done) {
          controller.close()
        } else {
          controller.enqueue(next.value)
        }
      },
      cancel: async () => {
        await chunks?.return?.()
      },
    },
    { highWaterMark: 0 },
  )
}

// Methods fetch cannot build a Request with, which node:http takes (TRACE; a CONNECT never reaches
// a request handler). No route takes one: the handler answers 404 / 405 by the method it reads.
const FETCH_FORBIDDEN_METHODS = new Set(['CONNECT', 'TRACE', 'TRACK'])

const toRequest = (req: IncomingMessage, signal: AbortSignal): Request => {
  const url = new URL(req.url ?? '/', 'http://gateway')
  // A Request's URL has no credentials (an absolute-form target may carry some); the handler reads
  // the path and the query only.
  url.username = ''
  url.password = ''
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const v of value) headers.append(name, v)
    } else if (value !== undefined) {
      headers.set(name, value)
    }
  }
  const method = req.method ?? 'GET'
  const forbidden = FETCH_FORBIDDEN_METHODS.has(method)
  const bodyless = forbidden || method === 'GET' || method === 'HEAD'
  const request = new Request(url, {
    method: forbidden ? 'GET' : method,
    headers,
    signal,
    ...(bodyless ? {} : { body: bodyOf(req), duplex: 'half' }),
  } as RequestInit)
  if (forbidden) {
    Object.defineProperty(request, 'method', { value: method })
  }
  return request
}

// The answer, on node:http. The body is read chunk by chunk and written as it comes; a write the
// socket cannot take yet waits for 'drain' - so a slow client holds the event stream back (it reads
// the log no further) instead of filling the gateway's memory.
const send = async (res: ServerResponse, response: Response, gone: AbortSignal): Promise<void> => {
  if (gone.aborted) {
    // Nobody to answer: an event stream ends at once.
    await response.body?.cancel().catch(() => {})
    return
  }
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name] = value
  })
  res.writeHead(response.status, headers)
  if (!response.body) {
    res.end()
    return
  }
  const reader = response.body.getReader()
  const cancel = (): void => void reader.cancel().catch(() => {})
  gone.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!res.write(value)) {
        await new Promise<void>((resolve) => {
          const go = (): void => {
            res.off('drain', go)
            gone.removeEventListener('abort', go)
            resolve()
          }
          res.on('drain', go)
          gone.addEventListener('abort', go, { once: true })
        })
      }
    }
  } finally {
    gone.removeEventListener('abort', cancel)
    res.end()
  }
}

const serve = async (
  handler: IFetchHandler,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  // The response's close before it finished: the client went away (not the request's, which is
  // about its body).
  const gone = new AbortController()
  res.once('close', () => {
    if (!res.writableFinished) gone.abort()
  })
  let request: Request
  try {
    request = toRequest(req, gone.signal)
  } catch {
    // What node:http took and fetch cannot represent (a target the URL parser refuses).
    await send(
      res,
      errorResponse(
        new HttpError(400, 'bad_request', 'the request cannot be read', { connection: 'close' }),
      ),
      gone.signal,
    )
    return
  }
  await send(res, await handler.fetch(request), gone.signal)
}

export const nodeHandler =
  (handler: IFetchHandler, log: ILogger): NodeHandler =>
  (req, res) => {
    void serve(handler, req, res).catch((err) => {
      log.error('response failed', { path: req.url, error: errorMessage(err) })
      res.destroy()
    })
  }

export const listen = (handle: NodeHandler, host: string, port: number): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer(handle)
    // A slow client must not hold a request open forever; an open response (an event stream, an
    // attempt that runs for minutes) is exempt: the timeouts are on the request's own headers and
    // body.
    server.headersTimeout = 10_000
    server.requestTimeout = 30_000
    server.on('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve(server)
    })
  })
