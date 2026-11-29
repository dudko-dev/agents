// The functions' package.json (dist/lambda/package.json): what the bundles import from npm, each
// at the EXACT version this workspace resolved - pnpm-lock.yaml's, as installed in this project's
// node_modules - never a range. `@dudko.dev/agent` is the version of packages/agent.
//
// It names the direct dependencies only; their own dependencies are pinned by how the package's
// node_modules is made: `pnpm deploy --prod` from the workspace lockfile (scripts/package-lambda.mjs,
// as the Dockerfile does) - never an `npm install`, which would take the newest version every
// range allows on the day of the deploy. Pure (reads files, writes nothing): build.mjs writes it,
// tests/deploy.test.ts checks it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Bundled into the functions: not on npm.
export const BUNDLED = new Set(['swarm-shared'])

// A version and nothing else: no range, no tag, no workspace link.
export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

// The version of `name` this project resolved (its node_modules: pnpm's link of the locked one).
export const resolvedVersion = (root, name) =>
  readJson(join(root, 'node_modules', ...name.split('/'), 'package.json')).version

// `used`: the packages the bundles import (esbuild's metafile); every production dependency of the
// project is listed too.
export const lambdaManifest = (root, used = []) => {
  const pkg = readJson(join(root, 'package.json'))
  const agent = readJson(join(root, '..', '..', 'packages', 'agent', 'package.json'))
  const names = [...new Set([...used, ...Object.keys(pkg.dependencies)])]
    .filter((name) => !BUNDLED.has(name))
    .sort()
  const dependencies = Object.fromEntries(
    names.map((name) => [
      name,
      name === '@dudko.dev/agent' ? agent.version : resolvedVersion(root, name),
    ]),
  )
  for (const [name, version] of Object.entries(dependencies)) {
    if (typeof version !== 'string' || !EXACT_VERSION.test(version)) {
      throw new Error(`the functions' package.json cannot name ${name}: ${version}`)
    }
  }
  return {
    name: 'swarm-aws-lambda',
    private: true,
    type: 'module',
    engines: { node: '22' },
    dependencies,
  }
}
