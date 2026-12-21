// Bundles the page the browser tests run in (web/page.ts) into build/page.js: one script, no
// imports, so a test can serve it from any origin it likes. `idb` is bundled in, as it is in an
// app's own build.
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'build'), { recursive: true })
await build({
  entryPoints: [join(root, 'web', 'page.ts')],
  outfile: join(root, 'build', 'page.js'),
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  legalComments: 'none',
  logLevel: 'warning',
})
process.stdout.write('build/page.js\n')
