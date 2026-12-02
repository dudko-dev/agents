// The model on this device, without the model: its input and output in numbers
// (`src/index/device/pooling.ts`) and the embedder around its worker thread
// (`src/index/device/embedder.ts`) against a fake worker - e5's prefixes, the window split, small
// batches, a text's vector the mean of its pieces', answers checked, Stop ends the thread.
// The real model runs only in the opt-in `device-live.test.ts`.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { estimateTokens } from '@dudko.dev/agent'
import { E5_DIMENSIONS, E5_WINDOW } from '../src/index/device/catalog.ts'
import type { EmbedRequest, EmbedResponse } from '../src/index/device/embed-worker.ts'
import {
  DEVICE_EMBED_BATCH,
  createDeviceEmbedder,
  splitForWindow,
  type WorkerLike,
} from '../src/index/device/embedder.ts'
import { readPinned } from '../src/index/device/pinned.ts'
import { capIds, meanPool, meanVector, padBatch, unit } from '../src/index/device/pooling.ts'

import { tempDir } from './helpers/fs-host.ts'

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9

test('mean pooling over the real tokens only, then unit length', () => {
  // Two texts, three positions, two dims; the second text's last position is padding.
  const hidden = [1, 0, 3, 0, 5, 0, /* text 2 */ 0, 2, 0, 4, 100, 100]
  const out = meanPool(hidden, [2, 3, 2], [1, 1, 1, 1, 1, 0])
  assert.deepEqual(out[0], [1, 0])
  assert.ok(close(out[1]![0]!, 0) && close(out[1]![1]!, 1), 'the padding is not counted')
  assert.throws(() => meanPool(hidden, [2, 3, 3], [1, 1, 1, 1, 1, 0]))
  assert.deepEqual(unit([3, 4]), [0.6, 0.8])
  assert.deepEqual(unit([0, 0]), [0, 0])
  const m = meanVector([unit([1, 0]), unit([0, 1])])
  assert.ok(close(Math.hypot(...m), 1))
})

test('a batch padded to its longest; ids capped to the model window keeping the closing token', () => {
  const b = padBatch(
    [
      [0, 5, 2],
      [0, 2],
    ],
    1,
  )
  assert.deepEqual(b, { ids: [0, 5, 2, 0, 2, 1], mask: [1, 1, 1, 1, 1, 0], length: 3 })
  const long = Array.from({ length: 600 }, (_, i) => i)
  const capped = capIds(long)
  assert.equal(capped.length, 512)
  assert.equal(capped.at(-1), 599)
  assert.deepEqual(capIds([0, 7, 2]), [0, 7, 2])
})

test('the window split: whole text, every piece fits', () => {
  assert.deepEqual(splitForWindow('short text'), ['short text'])
  const code = Array.from({ length: 200 }, (_, i) => `const x${i} = f(a[${i}], b);`).join('\n')
  const pieces = splitForWindow(code)
  assert.ok(pieces.length > 1)
  assert.equal(pieces.join(''), code)
  for (const p of pieces) {
    assert.ok(p.length <= E5_WINDOW.maxChars)
    assert.ok(estimateTokens(p) <= E5_WINDOW.maxEstimatedTokens)
  }
  // A text with no space at all is still cut, whole.
  const dense = '{}'.repeat(2000)
  assert.equal(splitForWindow(dense).join(''), dense)
})

/** A worker that answers each text with a vector from its words (the prefix included). */
const fakeWorker = (o: { answer?: (m: EmbedRequest) => EmbedResponse; hang?: boolean } = {}) => {
  const seen: EmbedRequest[] = []
  let terminated = 0
  let spawned = 0
  const spawn = (): WorkerLike => {
    spawned += 1
    const handlers: Record<string, ((x: never) => void)[]> = {}
    return {
      postMessage: (m) => {
        seen.push(m)
        if (o.hang) return
        const reply =
          o.answer?.(m) ??
          ({
            rid: m.rid,
            vectors: m.texts.map((t) => {
              const v = new Array<number>(E5_DIMENSIONS).fill(0)
              v[t.startsWith('query: ') ? 0 : 1] = 1
              v[2 + (t.length % 100)] = 1
              return unit(v)
            }),
          } as EmbedResponse)
        queueMicrotask(() => handlers.message?.forEach((h) => h(reply as never)))
      },
      on: (event: string, fn: (x: never) => void) => {
        ;(handlers[event] ??= []).push(fn)
        return undefined
      },
      terminate: async () => {
        terminated += 1
        return 0
      },
    } as WorkerLike
  }
  return {
    spawn,
    seen,
    get terminated() {
      return terminated
    },
    get spawned() {
      return spawned
    },
  }
}

