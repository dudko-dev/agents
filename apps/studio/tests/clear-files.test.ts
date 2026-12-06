// "Delete all files" (src/clear-files.ts): the workspace emptied - its own namespace only - and
// nothing else: another file system in the same database, and the Studio's store of pipelines,
// versions, runs and the files each run kept, stay as they were. The question names the count,
// the size and the browser.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { emptyPipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { clearQuestion, clearWorkspace, filesTotal } from '../src/clear-files.ts'
import { LocalStudioStore } from '../src/local-store.ts'

test('clearWorkspace deletes every file of the workspace and says how many and how large', async () => {
  const workspace = new VirtualFileSystem({ dbName: 'clear-files-1', namespace: 'studio' })
  await workspace.write('/site/index.html', '<h1>Hi</h1>')
  await workspace.write('/site/css/site.css', 'h1{color:red}')
  await workspace.write('/notes.md', '# Notes')
  const before = await workspace.list('/')
  const total = await clearWorkspace(workspace)
  assert.equal(total.count, 3)
  assert.equal(
    total.bytes,
    before.reduce((n, f) => n + f.size, 0),
  )
  assert.deepEqual(await workspace.list('/'), [])
  assert.equal(await workspace.read('/site/index.html'), undefined)
  // Empty already: nothing to do, nothing thrown.
  assert.deepEqual(await clearWorkspace(workspace), { count: 0, bytes: 0 })
})

test('only the workspace goes: another namespace and the Studio store stay', async () => {
  const workspace = new VirtualFileSystem({ dbName: 'clear-files-2', namespace: 'studio' })
  const other = new VirtualFileSystem({ dbName: 'clear-files-2', namespace: 'other' })
  await workspace.write('/site/index.html', '<h1>Hi</h1>')
  await other.write('/keep.txt', 'stays')
  let t = 1000
  const store = new LocalStudioStore({ indexedDB: new IDBFactory(), now: () => t++ })
  await store.save(emptyPipelineDocument('keep-me'))
  await store.putRun({
    runId: 'r1',
    pipeline: 'keep-me',
    version: 1,
    input: 'go',
    status: 'done',
    createdAt: 1,
    updatedAt: 1,
  })
  await store.putSnapshot({
    runId: 'r1',
    seq: 0,
    files: [
      {
        path: '/site/index.html',
        content: '<h1>Hi</h1>',
        encoding: 'utf8',
        mimeType: 'text/html',
        size: 11,
        updatedAt: 1,
      },
    ],
  })

  await clearWorkspace(workspace)

  assert.deepEqual(await workspace.list('/'), [])
  assert.deepEqual(
    (await other.list('/')).map((f) => f.path),
    ['/keep.txt'],
  )
  assert.deepEqual(
    (await store.pipelines()).map((p) => p.name),
    ['keep-me'],
  )
  assert.equal((await store.runs('keep-me')).length, 1)
  const [snap] = await store.snapshots('r1')
  assert.equal(snap?.files[0]?.path, '/site/index.html')
  assert.equal((await store.blob(snap!.files[0]!.hash))?.content, '<h1>Hi</h1>')
})

test('the question names the count, the size and this browser', () => {
  const q = clearQuestion(filesTotal([{ size: 1024 }, { size: 1024 }, { size: 512 }]))
  assert.match(q.title, /in this browser/)
  assert.match(q.body, /All 3 files \(2\.5 KB\)/)
  assert.match(q.body, /every pipeline in this browser/)
  assert.match(q.stays, /pipelines, their versions, the runs/)
  assert.equal(q.confirm, 'Delete 3 files')
  assert.equal(clearQuestion(filesTotal([{ size: 10 }])).confirm, 'Delete 1 file')
  assert.match(clearQuestion(filesTotal([{ size: 10 }])).body, /All 1 file \(10 B\)/)
})
