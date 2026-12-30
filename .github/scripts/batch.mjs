#!/usr/bin/env node
/**
 * One CI run for several reviewed pull requests (CONTRIBUTING.md): a branch `batch/<name>` from
 * main with one commit per pull request, in the order given; then the gate of CI on the combined
 * tree, here; and the push, only when it is green.
 *
 *   node .github/scripts/batch.mjs <name> <number>[@<reviewed head>] ... > body.md
 *
 * Each commit is the squash of the pull request's own changes ("<title> (#N)", by the author of
 * its first commit); of a stacked one, only its own part. A conflict in a CHANGELOG.md keeps both
 * sides' entries, any other conflict stops the run, and so does a commit that lost a line of its
 * pull request.
 *
 * The gate is what ci.yml's "Gate (...)" jobs run for the projects the batch affects (the same
 * commands, ci-scope.mjs `gateSteps`): typecheck, format, build and unit tests, and Dart and Rust
 * where they are touched. When it fails nothing is pushed, the failing tests are named and the
 * branch stays for a look.
 *
 *   --remote <name>        default `origin`
 *   --no-push              make the branch and run the gate, push nothing
 *   --without <dart,rust>  leave a gate out on a machine without its toolchain (the body says so)
 *
 * The body of the batch's pull request goes to stdout, everything else to stderr. The work happens
 * in temporary worktrees; the current checkout is not touched. Needs git 2.38+, pnpm and, from the
 * command line, `gh`.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GATES, gateSteps, planOf } from './ci-scope.mjs'

const git = (cwd, args, options = {}) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  })
const line = (cwd, ...args) => git(cwd, args).trim()
const succeeds = (cwd, ...args) => spawnSync('git', args, { cwd }).status === 0

/** The bytes of `path` at `rev`, or null when it is not there. */
const blob = (cwd, rev, path) => {
  const found = spawnSync('git', ['cat-file', 'blob', `${rev}:${path}`], {
    cwd,
    maxBuffer: 1 << 28,
  })
  return found.status === 0 ? found.stdout : null
}

const counts = (bytes) => {
  const map = new Map()
  for (const text of (bytes?.toString('utf8') ?? '').split('\n')) {
    if (text.trim()) map.set(text, (map.get(text) ?? 0) + 1)
  }
  return map
}

const same = (a, b) => (a === null || b === null ? a === b : a.equals(b))

/**
 * What HEAD lost since `previous`: a line the pull request (`from`..`head`) adds that did not
 * land, or a line that was there before and that the pull request does not remove.
 */
const lost = (cwd, from, head, previous) => {
  const failures = []
  const changed = git(cwd, ['diff', '--name-status', '-z', '-M', from, head]).split('\0')
  for (let i = 0; i < changed.length - 1;) {
    const status = changed[i++]
    const old = changed[i++]
    const path = status.startsWith('R') || status.startsWith('C') ? changed[i++] : old
    const [base, theirs] = [blob(cwd, from, old), blob(cwd, head, path)]
    const [before, after] = [blob(cwd, previous, old), blob(cwd, 'HEAD', path)]
    // Nothing else touched the file: the result is the pull request's, to the byte.
    if (same(before, base)) {
      if (!same(after, theirs)) failures.push(`${path}: not the pull request's version`)
      continue
    }
    if (theirs === null) {
      if (after !== null) failures.push(`${path}: the pull request removes it, it is still there`)
      continue
    }
    const [was, now, had, has] = [before, after, base, theirs].map(counts)
    for (const text of new Set([...was.keys(), ...has.keys()])) {
      const n = (map) => map.get(text) ?? 0
      const added = Math.max(0, n(has) - n(had))
      const removed = Math.max(0, n(had) - n(has))
      // The second bound: the same line, already added by an earlier pull request of the batch.
      if (n(now) < Math.min(n(was) + added, n(has)))
        failures.push(`${path}: an added line is missing: ${text.trim()}`)
      else if (n(was) - n(now) > removed)
        failures.push(`${path}: an earlier line is missing: ${text.trim()}`)
    }
  }
  return failures
}

