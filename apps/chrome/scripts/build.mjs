import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storageSwitchOf } from './storage-switch.mjs'

/**
 * Builds the unpacked extension into `dist/`: the manifest, the icons, the service worker
 * (`background.js`), the microphone page, the two scripts injected into pages - and the side
 * panel, which is THE APP (`apps/app`) built with this extension's host (`src/app-host/`) into
 * `dist/app/`: Vite, run in the app's folder with `APP_HOST` naming the host module and a relative
 * base. Every byte of code is in the package (Manifest V3 runs no remote code). Load `dist/` in
 * chrome://extensions with "Load unpacked".
 *
 * `--out=<dir>` writes another folder than `dist/` (the tests' second build), and
 * `--storage-switch=on|off` or `CHROME_STORAGE_SWITCH` says whether this build moves the data to
 * the new storage (`storage-switch.mjs`: off unless asked).
 */

const root = fileURLToPath(new URL('..', import.meta.url))
// `--store`: the Chrome Web Store's build - `page_run_js` left out (`src/edition.ts`).
const edition = process.argv.includes('--store') ? 'store' : ''
const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const storageSwitch = storageSwitchOf({
  store: edition === 'store',
  asked: option('storage-switch') ?? process.env.CHROME_STORAGE_SWITCH,
})
const out = join(root, option('out') ?? 'dist')
const appRoot = join(root, '..', 'app')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const common = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome116',
  minify: true,
  legalComments: 'linked',
  logLevel: 'warning',
  // The core's code-sandbox chunk (never loaded by these scripts) imports two shared chunks for
  // their side effects, which the core's `sideEffects` list leaves out.
  logOverride: { 'ignored-bare-import': 'silent' },
  define: { 'process.env.NODE_ENV': '"production"', __HOST_EDITION__: JSON.stringify(edition) },
}

// The microphone page: asks for the microphone once, in a tab (a side panel cannot prompt).
await build({
  ...common,
  entryPoints: { mic: join(root, 'src/mic.ts') },
  outdir: out,
  splitting: false,
})

await build({
  ...common,
  entryPoints: { background: join(root, 'src/background.ts') },
  outdir: out,
  splitting: false,
})

// The page agent (injected into a tab's isolated world on demand) and the page-context content
// script (registered only while the person shares the selection or the focus): classic scripts,
// one file each, no chunks - `chrome.scripting` injects files, not modules.
await build({
  ...common,
  format: 'iife',
  entryPoints: {
    'page-agent': join(root, 'src/page/agent.ts'),
    'page-context': join(root, 'src/page/context-script.ts'),
  },
  outdir: out,
  splitting: false,
})

copyFileSync(join(root, 'manifest.json'), join(out, 'manifest.json'))
copyFileSync(join(root, 'src/mic.html'), join(out, 'mic.html'))
copyFileSync(join(root, 'src/mic.css'), join(out, 'mic.css'))
cpSync(join(root, 'public'), out, { recursive: true })

// The side panel: the app, built for this host. Its own Vite (the app's dependency) in its own
// folder, so it resolves every package as the app does - one React, one core
// (`vite.config.ts`'s `dedupe`). No PWA, no source maps; the workers the host does not name are
// not built at all (`tests/manifest.test.ts`).
const vite = join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js')
if (!existsSync(vite)) throw new Error('apps/app has no vite: run `pnpm install`')
execFileSync(
  process.execPath,
  [vite, 'build', '--outDir', join(out, 'app'), '--emptyOutDir', '--logLevel', 'warn'],
  {
    cwd: appRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_HOST: join(root, 'src', 'app-host', 'index.ts'),
      APP_BASE: './',
      APP_HOST_EDITION: edition,
      // Always said, so a variable set for the web app's build never reaches this one.
      APP_STORAGE_SWITCH: storageSwitch,
    },
  },
)
// The app's OAuth client metadata (the web app's sign-in to MCP servers): not used here.
rmSync(join(out, 'app', 'oauth'), { recursive: true, force: true })

const size = (dir) =>
  readdirSync(dir).reduce((sum, name) => {
    const path = join(dir, name)
    return sum + (statSync(path).isDirectory() ? size(path) : statSync(path).size)
  }, 0)
const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
console.log(
  `chrome${edition ? ` (${edition} build)` : ''}: ${manifest.name} ${manifest.version} → ${basename(out)} (${(size(out) / 1024).toFixed(0)} KiB, storage switch ${storageSwitch})`,
)
