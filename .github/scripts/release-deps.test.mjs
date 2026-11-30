// node --test .github/scripts/release-deps.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withPublishedDeps } from './release-deps.mjs'

const ws = (...pkgs) => new Map(pkgs.map((p) => [p.name, p]))
const ui = { name: '@x/ui', version: '0.0.1' }
const react = {
  name: '@x/react',
  version: '0.0.45',
  dependencies: { '@x/ui': 'workspace:*' },
  peerDependencies: { '@x/core': '>=0.0.46' },
  devDependencies: { '@x/core': 'workspace:*', '@x/test': 'workspace:*' },
}
const core = { name: '@x/core', version: '0.0.54' }
const entry = (p) => ({ name: p.name, version: p.version })

test('a dependant waits while the workspace dependency it pins is not on npm', () => {
  const r = withPublishedDeps([entry(react)], ws(ui, react, core), () => false)
  assert.deepEqual(r.publish, [])
  assert.deepEqual(r.held, [{ pkg: entry(react), missing: ['@x/ui@0.0.1'] }])
})

test('the dependency earlier in the same plan does not count: it could fail to publish', () => {
  const published = new Set()
  const r = withPublishedDeps([entry(ui), entry(react)], ws(ui, react, core), (n, v) =>
    published.has(`${n}@${v}`),
  )
  assert.deepEqual(r.publish, [entry(ui)])
  assert.deepEqual(
    r.held.map((h) => h.pkg.name),
    ['@x/react'],
  )
})

test('once the pinned version is on npm, the dependant goes', () => {
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    (n, v) => n === '@x/ui' && v === '0.0.1',
  )
  assert.deepEqual(r.publish, [entry(react)])
  assert.deepEqual(r.held, [])
})

test('an older version of the dependency on npm is not enough', () => {
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    (n, v) => n === '@x/ui' && v === '0.0.0',
  )
  assert.deepEqual(r.held[0].missing, ['@x/ui@0.0.1'])
})

test('peer and dev dependencies are not pinned by the pack, so they never hold a package back', () => {
  const asked = []
  const r = withPublishedDeps([entry(react)], ws(ui, react, core), (n, v) => {
    asked.push(n)
    return n === '@x/ui'
  })
  assert.deepEqual(r.publish, [entry(react)])
  assert.deepEqual(asked, ['@x/ui'])
})

test('optional dependencies count; plain version ranges do not', () => {
  const pkg = {
    name: '@x/el',
    version: '0.0.1',
    dependencies: { lodash: '^4.0.0' },
    optionalDependencies: { '@x/ui': 'workspace:^' },
  }
  const r = withPublishedDeps([entry(pkg)], ws(ui, pkg), () => false)
  assert.deepEqual(r.held[0].missing, ['@x/ui@0.0.1'])
})

test('a workspace: dependency that is not in the workspace holds the package back', () => {
  const pkg = { name: '@x/el', version: '0.0.1', dependencies: { '@x/gone': 'workspace:*' } }
  const r = withPublishedDeps([entry(pkg)], ws(pkg), () => true)
  assert.deepEqual(r.held[0].missing, ['@x/gone (not in this workspace)'])
})
