import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A TEST-ONLY site on loopback: one page with a tiny Angular app (`e2e/page/main.ts`) - Angular,
 * its JIT compiler and this package's built `dist`, bundled here into one ES module - and the core's
 * own browser build plus `@ai-sdk/google` through an import map, as an app's own copies. Never a
 * route of the demo or the site; it exists while its test runs.
 */

export interface IPageServer {
  url: string
  close: () => Promise<void>
}

const require = createRequire(import.meta.url)
const CORE_BUNDLE = join(
  require.resolve('@dudko.dev/agent-web/package.json').replace(/package\.json$/, ''),
  'dist/agent-web.js',
)

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>angular fixture</title>
    <script type="importmap">
      {
        "imports": {
          "@dudko.dev/agent-web": "/core/agent-web.js",
          "@ai-sdk/google": "/vendor/ai-sdk-google.js"
        }
      }
    </script>
    <script type="module" src="/app.js"></script>
  </head>
  <body>
    <app-root></app-root>
  </body>
</html>
`

const bundle = async (options: Parameters<typeof build>[0]): Promise<string> => {
  const out = await build({
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
    ...options,
  })
  return out.outputFiles![0].text
}

/** What the pipeline page adds: a 16 px gutter, the editor and its bar in a column, nothing wider than a phone. */
const PIPELINE_STYLE = `<style>
      body { margin: 0; padding: 16px; font: 15px/1.4 system-ui, sans-serif; }
      main { display: flex; flex-direction: column; gap: 12px; }
      h1 { font-size: 18px; margin: 0; }
      dd-pipeline-editor { display: block; height: 420px; }
      .bar { display: flex; flex-wrap: wrap; gap: 8px; }
      .bar input { flex: 1 1 140px; min-width: 0; }
      p { margin: 0; }
    </style>`

/** `page`: `main` (the chat) or `pipeline` (`e2e/page/pipeline.ts`). */
export const startPageServer = async (page: 'main' | 'pipeline' = 'main'): Promise<IPageServer> => {
  const app = await bundle({
    entryPoints: [fileURLToPath(new URL(`./page/${page}.ts`, import.meta.url))],
    external: ['@dudko.dev/agent-web', '@ai-sdk/google'],
    // The component's decorators, as an Angular app's TypeScript compiles them for JIT.
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    // Angular's dev mode (its checks on): the page is a test.
    define: { ngDevMode: 'true' },
  })
  const google = await bundle({
    stdin: { contents: "export * from '@ai-sdk/google'", resolveDir: process.cwd() },
  })
  const core = readFileSync(CORE_BUNDLE, 'utf8')
  const files: Record<string, string> = {
    '/': page === 'pipeline' ? PAGE.replace('</head>', `${PIPELINE_STYLE}</head>`) : PAGE,
    '/app.js': app,
    '/core/agent-web.js': core,
    '/vendor/ai-sdk-google.js': google,
  }

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split(/[?#]/)[0]
    const body = files[path]
    if (body === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'content-type': path === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  })
  const port = Number(process.env.E2E_PORT) || 0
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
