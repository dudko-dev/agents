import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bodyOf, failuresIn, gateOf, makeBatch } from './batch.mjs'

const SCRIPT = fileURLToPath(new URL('batch.mjs', import.meta.url))
const temp = []
after(() => temp.forEach((dir) => rmSync(dir, { recursive: true, force: true })))
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-test-'))
  temp.push(dir)
  return dir
}

// Only the repository's own configuration: no identity, signing or hooks of the machine.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' })
for (const name of Object.keys(process.env)) {
  if (/^GIT_(AUTHOR|COMMITTER)_/.test(name)) delete process.env[name]
}

const CHANGELOG = '# Changelog\n\n## Unreleased\n\n## 1.0.0\n\n- First.\n'
const code = (...lines) => `${lines.join('\n')}\n`
const START = code('one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine')

/** A repository with `main`, and helpers to make pull request branches in it. */
const repository = () => {
  const cwd = tmp()
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), text)
    }
  }
  const commit = (message, files, author = 'Ann <ann@example.com>') => {
    write(files)
    git('add', '-A')
    git('commit', '-q', '-m', message, `--author=${author}`)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Bo')
  git('config', 'user.email', 'bo@example.com')
  commit('start', { 'src/a.txt': START, 'CHANGELOG.md': CHANGELOG })
  const branch = (name, from, ...commits) => {
    git('checkout', '-q', '-b', name, from)
    for (const [message, files, author] of commits) commit(message, files, author)
    const head = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'main')
    return head
  }
  const pr = (number, headRef, head, baseRef = 'main') => ({
    number,
    title: `Change ${headRef}`,
    head,
    headRef,
    baseRef,
    base: git('rev-parse', baseRef),
  })
  return { cwd, git, commit, branch, pr }
}

const entry = (text) => CHANGELOG.replace('## Unreleased\n', `## Unreleased\n\n- ${text}\n`)
const change = (from, to) => START.replace(`${from}\n`, `${to}\n`)

