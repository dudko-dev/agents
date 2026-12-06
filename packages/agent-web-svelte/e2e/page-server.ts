import { build, type Plugin } from 'esbuild'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile as compile5 } from 'svelte/compiler'

/**
 * A TEST-ONLY site on loopback: one page that mounts a tiny Svelte component (`fixtures/`) - the
 * README's example, in Svelte 5 (runes) and in Svelte 4 - compiled by that version's
 * `svelte/compiler` NOW, bundled with this package's BUILT `dist` and that version's runtime.
 * The core is the page's (its own `dist/agent-web.js`, by an import map), with `@ai-sdk/google`
 * (bundled here into one ESM file). Nothing of the demo or the site.
 */

export interface IPageServer {
  origin: string
  /** The page that mounts the component of Svelte `major`. */
  url: (major: 4 | 5) => string
  /** The pipeline page of Svelte `major`. */
  pipelineUrl: (major: 4 | 5) => string
  close: () => Promise<void>
}

const require = createRequire(import.meta.url)
// Svelte 4's compiler (the `svelte4` alias: `npm:svelte@^4`), loaded untyped: its types declare
// `svelte/compiler` ambiently and would shadow Svelte 5's.
const SVELTE4_COMPILER = 'svelte4/compiler'
const { compile: compile4 } = (await import(SVELTE4_COMPILER)) as {
  compile: (source: string, options: Record<string, unknown>) => { js: { code: string } }
}
const HERE = dirname(fileURLToPath(import.meta.url))
const DIST = join(HERE, '../dist/index.js')
const DIST_PIPELINE = join(HERE, '../dist/pipeline.js')
const CORE_BUNDLE = join(
  require.resolve('@dudko.dev/agent-web/package.json').replace(/package\.json$/, ''),
  'dist/agent-web.js',
)

/** `.svelte` files compiled by the given version; for Svelte 4, `svelte/*` is Svelte 4's. */
const sveltePlugin = (major: 4 | 5): Plugin => ({
  name: `svelte-${major}`,
  setup(b) {
    b.onLoad({ filter: /\.svelte$/ }, (args) => {
      const source = readFileSync(args.path, 'utf8')
      const { js } =
        major === 5
          ? compile5(source, { filename: args.path, generate: 'client' })
          : compile4(source, { filename: args.path, generate: 'dom' })
      return { contents: js.code, loader: 'js', resolveDir: dirname(args.path) }
    })
    // The package under test: its built dist (what npm would install).
    b.onResolve({ filter: /^@dudko\.dev\/agent-web-svelte$/ }, () => ({ path: DIST }))
    b.onResolve({ filter: /^@dudko\.dev\/agent-web-svelte\/pipeline$/ }, () => ({
      path: DIST_PIPELINE,
    }))
    if (major === 4)
      b.onResolve({ filter: /^svelte(\/.*)?$/ }, async (args) => {
        const resolved = await b.resolve(args.path.replace(/^svelte/, 'svelte4'), {
          kind: args.kind,
          resolveDir: HERE,
        })
        return { path: resolved.path }
      })
  },
})

