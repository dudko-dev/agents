// What is deployed, checked as text (nothing here talks to Google Cloud): the rules deny every
// client, Terraform and firestore.indexes.json name the same indexes for the collections the code
// writes, no manifest carries a secret's value, the worker is never public, the workflow holds no
// Google credentials, and the Firebase Functions bundle names nothing that is not on npm - each
// thing it names at one exact version, with a lockfile of everything under it.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  EXACT_VERSION,
  functionsLockfile,
  functionsManifest,
  parseLockfile,
  pinned,
  REGISTRY,
  resolvedVersion,
  tarballOf,
  type IFunctionsLockfile,
  type ILockEntry,
} from '../scripts/functions-manifest.mjs'

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TF = 'deploy/terraform'
const terraform = readdirSync(new URL(`../${TF}`, import.meta.url))
  .filter((f) => f.endsWith('.tf'))
  .map((f) => read(`${TF}/${f}`))
  .join('\n')
const withoutComments = (text: string): string =>
  text
    .split('\n')
    .filter((l) => !/^\s*(#|\/\/)/.test(l))
    .join('\n')

test('the security rules deny every client everything', () => {
  const rules = withoutComments(read('deploy/firestore.rules'))
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/)
  assert.equal(rules.match(/\ballow\b/g)?.length, 1, 'one rule, and it refuses')
  assert.doesNotMatch(rules, /if true|request\.auth/)
  // Terraform releases that file for the swarm's database.
  assert.match(terraform, /content = file\("\$\{path\.module\}\/\.\.\/firestore\.rules"\)/)
  assert.match(
    terraform,
    /name\s+= "cloud\.firestore\/\$\{google_firestore_database\.swarm\.name\}"/,
  )
})

interface IIndexes {
  indexes: {
    collectionGroup: string
    queryScope: string
    fields: { fieldPath: string; order: string }[]
  }[]
  fieldOverrides: {
    collectionGroup: string
    fieldPath: string
    ttl?: boolean
    indexes: unknown[]
  }[]
}

test('Terraform and firestore.indexes.json name the same indexes, for collections the code writes', () => {
  const json = JSON.parse(read('deploy/firestore.indexes.json')) as IIndexes
  // The one composite index.
  assert.deepEqual(json.indexes, [
    {
      collectionGroup: 'parked',
      queryScope: 'COLLECTION',
      fields: [
        { fieldPath: 'answeredBy', order: 'ASCENDING' },
        { fieldPath: 'ord', order: 'ASCENDING' },
      ],
    },
  ])
  const index = /resource "google_firestore_index" "parked_calls" \{[\s\S]*?\n\}/.exec(
    terraform,
  )![0]
  assert.match(index, /collection\s+= "parked"/)
  assert.deepEqual(
    [...index.matchAll(/field_path = "(\w+)"\s+order\s+= "(\w+)"/g)].map((m) => [m[1], m[2]]),
    [
      ['answeredBy', 'ASCENDING'],
      ['ord', 'ASCENDING'],
    ],
  )
  // The store asks for exactly that order.
  assert.match(read('src/store.ts'), /\.where\('answeredBy', '==', by\)\.orderBy\('ord'\)/)

  const pairs = (block: string): string[] =>
    [...block.matchAll(/\{ collection = "([^"]+)", field = "(\w+)" \}/g)]
      .map((m) => `${m[1]}.${m[2]}`)
      .sort()
  const unindexed = pairs(/unindexed_fields = \{[\s\S]*?\n  \}/.exec(terraform)![0])
  const ttl = pairs(/ttl_fields = \{[\s\S]*?\n  \}/.exec(terraform)![0])
  assert.deepEqual(
    json.fieldOverrides
      .filter((o) => !o.ttl)
      .map((o) => {
        assert.deepEqual(o.indexes, [], `${o.collectionGroup}.${o.fieldPath}: no index`)
        return `${o.collectionGroup}.${o.fieldPath}`
      })
      .sort(),
    unindexed,
  )
  assert.deepEqual(
    json.fieldOverrides
      .filter((o) => o.ttl)
      .map((o) => `${o.collectionGroup}.${o.fieldPath}`)
      .sort(),
    // The default prefix.
    ttl.map((t) => t.replace('${var.firestore_prefix}', 'swarm')).sort(),
  )
  // Each names a collection the code has, and a field it writes there.
  const paths = read('src/firestore.ts')
  for (const name of [...unindexed, ...ttl]) {
    const dot = name.lastIndexOf('.')
    const [collection, field] = [name.slice(0, dot), name.slice(dot + 1)]
    const known = collection.includes('limiter') ? '_limiter`' : `'${collection}'`
    assert.ok(paths.includes(known), `src/firestore.ts has the collection ${collection}`)
    const sources = ['src/firestore.ts', 'src/store.ts', 'src/session.ts', 'src/limiter.ts']
      .map(read)
      .join('\n')
    assert.match(sources, new RegExp(`\\b${field}\\b`), `${name} is written`)
  }
  // No TTL on the sessions themselves: a TTL deletes one document, never what is under it.
  assert.ok(!ttl.some((t) => t.includes('sessions')))
})

test('no deployment file carries a secret: references only', () => {
  for (const file of [
    'deploy/cloudrun/gateway.service.yaml',
    'deploy/cloudrun/worker.service.yaml',
  ]) {
    const yaml = withoutComments(read(file))
    for (const name of ['GATEWAY_TOKENS', 'AGENT_API_KEY', 'WORKER_LOCAL_SECRET']) {
      assert.doesNotMatch(
        yaml,
        new RegExp(`name: ${name}\\s+value:`),
        `${file}: ${name} has no value`,
      )
    }
    assert.doesNotMatch(
      yaml,
      /SWARM_LOCAL|local-secret|FIRESTORE_EMULATOR_HOST|CLOUD_TASKS_ENDPOINT/,
      file,
    )
    assert.match(yaml, /WORKER_AUTH\s+value: oidc/)
    assert.match(yaml, /secretKeyRef:\s+name: swarm-[a-z-]+\s+key: latest/)
    assert.match(yaml, /@sha256:IMAGE_DIGEST/, 'the image by digest')
  }
  // Terraform makes the secrets and never a version of one (a value would be in its state).
  assert.doesNotMatch(terraform, /google_secret_manager_secret_version"|secret_data/)
  const tf = withoutComments(terraform)
  assert.doesNotMatch(tf, /SWARM_LOCAL|local-secret|WORKER_LOCAL_SECRET|CLOUD_TASKS_ENDPOINT/)
  assert.match(tf, /WORKER_AUTH\s+= "oidc"/)
  for (const file of ['deploy/terraform/terraform.tfvars.example', '.env.example']) {
    assert.doesNotMatch(read(file), /sk-[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{20,}/, file)
  }
  assert.match(read('.env.example'), /^AGENT_API_KEY=$/m)
})

test('the worker is never public: internal ingress, one invoker, no allUsers; the gateway is the only public service', () => {
  const worker = withoutComments(read('deploy/cloudrun/worker.service.yaml'))
  assert.match(worker, /run\.googleapis\.com\/ingress: internal/)
  assert.doesNotMatch(worker, /allUsers|allow-unauthenticated/)
  const invoker =
    /resource "google_cloud_run_v2_service_iam_member" "worker_invoker" \{[\s\S]*?\n\}/.exec(
      terraform,
    )![0]
  assert.match(invoker, /role\s+= "roles\/run\.invoker"/)
  assert.match(invoker, /member\s+= google_service_account\.tasks\.member/)
  // The only allUsers in the whole configuration is the gateway's, behind its switch.
  const everyone = [...withoutComments(terraform).matchAll(/"allUsers"/g)]
  assert.equal(everyone.length, 1)
  const gatewayPublic =
    /resource "google_cloud_run_v2_service_iam_member" "gateway_public" \{[\s\S]*?\n\}/.exec(
      terraform,
    )![0]
  assert.match(gatewayPublic, /"allUsers"/)
  assert.match(gatewayPublic, /var\.gateway_public/)
  assert.match(terraform, /ingress\s+= var\.worker_ingress/)
  assert.match(terraform, /default\s+= "INGRESS_TRAFFIC_INTERNAL_ONLY"/)
  // The tasks' identity can do one thing.
  const tasksRoles = [
    ...withoutComments(terraform).matchAll(/member\s+= google_service_account\.tasks\.member/g),
  ]
  assert.equal(tasksRoles.length, 1, 'roles/run.invoker on the worker, and nothing else')
  // The sweep is signed like a task.
  const sweep = /resource "google_cloud_scheduler_job" "sweep" \{[\s\S]*?\n\}/.exec(terraform)![0]
  assert.match(sweep, /uri\s+= "\$\{local\.worker_url\}\/tasks\/sweep"/)
  assert.match(
    sweep,
    /oidc_token \{\s+service_account_email = google_service_account\.tasks\.email\s+audience\s+= local\.worker_url/,
  )
})

// A worker instance takes more requests than it runs attempts: the control queue's tasks and the
// sweep come to the same service, and must not wait behind attempts that hold every slot.
test('the worker takes more requests than it runs attempts: room for control tasks and the sweep', () => {
  const HEADROOM = 10
  const manifest = read('deploy/cloudrun/worker.service.yaml')
  const slots = Number(/containerConcurrency: (\d+)/.exec(manifest)![1])
  const turns = Number(/name: WORKER_MAX_CONCURRENT_TURNS\s+value: '(\d+)'/.exec(manifest)![1])
  assert.ok(slots >= turns + HEADROOM, `the manifest: ${slots} slots for ${turns} attempts`)
  const run = withoutComments(terraform)
  assert.match(
    run,
    /max_instance_request_concurrency = var\.worker_scaling\.concurrency \+ local\.worker_control_headroom/,
  )
  assert.match(run, /WORKER_MAX_CONCURRENT_TURNS = tostring\(var\.worker_scaling\.concurrency\)/)
  assert.ok(Number(/worker_control_headroom = (\d+)/.exec(run)![1]) >= HEADROOM)
  // The turns queue hands out no more attempts than the instances run.
  assert.match(
    run,
    /max_concurrent_dispatches = var\.worker_scaling\.max_instances \* var\.worker_scaling\.concurrency/,
  )
  const fn = /export const worker = onRequest\(\s*\{[\s\S]*?\n {2}\}/.exec(
    withoutComments(read('src/functions.ts')),
  )![0]
  const defaultTurns = Number(
    /'WORKER_MAX_CONCURRENT_TURNS', (\d+)/.exec(read('src/config.ts'))![1],
  )
  assert.ok(Number(/concurrency: (\d+)/.exec(fn)![1]) >= defaultTurns + HEADROOM)
})

test('every variable a manifest sets is one the configuration reads', () => {
  const sources = readdirSync(new URL('../src', import.meta.url))
    .map((f) => read(`src/${f}`))
    .join('\n')
  const known = new Set([...sources.matchAll(/'([A-Z][A-Z0-9_]{2,})'/g)].map((m) => m[1]!))
  for (const file of [
    'deploy/cloudrun/gateway.service.yaml',
    'deploy/cloudrun/worker.service.yaml',
  ]) {
    for (const m of read(file).matchAll(/- name: ([A-Z][A-Z0-9_]+)/g)) {
      assert.ok(known.has(m[1]!), `${file}: ${m[1]} is read by src/`)
    }
  }
  const platform = /platform_env = \{[\s\S]*?\n  \}/.exec(terraform)![0]
  for (const m of platform.matchAll(/^\s+([A-Z][A-Z0-9_]+)\s+=/gm)) {
    assert.ok(known.has(m[1]!), `terraform: ${m[1]} is read by src/`)
  }
  for (const m of read('.env.example').matchAll(/^([A-Z][A-Z0-9_]+)=/gm)) {
    assert.ok(known.has(m[1]!), `.env.example: ${m[1]} is read by src/`)
  }
})

test('the workflow runs locally only: no Google credentials, read-only token', () => {
  const workflow = read('../../.github/workflows/swarm-gcp.yml')
  const code = withoutComments(workflow)
  assert.match(code, /permissions:\s+contents: read/)
  assert.doesNotMatch(
    code,
    /id-token|google-github-actions|workload_identity|credentials_json|\$\{\{\s*secrets\./,
  )
  assert.doesNotMatch(code, /gcloud |firebase deploy|terraform (apply|plan)/)
  assert.match(code, /REQUIRE_FIRESTORE_EMULATOR: '1'/)
  assert.match(code, /terraform init -backend=false/)
  // The emulator's pin is the one the workflow caches by.
  assert.match(read('scripts/emulator.mjs'), /sha256: '[0-9a-f]{64}'/)
})

test('the image: distroless, uid 1000, an allowlisted build context that holds no secret file', () => {
  const dockerfile = read('Dockerfile')
  assert.match(dockerfile, /^ARG RUNTIME_IMAGE=gcr\.io\/distroless\//m)
  assert.match(dockerfile, /^USER 1000:1000$/m)
  assert.doesNotMatch(withoutComments(dockerfile), /^ENV .*(KEY|TOKEN|SECRET)/m)
  const ignore = read('Dockerfile.dockerignore')
  assert.match(ignore, /^\*\*$/m, 'everything is left out, then what the image needs is let in')
  for (const line of ['**/node_modules', '**/.env', '**/.env.*']) assert.ok(ignore.includes(line))
  assert.doesNotMatch(ignore, /^!.*(deploy|tfstate|\.env)/m)
  for (const m of dockerfile.matchAll(/^COPY ((?:packages|examples)\/\S+) /gm)) {
    const source = m[1]!
    assert.ok(
      ignore.split('\n').some((l) => l.startsWith(`!${source}`)),
      `the build context lets ${source} in`,
    )
  }
})

test('firebase.json: the functions bundle, the rules and the indexes of the swarm database', () => {
  const firebase = JSON.parse(read('firebase.json')) as {
    functions: { source: string; runtime: string }[]
    firestore: { database: string; rules: string; indexes: string }[]
  }
  assert.equal(firebase.functions[0]?.source, 'dist/functions')
  assert.deepEqual(firebase.firestore, [
    {
      database: 'swarm',
      rules: 'deploy/firestore.rules',
      indexes: 'deploy/firestore.indexes.json',
    },
  ])
  for (const f of [firebase.firestore[0]!.rules, firebase.firestore[0]!.indexes]) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f)
  }
  // The functions: the gateway public (its bearer token is its lock), the worker private.
  const source = read('src/functions.ts')
  assert.match(source, /export const gateway = onRequest\([\s\S]*?invoker: 'public'/)
  assert.match(source, /export const worker = onRequest\([\s\S]*?invoker: 'private'/)
})

test(
  'the functions bundle (build): this example and swarm-shared inside, everything on npm outside',
  {
    skip: existsSync(new URL('../dist/functions/index.js', import.meta.url))
      ? false
      : 'not built: `pnpm nx build swarm-gcp`',
  },
  () => {
    const bundle = read('dist/functions/index.js')
    const pkg = JSON.parse(read('dist/functions/package.json')) as {
      main: string
      type: string
      dependencies: Record<string, string>
    }
    assert.equal(pkg.main, 'index.js')
    assert.equal(pkg.type, 'module')
    const imported = new Set(
      [...bundle.matchAll(/from\s*"([^"]+)"/g)]
        .map((m) => m[1]!)
        .filter((s) => !s.startsWith('node:') && !s.startsWith('.')),
    )
    assert.ok(!imported.has('swarm-shared') && !imported.has('swarm-shared/workflow'), 'bundled')
    for (const spec of imported) {
      const name = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0]!
      assert.ok(pkg.dependencies[name], `${name} is a dependency of the functions`)
    }
    for (const [name, version] of Object.entries(pkg.dependencies)) {
      assert.doesNotMatch(version, /^workspace:/, name)
      assert.match(version, EXACT_VERSION, `${name}: an exact version, never a range`)
    }
    assert.ok(pkg.dependencies['firebase-functions'] && pkg.dependencies['firebase-admin'])
    // What build.mjs wrote is what the manifest makes, with the lockfile next to it.
    assert.deepEqual(
      pkg.dependencies,
      functionsManifest(ROOT, Object.keys(pkg.dependencies)).dependencies,
    )
    const lock = JSON.parse(read('dist/functions/package-lock.json')) as IFunctionsLockfile
    assert.deepEqual(
      lock,
      functionsLockfile(ROOT, functionsManifest(ROOT, Object.keys(pkg.dependencies))),
    )
    assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, 'npm ci: in sync')
    assert.match(
      bundle,
      /export \{[^}]*\bgateway\b[^}]*\bworker\b[^}]*\}|export \{[^}]*\bworker\b[^}]*\bgateway\b[^}]*\}/,
    )
    // Nothing of the tests or the local stand-ins.
    assert.doesNotMatch(bundle, /tasks-fake|startTasksFake/)
  },
)

// Review H1: a manifest with ranges would take, on the day of a deploy, whatever was published
// since - of the core too - and so would an install without a lockfile. The functions' package
// names exact versions (the ones pnpm-lock.yaml resolved), and its package-lock.json - which
// Google's build installs with `npm ci` - pins everything under them.
test('the functions are pinned: exact versions from the lockfile, the core at packages/agent, nothing else accepted', () => {
  const manifest = functionsManifest(ROOT)
  const agent = JSON.parse(read('../../packages/agent/package.json')) as { version: string }
  const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> }
  assert.deepEqual(
    Object.keys(manifest.dependencies),
    [
      ...Object.keys(pkg.dependencies).filter((n) => n !== 'swarm-shared'),
      'firebase-admin',
      'firebase-functions',
    ].sort(),
  )
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    assert.match(version, EXACT_VERSION, `${name}: ${version}`)
    assert.doesNotMatch(version, /[\^~*xX<>= |]/, `${name}: no range`)
    if (name !== '@dudko.dev/agent') assert.equal(version, resolvedVersion(ROOT, name), name)
  }
  assert.equal(manifest.dependencies['@dudko.dev/agent'], agent.version)
  // The workspace lockfile names these very versions for this project.
  const lock = parseLockfile(read('../../pnpm-lock.yaml'))
  const importer = lock.importers['examples/swarm-gcp']
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    if (name === '@dudko.dev/agent') continue
    const ref = (importer.dependencies[name] ?? importer.devDependencies[name]).version as string
    assert.equal(ref.replace(/\(.*$/, ''), version, name)
  }
  // Anything that is not one exact version is refused when the manifest is made.
  for (const bad of ['^4.6.7', '~4.6.7', '4.x', '*', 'latest', '>=4', 'workspace:*', '4.6', '']) {
    assert.throws(() => pinned({ zod: bad }), /cannot name zod/, bad)
  }
  assert.deepEqual(pinned({ zod: '4.6.7', a: '1.0.0-rc.1' }), { zod: '4.6.7', a: '1.0.0-rc.1' })
})

