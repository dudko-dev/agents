// OPT-IN, never in CI by default: the real model on this device, end to end - its files downloaded
// from Hugging Face through the guarded download (129.1 MB, once, into DUDKO_DEVICE_MODEL_DIR or a
// temporary folder), checked, and run in the built worker (`dist/device/`: run `pnpm build` first)
// to embed a query and two passages. Checks the pooling: 384 numbers of unit length, and the
// passage about the query nearer than the one that is not.
//
//   DUDKO_DEVICE_MODEL=1 [DUDKO_DEVICE_MODEL_DIR=/some/cache] node --test --experimental-strip-types tests/device-live.test.ts
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { E5_DIMENSIONS, E5_MODEL, modelBytes } from '../src/index/device/catalog.ts'
import { createDeviceRuntime } from '../src/index/device/runtime.ts'

const distDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'device')

test(
  'live: the model on this device downloads, checks and embeds',
  { skip: process.env.DUDKO_DEVICE_MODEL !== '1', timeout: 15 * 60_000 },
  async () => {
    assert.ok(existsSync(path.join(distDir, 'embed-worker.mjs')), 'build first (pnpm build)')
    const root =
      process.env.DUDKO_DEVICE_MODEL_DIR || (await mkdtemp(path.join(tmpdir(), 'dudko-e5-')))
    const runtime = createDeviceRuntime({
      root,
      distDir,
      withProgress: (_title, work) => work(() => {}, new AbortController().signal),
    })
    if (!(await runtime.verify())) {
      assert.equal(
        await runtime.download({ model: E5_MODEL.id, bytes: modelBytes(E5_MODEL) }),
        true,
      )
    }
    assert.equal(await runtime.verify(), true)
    const embedder = runtime.embedder('device:test')
    try {
      const [q] = await embedder.embed(['open a connection to the database'], undefined, 'query')
      const [db, colour] = await embedder.embed([
        'export function connectDatabase(url) { return pg.connect(url) }',
        'export const brandColour = "#04070e" // the banner background',
      ])
      for (const v of [q!, db!, colour!]) {
        assert.equal(v.length, E5_DIMENSIONS)
        assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-3)
      }
      const dot = (a: number[], b: number[]) => a.reduce((n, x, i) => n + x * b[i]!, 0)
      assert.ok(dot(q!, db!) > dot(q!, colour!), `${dot(q!, db!)} vs ${dot(q!, colour!)}`)
    } finally {
      embedder.dispose()
    }
  },
)
