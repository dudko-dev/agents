// Builds the addon for this machine (or for `--target <rust triple>`) and puts it where the VS Code
// extension's build looks: `prebuilds/<node platform>-<node arch>/audio.node`.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const at = process.argv.indexOf('--target')
const triple = at > 0 ? process.argv[at + 1] : undefined

const TRIPLES = {
  'aarch64-apple-darwin': ['darwin', 'arm64'],
  'x86_64-apple-darwin': ['darwin', 'x64'],
  'x86_64-pc-windows-msvc': ['win32', 'x64'],
  'aarch64-pc-windows-msvc': ['win32', 'arm64'],
  'x86_64-unknown-linux-gnu': ['linux', 'x64'],
  'aarch64-unknown-linux-gnu': ['linux', 'arm64'],
}
if (triple && !TRIPLES[triple]) throw new Error(`Unknown target ${triple}`)
const [platform, arch] = triple ? TRIPLES[triple] : [process.platform, process.arch]

execFileSync('cargo', ['build', '--release', '--locked', ...(triple ? ['--target', triple] : [])], {
  cwd: root,
  stdio: 'inherit',
})
const file =
  platform === 'win32'
    ? 'dudko_agent_audio.dll'
    : platform === 'darwin'
      ? 'libdudko_agent_audio.dylib'
      : 'libdudko_agent_audio.so'
const from = path.join(root, 'target', ...(triple ? [triple] : []), 'release', file)
const dir = path.join(root, 'prebuilds', `${platform}-${arch}`)
mkdirSync(dir, { recursive: true })
copyFileSync(from, path.join(dir, 'audio.node'))
console.log(`${from} -> ${path.join(dir, 'audio.node')}`)

// The notices the linked crates' licences ask to ship with a binary: each crate's own licence
// files, beside the module (and so inside the .vsix). Only the crates this target links.
const metadata = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--format-version',
      '1',
      '--locked',
      ...(triple ? ['--filter-platform', triple] : []),
    ],
    { cwd: root, maxBuffer: 256 * 1024 * 1024 },
  ).toString(),
)
const linked = new Set(metadata.resolve.nodes.map((n) => n.id))
const notices = [
  'This module (audio.node) links the following Rust crates. Each is listed with its licence',
  'and the licence files its own package carries.',
  '',
]
for (const pkg of metadata.packages
  .filter((p) => linked.has(p.id) && p.source !== null)
  .sort((a, b) => a.name.localeCompare(b.name))) {
  notices.push('='.repeat(78), `${pkg.name} ${pkg.version} - ${pkg.license ?? 'see its files'}`)
  if (pkg.repository) notices.push(pkg.repository)
  const home = path.dirname(pkg.manifest_path)
  for (const file of readdirSync(home).sort()) {
    if (!/^(licen[cs]e|copying|notice|unlicense|patents)/i.test(file)) continue
    try {
      notices.push('', `--- ${file} ---`, readFileSync(path.join(home, file), 'utf8').trimEnd())
    } catch {
      // A directory of licences: its name is enough beside the SPDX line above.
    }
  }
  notices.push('')
}
writeFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n'))
