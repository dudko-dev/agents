import { build } from 'esbuild'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Builds the unpacked extension into `dist/`: the manifest, the side panel page, its stylesheet,
 * the icons and two bundles - `sidepanel.js` (the chat, the core, the providers' SDKs: every byte
 * of code is in the package, Manifest V3 runs no remote code) and `background.js` (the service
 * worker). Load `dist/` in chrome://extensions with "Load unpacked".
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'dist')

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
  // The core's code-sandbox chunk (never loaded here: the panel sets no `sandbox`) imports two
  // shared chunks for their side effects, which the core's `sideEffects` list leaves out.
  logOverride: { 'ignored-bare-import': 'silent' },
  define: { 'process.env.NODE_ENV': '"production"' },
  // Optional peers of the core that the extension does not use (on-device models, the code
  // sandbox, MCP): left out. The core imports them only when its config asks for them, and the
  // panel never does.
  external: [
    '@browser-ai/web-llm',
    '@mlc-ai/web-llm',
    'quickjs-emscripten',
    '@modelcontextprotocol/client',
    '@modelcontextprotocol/client/*',
  ],
}

await build({
  ...common,
  entryPoints: { sidepanel: join(root, 'src/sidepanel.ts') },
  outdir: out,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
})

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
copyFileSync(join(root, 'src/sidepanel.html'), join(out, 'sidepanel.html'))
copyFileSync(join(root, 'src/mic.html'), join(out, 'mic.html'))
copyFileSync(join(root, 'src/sidepanel.css'), join(out, 'sidepanel.css'))
cpSync(join(root, 'public'), out, { recursive: true })

const size = (dir) =>
  readdirSync(dir).reduce((sum, name) => {
    const path = join(dir, name)
    return sum + (statSync(path).isDirectory() ? size(path) : statSync(path).size)
  }, 0)
const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
console.log(
  `chrome: ${manifest.name} ${manifest.version} → dist (${(size(out) / 1024).toFixed(0)} KiB)`,
)