test('e5 prefixes: passages for the code, a query for a search; small batches', async () => {
  const w = fakeWorker()
  const e = createDeviceEmbedder({ id: 'device:x', spawn: w.spawn })
  const texts = Array.from({ length: 20 }, (_, i) => `function f${i}() {}`)
  const out = await e.embed(texts)
  assert.equal(out.length, 20)
  assert.ok(w.seen.every((m) => m.texts.length <= DEVICE_EMBED_BATCH))
  assert.ok(w.seen.flatMap((m) => m.texts).every((t) => t.startsWith('passage: ')))
  await e.embed(['find the parser'], undefined, 'query')
  assert.deepEqual(w.seen.at(-1)!.texts, ['query: find the parser'])
  assert.equal(w.spawned, 1, 'one worker, kept warm')
  e.dispose()
  assert.equal(w.terminated, 1)
})

test('a long text is embedded in pieces, its vector their mean', async () => {
  const w = fakeWorker()
  const e = createDeviceEmbedder({ id: 'device:x', spawn: w.spawn })
  const long = 'word '.repeat(600)
  const [v] = await e.embed([long])
  const pieces = w.seen.flatMap((m) => m.texts)
  assert.ok(pieces.length > 1)
  assert.equal(pieces.map((p) => p.slice('passage: '.length)).join(''), long)
  assert.ok(close(Math.hypot(...v!), 1))
  e.dispose()
})

test('a wrong answer is refused: another count, another size, an error', async () => {
  const short = fakeWorker({ answer: (m) => ({ rid: m.rid, vectors: [] }) })
  await assert.rejects(createDeviceEmbedder({ id: 'd', spawn: short.spawn }).embed(['a']))
  const size = fakeWorker({ answer: (m) => ({ rid: m.rid, vectors: m.texts.map(() => [1, 0]) }) })
  await assert.rejects(
    createDeviceEmbedder({ id: 'd', spawn: size.spawn }).embed(['a']),
    /another size/,
  )
  const nan = fakeWorker({
    answer: (m) => ({ rid: m.rid, vectors: m.texts.map(() => new Array(E5_DIMENSIONS).fill(NaN)) }),
  })
  await assert.rejects(createDeviceEmbedder({ id: 'd', spawn: nan.spawn }).embed(['a']))
  const err = fakeWorker({ answer: (m) => ({ rid: m.rid, error: 'out of memory' }) })
  await assert.rejects(
    createDeviceEmbedder({ id: 'd', spawn: err.spawn }).embed(['a']),
    /out of memory/,
  )
})

test('Stop ends the worker thread; the next call starts another', async () => {
  const w = fakeWorker({ hang: true })
  const e = createDeviceEmbedder({ id: 'd', spawn: w.spawn })
  const ctrl = new AbortController()
  const running = e.embed(['a'], ctrl.signal)
  ctrl.abort()
  await assert.rejects(running)
  assert.equal(w.terminated, 1)
  // Already stopped: nothing is sent.
  const before = w.seen.length
  await assert.rejects(e.embed(['b'], ctrl.signal))
  assert.equal(w.seen.length, before)
  void e.embed(['c']).catch(() => undefined)
  assert.equal(w.spawned, 2)
  e.dispose()
})

test("Stop of one call ends that call only: the build's batch on the same worker goes on", async () => {
  const w = fakeWorker({ hang: true })
  const e = createDeviceEmbedder({ id: 'd', spawn: w.spawn })
  const build = e.embed(['a file'], new AbortController().signal)
  let buildEnded: unknown
  build.catch((err) => (buildEnded = err))
  const query = new AbortController()
  const search = e.embed(['a query'], query.signal, 'query')
  query.abort()
  await assert.rejects(search)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(w.terminated, 0, 'the shared worker is not ended')
  assert.equal(buildEnded, undefined, 'the build is still waiting for its answer')
  // The build's own end is its own reason, never the query's.
  e.dispose()
  await assert.rejects(build, /disposed/)
  assert.equal(w.terminated, 1)
})

test('guard: the worker loads a model file only if its bytes are the pinned ones', async () => {
  const dir = await tempDir('vscode-pin-')
  const file = path.join(dir, 'model.onnx')
  await writeFile(file, 'weights')
  const sha256 = createHash('sha256').update('weights').digest('hex')
  assert.equal((await readPinned({ path: file, sha256 })).toString(), 'weights')
  // Changed on disk after the download's check (same size): refused.
  await writeFile(file, 'weighTs')
  await assert.rejects(
    readPinned({ path: file, sha256 }),
    /does not match its pinned hash: model\.onnx/,
  )
})
