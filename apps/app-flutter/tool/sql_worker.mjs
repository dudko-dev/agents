// The web build's SQLite: the browser app's OWN SQL worker (apps/app/src/tools/sql/sql.worker.ts,
// its engine, guards and limits, on @sqlite.org/sqlite-wasm - already a dependency of the app, so
// nothing new is downloaded), bundled with the app's own Vite into web/sqlite/ (git-ignored: built
// output is never committed). `flutter build web` copies web/ into the build, so the page starts
// it as a module Web Worker at `sqlite/sql-worker.js` (lib/engines/sql_web.dart) and stops a
// runaway query by terminating it.
//
//   node tool/sql_worker.mjs           build web/sqlite/
//   node tool/sql_worker.mjs --check   fail when web/sqlite/ is missing or older than the sources
//
// Licences: SQLite is public domain; @sqlite.org/sqlite-wasm's own files are Apache-2.0 (its
// LICENSE.md, copied next to the worker as sqlite-wasm-LICENSE.md).
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const app = resolve(demo, '../app')
const out = join(demo, 'web/sqlite')
const sqlDir = join(app, 'src/tools/sql')
const entry = join(sqlDir, 'sql.worker.ts')
const WORKER = 'sql-worker.js'
const WASM = 'sqlite3.wasm'

// Resolved from the app: its Vite and its @sqlite.org/sqlite-wasm (pnpm does not hoist).
const fromApp = createRequire(join(app, 'package.json'))
const wasmPackage = dirname(fromApp.resolve('@sqlite.org/sqlite-wasm/package.json'))

const newest = (dir) =>
  Math.max(
    ...readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => statSync(join(dir, f)).mtimeMs),
    statSync(join(wasmPackage, 'package.json')).mtimeMs,
  )

if (process.argv.includes('--check')) {
  const built = join(out, WORKER)
  if (!existsSync(built) || !existsSync(join(out, WASM))) {
    console.error(`${built} is missing: run node tool/sql_worker.mjs`)
    process.exit(1)
  }
  if (statSync(built).mtimeMs < newest(sqlDir)) {
    console.error(`${built} is older than the app's SQL sources: run node tool/sql_worker.mjs`)
    process.exit(1)
  }
  process.exit(0)
}

const { build } = await import(fromApp.resolve('vite'))
rmSync(out, { recursive: true, force: true })
await build({
  configFile: false,
  root: app,
  logLevel: 'warn',
  // Its files found next to it (`new URL('sqlite3.wasm', import.meta.url)`), wherever the page is.
  base: './',
  // The app's own Vite config is not read (its PWA, its other workers): only this entry.
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2022',
    // The WebAssembly as a file next to the worker, never inlined (the page's CSP, and size).
    assetsInlineLimit: 0,
    modulePreload: false,
    copyPublicDir: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: { 'sql-worker': entry },
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
})

// Only the worker and SQLite's WebAssembly are loaded: SQLite's Worker1 API and OPFS proxy, which
// the bundler may carry along, go (as the app's own build drops them).
for (const f of readdirSync(out)) {
  if (f !== WORKER && f !== WASM && !f.endsWith('.map')) rmSync(join(out, f), { recursive: true })
}
for (const f of [WORKER, WASM]) {
  if (!existsSync(join(out, f))) throw new Error(`the build made no ${f}`)
}
copyFileSync(join(wasmPackage, 'LICENSE.md'), join(out, 'sqlite-wasm-LICENSE.md'))
console.log(`web/sqlite: ${readdirSync(out).join(', ')}`)
