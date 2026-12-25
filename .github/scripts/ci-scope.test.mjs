import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CALLED,
  FULL,
  FULL_PR,
  LIGHT,
  NOT_WEB,
  levelOf,
  matches,
  planOf,
  scopeOf,
  verdictOf,
} from './ci-scope.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SCRIPT = fileURLToPath(new URL('ci-scope.mjs', import.meta.url))
const all = { code: true, others: true, web: true }
const scope = (files) => {
  const { move: _, ...rest } = scopeOf(files)
  return rest
}

test('what a change needs', () => {
  assert.deepEqual(scope(['packages/agent-rust/src/lib.rs']), {
    code: true,
    others: false,
    web: false,
  })
  for (const file of ['packages/agent/src/agent.ts', 'apps/app-flutter/lib/main.dart'])
    assert.deepEqual(scope([file]), { code: true, others: true, web: false }, file)
  assert.deepEqual(scope(['README.md', 'packages/agent-web/README.md']), {
    code: false,
    others: false,
    web: false,
  })
  assert.equal(scopeOf(['apps/app/src/storage/migrate.ts']).move, true)
  assert.equal(scopeOf(['apps/app/src/chat/view.tsx']).move, false)
})

test('guard: one file from anywhere else runs everything', () => {
  for (const file of [
    'packages/agent-web/src/index.ts',
    'packages/agent-protocol/storage/scenarios/a.json',
    'packages/agent-store-indexeddb/src/index.ts',
    'packages/something-new/index.ts',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    '.github/scripts/ci-scope.mjs',
  ])
    assert.deepEqual(scope(['packages/agent-rust/src/lib.rs', file]), all, file)
  assert.deepEqual(scopeOf([]), { ...all, move: true })
})

