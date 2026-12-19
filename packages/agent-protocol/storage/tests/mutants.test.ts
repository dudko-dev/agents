// A scenario that nothing can fail checks nothing. The reference can be told to break one rule of
// the contract at a time (`faults`); every such mutant must fail at least the scenarios named
// here, so a rule that loses its scenario is noticed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBackend, type MemoryFault } from '../reference/memory.ts'
import { loadStorageScenarios } from '../src/paths.ts'
import { runStorageScenarios } from '../src/runner.ts'

// mutant -> a scenario that must catch it
const CAUGHT_BY: Record<MemoryFault, string> = {
  noRevive: 'chats-tombstone',
  ignoreGrace: 'blobs-gc-grace',
  graceInclusive: 'blobs-gc-grace',
  refreshGraceOnBegin: 'blobs-gc-grace',
  refreshGraceOnPut: 'blobs-gc-grace',
  renameBumpsContent: 'chats-list-order',
  offsetCursor: 'cursors',
  nonAtomic: 'crash-mid-write',
  keepRefOnReplace: 'blobs-lifecycle',
  vectorsIgnoreModel: 'search-index-vectors',
  utf16Order: 'files-catalogue',
  globalSeq: 'owners-and-sequence',
  collectKeepsIncomplete: 'crash-mid-write',
  commitSkipsHash: 'blobs-lifecycle',
  deleteKeepsRefs: 'blobs-gc-grace',
  seqOnNoop: 'owners-and-sequence',
}

test('every deliberately wrong variant of the reference is caught by the scenario that guards the rule', async () => {
  const scenarios = loadStorageScenarios()
  for (const [fault, scenario] of Object.entries(CAUGHT_BY) as [MemoryFault, string][]) {
    const reports = await runStorageScenarios(
      () => createMemoryBackend({ faults: [fault] }),
      scenarios,
    )
    const failed = reports.filter((r) => !r.ok).map((r) => r.scenario)
    assert.ok(
      failed.includes(scenario),
      `${fault}: expected ${scenario} to fail, failed: ${failed.join(', ') || 'none'}`,
    )
  }
})
