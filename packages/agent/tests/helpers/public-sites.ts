import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'

// "Public" https sites on loopback, for the rules that only public https addresses reach (a site
// the person is asked about, a site with headers of its own). The safe fetch does all it always
// does - its lookup is called and every address it returns is judged; only the socket it then
// opens is led to the local server.

export const PUBLIC_IP = '93.184.216.34'

const NAMES = [
  'listed.example',
  'a.example',
  'b.example',
  'c.example',
  'd.example',
  'keys.example',
  'other-keys.example',
  'sub.keys.example',
  'rebind.example',
]

const makeCert = (): { cert: string; key: string } => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sites-tls-'))
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
        ...['-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')],
        ...['-subj', '/CN=sites.example'],
        ...['-addext', `subjectAltName=${NAMES.map((n) => `DNS:${n}`).join(',')}`],
      ],
      { stdio: 'ignore' },
    )
    return {
      cert: readFileSync(path.join(dir, 'cert.pem'), 'utf8'),
      key: readFileSync(path.join(dir, 'key.pem'), 'utf8'),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
let made: { cert: string; key: string } | undefined

export interface IHit {
  host: string
  method: string
  path: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

export interface ISites {
  cert: string
  hits: IHit[]
  // The hosts asked for, as `host/path`.
  seen: () => string[]
  // Every name the policy's lookup was asked about, oldest first.
  looked: string[]
  lookup: (name: string) => Promise<{ address: string; family: 4 }[]>
}

export type Route = (req: IncomingMessage, res: ServerResponse, hit: IHit) => boolean | void

// `GET /to?u=<url>` redirects there; anything else answers "hello from <host><path>", unless
// `route` takes it. `rebind.example` resolves to a private address.
export const publicSites = async (t: TestContext, route?: Route): Promise<ISites> => {
  made ??= makeCert()
  const { cert, key } = made
  const hits: IHit[] = []
  const looked: string[] = []
  const server = https.createServer({ cert, key }, (req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const u = new URL(req.url ?? '/', 'https://x.invalid')
      const hit: IHit = {
        host: (req.headers.host ?? '').replace(/:\d+$/, ''),
        method: req.method ?? '',
        path: u.pathname,
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      hits.push(hit)
      if (route?.(req, res, hit)) {
        return
      }
      if (u.pathname === '/to') {
        res.writeHead(302, { location: u.searchParams.get('u') ?? '/' }).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`hello from ${hit.host}${hit.path}`)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const real = https.request
  t.mock.method(https, 'request', ((options: https.RequestOptions, cb: never) => {
    const judge = options.lookup as unknown as (
      host: string,
      opts: unknown,
      done: (err: Error | null) => void,
    ) => void
    const lookup = (
      host: string,
      opts: { all?: boolean },
      done: (err: Error | null, address: unknown, family?: number) => void,
    ): void => {
      judge(host, opts, (err) => {
        if (err) {
          done(err, '', 0)
        } else if (opts?.all) {
          done(null, [{ address: '127.0.0.1', family: 4 }])
        } else {
          done(null, '127.0.0.1', 4)
        }
      })
    }
    // 8443 too, for what another port of a site is sent.
    const asked = [443, 8443].includes(Number(options.port)) ? port : options.port
    return real.call(https, { ...options, port: asked, lookup } as never, cb)
  }) as typeof https.request)
  t.after(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  )
  return {
    cert,
    hits,
    seen: () => hits.map((h) => `${h.host}${h.path}`),
    looked,
    lookup: async (name) => {
      looked.push(name)
      return [{ address: name === 'rebind.example' ? '10.0.0.1' : PUBLIC_IP, family: 4 }]
    },
  }
}