test("the functions' package-lock.json: every package at the version pnpm-lock.yaml resolved, with its integrity, every dependency found where npm looks", () => {
  const manifest = functionsManifest(ROOT)
  const lock = functionsLockfile(ROOT, manifest)
  assert.equal(lock.lockfileVersion, 3)
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies)
  const pnpmLock = parseLockfile(read('../../pnpm-lock.yaml'))
  const entries = Object.entries(lock.packages).filter(([location]) => location !== '') as [
    string,
    ILockEntry,
  ][]
  assert.ok(entries.length > 50, `${entries.length} packages`)
  const parentOf = (location: string): string => {
    const i = location.lastIndexOf('/node_modules/')
    return i < 0 ? '' : location.slice(0, i)
  }
  const nameOf = (location: string): string =>
    location.slice(location.lastIndexOf('node_modules/') + 13)
  // Node's lookup: the package's own node_modules, then each parent's.
  const lookup = (from: string, name: string) => {
    for (let dir = from; ; dir = parentOf(dir)) {
      const at = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`
      if (lock.packages[at]) return lock.packages[at] as ILockEntry
      if (dir === '') return undefined
    }
  }
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    assert.equal(lock.packages[`node_modules/${name}`]?.version, version, name)
  }
  // Exactly the packages pnpm-lock.yaml's graph reaches from them - none left out, none added.
  const reached = new Set<string>()
  const importer = pnpmLock.importers['examples/swarm-gcp']
  const core = pnpmLock.importers['packages/agent']
  const walk = (name: string, ref: string): void => {
    const id = `${name}@${ref}`
    if (reached.has(id)) return
    reached.add(id)
    const snapshot = pnpmLock.snapshots[id] ?? {}
    for (const [dep, r] of Object.entries({
      ...snapshot.dependencies,
      ...snapshot.optionalDependencies,
    })) {
      walk(dep, r as string)
    }
  }
  for (const name of Object.keys(manifest.dependencies)) {
    if (name === '@dudko.dev/agent') {
      for (const [dep, r] of Object.entries(core.dependencies)) {
        walk(dep, (r as { version: string }).version)
      }
      continue
    }
    walk(name, (importer.dependencies[name] ?? importer.devDependencies[name]).version)
  }
  const want = new Set([...reached].map((id) => id.replace(/\(.*$/, '')))
  want.add(`@dudko.dev/agent@${manifest.dependencies['@dudko.dev/agent']}`)
  const have = new Set(entries.map(([location, e]) => `${nameOf(location)}@${e.version}`))
  assert.deepEqual([...have].sort(), [...want].sort())
  for (const [location, entry] of entries) {
    const name = nameOf(location)
    assert.match(entry.version, EXACT_VERSION, location)
    assert.equal(entry.resolved, tarballOf(name, entry.version), location)
    assert.ok(entry.resolved!.startsWith(`${REGISTRY}/`), location)
    if (name === '@dudko.dev/agent') {
      // Not published when this tree is built: its version is exact, its tarball unknown.
      assert.equal(entry.integrity, undefined)
    } else {
      // The very package pnpm installed here.
      const known = pnpmLock.packages[`${name}@${entry.version}`]
      assert.ok(known, `${location}: ${name}@${entry.version} is in pnpm-lock.yaml`)
      assert.equal(entry.integrity, known.resolution.integrity, location)
      assert.match(entry.integrity!, /^sha512-/, location)
      // Its dependencies are the ones pnpm resolved for it (under one of its peer contexts).
      const key = `${name}@${entry.version}`
      const peers = new Set(Object.keys(known.peerDependencies ?? {}))
      const own = JSON.stringify(
        Object.keys({ ...entry.dependencies, ...entry.optionalDependencies }).sort(),
      )
      const variants = Object.entries(pnpmLock.snapshots as Record<string, unknown>)
        .filter(([id]) => id === key || id.startsWith(`${key}(`))
        .map(([, snap]) => (snap ?? {}) as Record<string, Record<string, string> | undefined>)
      assert.ok(
        variants.some(
          (v) =>
            JSON.stringify(
              Object.keys({ ...v.dependencies, ...v.optionalDependencies })
                .filter((n) => !peers.has(n))
                .sort(),
            ) === own,
        ),
        `${location}: its dependencies are pnpm-lock.yaml's`,
      )
    }
    for (const [dep, version] of Object.entries({
      ...entry.dependencies,
      ...entry.optionalDependencies,
    })) {
      assert.equal(lookup(location, dep)?.version, version, `${location} -> ${dep}`)
    }
    for (const [peer] of Object.entries(entry.peerDependencies ?? {})) {
      const found = lookup(parentOf(location), peer)
      if (!entry.peerDependenciesMeta?.[peer]?.optional) assert.ok(found, `${location} -> ${peer}`)
      assert.ok(!lock.packages[`${location}/node_modules/${peer}`], `${location}: a peer under it`)
    }
  }
})

