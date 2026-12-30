import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { z } from 'zod'
import { Refused, type Calls, type Refusal } from './calls.ts'
import { botName } from './config.ts'
import type { Authenticate } from './people.ts'
import { PAGE, SCRIPT } from './ui.ts'

/**
 * The server's HTTP API, JSON. Everything but the page and `/healthz` needs a token
 * (`Authorization: Bearer ...`); no cookie, no CORS: another site's page can do nothing here.
 *
 *   POST /calls                        { link, name?, sender?, for? }
 *   GET  /calls, /calls/:id
 *   POST /calls/:id/leave
 *   POST /calls/:id/tasks/:task/stop
 */

const MAX_BODY = 16_384

const request = z.strictObject({
  link: z.string().max(500),
  for: z.string().max(40).optional(),
  name: botName.optional(),
  sender: z
    .strictObject({ name: z.string().max(80).optional(), email: z.string().max(200).optional() })
    .optional(),
})

const STATUS: Record<Refusal, number> = {
  'not-a-meeting': 400,
  'not-for-them': 403,
  'no-such-call': 404,
  'already-there': 409,
  busy: 429,
  stopping: 503,
}

class Unreadable extends Error {
  readonly status: 413 | 415
  constructor(status: 413 | 415, message: string) {
    super(message)
    this.status = status
  }
}

const bodyOf = async (req: IncomingMessage): Promise<unknown> => {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
    throw new Unreadable(415, 'The body has to be JSON, with its content type.')
  }
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += (part as Buffer).length
    if (size > MAX_BODY) throw new Unreadable(413, 'The body is too large.')
    parts.push(part as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    return undefined
  }
}

export interface HttpOptions {
  calls: Calls
  authenticate: Authenticate
  log: (line: string) => void
}

export const createHttp = ({ calls, authenticate, log }: HttpOptions): Server => {
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, value: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    }
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    const path = (req.url ?? '/').split('?')[0]!
    const on = `${req.method} ${path}`
    if (on === 'GET /healthz') return send(200, { ok: true })
    if (on === 'GET /' || on === 'GET /page.js') {
      res.setHeader(
        'content-security-policy',
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      )
      const [type, text] = path === '/' ? ['text/html', PAGE] : ['text/javascript', SCRIPT]
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(text)
      return
    }
    const caller = authenticate(req.headers.authorization)
    if (!caller) {
      return send(401, { error: 'unauthorized', message: 'A token of this server is needed.' })
    }
    const [, root, id, what, task, last, ...more] = path.split('/')
    if (root !== 'calls' || more.length) return send(404, { error: 'not-found' })
    if (id === undefined) {
      if (req.method === 'GET') return send(200, { calls: calls.list(caller) })
      if (req.method !== 'POST') return send(405, { error: 'method' })
      const read = request.safeParse(await bodyOf(req))
      if (!read.success) {
        return send(400, { error: 'invalid', message: z.prettifyError(read.error) })
      }
      return send(201, calls.start(caller, read.data))
    }
    if (what === undefined) {
      return req.method === 'GET'
        ? send(200, calls.view(caller, id))
        : send(405, { error: 'method' })
    }
    if (req.method !== 'POST') return send(405, { error: 'method' })
    if (what === 'leave' && task === undefined) {
      calls.leave(caller, id)
      return send(202, { ok: true })
    }
    if (what === 'tasks' && task && last === 'stop') {
      return calls.stopTask(caller, id, task)
        ? send(202, { ok: true })
        : send(404, { error: 'no-such-task', message: 'There is no such task, or it is over.' })
    }
    return send(404, { error: 'not-found' })
  }

  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (res.headersSent) return void res.destroy()
      if (err instanceof Unreadable) {
        // The rest of it is not read.
        res.writeHead(err.status, { 'content-type': 'application/json', connection: 'close' })
        return void res.end(JSON.stringify({ error: 'invalid', message: err.message }))
      }
      const refused = err instanceof Refused
      if (!refused) log(`request failed: ${(err as Error)?.name ?? 'error'}`)
      res
        .writeHead(refused ? STATUS[err.code] : 500, { 'content-type': 'application/json' })
        .end(
          JSON.stringify(
            refused ? { error: err.code, message: err.message } : { error: 'internal' },
          ),
        )
    })
  })
}
