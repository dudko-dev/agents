// One .vsix per system, each with that system's native audio module only, and one without a
// module for every other system (VS Code on a system without its own package installs that one:
// text chat and Listen, and the voice button says why it cannot run).
//
//   node scripts/package-platforms.mjs            -> dist/vsix/agent-<target>.vsix, dist/vsix/agent.vsix
//
// Run after `node scripts/build.mjs` (which copies packages/agent-audio-native/prebuilds into
// dist/native). It moves dist/native aside, packs each target with its own folder put back, and
// restores the whole of it at the end. Publishes nothing.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const native = path.join(root, 'dist', 'native')
const aside = path.join(root, 'dist', 'native.all')
const out = path.join(root, 'dist', 'vsix')

/** The names VS Code's Marketplace takes as a target, which are the folders' names too. */
const TARGETS = [
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'linux-x64',
  'linux-arm64',
]

const vsce = (...args) =>
  execFileSync('pnpm', ['exec', 'vsce', 'package', '--no-dependencies', ...args], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
rmSync(aside, { recursive: true, force: true })
if (existsSync(native)) renameSync(native, aside)
const have = existsSync(aside) ? readdirSync(aside).filter((name) => TARGETS.includes(name)) : []
try {
  // Without a module: what a system with no package of its own gets.
  vsce('--out', path.join(out, 'agent.vsix'))
  for (const target of have) {
    mkdirSync(native, { recursive: true })
    cpSync(path.join(aside, target), path.join(native, target), { recursive: true })
    vsce('--target', target, '--out', path.join(out, `agent-${target}.vsix`))
    rmSync(native, { recursive: true, force: true })
  }
} finally {
  rmSync(native, { recursive: true, force: true })
  if (existsSync(aside)) renameSync(aside, native)
}
for (const file of readdirSync(out).sort())
  console.log(`${String(statSync(path.join(out, file)).size).padStart(9)}  ${file}`)
const missing = TARGETS.filter((target) => !have.includes(target))
if (missing.length) console.log(`No module here for: ${missing.join(', ')}`)
