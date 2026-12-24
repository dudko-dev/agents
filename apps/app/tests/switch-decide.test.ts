// The start's decision (`src/switch/decide.ts`): every combination of what a start can find,
// against the table of the design, those believed impossible included.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decide, type Flag, type Found, type OldData, type Plan } from '../src/switch/decide.ts'

const FLAGS: Flag[] = ['none', 'moving', 'moved']
const STORES: Found['store'][] = [null, { marker: false }, { marker: true }]
const bools = [false, true]
const OLDS: OldData[] = bools.flatMap((raised) =>
  bools.flatMap((previous) => bools.map((records) => ({ raised, previous, records }))),
)

const all: Found[] = FLAGS.flatMap((flag) =>
  STORES.flatMap((store) =>
    OLDS.flatMap((old) => bools.map((left) => ({ flag, store, old, left }))),
  ),
)

const versions = ({ raised, previous }: OldData): string =>
  raised ? (previous ? 'mixed' : 'raised') : previous ? 'previous' : 'none'

const name = (f: Found): string =>
  `${f.flag}, store ${f.store === null ? 'will not open' : f.store.marker ? 'with the marker' : 'without'}, ` +
  `old ${versions(f.old)}${f.old.records ? ' with records' : ''}${f.left ? ', keys or settings left' : ''}`

/** One row of the table: what it matches, and what a start does there. */
interface Row {
  says: string
  when: (f: Found) => boolean
  plan: Plan
}

const marker = (f: Found) => f.store?.marker === true
const noMarker = (f: Found) => f.store !== null && !f.store.marker
const wontOpen = (f: Found) => f.store === null

// In the order they are read: the first that matches.
const TABLE: Row[] = [
  // The new store will not open.
  { says: 'moved, will not open', when: (f) => wontOpen(f) && f.flag === 'moved', plan: 'error' },
  { says: 'moving, will not open', when: (f) => wontOpen(f) && f.flag === 'moving', plan: 'old' },
  {
    says: 'no note, will not open, raised',
    when: (f) => wontOpen(f) && f.old.raised,
    plan: 'error',
  },
  { says: 'no note, will not open, previous or none', when: wontOpen, plan: 'old' },
  // With the marker.
  {
    says: 'marker, recreated at the previous version',
    when: (f) => marker(f) && f.old.previous,
    plan: 'ask-wiped',
  },
  {
    says: 'no note, marker, no old database, no keys and no settings',
    when: (f) => marker(f) && f.flag === 'none' && !f.old.raised && !f.left,
    plan: 'ask-wiped',
  },
  { says: 'marker', when: marker, plan: 'new' },
  // Without the marker.
  {
    says: 'moved, the marker gone, old records',
    when: (f) => noMarker(f) && f.flag === 'moved' && f.old.records,
    plan: 'ask-copy',
  },
  {
    says: 'moved, the marker gone, nothing old',
    when: (f) => noMarker(f) && f.flag === 'moved',
    plan: 'gone',
  },
  {
    says: 'no note, raised and empty',
    when: (f) => noMarker(f) && f.flag === 'none' && f.old.raised && !f.old.records,
    plan: 'gone',
  },
  {
    says: 'a new install, a first move, or a move that was cut short',
    when: noMarker,
    plan: 'move',
  },
]

describe('the start of a build with the storage switch', () => {
  test('every combination has a row, and does what the row says', () => {
    assert.equal(all.length, 3 * 3 * 8 * 2)
    for (const found of all) {
      const row = TABLE.find((r) => r.when(found))
      assert.ok(row, name(found))
      assert.equal(decide(found), row.plan, `${name(found)} (${row.says})`)
    }
    for (const row of TABLE)
      assert.ok(
        all.some((f) => TABLE.find((r) => r.when(f)) === row),
        `no combination reaches "${row.says}"`,
      )
  })

  test('the old data is never used once the move is known to be complete', () => {
    for (const found of all) {
      const complete = found.flag === 'moved' || found.store?.marker === true
      if (complete) assert.notEqual(decide(found), 'old', name(found))
    }
  })

  // A start does not count the old records where the marker is (`probeOld`).
  test('with the marker, whether the old data has records changes nothing', () => {
    for (const found of all)
      if (found.store?.marker === true)
        assert.equal(
          decide({ ...found, old: { ...found.old, records: !found.old.records } }),
          decide(found),
          name(found),
        )
  })

  test('nothing is moved where a marker is, or was', () => {
    for (const found of all)
      if (found.flag === 'moved' || found.store?.marker === true)
        assert.notEqual(decide(found), 'move', name(found))
  })

  test('a new install moves (nothing), and a marker is then the new store', () => {
    const nothing: OldData = { raised: false, previous: false, records: false }
    assert.equal(
      decide({ flag: 'none', store: { marker: false }, old: nothing, left: false }),
      'move',
    )
    assert.equal(
      decide({
        flag: 'moved',
        store: { marker: true },
        old: { ...nothing, raised: true },
        left: false,
      }),
      'new',
    )
  })
})