/** Keeps both sides' lines of every conflicting hunk of `path`. */
const union = (cwd, path, dir) => {
  const [base, ours, theirs] = [1, 2, 3].map((stage, i) => {
    const file = join(dir, `stage-${stage}`)
    const bytes = blob(cwd, `:${stage}`, path)
    writeFileSync(file, bytes ?? '')
    // A changelog that one side deleted is no union.
    return bytes === null && i > 0 ? null : file
  })
  if (ours === null || theirs === null) return false
  const merged = spawnSync('git', ['merge-file', '-p', '--union', ours, base, theirs], {
    cwd,
    maxBuffer: 1 << 28,
  })
  if (merged.status !== 0) return false
  writeFileSync(join(cwd, path), merged.stdout)
  git(cwd, ['add', '--', path])
  return true
}

/**
 * Where the pull request's own changes start: the newest commit it shares with its base branch or
 * with a pull request applied before it.
 */
const ownStart = (cwd, pr, earlier) => {
  let start = line(cwd, 'merge-base', pr.base, pr.head)
  for (const other of earlier) {
    const shared = line(cwd, 'merge-base', other.head, pr.head)
    if (succeeds(cwd, 'merge-base', '--is-ancestor', start, shared)) start = shared
  }
  return start
}

/**
 * @param {object} options
 * @param {string} options.cwd     the repository
 * @param {string} options.name    the branch is `batch/<name>`; it must not exist
 * @param {string} options.onto    what it starts from, e.g. `origin/main`
 * @param {{ number: number, title: string, head: string, base: string, baseRef: string,
 *   headRef: string }[]} options.prs  `head` and `base` (the base branch) as commits
 * @param {string} [options.main]  the default branch's name: another `baseRef` is a stacked one
 */
