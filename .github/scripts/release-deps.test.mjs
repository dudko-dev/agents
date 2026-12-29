// node --test .github/scripts/release-deps.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withKnownNames, withPublishedDeps } from './release-deps.mjs'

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
const current = () => true

test('a dependant waits while the workspace dependency it pins is not on npm', () => {
  const r = withPublishedDeps([entry(react)], ws(ui, react, core), () => false, current)
  assert.deepEqual(r.publish, [])
  assert.deepEqual(r.held, [{ pkg: entry(react), missing: ['@x/ui@0.0.1'], stale: [] }])
})

test('the dependency earlier in the same plan does not count: it could fail to publish', () => {
  const published = new Set()
  const r = withPublishedDeps(
    [entry(ui), entry(react)],
    ws(ui, react, core),
    (n, v) => published.has(`${n}@${v}`),
    current,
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
    current,
  )
  assert.deepEqual(r.publish, [entry(react)])
  assert.deepEqual(r.held, [])
})

test('an older version of the dependency on npm is not enough', () => {
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    (n, v) => n === '@x/ui' && v === '0.0.0',
    current,
  )
  assert.deepEqual(r.held[0].missing, ['@x/ui@0.0.1'])
})

test('peer and dev dependencies are not pinned by the pack, so they never hold a package back', () => {
  const asked = []
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    (n) => {
      asked.push(n)
      return n === '@x/ui'
    },
    current,
  )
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
  const r = withPublishedDeps([entry(pkg)], ws(ui, pkg), () => false, current)
  assert.deepEqual(r.held[0].missing, ['@x/ui@0.0.1'])
})

test('a workspace: dependency that is not in the workspace holds the package back', () => {
  const pkg = { name: '@x/el', version: '0.0.1', dependencies: { '@x/gone': 'workspace:*' } }
  const r = withPublishedDeps([entry(pkg)], ws(pkg), () => true, current)
  assert.deepEqual(r.held[0].missing, ['@x/gone (not in this workspace)'])
})

test('guard: a dependency on npm whose source changed since that version holds the dependant back', () => {
  // element 0.0.1 was built against the ui package's source with three new exports, and pinned ui
  // 0.0.1, which did not have them.
  const asked = []
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    () => true,
    (n, v) => {
      asked.push(`${n}@${v}`)
      return 'its source changed since ui-v0.0.1: bump its version and publish it'
    },
  )
  assert.deepEqual(r.publish, [])
  assert.deepEqual(r.held, [
    {
      pkg: entry(react),
      missing: [],
      stale: ['@x/ui@0.0.1 (its source changed since ui-v0.0.1: bump its version and publish it)'],
    },
  ])
  assert.deepEqual(asked, ['@x/ui@0.0.1'])
})

test('guard: anything but a plain true from isCurrent holds the dependant back', () => {
  for (const answer of [false, '', undefined, 'no release tag', 1]) {
    const r = withPublishedDeps(
      [entry(react)],
      ws(ui, react, core),
      () => true,
      () => answer,
    )
    assert.deepEqual(r.publish, [], String(answer))
    assert.equal(r.held[0].stale.length, 1, String(answer))
  }
})

test('the source is compared only for a dependency on npm (one not there is reason enough)', () => {
  const asked = []
  const r = withPublishedDeps(
    [entry(react)],
    ws(ui, react, core),
    () => false,
    (n) => asked.push(n) && true,
  )
  assert.deepEqual(r.held[0].missing, ['@x/ui@0.0.1'])
  assert.deepEqual(asked, [])
})

test('guard: the source check cannot be left out', () => {
  assert.throws(() => withPublishedDeps([entry(react)], ws(ui, react, core), () => true), TypeError)
})

test('a package whose name npm does not have yet is held back, the others still go', () => {
  const todo = [entry(ui), entry(core)]
  const r = withKnownNames(todo, (name) => name !== core.name)
  assert.deepEqual(r.publish, [entry(ui)])
  assert.deepEqual(r.unborn, [entry(core)])
})
