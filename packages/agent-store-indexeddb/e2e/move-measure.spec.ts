// A measurement, not a test: how long a row written through another connection waits while the move
// writes a big old file into the new store (the blob commit holds every writer up while it hashes:
// see "Known limits"). Skipped unless `DUDKO_MEASURE=1`; prints one line per size.
//
//   DUDKO_MEASURE=1 pnpm exec playwright test e2e/move-measure.spec.ts --trace off
import { expect, test } from './helpers.ts'

test.skip(process.env.DUDKO_MEASURE !== '1', 'a measurement: set DUDKO_MEASURE=1')

for (const mb of [10, 50]) {
  test(`a file of ${mb} MB`, async ({ lab, labTab }) => {
    test.setTimeout(300_000)
    await lab.evaluate(async (mb) => {
      await __old.seed()
      await __old.mutate.addBigFile('/huge.bin', mb)
    }, mb)
    // The other tab: one row every few milliseconds, each one timed.
    const probe = await labTab()
    await probe.evaluate(() => {
      const g = globalThis as any
      g.__lat = []
      g.__stop = false
      g.__probe = (async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        let i = 0
        while (!g.__stop) {
          const t = performance.now()
          await backend.call('kv.put', { ns: 'probe', key: 'k', json: i++ })
          g.__lat.push(Math.round((performance.now() - t) * 10) / 10)
          await __lib.t.sleep(4)
        }
      })()
    })
    await probe.waitForTimeout(600)
    const idle: number[] = await probe.evaluate(() => (globalThis as any).__lat.splice(0))
    const moveMs = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const t = performance.now()
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return Math.round(performance.now() - t)
    })
    const during: number[] = await probe.evaluate(async () => {
      const g = globalThis as any
      g.__stop = true
      await g.__probe
      return g.__lat
    })
    const sorted = [...during].sort((a, b) => a - b)
    console.log(
      'MEASURE',
      JSON.stringify({
        mb,
        moveMs,
        idleMaxMs: Math.max(...idle),
        duringMaxMs: Math.max(...during),
        duringP99Ms: sorted[Math.floor(sorted.length * 0.99)],
        writes: during.length,
        over100ms: during.filter((x) => x > 100).length,
      }),
    )
    expect(during.length).toBeGreaterThan(0)
  })
}
