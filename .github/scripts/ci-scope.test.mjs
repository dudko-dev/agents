import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CALLED,
  FULL,
  GATES,
  LIGHT,
  NOT_WEB,
  gateSteps,
  levelOf,
  matches,
  planOf,
  rerunOf,
  scopeOf,
  verdictOf,
} from './ci-scope.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SCRIPT = fileURLToPath(new URL('ci-scope.mjs', import.meta.url))
const all = { code: true, others: true, web: true }
const scope = (files) => {
  const { move: _, audio: __, ...rest } = scopeOf(files)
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
  assert.deepEqual(scopeOf([]), { ...all, move: true, audio: true })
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
  for (const pattern of Object.values(CALLED).flatMap((entry) => entry.full))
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

test('the level: a draft has the gate only, whatever its branch or labels', () => {
  for (const run of [{}, { headRef: 'batch/a' }, { labels: ['full-ci'] }])
    assert.equal(levelOf({ event: 'pull_request', draft: true, ...run }), 'draft')
  // Only a pull request can be a draft.
  for (const event of ['merge_group', 'push', 'workflow_dispatch'])
    assert.equal(levelOf({ event, draft: true }), 'full', event)
  for (const files of [
    ['packages/agent-rust/src/lib.rs'],
    ['apps/app-flutter/lib/main.dart', 'apps/app/src/main.tsx'],
    ['README.md'],
    ['.github/workflows/ci.yml'],
    ['.github/workflows/flutter-platforms.yml', 'pnpm-lock.yaml'],
  ]) {
    const ready = planOf({ event: 'pull_request', headRef: 'fix/a', files })
    const draft = planOf({ event: 'pull_request', headRef: 'fix/a', files, draft: true })
    const gates = ready.jobs.filter((id) => GATES.includes(id))
    assert.deepEqual(draft, { ...ready, level: 'draft', jobs: gates, flutter: [] }, files.join())
    assert.ok(gates.length > 0 && gates.length < ready.jobs.length, files.join())
  }
})

test('guard: a draft gets no "CI result" and no CodeQL; ready for review, it gets both', () => {
  const ci = workflow('ci.yml')
  assert.match(ci, /^ {4}types: \[.*\bready_for_review\b.*\]$/m)
  assert.match(ci, /^ {10}DRAFT: \$\{\{ github\.event\.pull_request\.draft == true \}\}$/m)
  const result = ci.slice(ci.indexOf('\n  result:\n'))
  assert.match(result, /if: >-\n +always\(\) && github\.event\.pull_request\.draft != true &&\n/)
  const codeql = workflow('codeql.yml')
  assert.match(codeql, /^ {4}types: \[.*\bready_for_review\b.*\]$/m)
  assert.match(codeql, /^ {2}scope:\n.*\n {4}if: github\.event\.pull_request\.draft != true\n/m)
})

const light = (...files) => planOf({ event: 'pull_request', headRef: 'fix/a', files })
const batch = (...files) => planOf({ event: 'pull_request', headRef: 'batch/a', files })
const full = (...files) => planOf({ event: 'merge_group', files })
const sorted = (list) => list.toSorted()

test('light: the gate, and the suites of what was touched', () => {
  const cases = [
    ['packages/agent-web/src/agent/runner.ts', ['gate-js', 'e2e']],
    ['packages/agent-web-svelte/src/index.ts', ['gate-js', 'e2e-svelte']],
    ['apps/app/src/chat/view.tsx', ['gate-js', 'e2e-app']],
    ['apps/app/src/storage.ts', ['gate-js', 'e2e-app', 'e2e-app-switch']],
    ['apps/site/public/_headers', ['gate-js', 'e2e-site', 'e2e-site-widget', 'checks-site']],
    [
      'packages/agent-dart/lib/agent.dart',
      ['gate-js', 'gate-dart', 'dart', 'dart-quickjs', 'dart-sqlite', 'flutter-on-device'],
    ],
    ['packages/agent-store-sqlite-dart/lib/store.dart', ['gate-js', 'gate-dart', 'dart-store']],
    ['packages/agent-rust/src/lib.rs', ['gate-js', 'gate-rust', 'rust']],
    ['packages/agent-audio-native/src/device.rs', ['gate-js', 'audio-native']],
    ['packages/agent/src/agent.ts', ['gate-js']],
    ['packages/agent/tests/helpers/model.ts', ['gate-js', 'live-model']],
    ['apps/vscode/src/extension.ts', ['gate-js', 'e2e-vscode']],
    ['examples/swarm/src/index.ts', ['gate-js', 'swarm']],
  ]
  for (const [file, jobs] of cases) {
    const plan = light(file)
    assert.deepEqual(sorted(plan.jobs), sorted(jobs), file)
    assert.equal(plan.checks, 'affected', file)
    assert.equal(plan.gates, 'affected', file)
  }
  assert.deepEqual(light('packages/agent-flutter/lib/a.dart').flutter, ['package'])
  assert.deepEqual(light('apps/app-flutter/lib/main.dart').flutter, ['app'])
  assert.deepEqual(
    light('apps/app-flutter/lib/main.dart', 'packages/agent-flutter/lib/a.dart').flutter,
    ['package', 'app'],
  )
  // No macOS or Windows build at the light level.
  assert.ok(!light('apps/app-flutter/lib/main.dart').jobs.includes('flutter-platforms'))
  // The app's text-to-speech plugin: the app's part and the site (its build compiles the app), no
  // web suite; at the full level every platform it has native code for.
  const plugin = 'packages/agent-flutter-tts/windows/dudko_tts_plugin.cpp'
  assert.deepEqual(light(plugin).flutter, ['app'])
  assert.deepEqual(
    sorted(light(plugin).jobs),
    sorted(['gate-js', 'gate-dart', 'flutter', 'checks-site']),
  )
  assert.ok(batch(plugin).jobs.includes('flutter-platforms'))
  assert.ok(!batch(plugin).jobs.includes('e2e'))
})

test('light: Markdown only, and the files of the whole repository', () => {
  const docs = light('README.md', 'packages/agent-web/docs/a.md')
  assert.deepEqual(docs.jobs, ['gate-js', 'checks-site'])
  assert.equal(docs.checks, 'docs')
  // A changelog beside code does not bring the site in.
  assert.deepEqual(light('packages/agent/src/a.ts', 'packages/agent/CHANGELOG.md').jobs, [
    'gate-js',
  ])
  for (const file of ['pnpm-lock.yaml', 'nx.json', '.prettierrc.json', '.github/workflows/x.yml']) {
    const plan = light(file)
    assert.equal(plan.checks, 'all', file)
    assert.ok(plan.jobs.includes('checks-site'), file)
    assert.ok(!plan.jobs.includes('gate-dart'), file)
  }
  // The CI's own core, or nothing known about the change: every gate over everything.
  for (const files of [['.github/workflows/ci.yml'], ['.github/scripts/ci-scope.mjs'], []]) {
    const plan = light(...files)
    assert.deepEqual(
      plan.jobs.filter((id) => GATES.includes(id)),
      GATES,
      String(files),
    )
    assert.equal(plan.checks, 'all')
    assert.equal(plan.gates, 'all')
  }
})

test('full: by the changed files in the queue and on a batch, everything on main and by hand', () => {
  assert.deepEqual(sorted(full('packages/agent-rust/src/lib.rs').jobs), [
    'checks',
    'checks-site',
    'e2e-site-widget',
    'gate-js',
    'gate-rust',
    'rust',
  ])
  assert.deepEqual(sorted(full('README.md').jobs), ['checks', 'checks-site', 'gate-js'])
  const web = batch('packages/agent-web/src/index.ts')
  assert.equal(web.checks, 'all')
  assert.equal(web.gates, 'affected')
  assert.deepEqual(web.flutter, ['all'])
  assert.deepEqual(web.node, ['22', '26'])
  for (const id of [...FULL.code, ...FULL.others, ...FULL.web, 'support-cloudflare'])
    assert.ok(web.jobs.includes(id), id)
  assert.ok(!web.jobs.includes('swarm'))
  assert.ok(batch('packages/agent/src/agent.ts').jobs.includes('swarm'))
  assert.ok(batch('apps/app-flutter/lib/main.dart').jobs.includes('flutter-platforms'))
  assert.equal(full('packages/agent-dart/lib/a.dart').gates, 'all')

  const push = planOf({ event: 'push' })
  const byHand = planOf({ event: 'workflow_dispatch' })
  const every = ['checks', ...Object.values(FULL).flat()]
  const examples = Object.keys(CALLED).filter((id) => CALLED[id].dispatch)
  // No gate: everything at once, and Node 24 among the Checks.
  assert.deepEqual(sorted(push.jobs), sorted(every))
  assert.deepEqual(sorted(byHand.jobs), sorted([...every, ...examples]))
  assert.deepEqual(push.node, ['22', '24', '26'])
  // The live model is started by name after a run by hand (autoupdate.yml, claude.yml).
  assert.ok(!byHand.jobs.includes('live-model'))
})

test('the native audio module: its own job, when it changes and never in a draft', () => {
  const file = 'packages/agent-audio-native/src/device.rs'
  for (const plan of [light(file), batch(file), full(file)])
    assert.ok(plan.jobs.includes('audio-native'), plan.level)
  const draft = planOf({ event: 'pull_request', headRef: 'fix/a', draft: true, files: [file] })
  assert.ok(!draft.jobs.includes('audio-native'))
  // Not for another crate, the lockfile or the extension that uses it; not for its Markdown.
  for (const other of [
    'packages/agent-rust/src/lib.rs',
    'apps/vscode/src/extension.ts',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    'packages/agent-audio-native/README.md',
  ])
    for (const plan of [light(other), full(other)])
      assert.ok(!plan.jobs.includes('audio-native'), `${plan.level}: ${other}`)
  // The job runs what the crate's project names, on Linux.
  const ci = workflow('ci.yml')
  const from = ci.indexOf('\n  audio-native:\n')
  const job = ci.slice(from, ci.indexOf('\n  flutter:\n', from))
  assert.match(job, /runs-on: ubuntu-latest/)
  assert.match(
    job,
    /rust:format-check rust:licenses rust:check rust:test -p @dudko\.dev\/agent-audio-native/,
  )
})

test('guard: the full level never runs less than the light one', () => {
  const samples = [
    ...Object.values(LIGHT)
      .flat()
      .map((prefix) => (prefix.endsWith('/') ? `${prefix}a.ts` : prefix)),
    ...Object.values(CALLED)
      .flatMap((entry) => entry.light)
      .map((pattern) => pattern.replace('**', 'a.ts')),
    'packages/agent-flutter/lib/a.dart',
    'apps/app-flutter/lib/main.dart',
    'README.md',
  ]
  for (const file of samples) {
    const jobs = batch(file).jobs
    for (const id of light(file).jobs) assert.ok(jobs.includes(id), `${file}: ${id}`)
  }
})

test('the gate: what each part runs', () => {
  const lines = (part, options) => gateSteps(part, options).map((step) => step.args.join(' '))
  assert.deepEqual(lines('js', { mode: 'affected' }), [
    'pnpm nx affected -t typecheck format:check build test --exclude=site --base=HEAD^1 --head=HEAD',
    'node --test .github/scripts/*.test.mjs',
  ])
  assert.match(lines('js', { mode: 'all' })[0], /^pnpm nx run-many -t .* test --exclude=site$/)
  assert.deepEqual(lines('js', { mode: 'docs' }), ['node --test .github/scripts/*.test.mjs'])
  const [get, analyze, tests] = lines('dart', { mode: 'affected', base: 'abc' })
  assert.match(get, /^pnpm nx affected -t dart:get flutter:get --parallel=1 --base=abc/)
  assert.match(analyze, /dart:analyze dart:format-check .*flutter:analyze .*--base=abc/)
  assert.match(tests, /-t dart:test --exclude=.*agent-flutter-llamadart/)
  assert.ok(!tests.includes('flutter:test'))
  const rust = gateSteps('rust', { mode: 'all' })
  assert.match(rust[0].args.join(' '), /rust:format-check rust:check/)
  assert.deepEqual(rust[1], {
    args: ['cargo', 'test', '--locked', '--all-features', '--lib'],
    cwd: 'packages/agent-rust/',
  })
  assert.throws(() => gateSteps('go', { mode: 'all' }))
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
  // A red gate: named, and what waited for it in one line.
  const gated = { 'gate-js': 'failure', checks: 'skipped', rust: 'skipped' }
  assert.deepEqual(verdictOf(needs(gated, ['gate-js', 'checks', 'rust'])), [
    'gate-js: failure',
    'not started, the gate is not green: checks, rust',
  ])
  for (const result of ['failure', 'skipped', 'cancelled'])
    assert.deepEqual(verdictOf({ changes: { result, outputs: {} } }), [`changes: ${result}`])
  assert.deepEqual(verdictOf({}), ['changes: missing'])
})

test('a run is run again only when nothing but the want of a runner turned it red', () => {
  const ran = { steps: [{ conclusion: 'failure' }] }
  const state = (changes = {}) => ({
    repo: 'o/r',
    head: 'abc',
    active: 0,
    run: {
      conclusion: 'failure',
      run_attempt: 1,
      event: 'pull_request',
      head_sha: 'abc',
      head_repository: { full_name: 'o/r' },
    },
    jobs: [
      { name: 'Gate (JavaScript)', conclusion: 'success', ...ran },
      { name: 'Flutter platform builds / ios', conclusion: 'cancelled', steps: [] },
      { name: 'Rust core', conclusion: 'skipped', steps: [] },
      { name: 'CI result', conclusion: 'failure', ...ran },
    ],
    ...changes,
  })
  assert.ok(rerunOf(state()))
  const run = (more) => state({ run: { ...state().run, ...more } })
  for (const [why, other] of [
    ['cancelled', run({ conclusion: 'cancelled' })],
    ['a second attempt', run({ run_attempt: 2 })],
    ['the merge queue', run({ event: 'merge_group' })],
    ['a fork', run({ head_repository: { full_name: 'x/r' } })],
    ['a newer head', state({ head: 'def' })],
    ['another run going', state({ active: 1 })],
    ['a real failure', state({ jobs: [...state().jobs, { conclusion: 'failure', ...ran }] })],
    ['nothing lost', state({ jobs: state().jobs.filter((job) => job.conclusion !== 'cancelled') })],
    ['no verdict', state({ jobs: state().jobs.slice(0, 3) })],
  ])
    assert.ok(!rerunOf(other), why)
})

// A `pnpm` (or `gh`) of the test's own, first in PATH.
const fake = (name, body) => {
  const bin = mkdtempSync(join(tmpdir(), 'ci-scope-'))
  writeFileSync(join(bin, name), `#!/usr/bin/env node\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
  return bin
}

test('the command line, as the workflow calls it', () => {
  const plan = execFileSync(process.execPath, [SCRIPT, 'plan'], {
    input: 'packages/agent-rust/src/lib.rs\n',
    env: { EVENT: 'pull_request', HEAD_REF: 'fix/a', LABELS: '[]' },
    encoding: 'utf8',
  })
  assert.equal(
    plan,
    'level=light\njobs=["gate-js","gate-rust","rust"]\nchecks=affected\ngates=affected\n' +
      'node=["22","26"]\nflutter=[]\nmacos=false\n',
  )
  const draft = execFileSync(process.execPath, [SCRIPT, 'plan'], {
    input: 'packages/agent-rust/src/lib.rs\n',
    env: { EVENT: 'pull_request', HEAD_REF: 'fix/a', LABELS: '["full-ci"]', DRAFT: 'true' },
    encoding: 'utf8',
  })
  assert.match(draft, /^level=draft\njobs=\["gate-js","gate-rust"\]\n/)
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

  // A gate stops at its first failing command and gives its status.
  const bin = fake('pnpm', "console.log('pnpm ran');process.exit(3)")
  try {
    const gate = spawnSync(process.execPath, [SCRIPT, 'gate', 'js'], {
      // In an empty folder: a gate that went on would find no test there to run.
      cwd: bin,
      env: { PATH: `${bin}:${process.env.PATH}`, CHECKS: 'all' },
      encoding: 'utf8',
    })
    assert.equal(gate.status, 3, gate.stderr)
    assert.match(gate.stdout, /^\$ pnpm nx run-many [^\n]*\npnpm ran\n$/)
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
})

// The workflows, read as text: no YAML parser is a dependency of the repository's root.
const workflow = (name) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8')
const jobsOf = (text) => {
  const blocks = text.slice(text.indexOf('\njobs:\n') + 7).split(/^(?= {2}[\w-]+:$)/m)
  return Object.fromEntries(
    blocks.flatMap((block) => {
      const id = /^ {2}([\w-]+):$/m.exec(block)?.[1]
      // Without the comments that lead to the next job.
      return id ? [[id, block.replace(/(?:^(?: {2}#.*)?\n)+$/m, '')]] : []
    }),
  )
}
const LIGHT_RUN =
  "github.event_name == 'pull_request' && !startsWith(github.head_ref, 'batch/') && !contains(github.event.pull_request.labels.*.name, 'full-ci')"
const SAME_REPO = `(${LIGHT_RUN} && github.event.pull_request.head.repo.full_name == github.repository)`
const planned = [
  ...GATES,
  'checks',
  'checks-site',
  ...Object.values(FULL).flat(),
  ...Object.keys(CALLED),
]
const inPlan = (id) => `contains(fromJSON(needs.changes.outputs.jobs || '[]'), '${id}')\n`

test('guard: ci.yml has the jobs of the plan, each held to it, and "CI result" needs them all', () => {
  const jobs = jobsOf(workflow('ci.yml'))
  const stops = Object.keys(jobs).filter((id) => id.startsWith('stop-'))
  assert.deepEqual(sorted(Object.keys(jobs)), sorted([...planned, ...stops, 'changes', 'result']))
  for (const id of Object.keys(LIGHT)) assert.ok(planned.includes(id), id)

  const needs = /^ {4}needs:\n((?: {6}- [\w-]+\n)+)/m.exec(jobs.result)[1]
  assert.deepEqual(
    sorted(needs.match(/[\w-]+(?=\n)/g)),
    sorted(Object.keys(jobs).filter((id) => id !== 'result' && !stops.includes(id))),
  )
  assert.match(jobs.result, /^ {4}if: >-\n {6}always\(\) && /m)
  // The name a branch rule requires. Plain text: a cancelled job shows an expression as written.
  assert.match(jobs.result, /^ {4}name: CI result$/m)
  for (const id of planned) assert.ok(jobs[id].includes(inPlan(id)), id)
})

test('guard: two stages - nothing but the gate starts before the gate is green', () => {
  const jobs = jobsOf(workflow('ci.yml'))
  for (const id of GATES) assert.match(jobs[id], /^ {4}needs: changes$/m, id)
  const stage2 =
    `    needs: [changes, ${GATES.join(', ')}]\n    if: >-\n` +
    "      !cancelled() && !contains(needs.*.result, 'failure') && !contains(needs.*.result, 'cancelled') &&\n"
  for (const id of planned.filter((id) => !GATES.includes(id)))
    assert.ok(jobs[id].includes(`${stage2}      ${inPlan(id)}`), id)
})

test('guard: at the light level the first failed job stops the run, on a pull request of this repository only; a full run goes to its end', () => {
  const jobs = jobsOf(workflow('ci.yml'))
  const own = planned.filter((id) => !GATES.includes(id) && !CALLED[id])
  for (const id of own) {
    const block = jobs[id]
    assert.ok(block.includes('      actions: write # the last step only\n'), id)
    assert.ok(block.includes('          persist-credentials: false\n'), id)
    const last = `      - if: failure() && ${SAME_REPO}\n        uses: ./.github/actions/stop-run`
    assert.equal(block.trimEnd().endsWith(last), true, id)
    // In a matrix the others stop with the first too; a full run keeps them all.
    if (block.includes('      matrix:\n'))
      assert.ok(block.includes(`      fail-fast: \${{ ${LIGHT_RUN} }}\n`), id)
  }
  // A called workflow has no right to cancel: a job beside them does, one for each group.
  const stops = Object.keys(jobs).filter((id) => id.startsWith('stop-'))
  const covered = stops.flatMap((id) => {
    const block = jobs[id]
    assert.ok(
      block.includes(
        `!cancelled() && contains(needs.*.result, 'failure') &&\n      ${SAME_REPO}\n`,
      ),
      id,
    )
    return /^ {4}needs: \[([^\]]+)\]$/m.exec(block)[1].split(', ')
  })
  assert.deepEqual(sorted(covered), sorted(Object.keys(CALLED)))
  // The right to cancel is nowhere else, and forks get none: no `pull_request_target`.
  for (const [id, block] of Object.entries(jobs))
    assert.equal(block.includes('actions: write'), own.includes(id) || stops.includes(id), id)
  for (const name of readdirSync(join(ROOT, '.github/workflows')))
    assert.doesNotMatch(workflow(name), /^\s*pull_request_target:/m, name)
})

test('guard: the called workflows run for a pull request only when ci.yml calls them', () => {
  const list = (block) => [...block.matchAll(/^ {6}- '([^']+)'$/gm)].map((found) => found[1])
  const jobs = jobsOf(workflow('ci.yml'))
  for (const [name, { light, full }] of Object.entries(CALLED)) {
    assert.ok(jobs[name].includes(`uses: ./.github/workflows/${name}.yml\n`), name)
    const text = workflow(`${name}.yml`)
    assert.match(text, /^ {2}workflow_call:/m, name)
    assert.doesNotMatch(text, /^ {2}pull_request:/m, name)
    // Release.yml calls the live model with `contents: read`: a job that asked for more would
    // keep the release from starting.
    assert.ok(!text.includes('actions: write'), name)
    // `github.workflow` in a called workflow is the caller's name: it would share ci.yml's group.
    assert.ok(text.includes(`  group: '${name} @ \${{ github.event.pull_request.number || `), name)
    for (const path of light) assert.ok(full.includes(path), `${name}: ${path}`)
    // What it is called for is what a push to main starts it for.
    const push = /^ {2}push:\n {4}branches: \[main\]\n {4}paths:\n(?: {6}.*\n)+/m.exec(text)?.[0]
    if (name === 'live-model') assert.equal(push, undefined)
    else assert.deepEqual(sorted(list(push)), sorted(full), name)
    // macOS runners are often not handed out: one such leg must not stop the others.
    if (/os: macos|macos-latest/.test(text) && /^ {6}matrix:/m.test(text))
      assert.doesNotMatch(text, /^ {6}fail-fast: (?!false)/m, name)
  }
})