test('one commit per pull request, changelogs kept both, a stacked one only its own part', () => {
  const repo = repository()
  const first = repo.branch(
    'first',
    'main',
    ['wip', { 'src/a.txt': change('two', 'TWO') }, 'Cy <cy@example.com>'],
    ['more', { 'CHANGELOG.md': entry('First change.'), 'src/b.txt': code('b') }],
  )
  const stacked = repo.branch('stacked', 'first', ['on top', { 'src/c.txt': code('c') }])
  const second = repo.branch('second', 'main', [
    'x',
    { 'src/a.txt': change('eight', 'EIGHT'), 'CHANGELOG.md': entry('Second change.') },
  ])
  // main moved after the branches were made.
  repo.commit('main moves', { 'other.txt': code('o') })
  const before = repo.git('rev-parse', 'HEAD')

  const result = makeBatch({
    cwd: repo.cwd,
    name: 'demo',
    onto: 'main',
    prs: [
      repo.pr(1, 'first', first),
      repo.pr(2, 'second', second),
      // Targets main, as a retargeted pull request does: its start is found from #1.
      repo.pr(3, 'stacked', stacked),
    ],
  })
  assert.equal(result.branch, 'batch/demo')
  assert.deepEqual(repo.git('log', '--format=%s|%an', 'main..batch/demo').split('\n'), [
    'Change stacked (#3)|Ann',
    'Change second (#2)|Ann',
    'Change first (#1)|Cy',
  ])
  const show = (path) => repo.git('show', `batch/demo:${path}`)
  assert.equal(show('src/a.txt'), START.replace('two', 'TWO').replace('eight', 'EIGHT').trim())
  assert.match(show('CHANGELOG.md'), /- First change\.\n(.*\n)*- Second change\./)
  assert.equal(show('CHANGELOG.md').match(/^## Unreleased$/gm).length, 1)
  assert.deepEqual(result.applied[1].unioned, ['CHANGELOG.md'])
  assert.deepEqual(repo.git('diff', '--name-only', 'batch/demo~1', 'batch/demo'), 'src/c.txt')
  // The checkout is left as it was.
  assert.equal(repo.git('rev-parse', 'HEAD'), before)
  assert.equal(repo.git('status', '--porcelain'), '')
  assert.equal(repo.git('worktree', 'list').split('\n').length, 1)

  const body = bodyOf(result)
  assert.match(body, /^Status: ready for review\n/)
  assert.match(body, /for 3 reviewed pull requests/)
  assert.match(body, /changelogs only/)
  assert.ok(body.includes(`- Change second (#2) at \`${second.slice(0, 10)}\``))
})

test('a stacked pull request whose parent is not in the batch stops it', () => {
  const repo = repository()
  repo.branch('first', 'main', ['a', { 'src/b.txt': code('b') }])
  const stacked = repo.branch('stacked', 'first', ['c', { 'src/c.txt': code('c') }])
  const prs = [repo.pr(3, 'stacked', stacked, 'first')]
  assert.throws(
    () => makeBatch({ cwd: repo.cwd, name: 'demo', onto: 'main', prs }),
    /#3 is stacked on first/,
  )
  assert.equal(repo.git('branch', '--list', 'batch/*'), '')
  // The parent merged by rebase: its changes are on main, under another commit.
  repo.commit('a (#1)', { 'src/b.txt': code('b') })
  const result = makeBatch({ cwd: repo.cwd, name: 'demo', onto: 'main', prs })
  assert.equal(repo.git('diff', '--name-only', 'main', result.branch), 'src/c.txt')
})

test('any other conflict stops the batch and leaves nothing behind', () => {
  const repo = repository()
  const first = repo.branch('first', 'main', ['a', { 'src/a.txt': change('two', 'TWO') }])
  const second = repo.branch('second', 'main', [
    'b',
    { 'src/a.txt': change('two', '2'), 'CHANGELOG.md': entry('Second change.') },
  ])
  assert.throws(
    () =>
      makeBatch({
        cwd: repo.cwd,
        name: 'demo',
        onto: 'main',
        prs: [repo.pr(1, 'first', first), repo.pr(2, 'second', second)],
      }),
    /#2 conflicts in src\/a\.txt/,
  )
  assert.equal(repo.git('branch', '--list', 'batch/*'), '')
  assert.equal(repo.git('worktree', 'list').split('\n').length, 1)
})

test('a merge that dropped a line of a pull request is caught', () => {
  const repo = repository()
  // A merge driver that keeps what is there and reports success: the line never lands.
  repo.git('config', 'merge.drop.driver', 'true')
  repo.commit('attributes', { '.gitattributes': 'src/a.txt merge=drop\n' })
  const first = repo.branch('first', 'main', ['a', { 'src/a.txt': change('two', 'TWO') }])
  const second = repo.branch('second', 'main', ['b', { 'src/a.txt': change('eight', 'EIGHT') }])
  assert.throws(
    () =>
      makeBatch({
        cwd: repo.cwd,
        name: 'demo',
        onto: 'main',
        prs: [repo.pr(1, 'first', first), repo.pr(2, 'second', second)],
      }),
    /#2 lost lines:\n {2}src\/a\.txt: an added line is missing: EIGHT/,
  )
  assert.equal(repo.git('branch', '--list', 'batch/*'), '')
})

test('a branch that exists is left alone; a change already on main is left out', () => {
  const repo = repository()
  const done = repo.branch('done', 'main', ['a', { 'src/b.txt': code('b') }])
  const open = repo.branch('open', 'main', ['c', { 'src/c.txt': code('c') }])
  repo.commit('a (#1)', { 'src/b.txt': code('b') })
  repo.git('branch', 'batch/taken')
  const prs = [repo.pr(1, 'done', done), repo.pr(2, 'open', open)]
  assert.throws(() => makeBatch({ cwd: repo.cwd, name: 'taken', onto: 'main', prs }))
  assert.equal(repo.git('rev-parse', 'batch/taken'), repo.git('rev-parse', 'main'))
  const result = makeBatch({ cwd: repo.cwd, name: 'demo', onto: 'main', prs })
  assert.deepEqual(
    result.skipped.map(({ number }) => number),
    [1],
  )
  assert.match(bodyOf(result), /There were no conflicts\./)
})

test('from the command line: the gate on the combined tree, and the push only when it is green', () => {
  const repo = repository()
  repo.commit('the scripts have a test', {
    '.github/scripts/a.test.mjs': "import { test } from 'node:test'\ntest('a', () => {})\n",
  })
  const head = repo.branch('first', 'main', ['a', { 'src/b.txt': code('b') }])
  const remote = tmp()
  execFileSync('git', ['clone', '-q', '--bare', repo.cwd, remote])
  execFileSync('git', ['update-ref', 'refs/pull/7/head', head], { cwd: remote })
  repo.git('remote', 'add', 'origin', remote)
  // A `gh` that answers the requests the script makes, and a `pnpm` whose tests can fail.
  const bin = tmp()
  const answers = {
    'repos/{owner}/{repo}': { default_branch: 'main' },
    'repos/{owner}/{repo}/pulls/7': {
      state: 'open',
      title: "A title with 'quotes' and $(no shell)",
      base: { ref: 'main' },
      head: { ref: 'first' },
    },
  }
  const calls = join(bin, 'calls')
  const script = (name, body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env node\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const checks = `repos/{owner}/{repo}/commits/${head}/check-runs?check_name=CI%20result&per_page=100`
  script(
    'gh',
    `const checks = { check_runs: JSON.parse(process.env.CI_RESULT ?? '[{"conclusion":"success"}]') }
const answers = { ...${JSON.stringify(answers)}, [${JSON.stringify(checks)}]: checks }
process.stdout.write(JSON.stringify(answers[process.argv[3]]))`,
  )
  script(
    'pnpm',
    `const args = process.argv.slice(2).join(' ')
require('node:fs').appendFileSync(${JSON.stringify(calls)}, args + '\\n')
if (process.env.RED && args.startsWith('nx affected')) {
  console.log('✖ adds two numbers (1.5ms)')
  process.exit(1)
}`,
  )
  const run = (env, ...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: repo.cwd,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env },
      encoding: 'utf8',
    })
  const pushed = () =>
    execFileSync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads/batch'], {
      cwd: remote,
      encoding: 'utf8',
    }).trim()

  assert.equal(run({}, 'demo').status, 2)
  assert.equal(run({}, 'demo', '7; true').status, 2)
  assert.equal(run({}, 'demo', '7', '--without', 'js').status, 2)
  const moved = run({}, 'demo', '7@0000000')
  assert.equal(moved.status, 1)
  assert.match(moved.stderr, /#7 moved since it was reviewed/)

  // A run that was cancelled, is still going or never started is not a pass.
  for (const [verdict, said] of [
    ['[{"conclusion":"cancelled"}]', 'cancelled'],
    ['[{"conclusion":null,"status":"in_progress"}]', 'in_progress'],
    ['[]', 'missing'],
  ]) {
    const unproved = run({ CI_RESULT: verdict }, 'demo', '7')
    assert.equal(unproved.status, 1)
    assert.match(unproved.stderr, new RegExp(`#7 has no green CI at ${head}: .* is ${said}`))
    assert.equal(repo.git('branch', '--list', 'batch/demo').trim(), '')
  }

  const red = run({ RED: '1' }, 'demo', `7@${head.slice(0, 7)}`)
  assert.equal(red.status, 1, red.stderr)
  assert.match(red.stderr, /The gate is red: batch\/demo is NOT pushed/)
  assert.match(red.stderr, /\n {4}adds two numbers\n/)
  assert.equal(red.stdout, '')
  assert.equal(pushed(), '')
  repo.git('branch', '-q', '-D', 'batch/demo')

  const made = run({}, 'demo', '7')
  assert.equal(made.status, 0, made.stderr)
  assert.match(made.stdout, /^Status: ready for review\n/)
  assert.match(made.stdout, /The gate \(.*\) passed on the combined tree before the push\./)
  assert.equal(pushed(), 'batch/demo')
  assert.equal(
    repo.git('log', '-1', '--format=%s', 'batch/demo'),
    "A title with 'quotes' and $(no shell) (#7)",
  )
  assert.match(
    readFileSync(calls, 'utf8'),
    /^install --frozen-lockfile --prefer-offline\nnx affected -t typecheck format:check build test --exclude=site --base=/m,
  )
})

