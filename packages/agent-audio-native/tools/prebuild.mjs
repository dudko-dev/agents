// Builds the addon for this machine (or for `--target <rust triple>`) and puts it where the VS Code
// extension's build looks: `prebuilds/<node platform>-<node arch>/audio.node`. `--built`: it is
// compiled already (tools/prebuild-linux.sh), take it from the target folder.
//
// The binary must load on every system the extension says it runs on, so what it asks of the
// system is checked: no glibc above GLIBC_MAX on Linux, no Visual C++ runtime on Windows.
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

const built = process.argv.includes('--built')
if (!built)
  execFileSync(
    'cargo',
    ['build', '--release', '--locked', ...(triple ? ['--target', triple] : [])],
    { cwd: root, stdio: 'inherit' },
  )
const file =
  platform === 'win32'
    ? 'dudko_agent_audio.dll'
    : platform === 'darwin'
      ? 'libdudko_agent_audio.dylib'
      : 'libdudko_agent_audio.so'
const target = path.resolve(root, process.env.CARGO_TARGET_DIR ?? 'target')
const from = path.join(target, ...(triple ? [triple] : []), 'release', file)
const bytes = readFileSync(from).toString('latin1')
if (platform === 'linux') {
  // The system VS Code itself asks for.
  const GLIBC_MAX = [2, 28]
  const above = [...new Set(bytes.match(/GLIBC_\d+\.\d+/g) ?? [])].filter((name) => {
    const [major, minor] = name.slice('GLIBC_'.length).split('.').map(Number)
    return major > GLIBC_MAX[0] || (major === GLIBC_MAX[0] && minor > GLIBC_MAX[1])
  })
  const message = `needs ${above.join(', ')}: it would not load on a system with glibc ${GLIBC_MAX.join('.')}`
  if (above.length && built) throw new Error(`${from} ${message}`)
  if (above.length) console.warn(`For this machine only: ${message} (see tools/prebuild-linux.sh)`)
}
if (platform === 'win32' && /vcruntime\d+\.dll/i.test(bytes))
  throw new Error(`${from} needs the Visual C++ runtime, which not every Windows has`)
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
