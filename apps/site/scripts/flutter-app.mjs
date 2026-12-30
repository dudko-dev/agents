// The Flutter app (apps/app-flutter) built for the site, where it is served at /app-flutter/:
// `flutter build web --wasm --release --base-href /app-flutter/` into
// apps/app-flutter/build/site, which scripts/assemble.mjs copies to dist/app-flutter/. The nx
// target `flutter-app` of this project runs it before `build` (package.json), cached by the
// demo's and its two packages' sources.
//
// The site is built by Cloudflare from this repository, on a machine without Flutter:
// scripts/flutter-sdk.mjs finds the PINNED SDK (on PATH, in its cache, or downloaded and checked
// against the pinned SHA-256). Nothing here is optional and nothing is taken ready-made from
// elsewhere: a build that cannot compile the app FAILS, so a site without /app-flutter/ - or
// with another commit's - is never deployed.
//
// --no-web-resources-cdn: CanvasKit / skwasm are served from /app-flutter/canvaskit/, not from
// gstatic.com - the page loads nothing from another host. --enforce-lockfile: the packages are
// the ones pubspec.lock names.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { flutterEnv, resolveFlutter } from './flutter-sdk.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const app = resolve(here, '../../app-flutter')
/** Where the app answers on the site, and where its build is written (apps/app-flutter/build/site). */
export const BASE = '/app-flutter/'
export const OUT = resolve(app, 'build/site')

/**
 * Names the build in its own page (`<meta name="app-build">`): a window left open compares it with
 * the server's (apps/app-flutter/lib/update/web_update.dart). Made of every file's name and bytes,
 * so it changes with the build and not with a deployment that built the same.
 */
export const stampBuild = (dir) => {
  const hash = createHash('sha256')
  const add = (at) => {
    const entries = readdirSync(join(dir, at), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      // The tool's own notes (`.last_build_id`) are no part of the app.
      if (entry.name.startsWith('.')) continue
      const name = at ? `${at}/${entry.name}` : entry.name
      if (entry.isDirectory()) add(name)
      else hash.update(`${name}\0`).update(readFileSync(join(dir, name)))
    }
  }
  add('')
  const build = hash.digest('hex').slice(0, 16)
  const page = join(dir, 'index.html')
  const html = readFileSync(page, 'utf8')
  if (!html.includes('</head>')) throw new Error(`${page} has no </head> to name the build in`)
  writeFileSync(
    page,
    html.replace('</head>', `  <meta name="app-build" content="${build}">\n</head>`),
  )
  return build
}

