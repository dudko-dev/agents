import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  STUDIO_HANDOFF_KEY,
  STUDIO_HANDOFF_MAX_AGE_MS,
  STUDIO_HANDOFF_MAX_CHARS,
  definitionToDocument,
  takeStudioHandoff,
  writeStudioHandoff,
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
