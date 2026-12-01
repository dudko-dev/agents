// Builds the extension: `dist/extension.cjs` (the extension host's code - the Node agent, the AI
// SDK's providers, the tools - in one CommonJS file; `vscode` is the host's) and `dist/webview/`
// (the chat's page: `<dd-agent-chat>` and the bridge, an ES module with its language chunks, and
// `webview.css`). With `--tests`, also `dist-test/` (the integration suite, run inside VS Code).
import { build } from 'esbuild'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const at = (...p) => path.join(root, ...p)
const withTests = process.argv.includes('--tests')

await rm(at('dist'), { recursive: true, force: true })

// ESM sources bundled into CommonJS: `import.meta.url` is this file's URL.
const nodeCommon = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  define: { 'import.meta.url': '__agentImportMetaUrl' },
  banner: { js: "const __agentImportMetaUrl = require('url').pathToFileURL(__filename).href;" },
  logLevel: 'warning',
  legalComments: 'none',
  // Optional peers of the agent that this extension never loads (the sandbox, image fitting).
  logOverride: { 'require-resolve-not-external': 'silent' },
}

await build({
  ...nodeCommon,
  entryPoints: [at('src/extension.ts')],
  outfile: at('dist/extension.cjs'),
  minify: true,
  sourcemap: false,
})

await build({
  entryPoints: { main: at('src/webview/main.ts') },
  outdir: at('dist/webview'),
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  minify: true,
  // The in-browser core is never loaded with `backend` (only a dynamic import a page with an agent
  // of its own would take): left out, so not one byte of it is in the webview.
  external: ['@dudko.dev/agent-web'],
  define: { 'process.env.NODE_ENV': '"production"' },
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'warning',
  legalComments: 'none',
})
await copyFile(at('media/webview.css'), at('dist/webview/webview.css'))

if (withTests) {
  await rm(at('dist-test'), { recursive: true, force: true })
  await mkdir(at('dist-test'), { recursive: true })
  await build({
    ...nodeCommon,
    entryPoints: [at('tests/integration/suite.ts')],
    outfile: at('dist-test/suite.cjs'),
    sourcemap: 'inline',
  })
}
