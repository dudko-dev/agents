#!/usr/bin/env node
/**
 * Watches the CI of one commit, and ends as soon as its answer is known.
 *
 *   node .claude/skills/ship-changes/scripts/watch-ci.mjs <full head sha> [owner/repo]
 *
 * Exit 0: green - "CI result" succeeded, and nothing else of the commit failed or is unfinished.
 * Exit 1: the first real failure, named with its job id, while the rest may still run.
 * Exit 2: nothing has moved for 40 minutes, or three hours have passed.
 *
 * It reads workflow runs and their jobs, not check runs alone: the second stage of CI has no
 * checks while the gate runs, a failed job cancels the rest of its run (so "cancelled" is mostly
 * not the failure), and a newer run of a workflow replaces an older one for the same commit.
 * A job no runner took is run again once its run has ended, up to 10 times. Tested:
 * .github/scripts/watch-ci.test.mjs.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RED = ['failure', 'timed_out', 'action_required', 'startup_failure']
const FINE = ['success', 'skipped', 'neutral']
/** The job that sums the others up: named only when nothing else explains a red run. */
const VERDICT = 'CI result'

const steps = (job) => job.steps ?? []
// A job whose own step failed: also when the run's cancellation reached it before it ended.
const broken = (job) =>
  RED.includes(job.conclusion) || steps(job).some((step) => step.conclusion === 'failure')

/** The newest run of each workflow: an older one of the same commit was replaced by it. */
export const current = (runs) => {
  const newest = new Map()
  for (const run of runs)
    if (!(newest.get(run.workflow_id)?.id > run.id)) newest.set(run.workflow_id, run)
  return [...newest.values()]
}

/**
 * @param {object} state
 * @param {object[]} state.runs    the current runs of the commit (`current`)
 * @param {Map<number, object[]>} state.jobs  each run's jobs, of its latest attempt
 * @param {object[]} state.checks  check runs that are not GitHub Actions jobs (code scanning)
 * @returns {{ state: 'green' | 'red' | 'waiting' | 'lost', message?: string, runs?: object[] }}
 *   `lost`: `runs` ended with jobs no runner took.
 */
export const judge = ({ runs, jobs, checks = [] }) => {
  const all = runs.flatMap((run) => (jobs.get(run.id) ?? []).map((job) => ({ run, job })))
  const when = ({ job }) => Date.parse(job.completed_at ?? job.started_at ?? '') || Infinity
  const named = ({ run, job }) => `${job.id} ${run.name} / ${job.name}`
  const failed = all
    .filter(({ job }) => job.name !== VERDICT && broken(job))
    .sort((a, b) => when(a) - when(b))
  const badChecks = checks.filter((c) => RED.includes(c.conclusion))
  if (failed.length > 0 || badChecks.length > 0) {
    const names = [...failed.map(named), ...badChecks.map((c) => `check ${c.id} ${c.name}`)]
    const more = names.slice(1).map((name) => `\n  also: ${name}`)
    return { state: 'red', message: `FAILED ${names[0]}${more.join('')}` }
  }

  const lost = []
  for (const run of runs.filter((r) => r.status === 'completed')) {
    const mine = all.filter((entry) => entry.run === run)
    const unhappy = mine.filter(({ job }) => job.name !== VERDICT && !FINE.includes(job.conclusion))
    const stopped = unhappy.find(({ job }) => steps(job).length > 0)
    // Somebody cancelled it, or it ran past its time: not a matter for another try.
    if (stopped) return { state: 'red', message: `CANCELLED ${named(stopped)}` }
    if (unhappy.length > 0) {
      lost.push(run)
      continue
    }
    const verdict = mine.find(({ job }) => job.name === VERDICT && !FINE.includes(job.conclusion))
    if (verdict) return { state: 'red', message: `FAILED ${named(verdict)}` }
    // No job to blame: a workflow file that does not start, a run cancelled before its jobs.
    if (!FINE.includes(run.conclusion))
      return { state: 'red', message: `FAILED run ${run.id} ${run.name}: ${run.conclusion}` }
  }
  const done =
    runs.every((run) => run.status === 'completed') &&
    checks.every((check) => check.status === 'completed')
  if (lost.length > 0) return { state: 'lost', runs: lost }
  if (done && all.some(({ job }) => job.name === VERDICT && job.conclusion === 'success'))
    return { state: 'green', message: `GREEN: ${all.length + checks.length} jobs and checks` }
  return { state: 'waiting' }
}

/**
 * @param {object} options
 * @param {(path: string, ...args: string[]) => any} options.api  `gh api` of the repository
 * @param {() => Promise<void>} options.sleep  half a minute
 * @returns {Promise<number>} the exit code
 */
export const watch = async ({ sha, api, sleep, log = console.log }) => {
  let tries = 0
  let still = 0
  let before
  let waiting = 'no run has started'
  for (let turn = 0; turn < 360; turn++) {
    if (turn > 0) await sleep()
    let runs, jobs, checks
    try {
      runs = current(api(`actions/runs?head_sha=${sha}&per_page=100`).workflow_runs)
      jobs = new Map(
        runs.map((run) => [
          run.id,
          api(
            `actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
            '--paginate',
            '--slurp',
          ).flatMap((page) => page.jobs),
        ]),
      )
      checks = api(`commits/${sha}/check-runs?per_page=100`).check_runs.filter(
        (check) => check.app?.slug !== 'github-actions',
      )
    } catch (error) {
      log(`could not ask GitHub: ${error.message.split('\n')[0]}`)
      continue
    }
    const answer = judge({ runs, jobs, checks })
    if (answer.state === 'green' || answer.state === 'red') {
      log(answer.message)
      return answer.state === 'green' ? 0 : 1
    }
    if (answer.state === 'lost') {
      for (const run of answer.runs) {
        if (++tries > 10) {
          log(`NO RUNNER after 10 tries: ${run.id} ${run.name}`)
          return 1
        }
        try {
          api(`actions/runs/${run.id}/rerun-failed-jobs`, '-X', 'POST')
          log(`run again (no runner took a job): ${run.id} ${run.name}`)
        } catch {
          // ci-rerun.yml was first, or GitHub is not ready for it: the next look tells.
        }
      }
    }
    const open = runs.flatMap((run) =>
      (jobs.get(run.id) ?? [])
        .filter((job) => job.status !== 'completed')
        .map((job) => `${job.status} ${job.name}`),
    )
    waiting = open.join(', ') || runs.map((run) => `${run.status} ${run.name}`).join(', ')
    const seen = JSON.stringify([
      runs.map((run) => [run.id, run.status, run.run_attempt]),
      [...jobs.values()].flat().map((job) => [job.id, job.status]),
      checks.map((check) => [check.id, check.status]),
    ])
    still = seen === before ? still + 1 : 0
    before = seen
    if (still >= 80) break
  }
  log(`STUCK: ${waiting || 'no run has started'}`)
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [sha, repo = 'dudko-dev/agents'] = process.argv.slice(2)
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) {
    console.error('usage: watch-ci.mjs <full head sha> [owner/repo]')
    process.exitCode = 2
  } else {
    const api = (path, ...args) =>
      JSON.parse(
        execFileSync('gh', ['api', `repos/${repo}/${path}`, ...args], {
          encoding: 'utf8',
          maxBuffer: 1 << 26,
          stdio: ['ignore', 'pipe', 'pipe'],
        }) || 'null',
      )
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 30_000))
    process.exitCode = await watch({ sha, api, sleep })
  }
}
