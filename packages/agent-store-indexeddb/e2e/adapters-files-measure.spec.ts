// A measurement, not a test: how long `list()` of a workspace takes, the core's own database beside
// the port-backed store. Skipped unless `DUDKO_MEASURE=1`; prints one line per size, medians of
// seven in ms, in a fresh context and in a profile on disk.
//
//   DUDKO_MEASURE=1 pnpm exec playwright test e2e/adapters-files-measure.spec.ts --trace off
import { chromium, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromiumOptions, serve } from '../tool/serve.ts'
import { ORIGIN, test } from './helpers.ts'

test.skip(process.env.DUDKO_MEASURE !== '1', 'a measurement: set DUDKO_MEASURE=1')

const SIZES = [
  { name: '1000 files of 200 bytes', count: 1000, bytes: 200 },
  { name: '14 MB (140 files of 100 KB)', count: 140, bytes: 100_000 },
]

const measure = (page: Page, size: (typeof SIZES)[number], n: string) =>
  page.evaluate(
    async ({ size, n }) => {
      const p = await __ad.filePair(n)
      for (const files of [p.old, p.port]) {
        for (let i = 0; i < size.count; i += 1) {
          await files.write(`/f/${i}`, __ad.filled(size.bytes, i))
        }
      }
      const out: Record<string, number> = {}
      for (const side of ['old', 'port'] as const) {
        const times: number[] = []
        for (let i = 0; i < 7; i += 1) {
          const t = performance.now()
          const listed = await p[side].list()
          times.push(performance.now() - t)
          if (listed.length !== size.count) throw new Error(`listed ${listed.length}`)
        }
        out[side] = Math.round(times.sort((a, b) => a - b)[3]!)
      }
      return out
    },
    { size, n },
  )

for (const [i, size] of SIZES.entries()) {
  test(`list: ${size.name}`, async ({ adapters }) => {
    test.setTimeout(600_000)
    const fresh = await measure(adapters, size, `m${i}`)
    const dir = mkdtempSync(join(tmpdir(), 'dudko-measure-'))
    try {
      const context = await chromium.launchPersistentContext(dir, chromiumOptions())
      await serve(context)
      const page = await context.newPage()
      await page.goto(`${ORIGIN}/adapters.html`)
      await page.waitForFunction(() => (globalThis as any).__ready === true)
      const disk = await measure(page, size, `m${i}`)
      await context.close()
      console.log(`${size.name}: fresh ${JSON.stringify(fresh)}, on disk ${JSON.stringify(disk)}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
}