test('the gate of a batch is the one of CI, for what the batch affects', () => {
  assert.deepEqual(gateOf(['packages/agent-web/src/a.ts']), [{ part: 'js', mode: 'affected' }])
  assert.deepEqual(gateOf(['packages/agent-rust/src/a.rs', 'packages/agent-dart/lib/a.dart']), [
    { part: 'js', mode: 'affected' },
    { part: 'dart', mode: 'affected' },
    { part: 'rust', mode: 'affected' },
  ])
  assert.deepEqual(gateOf(['pnpm-lock.yaml']), [{ part: 'js', mode: 'all' }])
})

test('a red gate names the test, whatever ran it', () => {
  const output = [
    '\x1b[31m✖ keeps the order (3.2ms)\x1b[39m',
    '✖ failing tests:',
    'not ok 3 - reads the file',
    "00:02 +4 -1: test/store_test.dart: a chat's merge [E]",
    'test run_lease::tests::expires ... FAILED',
    "src/a.ts(4,7): error TS2322: Type 'x' is not assignable.",
    'error[E0308]: mismatched types',
    '[warn] src/b.ts',
    '- @dudko.dev/agent-web:test',
    'ordinary line',
  ].join('\n')
  assert.deepEqual(failuresIn(output), [
    'keeps the order',
    'reads the file',
    "test/store_test.dart: a chat's merge",
    'run_lease::tests::expires',
    "src/a.ts(4,7): error TS2322: Type 'x' is not assignable.",
    'error[E0308]: mismatched types',
    'src/b.ts',
    '@dudko.dev/agent-web:test',
  ])
  assert.deepEqual(failuresIn('something odd\n\nhappened\n'), ['something odd', 'happened'])
})