test('pnpm-lock.yaml is read as YAML: quoted keys, flow maps and lists, block lists and block text', () => {
  const lock = parseLockfile(
    [
      "lockfileVersion: '9.0'",
      '',
      'packages:',
      '',
      "  '@a/b@1.0.0':",
      '    resolution: {integrity: sha512-x==, tarball: https://example.com/b.tgz}',
      "    engines: {node: '>=18', npm: \'it\'\'s\'}",
      '    cpu: [x64, arm64]',
      '    deprecated: |-',
      '      Use c instead, or',
      '       d: see https://example.com',
      '    peerDependencies:',
      '      zod: ^3.25.76 || ^4.1.8',
      '',
      '  c@2.0.0: {}',
      '',
      'snapshots:',
      '',
      "  '@a/b@1.0.0(zod@4.6.7)':",
      '    dependencies:',
      '      zod: 4.6.7',
      '    transitivePeerDependencies:',
      '      - supports-color',
    ].join('\n'),
  )
  assert.equal(lock.lockfileVersion, '9.0')
  assert.deepEqual(lock.packages['@a/b@1.0.0'], {
    resolution: { integrity: 'sha512-x==', tarball: 'https://example.com/b.tgz' },
    engines: { node: '>=18', npm: "it's" },
    cpu: ['x64', 'arm64'],
    deprecated: 'Use c instead, or\n d: see https://example.com',
    peerDependencies: { zod: '^3.25.76 || ^4.1.8' },
  })
  assert.deepEqual(lock.packages['c@2.0.0'], {})
  assert.deepEqual(lock.snapshots['@a/b@1.0.0(zod@4.6.7)'], {
    dependencies: { zod: '4.6.7' },
    transitivePeerDependencies: ['supports-color'],
  })
  assert.throws(() => parseLockfile('a:\n  - x\n  b: c'), /pnpm-lock\.yaml/)
})

test('the README tells how the functions are installed: exact versions and npm ci from the lockfile', () => {
  const readme = read('README.md')
  const deploying = readme.slice(readme.indexOf('## Deploying'), readme.indexOf('## Security'))
  assert.match(deploying, /package-lock\.json/)
  assert.match(deploying, /npm ci/)
  assert.match(readme, /\| What it installs \|[^\n]*one exact version[^\n]*npm ci/)
  const build = withoutComments(read('scripts/build.mjs'))
  assert.match(build, /functionsManifest\(root/)
  assert.match(build, /package-lock\.json'\), json\(lock\)\)/)
  assert.doesNotMatch(build, /`\^\$\{/, 'no caret range is made')
})
