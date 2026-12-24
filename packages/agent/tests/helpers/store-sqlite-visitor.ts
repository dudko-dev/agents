// Someone else who opens a SQLite store, writes one setting if asked to, and closes it: a process
// of its own (`node store-sqlite-visitor.ts <path> [key]`), or a worker thread of the caller's
// (`workerData: { path, key }`).
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { openSqliteStore } from '../../src/store-sqlite/index.ts'

const { path, key } = isMainThread
  ? { path: process.argv[2]!, key: process.argv[3] }
  : (workerData as { path: string; key?: string })

const store = await openSqliteStore({ path })
if (key !== undefined) await store.call('kv.put', { ns: 'visit', key, json: true })
await store.call('kv.list', { ns: 'visit' })
await store.close()
parentPort?.postMessage('done')
