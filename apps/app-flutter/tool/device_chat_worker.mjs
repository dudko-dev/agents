// The web build's "Chat on this device" on WebLLM: the web app's OWN code, bundled with the app's
// own Vite into web/device-chat/ (git-ignored: built output is never committed) - two files:
//
// - device-chat-worker.js: apps/app/src/device-chat/device-chat.worker.ts AS IT IS (WebLLM
//   through @browser-ai/web-llm on WebGPU, its download gate - gate.ts -, its one engine -
//   engine.ts -, the catalogue it loads from - catalogue.ts), started by the page only at a
//   download or a chat (lib/device_chat/web_chat_web.dart);
// - device-chat-page.js: tool/device-chat/page.ts - the app's gpu.ts and cache.ts, the page's side
//   (the WebGPU probe, the models in Cache Storage), imported by the app only when the connect
//   screen of "Chat on this device" first opens. Its caches are named under PREFIX - the Flutter
//   app's, never the web app's (`agent-app-device-chat-`; the two share the origin).
//
// `flutter build web` copies web/ into the build. Nothing of either file is loaded before it is
// used; the model files are downloaded on the person's yes only, never here.
//
// PINNED: WebLLM's and its AI SDK adapter's versions - another copy in node_modules fails this
// script instead of reaching the site. LICENCES: every package bundled into either file is read
// from its package.json and must be MIT, BSD, Apache-2.0 or ISC (a GPL or noncommercial one
// fails the build); their texts are written next to the files as THIRD-PARTY-LICENSES.txt.
//
//   node tool/device_chat_worker.mjs           write web/device-chat/
//   node tool/device_chat_worker.mjs --check   fail when web/device-chat/ is missing or older than
//                                              its sources
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const app = resolve(demo, '../app')
const out = join(demo, 'web/device-chat')
const chat = join(app, 'src/device-chat')
const WORKER = 'device-chat-worker.js'
const PAGE = 'device-chat-page.js'
const LICENCES = 'THIRD-PARTY-LICENSES.txt'
const entries = {
  [WORKER.slice(0, -3)]: join(chat, 'device-chat.worker.ts'),
  [PAGE.slice(0, -3)]: join(here, 'device-chat/page.ts'),
}
/** The Cache Storage prefix of the Flutter app's chat models (lib/device_chat/web_chat.dart). */
export const PREFIX = 'dudko-agent-demo-device-chat-'
const VERSIONS = { '@mlc-ai/web-llm': '0.2.89', '@browser-ai/web-llm': '3.0.4' }
/** The licences a bundled package may have (SPDX ids, as package.json writes them). */
const ALLOWED = /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD)$/

const fail = (message) => {
  console.error(`tool/device_chat_worker.mjs: ${message}`)
  process.exit(1)
}

const sources = () => [
  ...Object.values(entries),
  ...readdirSync(chat)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(chat, f)),
  fileURLToPath(import.meta.url),
]

// The Dart side names the same prefix.
const dart = readFileSync(join(demo, 'lib/device_chat/web_chat.dart'), 'utf8')
if (!dart.includes(`const webChatCachePrefix = '${PREFIX}';`)) {
  fail(`lib/device_chat/web_chat.dart's webChatCachePrefix is not '${PREFIX}'`)
}

