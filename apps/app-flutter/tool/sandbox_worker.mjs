// The web build's run_js: the browser app's OWN sandbox worker (apps/app/src/sandbox.worker.ts,
// which is the browser core's `@dudko.dev/agent-web/sandbox-worker`: QuickJS compiled to
// WebAssembly by quickjs-emscripten, already a dependency of the app and the core - nothing new is
// downloaded), bundled with the app's own Vite into web/sandbox/ (git-ignored: built output is
// never committed). `flutter build web` copies web/ into the build; the page starts a module Web
// Worker at `sandbox/sandbox-worker.js` per run (dudko_agent's `sandboxWebWorker`,
// lib/engines/js_web.dart) and the agent terminates it at the run's limit.
//
// The core's worker is taken from its SOURCE (packages/agent-web/src/sandbox/worker.ts), so this
// needs no build of the core first.
//
//   node tool/sandbox_worker.mjs           build web/sandbox/
//   node tool/sandbox_worker.mjs --check   fail when web/sandbox/ is missing or older than the sources
//
// Licences: quickjs-emscripten and QuickJS are MIT (its LICENSE, copied next to the worker as
// quickjs-emscripten-LICENSE.txt).
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const app = resolve(demo, '../app')
const core = resolve(demo, '../../packages/agent-web')
const out = join(demo, 'web/sandbox')
const entry = join(app, 'src/sandbox.worker.ts')
const sandboxDir = join(core, 'src/sandbox')
const coreWorker = realpathSync(join(sandboxDir, 'worker.ts'))
const WORKER = 'sandbox-worker.js'
const LICENCE = 'quickjs-emscripten-LICENSE.txt'

// Resolved from the core: its quickjs-emscripten (pnpm does not hoist); Vite from the app.
const fromApp = createRequire(join(app, 'package.json'))
const fromCore = createRequire(join(core, 'package.json'))
const quickjs = dirname(fromCore.resolve('quickjs-emscripten/package.json'))

const newest = () =>
  Math.max(
    statSync(entry).mtimeMs,
    ...readdirSync(sandboxDir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => statSync(join(sandboxDir, f)).mtimeMs),
    statSync(join(quickjs, 'package.json')).mtimeMs,
  )

const DEAD_MODULES = [
  /@jitl\/quickjs-wasmfile-(debug-sync|debug-asyncify|release-asyncify)\//,
  /quickjs-emscripten-core\/dist\/module-asyncify-/,
]

const wasmIn = (dir) => readdirSync(dir).filter((f) => f.endsWith('.wasm'))

if (process.argv.includes('--check')) {
  const built = join(out, WORKER)
  if (!existsSync(built) || wasmIn(out).length === 0) {
    console.error(`${built} is missing: run node tool/sandbox_worker.mjs`)
    process.exit(1)
  }
  if (statSync(built).mtimeMs < newest()) {
    console.error(`${built} is older than the sandbox's sources: run node tool/sandbox_worker.mjs`)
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
  // Its files found next to it (`new URL('….wasm', import.meta.url)`), wherever the page is.
  base: './',
  plugins: [
    {
      // The app's worker imports the core's entry by name: its source, not a build of it - kept
      // whole (the core's package marks only its built files as having side effects, and this
      // one serves by itself when loaded).
      name: 'core-sandbox-worker',
      enforce: 'pre',
      resolveId: (id) =>
        id === '@dudko.dev/agent-web/sandbox-worker'
          ? { id: coreWorker, moduleSideEffects: true }
          : null,
    },
    {
      // QuickJS's debug and asyncify variants go, as the app's own build drops them
      // (apps/app/vite.config.ts' DEAD_WORKER_MODULES): the core runs RELEASE_SYNC only, and
      // `quickjs-emscripten` imports all four variant packages, each with its own WebAssembly.
      name: 'dead-quickjs-variants',
      generateBundle(_options, bundle) {
        const dead = (id) => !!id && DEAD_MODULES.some((r) => r.test(id))
        const names = new Set()
        for (const f of Object.values(bundle)) {
          if (f.type === 'chunk' && !f.isEntry && dead(f.facadeModuleId)) {
            names.add(f.fileName)
            for (const a of f.viteMetadata?.importedAssets ?? []) names.add(a)
          }
          if (f.type === 'asset' && (f.originalFileNames ?? []).some(dead)) names.add(f.fileName)
        }
        for (const name of names) delete bundle[name]
      },
    },
  ],
  // The app's own Vite config is not read (its PWA, its other workers): only this entry.
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2022',
    // The WebAssembly as a file next to the worker, never inlined (size).
    assetsInlineLimit: 0,
    modulePreload: false,
    copyPublicDir: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: { 'sandbox-worker': entry },
      // The worker, the engine's chunks (loaded when a run starts) and its WebAssembly.
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
})

for (const f of readdirSync(out)) {
  if (!f.endsWith('.js') && !f.endsWith('.wasm')) rmSync(join(out, f), { recursive: true })
}
if (!existsSync(join(out, WORKER))) throw new Error(`the build made no ${WORKER}`)
if (wasmIn(out).length === 0) throw new Error('the build made no .wasm for the engine')
copyFileSync(join(quickjs, 'LICENSE'), join(out, LICENCE))
console.log(`web/sandbox: ${readdirSync(out).join(', ')}`)
