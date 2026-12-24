// The stdio harness the contract's shared runner drives (packages/agent-protocol/storage): one
// line of JSON in per call, one out. A fresh store in a temporary directory per process, removed
// when stdin closes.
//
//   node --experimental-strip-types ../agent-protocol/storage/src/cli.ts --require-all -- \
//     node --experimental-strip-types tests/helpers/store-sqlite-harness.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { StorageError } from '../../src/store-sqlite/ports.ts'
import { ConformanceStore } from './store-sqlite-conformance.ts'

// JSON leaves U+2028 and U+2029 unescaped, and some line readers end a line there.
const send = (value: unknown): void => {
  const line = JSON.stringify(value).replace(
    /[\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16)}`,
  )
  process.stdout.write(`${line}\n`)
}

const dir = mkdtempSync(join(tmpdir(), 'dudko-store-'))
const store = await ConformanceStore.open(join(dir, 'store.db'))
send({ harness: { backend: '@dudko.dev/agent/store-sqlite', version: process.versions.node } })

let queue: Promise<void> = Promise.resolve()
const lines = createInterface({ input: process.stdin })
lines.on('line', (line) => {
  if (line.trim() === '') return
  queue = queue.then(async () => {
    let id: unknown
    try {
      const msg = JSON.parse(line) as { id: unknown; op: string; args?: Record<string, unknown> }
      id = msg.id
      send({ id, result: await store.call(msg.op, msg.args ?? {}) })
    } catch (e) {
      const code = e instanceof StorageError ? e.code : 'internal'
      send({ id, error: { code, message: e instanceof Error ? e.message : String(e) } })
    }
  })
})
lines.on('close', () => {
  void queue.then(async () => {
    await store.close()
    rmSync(dir, { recursive: true, force: true })
  })
})
