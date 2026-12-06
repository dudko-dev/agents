// Weekly dependency update for the workspace. Run from the repo root:
//
//   node .github/scripts/autoupdate.mjs            update, bump, write changelogs
//   node .github/scripts/autoupdate.mjs --dry-run  the same, but print what would be bumped
//
// 1. `pnpm update -r --latest` for everything except IGNORE (updates known to break the build) and
//    the `npm:` aliases (`compatAliases`: each one pins an OLD major on purpose).
// 2. A published package gets a patch bump and a CHANGELOG entry only when its own `dependencies`
//    changed: that is what its users install. A dev-only or lockfile-only change ships nothing
//    new, so it is committed without a release.
// Prints GitHub Actions outputs: updated=true|false, bumped=<comma list>, title=<PR title part>.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

// - onnxruntime-web: the app's copy must be the very build transformers.js names (apps/app/CLAUDE.md).
// - @types/vscode: never above the extension's `engines.vscode` (vsce refuses to package).
// (The `npm:` aliases are never updated either - see `compatAliases`.)
const IGNORE = ['typescript', '@types/node', 'onnxruntime-web', '@types/vscode']
const DRY = process.argv.includes('--dry-run')
const root = new URL('../../', import.meta.url)

const manifests = () =>
  ['packages', 'apps'].flatMap((group) =>
    readdirSync(new URL(`${group}/`, root), { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(new URL(`${group}/${e.name}/package.json`, root)))
      .map((e) => `${group}/${e.name}`),
  )

/**
 * The names of a manifest's `npm:` aliases (`"angular-core-17": "npm:@angular/core@^17.3.12"`,
 * `"svelte4": "npm:svelte@^4.2.20"`). Each exists to test a package on an OLD major - the floor of
 * its peer range - next to the newest one under the real name. `pnpm update --latest` rewrites an
 * alias to the target's newest major (it turned `svelte4` into Svelte 5, and `angular-core-17`
 * into Angular 22 in #275), and the "tested on the old major" check then silently tests the new
 * one. So no alias is ever updated here; moving one is a deliberate, hand-made change.
 */
export const compatAliases = (manifest) =>
  [
    ...new Set(
      ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap(
        (field) =>
          Object.entries(manifest[field] ?? {})
            .filter(([, spec]) => typeof spec === 'string' && spec.startsWith('npm:'))
            .map(([name]) => name),
      ),
    ),
  ].sort()

const read = (dir) => JSON.parse(readFileSync(new URL(`${dir}/package.json`, root), 'utf8'))

/** Names whose range differs between two dependency maps (added, removed or changed). */
export const changedDeps = (before = {}, after = {}) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .sort()

/** 0.0.9 -> 0.0.10. Only plain x.y.z versions: anything else is a release someone is steering. */
export const bumpPatch = (version) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!m) throw new Error(`cannot bump a non-plain version: ${version}`)
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`
}

/** The entry the old per-repository autoupdater wrote, so the changelogs read as one history. */
export const changelogEntry = (version, date, names) =>
  `# ${version} / ${date}\n\n### :tada: Enhancements\n- Updated dependencies: ${names.join(', ')}\n\n`

const main = () => {
  const dirs = manifests()
  const before = Object.fromEntries(dirs.map((d) => [d, read(d)]))

  const skip = [...new Set([...IGNORE, ...dirs.flatMap((d) => compatAliases(before[d]))])]
  execFileSync('pnpm', ['update', '-r', '--latest', ...skip.map((name) => `!${name}`)], {
    cwd: root,
    // pnpm's report goes to stderr: this script's stdout is the step's outputs (GITHUB_OUTPUT), and
    // a line of the report there ("Scope: all 6 workspace projects") fails the step.
    stdio: ['ignore', 2, 'inherit'],
  })

  const today = new Date().toISOString().slice(0, 10)
  const bumped = []
  let anyManifestChanged = false
  for (const dir of dirs) {
    const was = before[dir]
    const now = read(dir)
    if (JSON.stringify(was) !== JSON.stringify(now)) anyManifestChanged = true
    if (now.private || !dir.startsWith('packages/')) continue
    const names = changedDeps(was.dependencies, now.dependencies)
    if (!names.length) continue
    const version = bumpPatch(now.version)
    bumped.push(`${now.name}@${version}`)
    if (DRY) continue
    const file = new URL(`${dir}/package.json`, root)
    // Replace the first "version" line only, keeping the file's formatting byte for byte.
    const text = readFileSync(file, 'utf8')
    const next = text.replace(/^(\s*"version":\s*)"[^"]+"/m, `$1"${version}"`)
    if (next === text) throw new Error(`no version line in ${dir}/package.json`)
    writeFileSync(file, next)
    const log = new URL(`${dir}/CHANGELOG.md`, root)
    const old = existsSync(log) ? readFileSync(log, 'utf8') : ''
    writeFileSync(log, changelogEntry(version, today, names) + old)
  }

  const lockChanged =
    execFileSync('git', ['status', '--porcelain', 'pnpm-lock.yaml'], { cwd: root, encoding: 'utf8' })
      .trim().length > 0
  console.log(`updated=${anyManifestChanged || lockChanged}`)
  console.log(`bumped=${bumped.join(',')}`)
  console.log(`title=${bumped.length ? bumped.map((b) => b.replace('@dudko.dev/', '')).join(', ') : 'dev dependencies'}`)
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) main()
