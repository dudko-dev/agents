// `build`: the Firebase Functions source, in dist/functions - what `firebase deploy` uploads
// (firebase.json names it). Firebase installs a function's dependencies from npm in its own build,
// where a pnpm workspace link (`workspace:*`) means nothing, so:
//
//   - src/functions.ts is bundled with everything that is NOT on npm: this example's own code
//     and `swarm-shared` (private, never published);
//   - everything that is on npm stays an import, and is listed in dist/functions/package.json at
//     the versions this workspace resolved: `@dudko.dev/agent` at the version of packages/agent
//     (so the functions need that version PUBLISHED - a change to the core that is not released
//     yet is not in a deployed function; the Cloud Run image, built from this tree, has it), the
//     AI SDK providers, the Firestore client, firebase-functions and firebase-admin (which
//     firebase-functions needs installed).
//
// The Cloud Run image needs no bundle: it runs src/ as it is (Dockerfile). Offline: nothing here
// touches the network.
import { build } from 'esbuild'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist', 'functions')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const agent = JSON.parse(
  readFileSync(join(root, '..', '..', 'packages', 'agent', 'package.json'), 'utf8'),
)

// Bundled: not on npm.
const BUNDLED = new Set(['swarm-shared'])
const external = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter(
  (name) => !BUNDLED.has(name),
)

rmSync(join(root, 'dist'), { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const result = await build({
  entryPoints: [join(root, 'src', 'functions.ts')],
  outfile: join(out, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Subpaths too (`firebase-functions/v2/https`, `@dudko.dev/agent/pipeline-engine`).
  external: external.flatMap((name) => [name, `${name}/*`]),
  metafile: true,
  logLevel: 'warning',
  legalComments: 'none',
})

const used = new Set()
for (const input of Object.values(result.metafile.outputs)) {
  for (const i of input.imports ?? []) {
    if (!i.external || i.path.startsWith('node:')) continue
    const parts = i.path.split('/')
    used.add(i.path.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0])
  }
}
const versionOf = (name) =>
  name === '@dudko.dev/agent'
    ? `^${agent.version}`
    : (pkg.dependencies[name] ?? pkg.devDependencies[name])
const dependencies = Object.fromEntries(
  [...new Set([...used, ...Object.keys(pkg.dependencies), 'firebase-admin', 'firebase-functions'])]
    .filter((name) => !BUNDLED.has(name))
    .sort()
    .map((name) => [name, versionOf(name)]),
)
for (const [name, version] of Object.entries(dependencies)) {
  if (typeof version !== 'string' || version.startsWith('workspace:')) {
    throw new Error(`the functions' package.json cannot name ${name}: ${version}`)
  }
}
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'swarm-gcp-functions',
      private: true,
      type: 'module',
      main: 'index.js',
      engines: { node: '22' },
      dependencies,
    },
    null,
    2,
  )}\n`,
)
console.log(
  `dist/functions: index.js ${(readFileSync(join(out, 'index.js')).byteLength / 1024).toFixed(0)} kB, ${Object.keys(dependencies).length} dependencies`,
)
