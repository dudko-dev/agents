import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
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

// `gh api` of a repository: one look at it per state, the last one for ever.
const github = (states, { head = 'a', posted = [] } = {}) => {
  let now
  return (path, ...args) => {
    if (path.startsWith('actions/runs?')) {
      now = states.shift() ?? now
      return [{ workflow_runs: now.runs }]
    }
    if (args.includes('POST')) return posted.push(path)
    if (path.startsWith('git/ref/')) return { object: { sha: head } }
    const jobs = /^actions\/runs\/(\d+)\/jobs/.exec(path)
    if (jobs) return [{ jobs: now.jobs.get(Number(jobs[1])) }]
    // Two pages, and GitHub's own jobs among them.
    const [first = [], second = []] = now.pages ?? []
    const own = { id: 1, name: 'x', app: { slug: 'github-actions' }, conclusion: 'failure' }
    return [{ check_runs: [own, ...first] }, { check_runs: second }]
  }
}
const look = async (states, options = {}) => {
  const said = []
  let turns = 0
  const code = await watch({
    sha: 'a',
    api: github(states, options),
    sleep: async () => void turns++,
    merge: options.merge,
    log: (line) => said.push(line),
  })
  return { code, turns, last: said.at(-1), said }
}
const check = (name, conclusion, id = 5) => ({
  id,
  name,
  app: { slug: 'some-app' },
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
})

test('the watch: the gate, then the rest, then an end', async () => {
  const posted = []
  const green = one('success', job('Flutter', 'success'), job('CI result', 'success'))
  const seen = await look(
    [
      one(null, job('Gate', null)),
      one('failure', job('Flutter', 'cancelled', []), job('CI result', 'failure')),
      green,
    ],
    { posted },
  )
  assert.equal(seen.code, 0, seen.said.join('\n'))
  assert.deepEqual(posted, ['actions/runs/1/rerun-failed-jobs'])
  assert.match(seen.last, /^GREEN/)

  // Nothing moves: it gives up and says what it waits for.
  const stuck = await look([one(null, job('Flutter', null))])
  assert.equal(stuck.code, 2)
  assert.equal(stuck.last, 'STUCK: in_progress Flutter')
  assert.equal(stuck.turns, 80)
})

test('a job no runner took is not run again for a commit its branch has left', async () => {
  const posted = []
  const lost = one('cancelled', job('Gate', 'success'), job('Flutter', 'cancelled', []))
  const seen = await look([lost], { head: 'b', posted })
  assert.equal(seen.code, 1)
  assert.match(seen.last, /^CANCELLED run 1 CI/)
  assert.deepEqual(posted, [])
})

test('a check of another app counts on every page, its newest one', async () => {
  const state = (...pages) => ({
    ...one('success', job('CI result', 'success')),
    pages,
  })
  const red = await look([state([], [check('CodeQL', 'failure')])])
  assert.match(red.last, /^FAILED check 5 CodeQL/)
  const again = await look([state([check('Site', 'failure', 5)], [check('Site', 'success', 6)])])
  assert.equal(again.code, 0)
})

test('an approval-gated run is no verdict', async () => {
  const dispatched = one('success', job('CI result', 'success'))
  // Newer than the run that counts, of the same workflow, and without a job.
  dispatched.runs.unshift({ ...run(9, 'action_required'), event: 'pull_request' })
  dispatched.jobs.set(9, [])
  assert.deepEqual(
    current(dispatched.runs).map((r) => r.id),
    [1],
  )
  assert.equal((await look([dispatched])).code, 0)
})

const CI_PATH = '.github/workflows/ci.yml'
const dispatched = (id, conclusion, path = CI_PATH) => ({
  ...run(id, conclusion, path),
  path,
  event: 'workflow_dispatch',
})
const state = (...entries) => ({
  runs: entries.map(([entry]) => entry),
  jobs: new Map(entries.map(([entry, ...jobs]) => [entry.id, jobs])),
})
const merge = (states) => look(states, { merge: true })

test('a merge goes by "CI result" of the run started by hand, nothing less', async () => {
  const ci = [dispatched(2, 'success'), job('CI result', 'success')]
  // A light run of the pull request, red: not the one a merge goes by; nor enough when green.
  const light = [
    { ...run(3, 'failure', CI_PATH), path: CI_PATH, event: 'pull_request' },
    job('Gate', 'failure'),
  ]
  assert.equal((await merge([state(ci, light)])).code, 0)
  const only = await merge([
    state([
      { ...run(3, 'success', CI_PATH), path: CI_PATH, event: 'pull_request' },
      job('CI result', 'success'),
    ]),
  ])
  assert.equal(only.code, 1)
  assert.match(only.last, /^NO CI RUN/)
  assert.equal(only.turns, 10)
  // The live model and CodeQL, where they ran.
  for (const path of ['.github/workflows/live-model.yml', '.github/workflows/codeql.yml']) {
    const red = await merge([state(ci, [dispatched(4, 'failure', path), job('smoke', 'failure')])])
    assert.equal(red.code, 1, path)
    assert.match(red.last, /smoke/)
  }
  // Without the verdict job: never green.
  const none = await merge([state([dispatched(2, 'success'), job('Gate', 'success')])])
  assert.equal(none.code, 2)
})

test('a merge says red only when everything has ended, and waits out the runner queue', async () => {
  const half = state([dispatched(2, null), job('Gate', 'failure'), job('Flutter', null)])
  const done = state([
    dispatched(2, 'failure'),
    job('Gate', 'failure'),
    job('Flutter', 'success'),
    job('CI result', 'failure'),
  ])
  const red = await merge([half, half, done])
  assert.equal(red.code, 1)
  assert.equal(red.turns, 2)
  // Three hours at one look a minute, however long nothing moves.
  const queued = await merge([state([dispatched(2, null), job('Flutter', null)])])
  assert.equal(queued.code, 2)
  assert.equal(queued.turns, 179)
})

test('guard: autoupdate.yml and claude.yml merge by this script, as main has it', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const script = '.claude/skills/ship-changes/scripts/watch-ci.mjs'
  assert.ok(existsSync(join(root, script)))
  // Read from main it is one file: an import of a neighbour would not be there.
  for (const [, from] of readFileSync(join(root, script), 'utf8').matchAll(/from '([^']+)'/g))
    assert.match(from, /^node:/)
  for (const name of ['autoupdate', 'claude']) {
    const text = readFileSync(join(root, `.github/workflows/${name}.yml`), 'utf8')
    assert.ok(text.includes(`contents/${script}?ref=main"`), name)
    assert.ok(text.includes('node "$GATE" --merge "$SHA"'), name)
    assert.ok(text.includes('--delete-branch --match-head-commit "$SHA"'), name)
    assert.doesNotMatch(text, /commits\/\$SHA\/check-runs/, name)
    // The job outlives the three hours it may wait.
    assert.ok(Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)[1]) >= 210, name)
  }
})
