// A graph the Orchestrator mode laid out, taken to Pipeline Studio ("Open in Studio" / "Download
// JSON") and saved here: it passes this executor's three checks of a save (the format, its zod
// shape, the engine) and comes back as the same graph - the node kinds under `settings.orchestrator`,
// the review loop's routes, the caps that END the run. Here it runs as a static pipeline: no graph
// editor, the nodes' tools as the definition names them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { graphToPipeline, ORCHESTRATOR_DEFAULTS, type IGraphPlan } from '@dudko.dev/agent'
import { validatePipeline } from '@dudko.dev/agent/pipeline-engine'
import {
  definitionToDocument,
  documentToDefinition,
  validatePipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { pipelineDocumentZod } from '../src/format-zod.ts'

const GRAPH: IGraphPlan = {
  thought: 'Research, draft, review, publish.',
  entry: 'research',
  nodes: [
    { id: 'research', role: 'Finds the sources', instructions: 'Find three sources.' },
    { id: 'draft', role: 'Writes the draft', instructions: 'Write it.' },
    {
      id: 'draft-review',
      role: 'Reviews the draft',
      instructions: 'Approve or send it back.',
      kind: 'review',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'publish', role: 'Publishes', instructions: 'Publish it.' },
  ],
  edges: [
    { from: 'research', to: 'draft' },
    { from: 'draft', to: 'draft-review' },
    { from: 'draft-review', to: 'draft', when: 'route', label: 'revise' },
    { from: 'draft-review', to: 'publish', when: 'route', label: 'approve' },
  ],
} as IGraphPlan

test('an Orchestrator graph saved here: the three checks pass, the graph comes back whole', () => {
  const definition = graphToPipeline(GRAPH, ORCHESTRATOR_DEFAULTS)
  const doc = definitionToDocument(definition, { name: 'graph-v1' })
  const format = validatePipelineDocument(doc)
  assert.ok(format.ok, JSON.stringify(format))
  const shape = pipelineDocumentZod.safeParse(doc)
  assert.ok(shape.success, shape.success ? '' : JSON.stringify(shape.error.issues))
  const back = documentToDefinition(format.document)
  assert.deepEqual(validatePipeline(back).errors, [])
  assert.equal(back.entry, 'research')
  assert.deepEqual(
    back.nodes.map((n) => [n.id, (n.settings?.orchestrator as { kind?: string })?.kind]),
    [
      ['research', 'agent'],
      ['draft', 'agent'],
      ['draft-review', 'review'],
      ['publish', 'agent'],
    ],
  )
  assert.deepEqual(
    back.nodes.find((n) => n.id === 'draft-review')?.routes?.map((r) => r.label),
    ['approve', 'revise'],
  )
  // A cap ends the run: the limits it was laid out with travel with it.
  assert.equal(back.limits?.onLimit, 'stop')
  assert.equal(back.limits?.maxNodeVisits, ORCHESTRATOR_DEFAULTS.maxNodeVisits)
})
