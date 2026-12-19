// The reference backend as a HARNESS: the program the shared runner starts to drive a backend that
// lives in another process (src/process-backend.ts says the protocol). A backend in another
// language ships its own; this one is the model of how small it is, and what the tests use to
// prove the protocol itself.
import { createInterface } from 'node:readline'
import { StorageError } from '../src/contract.ts'
import { createMemoryBackend } from './memory.ts'

const backend = createMemoryBackend()
const send = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

send({ harness: { backend: 'memory-reference', version: '1' } })

let queue: Promise<void> = Promise.resolve()
createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return
  queue = queue.then(async () => {
    let id: unknown
    try {
      const msg = JSON.parse(line) as { id: unknown; op: string; args?: Record<string, unknown> }
      id = msg.id
      send({ id, result: await backend.call(msg.op, msg.args ?? {}) })
    } catch (e) {
      const code = e instanceof StorageError ? e.code : 'internal'
      send({ id, error: { code, message: e instanceof Error ? e.message : String(e) } })
    }
  })
})
