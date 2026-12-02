// The zip the Chrome Web Store takes: the STORE build (`build.mjs --store`: `page_run_js` left
// out, `src/edition.ts`) of dist/ (manifest.json at the zip's root), written to agent-chrome.zip
// next to package.json. It builds dist/ itself - the packages it uses must be built (`pnpm nx
// build chrome` does both) - and refuses to zip a build that still names the tool
// (`store-check.mjs`). A plain `pnpm nx build chrome` afterwards gives the full build back.
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storeLeftovers } from './store-check.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const out = join(root, 'agent-chrome.zip')
execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), '--store'], {
  cwd: root,
  stdio: 'inherit',
})
if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/manifest.json is missing: the build failed')
  process.exit(1)
}
const left = storeLeftovers(dist)
if (left.length) {
  console.error('the store build still carries page_run_js:')
  for (const [file, word] of left) console.error(`  ${file}: ${word}`)
  process.exit(1)
}
rmSync(out, { force: true })
// Source maps stay out of what is uploaded.
execFileSync('zip', ['-qr', '-X', out, '.', '-x', '*.map'], { cwd: dist, stdio: 'inherit' })
console.log(`wrote ${out} (the store build: no page_run_js)`)