test("iOS and macOS: for what is Apple's own; the rest meets them at night", () => {
  const macos = (...files) => planOf({ event: 'pull_request', headRef: 'batch/a', files }).macos
  for (const file of [
    'apps/app-flutter/ios/Runner/AppDelegate.swift',
    'apps/app-flutter/macos/Runner/AppDelegate.swift',
    'packages/agent-flutter-tts/darwin/dudko_agent_flutter_tts/Package.swift',
    'apps/app-flutter/pubspec.lock',
    'packages/agent-flutter/pubspec.yaml',
    'apps/app-flutter/flutter-sdk.json',
    'packages/agent-dart-sqlite/hook/build.dart',
    'packages/agent-dart-quickjs/third_party/quickjs-ng/quickjs.c',
    'apps/app-flutter/tool/ort_apple.sh',
    'apps/app-flutter/integration_test/macos_menu_test.dart',
    '.github/workflows/flutter-platforms.yml',
  ])
    assert.equal(macos('apps/app-flutter/lib/main.dart', file), true, file)
  assert.equal(macos('apps/app-flutter/lib/main.dart'), false)
  assert.equal(macos('apps/app-flutter/lib/app/mac_menu.dart', 'README.md'), false)
  assert.equal(macos(), true, 'nothing known about the change')
})

