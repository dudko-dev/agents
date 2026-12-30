// Bundles the page the browser tests run in (web/page.ts) into build/page.js: one script, no
// imports, so a test can serve it from any origin it likes. `idb` is bundled in, as it is in an
// app's own build.
import { build } from 'esbuild'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'build'), { recursive: true })

// The app's code imports this package by its name, whose `exports` are the build: the pages take the
// sources instead, so that they test the code of this tree and nothing has to be built first.
const own = Object.fromEntries(
  [
    ['', 'index.ts'],
    ['/conformance', 'conformance.ts'],
    ['/move', 'move/index.ts'],
    ['/vfs', 'vfs.ts'],
  ].map(([entry, file]) => [`@dudko.dev/agent-store-indexeddb${entry}`, join(root, 'src', file)]),
)
await build({
  entryPoints: [join(root, 'web', 'page.ts')],
  outfile: join(root, 'build', 'page.js'),
  alias: own,
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  legalComments: 'none',
  logLevel: 'warning',
})
process.stdout.write('build/page.js\n')

// The app's settings ask this file whether a text holds a credential; the vault beside it, which no
// page uses, is not taken along.
const secrets = join(root, '..', 'agent-web', 'src', 'secrets', 'scan.ts')
const siteHeaders = join(root, '..', 'agent-web', 'src', 'site-headers.ts')

// The previous release's storage code and the next release's (see web/legacy/entry.ts), for the tests
// of the move: the same sources twice, each with the version constants of its release pinned (the
// sources carry the NEXT release's once the app switch changes them, and the previous release's
// must stay what it was). The replacement must find its constant: a source that no longer has one
// fails the build, rather than testing one number twice.
const constant = (file, name, version) => ({
  name: `${name}-${version}`,
  setup(b) {
    b.onLoad({ filter: file }, (args) => {
      const text = readFileSync(args.path, 'utf8')
      const pattern = new RegExp(`const ${name} = \\d+`)
      if (!pattern.test(text)) throw new Error(`${args.path}: no "const ${name} = <n>"`)
      return { contents: text.replace(pattern, `const ${name} = ${version}`), loader: 'ts' }
    })
  },
})
const bundle = (globalName, outfile, versions) =>
  build({
    entryPoints: [join(root, 'web', 'legacy', 'entry.ts')],
    outfile: join(root, 'build', outfile),
    bundle: true,
    format: 'iife',
    globalName,
    target: 'es2022',
    platform: 'browser',
    legalComments: 'none',
    logLevel: 'warning',
    alias: {
      ...own,
      '@dudko.dev/agent-web/secrets': secrets,
      '@dudko.dev/agent-web/site-headers': siteHeaders,
      '@dudko.dev/agent-web': join(root, 'web', 'legacy', 'core-shim.ts'),
    },
    define: { __VERSIONS__: JSON.stringify(versions), 'process.env.NODE_ENV': '"production"' },
    plugins: [
      constant(/agent-web[\\/]src[\\/]storage[\\/]db\.ts$/, 'DB_VERSION', versions.core),
      constant(/agent-web-ui[\\/]src[\\/]chat-history\.ts$/, 'DB_VERSION', versions.chats),
    ],
  })
await bundle('__old', 'legacy.js', {
  core: 3,
  chats: 1,
  models: 1,
  memory: 1,
  voices: 1,
  knowledge: 2,
})
await bundle('__next', 'next.js', {
  core: 4,
  chats: 2,
  models: 2,
  memory: 2,
  voices: 2,
  knowledge: 3,
})
process.stdout.write('build/legacy.js build/next.js\n')

// The app's stores on the ports beside the core's own stores they stand for (web/adapters/entry.ts),
// for the differential tests of apps/app/src/storage. The core is a shim of its own sources: the
// names the adapters and the app's classes on them use. The UI package is taken from its source
// (the chat history and the order it gives chats), so no package has to be built before the pages
// are.
await build({
  entryPoints: [join(root, 'web', 'adapters', 'entry.ts')],
  outfile: join(root, 'build', 'adapters.js'),
  bundle: true,
  format: 'iife',
  globalName: '__ad',
  target: 'es2022',
  platform: 'browser',
  legalComments: 'none',
  logLevel: 'warning',
  alias: {
    ...own,
    '@dudko.dev/agent-web/secrets': secrets,
    '@dudko.dev/agent-web/site-headers': siteHeaders,
    '@dudko.dev/agent-web': join(root, 'web', 'adapters', 'core-shim.ts'),
    '@dudko.dev/agent-web-ui/zip': join(root, '..', 'agent-web-ui', 'src', 'zip.ts'),
    '@dudko.dev/agent-web-ui': join(root, '..', 'agent-web-ui', 'src', 'chat-history.ts'),
  },
  define: { 'process.env.NODE_ENV': '"production"' },
})
process.stdout.write('build/adapters.js\n')
