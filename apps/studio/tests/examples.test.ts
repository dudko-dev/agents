// Every example the Studio offers is a pipeline the engine runs and a document the format keeps:
// checked by both validators, its tools ones the in-browser mode has, its card complete.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { preparePipeline, runPipelineGraph, validatePipeline } from '@dudko.dev/agent-web'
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
  // Every fix goes back to the builder: no loop back to Design system or Interfaces, which used
  // to run them again (and pay for them) after the builder was out of visits.
  assert.ok(!back.some((e) => e.to === 'design' || e.to === 'interfaces'))
  assert.ok(back.some((e) => e.from === 'testing' && e.to === 'product'))
  assert.ok((site.limits?.maxNodeVisits ?? 0) >= 2)
})

// The website generator converges: the reviewer and the tests approve on their second visit
// unless something blocks the launch, and a reviewer that never approves ENDS the run at a limit -
// nothing runs after a capped node (it used to go on: Design and Interfaces again, paid for, with
// Product already out of visits).
const siteRun = async (route: (nodeId: string, visit: number) => string | undefined) => {
  const site = EXAMPLES.find((e) => e.id === 'website')!.definition
  const order: string[] = []
  const result = await runPipelineGraph(
    preparePipeline(site),
    async (node, input) => {
      order.push(`${node.id}#${input.visit}`)
      const picked = route(node.id, input.visit)
      return { text: `${node.id} ${input.visit}`, ...(picked ? { route: picked } : {}) }
    },
    { input: 'a site' },
  )
  return { order, result }
}

test('the website generator: a second review and a second test approve - the run reaches Deploy', async () => {
  const site = EXAMPLES.find((e) => e.id === 'website')!.definition
  assert.equal(site.limits?.onLimit, 'stop')
  for (const id of ['review', 'testing'])
    assert.match(site.nodes.find((n) => n.id === id)!.instructions ?? '', /TWO rounds at most/)
  const { order, result } = await siteRun((id, visit) =>
    id === 'review'
      ? visit === 1
        ? 'fix-product'
        : 'approved'
      : id === 'testing'
        ? visit === 1
          ? 'fail'
          : 'pass'
        : undefined,
  )
  assert.equal(result.stoppedBy, undefined)
  assert.deepEqual(order.slice(-2), ['deploy#1', 'verify#1'])
  assert.ok(result.runs <= 15, `${result.runs} node runs`)
})

test('the website generator: a reviewer that never approves ends the run at a limit, nothing after it', async () => {
  const { order, result } = await siteRun((id) => (id === 'review' ? 'fix-product' : undefined))
  assert.equal(result.stoppedBy, 'maxNodeVisits')
  // Product three times, Review three times - and then the run is over.
  assert.equal(order.filter((o) => o.startsWith('product#')).length, 3)
  assert.equal(order.at(-1), 'review#3')
  assert.ok(result.runs <= 20)
})
