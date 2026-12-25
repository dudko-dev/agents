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
 *
 * With `--merge` it is what autoupdate.yml and claude.yml merge by (they read this one file from
 * main, so it imports nothing but Node). Only the runs they start by hand (ci.yml, live-model.yml),
 * CodeQL's and other apps' checks count, and a run of ci.yml must be among them. A red answer comes
 * only when all of them have ended, so that the logs of every failure are there. Runner queues are
 * waited out (no 40-minute rule), three hours in all, asking once a minute: a workflow's token has
 * 1000 requests an hour for the whole repository.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RED = ['failure', 'timed_out', 'action_required', 'startup_failure']
const FINE = ['success', 'skipped', 'neutral']
/** The job that sums the others up: named only when nothing else explains a red run. */
const VERDICT = 'CI result'

const CI = '.github/workflows/ci.yml'
// What a merge by a workflow goes by.
const counts = (run) =>
  run.path === '.github/workflows/codeql.yml' ||
  (run.event === 'workflow_dispatch' && [CI, '.github/workflows/live-model.yml'].includes(run.path))

const steps = (job) => job.steps ?? []
// A job whose own step failed: also when the run's cancellation reached it before it ended.
const broken = (job) =>
  RED.includes(job.conclusion) || steps(job).some((step) => step.conclusion === 'failure')

// Of several with one key, the one made last.
const newest = (items, key) => {
  const found = new Map()
  for (const item of items) if (!(found.get(key(item))?.id > item.id)) found.set(key(item), item)
  return [...found.values()]
}

/**
 * The newest run of each workflow: an older one of the same commit was replaced by it. A pull
 * request run that waits for somebody's approval has run nothing and is no verdict: GitHub queues
 * one for what a bot or a workflow's token pushes.
 */
export const current = (runs) =>
  newest(
    runs.filter((run) => run.conclusion !== 'action_required'),
    (run) => run.workflow_id,
  )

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
 * @param {() => Promise<void>} options.sleep  half a minute, a minute for a merge
 * @param {boolean} [options.merge]  the verdict a workflow merges by
 * @returns {Promise<number>} the exit code
 */
export const watch = async ({ sha, api, sleep, merge = false, log = console.log }) => {
  const all = (path, key) => api(path, '--paginate', '--slurp').flatMap((page) => page[key])
  const turns = merge ? 180 : 360
  let tries = 0
  let still = 0
  let before
  let waiting = 'no run has started'
  for (let turn = 0; turn < turns; turn++) {
    if (turn > 0) await sleep()
    let runs, jobs, checks
    try {
      const listed = all(`actions/runs?head_sha=${sha}&per_page=100`, 'workflow_runs')
      runs = current(merge ? listed.filter(counts) : listed)
      jobs = new Map(
        runs.map((run) => [
          run.id,
          all(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`, 'jobs'),
        ]),
      )
      // What other apps report (code scanning, site builds); Actions' own jobs are read above.
      checks = newest(
        all(`commits/${sha}/check-runs?per_page=100`, 'check_runs').filter(
          (check) => check.app?.slug !== 'github-actions',
        ),
        (check) => check.name,
      )
    } catch (error) {
      log(`could not ask GitHub: ${error.message.split('\n')[0]}`)
      continue
    }
    // The run it was dispatched for appears at once; without one there is nothing to wait for.
    if (merge && turn >= 10 && !runs.some((run) => run.path === CI)) {
      log(`NO CI RUN: nobody started ${CI} for ${sha}`)
      return 1
    }
    const answer = judge({ runs, jobs, checks })
    const open = [
      ...runs.flatMap((run) => jobs.get(run.id).filter((job) => job.status !== 'completed')),
      ...checks.filter((check) => check.status !== 'completed'),
    ]
    const ended = open.length === 0 && runs.every((run) => run.status === 'completed')
    if (answer.state === 'green' || (answer.state === 'red' && (!merge || ended))) {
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
          // Not for a commit its branch has left: the run again would cancel the newer one's.
          if (api(`git/ref/heads/${run.head_branch}`).object.sha !== sha) {
            log(`CANCELLED run ${run.id} ${run.name}: ${run.head_branch} has moved on`)
            return 1
          }
          api(`actions/runs/${run.id}/rerun-failed-jobs`, '-X', 'POST')
          log(`run again (no runner took a job): ${run.id} ${run.name}`)
        } catch {
          // ci-rerun.yml was first, or GitHub is not ready for it: the next look tells.
        }
      }
    }
    waiting =
      open.map((job) => `${job.status} ${job.name}`).join(', ') ||
      runs.map((run) => `${run.status} ${run.name}`).join(', ')
    if (merge && turn % 10 === 0) log(`waiting: ${waiting || 'no run has started'}`)
    const seen = JSON.stringify([
      runs.map((run) => [run.id, run.status, run.run_attempt]),
      [...jobs.values()].flat().map((job) => [job.id, job.status]),
      checks.map((check) => [check.id, check.status]),
    ])
    still = seen === before ? still + 1 : 0
    before = seen
    if (!merge && still >= 80) break
  }
  log(`STUCK: ${waiting || 'no run has started'}`)
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const merge = args.includes('--merge')
  const [sha, repo = process.env.GITHUB_REPOSITORY || 'dudko-dev/agents'] = args.filter(
    (arg) => arg !== '--merge',
  )
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) {
    console.error('usage: watch-ci.mjs [--merge] <full head sha> [owner/repo]')
    process.exitCode = 2
  } else {
    const api = (path, ...more) =>
      JSON.parse(
        execFileSync('gh', ['api', `repos/${repo}/${path}`, ...more], {
          encoding: 'utf8',
          maxBuffer: 1 << 26,
          stdio: ['ignore', 'pipe', 'pipe'],
        }) || 'null',
      )
    const pause = merge ? 60_000 : 30_000
    const sleep = () => new Promise((resolve) => setTimeout(resolve, pause))
    process.exitCode = await watch({ sha, api, sleep, merge })
  }
}