test('guard: no web package or app depends on a folder that skips the browser suites', () => {
  const manifests = ['packages', 'apps'].flatMap((group) =>
    readdirSync(join(ROOT, group))
      .map((name) => `${group}/${name}/`)
      .filter((dir) => existsSync(join(ROOT, dir, 'package.json')))
      .map((dir) => [dir, JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'))]),
  )
  const skipped = new Set(
    manifests.filter(([dir]) => NOT_WEB.includes(dir)).map(([, { name }]) => name),
  )
  assert.ok(skipped.has('@dudko.dev/agent'))
  // The VS Code extension and the protocol's tests use the Node core: their jobs are not `web`.
  const mayUse = new Set(['apps/vscode/', 'packages/agent-protocol/', ...NOT_WEB])
  for (const [dir, manifest] of manifests) {
    if (mayUse.has(dir)) continue
    const deps = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    assert.deepEqual(
      deps.filter((name) => skipped.has(name)),
      [],
      dir,
    )
  }
})

test('guard: every folder of the lists is there', () => {
  // A prefix may stop in the middle of a name (`src/storage` for storage.ts and storage/).
  const there = (path) =>
    existsSync(join(ROOT, path)) ||
    readdirSync(join(ROOT, dirname(path))).some((name) => name.startsWith(basename(path)))
  for (const dir of NOT_WEB) assert.ok(existsSync(join(ROOT, dir)), dir)
  for (const prefix of Object.values(LIGHT).flat()) assert.ok(there(prefix), prefix)
  for (const pattern of Object.values(CALLED).flat())
    assert.ok(there(pattern.replace(/\/\*\*$/, '')), pattern)
})

test('the level: an ordinary pull request is light', () => {
  assert.equal(levelOf({ event: 'pull_request', headRef: 'fix/a', labels: [] }), 'light')
  assert.equal(levelOf({ event: 'pull_request', headRef: 'fix/batch/a', labels: ['bug'] }), 'light')
  assert.equal(levelOf({ event: 'pull_request', headRef: 'batch/a', labels: [] }), 'full')
  assert.equal(levelOf({ event: 'pull_request', headRef: 'fix/a', labels: ['full-ci'] }), 'full')
  for (const event of ['merge_group', 'push', 'workflow_dispatch'])
    assert.equal(levelOf({ event }), 'full', event)
})

const light = (...files) => planOf({ event: 'pull_request', headRef: 'fix/a', files })
const full = (...files) => planOf({ event: 'merge_group', files })

test('light: Checks for what is affected, and the suites of what was touched', () => {
  const cases = [
    ['packages/agent-web/src/agent/runner.ts', ['checks', 'e2e']],
    ['packages/agent-web-svelte/src/index.ts', ['checks', 'e2e-svelte']],
    ['apps/app/src/chat/view.tsx', ['checks', 'e2e-app']],
    ['apps/app/src/storage.ts', ['checks', 'e2e-app', 'e2e-app-switch']],
    ['apps/site/public/_headers', ['checks', 'e2e-site', 'e2e-site-widget']],
    ['packages/agent-dart/lib/agent.dart', ['checks', 'dart']],
    ['packages/agent-store-sqlite-dart/lib/store.dart', ['checks', 'dart-store']],
    ['packages/agent-rust/src/lib.rs', ['checks', 'rust']],
    ['packages/agent/src/agent.ts', ['checks']],
    ['apps/vscode/src/extension.ts', ['checks', 'e2e-vscode']],
  ]
  for (const [file, jobs] of cases) {
    const plan = light(file)
    assert.deepEqual(plan.jobs.toSorted(), jobs.toSorted(), file)
    assert.equal(plan.checks, 'affected', file)
  }
  assert.deepEqual(light('packages/agent-flutter/lib/a.dart').flutter, ['package'])
  assert.deepEqual(light('apps/app-flutter/lib/main.dart').flutter, ['app'])
  assert.deepEqual(
    light('apps/app-flutter/lib/main.dart', 'packages/agent-flutter/lib/a.dart').flutter,
    ['package', 'app'],
  )
  assert.deepEqual(light('packages/agent-web/src/storage/db.ts').jobs, ['checks', 'e2e'])
})

test('light: Markdown only, and the files of the whole repository', () => {
  assert.deepEqual(light('README.md', 'packages/agent-web/docs/a.md'), {
    level: 'light',
    jobs: ['checks'],
    checks: 'docs',
    flutter: [],
  })
  for (const file of ['pnpm-lock.yaml', '.github/workflows/ci.yml', 'nx.json', '.prettierrc.json'])
    assert.equal(light(file).checks, 'all', file)
  // Nothing known about the change: every project.
  assert.equal(light().checks, 'all')
})

test('full: by the changed files in the queue, everything on main and by hand', () => {
  assert.deepEqual(full('packages/agent-rust/src/lib.rs').jobs, [
    'checks',
    'rust',
    'e2e-site-widget',
  ])
  assert.deepEqual(full('README.md').jobs, ['checks'])
  const web = full('packages/agent-web/src/index.ts')
  assert.equal(web.checks, 'all')
  assert.deepEqual(web.flutter, ['all'])
  for (const id of [...FULL.code, ...FULL.others, ...FULL.web, 'support-cloudflare'])
    assert.ok(web.jobs.includes(id), id)
  assert.ok(!web.jobs.includes('swarm'))
  assert.ok(full('packages/agent/src/agent.ts').jobs.includes('swarm'))

  const push = planOf({ event: 'push' })
  const byHand = planOf({ event: 'workflow_dispatch' })
  const every = ['checks', ...Object.values(FULL).flat()]
  assert.deepEqual(push.jobs.toSorted(), every.toSorted())
  assert.deepEqual(byHand.jobs.toSorted(), [...every, ...Object.keys(CALLED)].toSorted())
})

test('guard: the full level never runs less than the light one', () => {
  const samples = [
    ...Object.values(LIGHT)
      .flat()
      .map((prefix) => (prefix.endsWith('/') ? `${prefix}a.ts` : prefix)),
    'packages/agent-flutter/lib/a.dart',
    'apps/app-flutter/lib/main.dart',
  ]
  for (const file of samples) {
    const jobs = full(file).jobs
    for (const id of light(file).jobs) assert.ok(jobs.includes(id), `${file}: ${id}`)
  }
})

test('the verdict: a job may be skipped only when it is not in the plan', () => {
  const needs = (results, planned = ['checks', 'rust']) => ({
    changes: { result: 'success', outputs: { jobs: JSON.stringify(planned), level: 'light' } },
    ...Object.fromEntries(Object.entries(results).map(([id, result]) => [id, { result }])),
  })
  assert.deepEqual(verdictOf(needs({ checks: 'success', rust: 'success', e2e: 'skipped' })), [])
  assert.deepEqual(verdictOf(needs({ checks: 'success', rust: 'skipped' })), ['rust: skipped'])
  assert.deepEqual(verdictOf(needs({ checks: 'failure', rust: 'success' })), ['checks: failure'])
  assert.deepEqual(verdictOf(needs({ checks: 'success', rust: 'cancelled' })), ['rust: cancelled'])
  assert.deepEqual(verdictOf(needs({ checks: 'success', rust: 'success', e2e: 'cancelled' })), [
    'e2e: cancelled',
  ])
  assert.deepEqual(verdictOf(needs({ checks: 'success' })), [
    'rust: planned, but "CI result" does not need it',
  ])
  for (const result of ['failure', 'skipped', 'cancelled'])
    assert.deepEqual(verdictOf({ changes: { result, outputs: {} } }), [`changes: ${result}`])
  assert.deepEqual(verdictOf({}), ['changes: missing'])
})

test('the command line, as the workflow calls it', () => {
  const plan = execFileSync(process.execPath, [SCRIPT, 'plan'], {
    input: 'packages/agent-rust/src/lib.rs\n',
    env: { EVENT: 'pull_request', HEAD_REF: 'fix/a', LABELS: '[]' },
    encoding: 'utf8',
  })
  assert.equal(plan, 'level=light\njobs=["checks","rust"]\nchecks=affected\nflutter=[]\n')
  // `toJSON` of the labels of an event that is no pull request.
  const push = execFileSync(process.execPath, [SCRIPT, 'plan'], {
    input: '',
    env: { EVENT: 'push', HEAD_REF: '', LABELS: 'null' },
    encoding: 'utf8',
  })
  assert.match(push, /^level=full\n/)

  const result = (rust) =>
    spawnSync(process.execPath, [SCRIPT, 'result'], {
      env: {
        NEEDS: JSON.stringify({
          changes: { result: 'success', outputs: { jobs: '["rust"]', level: 'light' } },
          rust: { result: rust },
        }),
      },
      encoding: 'utf8',
    })
  assert.equal(result('success').status, 0)
  assert.equal(result('failure').status, 1)
  assert.match(result('failure').stdout, /- rust: failure/)
})

// The workflows, read as text: no YAML parser is a dependency of the repository's root.
const workflow = (name) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8')
const jobsOf = (text) => {
  const blocks = text.slice(text.indexOf('\njobs:\n') + 7).split(/^(?= {2}[\w-]+:$)/m)
  return Object.fromEntries(
    blocks.flatMap((block) => {
      const id = /^ {2}([\w-]+):$/m.exec(block)?.[1]
      return id ? [[id, block]] : []
    }),
  )
}

test('guard: ci.yml has the jobs of the plan, each held to it, and "CI result" needs them all', () => {
  const jobs = jobsOf(workflow('ci.yml'))
  const planned = ['checks', ...Object.values(FULL).flat(), ...Object.keys(CALLED)]
  assert.deepEqual(Object.keys(jobs).toSorted(), [...planned, 'changes', 'result'].toSorted())
  for (const id of Object.keys(LIGHT)) assert.ok(planned.includes(id), id)

  const needs = /^ {4}needs:\n((?: {6}- [\w-]+\n)+)/m.exec(jobs.result)[1]
  assert.deepEqual(
    needs.match(/[\w-]+(?=\n)/g).toSorted(),
    Object.keys(jobs)
      .filter((id) => id !== 'result')
      .toSorted(),
  )
  assert.match(jobs.result, /^ {4}if: always\(\) && /m)
  // The name a branch rule requires. Plain text: a cancelled job shows an expression as written.
  assert.match(jobs.result, /^ {4}name: CI result$/m)
  for (const id of planned.filter((id) => id !== 'checks')) {
    const condition = `if: contains(fromJSON(needs.changes.outputs.jobs || '[]'), '${id}')\n`
    assert.ok(jobs[id].includes(condition), id)
    assert.match(jobs[id], /^ {4}needs: changes$/m, id)
  }
  for (const id of Object.keys(CALLED))
    assert.ok(jobs[id].includes(`uses: ./.github/workflows/${id}.yml\n`), id)
})

test('guard: each called example workflow takes the call, on the paths ci.yml calls it for', () => {
  const list = (block) => [...block.matchAll(/^ {6}- '([^']+)'$/gm)].map((found) => found[1])
  for (const [name, paths] of Object.entries(CALLED)) {
    const text = workflow(`${name}.yml`)
    const push = /^ {2}push:\n {4}branches: \[main\]\n {4}paths:\n(?: {6}.*\n)+/m.exec(text)[0]
    assert.deepEqual(list(push).toSorted(), paths.toSorted(), name)
    // A pull request starts it by itself for no more than a push does.
    const pr = /^ {2}pull_request:\n {4}branches: \[main\]\n {4}paths:\n(?: {6}.*\n)+/m.exec(
      text,
    )[0]
    for (const path of list(pr)) assert.ok(paths.includes(path), `${name}: ${path}`)
    assert.match(text, /^ {2}workflow_call:\n {4}inputs:\n(?: {6}#.*\n)* {6}from-ci:/m, name)
    // `github.workflow` in a called workflow is the caller's name: it would share ci.yml's group.
    assert.ok(text.includes(`group: "${name}\${{ inputs.from-ci && ' (from CI)' || '' }} @ `), name)
    for (const [id, block] of Object.entries(jobsOf(text))) {
      // A job with `needs` follows the job it needs.
      if (/^ {4}needs:/m.test(block)) continue
      assert.ok(block.includes(`!(${FULL_PR})`), `${name}: ${id}`)
    }
  }
})

test('the matrix of Checks: the Node versions of each level', () => {
  const checks = jobsOf(workflow('ci.yml')).checks
  assert.ok(
    checks.includes(
      `fromJSON((github.event_name != 'pull_request' || ${FULL_PR}) && '["22","24","26"]' || '["24"]')`,
    ),
  )
})

test('guard: a superseded run of a pull request is cancelled in every workflow', () => {
  const names = readdirSync(join(ROOT, '.github/workflows'))
  const started = names.filter((name) => /^ {2}pull_request:/m.test(workflow(name)))
  assert.ok(started.includes('ci.yml') && started.includes('live-model.yml'))
  for (const name of started) {
    const concurrency = /^concurrency:\n(?: {2}.*\n)+/m.exec(workflow(name))?.[0]
    assert.ok(concurrency, name)
    // ci.yml alone lets a run go on, when a label that changes nothing is added.
    const cancel =
      name === 'ci.yml'
        ? "${{ github.event.action != 'labeled' || github.event.label.name == 'full-ci' }}"
        : 'true'
    assert.ok(concurrency.includes(`\n  cancel-in-progress: ${cancel}\n`), name)
    // By number: two forks' branches of one name are not one pull request.
    assert.ok(concurrency.includes('github.event.pull_request.number'), name)
  }
})

test('guard: every workflow writes the full level of a pull request in the same words', () => {
  for (const name of readdirSync(join(ROOT, '.github/workflows'))) {
    const text = workflow(name)
    const uses = text.split("startsWith(github.head_ref, 'batch/')").length - 1
    assert.equal(text.split(FULL_PR).length - 1, uses, name)
  }
})

test('matches: a folder pattern or one file', () => {
  assert.ok(matches('packages/agent/**', 'packages/agent/src/a.ts'))
  assert.ok(!matches('packages/agent/**', 'packages/agent-web/src/a.ts'))
  assert.ok(matches('pnpm-lock.yaml', 'pnpm-lock.yaml'))
  assert.ok(!matches('pnpm-lock.yaml', 'a/pnpm-lock.yaml'))
})
