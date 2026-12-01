// A loop the limits bound is information, not a warning: what the editor shows of the core's check.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PIPELINE_LIMITS,
  validatePipeline,
  type PipelineDefinition,
  type PipelineValidation,
} from '@dudko.dev/agent-web'
import { defaultPipelineLabels, pipelineIssueView, pipelineLoopBound } from '../dist/pipeline.js'

const loop = (limits?: PipelineDefinition['limits']): PipelineDefinition => ({
  version: 1,
  entry: 'writer',
  nodes: [
    { id: 'writer', instructions: 'Write it.' },
    {
      id: 'reviewer',
      instructions: 'Review it.',
      routes: [{ label: 'approved' }, { label: 'revise' }],
    },
    { id: 'publisher', instructions: 'Publish it.' },
  ],
  edges: [
    { id: 'e0', from: 'writer', to: 'reviewer' },
    { id: 'e1', from: 'reviewer', to: 'publisher', when: { kind: 'route', label: 'approved' } },
    { id: 'e2', from: 'reviewer', to: 'writer', when: { kind: 'route', label: 'revise' } },
  ],
  ...(limits ? { limits } : {}),
})

test('a loop bounded by the limits it sets is a note with that bound, not a warning', () => {
  const def = loop({ maxNodeVisits: 3, maxRuns: 30 })
  const checked = validatePipeline(def)
  assert.deepEqual(
    checked.warnings.map((w) => w.code),
    ['cycle'],
    'the core still reports the cycle',
  )
  const view = pipelineIssueView(def, checked)
  assert.deepEqual(view.warnings, [])
  assert.equal(view.notes.length, 1)
  assert.equal(view.notes[0]!.kind, 'loop-bounded')
  assert.equal(view.notes[0]!.maxNodeVisits, 3)
  assert.equal(view.notes[0]!.maxRuns, 30)
  assert.equal(view.notes[0]!.issue, checked.warnings[0])
  assert.equal(
    defaultPipelineLabels.loopBounded(3, 30),
    'Has loops — bounded by 3 visits per node and 30 node runs in total',
  )
})

test('with no limits set, the engine defaults bound it - still a note', () => {
  const def = loop()
  const view = pipelineIssueView(def, validatePipeline(def))
  assert.deepEqual(view.warnings, [])
  assert.equal(view.notes[0]!.maxNodeVisits, PIPELINE_LIMITS.maxNodeVisits)
  assert.equal(view.notes[0]!.maxRuns, PIPELINE_LIMITS.maxRuns)
})

test('guard: a loop with no finite bound stays a warning', () => {
  // A host's own check on a definition the core's caps do not reach.
  const cycle = { code: 'cycle', message: 'the pipeline has a loop', nodeId: 'writer' }
  const validation: PipelineValidation = { ok: true, errors: [], warnings: [cycle] }
  for (const limits of [
    { maxNodeVisits: Number.POSITIVE_INFINITY },
    { maxRuns: Number.POSITIVE_INFINITY },
    { maxNodeVisits: 0 },
    { maxRuns: 2.5 },
  ]) {
    const def = loop(limits)
    assert.equal(pipelineLoopBound(def), undefined, JSON.stringify(limits))
    const view = pipelineIssueView(def, validation)
    assert.deepEqual(view.warnings, [cycle], JSON.stringify(limits))
    assert.deepEqual(view.notes, [])
  }
})

test('only the cycle moves: other warnings and every error stay as they are', () => {
  const unreachable = { code: 'unreachable', message: 'node "x" cannot be reached', nodeId: 'x' }
  const cycle = { code: 'cycle', message: 'loop', nodeId: 'writer' }
  const error = { code: 'edge.to', message: 'no such node' }
  const view = pipelineIssueView(loop(), {
    ok: false,
    errors: [error],
    warnings: [unreachable, cycle],
  })
  assert.deepEqual(view.errors, [error])
  assert.deepEqual(view.warnings, [unreachable])
  assert.deepEqual(
    view.notes.map((n) => n.issue),
    [cycle],
  )
})
