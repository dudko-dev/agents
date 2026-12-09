// A fetch-style handler `(Request) => Promise<Response>` behind node:http on loopback - the way the
// conformance runner reaches the reference backend over a real socket (examples/swarm has the
// production adapter; this one is small on purpose: bodies streamed, the client going away is the
// request's signal, backpressure on the response).
import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'

export interface IServed {
  url: string
  close: () => Promise<void>
}

const headersOf = (req: IncomingMessage): Headers => {
  const h = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue
    for (const one of Array.isArray(v) ? v : [v]) h.append(k, one)
  }
  return h
}

export const serveFetch = async (
  fetchFn: (request: Request) => Promise<Response>,
  o: { port?: number; host?: string } = {},
): Promise<IServed> => {
  const host = o.host ?? '127.0.0.1'
  const server: Server = createServer((req, res) => {
    const ac = new AbortController()
    res.on('close', () => {
      if (!res.writableFinished) ac.abort()
    })
    void (async () => {
      const method = req.method ?? 'GET'
      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
      const request = new Request(`http://${req.headers.host ?? host}${req.url ?? '/'}`, {
        method,
        headers: headersOf(req),
        ...(hasBody
          ? { body: Readable.toWeb(req) as unknown as ReadableStream, duplex: 'half' as const }
          : {}),
        signal: ac.signal,
      } as RequestInit)
      const response = await fetchFn(request)
      const headers: Record<string, string | string[]> = {}
      response.headers.forEach((value, key) => {
        headers[key] = key === 'set-cookie' ? response.headers.getSetCookie() : value
      })
      res.writeHead(response.status, headers)
      if (!response.body) {
        res.end()
        return
      }
      const reader = response.body.getReader()
      const cancel = (): void => void reader.cancel().catch(() => {})
      ac.signal.addEventListener('abort', cancel, { once: true })
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!res.write(value)) await once(res, 'drain')
        }
      } catch {
        // The client went away.
      } finally {
        ac.signal.removeEventListener('abort', cancel)
        res.end()
      }
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(o.port ?? 0, host, () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    url: `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
