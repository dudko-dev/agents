// `package:lambda`: the functions' node_modules, next to the bundles in dist/lambda - what the
// owner zips (README "Deploying"). Run after `build` (`pnpm nx build swarm-aws`).
//
// Every package in it is the version pnpm-lock.yaml names, its own dependencies included: it is a
// `pnpm deploy --prod` of this project from the workspace lockfile (as the Dockerfile's), with the
// core and swarm-shared as built from THIS tree - never an `npm install`, which resolves every
// range again on the day of the deploy and would take whatever was published since. A flat
// (hoisted) node_modules: no symlinks for a zip to follow or drop.
//
// It reads the package store (and, for what the store lacks, the registry pnpm is configured
// with); it never touches AWS.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(root, '..', '..')
const out = join(root, 'dist', 'lambda')
if (!existsSync(join(out, 'worker.mjs')) || !existsSync(join(out, 'package.json'))) {
  console.error('dist/lambda is not built: run `pnpm nx build swarm-aws` first')
  process.exit(1)
}
const manifest = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8'))

const tmp = mkdtempSync(join(tmpdir(), 'swarm-aws-lambda-'))
const target = join(tmp, 'app')
try {
  const done = spawnSync(
    'pnpm',
    [
      '--filter',
      'swarm-aws',
      'deploy',
      '--prod',
      '--frozen-lockfile',
      '--config.inject-workspace-packages=true',
      '--config.node-linker=hoisted',
      target,
    ],
    { cwd: repo, stdio: 'inherit' },
  )
  if (done.status !== 0) {
    throw new Error(`pnpm deploy failed (${done.status ?? done.signal})`)
  }
  rmSync(join(out, 'node_modules'), { recursive: true, force: true })
  renameSync(join(target, 'node_modules'), join(out, 'node_modules'))
  // What the bundles import is there, at the version the manifest names.
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    const file = join(out, 'node_modules', ...name.split('/'), 'package.json')
    const found = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : undefined
    if (found !== version) {
      throw new Error(
        `dist/lambda/node_modules has ${name}@${found}, the manifest names ${version}`,
      )
    }
  }
  console.log(`dist/lambda/node_modules: ${Object.keys(manifest.dependencies).length} pinned`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
