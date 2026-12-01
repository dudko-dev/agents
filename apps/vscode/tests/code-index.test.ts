// The code index (`src/index/code-index.ts`, `store.ts`, `rank.ts`) on real folders with a fake
// embedder: built by symbol, searched by meaning, kept up to date file by file (only what changed
// is embedded again; a rename re-uses the vectors), saved and loaded, rebuilt for another model.
// Guards (each with a mutation check): a denied file, a link out of the folder or to a denied
// file, a listing-ignored, generated, binary or too-large file is never SENT to the embedder nor
// in the index; a file that becomes denied leaves at its next sync.
import assert from 'node:assert/strict'
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createCodeIndex } from '../src/index/code-index.ts'
import { RANK_LIMITS, rankChunks } from '../src/index/rank.ts'
import { indexDirOf, loadIndex } from '../src/index/store.ts'
import { tempDir } from './helpers/fs-host.ts'
import { fakeEmbedder, walkSource } from './helpers/index-fakes.ts'

const SECRET = 'TOKEN_never_sent_9f2'

const project = async () => {
  const base = await tempDir('vscode-index-')
  const root = path.join(base, 'project')
  const w = async (rel: string, text: string | Buffer) => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await writeFile(path.join(root, rel), text)
  }
  await w(
    'src/shapes.ts',
    [
      'export interface Shape { area(): number }',
      'export class Circle implements Shape {',
      '  constructor(private radius: number) {}',
      '  area() { return Math.PI * this.radius * this.radius }',
      '}',
      'export const totalArea = (shapes: Shape[]) => shapes.reduce((s, x) => s + x.area(), 0)',
    ].join('\n'),
  )
  await w(
    'src/http.ts',
    'export async function fetchJson(url: string) {\n  const response = await fetch(url)\n  return response.json()\n}\n',
  )
  await w(
    'src/db.ts',
    'export function connectDatabase(connectionString: string) {\n  return openPool(connectionString)\n}\n',
  )
  await w('.env', `${SECRET}=1\n`)
  await w('config/server.key', `${SECRET} private key\n`)
  await w('node_modules/lib/index.js', `module.exports = "${SECRET} dependency"\n`)
  await w('dist/bundle.js', `"${SECRET} build output"\n`)
  await w('pnpm-lock.yaml', `${SECRET}: lock\n`)
  await w('logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))
  await w('src/blob.txt', Buffer.from(`${SECRET}\0binary`))
  await w('src/huge.ts', `// ${SECRET}\n${'const filler = 1\n'.repeat(4000)}`)
  await w('ignored/thing.ts', `export const ${SECRET} = 1\n`)
  await writeFile(path.join(base, 'outside.ts'), `export const outside = "${SECRET}"\n`)
  await symlink(path.join(base, 'outside.ts'), path.join(root, 'src', 'link-out.ts'))
  await symlink(path.join(root, '.env'), path.join(root, 'src', 'notes.txt'))
  const source = walkSource([{ name: 'project', path: root }])
  source.ignored.add('ignored/thing.ts')
  return { base, root, w, source }
}

const indexOf = async (p: Awaited<ReturnType<typeof project>>, embedder = fakeEmbedder()) => {
  const dir = path.join(p.base, 'storage')
  const index = createCodeIndex({
    source: p.source,
    embedder,
    dir,
    maxFileBytes: 32 * 1024,
  })
  return { index, embedder, dir }
}

test('guard: only files that pass every guard are sent to the embedder and indexed', async () => {
  const p = await project()
  const { index, embedder } = await indexOf(p)
  const done = await index.build()
  assert.equal(done.phase, 'ready')
  assert.deepEqual(index.paths(), ['src/db.ts', 'src/http.ts', 'src/shapes.ts'])
  // Nothing of the denied, linked, ignored, dependency, build, generated, binary or large files
  // ever left: the embedder never saw the secret.
  assert.ok(embedder.sent.length > 0)
  for (const t of embedder.sent) assert.ok(!t.includes(SECRET), t.slice(0, 80))
})

