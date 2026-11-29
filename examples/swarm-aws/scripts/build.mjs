// `build`: the Lambda functions' source, in dist/lambda - what the owner zips and Terraform
// uploads (deploy/terraform: `lambda_package`). Lambda runs a package as it is given: there is no
// workspace there, and a pnpm link (`workspace:*`) means nothing, so:
//
//   - src/lambda-worker.ts and src/lambda-gateway.ts are bundled (worker.mjs, gateway.mjs) with
//     everything that is NOT on npm: this example's own code and `swarm-shared` (private, never
//     published);
//   - everything that is on npm stays an import, and is listed in dist/lambda/package.json at the
//     EXACT version this workspace resolved (scripts/lambda-manifest.mjs): the core at the version
//     of packages/agent, the AI SDK providers, the AWS SDK clients - no range. Their node_modules
//     is made by `package:lambda` (scripts/package-lambda.mjs: a `pnpm deploy --prod` from the
//     workspace lockfile, the core built from this tree), then zipped (README "Deploying").
//
// Why not one file with everything in it: the core loads files of its own at run time (its
// worker-thread subagents, its `run_js` sandbox) - they must be where it expects them, in
// node_modules.
//
// The container image needs no bundle: it runs src/ as it is (Dockerfile). Offline: nothing here
// touches the network.
import { build } from 'esbuild'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUNDLED, lambdaManifest } from './lambda-manifest.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist', 'lambda')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const external = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter(
  (name) => !BUNDLED.has(name),
)

rmSync(join(root, 'dist'), { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const result = await build({
  // The handlers Terraform names: `worker.handler`, `gateway.handler`.
  entryPoints: {
    worker: join(root, 'src', 'lambda-worker.ts'),
    gateway: join(root, 'src', 'lambda-gateway.ts'),
  },
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  chunkNames: 'chunk-[hash]',
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Subpaths too (`@dudko.dev/agent/pipeline-engine`).
  external: external.flatMap((name) => [name, `${name}/*`]),
  metafile: true,
  logLevel: 'warning',
  legalComments: 'none',
})

const used = new Set()
for (const output of Object.values(result.metafile.outputs)) {
  for (const i of output.imports ?? []) {
    if (!i.external || i.path.startsWith('node:')) continue
    const parts = i.path.split('/')
    used.add(i.path.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0])
  }
}
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(lambdaManifest(root, [...used]), null, 2)}\n`,
)
const sizeOf = (file) => (readFileSync(join(out, file)).byteLength / 1024).toFixed(0)
console.log(
  `dist/lambda: worker.mjs ${sizeOf('worker.mjs')} kB, gateway.mjs ${sizeOf('gateway.mjs')} kB, ${used.size} imports`,
)