test('guard: iOS and macOS builds are one switch away from every run, and never lost', () => {
  const text = workflow('flutter-platforms.yml')
  const { build, apple } = jobsOf(text)
  assert.doesNotMatch(build, /macos-latest/)
  assert.deepEqual(apple.match(/platform: \w+/g), ['platform: ios', 'platform: macos'])
  assert.ok(
    apple.includes(
      "    if: >-\n      vars.MACOS_CHECKS == 'always' || inputs.macos ||\n" +
        `      contains(fromJSON('["schedule", "workflow_dispatch"]'), github.event_name)\n`,
    ),
  )
  // The same steps for all of them, written once.
  assert.ok(build.includes('    steps: &steps\n') && apple.includes('    steps: *steps\n'))
  assert.match(text, /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'$/m)
  assert.ok(
    jobsOf(workflow('ci.yml'))['flutter-platforms'].includes(
      "    with:\n      macos: ${{ needs.changes.outputs.macos == 'true' }}\n",
    ),
  )
})

test('guard: a superseded run of a pull request is cancelled in every workflow', () => {
  const names = readdirSync(join(ROOT, '.github/workflows'))
  const started = names.filter((name) => /^ {2}pull_request:/m.test(workflow(name)))
  assert.ok(started.includes('ci.yml') && started.includes('codeql.yml'))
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

test('matches: a folder pattern or one file', () => {
  assert.ok(matches('packages/agent/**', 'packages/agent/src/a.ts'))
  assert.ok(!matches('packages/agent/**', 'packages/agent-web/src/a.ts'))
  assert.ok(matches('pnpm-lock.yaml', 'pnpm-lock.yaml'))
  assert.ok(!matches('pnpm-lock.yaml', 'a/pnpm-lock.yaml'))
})