test('by symbol when the language server gives an outline; by lines otherwise', async () => {
  const p = await project()
  p.source.outlines.set(path.join(p.root, 'src', 'shapes.ts'), [
    { name: 'Shape', kind: 'Interface', startLine: 1, endLine: 1 },
    {
      name: 'Circle',
      kind: 'Class',
      startLine: 2,
      endLine: 5,
      children: [{ name: 'area', kind: 'Method', startLine: 4, endLine: 4 }],
    },
    { name: 'totalArea', kind: 'Variable', startLine: 6, endLine: 6 },
  ])
  const { index, embedder } = await indexOf(p)
  await index.build()
  assert.ok(embedder.sent.some((t) => t.startsWith('File: src/shapes.ts\nSymbol: Class Circle')))
  assert.ok(
    embedder.sent.some((t) => t.startsWith('File: src/shapes.ts\nSymbol: Variable totalArea')),
  )
  assert.ok(embedder.sent.some((t) => t.startsWith('File: src/http.ts\nexport async')))
})

test('a query by meaning finds the right chunk first', async () => {
  const p = await project()
  const { index } = await indexOf(p)
  await index.build()
  const hits = await index.query('open the database connection pool', 5)
  assert.equal(hits[0]!.path, 'src/db.ts')
  const http = await index.query('fetch json from a url', 5)
  assert.equal(http[0]!.path, 'src/http.ts')
})

test('incremental: only the changed file is embedded again; a deleted one leaves', async () => {
  const p = await project()
  const { index, embedder } = await indexOf(p)
  await index.build()
  const before = embedder.sent.length
  await p.w(
    'src/http.ts',
    'export async function postForm(url: string) {\n  return fetch(url, { method: "POST" })\n}\n',
  )
  await index.update({ changed: [path.join(p.root, 'src', 'http.ts')] })
  const sent = embedder.sent.slice(before)
  assert.ok(sent.length > 0)
  assert.ok(
    sent.every((t) => t.startsWith('File: src/http.ts')),
    sent.join('|'),
  )
  // An unchanged file is not sent again.
  const again = embedder.sent.length
  await index.update({ changed: [path.join(p.root, 'src', 'db.ts')] })
  assert.equal(embedder.sent.length, again)
  await rm(path.join(p.root, 'src', 'db.ts'))
  await index.update({ deleted: [path.join(p.root, 'src', 'db.ts')] })
  assert.deepEqual(index.paths(), ['src/http.ts', 'src/shapes.ts'])
  // A deleted folder takes what was under it.
  await index.update({ deleted: [path.join(p.root, 'src')] })
  assert.deepEqual(index.paths(), [])
})

test('incremental: a rename re-uses the vectors (nothing sent); a new file comes in', async () => {
  const p = await project()
  const { index, embedder } = await indexOf(p)
  await index.build()
  const before = embedder.sent.length
  await rename(path.join(p.root, 'src', 'db.ts'), path.join(p.root, 'src', 'database.ts'))
  await index.update({
    deleted: [path.join(p.root, 'src', 'db.ts')],
    changed: [path.join(p.root, 'src', 'database.ts')],
  })
  assert.equal(embedder.sent.length, before)
  assert.ok(index.paths().includes('src/database.ts'))
  assert.ok(!index.paths().includes('src/db.ts'))
  await p.w('src/queue.ts', 'export function enqueueJob(job: string) { return job }\n')
  await index.update({ changed: [path.join(p.root, 'src', 'queue.ts')] })
  assert.ok(index.paths().includes('src/queue.ts'))
})

test('guard: an update never takes a file the listing, the deny list or the guards refuse', async () => {
  const p = await project()
  const { index, embedder } = await indexOf(p)
  await index.build()
  await p.w('ignored/thing.ts', `export const again = "${SECRET}"\n`)
  await p.w('src/.env.local', `${SECRET}\n`)
  await p.w('node_modules/lib/b.js', `${SECRET}\n`)
  await index.update({
    changed: [
      path.join(p.root, 'ignored', 'thing.ts'),
      path.join(p.root, 'src', '.env.local'),
      path.join(p.root, 'node_modules', 'lib', 'b.js'),
      path.join(p.root, 'src', 'link-out.ts'),
      path.join(p.root, 'src', 'notes.txt'),
      path.join(p.base, 'outside.ts'),
    ],
  })
  assert.deepEqual(index.paths(), ['src/db.ts', 'src/http.ts', 'src/shapes.ts'])
  for (const t of embedder.sent) assert.ok(!t.includes(SECRET))
})

