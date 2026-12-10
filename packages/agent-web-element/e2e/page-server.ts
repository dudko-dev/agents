import { build } from 'esbuild'
import { readFileSync, existsSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A TEST-ONLY site on loopback: plain HTML pages that use `<dd-agent-chat>` the way a page
 * without a bundler does - an import map, the element's browser build
 * (`dist/browser/agent-web-element.js`), the core's own browser build
 * (`@dudko.dev/agent-web/dist/agent-web.js`) and `@ai-sdk/google` (bundled here into one ESM file,
 * as a CDN's `+esm` would serve it). No React on the page, nothing of the demo or the site: the
 * pages exist while their test runs (the React package's `e2e/page-server.ts` does the same for
 * its fixtures).
 *
 * What runs is the built artifact (nx builds the packages before `test:e2e`).
 */

export interface IPageServer {
  origin: string
  /** The URL of a page given to {@link IPageServer.page}. */
  url: (name: string) => string
  /** Serve `html` at `/<name>`. */
  page: (name: string, html: string) => void
  /**
   * Answer every request under `prefix` (e.g. `/agent`) with a fetch-style handler - a scripted
   * gateway for the element's `backend` (`e2e/remote.spec.ts`). The response body is streamed (an
   * event stream stays open); the request's `signal` aborts when the client goes away.
   */
  api: (prefix: string, handler: (request: Request) => Promise<Response>) => void
  close: () => Promise<void>
}

const require = createRequire(import.meta.url)
const ELEMENT_DIST = fileURLToPath(new URL('../dist/browser/', import.meta.url))
const CORE_BUNDLE = join(
  require.resolve('@dudko.dev/agent-web/package.json').replace(/package\.json$/, ''),
  'dist/agent-web.js',
)

/** The import map every page carries: the core and Google's provider, the element's peers. */
export const IMPORT_MAP = `<script type="importmap">
  {
    "imports": {
      "@dudko.dev/agent-web": "/core/agent-web.js",
      "@ai-sdk/google": "/vendor/ai-sdk-google.js"
    }
  }
</script>`

/** A page: the import map, the element's script, `head` and `body` as given. */
export const pageHtml = ({
  head = '',
  body,
  lang = 'en',
}: {
  head?: string
  body: string
  lang?: string
}): string => `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>element fixture</title>
    ${IMPORT_MAP}
    <script type="module" src="/element/agent-web-element.js"></script>
    ${head}
  </head>
  <body>
    ${body}
  </body>
</html>
`

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
}

export const startPageServer = async (): Promise<IPageServer> => {
  if (!existsSync(join(ELEMENT_DIST, 'agent-web-element.js')))
    throw new Error('dist/browser is missing: build the package first (pnpm nx build ...)')
  // `@ai-sdk/google` and what it imports, as one ES module - the core imports it by name, and the
  // import map points the name here.
  const google = await build({
    stdin: { contents: "export * from '@ai-sdk/google'", resolveDir: process.cwd() },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  })
  const googleJs = google.outputFiles[0].text
  const core = readFileSync(CORE_BUNDLE, 'utf8')
  const pages = new Map<string, string>()
  const apis = new Map<string, (request: Request) => Promise<Response>>()

  const serveApi = async (
    handler: (request: Request) => Promise<Response>,
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    origin: string,
  ): Promise<void> => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
    const method = req.method ?? 'GET'
    const response = await handler(
      new Request(new URL(req.url ?? '/', origin), {
        method,
        headers,
        ...(chunks.length && method !== 'GET' ? { body: Buffer.concat(chunks) } : {}),
        signal: gone.signal,
      }),
    )
    const out: Record<string, string> = {}
    response.headers.forEach((v, k) => (out[k] = v))
    res.writeHead(response.status, out)
    if (!response.body) return void res.end()
    const reader = response.body.getReader()
    gone.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}))
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(value)
      }
    } catch {
      // The stream was cut (the test dropped it): the connection goes with it.
      res.destroy()
      return
    }
    res.end()
  }

  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split(/[?#]/)[0])
    for (const [prefix, handler] of apis) {
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        void serveApi(handler, req, res, origin).catch(() => res.destroy())
        return
      }
    }
    const send = (type: string, body: string | Buffer): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
      res.end(body)
    }
    if (pages.has(path)) return send(TYPES['.html'], pages.get(path)!)
    if (path === '/core/agent-web.js') return send(TYPES['.js'], core)
    if (path === '/vendor/ai-sdk-google.js') return send(TYPES['.js'], googleJs)
    if (path.startsWith('/element/')) {
      const file = normalize(join(ELEMENT_DIST, path.slice('/element/'.length)))
      if (file.startsWith(ELEMENT_DIST) && existsSync(file))
        return send(TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file))
    }
    res.writeHead(404)
    res.end()
  })
  const port = Number(process.env.E2E_PORT) || 0
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    origin,
    url: (name) => `${origin}/${name}`,
    page: (name, html) => {
      pages.set(`/${name}`, html)
    },
    api: (prefix, handler) => {
      apis.set(prefix, handler)
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * The page script that every fixture page runs: records the element's events in `window.events`
 * (name + a JSON-safe copy of `detail`) and gives `window.configure(el, options)`, which sets a
 * Google model with a test key (a memory credential store: nothing saved).
 */
export const HOST_SCRIPT = `<script type="module">
  import { MemoryCredentialStore, VirtualFileSystem } from '@dudko.dev/agent-web'
  window.events = []
  const NAMES = ['dd-agent-ready', 'dd-agent-message', 'dd-agent-run-start', 'dd-agent-run-end',
    'dd-agent-error', 'dd-agent-approval-requested', 'dd-agent-session', 'dd-agent-thinking-change']
  const safe = (detail) => {
    const out = {}
    for (const [k, v] of Object.entries(detail ?? {})) {
      if (k === 'agent') out[k] = v ? 'Agent' : v
      else if (k === 'result') out[k] = v && { final: v.final, stopped: v.stopped, goal: v.goal }
      else out[k] = v
    }
    return JSON.parse(JSON.stringify(out))
  }
  for (const name of NAMES)
    document.addEventListener(name, (e) => {
      window.events.push({ name, target: e.target.id || e.target.localName, detail: safe(e.detail),
        bubbles: e.bubbles, composed: e.composed })
    })
  window.VirtualFileSystem = VirtualFileSystem
  // Where an element's chat is: its shadow root, or (light-dom) the element itself.
  window.chatRoot = (el) => el.shadowRoot ?? el
  // What really has the focus, through open shadow roots.
  window.deepActive = () => {
    let a = document.activeElement
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement
    return a
  }
  window.configure = (el, extra = {}) => {
    el.config = {
      model: { providerType: 'google', model: 'gemini-test', credentialRef: 'google' },
      credentials: new MemoryCredentialStore({ google: 'test-key' }),
      ...extra,
    }
  }
  await customElements.whenDefined('dd-agent-chat')
  window.hostReady = true
</script>`
