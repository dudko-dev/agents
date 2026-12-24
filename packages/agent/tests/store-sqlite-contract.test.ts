// The SQLite store against the storage contract (packages/agent-protocol/storage): every scenario
// (none skipped), every chat-merge fixture, the positions, the equivalence of the two saves, and the
// generated argument schema.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  loadMergeCases,
  mergeCaseScenarios,
  MERGE_ORD_PATH,
} from '../../agent-protocol/storage/src/merge-cases.ts'
import { patchEquivalence } from '../../agent-protocol/storage/src/patch-equivalence.ts'
import { loadStorageScenarios } from '../../agent-protocol/storage/src/paths.ts'
import { createProcessBackend } from '../../agent-protocol/storage/src/process-backend.ts'
import { runStorageScenarios } from '../../agent-protocol/storage/src/runner.ts'
import { mergeChat, placeOrds, type MergeInput } from '../src/store-sqlite/merge.ts'
import { build, out } from '../scripts/store-schema.ts'
import { ConformanceStore } from './helpers/store-sqlite-conformance.ts'

const root = mkdtempSync(join(tmpdir(), 'store-contract-'))
let made = 0
const fresh = async (): Promise<ConformanceStore & { name: string }> => {
  made += 1
  const store = await ConformanceStore.open(join(root, `s${made}`, 'store.db'))
  return Object.assign(store, { name: 'sqlite' })
}

test.after(() => rmSync(root, { recursive: true, force: true }))

test('every scenario of the contract passes, none skipped', async () => {
  const scenarios = loadStorageScenarios()
  assert.ok(scenarios.length >= 31, `${scenarios.length} scenarios`)
  const reports = await runStorageScenarios(fresh, scenarios)
  assert.deepEqual(
    reports.filter((r) => !r.ok || r.skipped !== undefined),
    [],
  )
})

test('every chat-merge fixture, saved through messages.saveChat', async () => {
  const scenarios = mergeCaseScenarios()
  assert.ok(scenarios.length > 10)
  const reports = await runStorageScenarios(fresh, scenarios)
  assert.deepEqual(
    reports.filter((r) => !r.ok),
    [],
  )
})

test('the merge rules give what every fixture says, and the positions of ord.json', () => {
  for (const c of loadMergeCases().merge) {
    const got = mergeChat(c.input as unknown as MergeInput)
    assert.deepEqual({ merged: got.merged, record: got.record }, c.output, c.name)
  }
  const { cases } = JSON.parse(readFileSync(MERGE_ORD_PATH, 'utf8')) as {
    cases: { name: string; have: (number | null)[]; ords: number[]; renumbered: boolean }[]
  }
  assert.ok(cases.length > 10)
  for (const c of cases) {
    assert.deepEqual(placeOrds(c.have), { ords: c.ords, renumbered: c.renumbered }, c.name)
  }
})

test('messages.patchChat leaves the rows messages.saveChat leaves, over random turns', async () => {
  const total = { patched: 0, stale: 0, whole: 0 }
  for (let seed = 1; seed <= 12; seed += 1) {
    const open: ConformanceStore[] = []
    const r = await patchEquivalence(
      async () => {
        const store = await fresh()
        open.push(store)
        return store
      },
      seed,
      30,
    )
    for (const store of open) await store.close()
    assert.deepEqual(r.failures, [], `seed ${seed}`)
    total.patched += r.patched
    total.stale += r.stale
    total.whole += r.whole
  }
  assert.ok(total.patched > 150 && total.stale > 10 && total.whole > 0, JSON.stringify(total))
})

// The same scenarios through the harness over stdio, as the Dart interop test and a person run it.
test('the stdio harness serves the contract', async () => {
  const harness = fileURLToPath(new URL('./helpers/store-sqlite-harness.ts', import.meta.url))
  const scenarios = loadStorageScenarios().filter((s) =>
    ['schema-open', 'blobs-lifecycle', 'notices'].includes(s.name),
  )
  assert.equal(scenarios.length, 3)
  const reports = await runStorageScenarios(
    () =>
      createProcessBackend(process.execPath, [
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        harness,
      ]),
    scenarios,
  )
  assert.deepEqual(
    reports.filter((r) => !r.ok || r.skipped !== undefined),
    [],
  )
})

test('the generated argument schema is current', () => {
  assert.equal(readFileSync(out, 'utf8').replaceAll('\r\n', '\n'), build())
})
