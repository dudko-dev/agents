// What the code index never takes (`src/index/filter.ts`): the deny list, dependency and build
// folders, generated files, binary files (by name and by content). Each guard with a mutation check.
import assert from 'node:assert/strict'
import test from 'node:test'
import { looksBinary, skipReason } from '../src/index/filter.ts'
import { DEFAULT_DENY, createDenyList } from '../src/tools/paths.ts'

const deny = createDenyList([...DEFAULT_DENY, 'config/secrets/**'])

test('guard: the deny list first - by name anywhere, by path', () => {
  assert.equal(skipReason('.env', deny), 'denied')
  assert.equal(skipReason('src/.env.local', deny), 'denied')
  assert.equal(skipReason('keys/server.pem', deny), 'denied')
  assert.equal(skipReason('a/secret.key/inside.ts', deny), 'denied')
  assert.equal(skipReason('config/secrets/db.ts', deny), 'denied')
  assert.equal(skipReason('', deny), 'denied')
})

test('guard: dependency and build folders, at any depth', () => {
  for (const p of [
    'node_modules/x/index.js',
    'packages/a/node_modules/y/a.ts',
    'dist/index.js',
    'apps/web/build/main.js',
    'target/debug/main.rs',
    '.venv/lib/x.py',
    'src/__pycache__/m.py',
    'vendor/github.com/x/a.go',
    '.git/config',
    'Out/thing.js',
  ]) {
    assert.equal(skipReason(p, deny), 'folder', p)
  }
  // A file named like a folder is not a folder.
  assert.equal(skipReason('src/build.ts', deny), undefined)
  assert.equal(skipReason('dist', deny), undefined)
})

test('guard: generated files', () => {
  for (const p of [
    'public/app.min.js',
    'a.css.map',
    'pnpm-lock.yaml',
    'sub/package-lock.json',
    'Cargo.lock',
    'go.sum',
    'src/api.generated.ts',
    'proto/x.pb.go',
    'x_pb2.py',
    '__snapshots__/a.test.ts.snap',
    'tsconfig.tsbuildinfo',
  ]) {
    assert.equal(skipReason(p, deny), 'generated', p)
  }
})

test('guard: binary files by name, and by a NUL in the first bytes', () => {
  for (const p of ['logo.png', 'a/b/font.woff2', 'lib.so', 'data.sqlite', 'doc.PDF', 'm.wasm']) {
    assert.equal(skipReason(p, deny), 'binary', p)
  }
  assert.equal(looksBinary(Buffer.from('hello\0world')), true)
  assert.equal(looksBinary(Buffer.from('plain text, ünïcödé')), false)
  // Only the first bytes are looked at.
  assert.equal(looksBinary(Buffer.concat([Buffer.alloc(9000, 97), Buffer.from([0])])), false)
})

test('source files pass', () => {
  for (const p of [
    'src/index.ts',
    'README.md',
    'lib/a.py',
    'cmd/main.go',
    'Makefile',
    '.github/x.yml',
  ]) {
    assert.equal(skipReason(p, deny), undefined, p)
  }
})
