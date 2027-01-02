/**
 * What ci.yml runs, decided in one place (tested: ci-scope.test.mjs).
 *
 * Runners are few and shared by every pull request, so what runs grows with how ready it is:
 *
 *  - `draft`: a draft pull request, whatever its branch or labels: the gate, nothing after it.
 *  - `light`: an ordinary pull request. What is most likely to catch its mistakes: the gate and the
 *    browser or language suites of the folders it touches (LIGHT below).
 *  - `full`:  everything that can see the change. A pull request of a `batch/**` branch or with the
 *    label `full-ci`, and the merge queue (`merge_group`): the jobs are picked by the changed files.
 *    A push to main and a run by hand: every job, whatever changed.
 *
 * Two stages in a pull request and the merge queue: the gate (GATES: typecheck, format, build and
 * unit tests of what changed, on one Node version; Dart and Rust only where touched), and
 * everything else only after the gate is green. A push to main and a run by hand have no gate:
 * everything starts at once, for the whole picture.
 *
 * Commands:
 *  - `plan` (files on stdin, one per line; EVENT, HEAD_REF, LABELS, DRAFT in the environment) prints
 *    `key=value` lines for $GITHUB_OUTPUT:
 *     - `level`;
 *     - `jobs`:    the ids of the jobs of ci.yml that run, as JSON ("changes" and "result" always);
 *     - `checks`:  what the JavaScript gate runs: `all`, `affected` (nx affected), `docs` (nothing
 *                  of nx: "Checks (site)" builds the site);
 *     - `gates`:   what the Dart and Rust gates run: `all` or `affected`;
 *     - `node`:    the Node versions of "Checks", as JSON;
 *     - `flutter`: the parts of the "Flutter" job, as JSON: `all`, or `package` and / or `app`;
 *     - `macos`:   whether the Flutter platform builds include iOS and macOS (see APPLE).
 *  - `gate js|dart|rust` (CHECKS, BASE) runs a gate. batch.mjs runs the same steps before a push.
 *  - `result` (NEEDS: the `needs` context of the "CI result" job, as JSON) fails when a job did not
 *    succeed, unless it was skipped on purpose: not in the plan.
 *  - `rerun` (RUN_ID, GITHUB_REPOSITORY, `gh`; ci-rerun.yml) re-runs, once, a run that failed only
 *    because no runner took a job.
 */
import { appendFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** The jobs of stage 1. */
export const GATES = ['gate-js', 'gate-dart', 'gate-rust']

export const RUST = 'packages/agent-rust/'
/** The native audio module of the VS Code extension: a crate of its own, with a job of its own. */
export const AUDIO = 'packages/agent-audio-native/'

export const NOT_WEB = [
  RUST,
  'packages/agent/',
  'packages/agent-dart/',
  'packages/agent-dart-quickjs/',
  'packages/agent-dart-sqlite/',
  'packages/agent-flutter/',
  'packages/agent-flutter-llamadart/',
  'packages/agent-flutter-tts/',
  'packages/agent-store-dart/',
  'packages/agent-store-indexeddb-dart/',
  'packages/agent-store-sqlite-dart/',
  'apps/app-flutter/',
]

/** The jobs of ci.yml that run the browser packages' and apps' suites in Chromium. */
const WEB_JOBS = [
  'e2e',
  'e2e-element',
  'e2e-chrome',
  'e2e-studio',
  'e2e-angular',
  'e2e-svelte',
  'e2e-app',
  'e2e-app-switch',
  'e2e-site',
  'store-web',
]

/** Full level, by the changed files: what runs when the group is true (see `scopeOf`). */
export const FULL = {
  code: ['rust', 'e2e-site-widget'],
  others: ['e2e-vscode', 'dart', 'dart-store', 'dart-store-web', 'flutter'],
  web: WEB_JOBS,
  // What the move of the old data depends on, in the other two engines.
  move: ['e2e-move-engines'],
  audio: ['audio-native'],
}

const SHARED = ['pnpm-lock.yaml', 'pnpm-workspace.yaml']
// An example: at the light level its own files, at the full one also what it is built on.
const example = (name, { also = [], own = [] } = {}) => {
  const mine = [
    `examples/${name}/**`,
    'examples/swarm-shared/**',
    ...own,
    `.github/workflows/${name}.yml`,
  ]
  return { light: mine, full: [...mine, ...also, 'packages/agent/**', ...SHARED], dispatch: true }
}
// The same paths at both levels.
const both = (name, ...paths) => {
  const mine = [...paths, `.github/workflows/${name}.yml`]
  return { light: mine, full: mine }
}
// At the full level only: macOS and Windows runners are scarce.
const fullOnly = (name, ...paths) => ({ ...both(name, ...paths), light: [] })

/**
 * The workflows ci.yml calls, after its gate: the files that bring each in at each level, and
 * whether a run of ci.yml by hand calls it (the others have their own "Run workflow"; autoupdate.yml
 * and claude.yml start the live model themselves). Its `full` paths are its own `push` paths.
 */
export const CALLED = {
  swarm: example('swarm'),
  'swarm-aws': example('swarm-aws', { also: ['packages/test-servers/**'] }),
  'swarm-gcp': example('swarm-gcp', { also: ['packages/test-servers/**'] }),
  'swarm-cloudflare': example('swarm-cloudflare', { also: ['packages/test-servers/**'] }),
  pipelines: example('pipelines', {
    own: [
      'examples/swarm-cloudflare/**',
      'packages/agent-web-ui/src/pipeline-format/**',
      'packages/agent-web-ui/src/pipeline-format.ts',
      'packages/agent-web-ui/tests/fixtures/**',
    ],
  }),
  'support-cloudflare': example('support-cloudflare', {
    own: ['examples/swarm-cloudflare/**'],
    also: [
      'packages/agent-web/**',
      'packages/agent-web-ui/**',
      'packages/agent-web-react/**',
      'packages/agent-web-element/**',
    ],
  }),
  'dart-quickjs': both(
    'dart-quickjs',
    'packages/agent-dart-quickjs/**',
    'packages/agent-dart/**',
    'packages/agent-web/src/sandbox/engine.ts',
  ),
  'dart-sqlite': both(
    'dart-sqlite',
    'packages/agent-dart-sqlite/**',
    'packages/agent-dart/**',
    'apps/app/src/tools/sql/**',
  ),
  'flutter-on-device': both(
    'flutter-on-device',
    'packages/agent-flutter-llamadart/**',
    'packages/agent-dart/**',
  ),
  // Dependency drift and the smoke test's own files; release.yml calls it too.
  'live-model': both(
    'live-model',
    'packages/agent/package.json',
    'pnpm-lock.yaml',
    'packages/agent/tests/live-model.test.ts',
    'packages/agent/tests/helpers/**',
    'packages/test-servers/**',
  ),
  'flutter-platforms': fullOnly(
    'flutter-platforms',
    'packages/agent-dart/**',
    'packages/agent-flutter/**',
    'packages/agent-flutter-llamadart/**',
    'packages/agent-flutter-tts/**',
    'packages/agent-dart-sqlite/**',
    'packages/agent-dart-quickjs/**',
    'apps/app-flutter/**',
  ),
  'dart-store-platforms': fullOnly(
    'dart-store-platforms',
    'packages/agent-store-sqlite-dart/**',
    'packages/agent-store-dart/**',
    'packages/agent-dart-sqlite/**',
    'packages/agent-protocol/storage/**',
  ),
}

// What the gates and the light level's site job go by.
const DART = [
  'packages/agent-dart',
  'packages/agent-store-dart/',
  'packages/agent-store-sqlite-dart/',
  'packages/agent-store-indexeddb-dart/',
  'packages/agent-flutter',
  'apps/app-flutter/',
  'packages/agent-protocol/',
]
const RUST_GATE = [RUST, 'packages/agent-protocol/']
const SITE = [
  'apps/site/',
  'apps/app-flutter/',
  'packages/agent-flutter/',
  'packages/agent-flutter-tts/',
]
/** The CI's own core: a change of it runs every gate over everything. */
const CI_CORE = /^\.github\/(workflows\/ci\.yml$|scripts\/ci-scope\.mjs$|actions\/)/

/**
 * Light level: a job runs when a changed file (not Markdown) starts with one of its prefixes.
 * No Firefox or WebKit, no second Node version, and the five shards under the site's headers only
 * for a change of the headers themselves or of what serves them to the suite.
 */
export const LIGHT = {
  e2e: ['packages/agent-web/', 'packages/agent-web-ui/', 'packages/agent-web-react/', 'apps/demo/'],
  'e2e-element': ['packages/agent-web-element/', 'packages/agent-web-vue/'],
  'e2e-angular': ['packages/agent-web-angular/'],
  'e2e-svelte': ['packages/agent-web-svelte/'],
  'e2e-app': ['apps/app/', 'apps/app-sandbox/'],
  'e2e-app-switch': [
    'apps/app/e2e-switch/',
    'apps/app/playwright.switch.config.ts',
    'apps/app/src/switch/',
    'apps/app/src/storage',
    'apps/app/src/main.ts',
    'packages/agent-store-indexeddb/src/',
  ],
  'e2e-site': [
    'apps/site/public/_headers',
    'apps/site/scripts/assemble.mjs',
    'apps/app/e2e/serve-site.mjs',
    'apps/app/playwright.site.config.ts',
  ],
  'e2e-chrome': ['apps/chrome/'],
  'e2e-studio': [
    'apps/studio/',
    'apps/app-sandbox/',
    'examples/pipelines/',
    'packages/agent-web-ui/src/pipeline',
  ],
  'e2e-site-widget': ['apps/site/', 'apps/worker/'],
  'e2e-vscode': ['apps/vscode/'],
  'store-web': ['packages/agent-store-indexeddb/', 'packages/agent-protocol/storage/'],
  dart: ['packages/agent-dart/', 'packages/agent-protocol/conformance/'],
  'dart-store': [
    'packages/agent-store-dart/',
    'packages/agent-store-sqlite-dart/',
    'packages/agent-protocol/storage/',
    'packages/agent-protocol/spec/',
    // One database file in the Node agent's backend and the Dart one.
    'packages/agent/src/store-sqlite',
  ],
  'dart-store-web': ['packages/agent-store-indexeddb-dart/'],
  rust: [RUST, 'packages/agent-protocol/'],
  'audio-native': [AUDIO],
}

// The plugin in packages/agent-flutter-tts is the app's: its tests run with the app's part.
const FLUTTER = {
  package: ['packages/agent-flutter/'],
  app: ['apps/app-flutter/', 'packages/agent-flutter-tts/'],
}

/** What the move of the old data depends on: the new store, what writes the old data, the app's
 * side of the switch, and ci.yml. */
const MOVE = new RegExp(
  '^(packages/agent-store-indexeddb/|apps/app/(e2e-switch/|playwright|vite\\.config\\.ts' +
    '|src/(switch|storage|state|knowledge|memory|voice-clone|models|backup|pwa)/|src/(storage|main)\\.tsx?$)' +
    '|packages/agent-web/src/(storage|files|memory|secrets)/|packages/agent-web-ui/src/chat-history' +
    '|\\.github/workflows/ci\\.yml|pnpm-lock\\.yaml)',
)

const isDoc = (file) => file.endsWith('.md')

/** @param {string[]} files */
export const scopeOf = (files) => {
  const code = files.filter((file) => !isDoc(file))
  // An empty list says nothing about the change: everything runs.
  if (files.length === 0) return { code: true, others: true, web: true, move: true, audio: true }
  return {
    code: code.length > 0,
    others: code.some((file) => !file.startsWith(RUST)),
    web: code.some((file) => !NOT_WEB.some((dir) => file.startsWith(dir))),
    move: files.some((file) => MOVE.test(file)),
    audio: code.some((file) => file.startsWith(AUDIO)),
  }
}

/**
 * What can break an iOS or macOS build and no other: Apple's folders, the packages (a plugin's Swift
 * sources come with them), the Flutter version, the native sources and the workflow itself. Other
 * changes meet these builds at night, on main (flutter-platforms.yml: the machines are scarce).
 */
export const APPLE =
  /(^|\/)(ios|macos|darwin|hook|third_party)\/|(^|\/)pubspec\.(yaml|lock)$|\/flutter-sdk\.json$|\/ort_apple[\w.]*$|\/macos_\w+\.dart$|\/flutter-platforms\.yml$/

export const matches = (pattern, file) =>
  pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : file === pattern

export const levelOf = ({ event, headRef = '', labels = [], draft = false }) => {
  if (event !== 'pull_request') return 'full'
  if (draft) return 'draft'
  return headRef.startsWith('batch/') || labels.includes('full-ci') ? 'full' : 'light'
}

/**
 * @param {{ event: string, headRef?: string, labels?: string[], draft?: boolean, files?: string[] }} run
 *   `files`: what the pull request or the merge group changes; ignored for other events.
 */
export const planOf = ({ event, headRef, labels, draft, files = [] }) => {
  const level = levelOf({ event, headRef, labels, draft })
  const diffed = event === 'pull_request' || event === 'merge_group'
  const changed = diffed ? files : []
  const code = changed.filter((file) => !isDoc(file))
  // Nothing known about the change: everything.
  const unknown = changed.length === 0
  const touches = (prefixes) => code.some((file) => prefixes.some((p) => file.startsWith(p)))
  const core = unknown || changed.some((file) => CI_CORE.test(file))
  // The CI's own files and the root's (the lockfile, nx.json, the workspace): every project.
  const everything =
    unknown ||
    changed.some((file) => file.startsWith('.github/') || (!file.includes('/') && !isDoc(file)))
  const checks = level === 'full' || everything ? 'all' : code.length === 0 ? 'docs' : 'affected'
  const gates = core || event === 'merge_group' ? 'all' : 'affected'
  const node = diffed ? ['22', '26'] : ['22', '24', '26']

  const jobs = []
  if (diffed) {
    jobs.push('gate-js')
    if (core || touches(DART)) jobs.push('gate-dart')
    if (core || touches(RUST_GATE)) jobs.push('gate-rust')
  }
  const macos = unknown || changed.some((file) => APPLE.test(file))
  if (level === 'draft') return { level, jobs, checks, gates, node, flutter: [], macos }
  const called = (wanted) => {
    for (const [id, entry] of Object.entries(CALLED)) if (wanted(entry)) jobs.push(id)
  }
  const changes = (paths) => changed.some((f) => paths.some((p) => matches(p, f)))

  if (level === 'full') {
    const scope = scopeOf(changed)
    for (const [group, ids] of Object.entries(FULL)) if (scope[group]) jobs.push(...ids)
    jobs.push('checks')
    // Node 24 is the gate (every project but the site) and the site's own job. A push to main and a
    // run by hand have no gate: there "Checks" runs Node 24 too, the site included.
    if (diffed) {
      jobs.push('checks-site')
      called((entry) => unknown || changes(entry.full))
    }
    // A push to main starts the called workflows by their own triggers: calling them here would
    // run them twice, and hold the release on them.
    if (event === 'workflow_dispatch') called((entry) => entry.dispatch)
    const flutter = jobs.includes('flutter') ? ['all'] : []
    return { level, jobs, checks, gates, node, flutter, macos }
  }

  for (const [id, prefixes] of Object.entries(LIGHT)) if (touches(prefixes)) jobs.push(id)
  const flutter = Object.keys(FLUTTER).filter((part) => touches(FLUTTER[part]))
  if (flutter.length > 0) jobs.push('flutter')
  // The site's build compiles the Flutter app: minutes too many for the gate.
  if (everything || code.length === 0 || touches(SITE)) jobs.push('checks-site')
  called((entry) => changes(entry.light))
  return { level, jobs, checks, gates, node, flutter, macos }
}

// A gate's Dart tests that are not quick: native engines that compile, a browser, a model.
const SLOW_DART = [
  'agent-dart-quickjs',
  'agent-dart-sqlite',
  'agent-store-indexeddb-dart',
  'agent-flutter-llamadart',
]

/**
 * The commands of a gate, as ci.yml runs them and batch.mjs does before it pushes.
 *
 * @param {'js' | 'dart' | 'rust'} part
 * @param {{ mode: 'all' | 'affected' | 'docs', base?: string }} options
 *   `base`: the commit the change is compared with, for `affected`.
 * @returns {{ args: string[], cwd?: string }[]}
 */
export const gateSteps = (part, { mode, base = 'HEAD^1' }) => {
  const nx = (targets, ...also) => ({
    args: [
      'pnpm',
      'nx',
      mode === 'all' ? 'run-many' : 'affected',
      '-t',
      ...targets,
      ...also,
      ...(mode === 'all' ? [] : [`--base=${base}`, '--head=HEAD']),
    ],
  })
  if (part === 'js') {
    const build = nx(['typecheck', 'format:check', 'build', 'test'], '--exclude=site')
    // The release scripts' own tests (what may be published, and when) and the CI's.
    const scripts = { args: ['node', '--test', '.github/scripts/*.test.mjs'] }
    return mode === 'docs' ? [scripts] : [build, scripts]
  }
  if (part === 'dart') {
    const analyze = [
      'dart:analyze',
      'dart:format-check',
      'dart:gen-check',
      'flutter:analyze',
      'flutter:format-check',
      'flutter:gen-check',
    ]
    return [
      // First and on its own: without it `dart format` cannot read a package's options and calls
      // every file changed, and nothing orders a format check after it.
      nx(['dart:get', 'flutter:get'], '--parallel=1'),
      nx(analyze, '--parallel=1'),
      nx(['dart:test'], `--exclude=${SLOW_DART.join(',')}`, '--parallel=1'),
    ]
  }
  if (part === 'rust') {
    const project = ['-p', 'agent-rust', '--parallel=1']
    return [
      { args: ['pnpm', 'nx', 'run-many', '-t', 'rust:format-check', 'rust:check', ...project] },
      { args: ['cargo', 'test', '--locked', '--all-features', '--lib'], cwd: RUST },
    ]
  }
  throw new Error(`no gate "${part}"`)
}

/** The failures of the "CI result" job, from its `needs` context. Empty: the run is green. */
export const verdictOf = (needs) => {
  const changes = needs.changes
  if (changes?.result !== 'success') return [`changes: ${changes?.result ?? 'missing'}`]
  const planned = JSON.parse(changes.outputs.jobs)
  const failures = planned
    .filter((id) => !needs[id])
    .map((id) => `${id}: planned, but "CI result" does not need it`)
  const red = GATES.some((id) => ['failure', 'cancelled'].includes(needs[id]?.result))
  const waiting = []
  for (const [id, { result }] of Object.entries(needs)) {
    const skippedOnPurpose = result === 'skipped' && !planned.includes(id)
    if (result === 'success' || skippedOnPurpose) continue
    if (red && result === 'skipped') waiting.push(id)
    else failures.push(`${id}: ${result}`)
  }
  if (waiting.length > 0) failures.push(`not started, the gate is not green: ${waiting.join(', ')}`)
  return failures
}

/**
 * Whether to run a finished run of ci.yml again: it failed only because no runner took a job (no
 * step ran), its first attempt, and nothing newer is there. A run that was cancelled has no failed
 * "CI result" and stays so.
 *
 * @param {object} state
 * @param {string} state.repo    `owner/name`
 * @param {object} state.run     the run, as the REST API gives it
 * @param {object[]} state.jobs  its jobs
 * @param {string} state.head    the commit its branch is at now
 * @param {number} state.active  other runs of ci.yml for this commit that have not ended
 */
export const rerunOf = ({ repo, run, jobs, head, active }) => {
  if (run.conclusion !== 'failure' || run.run_attempt !== 1 || run.event === 'merge_group')
    return false
  if (run.head_repository?.full_name !== repo || run.head_sha !== head || active > 0) return false
  const ran = (job) => (job.steps?.length ?? 0) > 0
  const verdict = jobs.find((job) => job.name === 'CI result')
  if (!verdict || verdict.conclusion !== 'failure' || !ran(verdict)) return false
  const unhappy = jobs.filter(
    (job) => job !== verdict && !['success', 'skipped', 'neutral'].includes(job.conclusion),
  )
  return unhappy.length > 0 && !unhappy.some(ran)
}

const rerun = (env) => {
  const repo = env.GITHUB_REPOSITORY
  const api = (path, ...args) =>
    JSON.parse(
      execFileSync('gh', ['api', `repos/${repo}/${path}`, ...args], {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      }) || 'null',
    )
  const run = api(`actions/runs/${env.RUN_ID}`)
  const pages = api(`actions/runs/${run.id}/jobs?per_page=100`, '--paginate', '--slurp')
  const jobs = pages.flatMap((page) => page.jobs)
  const head = api(`git/ref/heads/${run.head_branch}`).object.sha
  const runs = api(`actions/workflows/${run.workflow_id}/runs?head_sha=${run.head_sha}`)
  const active = runs.workflow_runs.filter((r) => r.id !== run.id && r.status !== 'completed')
  if (!rerunOf({ repo, run, jobs, head, active: active.length })) {
    console.log('Nothing to run again.')
    return 0
  }
  api(`actions/runs/${run.id}/rerun-failed-jobs`, '-X', 'POST')
  console.log(`Run ${run.id} failed only for want of a runner: running its jobs again, once.`)
  return 0
}

const readStdin = async () => {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}

const main = async ([command, part], env) => {
  if (command === 'plan') {
    const plan = planOf({
      event: env.EVENT,
      headRef: env.HEAD_REF,
      labels: JSON.parse(env.LABELS || '[]') ?? [],
      draft: env.DRAFT === 'true',
      files: (await readStdin()).split('\n').filter(Boolean),
    })
    for (const [key, value] of Object.entries(plan)) {
      console.log(`${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    }
    return 0
  }
  if (command === 'result') {
    const needs = JSON.parse(env.NEEDS)
    const failures = verdictOf(needs)
    const level = needs.changes?.outputs?.level ?? 'unknown'
    const lines = [
      `Level: **${level}**.`,
      level === 'light'
        ? 'A light run is not the whole suite: merge through a `batch/**` pull request, the label `full-ci` or the merge queue (CONTRIBUTING.md).'
        : '',
      ...failures.map((failure) => `- ${failure}`),
      failures.length === 0 ? 'Every job that had to run succeeded.' : '',
    ].filter(Boolean)
    console.log(lines.join('\n'))
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n\n')}\n`)
    return failures.length === 0 ? 0 : 1
  }
  if (command === 'gate') {
    const steps = gateSteps(part, { mode: env.CHECKS, base: env.BASE || undefined })
    for (const { args, cwd } of steps) {
      console.log(`$ ${cwd ? `(in ${cwd}) ` : ''}${args.join(' ')}`)
      const done = spawnSync(args[0], args.slice(1), { cwd, stdio: 'inherit' })
      if (done.status !== 0) return done.status ?? 1
    }
    return 0
  }
  if (command === 'rerun') return rerun(env)
  console.error('usage: ci-scope.mjs plan < files | gate js|dart|rust | result | rerun')
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env)
}
