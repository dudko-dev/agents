// The web build's runtime of the models on this device: onnxruntime-web's WebAssembly (MIT,
// Microsoft), the npm package `onnxruntime-web` the app already depends on (apps/app/package.json:
// the same pinned version - nothing new is downloaded), copied into web/ort/ (git-ignored: built
// output is never committed) with the workers of tool/ort/ (e5-worker.js for search by meaning,
// stt-worker.js for speech to text, tts-worker.js for reading aloud). `flutter build web` copies
// web/ into the build; the page starts a worker only when its model first runs
// (lib/search/device/engine_web.dart, lib/speech/stt_engine_web.dart,
// lib/tts/tts_engine_web.dart), so none of it is loaded with the page.
//
// Every file is PINNED: the package's version and each file's SHA-256 below - a different copy
// in node_modules fails this script instead of reaching the site. The WebAssembly (14 MB) is kept
// gzipped (3.7 MB: the site's Flutter budget, apps/site/tests/flutter-demo.test.ts); the worker
// unpacks it and checks the SHA-256 written into it here before it is compiled.
//
//   node tool/ort_worker.mjs [--app <apps/app>]           write web/ort/
//   node tool/ort_worker.mjs [--app <apps/app>] --check   fail when web/ort/ is missing or not
//                                                         what this script writes
//
// Licence: onnxruntime-web is MIT (Copyright (c) Microsoft Corporation), its notice at the top of
// the bundle; the LICENSE text is copied next to it as onnxruntime-web-LICENSE.txt.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const at = process.argv.indexOf('--app')
const app = at > 0 ? resolve(process.argv[at + 1]) : resolve(demo, '../app')
const out = join(demo, 'web/ort')

export const ORT_WEB = {
  version: '1.31.0-dev.20260914-8d85527a0',
  bundle: {
    file: 'ort.wasm.bundle.min.mjs',
    bytes: 73123,
    sha256: '17b52c1ac62b421dc508b4c28b9a9675251c6e25dd512ef54b83a5e2c4242869',
  },
  wasm: {
    file: 'ort-wasm-simd-threaded.wasm',
    bytes: 14264838,
    sha256: '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3',
  },
}
// The embedding model's worker, the speech models' and the voice models' (tool/ort/<name>), on
// the same runtime.
const WORKERS = ['e5-worker.js', 'stt-worker.js', 'tts-worker.js']
const GZ = `${ORT_WEB.wasm.file}.gz`
const LICENCE = 'onnxruntime-web-LICENSE.txt'

// What the demo tells the person the runtime weighs (lib/search/device/platform_web.dart):
// within 1 % of what is served.
const SAID = /const ortWebRuntimeBytes = (\d+);/

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

const fail = (message) => {
  console.error(`tool/ort_worker.mjs: ${message}`)
  process.exit(1)
}

// The runtime as a pinned file of the package, or nothing.
const pinned = (dir, { file, bytes, sha256 }) => {
  const data = readFileSync(join(dir, 'dist', file))
  if (data.length !== bytes || sha(data) !== sha256) {
    fail(`${file} of onnxruntime-web is not the pinned one (${data.length} bytes, ${sha(data)})`)
  }
  return data
}

const licence = readFileSync(join(here, 'ort/LICENSE.txt'))

const workerSource = (name) =>
  readFileSync(join(here, 'ort', name), 'utf8').replace('%RUNTIME_SHA256%', ORT_WEB.wasm.sha256)

// What a model's first use loads from this site: the runtime and the largest of the workers.
const servedBytes = (bundle, gz) =>
  bundle.length + gz.length + Math.max(...WORKERS.map((w) => Buffer.byteLength(workerSource(w))))

const checkSaid = (served) => {
  const dart = readFileSync(join(demo, 'lib/search/device/platform_web.dart'), 'utf8')
  const said = Number(SAID.exec(dart)?.[1])
  if (!said || Math.abs(said - served) > served / 100) {
    fail(
      `platform_web.dart's ortWebRuntimeBytes is ${said}, the runtime served is ${served} bytes: ` +
        `set it to ${served}`,
    )
  }
}

if (process.argv.includes('--check')) {
  for (const f of [...WORKERS, ORT_WEB.bundle.file, GZ, LICENCE]) {
    if (!existsSync(join(out, f))) fail(`web/ort/${f} is missing: run node tool/ort_worker.mjs`)
  }
  const bundle = readFileSync(join(out, ORT_WEB.bundle.file))
  if (sha(bundle) !== ORT_WEB.bundle.sha256) fail(`web/ort/${ORT_WEB.bundle.file} is not pinned`)
  const gz = readFileSync(join(out, GZ))
  if (sha(gunzipSync(gz)) !== ORT_WEB.wasm.sha256) fail(`web/ort/${GZ} is not the pinned runtime`)
  for (const w of WORKERS) {
    if (readFileSync(join(out, w), 'utf8') !== workerSource(w)) {
      fail(`web/ort/${w} is not tool/ort/${w}: run node tool/ort_worker.mjs`)
    }
  }
  checkSaid(servedBytes(bundle, gz))
  process.exit(0)
}

let dir
try {
  // Its `exports` lists no package.json: from its entry up to the package's own folder.
  dir = dirname(createRequire(join(app, 'package.json')).resolve('onnxruntime-web'))
  while (!existsSync(join(dir, 'package.json')) || !existsSync(join(dir, 'dist'))) {
    if (dirname(dir) === dir) throw new Error('no package')
    dir = dirname(dir)
  }
} catch {
  fail(`onnxruntime-web is not installed for ${app} (pnpm install, or --app <apps/app>)`)
}
const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
if (version !== ORT_WEB.version) fail(`onnxruntime-web is ${version}, pinned ${ORT_WEB.version}`)
const bundle = pinned(dir, ORT_WEB.bundle)
const wasm = pinned(dir, ORT_WEB.wasm)
const gz = gzipSync(wasm, { level: 9 })

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
writeFileSync(join(out, ORT_WEB.bundle.file), bundle)
writeFileSync(join(out, GZ), gz)
for (const w of WORKERS) writeFileSync(join(out, w), workerSource(w))
writeFileSync(join(out, LICENCE), licence)
checkSaid(servedBytes(bundle, gz))
console.log(`web/ort: ${readdirSync(out).join(', ')} (${servedBytes(bundle, gz)} bytes served)`)
