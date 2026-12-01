// The zip the Chrome Web Store takes: the contents of dist/ (manifest.json at the zip's root),
// written to agent-chrome.zip next to package.json. Build first (`pnpm nx build chrome`).
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const out = join(root, 'agent-chrome.zip')
if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/manifest.json is missing: run `pnpm nx build chrome` first')
  process.exit(1)
}
rmSync(out, { force: true })
// Source maps stay out of what is uploaded.
execFileSync('zip', ['-qr', '-X', out, '.', '-x', '*.map'], { cwd: dist, stdio: 'inherit' })
console.log(`wrote ${out}`)
