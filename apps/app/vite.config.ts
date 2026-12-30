import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin, type Rolldown } from 'vite'
import { buildManifest } from './src/pwa/manifest.ts'
import type { ShellPlan } from './src/pwa/sw-core.ts'
import {
  DEVICE_MODELS,
  KOKORO_G2P_BYTES,
  RUNTIME_BYTES,
  WEBGPU_RUNTIME_BYTES,
  WEBGPU_WASM,
  modelPrefix,
  usesMisaki,
} from './src/device-models/models.ts'
import { CHAT_RUNTIME_BYTES } from './src/device-chat/offline.ts'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

/**
 * The build a backup names in its manifest (`app.version`): the commit it was built from - the
 * Workers Builds checkout's, or git's here - or `local`.
 */
const appVersion = (() => {
  const sha =
    process.env.WORKERS_CI_COMMIT_SHA ??
    (() => {
      try {
        return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
          .toString()
          .trim()
      } catch {
        return ''
      }
    })()
  return /^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 12) : 'local'
})()

// Served at https://agent.dudko.dev/app/ (apps/site/scripts/assemble.mjs copies `dist` there).
const base = (process.env.APP_BASE ?? '/app/').replace(/\/*$/, '/')

/**
 * The host the app is built for (`src/host/types.ts`): the web app's own (`src/host/web.ts`,
 * through `package.json`'s `imports`) unless `APP_HOST` names another module by its absolute
 * path - the Chrome extension's side panel builds the app with its host
 * (`apps/chrome/scripts/build.mjs`). Such a build has no PWA (no service worker, no web app
 * manifest) and only the workers its host names.
 */
const hostModule = process.env.APP_HOST
if (hostModule !== undefined && !/^(\/|[A-Za-z]:[\\/])/.test(hostModule))
  throw new Error(`APP_HOST must be an absolute path, got ${JSON.stringify(hostModule)}`)

/**
 * A host's build: the page without the PWA's links (there is no manifest to fetch), and the worker
 * builds nothing starts left out (`appShell` does that for the web app's).
 */
const hostPage = (): Plugin => ({
  name: 'app-host-page',
  enforce: 'post',
  apply: 'build',
  generateBundle(_options, bundle: Rolldown.OutputBundle) {
    for (const name of DEAD_WORKER_ENTRIES) delete bundle[name]
  },
  // (and without recover.js, which is for a site whose versions change under an open page;
  // and the first paint's bar without the word "Agent": a host such as Chrome's side panel names
  // it above the page - `AppHost.features.brand`)
  transformIndexHtml: (html) =>
    html
      .replace(/\s*<link rel="manifest"[^>]*>/, '')
      .replace(/\s*<link rel="canonical"[^>]*>/, '')
      .replace(/\s*<!--(?:(?!-->)[\s\S])*?recover\.js[\s\S]*?<\/script>/, '')
      .replace(/(<div class="svc-shell__bar">[\s\S]*?<\/svg>)<span>Agent<\/span>/, '$1'),
})

/**
 * A host's build (an extension runs no remote code): transformers.js's DEFAULT for onnxruntime-web's
 * files - its WebAssembly and its JS factory from jsDelivr, used only when `wasmPaths` is unset -
 * is cut out of the bundle. The device-models worker sets `wasmPaths` to the app's own file and
 * fails closed without it anyway; with this the address is not even in the package
 * (`apps/chrome/tests/manifest.test.ts` refuses any CDN address in `dist/`).
 */
const CDN_DEFAULT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@'
const noCdn = (): Plugin => ({
  name: 'app-host-no-cdn',
  apply: 'build',
  renderChunk: (code) =>
    code.includes(CDN_DEFAULT) ? code.replaceAll(CDN_DEFAULT, 'about:blank#no-cdn/') : null,
})

/**
 * The on-device models' WebGPU runtime (`src/device-models/`): onnxruntime-web's WebGPU build's
 * WebAssembly is 25.6 MiB - over the 25 MiB a static asset may be on Cloudflare, so the site
 * cannot serve it as it is. The app serves it GZIPPED (6.3 MB, one hashed file of its own under
 * `/app/assets/`, never a CDN): made here from the installed file - the pinned build transformers.js
 * names, checked against `WEBGPU_WASM` - and imported by the worker by its address
 * (`#ort-webgpu-wasm?url`), which unpacks it and checks it byte for byte (`gate.ts`'
 * `ownWebgpuWasm`) before the runtime gets it.
 */
const WEBGPU_WASM_SOURCE = fileURLToPath(
  import.meta.resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm'),
)
const WEBGPU_WASM_GZ = at('node_modules/.cache/ort-webgpu/ort-wasm-simd-threaded.asyncify.wasm.gz')
const webgpuWasmGz = (): string => {
  const source = readFileSync(WEBGPU_WASM_SOURCE)
  const sha = createHash('sha256').update(source).digest('hex')
  if (source.byteLength !== WEBGPU_WASM.bytes || sha !== WEBGPU_WASM.sha256)
    throw new Error(
      `on-device runtime: ${WEBGPU_WASM_SOURCE} is not the build WEBGPU_WASM names (src/device-models/models.ts)`,
    )
  const stamp = `${WEBGPU_WASM_GZ}.sha256`
  if (!existsSync(WEBGPU_WASM_GZ) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== sha) {
    mkdirSync(dirname(WEBGPU_WASM_GZ), { recursive: true })
    // gzip's header carries no time from Node: the same file makes the same bytes, the same hash.
    writeFileSync(WEBGPU_WASM_GZ, gzipSync(source, { level: 9 }))
    writeFileSync(stamp, sha)
  }
  return WEBGPU_WASM_GZ
}

/**
 * transformers.js imports onnxruntime-web's WebGPU build itself, for every model. The on-device
 * models have two workers, built apart (`src/device-models/`): in the WebAssembly one
 * (`device-models.worker.ts`) that import is the WebAssembly-only build (13.6 MB, its factory
 * bundled) - a model on the CPU never fetches the WebGPU runtime; in the WebGPU one
 * (`device-models-gpu.worker.ts`) it stays the WebGPU build, whose WebAssembly the worker gets
 * gzipped (`webgpuWasmGz`). Vite builds each worker as a bundle of its own: the plugin reads which
 * from the bundle's entry.
 */
const ORT_WASM_BUILD = fileURLToPath(import.meta.resolve('onnxruntime-web/wasm'))
const GPU_WORKER_ENTRY = /[\\/]src[\\/]device-models[\\/]device-models-gpu\.worker\.ts$/
const ortForTransformers = (): Plugin => {
  let gpuWorker = false
  return {
    name: 'app-ort-for-transformers',
    enforce: 'pre',
    buildStart(options) {
      const input = options.input
      const entries = Array.isArray(input) ? input : Object.values(input ?? {})
      gpuWorker = entries.some((e) => GPU_WORKER_ENTRY.test(e))
    },
    resolveId: (source, importer) =>
      !gpuWorker &&
      source === 'onnxruntime-web/webgpu' &&
      /[\\/]@huggingface[\\/]transformers[\\/]/.test(importer ?? '')
        ? ORT_WASM_BUILD
        : null,
  }
}

/** The WebGPU build's WebAssembly as onnxruntime-web references it: never emitted (it is served gzipped). */
const WEBGPU_WASM_RAW = /(^|\/)ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm$/
/** The gzipped one the worker fetches. */
const WEBGPU_WASM_ASSET = /(^|\/)ort-wasm-simd-threaded\.asyncify\.wasm-[\w-]+\.gz$/
/** Cloudflare refuses a deploy with a file over 25 MiB: said here, at build time, with its name. */
const MAX_ASSET_BYTES = 25 * 1024 * 1024
const assetBytes = (f: Rolldown.OutputBundle[string]): number =>
  f.type === 'chunk'
    ? Buffer.byteLength(f.code)
    : typeof f.source === 'string'
      ? Buffer.byteLength(f.source)
      : f.source.byteLength

/**
 * What the Web Workers (run_sql's SQLite, run_js's QuickJS, the search index of the person's files
 * and chats) need to start, by file name - read from their own builds, which Vite runs before the
 * page's bundle is written - so the service worker can precache them: a tab left open across a
 * deploy, or offline, can still start them.
 */
const WORKER_FILES = new Set<string>()
/**
 * The document workers (PDF → Markdown: 4.9 MB of WebAssembly; raster → SVG: 1.1 MB) and the
 * on-device models' worker (transformers.js + onnxruntime-web's 13.6 MB of WebAssembly) are NOT part
 * of the app shell: installing the app must not download megabytes for a tool most visits never
 * use. Each is fetched with the first PDF or the first trace, and kept then by the service
 * worker's run-time cache of `/assets/` (cache-first: sw-core.ts), so it works offline afterwards.
 * The worker of "Chat on this device" (`device-chat/`, WebLLM: 6 MB of JavaScript) likewise: fetched
 * at a person's first download there, never with the shell (its own `ShellPlan.deviceChat`, not
 * `ShellPlan.ondevice`).
 */
const LAZY_WORKER_ENTRY =
  /\/src\/((tools\/docs|device-models)\/[\w-]+|device-chat\/device-chat)\.worker\.ts$/
/**
 * The on-device models' worker files (its entry, its chunks - transformers.js, onnxruntime-web -
 * and their WebAssembly): not in the shell either, but named in the plan (`ShellPlan.ondevice`),
 * so the service worker keeps them once a model is on the device - at the download, and on every
 * later install while one is kept - and the model works offline, after an update too.
 */
const ONDEVICE_WORKER_ENTRY = /\/src\/device-models\/device-models\.worker\.ts$/
const ONDEVICE_FILES = new Set<string>()
/**
 * The WebGPU worker's files - its entry, transformers.js with onnxruntime-web's WebGPU build, and
 * that build's WebAssembly gzipped (`WEBGPU_RUNTIME_BYTES`): named apart
 * (`ShellPlan.ondeviceGpu`), kept only while a model for the graphics chip is on the device.
 */
const ONDEVICE_GPU_FILES = new Set<string>()
/**
 * Kokoro's phoneme data (misaki-js's `data/`, `?url` assets of the worker's `kokoro-g2p` chunk):
 * named for the plan's `ondeviceG2p`, kept only while Kokoro is on the device (`g2pModels`).
 */
const ONDEVICE_G2P_FILES = new Set<string>()
const KOKORO_G2P_CHUNK = /\/src\/device-models\/kokoro-g2p\.ts$/
const ONDEVICE_GPU_WORKER_ENTRY = /\/src\/device-models\/device-models-gpu\.worker\.ts$/
/**
 * "Chat on this device"'s worker files (`device-chat.worker.ts`: WebLLM bundled, no WebAssembly of
 * its own - the model library comes with the model): not in the shell, but named in the plan
 * (`ShellPlan.deviceChat`), so the service worker keeps them while a chat model is on the device -
 * at the download, and on every later install - and the chat works offline after an update too.
 */
const DEVICE_CHAT_WORKER_ENTRY = /\/src\/device-chat\/device-chat\.worker\.ts$/
const DEVICE_CHAT_FILES = new Set<string>()
/** Worker builds of their own that nothing starts (SQLite's Worker1): left out of the page's bundle. */
const DEAD_WORKER_ENTRIES = new Set<string>()

/**
 * Files of the worker builds that nothing loads, left out of `dist`:
 * - QuickJS's debug and asyncify variants (the core runs RELEASE_SYNC only; `quickjs-emscripten`
 *   imports all four variant packages, each with its own WebAssembly);
 * - SQLite's Worker1 API and OPFS proxy (the app opens one in-memory database in its own worker;
 *   OPFS would also need cross-origin isolation, which the site does not have).
 * The e2e runs of run_js and run_sql start both workers from this `dist`.
 */
const DEAD_WORKER_MODULES = [
  /@jitl\/quickjs-wasmfile-(debug-sync|debug-asyncify|release-asyncify)\//,
  /quickjs-emscripten-core\/dist\/module-asyncify-/,
  /@sqlite\.org\/sqlite-wasm\/dist\/sqlite3-(worker1|opfs-async-proxy)\./,
]

const workerFiles = (): Plugin => ({
  name: 'app-worker-files',
  generateBundle(_options, bundle: Rolldown.OutputBundle) {
    const dead = (id: string | null | undefined) =>
      !!id && DEAD_WORKER_MODULES.some((r) => r.test(id))
    const deadNames = new Set<string>()
    // The WebGPU build's own WebAssembly (25.6 MiB) is served gzipped: its plain copy goes.
    for (const name of Object.keys(bundle)) if (WEBGPU_WASM_RAW.test(name)) deadNames.add(name)
    for (const f of Object.values(bundle)) {
      // A worker build's own entry stays (Vite emits it); what a build only carries along goes.
      if (f.type === 'chunk' && !f.isEntry && dead(f.facadeModuleId)) {
        deadNames.add(f.fileName)
        for (const a of f.viteMetadata?.importedAssets ?? []) deadNames.add(a)
      }
      if (f.type === 'asset' && f.originalFileNames.some(dead)) deadNames.add(f.fileName)
      // SQLite's Worker1 script, as its parent build carries it (an asset without an original name).
      if (f.type === 'asset' && /^assets\/sqlite3-worker1-[\w-]+\.js$/.test(f.fileName))
        deadNames.add(f.fileName)
    }
    for (const name of deadNames) delete bundle[name]
    for (const f of Object.values(bundle))
      if (f.type === 'chunk' && f.isEntry && dead(f.facadeModuleId))
        DEAD_WORKER_ENTRIES.add(f.fileName)
    // The on-device runtime: named for the plan's `ondevice`, not the shell - the WebGPU worker's
    // apart (`ondeviceGpu`, with its gzipped WebAssembly).
    for (const [entry, files] of [
      [ONDEVICE_WORKER_ENTRY, ONDEVICE_FILES],
      [ONDEVICE_GPU_WORKER_ENTRY, ONDEVICE_GPU_FILES],
    ] as const) {
      if (
        !Object.values(bundle).some(
          (f) => f.type === 'chunk' && f.isEntry && entry.test(f.facadeModuleId ?? ''),
        )
      )
        continue
      for (const f of Object.values(bundle)) {
        if (f.type !== 'chunk' || DEAD_WORKER_ENTRIES.has(f.fileName)) continue
        files.add(f.fileName)
        for (const a of f.viteMetadata?.importedAssets ?? [])
          if ((a.endsWith('.wasm') || WEBGPU_WASM_ASSET.test(a)) && bundle[a]) files.add(a)
        if (files === ONDEVICE_FILES && KOKORO_G2P_CHUNK.test(f.facadeModuleId ?? ''))
          for (const a of f.viteMetadata?.importedAssets ?? [])
            if (bundle[a]) ONDEVICE_G2P_FILES.add(a)
      }
      return
    }
    // The chat's worker: named for the plan's `deviceChat`, not the shell.
    if (
      Object.values(bundle).some(
        (f) =>
          f.type === 'chunk' && f.isEntry && DEVICE_CHAT_WORKER_ENTRY.test(f.facadeModuleId ?? ''),
      )
    ) {
      for (const f of Object.values(bundle)) {
        if (f.type !== 'chunk' || DEAD_WORKER_ENTRIES.has(f.fileName)) continue
        DEVICE_CHAT_FILES.add(f.fileName)
        for (const a of f.viteMetadata?.importedAssets ?? [])
          if (a.endsWith('.wasm') && bundle[a]) DEVICE_CHAT_FILES.add(a)
      }
      return
    }
    // The document workers stay out of the shell (see LAZY_WORKER_ENTRY).
    if (
      Object.values(bundle).some(
        (f) => f.type === 'chunk' && f.isEntry && LAZY_WORKER_ENTRY.test(f.facadeModuleId ?? ''),
      )
    )
      return
    // What is left of each worker: the entry, what it imports, the lazily loaded parts of the one
    // QuickJS variant, and the WebAssembly they reference.
    for (const f of Object.values(bundle)) {
      if (f.type === 'chunk' && !DEAD_WORKER_ENTRIES.has(f.fileName)) {
        WORKER_FILES.add(f.fileName)
        for (const a of f.viteMetadata?.importedAssets ?? [])
          if (a.endsWith('.wasm') && bundle[a]) WORKER_FILES.add(a)
      }
    }
  },
})

/**
 * The PWA: `manifest.webmanifest` from the typed manifest (src/pwa/manifest.ts), and the service
 * worker `sw.js` (src/pwa/sw.ts) built as a chunk of its own, then given the build's plan - its
 * version (a hash of every file name, which carry content hashes, and of the page) and the app
 * shell to cache on install: the page, its entry scripts and styles, the icons, the files the
 * two workers need (`workerFiles`), and what an agent on your server loads. The other provider
 * SDKs and the UI language's chunk are cached when first used instead.
 */
const appShell = (): Plugin => ({
  name: 'app-shell',
  enforce: 'post',
  apply: 'build',
  buildStart() {
    this.emitFile({ type: 'chunk', id: at('src/pwa/sw.ts'), fileName: 'sw.js' })
  },
  generateBundle(_options, bundle: Rolldown.OutputBundle) {
    for (const name of DEAD_WORKER_ENTRIES) delete bundle[name]
    const manifest = JSON.stringify(buildManifest(base), null, 2)
    this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest })

    const chunks = Object.values(bundle).filter(
      (f): f is Rolldown.OutputChunk => f.type === 'chunk',
    )
    const sw = chunks.find((c) => c.fileName === 'sw.js')
    if (!sw) throw new Error('app-shell: sw.js was not built')
    if (/^\s*(import|export)\b/m.test(sw.code) || /\bimport\(/.test(sw.code)) {
      throw new Error('app-shell: sw.js must be one classic script, with no import or export')
    }

    // The entry page's scripts and styles, followed through their static imports.
    const shell = new Set<string>()
    const add = (chunk: Rolldown.OutputChunk, to = shell) => {
      if (to.has(chunk.fileName)) return
      to.add(chunk.fileName)
      for (const css of chunk.viteMetadata?.importedCss ?? []) to.add(css)
      for (const name of chunk.imports) {
        const next = bundle[name]
        if (next?.type === 'chunk') add(next, to)
      }
    }
    for (const c of chunks) if (c.isEntry && c !== sw) add(c)
    // The workers' files (`workerFiles`), as they are in this bundle. Languages are not here:
    // English is in the entry, and the one chunk a person's language needs is cached on its first
    // load (`/assets/` is cache-first), not all 32 on every install.
    // The chat route (core, AI SDK, zod, the React package's chat): lazy, but precached - a
    // returning person opens the app on the chat, offline too.
    for (const c of chunks) if (c.facadeModuleId?.endsWith('/src/ui/ChatRoute.tsx')) add(c)
    // Settings' Memory, Skills, MCP, Backup and Voice sections: lazy and small, precached so that
    // opening them offline shows them. The MCP connector they load on demand (the core's `./mcp` and the MCP SDK,
    // ~70 KB gzipped) is NOT in the shell: it is fetched when a person has a server or opens
    // that section, and kept then by the run-time cache of `/assets/`.
    for (const c of chunks)
      if (
        /\/src\/ui\/settings\/(Memory|Skills|Mcp|Backup|Voice)Section\.tsx$/.test(
          c.facadeModuleId ?? '',
        )
      )
        add(c)
    // A build with the storage switch loads these before anything is drawn (`main.tsx`): a start
    // without the network needs them as it needs the entry.
    for (const c of chunks)
      if (/\/src\/switch\/(run\.tsx|known\.ts)$/.test(c.facadeModuleId ?? '')) add(c)
    for (const name of WORKER_FILES) if (bundle[name]) shell.add(name)
    // What an agent on your server loads as it is built - its SDK (`providers/local.ts`) and the
    // core's `run_js` sandbox - lazy, so dropped by an update: that server answers with the app's
    // origin out of reach, and the app has to start its agent from the install.
    for (const facade of [
      /\/@ai-sdk\/openai-compatible\/dist\/index\.m?js$/,
      /\/agent-web\/dist\/sandbox-[\w-]+\.js$/,
    ]) {
      const found = chunks.filter((c) => facade.test(c.facadeModuleId ?? ''))
      if (!found.length)
        throw new Error(`app-shell: no chunk for an agent on your server: ${facade}`)
      for (const c of found) add(c)
    }
    // The page's own chunks that start "Chat on this device" (`AppHost.deviceChat.load`) are lazy
    // as its worker is: they go with it (`ShellPlan.deviceChat`). Never a file of the shell: the
    // last model's deletion takes `deviceChat`'s out of the caches.
    const chatStart = new Set<string>()
    for (const c of chunks)
      if (c.facadeModuleId?.endsWith('/src/device-chat/index.ts')) add(c, chatStart)
    if (!chatStart.size) throw new Error('app-shell: no chunk for the chat on this device')
    const chatFiles = [...DEVICE_CHAT_FILES, ...[...chatStart].filter((f) => !shell.has(f))]

    const html = bundle['index.html']
    const names = Object.keys(bundle).sort()
    const hash = createHash('sha256').update(names.join('\n'))
    if (html?.type === 'asset') hash.update(String(html.source))
    const plan: ShellPlan = {
      version: hash.digest('hex').slice(0, 16),
      scope: base,
      precache: [
        base,
        `${base}manifest.webmanifest`,
        `${base}favicon.svg`,
        `${base}recover.js`,
        ...['icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'].map(
          (n) => `${base}icons/${n}`,
        ),
        ...[...shell].sort().map((f) => `${base}${f}`),
      ],
      ondevice: [...ONDEVICE_FILES]
        .filter((f) => bundle[f])
        .sort()
        .map((f) => `${base}${f}`),
      ondeviceGpu: [...ONDEVICE_GPU_FILES]
        .filter((f) => bundle[f])
        .sort()
        .map((f) => `${base}${f}`),
      ondeviceG2p: [...ONDEVICE_G2P_FILES].sort().map((f) => `${base}${f}`),
      g2pModels: Object.values(DEVICE_MODELS)
        .filter((m) => usesMisaki(m))
        .map((m) => modelPrefix(m))
        .sort(),
      gpuModels: Object.values(DEVICE_MODELS)
        .filter((m) => m.device === 'webgpu')
        .map((m) => modelPrefix(m))
        .sort(),
      deviceChat: chatFiles
        .filter((f) => bundle[f])
        .sort()
        .map((f) => `${base}${f}`),
    }
    if (!plan.deviceChat.some((u) => /\/assets\/device-chat\.worker-[\w-]+\.js$/.test(u)))
      throw new Error('app-shell: the chat on this device has no worker in the plan')
    // The size the consent says is kept beside the model (`CHAT_RUNTIME_BYTES`), within 1 %.
    const chatRuntime = chatFiles.reduce((n, f) => n + (bundle[f] ? assetBytes(bundle[f]) : 0), 0)
    if (Math.abs(chatRuntime - CHAT_RUNTIME_BYTES) > CHAT_RUNTIME_BYTES / 100)
      throw new Error(
        `app-shell: the chat's files are ${chatRuntime} bytes, CHAT_RUNTIME_BYTES says ${CHAT_RUNTIME_BYTES} (src/device-chat/offline.ts)`,
      )
    if (!plan.ondevice.some((u) => u.endsWith('.wasm')))
      throw new Error('app-shell: the on-device runtime has no WebAssembly in the plan')
    // The size the consent says (`RUNTIME_BYTES`) is the size of these files, within 1 %.
    const runtime = [...ONDEVICE_FILES].reduce((n, f) => {
      const file = bundle[f]
      if (!file) return n
      if (file.type === 'chunk') return n + Buffer.byteLength(file.code)
      return (
        n +
        (typeof file.source === 'string' ? Buffer.byteLength(file.source) : file.source.byteLength)
      )
    }, 0)
    if (Math.abs(runtime - RUNTIME_BYTES) > RUNTIME_BYTES / 100)
      throw new Error(
        `app-shell: the on-device runtime is ${runtime} bytes, RUNTIME_BYTES says ${RUNTIME_BYTES} (src/device-models/models.ts)`,
      )
    // The WebGPU runtime's: what a model on the graphics chip's consent says on top, within 1 %.
    if (
      !plan.ondeviceGpu.some((u) => WEBGPU_WASM_ASSET.test(u)) ||
      !plan.ondeviceGpu.some((u) => /\/assets\/device-models-gpu\.worker-[\w-]+\.js$/.test(u)) ||
      plan.ondeviceGpu.some((u) => u.endsWith('.wasm'))
    )
      throw new Error('app-shell: the on-device WebGPU runtime is not in the plan as it should be')
    const gpuRuntime = [...ONDEVICE_GPU_FILES].reduce(
      (n, f) => n + (bundle[f] ? assetBytes(bundle[f]) : 0),
      0,
    )
    if (Math.abs(gpuRuntime - WEBGPU_RUNTIME_BYTES) > WEBGPU_RUNTIME_BYTES / 100)
      throw new Error(
        `app-shell: the on-device WebGPU runtime is ${gpuRuntime} bytes, WEBGPU_RUNTIME_BYTES says ${WEBGPU_RUNTIME_BYTES} (src/device-models/models.ts)`,
      )
    // Kokoro's phoneme data: what its consent says on top of the runtime, within 1 %.
    const g2p = [...ONDEVICE_G2P_FILES].reduce(
      (n, f) => n + (bundle[f] ? assetBytes(bundle[f]) : 0),
      0,
    )
    if (Math.abs(g2p - KOKORO_G2P_BYTES) > KOKORO_G2P_BYTES / 100)
      throw new Error(
        `app-shell: Kokoro's phoneme data is ${g2p} bytes, KOKORO_G2P_BYTES says ${KOKORO_G2P_BYTES} (src/device-models/models.ts)`,
      )
    // No file Cloudflare would refuse to serve.
    const tooBig = Object.values(bundle).filter((f) => assetBytes(f) > MAX_ASSET_BYTES)
    if (tooBig.length)
      throw new Error(
        `app-shell: files over 25 MiB cannot be served by Cloudflare: ${tooBig.map((f) => f.fileName).join(', ')}`,
      )
    if (!sw.code.includes('__APP_SHELL__')) throw new Error('app-shell: no __APP_SHELL__ in sw.js')
    sw.code = sw.code.replaceAll('__APP_SHELL__', JSON.stringify(plan))
  },
})