export const makeBatch = ({ cwd, name, onto, prs, main = 'main' }) => {
  const branch = `batch/${name}`
  git(cwd, ['check-ref-format', '--branch', branch])
  const dir = mkdtempSync(join(tmpdir(), 'batch-'))
  const tree = join(dir, 'tree')
  try {
    git(cwd, ['worktree', 'add', '-q', '-b', branch, tree, onto])
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  let done = false
  try {
    const applied = []
    const skipped = []
    for (const [index, pr] of prs.entries()) {
      const earlier = prs.slice(0, index)
      // Stacked on a branch whose changes are neither earlier in the batch nor on main.
      if (pr.baseRef !== main && !earlier.some((other) => other.headRef === pr.baseRef)) {
        const merged = spawnSync('git', ['merge-tree', '--write-tree', onto, pr.base], { cwd })
        const tip = line(cwd, 'rev-parse', `${onto}^{tree}`)
        if (merged.status !== 0 || merged.stdout.toString().split('\n')[0] !== tip)
          throw new Error(
            `#${pr.number} is stacked on ${pr.baseRef}: put that pull request before it`,
          )
      }
      const from = ownStart(cwd, pr, earlier)
      // Its changes as one commit on `from`, so that cherry-pick merges exactly them.
      const squash = line(cwd, 'commit-tree', `${pr.head}^{tree}`, '-p', from, '-m', 'squash')
      const unioned = []
      if (!succeeds(tree, 'cherry-pick', '--no-commit', squash)) {
        const conflicts = git(tree, ['diff', '--name-only', '--diff-filter=U', '-z'])
          .split('\0')
          .filter(Boolean)
        const rest = conflicts.filter((path) => {
          if (!/(^|\/)CHANGELOG\.md$/.test(path) || !union(tree, path, dir)) return true
          unioned.push(path)
          return false
        })
        if (conflicts.length === 0 || rest.length > 0)
          throw new Error(
            `#${pr.number} conflicts in ${rest.join(', ') || 'the merge'}: ` +
              'leave it out, or rebase it on what comes before it',
          )
      }
      const check = (previous) => {
        const failures = lost(tree, from, pr.head, previous)
        if (failures.length > 0)
          throw new Error(`#${pr.number} lost lines:\n  ${failures.slice(0, 20).join('\n  ')}`)
      }
      // Nothing to commit: verified too, for a merge that dropped all of it.
      if (succeeds(tree, 'diff', '--cached', '--quiet')) {
        check('HEAD')
        skipped.push(pr)
        continue
      }
      const [author] = git(cwd, [
        'log',
        '--no-merges',
        '--reverse',
        '--format=%an <%ae>',
        `${from}..${pr.head}`,
      ]).split('\n')
      const suffix = `(#${pr.number})`
      const subject = pr.title.endsWith(suffix) ? pr.title : `${pr.title} ${suffix}`
      git(tree, ['commit', '-q', '-m', subject, ...(author ? [`--author=${author}`] : [])])
      check('HEAD~1')
      applied.push({ ...pr, subject, unioned, commit: line(tree, 'rev-parse', 'HEAD') })
    }
    if (applied.length === 0) throw new Error('nothing to apply: every change is there already')
    done = true
    return { branch, applied, skipped }
  } finally {
    git(cwd, ['worktree', 'remove', '--force', tree])
    if (!done) git(cwd, ['branch', '-q', '-D', branch])
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The commands of the gate for what a batch changes: ci.yml's gate jobs as they run for an
 * ordinary pull request (the affected projects).
 *
 * @param {string[]} files  what the batch changes
 */
export const gateOf = (files) => {
  const plan = planOf({ event: 'pull_request', headRef: 'local', files })
  return GATES.filter((id) => plan.jobs.includes(id)).map((id) => {
    const part = id.slice('gate-'.length)
    return { part, mode: part === 'js' ? plan.checks : plan.gates }
  })
}

// The lines that name what failed: node:test, TAP, dart and flutter test, cargo test, tsc,
// rustc and clippy, dart analyze, prettier, dart format, and nx's list of failed tasks.
const FAILURES = [
  /^\s*✖ (?!failing tests)(.+?)(?: \([\d.]+m?s\))?$/,
  /^\s*not ok \d+ - (.+)$/,
  /^\d+:\d\d \+\d+(?: ~\d+)? -\d+: (.+) \[E\]$/,
  /^test (\S+) \.\.\. FAILED$/,
  /^(.+\(\d+,\d+\): error TS\d+: .+)$/,
  /^(error(?:\[E\d+\])?: .+)$/,
  /^\s*((?:error|warning|info) - \S+:\d+:\d+ - .+)$/,
  /^\[warn\] (.+\.\w+)$/,
  /^Changed (.+\.dart)$/,
  /^- (\S+:\S+)$/,
]

/** What a gate command's output names as failed; its last lines when nothing is recognised. */
export const failuresIn = (output) => {
  const lines = output.replace(/\x1b\[[\d;]*m/g, '').split('\n')
  const names = new Set()
  for (const text of lines) {
    const found = FAILURES.map((pattern) => pattern.exec(text.trimEnd())).find(Boolean)
    if (found) names.add(found[1])
  }
  return names.size > 0 ? [...names].slice(0, 30) : lines.filter((l) => l.trim()).slice(-20)
}

/**
 * The gate on `branch`, in a worktree of its own. Returns null when it is green, else the command
 * that failed and what it names.
 *
 * @param {{ cwd: string, branch: string, onto: string, without?: string[] }} options
 */
export const gateBranch = ({ cwd, branch, onto, without = [] }) => {
  const files = git(cwd, ['diff', '--name-only', '--no-renames', '-z', onto, branch])
    .split('\0')
    .filter(Boolean)
  const parts = gateOf(files).filter(({ part }) => !without.includes(part))
  if (parts.length === 0) return null
  const dir = mkdtempSync(join(tmpdir(), 'batch-gate-'))
  const tree = join(dir, 'tree')
  try {
    git(cwd, ['worktree', 'add', '-q', '--detach', tree, branch])
    const steps = [
      { args: ['pnpm', 'install', '--frozen-lockfile', '--prefer-offline'] },
      ...parts.flatMap(({ part, mode }) => gateSteps(part, { mode, base: onto })),
    ]
    for (const step of steps) {
      const command = step.args.join(' ')
      console.error(`$ ${command}`)
      const done = spawnSync(step.args[0], step.args.slice(1), {
        cwd: join(tree, step.cwd ?? '.'),
        env: { ...process.env, NX_DAEMON: 'false', FORCE_COLOR: '0' },
        encoding: 'utf8',
        maxBuffer: 1 << 28,
      })
      const output = `${done.stdout ?? ''}${done.stderr ?? ''}`
      process.stderr.write(output)
      if (done.status !== 0)
        return { command, names: done.error ? [done.error.message] : failuresIn(output) }
    }
    return null
  } finally {
    // Not `git()`: there is nothing to remove when the worktree could not be made.
    spawnSync('git', ['worktree', 'remove', '--force', tree], { cwd })
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The body of the batch's pull request. */
export const bodyOf = ({ applied }, { without = [] } = {}) => {
  const conflicts = applied.some(({ unioned }) => unioned.length > 0)
    ? "Conflicts were in changelogs only (both sides' entries kept)."
    : 'There were no conflicts.'
  return [
    'Status: ready for review',
    '',
    `One CI run for ${applied.length} reviewed pull requests, one commit each, in the order they ` +
      'were applied. Merged with **rebase**, so every change stays its own commit on `main`. ' +
      conflicts,
    '',
    ...applied.map(({ subject, head }) => `- ${subject} at \`${head.slice(0, 10)}\``),
    '',
    'Each was reviewed in its own pull request, which is closed once this one is merged.',
    '',
    'The gate (typecheck, format, build and unit tests of what the batch affects) passed on the ' +
      `combined tree before the push${without.length > 0 ? `, without ${without.join(' and ')}` : ''}.`,
    '',
  ].join('\n')
}

const USAGE =
  'usage: node .github/scripts/batch.mjs <name> <number>[@<reviewed head>] ... ' +
  '[--remote origin] [--no-push] [--without dart,rust]'

const main = (argv) => {
  const take = (flag) => {
    const at = argv.indexOf(flag)
    return at < 0 ? undefined : (argv.splice(at, 2)[1] ?? '')
  }
  const remote = take('--remote') ?? 'origin'
  const without = (take('--without') ?? '').split(',').filter(Boolean)
  const push = !argv.includes('--no-push')
  const [name, ...wanted] = argv.filter((arg) => arg !== '--no-push')
  const parsed = wanted.map((text) => /^(\d+)(?:@([0-9a-f]{7,40}))?$/.exec(text))
  const known = without.every((part) => ['dart', 'rust'].includes(part))
  if (!name || !remote || !known || parsed.length === 0 || parsed.includes(null)) {
    console.error(USAGE)
    return 2
  }
  const cwd = line(process.cwd(), 'rev-parse', '--show-toplevel')
  const api = (path) =>
    JSON.parse(
      execFileSync('gh', ['api', `repos/{owner}/{repo}${path}`], { cwd, encoding: 'utf8' }),
    )
  const defaultBranch = api('').default_branch
  const fetch = (ref) => {
    git(cwd, ['fetch', '-q', '--no-tags', remote, ref])
    return line(cwd, 'rev-parse', 'FETCH_HEAD')
  }
  const onto = fetch(`refs/heads/${defaultBranch}`)
  const prs = parsed.map(([, number, reviewed]) => {
    const pr = api(`/pulls/${number}`)
    if (pr.state !== 'open') throw new Error(`#${number} is ${pr.merged ? 'merged' : pr.state}`)
    const head = fetch(`refs/pull/${number}/head`)
    if (reviewed && !head.startsWith(reviewed))
      throw new Error(`#${number} moved since it was reviewed: it is at ${head}, not ${reviewed}`)
    // The gate below is not all of CI (no Flutter tests, no browsers): what it leaves out has to
    // have passed in the pull request, on this very commit. A cancelled run is not a pass.
    const checks = api(`/commits/${head}/check-runs?check_name=CI%20result&per_page=100`)
    const verdicts = checks.check_runs.map((run) => run.conclusion ?? run.status)
    if (!verdicts.includes('success'))
      throw new Error(
        `#${number} has no green CI at ${head}: "CI result" is ${verdicts.join(', ') || 'missing'}`,
      )
    const base = pr.base.ref === defaultBranch ? onto : fetch(`refs/heads/${pr.base.ref}`)
    return {
      number: Number(number),
      title: pr.title,
      head,
      base,
      baseRef: pr.base.ref,
      headRef: pr.head.ref,
    }
  })
  const result = makeBatch({ cwd, name, onto, prs, main: defaultBranch })
  for (const pr of result.skipped)
    console.error(`#${pr.number} is left out: its changes are on ${defaultBranch} already.`)
  const failed = gateBranch({ cwd, branch: result.branch, onto, without })
  if (failed) {
    console.error(
      [
        `The gate is red: ${result.branch} is NOT pushed (delete it before the next run).`,
        `  ${failed.command}`,
        ...failed.names.map((name) => `    ${name}`),
      ].join('\n'),
    )
    return 1
  }
  if (push) git(cwd, ['push', '-q', '-u', remote, result.branch])
  console.log(bodyOf(result, { without }))
  console.error(
    [
      `${result.branch}: ${result.applied.length} commits on ${defaultBranch}, the gate is green` +
        `${push ? ', pushed' : ''}. Next:`,
      ...(push ? [] : [`  git push -u ${remote} ${result.branch}`]),
      `  gh api -X POST 'repos/{owner}/{repo}/pulls' -f title='<title>' -f head=${result.branch} \\`,
      `    -f base=${defaultBranch} -F draft=false -F body=@body.md`,
    ].join('\n'),
  )
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
