// `messages.patchChat` leaves what `messages.saveChat` leaves, row for row, over random turns.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryBackend, type MemoryFault } from '../reference/memory.ts'
import { patchEquivalence } from '../src/patch-equivalence.ts'

const run = async (seeds: number, faults: MemoryFault[] = []) => {
  const total = { patched: 0, stale: 0, whole: 0, failures: [] as string[] }
  for (let seed = 1; seed <= seeds && total.failures.length === 0; seed += 1) {
    const r = await patchEquivalence(() => createMemoryBackend({ faults }), seed, 30)
    total.patched += r.patched
    total.stale += r.stale
    total.whole += r.whole
    total.failures.push(...r.failures)
  }
  return total
}

test('a save by what changed leaves the rows a save of the whole view leaves', async () => {
  const r = await run(150)
  assert.deepEqual(r.failures, [])
  // The turns did reach both paths.
  assert.ok(r.patched > 2500, `patched ${r.patched}`)
  assert.ok(r.stale > 200, `stale ${r.stale}`)
  assert.ok(r.whole > 20, `whole ${r.whole}`)
})

for (const fault of [
  'patchIgnoresSince',
  'patchKeepsRemoved',
  'patchKeepsRefsOfRemoved',
  'patchRewritesUnchanged',
] as const) {
  test(`the comparison finds a patch with the fault ${fault}`, async () => {
    const r = await run(150, [fault])
    assert.notDeepEqual(r.failures, [])
  })
}
