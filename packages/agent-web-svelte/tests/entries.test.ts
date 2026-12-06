// What the package ships: nothing a host already has is bundled - the controller is imported from
// `@dudko.dev/agent-web-ui/controller` (one copy on a page, its logic never re-implemented here),
// the core is a peer, and nothing of `svelte` is imported at run time (plain ESM for Svelte 4
// and 5, no compiler needed). The package's manifest says the same.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const importsOf = (code: string): string[] =>
  [...code.matchAll(/(?:from\s*|import\s*\(?\s*|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1])

/** A built file and the package's own chunks it imports, followed: every specifier but the chunks. */
const graphImports = (file: string): string[] => {
  const out = new Set<string>()
  for (const target of importsOf(read(file))) {
    if (target.startsWith('./')) for (const t of graphImports(`dist/${target.slice(2)}`)) out.add(t)
    else out.add(target)
  }
  return [...out]
}

test('entries: the ESM and CJS builds import the controller and nothing else', () => {
  for (const file of ['dist/index.js', 'dist/index.cjs']) {
    const code = read(file)
    assert.deepEqual(graphImports(file), ['@dudko.dev/agent-web-ui/controller'], file)
    assert.doesNotMatch(
      code,
      /agentStateReducer|createApprovalQueue|BroadcastChannel|pipeline/i,
      file,
    )
  }
  for (const file of ['dist/pipeline.js', 'dist/pipeline.cjs']) {
    const code = read(file)
    assert.deepEqual(graphImports(file), ['@dudko.dev/agent-web-ui/pipeline'], file)
    assert.doesNotMatch(
      code,
      /pipelineStateReducer|createPipelineControl/,
      `${file}: imported, not copied`,
    )
  }
  const types = read('dist/index.d.ts')
  assert.doesNotMatch(types, /from ['"]svelte/, 'the types need no svelte either')
})

test('entries: the manifest - the core and svelte are peers, the ui package a dependency', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, '@dudko.dev/agent-web-svelte')
  assert.equal(pkg.private, false)
  assert.equal(pkg.license, 'MIT')
  assert.deepEqual(pkg.repository, {
    type: 'git',
    url: 'git+https://github.com/dudko-dev/agents.git',
    directory: 'packages/agent-web-svelte',
  })
  assert.deepEqual(pkg.dependencies, { '@dudko.dev/agent-web-ui': 'workspace:*' })
  const ui = JSON.parse(read('../agent-web-ui/package.json'))
  assert.deepEqual(pkg.peerDependencies, {
    '@dudko.dev/agent-web': ui.peerDependencies['@dudko.dev/agent-web'],
    svelte: '>=4',
  })
  assert.equal(pkg.publishConfig.access, 'public')
  // CommonJS loads too.
  const cjs = createRequire(import.meta.url)('../dist/index.cjs')
  assert.equal(typeof cjs.createAgent, 'function')
  const pipeline = createRequire(import.meta.url)('../dist/pipeline.cjs')
  assert.equal(typeof pipeline.createPipeline, 'function')
})
