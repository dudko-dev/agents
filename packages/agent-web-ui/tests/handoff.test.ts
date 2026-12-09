import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  STUDIO_HANDOFF_KEY,
  STUDIO_HANDOFF_MAX_AGE_MS,
  STUDIO_HANDOFF_MAX_CHARS,
  STUDIO_HANDOFF_PREFIX,
  definitionToDocument,
  isStudioHandoffId,
  newStudioHandoffId,
  studioHandoffKey,
  sweepStudioHandoffs,
  takeStudioHandoff,
  takeStudioHandoffById,
  writeStudioHandoff,
  writeStudioHandoffById,
  type HandoffStorage,
} from '../dist/pipeline-format.js'

// "Open in Studio": a pipeline document handed between two pages of one origin through its shared
// storage. A boundary between pages: each guard has a test (mutation-checked).

const store = (): HandoffStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
}
const doc = () =>
  definitionToDocument(
    {
      version: 1,
      name: 'orchestrator',
      entry: 'a',
      nodes: [{ id: 'a', name: 'A', instructions: 'Do a.' }],
      edges: [],
    },
    { name: 'graph-v1' },
  )

test('handoff: written, taken once, then gone', () => {
  const s = store()
  assert.equal(writeStudioHandoff(s, doc(), 1000), true)
  const taken = takeStudioHandoff(s, 2000)
  assert.equal(taken?.name, 'graph-v1')
  assert.equal(s.data.has(STUDIO_HANDOFF_KEY), false)
  assert.equal(takeStudioHandoff(s, 2000), undefined)
})

test('handoff: a stale document is dropped unread; one from the future too', () => {
  const s = store()
  writeStudioHandoff(s, doc(), 1000)
  assert.equal(takeStudioHandoff(s, 1000 + STUDIO_HANDOFF_MAX_AGE_MS + 1), undefined)
  assert.equal(s.data.has(STUDIO_HANDOFF_KEY), false, 'removed all the same')
  writeStudioHandoff(s, doc(), 5000)
  assert.equal(takeStudioHandoff(s, 1000), undefined)
})

test('handoff: what is taken is validated - a forged record, a secret value', () => {
  const s = store()
  s.setItem(STUDIO_HANDOFF_KEY, '{not json')
  assert.equal(takeStudioHandoff(s, 1), undefined)
  s.setItem(STUDIO_HANDOFF_KEY, JSON.stringify({ at: 1, document: { format: 'nope' } }))
  assert.equal(takeStudioHandoff(s, 1), undefined)
  const secret = doc()
  secret.nodes[0].instructions = 'use sk-A1b2C3d4E5f6G7h8I9j0kLmN'
  assert.equal(writeStudioHandoff(s, secret, 1), false, 'never written')
  s.setItem(STUDIO_HANDOFF_KEY, JSON.stringify({ at: 1, document: secret }))
  assert.equal(takeStudioHandoff(s, 1), undefined, 'nor taken')
})

test('handoff: too big, or a storage that refuses - false, nothing thrown', () => {
  const s = store()
  const big = doc()
  big.nodes[0].instructions = 'word '.repeat(STUDIO_HANDOFF_MAX_CHARS / 4)
  assert.equal(writeStudioHandoff(s, big, 1), false)
  const full: HandoffStorage = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('quota')
    },
    removeItem: () => undefined,
  }
  assert.equal(writeStudioHandoff(full, doc(), 1), false)
  assert.equal(takeStudioHandoff(full, 1), undefined)
})

// ── A slot per handoff (the app's "Open in Studio" opens /studio/import/<id>) ──────────────────

/** A storage with `length` / `key`, as localStorage has them. */
const listed = () => {
  const s = store()
  Object.defineProperty(s, 'length', { get: () => s.data.size })
  return Object.assign(s as typeof s & { readonly length: number }, {
    key: (i: number) => [...s.data.keys()][i] ?? null,
  })
}
const ID_A = '0b6f2f8e-3c1d-4e5a-9f7b-2a1c3d4e5f60'
const ID_B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

