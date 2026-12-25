// A scenario that nothing can fail checks nothing. The reference can be told to break one rule of
// the contract at a time (`faults`); every such mutant must fail at least the scenarios named
// here, so a rule that loses its scenario is noticed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBackend, type MemoryFault } from '../reference/memory.ts'
import { mergeCaseScenarios } from '../src/merge-cases.ts'
import { loadStorageScenarios } from '../src/paths.ts'
import { runStorageScenarios } from '../src/runner.ts'

// mutant -> a scenario that must catch it
const CAUGHT_BY: Record<MemoryFault, string> = {
  noRevive: 'chats-tombstone',
  ignoreGrace: 'blobs-gc-grace',
  graceInclusive: 'blobs-gc-grace',
  graceFromCreated: 'blobs-gc-grace',
  noTouchOnBegin: 'blobs-gc-grace',
  noTouchOnPutPart: 'blobs-gc-grace',
  noTouchOnCommit: 'blobs-gc-grace',
  noTouchOnPut: 'blobs-gc-grace',
  noTouchOnRelease: 'blobs-gc-grace',
  renameBumpsContent: 'chats-list-order',
  renameTombstone: 'chats-tombstone',
  offsetCursor: 'cursors',
  cursorIgnoresArgs: 'cursors',
  cursorIgnoresOwner: 'cursors',
  cursorIgnoresOp: 'cursors',
  nonAtomic: 'crash-mid-write',
  keepRefOnReplace: 'blobs-lifecycle',
  vectorsIgnoreModel: 'search-index-vectors',
  forgetKeepsModel: 'vectors-by-hash',
  forgetKeepsVectors: 'vectors-by-hash',
  getIgnoresModel: 'vectors-by-hash',
  utf16Order: 'files-catalogue',
  globalSeq: 'owners-and-sequence',
  collectKeepsIncomplete: 'crash-mid-write',
  collectIgnoresRefs: 'blobs-gc-grace',
  commitSkipsHash: 'blobs-lifecycle',
  commitSkipsSize: 'blobs-lifecycle',
  commitSkipsGap: 'blobs-lifecycle',
  failedCommitDropsParts: 'blobs-lifecycle',
  deleteKeepsRefs: 'blobs-gc-grace',
  seqOnNoop: 'owners-and-sequence',
  // The chat merge: by the two windows' scenario, the rows a save writes, or a fixture run as one.
  mergeNoRenumber: 'chat-merge',
  renumberFromCount: 'merge-case-renumber-past-the-highest',
  mergeAppendOnly: 'chat-merge',
  mergeUntimedPassed: 'merge-case-older-than-what-is-before-an-untimed',
  mergeEqualTimePassed: 'merge-case-equal-time-stored-first',
  mergeKnownByCount: 'merge-case-edited-copy-is-own',
  mergeNoUsageSum: 'chat-merge',
  mergeViewTitle: 'merge-case-title-follows-the-merged-chat',
  mergeViewCreatedAt: 'merge-case-created-at-source-and-content-at',
  mergeEqualIsNewer: 'merge-case-nobody-saved-since',
  mergeSavedByTime: 'chat-merge-clocks',
  mergeContentAtMovesBack: 'chat-merge-clocks',
  mergeKeepsRemote: 'merge-case-first-save',
  mergeTokenUsageOnly: 'merge-case-usage-media-and-decisions',
  mergeKeepsZeroCounters: 'merge-case-usage-media-and-decisions',
  titleKeepsControls: 'merge-case-title-control-characters',
  titleAsciiSpace: 'merge-case-title-white-space',
  titleCodePointLength: 'merge-case-title-cut',
  ordRewriteAll: 'chat-merge',
  ordNoGuard: 'chat-save-rows',
  saveRewritesUnchanged: 'chat-save-rows',
  saveKeepsDropped: 'chat-save-rows',
  saveKeepsRefsOfDropped: 'chat-save-rows',
  saveHeaderAlways: 'chat-save-rows',
  saveSkipsBlobCheck: 'chat-save-rows',
  saveDropsLegacyKey: 'chat-save-rows',
  patchIgnoresSince: 'chat-patch',
  patchAfterUnchecked: 'chat-patch',
  patchKeepsRemoved: 'chat-patch',
  patchKeepsRefsOfRemoved: 'chat-patch',
  patchRewritesUnchanged: 'chat-patch',
  countsDeletedMessages: 'chat-patch',
  contentAtOverwrites: 'messages-order',
  refusedStillWorks: 'schema-open',
  putDropsLegacyKey: 'legacy-keys',
  listIgnoresSession: 'runs-journal',
  toOrdInclusive: 'messages-order',
  // A tombstone holds nothing but its key, and the scrub of old ones.
  'keepsTombstone:chats': 'tombstone-blank',
  'keepsTombstone:messages': 'tombstone-blank',
  'keepsTombstone:runs': 'tombstone-blank',
  'keepsTombstone:files': 'tombstone-blank',
  'keepsTombstone:skills': 'tombstone-blank',
  'keepsTombstone:lessons': 'tombstone-blank',
  'keepsTombstone:memory_facts': 'tombstone-blank',
  'keepsTombstone:kv': 'tombstone-blank',
  tombstoneDropsLegacyKey: 'tombstone-blank',
  scrubTouchesLive: 'tombstone-scrub',
  scrubStamps: 'tombstone-scrub',
  scrubOneOwner: 'tombstone-scrub',
  scrubIgnoresLimit: 'tombstone-scrub',
  scrubStopsAtTable: 'tombstone-scrub',
  // The session of a deleted chat.
  chatDeleteKeepsSession: 'chat-delete-session',
  chatDeleteTakesLongerIds: 'chat-delete-session',
  chatDeleteTakesEveryOwner: 'chat-delete-session',
  noopDeleteTakesSession: 'chat-delete-session',
  scrubKeepsSessions: 'chat-delete-session',
  scrubTakesSessionOfNoChat: 'chat-delete-session',
  scrubTakesSessionOfLiveChat: 'chat-delete-session',
  scrubJudgesByAnyOwner: 'chat-delete-session',
}

test('every deliberately wrong variant of the reference is caught by the scenario that guards the rule', async () => {
  const scenarios = [...loadStorageScenarios(), ...mergeCaseScenarios()]
  for (const [fault, scenario] of Object.entries(CAUGHT_BY) as [MemoryFault, string][]) {
    // Only the scenario named (each has a backend of its own): all of them for every fault takes a
    // slow runner longer than a test is given.
    const reports = await runStorageScenarios(
      () => createMemoryBackend({ faults: [fault] }),
      scenarios.filter((s) => s.name === scenario),
    )
    assert.ok(
      reports.some((r) => r.scenario === scenario && !r.ok),
      `${fault}: expected ${scenario} to fail`,
    )
  }
})
