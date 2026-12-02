// The pure parts of seeing a run: the workspace as a tree and what each file is shown as, the
// entry page a "Preview site" opens, the run's estimated cost and the budget that stops it, and the
// snapshots of the workspace after each node visit (fake-indexeddb): contents kept once per
// distinct content, dropped with the run.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import {
  buildFileTree,
  entryPagesOf,
  fileViewKindOf,
  formatSize,
  zipNameOf,
} from '../src/file-tree.ts'
import {
  addSpend,
  DEFAULT_BUDGET,
  NO_SPEND,
  overBudget,
  parseBudget,
  priceOf,
} from '../src/prices.ts'
import { LocalStudioStore, RUNS_KEPT, type LocalRun } from '../src/local-store.ts'

const f = (path: string, size = 10) => ({ path, size, mimeType: '', updatedAt: 1 })

test('the tree: folders first, by name, with their counts and sizes', () => {
  const tree = buildFileTree([
    f('/site/index.html', 100),
    f('/notes.md', 5),
    f('/site/img/hero.png', 1000),
    f('/site/components/hero-banner.js', 50),
    f('/site/styles.css', 20),
  ])
  assert.deepEqual(
    tree.dirs.map((d) => d.path),
    ['/site/'],
  )
  assert.deepEqual(
    tree.files.map((x) => x.path),
    ['/notes.md'],
  )
  const site = tree.dirs[0]!
  assert.deepEqual(
    site.dirs.map((d) => d.name),
    ['components', 'img'],
  )
  assert.deepEqual(
    site.files.map((x) => x.path),
    ['/site/index.html', '/site/styles.css'],
  )
  assert.equal(tree.count, 5)
  assert.equal(site.count, 4)
  assert.equal(site.size, 1170)
})

test('Preview site opens /site/index.html first, then the shallowest index', () => {
  assert.deepEqual(
    entryPagesOf(['/a/b/index.html', '/x/index.htm', '/site/index.html', '/s.html']),
    ['/site/index.html', '/x/index.htm', '/a/b/index.html'],
  )
  assert.deepEqual(entryPagesOf(['/notes.md']), [])
})

test('what a file is shown as: SVG is source, never a picture', () => {
  assert.equal(fileViewKindOf('/site/index.html'), 'page')
  assert.equal(fileViewKindOf('/img/a.png', 'image/png'), 'image')
  assert.equal(fileViewKindOf('/img/a.svg', 'image/svg+xml'), 'text')
  assert.equal(fileViewKindOf('/README.md'), 'markdown')
  assert.equal(fileViewKindOf('/site/tokens.css'), 'text')
  assert.equal(fileViewKindOf('/data.bin', 'application/octet-stream'), 'binary')
  assert.equal(formatSize(2048), '2.0 KB')
  assert.equal(zipNameOf('/site/'), 'site.zip')
  assert.equal(zipNameOf('/'), 'workspace.zip')
})

test('the cost: a known price in dollars, an unknown one in tokens only', () => {
  assert.deepEqual(priceOf('claude-sonnet-5-5'), { input: 2, output: 10 })
  assert.deepEqual(priceOf('anthropic:claude-sonnet-5-5'), { input: 2, output: 10 })
  assert.equal(priceOf('gemini-3.8-flash'), undefined)
  const priced = addSpend(
    NO_SPEND,
    { inputTokens: 1_000_000, outputTokens: 100_000, totalTokens: 1_100_000 },
    priceOf('claude-sonnet-5-5'),
  )
  assert.equal(priced.usd, 3)
  assert.equal(priced.tokens, 1_100_000)
  const both = addSpend(priced, { inputTokens: 10, outputTokens: 5 }, undefined)
  assert.deepEqual([both.usd, both.tokens, both.unpricedTokens], [3, 1_100_015, 15])
})

test('the budget: $2 and 2M tokens by default; whichever is reached first stops the run', () => {
  assert.deepEqual(DEFAULT_BUDGET, { usd: 2, tokens: 2_000_000 })
  assert.deepEqual(parseBudget({ usd: -1, tokens: 'x' }), DEFAULT_BUDGET)
  assert.deepEqual(parseBudget({ usd: 5 }), { usd: 5, tokens: 2_000_000 })
  const budget = { usd: 2, tokens: 1000 }
  assert.equal(overBudget({ usd: 1.99, tokens: 999, unpricedTokens: 0 }, budget), undefined)
  assert.equal(overBudget({ usd: 2, tokens: 10, unpricedTokens: 0 }, budget), 'usd')
  assert.equal(overBudget({ usd: 0, tokens: 1000, unpricedTokens: 1000 }, budget), 'tokens')
})

const run = (runId: string, createdAt: number): LocalRun => ({
  runId,
  pipeline: 'p',
  version: 1,
  input: 'go',
  status: 'done',
  createdAt,
  updatedAt: createdAt,
})

const file = (path: string, content: string) => ({
  path,
  content,
  encoding: 'utf8' as const,
  mimeType: 'text/plain',
  size: content.length,
  updatedAt: 1,
})

test('snapshots: the workspace after each visit, in order; one copy of each content', async () => {
  const s = new LocalStudioStore({ indexedDB: new IDBFactory() })
  await s.putRun(run('r1', 1))
  await s.putSnapshot({ runId: 'r1', seq: 0, files: [file('/a.md', 'one')] })
  await s.putSnapshot({
    runId: 'r1',
    seq: 1,
    nodeId: 'w',
    visit: 1,
    files: [file('/a.md', 'one'), file('/b.md', 'two')],
  })
  const snaps = await s.snapshots('r1')
  assert.deepEqual(
    snaps.map((x) => [x.seq, x.nodeId, x.visit, x.files.map((y) => y.path)]),
    [
      [0, undefined, undefined, ['/a.md']],
      [1, 'w', 1, ['/a.md', '/b.md']],
    ],
  )
  // The same content is the same blob.
  assert.equal(snaps[0]!.files[0]!.hash, snaps[1]!.files[0]!.hash)
  assert.equal((await s.blob(snaps[1]!.files[1]!.hash))?.content, 'two')
  assert.equal(await s.collectBlobs(), 0, 'every blob is named')
})

test('snapshots go with their run: a pruned run takes its snapshots, and contents nobody names go', async () => {
  let t = 10
  const s = new LocalStudioStore({ indexedDB: new IDBFactory(), now: () => t++ })
  await s.putRun(run('old', 1))
  await s.putSnapshot({ runId: 'old', seq: 0, files: [file('/only-old.md', 'old content')] })
  const hash = (await s.snapshots('old'))[0]!.files[0]!.hash
  for (let i = 0; i < RUNS_KEPT; i++) await s.putRun(run(`n${i}`, 100 + i))
  assert.deepEqual(await s.snapshots('old'), [])
  assert.equal(await s.blob(hash), undefined)
  // Delete pipeline takes the snapshots of its runs.
  await s.putSnapshot({ runId: 'n1', seq: 0, files: [file('/x.md', 'x')] })
  await s.remove('p')
  assert.deepEqual(await s.snapshots('n1'), [])
})