const log = (line) => console.log(`[flutter-app] ${line}`)
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(0)} s`

const main = async () => {
  const started = Date.now()
  const flutter = await resolveFlutter()
  log(`Flutter ${flutter.version} (${flutter.from === 'path' ? 'on PATH' : flutter.sdk})`)
  const env = flutter.sdk ? flutterEnv(flutter.sdk) : process.env
  const step = (what, args) => {
    const at = Date.now()
    const r = spawnSync(flutter.bin, ['--suppress-analytics', '--no-version-check', ...args], {
      cwd: app,
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (r.error) throw new Error(`${what}: ${r.error.message}`)
    if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status})`)
    log(`${what}: ${seconds(at)}`)
  }
  step('flutter pub get', ['pub', 'get', '--enforce-lockfile'])
  // run_sql's web engine: the app's own SQL worker on @sqlite.org/sqlite-wasm, bundled into
  // web/sqlite/ (git-ignored), which `flutter build web` copies into the build.
  {
    const at = Date.now()
    const r = spawnSync(process.execPath, ['tool/sql_worker.mjs'], { cwd: app, stdio: 'inherit' })
    if (r.error || r.status !== 0) {
      throw new Error(`the SQL worker failed (${r.error?.message ?? `exit ${r.status}`})`)
    }
    log(`the SQL worker: ${seconds(at)}`)
  }
  // run_js's web engine: the app's own sandbox worker (the core's, on quickjs-emscripten), bundled
  // into web/sandbox/ (git-ignored), which `flutter build web` copies into the build.
  {
    const at = Date.now()
    const r = spawnSync(process.execPath, ['tool/sandbox_worker.mjs'], {
      cwd: app,
      stdio: 'inherit',
    })
    if (r.error || r.status !== 0) {
      throw new Error(`the sandbox worker failed (${r.error?.message ?? `exit ${r.status}`})`)
    }
    log(`the sandbox worker: ${seconds(at)}`)
  }
  // Search by meaning's model on this device: onnxruntime-web's WebAssembly (the app's own pinned
  // copy, each file checked by SHA-256) and its worker, into web/ort/ (git-ignored). Loaded only
  // when the model first runs; the model itself is downloaded on the person's request, never here.
  {
    const at = Date.now()
    const r = spawnSync(process.execPath, ['tool/ort_worker.mjs'], { cwd: app, stdio: 'inherit' })
    if (r.error || r.status !== 0) {
      throw new Error(`the ONNX Runtime worker failed (${r.error?.message ?? `exit ${r.status}`})`)
    }
    log(`the ONNX Runtime worker: ${seconds(at)}`)
  }
  // Pictures on this device on the graphics chip: the web app's own picture code (flux.ts,
  // sana.ts, transformers.js) on onnxruntime-web's WebGPU build, bundled into web/pictures/
  // (git-ignored) with that build's pinned WebAssembly gzipped. Loaded only when such a model
  // first runs; the models themselves are downloaded on the person's request, never here.
  {
    const at = Date.now()
    const r = spawnSync(process.execPath, ['tool/picture_worker.mjs'], {
      cwd: app,
      stdio: 'inherit',
    })
    if (r.error || r.status !== 0) {
      throw new Error(`the picture worker failed (${r.error?.message ?? `exit ${r.status}`})`)
    }
    log(`the picture worker: ${seconds(at)}`)
  }
  // "Chat on this device" from WebLLM's catalogue on the graphics chip: the web app's own
  // device-chat worker (WebLLM, pinned) and its page module (the WebGPU probe, the models' records
  // in Cache Storage), bundled into web/device-chat/ (git-ignored). The page module is loaded when
  // that connect screen first opens, the worker only at a download or a chat; the models
  // themselves are downloaded on the person's request, never here.
  {
    const at = Date.now()
    const r = spawnSync(process.execPath, ['tool/device_chat_worker.mjs'], {
      cwd: app,
      stdio: 'inherit',
    })
    if (r.error || r.status !== 0) {
      throw new Error(`the device chat worker failed (${r.error?.message ?? `exit ${r.status}`})`)
    }
    log(`the device chat worker: ${seconds(at)}`)
  }
  // A build left from before is never what gets mounted.
  rmSync(OUT, { recursive: true, force: true })
  step('flutter build web', [
    'build',
    'web',
    '--wasm',
    '--release',
    '--base-href',
    BASE,
    '--no-web-resources-cdn',
    '--output',
    OUT,
  ])
  for (const file of [
    'index.html',
    'flutter_bootstrap.js',
    'main.dart.wasm',
    'main.dart.js',
    'sqlite/sql-worker.js',
    'sqlite/sqlite3.wasm',
    'sandbox/sandbox-worker.js',
    'ort/e5-worker.js',
    'ort/stt-worker.js',
    'ort/tts-worker.js',
    'ort/ort.wasm.bundle.min.mjs',
    'ort/ort-wasm-simd-threaded.wasm.gz',
    'pictures/picture-worker.js',
    'pictures/ort-wasm-simd-threaded.asyncify.wasm.gz',
    'device-chat/device-chat-worker.js',
    'device-chat/device-chat-page.js',
  ]) {
    if (!existsSync(resolve(OUT, file))) throw new Error(`the build has no ${file} (${OUT})`)
  }
  if (!readFileSync(resolve(OUT, 'index.html'), 'utf8').includes(`<base href="${BASE}">`)) {
    throw new Error(`the built index.html does not carry <base href="${BASE}">`)
  }
  log(`build ${stampBuild(OUT)}`)
  log(`built ${OUT} in ${seconds(started)}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main()
  } catch (error) {
    console.error(
      `\n[flutter-app] FAILED: ${error.message}\nThe site is not built without the Flutter app (/app-flutter/).`,
    )
    process.exit(1)
  }
}