if (process.argv.includes('--check')) {
  for (const f of [WORKER, PAGE, LICENCES]) {
    if (!existsSync(join(out, f)))
      fail(`web/device-chat/${f} is missing: run node tool/device_chat_worker.mjs`)
  }
  const built = Math.min(statSync(join(out, WORKER)).mtimeMs, statSync(join(out, PAGE)).mtimeMs)
  if (sources().some((s) => statSync(s).mtimeMs > built)) {
    fail('web/device-chat/ is older than its sources: run node tool/device_chat_worker.mjs')
  }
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

/** The package a bundled file belongs to: its nearest package.json with a name, under node_modules. */
const packageOf = (file) => {
  if (!file.includes(`${sep}node_modules${sep}`)) return undefined
  let dir = dirname(file)
  while (dirname(dir) !== dir) {
    const p = join(dir, 'package.json')
    if (existsSync(p)) {
      const pkg = JSON.parse(readFileSync(p, 'utf8'))
      if (pkg.name) return { dir, pkg }
    }
    dir = dirname(dir)
  }
  return undefined
}
const bundled = new Map()

const STORAGE_TS = join(app, 'src/storage.ts')
const { build } = await import(fromApp.resolve('vite'))
rmSync(out, { recursive: true, force: true })
for (const [name, entry] of Object.entries(entries)) {
  await build({
    configFile: false,
    root: app,
    logLevel: 'warn',
    base: './',
    plugins: [
      {
        // The page module's imports from tool/ are the APP's packages (pnpm does not hoist).
        name: 'app-packages',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (!importer || importer.startsWith(app) || id.startsWith('.') || id.startsWith('\0'))
            return null
          return this.resolve(id, join(chat, 'cache.ts'), { skipSelf: true })
        },
      },
      {
        // The app's storage names (and its import of the core) are not the page's: only the
        // chat models' prefix, the Flutter app's own.
        name: 'flutter-storage',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (!importer || !id.endsWith('storage.ts')) return null
          return resolve(dirname(importer), id) === STORAGE_TS ? '\0device-chat-storage' : null
        },
        load(id) {
          return id === '\0device-chat-storage'
            ? `export const STORAGE = { deviceChatModels: ${JSON.stringify(PREFIX)} }`
            : null
        },
      },
      {
        name: 'licences',
        generateBundle() {
          for (const id of this.getModuleIds()) {
            const found = packageOf(id)
            if (found) bundled.set(`${found.pkg.name}@${found.pkg.version}`, found)
          }
        },
      },
    ],
    build: {
      outDir: out,
      emptyOutDir: false,
      target: 'es2022',
      assetsInlineLimit: 0,
      modulePreload: false,
      copyPublicDir: false,
      reportCompressedSize: false,
      rollupOptions: {
        input: { [name]: entry },
        // The page module is imported by the app and answers it: its exports are its API.
        preserveEntrySignatures: 'strict',
        output: {
          format: 'es',
          entryFileNames: '[name].js',
          chunkFileNames: `${name}-[name].js`,
          assetFileNames: `${name}-[name][extname]`,
          // One file each: a module of its own, loaded whole.
          inlineDynamicImports: true,
        },
      },
    },
  })
}
for (const f of [WORKER, PAGE]) if (!existsSync(join(out, f))) fail(`the build made no ${f}`)
const stray = readdirSync(out).filter((f) => f !== WORKER && f !== PAGE)
if (stray.length > 0) fail(`the build wrote more than its two files: ${stray.join(', ')}`)

// A package built into another's dist (WebLLM's lib/index.js carries its runtime, tokenizers,
// grammar and logger): its declared dependencies are bundled too - type packages are not.
const withDeps = (name, found) => {
  if (bundled.has(name) && bundled.get(name) !== found) return
  bundled.set(name, found)
  const from = createRequire(join(found.dir, 'package.json'))
  for (const dep of Object.keys(found.pkg.dependencies ?? {})) {
    if (dep.startsWith('@types/') || dep === '@webgpu/types') continue
    const dir = dirname(from.resolve(`${dep}/package.json`))
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const key = `${pkg.name}@${pkg.version}`
    if (!bundled.has(key)) withDeps(key, { dir, pkg })
  }
}
for (const [name, found] of [...bundled]) withDeps(name, found)

// Every bundled package's licence: allowed, and its text next to the files.
const texts = []
const apache = readFileSync(join(packageDir('@mlc-ai/web-llm'), 'LICENSE'), 'utf8')
for (const [name, { dir, pkg }] of [...bundled].sort(([a], [b]) => a.localeCompare(b))) {
  const licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type
  if (!licence || !ALLOWED.test(licence)) fail(`${name} is under "${licence}": not allowed here`)
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(-mit)?(\.(md|txt))?$/i.test(f))
  // A package without the file (@browser-ai/web-llm) has the standard text of its licence.
  const text = file
    ? readFileSync(join(dir, file), 'utf8')
    : licence === 'Apache-2.0'
      ? apache
      : fail(`${name} (${licence}) ships no licence text`)
  texts.push(`${name} - ${licence}\n${'='.repeat(name.length + licence.length + 3)}\n\n${text.trim()}\n`)
}
writeFileSync(join(out, LICENCES), texts.join('\n\n'))
const size = (f) => statSync(join(out, f)).size
console.log(
  `web/device-chat: ${WORKER} ${size(WORKER)} bytes, ${PAGE} ${size(PAGE)} bytes; ` +
    `${bundled.size} packages: ${[...bundled.keys()].join(', ')}`,
)
