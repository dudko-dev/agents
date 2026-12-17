import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { triageQuestion, type IDecisionQuestion } from '@dudko.dev/agent-web'
import {
  entailmentDistribution,
  NLI_PREMISE_CHARS,
  nliAnswer,
  nliHypotheses,
  nliPremise,
} from '../src/device-models/nli.ts'
import {
  DEVICE_DECISION_THRESHOLD,
  DEVICE_DECISION_THRESHOLD_FP16,
  deviceDecisionThresholdOf,
} from '../src/device-models/decision-threshold.ts'

// The Decisions role on this device: the zero-shot NLI classifier's premise, hypotheses and
// distribution (pure), and - with DEVICE_DECISION_LIVE=<folder of the pinned files> - its REAL
// weights on the labelled set (`fixtures/decision-device/questions.json`): the accuracy, and the
// threshold the app uses held to what was measured - for the 8-bit weights, or with
// DEVICE_DECISION_DTYPE=fp16 the float16 ones (their own threshold). Never downloads anything.

const SET = JSON.parse(
  readFileSync(new URL('./fixtures/decision-device/questions.json', import.meta.url), 'utf8'),
) as Record<'triage' | 'replan', { label: string; context: string }[]>

const replanQuestion = (context: string): IDecisionQuestion => ({
  id: 'replan',
  prompt: 'What should happen next?',
  options: [{ id: 'continue' }, { id: 'finish' }, { id: 'revise' }],
  context,
})

test('nli: the triage premise is the request, any other the END of its context, bounded', () => {
  const q = triageQuestion('Tools the agent has: fs_read\n\nThe request:\nHello there')
  assert.equal(nliPremise(q), 'Hello there')
  const long = 'x'.repeat(NLI_PREMISE_CHARS) + 'THE END'
  assert.ok(nliPremise(replanQuestion(long)).endsWith('THE END'))
  assert.equal(nliPremise(replanQuestion(long)).length, NLI_PREMISE_CHARS)
  // A route's question: its own context, no marker read.
  assert.equal(
    nliPremise({ id: 'route', prompt: 'p', options: [], context: 'The request: a' }),
    'The request: a',
  )
})

test('nli: the agent questions as statements, a route by its descriptions', () => {
  assert.deepEqual(nliHypotheses(triageQuestion('c')).length, 2)
  assert.match(nliHypotheses(triageQuestion('c'))[1]!, /several different tasks/)
  assert.deepEqual(
    nliHypotheses({
      id: 'route',
      prompt: 'p',
      options: [{ id: 'approve', description: 'The draft is good.' }, { id: 'revise' }],
    }),
    ['The draft is good.', 'revise'],
  )
})

test('nli: the distribution is a softmax over the options; the answer its argmax', () => {
  const p = entailmentDistribution([2, 0])
  assert.ok(Math.abs(p[0]! + p[1]! - 1) < 1e-12)
  assert.ok(Math.abs(p[0]! - 1 / (1 + Math.exp(-2))) < 1e-12)
  assert.throws(() => entailmentDistribution([]))
  assert.throws(() => entailmentDistribution([1, Number.NaN]))
  assert.deepEqual(nliAnswer(triageQuestion('c'), [0.3, 0.7]), { choice: 'plan', confidence: 0.7 })
  assert.throws(() => nliAnswer(triageQuestion('c'), [1]))
})

const live = process.env.DEVICE_DECISION_LIVE
const dtype = process.env.DEVICE_DECISION_DTYPE === 'fp16' ? 'fp16' : 'q8'

test("nli: a threshold per weights file, the 8-bit one the app's", () => {
  assert.equal(deviceDecisionThresholdOf('q8'), DEVICE_DECISION_THRESHOLD)
  assert.equal(DEVICE_DECISION_THRESHOLD, 0.7)
  assert.equal(deviceDecisionThresholdOf('fp16'), DEVICE_DECISION_THRESHOLD_FP16)
  assert.equal(DEVICE_DECISION_THRESHOLD_FP16, 0.995)
})

test(
  'nli live: the real weights on the labelled set, and the threshold the app uses',
  { skip: !live },
  async () => {
    const { loadNli } = await import('./helpers/nli-live.ts')
    const nli = await loadNli(live as string, dtype)
    const rows: { kind: string; right: boolean; p: number }[] = []
    for (const kind of ['triage', 'replan'] as const) {
      for (const item of SET[kind]) {
        const q = kind === 'triage' ? triageQuestion(item.context) : replanQuestion(item.context)
        const answer = nliAnswer(
          q,
          await nli({ ...q, context: item.context, options: [...q.options] }),
        )
        rows.push({ kind, right: answer.choice === item.label, p: answer.confidence })
      }
    }
    const report = (kind: string, threshold: number) => {
      const all = rows.filter((r) => r.kind === kind)
      const used = all.filter((r) => r.p >= threshold)
      const right = used.filter((r) => r.right).length
      return {
        kind,
        threshold,
        all: all.length,
        used: used.length,
        right,
        accuracy: used.length ? right / used.length : 1,
      }
    }
    for (const kind of ['triage', 'replan'])
      for (const t of [0, 0.5, 0.6, 0.7, 0.8, 0.9, 0.94, 0.99, deviceDecisionThresholdOf(dtype)])
        console.log(JSON.stringify({ dtype, ...report(kind, t) }))
    // At the app's threshold for these weights the answers USED are right at least 90 % of the time.
    for (const kind of ['triage', 'replan']) {
      const r = report(kind, deviceDecisionThresholdOf(dtype))
      assert.ok(r.accuracy >= 0.9, JSON.stringify(r))
    }
  },
)
