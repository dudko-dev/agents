import { build } from 'esbuild'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'

/**
 * Bundle a TEST-ONLY page from `e2e/fixtures/` (Vue, this package's `dist`, the core) and serve
 * it on loopback while its test runs - never a route of the demo or the site (the React package's
 * `e2e/page-server.ts` does the same for its fixtures). What runs is the built artifact: nx builds
 * the packages before `test:e2e`.
 */

export interface IPageServer {
  origin: string
  url: string
  close: () => Promise<void>
}

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="robots" content="noindex" />
    <title>vue fixture</title>
  </head>
  <body>
    <p id="page">loading</p>
    <script type="module" src="./page.js"></script>
  </body>
</html>
`

export const startPageServer = async (fixture: string): Promise<IPageServer> => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
    // Vue's bundler build reads these (its production / feature flags), as Vite defines them.
    define: {
      'process.env.NODE_ENV': '"development"',
      __VUE_OPTIONS_API__: 'false',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
  })
  const script = bundle.outputFiles[0].text

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split(/[?#]/)[0]
    const send = (type: string, body: string): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
      res.end(body)
    }
    if (path === '/') send('text/html; charset=utf-8', HTML)
    else if (path === '/page.js') send('text/javascript; charset=utf-8', script)
    else {
      res.writeHead(404)
      res.end()
    }
  })
  const port = Number(process.env.E2E_PORT) || 0
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    url: `${origin}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