const bundle = async (major: 4 | 5, entry = 'main'): Promise<string> => {
  const out = await build({
    entryPoints: [join(HERE, `fixtures/${entry}${major}.js`)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    conditions: ['browser'],
    // The page's: one core on the page (an import map points at it).
    external: ['@dudko.dev/agent-web', '@ai-sdk/google'],
    plugins: [sveltePlugin(major)],
    write: false,
    logLevel: 'silent',
  })
  return out.outputFiles[0].text
}

/**
 * Before any module: count the BroadcastChannels the page opens and closes (the controller's
 * other-tab channels), so a test can see that an unmounted component left none open.
 */
const COUNT_CHANNELS = `<script>
  // Open channels by name. The core's stores keep one of their own to post their writes
  // ('.../storage:...'): the config's store's, not the controller's - not counted.
  window.channelNames = {}
  Object.defineProperty(window, 'openChannels', {
    get: () => Object.entries(window.channelNames)
      .filter(([name]) => !name.includes('/storage:'))
      .reduce((n, [, c]) => n + c, 0),
  })
  const Real = window.BroadcastChannel
  window.BroadcastChannel = class extends Real {
    #open = true
    #name
    constructor(name) {
      super(name)
      this.#name = name
      window.channelNames[name] = (window.channelNames[name] ?? 0) + 1
    }
    close() {
      if (this.#open) window.channelNames[this.#name] -= 1
      this.#open = false
      super.close()
    }
  }
</script>`

/** `window.testConfig(extra)`: a Google model with a test key (memory stores: nothing saved). */
const HOST = `<script type="module">
  import { MemoryCredentialStore, IndexedDBStore, defineTool } from '@dudko.dev/agent-web'
  const anyObject = {
    [Symbol.for('vercel.ai.schema')]: true,
    jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
    validate: async (value) => ({ success: true, value }),
  }
  window.notes = []
  window.testConfig = (extra = {}) => ({
    model: { providerType: 'google', model: 'gemini-test', credentialRef: 'google' },
    credentials: new MemoryCredentialStore({ google: 'test-key' }),
    memory: new IndexedDBStore({ dbName: 'svelte-e2e-' + Math.random().toString(36).slice(2) }),
    tools: {
      save_note: defineTool({
        description: 'Save a note.',
        inputSchema: anyObject,
        execute: async (input) => { window.notes.push(input.text); return 'saved' },
      }),
    },
    toolApproval: { mode: 'ask-writes' },
    askUser: true,
    ...extra,
  })
  window.hostReady = true
</script>`

/** What the pipeline pages add: a 16 px gutter, the editor and its bar in a column. */
const PIPELINE_STYLE = `<style>
      body { margin: 0; padding: 16px; font: 15px/1.4 system-ui, sans-serif; }
      main { display: flex; flex-direction: column; gap: 12px; }
      h1 { font-size: 18px; margin: 0; }
      dd-pipeline-editor { display: block; height: 420px; }
      .bar { display: flex; flex-wrap: wrap; gap: 8px; }
      .bar input { flex: 1 1 140px; min-width: 0; }
      p { margin: 0; }
    </style>`

/** The pipeline page of Svelte `major` (`fixtures/pipeline-main<major>.js`). */
const pipelinePage = (major: 4 | 5): string =>
  page(major)
    .replace('</head>', `${PIPELINE_STYLE}</head>`)
    .replace(`/app${major}.js`, `/pipeline${major}.js`)

const page = (major: 4 | 5): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>svelte fixture</title>
    ${COUNT_CHANNELS}
    <script type="importmap">
      { "imports": { "@dudko.dev/agent-web": "/core/agent-web.js", "@ai-sdk/google": "/vendor/ai-sdk-google.js" } }
    </script>
    ${HOST}
    <script type="module" src="/app${major}.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`

export const startPageServer = async (): Promise<IPageServer> => {
  if (!existsSync(DIST)) throw new Error('dist is missing: build the package first')
  const google = await build({
    stdin: { contents: "export * from '@ai-sdk/google'", resolveDir: HERE },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  })
  const files = new Map<string, string>([
    ['/core/agent-web.js', readFileSync(CORE_BUNDLE, 'utf8')],
    ['/vendor/ai-sdk-google.js', google.outputFiles[0].text],
    ['/app5.js', await bundle(5)],
    ['/app4.js', await bundle(4)],
    ['/pipeline5.js', await bundle(5, 'pipeline-main')],
    ['/pipeline4.js', await bundle(4, 'pipeline-main')],
  ])
  const pages = new Map<string, string>([
    ['/svelte5.html', page(5)],
    ['/svelte4.html', page(4)],
    ['/pipeline5.html', pipelinePage(5)],
    ['/pipeline4.html', pipelinePage(4)],
  ])

  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split(/[?#]/)[0])
    const send = (type: string, body: string): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
      res.end(body)
    }
    if (pages.has(path)) return send('text/html; charset=utf-8', pages.get(path)!)
    if (files.has(path)) return send('text/javascript; charset=utf-8', files.get(path)!)
    res.writeHead(404)
    res.end()
  })
  const port = Number(process.env.E2E_PORT) || 0
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    url: (major) => `${origin}/svelte${major}.html`,
    pipelineUrl: (major) => `${origin}/pipeline${major}.html`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
