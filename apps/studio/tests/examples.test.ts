// Every example the Studio offers is a pipeline the engine runs and a document the format keeps:
// checked by both validators, its tools ones the in-browser mode has, its card complete.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  preparePipeline,
  renderPipelineNodeInput,
  runPipelineGraph,
  validatePipeline,
} from '@dudko.dev/agent-web'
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
  assert.ok(back.some((e) => e.to === 'interfaces'))
  assert.ok(back.some((e) => e.from === 'testing' && e.to === 'product'))
  assert.ok((site.limits?.maxNodeVisits ?? 0) >= 2)
})

// The website generator: a reviewer and tests that approve on their second visit reach Deploy, and
// a reviewer that never approves ENDS the run at a limit - nothing runs after a capped node (the
// engine's default went on: Design and Interfaces again, paid for, with Product out of visits).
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
  assert.ok(result.runs <= 30)
})

// The website generator on a real model (Haiku 5.5, Studio, 2026-12): Review sent the work back on
// each of its three visits - fix-product, fix-product, then fix-design on the third, though it had
// written "Verdict: approved" there (the route call judged the work again) - and the run stopped at
// Product's cap with nothing tested or deployed. Now the engine tells a visit it is the LAST one and
// which of its routes are CLOSED, and every reviewer of the examples sends nothing back then: a
// reviewer and tests that keep finding blocking issues still reach Deploy, with them as notes.
test('the website generator: a reviewer and tests that never approve on their own reach Deploy on their last round', async () => {
  const site = EXAMPLES.find((e) => e.id === 'website')!.definition
  const order: string[] = []
  const inputs: Record<string, string> = {}
  const result = await runPipelineGraph(
    preparePipeline(site),
    async (node, input) => {
      order.push(`${node.id}#${input.visit}`)
      const text = renderPipelineNodeInput(input)
      inputs[`${node.id}#${input.visit}`] = text
      // As the model was told: on the last round, the forward route.
      const lastRound = /its LAST visit/.test(text) || /Closed routes/.test(text)
      const route =
        node.id === 'review'
          ? lastRound
            ? 'approved'
            : input.visit === 2
              ? 'fix-design'
              : 'fix-product'
          : node.id === 'testing'
            ? lastRound
              ? 'pass'
              : 'fail'
            : undefined
      return { text: `${node.id} ${input.visit}`, ...(route ? { route } : {}) }
    },
    { input: 'a site' },
  )
  assert.equal(result.stoppedBy, undefined, order.join(' '))
  assert.deepEqual(order.slice(-3), ['testing#1', 'deploy#1', 'verify#1'])
  assert.match(inputs['review#3'], /of at most 3: its LAST visit/)
  // Product has had its three visits: the tests' "fail" is closed, and they are told so.
  assert.match(inputs['testing#1'], /Closed routes - [^\n]*"fail" \(to Product\)/)
  // Each example's reviewers and testers are told what to do then.
  for (const e of EXAMPLES) {
    for (const n of e.definition.nodes.filter((x) => (x.routes?.length ?? 0) >= 2)) {
      assert.match(
        n.instructions ?? '',
        /LAST visit, or lists the route .* as closed/,
        `${e.id}/${n.id}`,
      )
    }
  }
})

// ── Every example converges and makes its deliverable ────────────────────────
// The nodes that write the deliverable declare their files (`settings.outputs`, checked after each
// visit - node-tools.ts), and every reviewer reports by severity with one rule: only critical /
// high send work back.

const outputsOf = (n: { settings?: Record<string, unknown> }): string[] =>
  Array.isArray(n.settings?.outputs) ? (n.settings.outputs as string[]) : []

// Nodes that write files whose names they cannot know beforehand (generated images).
const FREE_NAMES = new Set(['launch/cover', 'explainer/illustrator'])

for (const e of EXAMPLES) {
  test(`${e.id}: every node that writes files declares them, and plans them first`, () => {
    for (const n of e.definition.nodes) {
      const writes = (n.tools ?? []).includes('files') && /fs_write/.test(n.instructions ?? '')
      if (!writes) continue
      assert.match(n.instructions ?? '', /FIRST step is the plan of the files/, `${e.id}/${n.id}`)
      if (FREE_NAMES.has(`${e.id}/${n.id}`) || n.routes?.length) continue
      const outputs = outputsOf(n)
      assert.ok(outputs.length > 0, `${e.id}/${n.id} declares the files it writes`)
      for (const p of outputs) {
        assert.match(p, /^\/[\w./-]+$/, `${e.id}/${n.id}: ${p}`)
        assert.ok((n.instructions ?? '').includes(p.split('/').pop()!), `${e.id}/${n.id}: ${p}`)
      }
    }
  })

  test(`${e.id}: its reviewers grade by severity, and only critical / high block`, () => {
    for (const n of e.definition.nodes.filter((n) => (n.routes?.length ?? 0) >= 2)) {
      const text = n.instructions ?? ''
      for (const s of ['critical', 'high', 'medium', 'low', 'suggestion'])
        assert.ok(text.includes(s), `${e.id}/${n.id}: ${s}`)
      assert.match(text, /ONLY for critical or high/, `${e.id}/${n.id}`)
      // The route that approves says what decides it, for the route call.
      assert.match(n.routes![0].description ?? '', /no critical or high finding is left/)
    }
  })

  // A reviewer that sends the work back once and approves the next time; the triage names every
  // desk. The run ends by itself, at its end, and every node that declares files ran.
  test(`${e.id}: one round of fixes converges, and every node with a deliverable runs`, async () => {
    const ran = new Set<string>()
    const result = await runPipelineGraph(
      preparePipeline(e.definition),
      async (node, input) => {
        ran.add(node.id)
        const labels = (node.routes ?? []).map((r) => r.label)
        const route = labels.length >= 2 ? (input.visit === 1 ? labels[1] : labels[0]) : undefined
        const text =
          node.id === 'triage'
            ? 'DESK: billing\nDESK: bug\nDESK: refund\nDESK: other'
            : `${node.id} ${input.visit}`
        return { text, ...(route ? { route } : {}) }
      },
      { input: e.request },
    )
    assert.equal(result.stoppedBy, undefined, `${e.id}: ${result.stoppedBy}`)
    for (const n of e.definition.nodes)
      if (outputsOf(n).length) assert.ok(ran.has(n.id), `${e.id}/${n.id} ran`)
  })
}

test('support: the triage names desks, and every desk named runs, side by side, then one summary', async () => {
  const support = EXAMPLES.find((e) => e.id === 'support')!.definition
  const order: string[] = []
  await runPipelineGraph(
    preparePipeline(support),
    async (node) => {
      order.push(node.id)
      return { text: node.id === 'triage' ? 'DESK: bug\nDESK: other' : 'done' }
    },
    { input: 'tickets' },
  )
  assert.deepEqual(order, ['triage', 'bug', 'other', 'summary'])
  // No desk named: the product desk takes them.
  const none: string[] = []
  await runPipelineGraph(
    preparePipeline(support),
    async (node) => {
      none.push(node.id)
      return { text: 'no lines' }
    },
    { input: 'tickets' },
  )
  assert.deepEqual(none, ['triage', 'other', 'summary'])
})
