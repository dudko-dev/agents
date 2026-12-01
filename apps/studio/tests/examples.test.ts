// Every example the Studio offers is a pipeline the engine runs and a document the format keeps:
// checked by both validators, its tools ones the in-browser mode has, its card complete.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validatePipeline } from '@dudko.dev/agent-web'
import { validatePipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { EXAMPLES, exampleDocument } from '../src/examples.ts'

const TOOLS = new Set(['files', 'images', 'search', 'deploy'])

test('eight examples, each a job with a question, a deliverable and a sample input', () => {
  assert.equal(EXAMPLES.length, 8)
  assert.equal(new Set(EXAMPLES.map((e) => e.id)).size, EXAMPLES.length)
  for (const e of EXAMPLES) {
    assert.ok(e.question.length > 20, e.id)
    assert.ok(e.deliverable.length > 20, e.id)
    assert.ok(e.request.length > 80, e.id)
    assert.match(e.request, /fictional/, `${e.id}: the sample says it is fictional`)
  }
})

for (const e of EXAMPLES) {
  test(`${e.id}: the engine and the format accept it; its tools exist here`, () => {
    const checked = validatePipeline(e.definition)
    assert.deepEqual(checked.errors, [], e.id)
    const doc = validatePipelineDocument(exampleDocument(e))
    assert.ok(doc.ok, `${e.id}: ${JSON.stringify(doc.ok ? [] : doc.errors)}`)
    for (const n of e.definition.nodes) {
      for (const t of n.tools ?? []) assert.ok(TOOLS.has(t), `${e.id}/${n.id}: ${t}`)
      assert.ok((n.instructions ?? '').length > 80, `${e.id}/${n.id}: a real prompt`)
    }
  })
}

test('the website generator is the chain of nine, with a review loop, tests and a human deploy', () => {
  const site = EXAMPLES.find((e) => e.id === 'website')!.definition
  assert.deepEqual(
    site.nodes.map((n) => n.id),
    [
      'idea',
      'elaboration',
      'design',
      'interfaces',
      'product',
      'review',
      'testing',
      'deploy',
      'verify',
    ],
  )
  assert.deepEqual(site.nodes.find((n) => n.id === 'deploy')!.tools, ['deploy'])
  const back = site.edges.filter((e) => e.from === 'review' || e.from === 'testing')
  assert.ok(back.some((e) => e.to === 'product' && e.when?.kind === 'route'))
  assert.ok(back.some((e) => e.to === 'design'))
  assert.ok(back.some((e) => e.from === 'testing' && e.to === 'product'))
  assert.ok((site.limits?.maxNodeVisits ?? 0) >= 2)
})