test("handoff by id: two handoffs never take each other's document", () => {
  const s = listed()
  const a = doc()
  const b = definitionToDocument(
    {
      version: 1,
      name: 'orchestrator',
      entry: 'b',
      nodes: [{ id: 'b', name: 'B', instructions: 'Do b.' }],
      edges: [],
    },
    { name: 'graph-v2' },
  )
  assert.equal(writeStudioHandoffById(s, ID_A, a, 1000), true)
  assert.equal(writeStudioHandoffById(s, ID_B, b, 1000), true)
  assert.equal(s.data.has(`${STUDIO_HANDOFF_PREFIX}${ID_A}`), true)
  assert.equal(takeStudioHandoffById(s, ID_B, 2000)?.name, 'graph-v2')
  assert.equal(takeStudioHandoffById(s, ID_B, 2000), undefined, 'taken once')
  assert.equal(takeStudioHandoffById(s, ID_A, 2000)?.name, 'graph-v1')
  assert.equal(s.data.size, 0)
  // The single slot is neither written nor read by the id functions.
  assert.equal(s.data.has(STUDIO_HANDOFF_KEY), false)
  writeStudioHandoff(s, a, 1000)
  assert.equal(takeStudioHandoffById(s, ID_A, 2000), undefined)
  assert.equal(takeStudioHandoff(s, 2000)?.name, 'graph-v1', 'the old slot is still readable')
})

test('guard: a handoff id is a lower-case UUID - nothing else names a slot', () => {
  assert.equal(isStudioHandoffId(ID_A), true)
  assert.equal(isStudioHandoffId(newStudioHandoffId()), true)
  for (const bad of [
    '',
    'x',
    ID_A.toUpperCase(),
    `${ID_A}/..`,
    `../${ID_A}`,
    `${ID_A}\n`,
    `${ID_A} `,
    ID_A.replaceAll('-', ''),
    `${ID_A}0`,
    '..',
    '%2e%2e',
    '<script>alert(1)</script>',
    'a'.repeat(5000),
    undefined,
    null,
    42,
  ] as unknown[]) {
    assert.equal(isStudioHandoffId(bad), false, String(bad))
    if (typeof bad === 'string') assert.equal(studioHandoffKey(bad), undefined, bad)
  }
  const s = listed()
  assert.equal(writeStudioHandoffById(s, '../x', doc(), 1), false)
  assert.equal(writeStudioHandoffById(s, '', doc(), 1), false)
  assert.equal(s.data.size, 0, 'nothing written for a bad id')
  // A bad id reads nothing, not even a key that happens to exist.
  s.data.set(`${STUDIO_HANDOFF_PREFIX}x`, JSON.stringify({ at: 1, document: doc() }))
  assert.equal(takeStudioHandoffById(s, 'x', 1), undefined)
  assert.equal(s.data.has(`${STUDIO_HANDOFF_PREFIX}x`), true, 'and removes nothing')
})

test('handoff by id: stale, forged or secret - dropped, removed all the same', () => {
  const s = listed()
  writeStudioHandoffById(s, ID_A, doc(), 1000)
  assert.equal(takeStudioHandoffById(s, ID_A, 1000 + STUDIO_HANDOFF_MAX_AGE_MS + 1), undefined)
  assert.equal(s.data.size, 0)
  s.setItem(`${STUDIO_HANDOFF_PREFIX}${ID_A}`, '{not json')
  assert.equal(takeStudioHandoffById(s, ID_A, 1), undefined)
  const secret = doc()
  secret.nodes[0].instructions = 'use sk-A1b2C3d4E5f6G7h8I9j0kLmN'
  assert.equal(writeStudioHandoffById(s, ID_A, secret, 1), false)
  s.setItem(`${STUDIO_HANDOFF_PREFIX}${ID_A}`, JSON.stringify({ at: 1, document: secret }))
  assert.equal(takeStudioHandoffById(s, ID_A, 1), undefined)
  s.setItem(`${STUDIO_HANDOFF_PREFIX}${ID_A}`, 'null')
  assert.equal(takeStudioHandoffById(s, ID_A, 1), undefined)
  assert.equal(s.data.size, 0)
})

test('handoff by id: a write clears the stale slots nobody took, and only those', () => {
  const s = listed()
  writeStudioHandoffById(s, ID_A, doc(), 1000)
  s.setItem(`${STUDIO_HANDOFF_PREFIX}junk`, 'not a record')
  s.setItem('unrelated', 'kept')
  const later = 1000 + STUDIO_HANDOFF_MAX_AGE_MS + 1
  assert.equal(writeStudioHandoffById(s, ID_B, doc(), later), true)
  assert.deepEqual([...s.data.keys()].sort(), [`${STUDIO_HANDOFF_PREFIX}${ID_B}`, 'unrelated'])
  // A fresh one stays.
  assert.equal(sweepStudioHandoffs(s, later + 1), 0)
  // A storage without `key` / `length` is left alone.
  assert.equal(sweepStudioHandoffs(store(), later), 0)
})