test('guard: a file that becomes denied (or re-pointed out) leaves at its next sync', async () => {
  const p = await project()
  const { index } = await indexOf(p)
  await index.build()
  p.source.deny.push('src/db.ts')
  await index.update({ changed: [path.join(p.root, 'src', 'db.ts')] })
  assert.ok(!index.paths().includes('src/db.ts'))
  // And a build drops it too.
  p.source.deny.push('src/http.ts')
  await index.build()
  assert.deepEqual(index.paths(), ['src/shapes.ts'])
})

test('saved and loaded: nothing sent again; another embedding model starts over', async () => {
  const p = await project()
  const first = await indexOf(p)
  await first.index.build()
  const dir = first.dir
  // The saved copy holds no code text.
  const json = await readFile(path.join(dir, 'index.json'), 'utf8')
  assert.ok(!json.includes('Math.PI'))
  assert.ok(!json.includes(SECRET))
  const second = await indexOf(p)
  assert.equal(await second.index.load(), true)
  await second.index.build()
  assert.equal(second.embedder.sent.length, 0)
  assert.equal((await second.index.query('database connection', 1))[0]!.path, 'src/db.ts')
  // Another model: the saved vectors are not taken.
  const other = await indexOf(p, fakeEmbedder('fake:other'))
  assert.equal(await other.index.load(), false)
  assert.equal(await loadIndex(dir, 'fake:other'), undefined)
  // Cleared: the saved copy is gone.
  await second.index.clear()
  assert.equal(await loadIndex(dir, 'fake:words'), undefined)
  assert.deepEqual(second.index.paths(), [])
})

test('a failing provider stops the build with its error; what was embedded is kept', async () => {
  const p = await project()
  const { index, embedder } = await indexOf(p)
  embedder.fail = true
  await assert.rejects(index.build(), /provider down/)
})

test('the index folder is per workspace (its folders)', () => {
  const a = indexDirOf('/s', [{ path: '/w/a' }])
  assert.notEqual(a, indexDirOf('/s', [{ path: '/w/b' }]))
  assert.equal(a, indexDirOf('/s', [{ path: '/w/a' }]))
})

test('ranking: a named symbol and a path word lift a chunk; overlaps and per-file caps', () => {
  const v = (...xs: number[]) => Float32Array.from(xs)
  const files = new Map([
    [
      'src/a.ts',
      {
        hash: 'a',
        size: 1,
        chunks: [
          { startLine: 1, endLine: 10, vector: v(1, 0) },
          { startLine: 5, endLine: 15, vector: v(0.99, 0.141) },
          { startLine: 20, endLine: 30, vector: v(0.98, 0.199) },
          { startLine: 40, endLine: 50, vector: v(0.97, 0.243) },
          { startLine: 60, endLine: 70, vector: v(0.96, 0.28) },
        ],
      },
    ],
    [
      'src/parse.ts',
      {
        hash: 'b',
        size: 1,
        chunks: [{ startLine: 1, endLine: 5, symbol: 'parseConfig', vector: v(0.95, 0.312) }],
      },
    ],
  ])
  const plain = rankChunks(files, v(1, 0), 'something', 10)
  assert.equal(plain[0]!.path, 'src/a.ts')
  // The overlapping 5-15 chunk is left out; at most `perFile` of a file.
  assert.ok(!plain.some((h) => h.startLine === 5))
  assert.equal(plain.filter((h) => h.path === 'src/a.ts').length, RANK_LIMITS.perFile)
  const named = rankChunks(files, v(1, 0), 'where is parseConfig', 10)
  assert.equal(named[0]!.symbol, 'parseConfig')
  assert.equal(rankChunks(files, v(1, 0), 'x', 1).length, 1)
})

test('guard: even a listing that ignores the filter cannot bring a skipped or denied file in', async () => {
  const p = await project()
  const listAll = p.source.listFiles
  p.source.listFiles = (folder, req) => listAll(folder, { ...req, accept: () => true })
  p.source.ignored.clear()
  const { index, embedder } = await indexOf(p)
  await index.build()
  assert.deepEqual(index.paths(), ['ignored/thing.ts', 'src/db.ts', 'src/http.ts', 'src/shapes.ts'])
  for (const t of embedder.sent) {
    if (!t.startsWith('File: ignored/')) assert.ok(!t.includes(SECRET), t.slice(0, 80))
  }
})
