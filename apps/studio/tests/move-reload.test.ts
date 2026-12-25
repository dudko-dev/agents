// A page loaded after a move that stopped (src/studio-data.ts): the old databases are raised, and
// the core, which knows nothing of that yet in this page, has to be told. A file of its own: the
// core remembers the version it was told for as long as the page lives.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyPipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { FILES_DB, versionOf } from '../src/old-databases.ts'
import { openStudioData } from '../src/studio-data.ts'

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

test('the raised databases open at the version they have', async () => {
  // What the move's raise left: both databases at a version older builds do not know.
  const r = indexedDB.open(FILES_DB, 4)
  r.onupgradeneeded = () => {
    for (const name of ['keys', 'secrets', 'sessions', 'files', 'runs'])
      r.result.createObjectStore(name)
  }
  const files = await request(r)
  await request(
    files.transaction('files', 'readwrite').objectStore('files').put(
      {
        path: '/a.txt',
        content: 'kept',
        encoding: 'utf8',
        mimeType: 'text/plain',
        size: 4,
        updatedAt: 1,
      },
      'studio:/a.txt',
    ),
  )
  files.close()
  // No Web Locks (Node has them since 24): the old data, whatever its version.
  Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true })
  const data = await openStudioData()
  assert.equal(data.problem?.kind, 'no-locks')
  assert.equal((await data.workspace.read('/a.txt'))!.content, 'kept')
  assert.equal(await versionOf(FILES_DB), 4)
  assert.deepEqual(await data.store.pipelines(), [])
  await assert.rejects(() => data.store.save(emptyPipelineDocument('p')), /read-only/)
})
