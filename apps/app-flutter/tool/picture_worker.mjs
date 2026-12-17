// The web build's pictures on the graphics chip: the picture worker (tool/pictures/picture-worker.ts
// - the web app's own flux.ts / sana.ts imported from apps/app/src/device-models, and
// transformers.js with onnxruntime-web's WebGPU build, both the app's pinned dependencies: nothing
// new is downloaded), bundled with the app's own Vite into web/pictures/ (git-ignored: built output
// is never committed), with that build's WebAssembly GZIPPED next to it (25.6 MiB as it is - over
// what Cloudflare serves as one file; the worker unpacks it and checks the SHA-256 written into it
// here before it is compiled). `flutter build web` copies web/ into the build; the page starts the
// worker only for a picture of a WebGPU model (lib/pictures/gpu_web.dart).
//
// PINNED: transformers.js' and onnxruntime-web's versions and the WebAssembly's size and SHA-256
// (the web app's own `WEBGPU_WASM`, read from apps/app/src/device-models/models.ts) - another copy
// in node_modules fails this script instead of reaching the site.
//
//   node tool/picture_worker.mjs           write web/pictures/
//   node tool/picture_worker.mjs --check   fail when web/pictures/ is missing, older than its
//                                          sources, not the pinned runtime or not what the consent
//                                          says it weighs
//
// Licences: transformers.js is Apache-2.0 (its LICENSE copied next to the worker as
// transformers-LICENSE.txt), onnxruntime-web MIT (onnxruntime-web-LICENSE.txt).
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const app = resolve(demo, '../app')
const out = join(demo, 'web/pictures')
const entry = join(here, 'pictures/picture-worker.ts')
const sources = [
  entry,
  join(app, 'src/device-models/flux.ts'),
  join(app, 'src/device-models/sana.ts'),
]
const WORKER = 'picture-worker.js'
const WASM = 'ort-wasm-simd-threaded.asyncify.wasm'
const GZ = `${WASM}.gz`
const LICENCES = ['transformers-LICENSE.txt', 'onnxruntime-web-LICENSE.txt']
const VERSIONS = {
  '@huggingface/transformers': '4.3.2',
  'onnxruntime-web': '1.31.0-dev.20260914-8d85527a0',
}

const fail = (message) => {
  console.error(`tool/picture_worker.mjs: ${message}`)
  process.exit(1)
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

// The web app's own pin of the WebGPU build's WebAssembly.
const models = readFileSync(join(app, 'src/device-models/models.ts'), 'utf8')
const pin = /export const WEBGPU_WASM = \{\s*bytes: ([\d_]+),\s*sha256: '([0-9a-f]{64})'/.exec(
  models,
)
if (!pin) fail('apps/app/src/device-models/models.ts has no WEBGPU_WASM')
const WEBGPU_WASM = { bytes: Number(pin[1].replaceAll('_', '')), sha256: pin[2] }

// What the consent says the runtime weighs (lib/pictures/picture_worker_spec.dart): within 1 %.
const SAID = /const pictureGpuRuntimeBytes = (\d+);/
const served = () =>
  readdirSync(out)
    .filter((f) => f.endsWith('.js') || f === GZ)
    .reduce((n, f) => n + statSync(join(out, f)).size, 0)
const checkSaid = () => {
  const dart = readFileSync(join(demo, 'lib/pictures/picture_worker_spec.dart'), 'utf8')
  const said = Number(SAID.exec(dart)?.[1])
  const bytes = served()
  if (!said || Math.abs(said - bytes) > bytes / 100) {
    fail(
      `picture_worker_spec.dart's pictureGpuRuntimeBytes is ${said}, web/pictures/ serves ${bytes}: set it to ${bytes}`,
    )
  }
}

if (process.argv.includes('--check')) {
  for (const f of [WORKER, GZ, ...LICENCES]) {
    if (!existsSync(join(out, f)))
      fail(`web/pictures/${f} is missing: run node tool/picture_worker.mjs`)
  }
  const built = statSync(join(out, WORKER)).mtimeMs
  if (sources.some((s) => statSync(s).mtimeMs > built)) {
    fail('web/pictures/ is older than its sources: run node tool/picture_worker.mjs')
  }
  if (sha(gunzipSync(readFileSync(join(out, GZ)))) !== WEBGPU_WASM.sha256) {
    fail(`web/pictures/${GZ} is not the pinned runtime`)
  }
  checkSaid()
  process.exit(0)
}

const fromApp = createRequire(join(app, 'package.json'))
const packageDir = (name) => {
  let dir = dirname(fromApp.resolve(name))
  while (
    !existsSync(join(dir, 'package.json')) ||
    JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name
  ) {
    if (dirname(dir) === dir) fail(`${name} is not installed for apps/app (pnpm install)`)
    dir = dirname(dir)
  }
  return dir
}
for (const [name, version] of Object.entries(VERSIONS)) {
  const v = JSON.parse(readFileSync(join(packageDir(name), 'package.json'), 'utf8')).version
  if (v !== version) fail(`${name} is ${v}, pinned ${version}`)
}
const wasm = readFileSync(join(packageDir('onnxruntime-web'), 'dist', WASM))
if (wasm.length !== WEBGPU_WASM.bytes || sha(wasm) !== WEBGPU_WASM.sha256) {
  fail(`${WASM} of onnxruntime-web is not the pinned one (${wasm.length} bytes, ${sha(wasm)})`)
}

const { build } = await import(fromApp.resolve('vite'))
rmSync(out, { recursive: true, force: true })
await build({
  configFile: false,
  root: app,
  logLevel: 'warn',
  base: './',
  define: {
    __RUNTIME_SHA256__: JSON.stringify(WEBGPU_WASM.sha256),
    __RUNTIME_FILE__: JSON.stringify(GZ),
  },
  plugins: [
    {
      // The worker's packages are the APP's (pnpm does not hoist): resolved as the app resolves them.
      name: 'app-packages',
      enforce: 'pre',
      async resolveId(id, importer) {
        if (importer !== entry || id.startsWith('.')) return null
        return this.resolve(id, join(app, 'src/device-models/worker-main.ts'), { skipSelf: true })
      },
    },
    {
      // The WebAssembly as onnxruntime-web references it is never emitted: it is served gzipped.
      name: 'no-raw-wasm',
      generateBundle(_options, bundle) {
        for (const [name, f] of Object.entries(bundle)) {
          if (f.type === 'asset' && name.endsWith('.wasm')) delete bundle[name]
        }
      },
    },
  ],
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: false,
    copyPublicDir: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: { 'picture-worker': entry },
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: '[name][extname]',
        // One file: the worker is a module of its own, loaded whole.
        inlineDynamicImports: true,
      },
    },
  },
})
for (const f of readdirSync(out)) {
  if (!f.endsWith('.js')) rmSync(join(out, f), { recursive: true })
}
if (!existsSync(join(out, WORKER))) fail(`the build made no ${WORKER}`)
writeFileSync(join(out, GZ), gzipSync(wasm, { level: 9 }))
// onnxruntime-web's package carries no LICENSE file: its MIT text is the one tool/ort/ keeps.
writeFileSync(
  join(out, 'transformers-LICENSE.txt'),
  readFileSync(join(packageDir('@huggingface/transformers'), 'LICENSE')),
)
writeFileSync(join(out, 'onnxruntime-web-LICENSE.txt'), readFileSync(join(here, 'ort/LICENSE.txt')))
checkSaid()
console.log(`web/pictures: ${readdirSync(out).join(', ')} (${served()} bytes served)`)
