import assert from 'node:assert/strict'
import { test } from 'node:test'
import { current, judge, watch } from '../../.claude/skills/ship-changes/scripts/watch-ci.mjs'

let ids = 100
const step = (conclusion) => ({ conclusion })
const job = (name, conclusion, steps = conclusion ? [step(conclusion)] : [], at = 1) => ({
  id: ++ids,
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion: conclusion ?? null,
  steps,
  completed_at: conclusion ? new Date(at * 1000).toISOString() : null,
})
const run = (id, conclusion, name = 'CI', workflow = name) => ({
  id,
  name,
  workflow_id: workflow,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion: conclusion ?? null,
  run_attempt: 1,
})
const one = (conclusion, ...jobs) => ({
  runs: [run(1, conclusion)],
  jobs: new Map([[1, jobs]]),
})

test('while the gate runs, the second stage has no job: not green', () => {
  assert.equal(judge(one(null, job('What changed', 'success'), job('Gate', null))).state, 'waiting')
  // The gate is through and the next jobs are not there yet: the run has not ended.
  assert.equal(judge(one(null, job('Gate', 'success'))).state, 'waiting')
  assert.equal(judge({ runs: [], jobs: new Map() }).state, 'waiting')
})

test('green: "CI result" succeeded and nothing of the commit is unfinished or red', () => {
  const state = one(
    'success',
    job('Gate', 'success'),
    job('Rust core', 'skipped', []),
    job('CI result', 'success'),
  )
  assert.equal(judge(state).state, 'green')
  assert.equal(judge({ ...state, checks: [{ status: 'in_progress' }] }).state, 'waiting')
  const red = { id: 9, name: 'CodeQL', status: 'completed', conclusion: 'failure' }
  assert.match(judge({ ...state, checks: [red] }).message, /^FAILED check 9 CodeQL/)
  // Another workflow still runs.
  state.runs.push(run(2, null, 'CodeQL'))
  assert.equal(judge(state).state, 'waiting')
  // No verdict, no green.
  assert.equal(judge(one('success', job('Gate', 'success'))).state, 'waiting')
})

test('the job that failed is named, not the ones cancelled with it', () => {
  const real = job('Browser (studio)', 'failure', [step('success'), step('failure')], 50)
  const state = one(
    null,
    job('Browser (app 1/5)', 'cancelled', [step('success'), step('cancelled')], 10),
    job('Flutter', 'cancelled', [], 10),
    real,
  )
  assert.equal(judge(state).message, `FAILED ${real.id} CI / Browser (studio)`)
  // What GitHub reports for a job that stopped its own run: "cancelled", with a failed step.
  const late = job('Rust core', 'cancelled', [step('failure'), step('cancelled')], 60)
  assert.match(
    judge(
      one('cancelled', job('Flutter', 'cancelled', []), late, job('CI result', 'cancelled', [])),
    ).message,
    new RegExp(`^FAILED ${late.id} CI / Rust core$`),
  )
  // A step that may fail does not make a job red.
  const allowed = job('Gate', 'success', [step('success')])
  assert.equal(judge(one(null, allowed)).state, 'waiting')
})

test('a job no runner took is run again, a cancelled run is not', () => {
  const lost = job('Flutter platform builds / ios', 'cancelled', [])
  const state = one(
    'failure',
    job('Gate', 'success'),
    lost,
    job('CI result', 'failure', [step('failure')]),
  )
  assert.equal(judge(state).state, 'lost')
  // The run is still going: GitHub runs failed jobs again only once it has ended.
  assert.equal(judge(one(null, lost)).state, 'waiting')
  const stopped = job('Gate', 'cancelled', [step('cancelled')])
  assert.match(judge(one('cancelled', stopped, lost)).message, /^CANCELLED .* CI \/ Gate$/)
  // Nothing but the verdict explains it; a run without a job.
  assert.match(judge(one('failure', job('CI result', 'failure'))).message, /CI \/ CI result$/)
  assert.match(judge(one('startup_failure')).message, /^FAILED run 1 CI: startup_failure$/)
})

test('a newer run of a workflow replaces the older one of the same commit', () => {
  // GitHub lists the newest first.
  const runs = current([run(3, null), run(1, 'cancelled'), run(2, 'success', 'CodeQL')])
  assert.deepEqual(runs.map((r) => r.id).toSorted(), [2, 3])
})

test('the watch: the gate, then the rest, then an end', async () => {
  const answers = [
    one(null, job('Gate', null)),
    one('failure', job('Flutter', 'cancelled', []), job('CI result', 'failure')),
    one('success', job('Flutter', 'success'), job('CI result', 'success')),
  ]
  const posted = []
  let now
  const api = (path, ...args) => {
    if (path.startsWith('actions/runs?')) {
      now = answers.shift() ?? now
      return { workflow_runs: now.runs }
    }
    if (args.includes('POST')) return posted.push(path)
    if (path.includes('/jobs?')) return [{ jobs: now.jobs.get(1) }]
    return { check_runs: [{ app: { slug: 'github-actions' }, conclusion: 'failure' }] }
  }
  const said = []
  const code = await watch({ sha: 'a', api, sleep: async () => {}, log: (t) => said.push(t) })
  assert.equal(code, 0, said.join('\n'))
  assert.deepEqual(posted, ['actions/runs/1/rerun-failed-jobs'])
  assert.match(said.at(-1), /^GREEN/)

  // Nothing moves: it gives up and says what it waits for.
  const stuck = one(null, job('Flutter', null))
  now = stuck
  answers.length = 0
  let turns = 0
  const sleep = async () => void turns++
  assert.equal(await watch({ sha: 'a', api, sleep, log: (t) => said.push(t) }), 2)
  assert.equal(said.at(-1), 'STUCK: in_progress Flutter')
  assert.equal(turns, 80)
})