/**
 * Whether a build moves the app's data to the storage ports (`src/switch/`), set here and nowhere
 * outside the repository. The web app's build does (`nx build site` puts it at /app/). A host's
 * build (`APP_HOST`: the Chrome extension) does only when its own build says `on` (off there:
 * `apps/chrome/scripts/storage-switch.mjs`), and `vite dev` does not by itself;
 * `APP_STORAGE_SWITCH=on` or `off` says otherwise. Off, nothing of the module is in the build
 * (`tests/switch-off.test.ts`; the extension's, `apps/chrome/tests/`).
 *
 * Data only goes forward: a page of a build without the switch is refused what a build with it has
 * moved (MAINTAINERS.md).
 */
const storageSwitch = (): Plugin => ({
  name: 'app-storage-switch',
  config: (_config, { command }) => {
    const byItself = command === 'build' && !hostModule
    const asked = process.env.APP_STORAGE_SWITCH ?? (byItself ? 'on' : 'off')
    return { define: { __STORAGE_SWITCH__: JSON.stringify(asked === 'on') } }
  },
})

/** `vite dev` answers the manifest too (the build writes it as a file). */
const devManifest = (): Plugin => ({
  name: 'app-dev-manifest',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(`${base}manifest.webmanifest`, (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json')
      res.end(JSON.stringify(buildManifest(base), null, 2))
    })
  },
})

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    // The host's build variant (`APP_HOST_EDITION`): a host may leave features out of one build -
    // the Chrome extension's store build (`apps/chrome/src/edition.ts`). '' for every other build.
    __HOST_EDITION__: JSON.stringify(process.env.APP_HOST_EDITION ?? ''),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: { main: at('index.html') },
      // The core imports WebLLM by name for its own local-model provider, which the app does not
      // use: "On this device" runs WebLLM in its worker (`device-chat/device-chat.worker.ts`, a build
      // of its own that bundles it, LAZY_WORKER_ENTRY). Left out of the PAGE's build, or the shell
      // would carry its 6 MB for nothing.
      external: ['@mlc-ai/web-llm', '@browser-ai/web-llm'],
    },
  },
  plugins: hostModule
    ? [storageSwitch(), ortForTransformers(), react(), hostPage()]
    : [storageSwitch(), ortForTransformers(), react(), appShell(), devManifest()],
  resolve: {
    // The React package's dist sits outside this app: one copy of each (two Reacts break hooks).
    // A host module outside the app (`APP_HOST`) resolves them from here too.
    dedupe: ['react', 'react-dom', '@dudko.dev/agent-web', '@dudko.dev/agent-web-ui', 'ai', 'zod'],
    alias: [
      ...(hostModule ? [{ find: /^#app-host$/, replacement: hostModule }] : []),
      {
        find: '@dudko.dev/agent-web-react/styles.css',
        replacement: at('../../packages/agent-web-react/dist/styles.css'),
      },
      // The on-device models' WebGPU runtime's WebAssembly, gzipped (`webgpuWasmGz`; transformers.js's
      // own import of the WebGPU build is the WebAssembly one: `ortForTransformers`).
      { find: /^#ort-webgpu-wasm/, replacement: webgpuWasmGz() },
      // The `./markdown` entry (the answers' Markdown): its own file. Its import of the main entry
      // is the alias below - the same module as the app's, one listing context.
      {
        find: '@dudko.dev/agent-web-react/markdown',
        replacement: at('../../packages/agent-web-react/dist/markdown.js'),
      },
      // The `./pipeline` entry (the graph sheet of an Orchestrator run, loaded when it opens) and
      // its stylesheet: their own files.
      {
        find: /^@dudko\.dev\/agent-web-react\/pipeline\.css$/,
        replacement: at('../../packages/agent-web-react/dist/pipeline.css'),
      },
      {
        find: /^@dudko\.dev\/agent-web-react\/pipeline$/,
        replacement: at('../../packages/agent-web-react/dist/pipeline.js'),
      },
      // The `./voice` entry (the screen of a conversation by voice, loaded when that is switched
      // on): its own file.
      {
        find: /^@dudko\.dev\/agent-web-react\/voice$/,
        replacement: at('../../packages/agent-web-react/dist/voice.js'),
      },
      // The `./mcp` entry (the elicitation queue the MCP manager hands the core): its own file.
      {
        find: '@dudko.dev/agent-web-react/mcp',
        replacement: at('../../packages/agent-web-react/dist/mcp.js'),
      },
      {
        find: /^@dudko\.dev\/agent-web-react$/,
        replacement: at('../../packages/agent-web-react/dist/index.js'),
      },
    ],
  },
  // run_js's sandbox, run_sql's database, the two document converters and the search index are
  // module Web Workers (same origin, no eval) that import the core / SQLite / the converters / the
  // app's own index.
  worker: {
    format: 'es',
    plugins: () => [ortForTransformers(), workerFiles(), ...(hostModule ? [noCdn()] : [])],
  },
  // All ship WebAssembly found next to their JS (`new URL(…, import.meta.url)`): not pre-bundled.
  optimizeDeps: {
    exclude: [
      'quickjs-emscripten',
      '@sqlite.org/sqlite-wasm',
      '@dudko.dev/pdf-to-md-core',
      '@dudko.dev/vectorize-core',
      '@huggingface/transformers',
      'onnxruntime-web',
    ],
  },
})
