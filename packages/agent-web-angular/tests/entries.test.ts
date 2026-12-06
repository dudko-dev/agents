// The built files: plain ESM / CJS over public `@angular/core` - nothing bundled that a host has
// (Angular, the core, the ui package), no decorator, no Angular compiler output, no `ɵ` API.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (file: string) => readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')
const esm = read('index.js')
const cjs = read('index.cjs')
const specifiers = (code: string) =>
  [
    ...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g),
    ...code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g),
    ...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1])

test('entries: imports only public @angular/core and the ui package’s controller - nothing bundled', () => {
  for (const [name, code] of [
    ['index.js', esm],
    ['index.cjs', cjs],
  ] as const) {
    assert.deepEqual(
      [...new Set(specifiers(code))].sort(),
      ['@angular/core', '@dudko.dev/agent-web-ui/controller'],
      name,
    )
    assert.ok(!code.includes('ɵ'), `${name}: no private Angular API`)
    assert.ok(!/__decorate|ɵcmp|ɵfac|ɵprov|ngDeclare/.test(code), `${name}: no compiler output`)
    assert.ok(!code.includes('createAgent('), `${name}: the controller is imported, not copied`)
    assert.ok(code.length < 12_000, `${name}: a thin binding (${code.length} bytes)`)
  }
})

test('entries: the types name what the README documents', () => {
  const dts = read('index.d.ts')
  for (const name of [
    'injectAgent',
    'InjectAgentOptions',
    'InjectedAgent',
    'AgentController',
    'AgentControllerSnapshot',
    'AgentControllerOptions',
    'AgentControllerActions',
    'RunGoalOptions',
    'ApproveOptions',
    'AppToolCall',
  ]) {
    assert.match(dts, new RegExp(`\\b${name}\\b`), name)
  }
})

test('entries: ./pipeline imports only @angular/core and the ui package’s ./pipeline; the main entry none of it', () => {
  for (const name of ['pipeline.js', 'pipeline.cjs']) {
    const code = read(name)
    assert.deepEqual(
      [...new Set(specifiers(code))].sort(),
      ['@angular/core', '@dudko.dev/agent-web-ui/pipeline'],
      name,
    )
    assert.ok(!code.includes('ɵ'), `${name}: no private Angular API`)
    assert.ok(!code.includes('pipelineStateReducer'), `${name}: the controller is imported`)
  }
  for (const code of [esm, cjs])
    assert.doesNotMatch(code, /pipeline/i, 'a chat carries no pipeline')
  assert.match(read('pipeline.d.ts'), /\binjectPipeline\b/)
})
