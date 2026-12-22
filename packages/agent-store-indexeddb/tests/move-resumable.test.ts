// A run the move flags as resumable must be one the core's `resolveResume` accepts: the same table,
// asked of both. (The e2e twin, `e2e/move.spec.ts`, runs the same cases through a real move.)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canResume } from '../src/move/handlers.ts'

// The core's own rule, loaded from its source by a path in a variable: this package's strict
// `tsc` must not type-check another package's files (they have their own settings).
const CORE = '../../agent-web/src/agent/persistence.ts'
const { resolveResume } = (await import(CORE)) as {
  resolveResume: (
    persistence: { loadRun: (runId: string) => Promise<never> },
    runId: string,
  ) => Promise<unknown>
}

const base = (): Record<string, unknown> => ({
  runId: 'r',
  startedAt: 1,
  status: 'executing',
  goal: 'g',
  sessionId: 's',
  plan: { steps: [] },
  remaining: [{ id: 's1' }],
  trace: [],
  done: [],
  findings: [],
  usage: {},
  iterations: 0,
})

const accepts = async (snapshot: Record<string, unknown>): Promise<boolean> => {
  try {
    await resolveResume({ loadRun: async () => snapshot as never }, 'r')
    return true
  } catch {
    return false
  }
}

const CASES: [string, (s: Record<string, unknown>) => void][] = [
  ['steps left', () => {}],
  ['failed with steps left', (s) => (s.status = 'failed')],
  ['cancelled with steps left', (s) => (s.status = 'cancelled')],
  ['complete', (s) => (s.status = 'complete')],
  ['no steps left', (s) => (s.remaining = [])],
  [
    'an Orchestrator run with none left',
    (s) => {
      s.remaining = []
      s.orchestrator = { graph: {}, definition: {}, visits: [] }
    },
  ],
  ['an Orchestrator run that is complete', (s) => ((s.orchestrator = {}), (s.status = 'complete'))],
  ['attempt 0', (s) => (s.attempt = 0)],
  ['attempt -1', (s) => (s.attempt = -1)],
  ['attempt 1', (s) => (s.attempt = 1)],
  ['attempt 2', (s) => (s.attempt = 2)],
  ['attempt 1.5', (s) => (s.attempt = 1.5)],
  ['attempt NaN', (s) => (s.attempt = Number.NaN)],
  ['attempt "1" (text)', (s) => (s.attempt = '1')],
  ['attempt null', (s) => (s.attempt = null)],
  ['attempt 2^53', (s) => (s.attempt = 2 ** 53)],
  ['no plan', (s) => delete s.plan],
  ['an empty plan object', (s) => (s.plan = {})],
  ['no trace', (s) => delete s.trace],
  ['trace that is not a list', (s) => (s.trace = {})],
  ['remaining that is not a list', (s) => (s.remaining = 'x')],
  ['no remaining', (s) => delete s.remaining],
]

for (const [name, change] of CASES) {
  test(`${name}: the move's flag is what resolveResume says`, async () => {
    const s = base()
    change(s)
    assert.equal(canResume(s as never), await accepts(s))
  })
}
