// Which packages have a version that is not on npm yet. Prints GitHub Actions outputs:
//   matrix=[{dir,name,version,tag}]  any=true|false  agent=true|false
// Run with --human for a readable list. The order is the publish order: the browser core before
// the UI logic that peers on it, before the React bindings that depend on both, before the web
// component that bundles them.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withPublishedDeps } from './release-deps.mjs'
import { sourceCurrent } from './release-source.mjs'

const DIRS = [
  'agent',
  'agent-web',
  'agent-web-ui',
  'agent-web-vue',
  'agent-web-angular',
  'agent-web-svelte',
  'agent-web-react',
  'agent-web-element',
]

const isPublished = (name, version) => {
  try {
    const out = execFileSync('npm', ['view', `${name}@${version}`, 'version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out.trim() === version
  } catch (err) {
    // E404 = this version (or the package) is not on npm. Anything else - the registry is down,
    // the network failed - must NOT be read as "not published": stop instead of guessing.
    const text = `${err.stdout ?? ''}${err.stderr ?? ''}`
    if (/E404|404 Not Found|is not in this registry/.test(text)) return false
    throw new Error(`npm view ${name}@${version} failed: ${text.trim() || err.message}`)
  }
}

const packages = DIRS.map((dir) => {
  const pkg = JSON.parse(
    readFileSync(new URL(`../../packages/${dir}/package.json`, import.meta.url)),
  )
  if (pkg.private) throw new Error(`packages/${dir} is private`)
  return { dir, name: pkg.name, version: pkg.version, tag: `${dir}-v${pkg.version}` }
})
const unpublished = packages.filter((p) => !isPublished(p.name, p.version))

// Every package of the workspace, published or not: a dependant is held back until the workspace
// packages it pins at run time are on npm, as the code it is built against (`release-deps.mjs`
// says why).
const workspace = new Map()
const dirOf = new Map()
for (const entry of readdirSync(new URL('../../packages/', import.meta.url), {
  withFileTypes: true,
})) {
  if (!entry.isDirectory()) continue
  try {
    const pkg = JSON.parse(
      readFileSync(new URL(`../../packages/${entry.name}/package.json`, import.meta.url)),
    )
    workspace.set(pkg.name, pkg)
    dirOf.set(pkg.name, entry.name)
  } catch {
    // A directory without a manifest is not a package.
  }
}
const root = fileURLToPath(new URL('../../', import.meta.url))
const isCurrent = (name, version) => sourceCurrent({ cwd: root, dir: dirOf.get(name), version })
const { publish: todo, held } = withPublishedDeps(unpublished, workspace, isPublished, isCurrent)
for (const { pkg, missing, stale } of held) {
  // A warning, not a failure: what can go, goes; this one goes in a later release run. On
  // stderr: stdout is the step's `$GITHUB_OUTPUT`.
  const why = [
    missing.length ? `it depends on ${missing.join(', ')}, which is not on npm - publish that first` : '',
    stale.length ? `it depends on ${stale.join(', ')}` : '',
  ].filter(Boolean)
  const text = `not publishing ${pkg.name}@${pkg.version} yet: ${why.join('; ')}. Then run the release again.`
  console.error(process.argv.includes('--human') ? `HELD     ${text}` : `::warning::${text}`)
}

if (process.argv.includes('--human')) {
  for (const p of packages) {
    if (held.some((h) => h.pkg === p)) continue
    console.log(`${todo.includes(p) ? 'PUBLISH' : 'on npm '}  ${p.name}@${p.version}  (${p.tag})`)
  }
} else {
  console.log(`matrix=${JSON.stringify(todo)}`)
  console.log(`any=${todo.length > 0}`)
  console.log(`agent=${todo.some((p) => p.dir === 'agent')}`)
}
