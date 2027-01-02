// Builds the extension: `dist/extension.cjs` (the extension host's code - the Node agent, the AI
// SDK's providers, the tools - in one CommonJS file; `vscode` is the host's) and `dist/webview/`
// (the chat's page: `<dd-agent-chat>` and the bridge, an ES module with its language chunks, and
// `webview.css`), and `dist/device/` (the code index's model on this device: its worker thread, an
// ES module with onnxruntime-web's Node / WebAssembly build and the tokenizer bundled in, and the
// runtime's own `.mjs` and `.wasm` copied next to it - loaded from the extension's folder, never a
// CDN; no native binary). With `--tests`, also `dist-test/` (the integration suite, run inside VS Code).
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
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
// The voice detector's worklet as a file of the extension: the webview's policy runs no `blob:`
// script, which is how the library loads it by default.
const { VOICE_DETECTOR_WORKLET } = await import('@dudko.dev/agent-web-ui/voice-session')
await writeFile(at('dist/webview/voice-detector.js'), VOICE_DETECTOR_WORKLET)
// The native audio module (`packages/agent-audio-native`), where one was built for this machine
// or put there by the prebuild workflow: `dist/native/<platform>-<arch>/audio.node`. Without one
// the extension works as before and the voice buttons say why.
{
  const native = at('../../packages/agent-audio-native/prebuilds')
  await rm(at('dist/native'), { recursive: true, force: true })
  if (existsSync(native)) await cp(native, at('dist/native'), { recursive: true })
}

// The model on this device: one worker thread (`src/index/device/embed-worker.ts`).
const worker = await build({
  entryPoints: [at('src/index/device/embed-worker.ts')],
  metafile: true,
  outfile: at('dist/device/embed-worker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  logLevel: 'warning',
  legalComments: 'none',
})
// The runtime's WebAssembly and its factory, the versions the bundle was built with.
const ortDist = path.dirname(
  createRequire(import.meta.url).resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'),
)
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(path.join(ortDist, f), at('dist/device', f))
}

// The licences of the code bundled into the worker and copied next to it (onnxruntime-web and
// what it bundles, the tokenizer): every package the worker's bundle took a file from, its
// LICENSE as it ships - `dist/device/THIRD_PARTY_NOTICES.txt`, in the .vsix.
const packages = new Map()
for (const input of Object.keys(worker.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.split('node_modules/.pnpm/').pop())
  if (!m) continue
  const dir = path.resolve(input.slice(0, input.lastIndexOf(m[0]) + m[0].length))
  packages.set(m[1], dir)
}
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
const notices = []
for (const [name, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
  const licence = (await readdir(dir)).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f))
  let text
  if (licence) text = (await readFile(path.join(dir, licence), 'utf8')).trim()
  else if (pkg.license === 'MIT') {
    // onnxruntime-web / -common ship no LICENSE file: the MIT text with the notice their files carry.
    const files = Object.keys(worker.metafile.inputs).filter((i) => path.resolve(i).startsWith(dir))
    let holder
    for (const f of files) {
      holder ??= /Copyright \(c\) [^\n*]+/.exec(await readFile(f, 'utf8'))?.[0].trim()
    }
    if (!holder) throw new Error(`no licence file or copyright notice in ${name} (${dir})`)
    text = `${holder}\n\n${MIT}`
  } else throw new Error(`no licence file in ${name} (${dir})`)
  notices.push(`${name} ${pkg.version} - ${pkg.license}\n\n${text}`)
}
await writeFile(
  at('dist/device/THIRD_PARTY_NOTICES.txt'),
  `The code index's model on this device (dist/device/) bundles or ships these packages:\n\n${notices.join(`\n\n${'-'.repeat(78)}\n\n`)}\n`,
)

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
